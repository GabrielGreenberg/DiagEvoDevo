// src/ui/app.ts
//
// Wires the store, the panels, and the Session (via the SESSION API CONTRACT in ./sessionApi —
// the ONLY optimizer surface the UI touches) to requestAnimationFrame. Split of cadences:
//   • canvas + gallery + score panel re-render EVERY frame (the figures move continuously),
//   • data panel + controls re-render only on STRUCTURAL changes (new seed, mode) via store notify.
//
// Display policy (UI feedback pass):
//   • STICKY SELECTION — the main canvas and score panel show ONE trajectory, chosen by stable id.
//     Default: the session's first trajectory. It changes ONLY on a thumbnail click; it never
//     auto-switches (not on overtake, not on finish, not on slot restart). session.best() is NOT
//     on the display path; the gallery's subtle "best" marker may move, the selection may not.
//   • PERSISTENT RESULTS — when the session reaches 'done' nothing is cleared or replaced; the
//     canvas, score panel, gallery, and captions freeze as they ended until Reset / new seed.
//   • PERSISTENT maxSteps AND plateauRelEps — both live in localStorage (persistence/prefs):
//     stored value > config default, surviving Reset, new seeds, and page reloads.
//   • CARRIER TOGGLES (readings strip) — the pending disabled set persists in prefs like maxSteps
//     but applies at the NEXT session only: newSession composes {...config, carriers: {disabled}}
//     for session construction, while the panel/chips read the LIVE objective from the SESSION's
//     snapshotted cfg, so the display never lies about the running objective.
//   • SCORING PANEL (2026-12-04) — every user-facing scoring choice comes from ONE registry
//     (src/scoringOptions.ts): core/advanced sections, gated dependents, presets. Exactly the
//     carrier-toggle pattern: persisted immediately (prefs, one JSON key of overrides, legacy
//     per-control keys migrated), composed into the NEXT session's cfg by applyScoringValues,
//     live values read back from session.cfg with readScoringValues (pending marks + hint while
//     they differ). The "How the score works" panel narrates the LIVE values.
//     The score panel names the objective a breakdown actually ran through the defensive
//     configReaders, so STALE persisted snapshots read as the certified defaults.
//   • REFERENCE CELL (config.ui.showReferenceBars) — a permanent benchmark FIRST in the gallery:
//     the golden bars of the session's dataset, scored ONCE per session under the SESSION's
//     snapshotted cfg (so toggles/knobs apply) and rebuilt on Reset / new seeds. Selectable via
//     the sentinel REFERENCE_ID; never the default selection, never Save-able, never the ★ best.
//   • Save persists the SELECTED trajectory (result(selectedId)), i.e. what the user is looking at.

import { config, type Config } from '../config';
import {
  coinWeightOf,
  coinModeOf,
  unitOf,
  matchBonusOf,
  looksResidueOf,
  inkWeightOf,
} from '../configReaders';
import {
  applyScoringValues,
  completeValues,
  defaultScoringValues,
  readScoringValues,
  type ScoringValues,
} from '../scoringOptions';
import { seedToDataSet } from '../core/data';
import { scoreExact } from '../core/score';
import { frameFromConfig } from '../core/frame';
import { allCarriers, canonicalDisabledIds } from '../core/measurements/registry';
import { createSession } from '../optim/session';
import { createHopSession, HopSession } from '../optim/hopSession';
import { parseImport } from '../persistence/store';
import {
  openArchive,
  captureRun,
  toLoadedResult,
  migrateLegacySaves,
  serializeLibrary,
  type ArchiveStore,
  type EndpointRecord,
} from '../persistence/archive';
import {
  loadMaxSteps,
  saveMaxSteps,
  loadPlateauRelEps,
  savePlateauRelEps,
  loadDisabledCarriers,
  saveDisabledCarriers,
  loadKnownCarriers,
  startingDisabled,
  loadScoringValues,
  saveScoringValues,
  loadOptimizer,
  saveOptimizer,
  type OptimizerSetting,
} from '../persistence/prefs';
import { createStore, type AppState } from './store';
import { buildReference, REFERENCE_ID, type ReferenceView } from './reference';
import type { SessionApi, SessionFactory } from './sessionApi';
import { createViewport, updateViewport, renderCanvas, type Viewport } from './canvas';
import { createTrajStripState, renderTrajStrip } from './trajStrip';
import { renderDataPanel } from './dataPanel';
import { renderScorePanel } from './scorePanel';
import { mountControls, updateControls, type ControlCallbacks } from './controls';
import { mountCarrierStrip, updateCarrierStrip } from './carrierStrip';
import { mountReadingsDiagram } from './readingsDiagram';
import { mountScoringPanel, updateScoringPanel } from './scoringPanel';
import { mountScoringDiagram } from './scoringDiagram';
import { mountScoreExplainer, updateScoreExplainer } from './scoreExplainer';
import { mountOptimizerPod, updateOptimizerPod } from './optimizerPod';
import { mountGlossary } from './glossary';
import { mountLibrary, updateLibrary, defaultLibraryFilter } from './libraryPanel';
import { mountSandbox, type SandboxApi } from './sandbox';
import { BUILTIN_WEIGHT_SETS, makeWeightSet, type WeightSet } from '../weightSets';
import { loadWeightSets, saveWeightSets } from '../persistence/weightSets';
import { createSystemLibrary } from './systemLibrary';
import { createGalleryStore } from './galleryStore';
import { mountCasesTab } from './casesTab';
import { mountStrategiesTab } from './strategiesTab';
import { mountGalleryTab } from './galleryTab';
import { mountSystemsTab } from './systemsTab';
import { mountDatabaseTab } from './databaseTab';
import { createSystemScores } from './systemScores';
import { mountCompetitionTab } from './competitionTab';
import { mountTabs, tabFromHash, type TabId } from './tabs';

const randomSeed = (): number => Math.floor(Math.random() * 1_000_000) + 1;

// The production factory: src/optim/session implements the contract — the Session class satisfies
// SessionApi structurally, no cast needed.
const defaultFactory: SessionFactory = (figureSeed, dataSeed, cfg) =>
  createSession(figureSeed, dataSeed, cfg);

/** The pending state a session cfg is composed from (store fields, prefs-backed). */
interface PendingToggles {
  disabledCarriers: readonly string[];
  scoring: ScoringValues;
  optimizer: OptimizerSetting;
}

/** The per-session config: base config + the pending scoring values (scoringOptions registry)
 *  + the pending carrier toggles + the optimizer stamp (sessions snapshot it at construction). */
function sessionCfg(t: PendingToggles): Config {
  return {
    ...applyScoringValues(config, t.scoring),
    // Stamp the ACTUAL optimizer (run-library pass, 2026-08-05): the factory choice used to live
    // only in app state, so every configSnapshot carried the config default — a lie in saved
    // memos and archive records. Score-inert: nothing in core/optim reads cfg.optimizer.
    optimizer: t.optimizer,
    carriers: { disabled: [...t.disabledCarriers] },
  };
}

export function startApp(
  root: HTMLElement,
  makeSession: SessionFactory = defaultFactory,
  makeHopSession: SessionFactory = createHopSession,
  archive: ArchiveStore = openArchive(),
): void {
  root.innerHTML = `
    <header class="topbar">
      <div class="title">Diagram Evolver <span class="muted">— random segments → a faithful diagram, by score alone</span></div>
    </header>
    <nav class="tabbar" id="tabbar" role="tablist"></nav>
    <main class="main" data-tab="evolve">
      <section class="figpane">
        <div class="controls" id="controls"></div>
        <canvas id="figcanvas"></canvas>
        <div class="trajstrip" id="trajstrip"></div>
        <div class="caption muted" id="figcaption"></div>
        <div class="figactions"><button id="tosandbox" title="Open the figure shown here in the Sandbox, where you can read its system, idealize it, relax it, or add it to your Systems">Open in Sandbox: read, idealize or save its system</button></div>
      </section>
      <aside class="sidepane" id="evolveside">
        <div class="panel datapanel" id="datapanel"></div>
        <div class="panel readingspanel" id="readingspanel"></div>
        <div class="panel scoringpanel" id="scoringpanel"></div>
        <div class="panel optimizerpanel" id="optimizerpanel"></div>
        <div class="panel scorepanel" id="scorepanel"></div>
      </aside>
    </main>
    <main class="main" data-tab="competition" id="competitiontab" hidden></main>
    <main class="main" data-tab="sandbox" id="sandboxtab" hidden></main>
    <main class="main" data-tab="systems" id="systemstab" hidden></main>
    <main class="main" data-tab="database" id="databasetab" hidden></main>
    <main class="main tabpage" data-tab="gallery" id="gallerytab" hidden></main>
    <main class="main tabpage" data-tab="cases" id="casestab" hidden></main>
    <main class="main tabpage" data-tab="strategies" id="strategiestab" hidden></main>
    <main class="main tabpage" data-tab="library" hidden>
      <div class="tabcol"><div class="panel librarypanel" id="librarypanel"></div></div>
    </main>
    <main class="main tabpage" data-tab="reference" hidden>
      <div class="tabcol">
        <div class="panel explainerpanel" id="explainerpanel"></div>
        <div class="panel glossarypanel" id="glossarypanel"></div>
      </div>
    </main>`;

  const canvas = root.querySelector('#figcanvas') as HTMLCanvasElement;
  const stripRoot = root.querySelector('#trajstrip') as HTMLElement;
  const controlsRoot = root.querySelector('#controls') as HTMLElement;
  const dataRoot = root.querySelector('#datapanel') as HTMLElement;
  const readingsRoot = root.querySelector('#readingspanel') as HTMLElement;
  const scoringRoot = root.querySelector('#scoringpanel') as HTMLElement;
  const explainerRoot = root.querySelector('#explainerpanel') as HTMLElement;
  const optimizerRoot = root.querySelector('#optimizerpanel') as HTMLElement;
  const glossaryRoot = root.querySelector('#glossarypanel') as HTMLElement;
  const scoreRoot = root.querySelector('#scorepanel') as HTMLElement;
  const libraryRoot = root.querySelector('#librarypanel') as HTMLElement;
  const caption = root.querySelector('#figcaption') as HTMLElement;

  // per-run render state: the fixed main viewport + the gallery's per-trajectory viewports
  let mainView: Viewport = createViewport();
  let stripState = createTrajStripState();
  let liveData = seedToDataSet(config.seeds.data); // the dataset the live session targets
  const posited = frameFromConfig();

  /** The gallery's REFERENCE cell, built + scored ONCE per session under the SESSION's snapshotted
   *  cfg (never the pending app-level one — same honesty rule as the readings strip). Null when
   *  the display knob is off. Rebuilt wherever a session is (Reset / new seeds). */
  const makeReference = (dataSeed: number, session: SessionApi): ReferenceView | null =>
    config.ui.showReferenceBars ? buildReference(dataSeed, session.cfg) : null;

  // maxSteps / plateauRelEps / disabled-readings / scoring precedence: localStorage >
  // config default (the coincidence default is "the config weight is nonzero", i.e. ON).
  const initialMaxSteps = loadMaxSteps() ?? config.converge.maxSteps;
  const initialPlateauRelEps = loadPlateauRelEps() ?? config.converge.plateauRelEps;
  // Canonicalize at the boundary (registry.canonicalDisabledIds): stored/config ids may be
  // merged-away ALIASES (the census filter is lenient) or stale garbage — the strip keys chips by
  // canonical id, so the pending set must be canonical or the chips would lie about the census.
  // a reading added since the set was stored starts as the config says (prefs.startingDisabled)
  const knownIds = allCarriers(config).flatMap((c) => [c.id, ...c.aliases]);
  const initialDisabled = canonicalDisabledIds(startingDisabled(loadDisabledCarriers(), loadKnownCarriers(), config.carriers.disabled));
  // scoring values: stored overrides (legacy per-control keys migrated inside) > config defaults
  const initialScoring = loadScoringValues() ?? defaultScoringValues();
  const initialOptimizer = loadOptimizer() ?? config.optimizer;
  /** The factory for a given optimizer layer: injected multistart factory, or the hop layer.
   *  (Tests inject both; production defaults are createSession / createHopSession.) */
  const factoryFor = (o: OptimizerSetting): SessionFactory =>
    o === 'basinhop' ? makeHopSession : makeSession;
  const initialSession = factoryFor(initialOptimizer)(
    config.seeds.figure,
    config.seeds.data,
    sessionCfg({
      disabledCarriers: initialDisabled,
      scoring: initialScoring,
      optimizer: initialOptimizer,
    }),
  );
  if (initialMaxSteps !== config.converge.maxSteps) initialSession.setMaxSteps(initialMaxSteps);
  if (initialPlateauRelEps !== config.converge.plateauRelEps) {
    initialSession.setPlateauRelEps(initialPlateauRelEps);
  }
  let reference = makeReference(config.seeds.data, initialSession);

  const store = createStore({
    session: initialSession,
    figureSeed: config.seeds.figure,
    dataSeed: config.seeds.data,
    mode: 'idle',
    tick: 0,
    maxSteps: initialMaxSteps,
    plateauRelEps: initialPlateauRelEps,
    disabledCarriers: initialDisabled,
    scoring: initialScoring,
    optimizer: initialOptimizer,
    selectedId: firstId(initialSession), // sticky selection defaults to the first trajectory
    loaded: null,
    library: [],
    archivedRunId: null,
    libraryFilter: defaultLibraryFilter(),
    librarySort: 'date',
  });

  /** The session's first trajectory (slot 0) — the default sticky selection. */
  function firstId(session: SessionApi): number {
    return session.trajectories()[0]?.id ?? 0;
  }

  /** Fresh session for (possibly new) seeds. This is the ONLY full display clear (explicit Reset /
   *  seed change); maxSteps, plateauRelEps AND the carrier toggles + scoring values PERSIST across it
   *  (store + localStorage) — this is also where pending toggles finally BITE (snapshotted cfg). */
  function newSession(figureSeed: number, dataSeed: number): void {
    const { maxSteps, plateauRelEps, disabledCarriers, scoring, optimizer } = store.get();
    const session = factoryFor(optimizer)(
      figureSeed,
      dataSeed,
      sessionCfg({ disabledCarriers, scoring, optimizer }),
    );
    session.setMaxSteps(maxSteps);
    session.setPlateauRelEps(plateauRelEps);
    mainView = createViewport();
    stripState = createTrajStripState();
    liveData = seedToDataSet(dataSeed);
    reference = makeReference(dataSeed, session); // rebuilt: new dataset and/or newly-bitten toggles
    store.set({
      session,
      figureSeed,
      dataSeed,
      mode: 'idle',
      selectedId: firstId(session),
      loaded: null,
      archivedRunId: null, // the Star target is per-run; a fresh session has no archived record yet
    });
    renderFrame();
  }

  /** UI mode derived from the session after stepping / cap changes. */
  function modeFor(session: SessionApi, fallback: AppState['mode']): AppState['mode'] {
    return session.status === 'done' ? 'done' : fallback;
  }

  const cb: ControlCallbacks = {
    onNewFigureSeed: () => newSession(randomSeed(), store.get().dataSeed),
    onNewDataSeed: () => newSession(store.get().figureSeed, randomSeed()),
    onEditFigureSeed: (v) => newSession(Math.trunc(v) || 1, store.get().dataSeed),
    onEditDataSeed: (v) => newSession(store.get().figureSeed, Math.trunc(v) || 1),
    onEditMaxSteps: (v) => {
      const s = store.get();
      saveMaxSteps(v); // persist FIRST: the cap survives Reset, new seeds, and reloads
      s.session.setMaxSteps(v); // live: raising un-caps capped trajectories, lowering caps running ones
      // a done session may come back to life when the cap rises; resume paused, not auto-running
      const mode = s.mode === 'done' && s.session.status === 'running' ? 'paused' : modeFor(s.session, s.mode);
      store.set({ maxSteps: v, mode });
    },
    onEditPlateauRelEps: (v) => {
      const s = store.get();
      savePlateauRelEps(v); // persist FIRST: survives Reset, new seeds, and reloads
      // live: running trajectories use the new strictness on their next plateau check; finished
      // endpoints are NEVER retroactively un-converged (session contract), so mode is untouched
      s.session.setPlateauRelEps(v);
      store.set({ plateauRelEps: v });
    },
    onRun: () => {
      const s = store.get();
      if (s.session.status !== 'done') store.set({ mode: 'running', loaded: null });
    },
    onPause: () => store.set({ mode: 'paused' }),
    onStep: () => {
      const s = store.get();
      if (s.loaded || s.session.status === 'done') return;
      s.session.step();
      store.set({ mode: modeFor(s.session, 'paused') });
      renderFrame();
    },
    // Reset = a brand-new session on the SAME seeds (fresh trajectories, fresh viewports)
    onReset: () => newSession(store.get().figureSeed, store.get().dataSeed),
    // ☆ Star: run-scoped favorite on the CURRENT run's archive record (auto-captured at done).
    onToggleStar: () => {
      const id = store.get().archivedRunId;
      if (id !== null) toggleStar(id);
    },
    // "Load file…" (GUI-reproducibility, 2026-07-13): a saved memo displays under its own
    // snapshot; a BARE FIGURE (48 numbers — e.g. a headless basin-hopping champion) is scored
    // under the LIVE session objective and dataset, exactly like the reference cell, so headless
    // results are inspectable — and comparable — inside the app.
    onLoadFile: (text) => {
      const parsed = parseImport(text);
      if (!parsed) return;
      if (parsed.kind === 'memo') {
        store.set({ loaded: parsed.result, mode: 'idle' });
        renderFrame();
        return;
      }
      const s = store.get();
      const cfg = s.session.cfg; // the LIVE objective — same honesty rule as the reference cell
      const breakdown = scoreExact(parsed.figure, liveData, cfg);
      const topCarriers: Record<string, string> = {};
      for (const rel of breakdown.relations) topCarriers[rel.key] = rel.carriers[0]?.id ?? '';
      store.set({
        loaded: {
          figureSeed: -1, // imported: no generating seed (caption says "imported figure")
          dataSeed: s.dataSeed,
          figure: parsed.figure,
          data: liveData,
          topCarriers,
          score: breakdown,
          converged: false,
          convergedByCap: false,
          steps: 0,
          configSnapshot: JSON.parse(JSON.stringify(cfg)) as Config,
        },
        mode: 'idle',
      });
      renderFrame();
    },
  };

  mountControls(controlsRoot, cb);

  // ── RUN LIBRARY (persistence/archive) ──────────────────────────────────────────────────────

  /** Refresh the store's library mirror from the archive (after any archive mutation). */
  const refreshLibrary = async (): Promise<void> => {
    store.set({ library: await archive.list() });
  };

  /** Star/unstar an archived run — one sink for the controls button AND library-row stars. */
  function toggleStar(id: string): void {
    const cur = store.get().library.find((r) => r.id === id);
    if (!cur) return;
    void archive
      .setStarred(id, !cur.starred)
      .then(refreshLibrary)
      .catch(() => {});
  }

  /** Browser download of a JSON text (no-op where blob URLs don't exist, e.g. jsdom). */
  function downloadJson(text: string, filename: string): void {
    if (typeof URL.createObjectURL !== 'function') return;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // AUTO-ARCHIVE: capture on the done-EDGE (mode transitions INTO 'done'), exactly once per
  // completion. One edge detector covers all three routes to 'done' — the rAF loop, a manual
  // Step, and a live cap edit finishing a session — and a revived run (cap raised at done →
  // 'paused' → done again) re-fires with its NEW content; an identical completion collides on
  // the dedup key and leaves the archive unchanged. The capture input is built SYNCHRONOUSLY at
  // the edge (the session could in principle be replaced while the write is in flight); the
  // write is fire-and-forget — persistence must never stall or throw the UI.
  let prevMode: AppState['mode'] = store.get().mode;
  store.subscribe((s) => {
    const isEdge = prevMode !== 'done' && s.mode === 'done' && !s.loaded;
    prevMode = s.mode;
    if (!isEdge) return;
    const endpoints: EndpointRecord[] = s.session.allTrajectories().map((t) => ({
      id: t.id,
      kind: t.kind,
      status: t.status,
      steps: t.steps,
      exactTotal: t.exactTotal,
      figure: Float64Array.from(t.figure), // clone NOW — live slot figures alias session state
    }));
    const run = captureRun({
      result: s.session.result(), // best-headline, selection-independent (reference cell included)
      endpoints,
      maxSteps: s.maxSteps, // the LIVE caps — deliberately not the snapshot's construction values
      plateauRelEps: s.plateauRelEps,
      archivedAt: Date.now(),
    });
    void archive
      .put(run)
      .then(async (r) => {
        // 'inserted' or 'existing' both point Star at the record for THIS run's content
        store.set({ archivedRunId: r.id, library: await archive.list() });
      })
      .catch(() => {});
  });

  // Startup: migrate legacy manual saves (starred; exactly-once — see archive.ts), then mirror
  // the archive into the store. Fire-and-forget; a failed migration retries next startup.
  void (async () => {
    await migrateLegacySaves(archive);
    await refreshLibrary();
  })().catch(() => {});

  mountLibrary(libraryRoot, {
    // Open = the loaded review mode: the run's best endpoint under its OWN stored snapshot
    // (GUI-reproducibility) — exactly how "Load file…" memos display.
    onOpenRun: (id) => {
      void archive
        .get(id)
        .then((run) => {
          if (!run) return;
          store.set({ loaded: toLoadedResult(run), mode: 'idle' });
          renderFrame();
        })
        .catch(() => {});
    },
    onToggleStar: toggleStar,
    onSetFilter: (patch) => store.set({ libraryFilter: { ...store.get().libraryFilter, ...patch } }),
    onSetSort: (sort) => store.set({ librarySort: sort }),
    onExport: () => {
      void archive
        .exportAll()
        .then((x) =>
          downloadJson(
            serializeLibrary(x),
            `diagram-evolver-library-${new Date().toISOString().slice(0, 10)}.json`,
          ),
        )
        .catch(() => {});
    },
    onImportFile: (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return; // not JSON — nothing to import
      }
      void archive
        .importAll(raw)
        .then(refreshLibrary)
        .catch(() => {});
    },
  });

  // READINGS strip: toggles persist immediately (prefs) but bite at the NEXT session only —
  // the live session's cfg is a construction-time snapshot (spec: carrier toggles).
  mountCarrierStrip(readingsRoot, {
    onToggleCarrier: (id) => {
      const cur = store.get().disabledCarriers;
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      saveDisabledCarriers(next, knownIds); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ disabledCarriers: next }); // pending only — the live session is untouched
    },
  });
  // The interactive reading key (hover a chip → its measurement geometry on a sample line).
  // Mounted once AFTER the strip (it appends into the strip's <details>); self-contained.
  mountReadingsDiagram(readingsRoot);

  // SCORING panel: same pattern as the readings strip — persist immediately (prefs), pending in
  // the store, bite at the NEXT session (sessions snapshot their cfg).
  const setScoring = (next: ScoringValues): void => {
    saveScoringValues(next); // persist FIRST: survives Reset, new seeds, and reloads
    store.set({ scoring: next }); // pending only — the live session is untouched
  };
  // WEIGHT SETS: the built-in presets + the user's saved / learned sets (src/weightSets.ts), one
  // list shared by the Scoring panel (select / save / delete) and the Systems tab (rank under each)
  let userSets: WeightSet[] = loadWeightSets();
  const allWeightSets = (): readonly WeightSet[] => [...BUILTIN_WEIGHT_SETS, ...userSets];
  const setUserSets = (next: WeightSet[]): void => {
    userSets = next;
    saveWeightSets(userSets);
    store.set({}); // re-render the panel chips and the rankings
  };
  // The panel's PENDING marks compare its values with the RUNNING evolution, so they mean
  // something only on Evolve: every other tab that shows the panel scores under its values at
  // once. The tab switcher (below) keeps activeTab current and re-renders the panel on a switch.
  let activeTab: TabId = 'evolve';
  function renderScoringPanel(): void {
    const s = store.get();
    updateScoringPanel(scoringRoot, {
      pending: s.scoring,
      live: readScoringValues(s.session.cfg),
      sets: allWeightSets(),
      showPending: activeTab === 'evolve',
    });
  }
  mountScoringPanel(scoringRoot, {
    onSetValue: (id, value) => setScoring(completeValues({ ...store.get().scoring, [id]: value })),
    onApplyPreset: (presetId) => {
      const set = allWeightSets().find((p) => p.id === presetId);
      if (set) setScoring(completeValues(set.values));
    },
    onSaveWeightSet: (label) => setUserSets([...userSets, makeWeightSet(label, store.get().scoring)]),
    onDeleteWeightSet: (id) => setUserSets(userSets.filter((w) => w.id !== id)),
  });
  mountScoringDiagram(scoringRoot); // picture key for the options (after the panel exists)
  mountScoreExplainer(explainerRoot);

  // OPTIMIZER pod: same pending/live pattern — persist immediately, bite at the NEXT session.
  mountOptimizerPod(optimizerRoot, {
    onSelectOptimizer: (mode) => {
      saveOptimizer(mode); // persist FIRST: survives Reset, new seeds, and reloads
      store.set({ optimizer: mode }); // pending only — the live session is untouched
    },
  });

  // GLOSSARY: static read-only reference. Mounts once (no pending/live state, no callbacks, no
  // per-notify update) — the browser tracks its own fold state, like the Readings strip.
  mountGlossary(glossaryRoot);

  // Sticky selection: the ONLY place selectedId changes besides newSession — a thumbnail click
  // (the reference cell included: it selects via the sentinel REFERENCE_ID like any thumbnail).
  stripRoot.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest('.traj, .refcell') as HTMLElement | null;
    if (!cell || store.get().loaded) return;
    const id = Number(cell.dataset.id);
    if (!Number.isFinite(id) || id === store.get().selectedId) return;
    mainView = createViewport(); // re-frame the main canvas around the newly selected figure
    store.set({ selectedId: id });
    renderFrame();
  });

  // structural render (only on notify: new seed, mode change, selection, toggle, load)
  store.subscribe((s: AppState) => {
    renderDataPanel(dataRoot, s.loaded ? s.loaded.data : liveData);
    updateControls(controlsRoot, s);
    // pending = the stored toggle set; live = the SESSION's snapshotted cfg (never the pending
    // one), so the strip's pending marks/hint are honest about the running objective
    updateCarrierStrip(readingsRoot, {
      pendingDisabled: new Set(s.disabledCarriers),
      liveDisabled: new Set(s.session.cfg.carriers?.disabled ?? []),
    });
    // pending = the stored values; live = read back from the SESSION's snapshotted cfg
    const liveScoring = readScoringValues(s.session.cfg);
    renderScoringPanel();
    updateScoreExplainer(explainerRoot, liveScoring);
    updateOptimizerPod(optimizerRoot, {
      pending: s.optimizer,
      // the LIVE layer is a fact about the session INSTANCE, never a stored setting
      live: s.session instanceof HopSession ? 'basinhop' : 'multistart',
    });
    updateLibrary(libraryRoot, {
      library: s.library,
      filter: s.libraryFilter,
      sort: s.librarySort,
      archivedRunId: s.archivedRunId,
    });
    caption.textContent = s.loaded
      ? s.loaded.figureSeed < 0
        ? `Loaded — imported figure, scored under the live objective (data seed ${s.loaded.dataSeed})`
        : `Loaded — figure seed ${s.loaded.figureSeed}, data seed ${s.loaded.dataSeed}, ${s.loaded.steps} steps${s.loaded.convergedByCap ? ' (by cap)' : ''}`
      : liveCaption(s); // same live caption at every mode — nothing is cleared at 'done'
  });

  /** The live caption (also frozen as-is at 'done' — persistent-results spec). */
  function liveCaption(s: Readonly<AppState>): string {
    return `figure seed ${s.figureSeed} · data seed ${s.dataSeed} · step ${statusLine(s).steps} · max ${s.maxSteps} steps/trajectory`;
  }

  /** Live status line over ALL trajectories: overall mode + per-status counts. */
  function statusLine(s: Readonly<AppState>): { text: string; steps: number } {
    const trajs = s.session.allTrajectories();
    const steps = trajs.reduce((mx, t) => Math.max(mx, t.steps), 0);
    const n = (st: string): number => trajs.filter((t) => t.status === st).length;
    const parts: string[] = [s.session.status === 'done' ? 'done' : s.mode];
    if (n('running') > 0) parts.push(`${n('running')} live`);
    if (n('plateaued') > 0) parts.push(`${n('plateaued')} converged`);
    if (n('capped') > 0) parts.push(`${n('capped')} capped`);
    return { text: parts.join(' · '), steps };
  }

  function renderFrame(): void {
    const s = store.get();
    if (s.loaded) {
      // a loaded result is static: snap a fresh fixed viewport around it once per render
      const view = updateViewport(createViewport(), s.loaded.figure, posited, 1);
      renderCanvas(canvas, s.loaded.figure, view, { labels: s.loaded.data.labels, frame: posited });
      stripRoot.innerHTML = '';
      renderScorePanel(scoreRoot, {
        breakdown: s.loaded.score,
        steps: s.loaded.steps,
        status: 'loaded',
        // the cfg the LOADED result was scored under (stale snapshots: weight 0, mode 'weak',
        // unit 'carriers', residue 1, inked-fraction weight 0 — the defensive readers)
        coincidenceWeight: coinWeightOf(s.loaded.configSnapshot),
        coincidenceMode: coinModeOf(s.loaded.configSnapshot),
        aggregationUnit: unitOf(s.loaded.configSnapshot),
        matchBonus: matchBonusOf(s.loaded.configSnapshot),
        looksResidue: looksResidueOf(s.loaded.configSnapshot),
        inkedFractionWeight: inkWeightOf(s.loaded.configSnapshot),
      });
      return;
    }
    // STICKY selection drives the display: session.best() is deliberately absent here. The
    // reference cell (sentinel id) displays exactly like a trajectory — figure + full breakdown.
    const all = s.session.allTrajectories();
    const st = statusLine(s);
    if (s.selectedId === REFERENCE_ID && reference) {
      updateViewport(mainView, reference.figure, posited); // same expand-only viewport rule
      renderCanvas(canvas, reference.figure, mainView, { labels: liveData.labels, frame: posited });
      renderScorePanel(scoreRoot, {
        breakdown: reference.breakdown,
        steps: st.steps,
        status: `reference bars (not evolved) · ${st.text}`,
        coincidenceWeight: coinWeightOf(s.session.cfg), // the reference scores under session.cfg
        coincidenceMode: coinModeOf(s.session.cfg),
        aggregationUnit: unitOf(s.session.cfg),
        matchBonus: matchBonusOf(s.session.cfg),
        looksResidue: looksResidueOf(s.session.cfg),
        inkedFractionWeight: inkWeightOf(s.session.cfg),
      });
    } else {
      const sel = s.session.detail(s.selectedId) ?? s.session.detail(all[0]?.id ?? 0);
      if (sel) {
        updateViewport(mainView, sel.figure, posited); // expand-only lerp; never refits
        renderCanvas(canvas, sel.figure, mainView, { labels: liveData.labels, frame: posited });
        renderScorePanel(scoreRoot, {
          breakdown: sel.breakdown,
          steps: st.steps,
          status: st.text,
          coincidenceWeight: coinWeightOf(s.session.cfg),
          coincidenceMode: coinModeOf(s.session.cfg),
          aggregationUnit: unitOf(s.session.cfg),
          matchBonus: matchBonusOf(s.session.cfg),
          looksResidue: looksResidueOf(s.session.cfg),
          inkedFractionWeight: inkWeightOf(s.session.cfg),
        });
      }
    }
    renderTrajStrip(stripRoot, all, stripState, s.selectedId, reference);
  }

  function loop(): void {
    if (!root.isConnected) return; // app torn down (root removed) — stop the rAF loop
    const s = store.get();
    if (s.mode === 'running' && !s.loaded) {
      const session = s.session;
      // hop mode steps fewer times per frame: one L-BFGS iteration ≫ one Adam step in evals
      const perFrame = session instanceof HopSession ? config.basinhop.stepsPerFrame : config.stepsPerFrame;
      for (let i = 0; i < perFrame && session.status !== 'done'; i++) session.step();
      if (session.status === 'done') store.set({ mode: 'done' }); // done-edge: auto-archive + Star arm; display untouched
      // update the caption's live step count without rebuilding the data panel every frame
      caption.textContent = liveCaption(s);
    }
    renderFrame();
    requestAnimationFrame(loop);
  }

  // ── SANDBOX + TABS (2026-12-04 design doc: tabs, sandbox and bar-chart census) ─────────────
  // The sandbox scores under the PENDING scoring setup (what the Scoring panel shows now), memoized
  // on the store fields it is composed from so the sandbox's bars cache keys on a stable object.
  let pendingCfgMemo: { key: readonly unknown[]; cfg: Config } | null = null;
  const pendingCfg = (): Config => {
    const s = store.get();
    const key = [s.scoring, s.disabledCarriers, s.optimizer];
    if (!pendingCfgMemo || key.some((k, i) => k !== pendingCfgMemo!.key[i])) {
      pendingCfgMemo = {
        key,
        cfg: sessionCfg({ disabledCarriers: s.disabledCarriers, scoring: s.scoring, optimizer: s.optimizer }),
      };
    }
    return pendingCfgMemo.cfg;
  };
  /** The figure the Evolve canvas is showing right now (loaded, reference, or the selection). */
  /** The figure shown on the Evolve tab and the data seed it was made for. */
  const evolveFigure = (): { figure: Float64Array; dataSeed: number } | null => {
    const s = store.get();
    if (s.loaded) return { figure: s.loaded.figure, dataSeed: s.loaded.dataSeed };
    if (s.selectedId === REFERENCE_ID && reference) return { figure: reference.figure, dataSeed: s.dataSeed };
    const f = s.session.detail(s.selectedId)?.figure;
    return f ? { figure: f, dataSeed: s.dataSeed } : null;
  };
  const sandboxRoot = root.querySelector('#sandboxtab') as HTMLElement;
  // ONE system library shared by the Systems, Sandbox and Competition tabs
  const library = createSystemLibrary();
  // ONE counterexample gallery: the repo's claims + yours (Sandbox saves, Gallery tab judges)
  const gallery = createGalleryStore();
  const sandbox: SandboxApi = mountSandbox(sandboxRoot, {
    getCfg: pendingCfg,
    getEvolveFigure: evolveFigure,
    library,
    gallery,
  });
  // late-bound: the Systems tab's "Open in Sandbox" needs the tab switcher, built just below
  let selectTab: (id: TabId) => void = () => {};
  const cfgForValues = (values: ScoringValues): Config => {
    const st = store.get();
    return sessionCfg({ disabledCarriers: st.disabledCarriers, scoring: completeValues(values), optimizer: st.optimizer });
  };
  // ONE source of system scores (setup, view, score data) for the Systems and Database tabs
  const systemScores = createSystemScores({ getCfg: pendingCfg, library, getWeightSets: () => allWeightSets(), cfgForValues });
  const systemsTab = mountSystemsTab(root.querySelector('#systemstab') as HTMLElement, {
    getCfg: pendingCfg,
    openInSandbox: (f, dataSeed) => {
      sandbox.setFigure(f, dataSeed);
      selectTab('sandbox');
    },
    library,
    scores: systemScores,
  });
  const databaseTab = mountDatabaseTab(root.querySelector('#databasetab') as HTMLElement, {
    getCfg: pendingCfg,
    openInSandbox: (f, dataSeed) => {
      sandbox.setFigure(f, dataSeed);
      selectTab('sandbox');
    },
    library,
    scores: systemScores,
    cfgForValues,
    currentValues: () => store.get().scoring,
    saveWeightSet: (set) => setUserSets([...userSets, set]),
  });
  const competitionTab = mountCompetitionTab(root.querySelector('#competitiontab') as HTMLElement, {
    getCfg: pendingCfg,
    openInSandbox: (f, dataSeed) => {
      sandbox.setFigure(f, dataSeed);
      selectTab('sandbox');
    },
    library,
  });
  (root.querySelector('#tosandbox') as HTMLButtonElement).addEventListener('click', () => {
    const f = evolveFigure();
    if (!f) return;
    sandbox.setFigure(f.figure, f.dataSeed);
    selectTab('sandbox');
  });
  const galleryTab = mountGalleryTab(root.querySelector('#gallerytab') as HTMLElement, {
    getCfg: pendingCfg,
    gallery,
    openInSandbox: (f, dataSeed) => {
      sandbox.setFigure(f, dataSeed); // the sandbox switches to the claim's own data
      selectTab('sandbox');
    },
  });
  const casesTab = mountCasesTab(root.querySelector('#casestab') as HTMLElement, {
    getBaseCfg: () => config,
    openInSandbox: (f, dataSeed) => {
      sandbox.setFigure(f, dataSeed);
      selectTab('sandbox');
    },
  });
  const strategiesTab = mountStrategiesTab(root.querySelector('#strategiestab') as HTMLElement, { getBaseCfg: () => config });
  const sections = Object.fromEntries(
    [...root.querySelectorAll<HTMLElement>('main[data-tab]')].map((el) => [el.dataset.tab, el]),
  ) as Record<TabId, HTMLElement>;
  const evolveSide = root.querySelector('#evolveside') as HTMLElement;
  const sandboxSide = sandboxRoot.querySelector('.sidepane') as HTMLElement;
  const systemsSide = root.querySelector('#systemstab .sidepane') as HTMLElement;
  const databaseSide = root.querySelector('#databasetab .sidepane') as HTMLElement;
  const tabs = mountTabs(
    root.querySelector('#tabbar') as HTMLElement,
    sections,
    [
      {
        // ONE Scoring panel, moved to whichever tab shows it (its state is the same object)
        el: scoringRoot,
        slots: {
          evolve: { parent: evolveSide, before: optimizerRoot },
          // after the comparison (the sandbox's headline), before the full score breakdown
          sandbox: { parent: sandboxSide, before: sandboxSide.querySelector<HTMLElement>('.sbxscore') },
          // under the database's scoring summary, so toggling an option re-ranks the systems beside it
          database: { parent: databaseSide, before: null },
          systems: { parent: systemsSide, before: systemsSide.querySelector<HTMLElement>('.syscensus') },
        },
      },
    ],
    (id) => {
      activeTab = id;
      renderScoringPanel();
      if (id === 'sandbox') sandbox.refresh();
      if (id === 'systems') systemsTab.refresh();
      if (id === 'database') databaseTab.refresh();
      if (id === 'competition') competitionTab.refresh();
      if (id === 'gallery') galleryTab.refresh();
      if (id === 'cases') casesTab.refresh();
      if (id === 'strategies') strategiesTab.refresh();
    },
    typeof location !== 'undefined' ? tabFromHash(location.hash) : 'evolve',
  );
  selectTab = tabs.select;
  // a scoring / data change re-scores the sandbox and re-reads the systems (no-ops while hidden)
  store.subscribe(() => {
    sandbox.refresh();
    systemsTab.refresh();
    databaseTab.refresh();
    galleryTab.refresh();
  });

  store.set({}); // first structural render
  renderFrame();
  requestAnimationFrame(loop);
}
