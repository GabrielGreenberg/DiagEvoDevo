// src/ui/databaseTab.ts
//
// The DATABASE tab (Gabriel, 2026-12-11: "a database of all possible systems … we don't need all
// possible readings, just these"): every complete system over the database readings (config
// systems.database.readings), found by `npm run enumerate -- --database` and scored on a fixed set
// of datasets by `npm run database` (core/systems/database.ts; bundled as database.json), plus the
// built-in systems and the ones in your library — ranked by their average score.
//
// The ranking is always over the DATABASE readings with the scoring options you have now (the
// Scoring panel; the readings switched on in the app are a separate choice). A weight change
// re-ranks at once from stored raw terms. A structural option the bundle was not scored under is
// scored here in the background — your systems, the built-ins and the `fillTop` best bundled systems
// under Default; "Score all" does the rest — and kept (localStorage) apart from the bundle.

import type { Config } from '../config';
import { readScoringValues, type ScoringValues } from '../scoringOptions';
import { seedToDataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { allCarriers } from '../core/measurements/registry';
import { BUILTIN_SYSTEMS } from '../core/systems/builtins';
import { FAMILY_LABELS, bundleDefinitions, bundleTwins, databaseCfg, familyCfg, type DataFamily, drawsInFigureSpace, databaseSeeds, isDatabaseBundle, systemFamily, type DatabaseBundle } from '../core/systems/database';
import { familyLabel, type FamilyInfo } from '../core/systems/families';
import { LINEAR_KEYS, emptyDb, fillSteps, linearWeights, missing, rank, structuralSignature, type RankRow, type ScoreDbData, type SetupTable } from '../core/systems/scoreDb';
import { learnWeights, marginRows, summarize, weightRanges, type SweepSummary } from '../core/systems/sweep';
import type { RepSystem } from '../core/systems/system';
import { defineLazyTable, exportScoreDb, importScoreDb, loadScoreDb, saveScoreDb, unpack } from '../persistence/scoreDb';
import { boundsOf, learnableWeights, makeWeightSet, representable, valuesWithWeights, type WeightSet } from '../weightSets';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import type { SystemLibrary } from './systemLibrary';
import { systemFromDefinition, type SystemDefinition } from '../core/systems/define';

export interface DatabaseDeps {
  getCfg(): Config;
  /** Hand a figure to the Sandbox, with the data seed it was drawn for. */
  openInSandbox(f: Figure, dataSeed: number): void;
  library: SystemLibrary;
  /** Every weight set (built-in presets first). The ranking shows a column per set. */
  getWeightSets(): readonly WeightSet[];
  /** The full scoring setup a set of values stands for. */
  cfgForValues(values: ScoringValues): Config;
  /** The scoring values as the panel stands (what a learned set starts from). */
  currentValues(): ScoringValues;
  saveWeightSet(set: WeightSet): void;
  /** The bundled database (default: the lazily imported database.json). */
  loadBundle?: () => Promise<unknown>;
}

export interface DatabaseApi {
  refresh(): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function mountDatabaseTab(root: HTMLElement, deps: DatabaseDeps): DatabaseApi {
  root.innerHTML = `
    <section class="syspane dbpane">
      <div class="sysintro muted">Every complete representational system over the database readings, each drawn by the solver and scored on the same datasets, ranked by its average score under the scoring options you have now. A complete system fixes four independent readings per segment: each is held still, carries label order, or carries the values. Change a weight and the ranking updates at once. The built-in systems and the ones in your library are ranked with them.</div>
      <div class="muted dbinfo"></div>
      <div class="sysctl"><label title="Which datasets the systems are scored on (the same seeds, two kinds of data)">data <select class="dbfamily"></select></label> <label title="The Database tab's default view: these two penalty strengths at 2, whatever the Scoring panel says. Untick to rank under the Scoring panel exactly."><input type="checkbox" class="dbview" checked> penalties at 2 (meaningless variation, ink on page)</label> <label title="Bins: the chance, per round, of wrongly calling any system worse than the bin's leader (Holm-corrected). Lower: fewer, wider bins; higher: more, finer bins.">bins α <input type="range" class="dbalpha" min="0" max="100" step="1"> <span class="dbalphav"></span></label></div>
      <div class="sysctl"><label>find <input class="dbfilter" type="search" placeholder="e.g. length, tilt, Bar"></label> <label title="One row per family: what the data controls in the drawings (length, position, angle; what is held still), whichever way the figure points and wherever its still parts sit. The row shows the family's best system; open it for the rest. x↔y twin: the same drawings with x and y swapped."><input type="checkbox" class="dbgroup" checked> group by family</label> <label title="Show only systems whose drawings hold every reading exactly, the held-still ones included. A loose system's key says a reading is held still, but its best drawing lets it drift (e.g. a tilt said to be still that wanders a little), so its score is for a drawing its key does not describe. Built-ins and your systems are always shown."><input type="checkbox" class="dbexact"> exact systems only</label> <span class="muted dbbars"></span></div>
      <div class="syswide"><table class="sbxterms dbtable"><thead><tr><th title="Rank bin: the systems in one bin cannot be told apart from the bin's leader on these datasets (one-sided paired t-test, Holm-corrected at 5%); every system in the next bin is shown worse than this bin's leader.">bin</th><th></th><th>system</th><th>mean score</th><th title="95% interval of the mean over the datasets. ≈ before a rank: not reliably different from the system above.">± (95%)</th><th>wins</th><th title="bin under the Default scoring setup (in this view)">Default</th><th></th></tr></thead><tbody></tbody></table></div>
      <div class="sysctl"><button class="dbmore">Show more</button></div>
    </section>
    <aside class="sidepane">
      <div class="panel sysrank">
        <h3>Database</h3>
        <div class="muted sysrankinfo"></div>
        <div class="sysctl"><button class="dbscoreall" hidden>Score all</button></div>
        <details class="sysbysets"><summary class="muted">Ranks under each weight set</summary>
          <div class="muted sysnote2">Rank of each shown system under every weight set (hover a rank for its mean score). Save weight sets from the Scoring panel's “save as…”.</div>
          <div class="syswide"><table class="sbxterms syssettable"><thead></thead><tbody></tbody></table></div>
        </details>
        <details class="syslearn"><summary class="muted">Learn a weight set</summary>
          <div class="muted sysnote2">The smallest change to the current weights under which the chosen system beats every other scored system on every dataset (by at least <span class="syslearnmargin"></span>).</div>
          <div class="sysctl"><label>make <select class="syslearntarget"></select> win</label> <button class="syslearnrun">Learn</button></div>
          <div class="syslearnout"></div>
        </details>
        <div class="sysrankbtns"><button class="sysdbexport" title="Download the scores computed here (not the bundled ones) as a JSON file">Export database</button> <label class="sysdbimportlbl"><span class="filebtn">Import…</span><input type="file" accept=".json,application/json" class="sysdbimport" hidden></label></div>
      </div>
    </aside>
    <div class="dbpop" hidden>
      <div class="dbpopbox" role="dialog" aria-modal="true" aria-labelledby="dbpoptitle">
        <div class="dbpophead"><span class="dbpoptitle" id="dbpoptitle"></span><button class="dbpopclose" title="Close (Esc)" aria-label="Close">×</button></div>
        <div class="muted dbpopspec"></div>
        <canvas class="dbpopcanvas"></canvas>
      </div>
    </div>`;
  const q = <T extends HTMLElement>(sel: string): T => root.querySelector(sel) as T;
  const info = q<HTMLElement>('.dbinfo');
  const barsLine = q<HTMLElement>('.dbbars');
  const filter = q<HTMLInputElement>('.dbfilter');
  const familySel = q<HTMLSelectElement>('.dbfamily');
  const viewBox = q<HTMLInputElement>('.dbview');
  const alphaIn = q<HTMLInputElement>('.dbalpha');
  const alphaOut = q<HTMLElement>('.dbalphav');
  const groupBox = q<HTMLInputElement>('.dbgroup');
  const exactBox = q<HTMLInputElement>('.dbexact');
  exactBox.checked = deps.getCfg().systems.database.exactOnly;
  /** Bundle systems whose still readings are not held exactly (FoundSystem.loose > systems.solver.exactTol). */
  let looseIds = new Set<string>();
  /** Families opened in the grouped view (family keys). */
  const opened = new Set<string>();
  // α on a log slider, 0.001 … 0.2
  const A_LO = 0.001;
  const A_HI = 0.2;
  const alphaOf = (k: number): number => Number((A_LO * Math.pow(A_HI / A_LO, k / 100)).toPrecision(2));
  alphaIn.value = String(Math.round((100 * Math.log(deps.getCfg().systems.database.bins.alpha / A_LO)) / Math.log(A_HI / A_LO)));
  const alpha = (): number => alphaOf(Number(alphaIn.value));
  alphaOut.textContent = String(alpha());
  familySel.innerHTML = deps.getCfg().systems.database.families.map((f) => `<option value="${esc(f)}">${esc(FAMILY_LABELS[f])}</option>`).join('');
  /** The tab's VIEW of a database cfg: the chosen data family, and (ticked) the view's strengths. */
  const viewed = (cfg: Config, withView = true): Config => {
    const family = familySel.value as DataFamily;
    const fc = familyCfg(cfg, family);
    const v = withView && viewBox.checked ? familyCfg(databaseCfg(deps.cfgForValues({ ...readScoringValues(fc), ...fc.systems.database.view })), family) : fc;
    // α is a VIEW of the bins (not part of any score): the stored per-dataset scores are re-binned
    const db0 = v.systems.database;
    return { ...v, systems: { ...v.systems, database: { ...db0, bins: { ...db0.bins, alpha: alpha() } } } };
  };

  const body = q<HTMLElement>('.dbtable tbody');
  const moreBtn = q<HTMLButtonElement>('.dbmore');
  const rankInfo = q<HTMLElement>('.sysrankinfo');
  const scoreAllBtn = q<HTMLButtonElement>('.dbscoreall');
  const setHead = q<HTMLElement>('.syssettable thead');
  const setBody = q<HTMLElement>('.syssettable tbody');
  let shown = deps.getCfg().systems.database.show;

  // ── the bundle (read-only) and your scores (localStorage), kept apart ───────────────────
  let bundle: DatabaseBundle | null = null;
  let bundleState: 'loading' | 'ready' | 'none' = 'loading';
  let bundled: RepSystem[] = [];
  let bundledDefs = new Map<string, SystemDefinition>();
  let bundledDb: ScoreDbData = emptyDb();
  /** Built-in id → the bundle system it is (bundleTwins); the built-in itself is not ranked. */
  let twinOf = new Map<string, string>();
  /** The row standing for a built-in: its bundle twin, or itself. */
  const rowOf = (builtinId: string): string => twinOf.get(builtinId) ?? builtinId;
  // FAMILIES (core/systems/families.ts): stored in the bundle per system; a system the bundle does
  // not hold (a built-in without a twin, yours) is drawn on the family datasets once, here
  const famMemo = new Map<string, FamilyInfo>();
  const familyOfSystem = (s: RepSystem): FamilyInfo => {
    let f = famMemo.get(s.id);
    if (!f) famMemo.set(s.id, (f = systemFamily(s, databaseCfg(deps.getCfg()))));
    return f;
  };
  const isBuiltin = (id: string): boolean => BUILTIN_SYSTEMS.some((s) => s.id === id) || [...twinOf.values()].includes(id);
  const mine = loadScoreDb();
  void (deps.loadBundle ?? (() => import('../core/systems/database.json').then((m: { default: unknown }) => m.default)))()
    .then((b) => {
      if (isDatabaseBundle(b)) {
        bundle = b;
        const defs = bundleDefinitions(b, databaseCfg(deps.getCfg()));
        bundledDefs = new Map(defs.map((d) => [d.id, d]));
        bundled = defs.map(systemFromDefinition);
        famMemo.clear();
        const tol = deps.getCfg().systems.solver.exactTol;
        looseIds = new Set();
        b.systems.forEach((x, i) => {
          if (x.family && bundled[i]) famMemo.set(bundled[i]!.id, x.family);
          if (bundled[i] && !((x.loose ?? Infinity) <= tol)) looseIds.add(bundled[i]!.id);
        });
        // a built-in that IS a bundle system (same system key) is ranked once, under the bundle's
        // canonical drawing and the built-in's name (database.ts bundleTwins)
        twinOf = bundleTwins(BUILTIN_SYSTEMS, b, bundled, databaseCfg(deps.getCfg()));
        for (const [bi, id] of twinOf) {
          const k = bundled.findIndex((s) => s.id === id);
          const named = BUILTIN_SYSTEMS.find((s) => s.id === bi)!;
          if (k >= 0) bundled[k] = { ...bundled[k]!, name: named.name }; // its note keeps the spec in words
        }
        bundledDb = unpack(b.scores);
        bundleState = 'ready';
      } else bundleState = 'none';
      merged = null;
      render();
    })
    .catch(() => {
      bundleState = 'none';
      render();
    });

  /** The bundle's cells under your own (yours never overwrite the bundle's, and are saved alone). */
  let merged: ScoreDbData | null = null;
  const db = (): ScoreDbData => {
    if (merged) return merged;
    // per setup, lazily: a setup is merged (and the bundle's unpacked) only when a view reads it
    const m = emptyDb();
    for (const sig of new Set([...Object.keys(bundledDb.setups), ...Object.keys(mine.setups)]))
      defineLazyTable(m.setups, sig, () => {
        const into: SetupTable = { signature: sig, createdAt: 0, entries: {} };
        for (const src of [bundledDb, mine]) {
          const t = src.setups[sig];
          if (!t) continue;
          into.createdAt ||= t.createdAt;
          for (const [id, bySeed] of Object.entries(t.entries)) into.entries[id] = { ...(into.entries[id] ?? {}), ...bySeed };
        }
        return into;
      });
    return (merged = m);
  };
  const remember = (cfg: Config, id: string, seed: number): void => {
    // a cell just scored lives in `merged`; copy it into yours (what is saved)
    const sig = structuralSignature(cfg);
    const cell = merged?.setups[sig]?.entries[id]?.[seed];
    if (!cell) return;
    const t = (mine.setups[sig] ??= { signature: sig, createdAt: Date.now(), entries: {} });
    (t.entries[id] ??= {})[seed] = cell;
  };

  // ── which systems, which setup, which datasets ──────────────────────────────────────────
  // a built-in or library system that draws outside the figure space (config figureSpace: no
  // negative coordinates — the bars hanging below the axis) is banned, as the bundle's own are
  // (database.ts scoreSystemsSteps); checked once per system and setting
  const inSpace = new Map<string, boolean>();
  const allowed = (s: RepSystem): boolean => {
    const cfg = cfgNow();
    const key = `${s.id}|${JSON.stringify(cfg.figureSpace)}`;
    let ok = inSpace.get(key);
    if (ok === undefined) inSpace.set(key, (ok = drawsInFigureSpace(s, seeds(), cfg)));
    return ok;
  };
  const systems = (): RepSystem[] => {
    const out: RepSystem[] = BUILTIN_SYSTEMS.filter((s) => !twinOf.has(s.id) && allowed(s));
    const seen = new Set(BUILTIN_SYSTEMS.map((s) => s.id));
    for (const s of deps.library.all())
      if (!seen.has(s.id)) {
        seen.add(s.id);
        if (allowed(s)) out.push(s);
      }
    const builtinRows = new Set(twinOf.values()); // a built-in's own row is always shown
    for (const s of bundled)
      if (!seen.has(s.id)) {
        seen.add(s.id);
        if (exactBox.checked && looseIds.has(s.id) && !builtinRows.has(s.id)) continue;
        out.push(s); // the bundle holds only systems inside the figure space
      }
    return out;
  };
  const cfgNow = (): Config => viewed(databaseCfg(deps.getCfg()));
  const seeds = (): number[] => bundle?.seeds ?? databaseSeeds(deps.getCfg());
  let setMemo: { sets: readonly WeightSet[]; base: Config; cfgs: Config[] } | null = null;
  const setCfgs = (): { set: WeightSet; cfg: Config }[] => {
    const sets = deps.getWeightSets();
    const base = deps.getCfg();
    const same = setMemo && setMemo.base === base && setMemo.sets.length === sets.length && setMemo.sets.every((w, i) => w === sets[i]);
    if (!same) setMemo = { sets, base, cfgs: sets.map((w) => databaseCfg(deps.cfgForValues(w.values))) };
    // a weight set keeps its own strengths; it is read on the chosen data family
    return sets.map((set, i) => ({ set, cfg: viewed(setMemo!.cfgs[i]!, false) }));
  };
  const defaultCfg = (): Config => {
    const d = setCfgs().find((x) => x.set.id === 'default')?.cfg;
    return d ? viewed(d) : cfgNow();
  };

  // ranking memo: recombining every system is cheap, but not free at ~thousands × datasets (a
  // ranking of the whole database takes ~0.3 s). A background fill writes into ONE setup's table,
  // so each ranking is keyed by its own setup's write count: filling a new setup leaves the
  // Default bins alone.
  const written = new Map<string, number>(); // structural signature → cells written by the fill
  type RankKey = { db: ScoreDbData; sig: string; w: string; n: number; v: number };
  const keyOf = (d: ScoreDbData, cfg: Config, n: number): RankKey => {
    const sig = structuralSignature(cfg);
    return { db: d, sig, w: JSON.stringify(linearWeights(cfg)), n, v: written.get(sig) ?? 0 };
  };
  const sameKey = (a: RankKey, b: RankKey): boolean => a.db === b.db && a.sig === b.sig && a.w === b.w && a.n === b.n && a.v === b.v;
  let rankMemo: { rowsKey: RankKey; rows: RankRow[]; defKey: RankKey; def: Map<string, number> } | null = null;
  const ranking = (): { rows: RankRow[]; def: Map<string, number> } => {
    const cfg = cfgNow();
    const dcfg = defaultCfg();
    const sys = systems();
    const d = db();
    const rowsKey = keyOf(d, cfg, sys.length);
    const defKey = keyOf(d, dcfg, sys.length);
    const rows = rankMemo && sameKey(rankMemo.rowsKey, rowsKey) ? rankMemo.rows : rank(d, cfg, sys, seeds());
    // the BIN of each system under the Default setup (seen in the same view)
    const def = rankMemo && sameKey(rankMemo.defKey, defKey) ? rankMemo.def : new Map(rank(d, dcfg, sys, seeds()).map((r) => [r.systemId, r.bin]));
    rankMemo = { rowsKey, rows, defKey, def };
    return rankMemo;
  };

  // ── background scoring of what the setup is missing ─────────────────────────────────────
  let filling: { sig: string; all: boolean } | null = null;
  let fillToken = 0;
  /** What to score for cfg: yours and the built-ins, then the top `fillTop` under Default (or all). */
  const toScore = (cfg: Config, all: boolean): RepSystem[] => {
    const sys = systems();
    if (all) return sys;
    const byDefault = ranking().def;
    const lib = new Set(deps.library.all().map((s) => s.id));
    const mustHave = (s: RepSystem): boolean => isBuiltin(s.id) || lib.has(s.id);
    const best = sys
      .filter((s) => !mustHave(s) && byDefault.has(s.id))
      .sort((a, b) => byDefault.get(a.id)! - byDefault.get(b.id)!)
      .slice(0, cfg.systems.database.fillTop);
    return [...sys.filter(mustHave), ...best];
  };
  function ensureFilled(all = false): void {
    if (bundleState === 'loading') return;
    const cfg = cfgNow();
    const sig = structuralSignature(cfg);
    if (filling?.sig === sig && (filling.all || !all)) return;
    const jobs = [cfg, ...setCfgs().map((x) => x.cfg)].filter((c, i, a) => a.findIndex((x) => structuralSignature(x) === structuralSignature(c)) === i);
    const work = jobs.map((c) => ({ c, sys: toScore(c, all && structuralSignature(c) === sig) })).filter((j) => missing(db(), j.c, j.sys, seeds()).length > 0);
    if (!work.length) {
      filling = null;
      return;
    }
    const token = ++fillToken;
    filling = { sig, all };
    const d = db();
    const gens = work.map((j) => ({ c: j.c, todo: missing(d, j.c, j.sys, seeds()), g: fillSteps(d, j.c, j.sys, seeds()) }));
    let lastSave = Date.now();
    let lastRender = 0;
    const save = (): void => {
      saveScoreDb(mine);
      lastSave = Date.now();
    };
    const tick = (): void => {
      if (token !== fillToken) return;
      const t0 = Date.now();
      while (gens.length && Date.now() - t0 < 30) {
        const j = gens[0]!;
        const r = j.g.next();
        if (r.done) {
          for (const { system, seed } of j.todo) remember(j.c, system.id, seed);
          gens.shift();
        } else {
          const sig = structuralSignature(j.c);
          written.set(sig, (written.get(sig) ?? 0) + 1);
        }
      }
      if (Date.now() - lastSave > 3000) {
        for (const j of gens) for (const { system, seed } of j.todo) remember(j.c, system.id, seed);
        save();
      }
      if (!gens.length) {
        filling = null;
        save();
      }
      // re-rank and redraw at most every `fillRenderMs` while filling (a redraw costs far more than
      // a tick's work), and always at the end
      if (root.isConnected && !root.hidden && (!gens.length || Date.now() - lastRender >= cfg.systems.database.fillRenderMs)) {
        renderRanking();
        lastRender = Date.now();
      }
      if (gens.length) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  }
  scoreAllBtn.addEventListener('click', () => ensureFilled(true));

  // ── rendering ────────────────────────────────────────────────────────────────────────────
  const figMemo = new Map<string, Figure>();
  const refFigure = (s: RepSystem): Figure => {
    let f = figMemo.get(s.id);
    if (!f) {
      const src = s.source;
      const cfg = cfgNow();
      f = src.kind === 'extracted' ? Float64Array.from(src.figure) : s.realize(seedToDataSet(cfg.seeds.data, cfg), cfg);
      figMemo.set(s.id, f);
    }
    return f;
  };
  const readingLabel = (id: string): string => allCarriers(deps.getCfg()).find((c) => c.id === id)?.label ?? id;
  /** The four readings that DEFINE an enumerated system and their roles (the name only says what
   *  carries the data, so two systems can share a name and differ here). */
  const specLine = (s: RepSystem | undefined): string =>
    s && s.id.startsWith('enum-') ? `<div class="muted dbstill">${esc(s.note.replace(/^Found by enumeration: /, '').replace(/\.$/, ''))}</div>` : '';

  const unpackedSetups = (): number => Object.keys(bundledDb.setups).length;
  function renderInfo(): void {
    const cfg = deps.getCfg();
    const names = cfg.systems.database.readings.map(readingLabel).join(', ');
    if (bundleState === 'loading') info.textContent = 'Loading the database…';
    else if (!bundle) info.textContent = `No bundled database: run npm run database. Ranking the built-in systems and yours over the database readings (${names}).`;
    else
      info.textContent = `${bundle.systems.length.toLocaleString()} complete systems over ${bundle.readings.length} readings (${bundle.readings.map(readingLabel).join(', ')}), from ${bundle.enumeration.specCount.toLocaleString()} candidates (${bundle.enumeration.feasible.toLocaleString()} could be drawn exactly${bundle.enumeration.uncanonical ? `, ${bundle.enumeration.uncanonical.toLocaleString()} of them not at the standard levels and left out` : ''}${bundle.enumeration.outOfSpace ? `, ${bundle.enumeration.outOfSpace.toLocaleString()} of those only with negative coordinates, which are not allowed` : ''}). Each is drawn canonically: order at evenly spaced positions, held-still readings at standard levels (on the axis; horizontal, 45° or vertical), the score choosing among them. Each is scored on ${bundle.seeds.length} datasets under every combination of the Scoring panel's switches (${unpackedSetups()} distinct setups; strengths re-rank instantly, other numbers are scored here).`;
  }

  function renderRanking(): void {
    const cfg = cfgNow();
    const sys = systems();
    const byId = new Map(sys.map((s) => [s.id, s]));
    const { rows, def } = ranking();
    const total = sys.length;
    const scored = rows.filter((r) => r.n === seeds().length).length;
    const nSetups = Object.keys(db().setups).length;
    rankInfo.textContent =
      `${scored.toLocaleString()} of ${total.toLocaleString()} systems scored on all ${seeds().length} datasets under this scoring setup` +
      (filling ? ', scoring more…' : '.') +
      ` The database holds ${nSetups} scoring setup${nSetups === 1 ? '' : 's'}.` +
      (exactBox.checked && looseIds.size ? ` ${looseIds.size.toLocaleString()} loose systems hidden.` : '');
    scoreAllBtn.hidden = scored >= total || filling?.all === true;
    if (!scoreAllBtn.hidden) scoreAllBtn.textContent = `Score all ${total.toLocaleString()} under this setup (about ${Math.max(1, Math.round((missing(db(), cfg, sys, seeds()).length * cfg.systems.database.secondsPerCell) / 60))} min)`;
    const barsAt = rows.findIndex((r) => r.systemId === rowOf('bars'));
    const nBins = rows.length ? rows[rows.length - 1]!.bin : 0;
    barsLine.textContent = barsAt >= 0 ? `Bar chart is in bin ${rows[barsAt]!.bin} of ${nBins} (${rows.filter((r) => r.bin === rows[barsAt]!.bin).length} systems in it; position ${barsAt + 1} of ${rows.length.toLocaleString()} by mean).` : '';
    const needle = filter.value.trim().toLowerCase();
    const hay = (r: RankRow): string => `${r.name} ${byId.get(r.systemId)?.note ?? ''}`.toLowerCase();
    const hits = rows.map((r, i) => ({ r, i })).filter(({ r }) => !needle || hay(r).includes(needle));
    // grouped: one row per family (its best system, rows being sorted by mean), the rest on demand
    type Shown = { r: RankRow; i: number; fam?: { key: string; size: number; leader: boolean; twin: boolean } };
    let page: Shown[];
    let more: boolean;
    if (groupBox.checked) {
      const fams = new Map<string, { r: RankRow; i: number }[]>();
      for (const h of hits) {
        const s = byId.get(h.r.systemId);
        const k = s ? familyOfSystem(s).key : `?${h.r.systemId}`;
        (fams.get(k) ?? fams.set(k, []).get(k)!).push(h);
      }
      const groups = [...fams].slice(0, shown);
      more = fams.size > shown;
      page = groups.flatMap(([key, ms]) => {
        const variants = new Set<string>();
        const twinOf = (id: string): boolean => {
          const s = byId.get(id);
          const v = s ? familyOfSystem(s).variant : id;
          const seen = variants.has(v);
          variants.add(v);
          return seen;
        };
        const shownMs = opened.has(key) ? ms : ms.slice(0, 1);
        return shownMs.map((m, j) => ({ ...m, fam: { key, size: ms.length, leader: j === 0, twin: twinOf(m.r.systemId) } }));
      });
    } else {
      page = hits.slice(0, shown);
      more = hits.length > shown;
    }
    moreBtn.hidden = !more;
    const lib = new Set(deps.library.all().map((s) => s.id));
    body.innerHTML = page
      .map((row) => {
        const { r, i } = row;
        const d = def.get(r.systemId);
        const move = d === undefined ? '' : d === r.bin ? `${d}` : `${d} <span class="${d > r.bin ? 'pos' : 'neg'}">${d > r.bin ? '▲' : '▼'}</span>`;
        const builtin = isBuiltin(r.systemId);
        const add = builtin || lib.has(r.systemId) ? '' : `<button class="dbadd" data-id="${esc(r.systemId)}" title="Add to the Systems tab library">Add</button>`;
        const fam = (row as Shown).fam;
        const famCell = !fam
          ? ''
          : fam.leader
            ? `<div class="dbfam"><b>${esc(familyLabel(fam.key))}</b>${fam.size > 1 ? ` <button class="dbfamtoggle" data-fam="${esc(fam.key)}" title="${opened.has(fam.key) ? 'Hide' : 'Show'} the other systems of this family">${opened.has(fam.key) ? '−' : '+'}${fam.size - 1} more</button>` : ''}</div>`
            : '';
        const cls = [r.systemId === rowOf('bars') ? 'sysbaseline' : '', fam && !fam.leader ? 'dbmember' : ''].filter(Boolean).join(' ');
        return `<tr data-id="${esc(r.systemId)}"${cls ? ` class="${cls}"` : ''}><td class="num" title="position ${i + 1} by mean score">${r.bin}</td><td><canvas class="dbthumb" data-id="${esc(r.systemId)}" title="Click to enlarge"></canvas></td><td>${famCell}${esc(r.name)}${fam?.twin ? ' <span class="systag" title="The same drawings as a system above with x and y swapped">x↔y twin</span>' : ''}${builtin ? ' <span class="systag">built-in</span>' : lib.has(r.systemId) ? ' <span class="systag">yours</span>' : ''}${r.n < seeds().length ? ` <span class="muted">(${r.n})</span>` : ''}${specLine(byId.get(r.systemId))}</td><td class="num">${r.mean.toFixed(3)}</td><td class="num" title="spread across datasets (SD) ${r.sd.toFixed(3)}">±${r.pm.toFixed(3)}</td><td class="num">${(100 * r.winRate).toFixed(0)}%</td><td class="num">${move}</td><td><button class="dbopen" data-id="${esc(r.systemId)}">Sandbox</button>${add}</td></tr>`;
      })
      .join('');
    const frame = frameFromConfig(cfg);
    for (const c of body.querySelectorAll<HTMLCanvasElement>('canvas.dbthumb')) {
      const s = byId.get(c.dataset.id!);
      if (!s) continue;
      const fig = refFigure(s);
      const b = figureBounds(fig, frame);
      const m = 0.08 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      const view: Viewport = { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
      renderCanvas(c, fig, view, { frame, page: cfg.pageBounds, pad: 2, lineWidth: 1.5 });
    }
    // one column per weight set: the rank of each SHOWN system under it
    const cols = setCfgs().map(({ set, cfg: c }) => {
      const rs = rank(db(), c, sys, seeds());
      return { set, at: new Map(rs.map((x, j) => [x.systemId, { j, mean: x.mean }])) };
    });
    setHead.innerHTML = `<tr><th></th>${cols.map((c) => `<th title="${esc(c.set.help)}">${esc(c.set.label)}</th>`).join('')}</tr>`;
    setBody.innerHTML = page
      .map(({ r }) => {
        const cells = cols
          .map((c) => {
            const x = c.at.get(r.systemId);
            return x ? `<td class="num" title="mean ${x.mean.toFixed(3)}">${x.j + 1}</td>` : '<td class="num muted">…</td>';
          })
          .join('');
        return `<tr${r.systemId === rowOf('bars') ? ' class="sysbaseline"' : ''}><td>${esc(r.name)}</td>${cells}</tr>`;
      })
      .join('');
    renderLearnTargets(page.map(({ r }) => r));
  }

  // a new data family or view: a different setup (family) or weights (view); refigure and refill
  const onView = (): void => {
    rankMemo = null;
    figMemo.clear();
    render();
  };
  familySel.addEventListener('change', onView);
  alphaIn.addEventListener('input', () => {
    alphaOut.textContent = String(alpha());
    onView();
  });
  viewBox.addEventListener('change', onView);
  exactBox.addEventListener('change', () => {
    shown = deps.getCfg().systems.database.show;
    rankMemo = null;
    render();
  });
  groupBox.addEventListener('change', () => {
    shown = deps.getCfg().systems.database.show;
    renderRanking();
  });
  filter.addEventListener('input', () => {
    shown = deps.getCfg().systems.database.show;
    renderRanking();
  });
  moreBtn.addEventListener('click', () => {
    shown += deps.getCfg().systems.database.show;
    renderRanking();
  });
  // ── the enlarged graph: click a thumbnail; close with ×, Esc or a click outside ────────────
  const pop = q<HTMLElement>('.dbpop');
  const popCanvas = q<HTMLCanvasElement>('.dbpopcanvas');
  const closePop = (): void => {
    pop.hidden = true;
    document.removeEventListener('keydown', onPopKey);
  };
  const onPopKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') closePop();
  };
  function openPop(s: RepSystem): void {
    const cfg = cfgNow();
    const frame = frameFromConfig(cfg);
    const fig = refFigure(s);
    q<HTMLElement>('.dbpoptitle').textContent = s.name;
    q<HTMLElement>('.dbpopspec').textContent = s.id.startsWith('enum-') ? s.note.replace(/^Found by enumeration: /, '').replace(/\.$/, '') : s.note;
    pop.hidden = false;
    document.addEventListener('keydown', onPopKey);
    // the whole page (so the axes and the page edge give the graph its place), widened to any overhang
    const b = figureBounds(fig, frame);
    const P = cfg.pageBounds;
    const minX = Math.min(P.x0, b.minX), maxX = Math.max(P.x1, b.maxX), minY = Math.min(P.y0, b.minY), maxY = Math.max(P.y1, b.maxY);
    const m = 0.04 * Math.max(maxX - minX, maxY - minY);
    renderCanvas(popCanvas, fig, { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m }, { frame, page: P, pad: 8, lineWidth: 3 });
    q<HTMLButtonElement>('.dbpopclose').focus();
  }
  q<HTMLButtonElement>('.dbpopclose').addEventListener('click', closePop);
  pop.addEventListener('click', (e) => {
    if (e.target === pop) closePop(); // the backdrop, not the box
  });

  body.addEventListener('click', (e) => {
    const tog = (e.target as HTMLElement).closest('.dbfamtoggle') as HTMLElement | null;
    if (tog) {
      const k = tog.dataset.fam!;
      if (opened.has(k)) opened.delete(k);
      else opened.add(k);
      renderRanking();
      return;
    }
    const el = e.target as HTMLElement;
    const thumb = el.closest('canvas.dbthumb') as HTMLCanvasElement | null;
    if (thumb) {
      const s = systems().find((x) => x.id === thumb.dataset.id);
      if (s) openPop(s);
      return;
    }
    const open = el.closest('.dbopen') as HTMLElement | null;
    const add = el.closest('.dbadd') as HTMLButtonElement | null;
    const s = systems().find((x) => x.id === (open ?? add)?.dataset.id);
    if (!s) return;
    if (open) deps.openInSandbox(refFigure(s), deps.getCfg().seeds.data);
    else if (add) {
      const def = bundledDefs.get(s.id);
      if (!def) return;
      deps.library.add(def);
      add.disabled = true;
    }
  });

  // ── learn a weight set (core/systems/sweep.ts) ─────────────────────────────────────────
  const learnTarget = q<HTMLSelectElement>('.syslearntarget');
  const learnOut = q<HTMLElement>('.syslearnout');
  q<HTMLElement>('.syslearnmargin').textContent = String(deps.getCfg().systems.sweep.margin);
  let learned: { values: ScoringValues; targetName: string } | null = null;
  function renderLearnTargets(rows: readonly RankRow[]): void {
    const keep = learnTarget.value || rowOf('bars');
    const opts = [...rows];
    if (!opts.some((r) => r.systemId === keep)) {
      const extra = ranking().rows.find((r) => r.systemId === keep);
      if (extra) opts.unshift(extra);
    }
    learnTarget.innerHTML = opts.map((r) => `<option value="${esc(r.systemId)}">${esc(r.name)}</option>`).join('');
    if (opts.some((r) => r.systemId === keep)) learnTarget.value = keep;
  }
  const fmtW = (v: number): string => (v === 0 ? 'off' : v >= 0.01 ? v.toFixed(2) : v.toPrecision(2));
  const winsLine = (s: SweepSummary): string => `${s.wins} of ${s.datasets} datasets`;
  q<HTMLButtonElement>('.syslearnrun').addEventListener('click', () => {
    const cfg = cfgNow();
    const sys = systems();
    if (filling) {
      learnOut.innerHTML = '<div class="muted">The database is still scoring this setup; learn when it has finished.</div>';
      return;
    }
    const target = sys.find((s) => s.id === learnTarget.value);
    if (!target) return;
    const ls = learnableWeights(LINEAR_KEYS);
    const keys = ls.map((l) => l.key);
    const bounds = boundsOf(ls);
    // rivals: every system scored on all the datasets under this setup
    const rivals = ranking().rows.filter((r) => r.n === seeds().length).map((r) => r.systemId);
    const rows = marginRows(db(), cfg, target.id, rivals, seeds(), keys);
    const w0 = linearWeights(cfg);
    const before = summarize(rows, w0);
    const values = valuesWithWeights(deps.currentValues(), representable(learnWeights(rows, w0, bounds, cfg.systems.sweep), ls), ls);
    const w = linearWeights(databaseCfg(deps.cfgForValues(values)));
    const after = summarize(rows, w);
    const ranges = weightRanges(rows, w, bounds);
    const changed = ls.some((l) => Math.abs((w[l.key] ?? 0) - (w0[l.key] ?? 0)) > 1e-9);
    const name = target.name;
    const losses = Object.entries(after.lossesTo)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, n]) => `${esc(sys.find((x) => x.id === id)?.name ?? id)} (${n})`)
      .join(', ');
    let head: string;
    if (before.wins === before.datasets && !changed) head = `${esc(name)} already wins on all ${before.datasets} datasets under the current weights: nothing to change. The ranges show how far each weight can move before it loses one.`;
    else if (after.wins === after.datasets) head = `${esc(name)} wins on ${winsLine(after)} with these weights (now ${winsLine(before)}).`;
    else head = `No weights in range make ${esc(name)} win everywhere. The closest: it wins on ${winsLine(after)} (now ${winsLine(before)}), and still loses to ${losses}.`;
    learned = changed ? { values, targetName: name } : null;
    learnOut.innerHTML = `<div class="syslearnhead">${head}</div>
      <table class="sbxterms syslearntable"><thead><tr><th>weight</th><th>now</th><th>learned</th><th title="holding the others, the range over which it keeps every win it has">keeps its wins</th></tr></thead><tbody>${ls
        .map((l) => {
          const r = ranges[l.key]!;
          const moved = Math.abs((w[l.key] ?? 0) - (w0[l.key] ?? 0)) > 1e-9;
          return `<tr><td>${esc(l.label)}</td><td class="num">${fmtW(w0[l.key] ?? 0)}</td><td class="num${moved ? ' pos' : ''}">${fmtW(w[l.key] ?? 0)}</td><td class="num">${r.hi - r.lo < 1e-9 ? `${fmtW(r.lo)} only` : `${fmtW(r.lo)} – ${fmtW(r.hi)}`}</td></tr>`;
        })
        .join('')}</tbody></table>
      ${learned ? `<div class="sysctl"><input class="sbxsysname syslearnname" value="${esc(`${name} wins (learned)`)}"> <button class="syslearnsave">Save as weight set</button></div>` : ''}`;
  });
  learnOut.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.syslearnsave') as HTMLButtonElement | null;
    if (!btn || !learned) return;
    const label = (learnOut.querySelector('.syslearnname') as HTMLInputElement).value;
    deps.saveWeightSet(makeWeightSet(label, learned.values, 'learned', `Learned on the Database tab: the smallest change from the weights you had under which ${learned.targetName} wins on every dataset against every scored system.`));
    btn.disabled = true;
    btn.textContent = 'Saved ✓';
  });

  // ── export / import (your scores only; the bundle ships with the app) ───────────────────
  q<HTMLButtonElement>('.sysdbexport').addEventListener('click', () => {
    const blob = new Blob([exportScoreDb(mine)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'diagram-evolver-score-database.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  q<HTMLInputElement>('.sysdbimport').addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void file.text().then((txt) => {
      try {
        const added = importScoreDb(mine, txt);
        saveScoreDb(mine);
        merged = null;
        rankInfo.textContent = `Imported ${added} results.`;
        renderRanking();
      } catch {
        rankInfo.textContent = 'That file is not a score database.';
      }
    });
  });

  deps.library.subscribe(() => {
    rankMemo = null;
    render();
  });

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    // a NEW setup cancels a fill running for an older one; what it finished is kept
    if (filling && filling.sig !== structuralSignature(cfgNow())) {
      fillToken++;
      filling = null;
      saveScoreDb(mine);
    }
    renderInfo();
    ensureFilled();
    renderRanking();
  }
  render();
  return { refresh: render };
}

