// src/ui/systemScores.ts
//
// THE SYSTEM SCORES the app ranks by (Gabriel, 2026-12-17: "the systems tab should get all its
// scoring options, and the score data, from the database, so they can be freely compared"). ONE
// object, shared by the Database tab and the Systems tab, holds
//
//   • the VIEW: which data family, whether the database's view strengths apply ("penalties at 2"),
//     the bins' α, the System or Evolver score, and the baseline rule (only systems that carry
//     every relation at least once; or rank by that baseline alone) — set from either tab, seen
//     by both;
//   • the SCORING SETUP that view stands for: the Scoring panel's options over the database
//     readings (databaseCfg), in the chosen family, with the view's strengths;
//   • the SCORE DATA: the bundled database (read-only) under your own scores (localStorage), and
//     the background fill that scores what the setup is missing — the built-ins, your library and
//     the best `fillTop` bundled systems, or everything on "Score all";
//   • which systems are ranked (built-ins, then your library, then the bundle; a built-in that IS a
//     bundle system is ranked once, as that row), and their ranking (mean, ±, wins, bins).
//
// So a number on either tab is the same number: one setup, one set of datasets, one drawing per
// system and dataset, one table of raw terms.

import type { Config } from '../config';
import { readScoringValues, type ScoringValues } from '../scoringOptions';
import { seedToDataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { BUILTIN_SYSTEMS } from '../core/systems/builtins';
import { bundleDefinitions, bundleTwins, databaseCfg, scoreKindCfg, databaseSeeds, drawsInFigureSpace, familyCfg, isDatabaseBundle, systemFamily, type DatabaseBundle, type DataFamily } from '../core/systems/database';
import type { FamilyInfo } from '../core/systems/families';
import { systemFromDefinition, type SystemDefinition } from '../core/systems/define';
import { baselineOf, baselineRule, emptyDb, fillSteps, linearWeights, missing, rank, structuralSignature, type RankOptions, type RankRow, type ScoreDbData, type SetupTable } from '../core/systems/scoreDb';
import type { RepSystem } from '../core/systems/system';
import { defineLazyTable, loadScoreDb, saveScoreDb, unpack } from '../persistence/scoreDb';
import type { WeightSet } from '../weightSets';
import type { SystemLibrary } from './systemLibrary';

export interface SystemScoresDeps {
  /** The pending scoring setup (the Scoring panel as it stands). */
  getCfg(): Config;
  library: SystemLibrary;
  /** Every weight set (built-in presets first). */
  getWeightSets(): readonly WeightSet[];
  /** The full scoring setup a set of values stands for. */
  cfgForValues(values: ScoringValues): Config;
  /** The bundled database (default: persistence/databaseBundle.ts loadBundledDatabase, lazily imported). */
  loadBundle?: () => Promise<unknown>;
}

/** What the tabs choose about how the database is read. */
export interface ScoreView {
  family: DataFamily;
  /** The database's view strengths (config systems.database.view) over the Scoring panel's. */
  penaltiesAt2: boolean;
  /** The bins' α (a view of the stored scores: re-binned, never rescored). */
  alpha: number;
  /** Rank only EXACT systems (config systems.database.exactOnly): a bundled system whose
   *  held-still readings drift in its drawing is left out; built-ins and yours always stay. */
  exactOnly: boolean;
  /** The SYSTEM score (config.strict on: only near-perfect readings count; config
   *  systems.database.systemScore) or the graded EVOLVER score. */
  systemScore: boolean;
  /** Rank only systems that reach the BASELINE — every relation carried at least once
   *  (config systems.database.baseline). */
  baselineRequired: boolean;
  /** Rank by the baseline alone ("carried at least once"), not the full score. */
  byBaseline: boolean;
}

export interface SystemScores {
  view(): ScoreView;
  setView(patch: Partial<ScoreView>): void;
  /** The setup a base cfg stands for under the view (family, and — withStrengths — the view's
   *  strengths), with the view's α. */
  viewed(cfg: Config, withStrengths?: boolean): Config;
  /** The setup everything is ranked under now. */
  cfg(): Config;
  /** The datasets every system is scored on. */
  seeds(): number[];
  bundleState(): 'loading' | 'ready' | 'none';
  bundle(): DatabaseBundle | null;
  /** How many structural setups the bundle holds. */
  bundleSetups(): number;
  /** Library definitions of the bundled systems (for "Add"). */
  bundledDefinition(id: string): SystemDefinition | undefined;
  /** Every ranked system: built-ins (not twins), your library, the bundle. */
  systems(): RepSystem[];
  /** The ranked row that stands for a system (a built-in's bundle twin, or itself). */
  rowOf(id: string): string;
  isBuiltin(id: string): boolean;
  /** Is the system ranked at all (a built-in or library system drawing below the axis is not)? */
  isRanked(id: string): boolean;
  /** Bundled systems whose still readings are not held exactly (hidden while exactOnly). */
  looseCount(): number;
  /** A system's family (families.ts): the bundle's, or worked out once here. */
  familyOf(s: RepSystem): FamilyInfo;
  /** The merged score data (bundle under yours). */
  db(): ScoreDbData;
  /** Your own scores (what is saved and exported). */
  mine(): ScoreDbData;
  /** Forget the merged view after `mine` changed (an import). */
  reloadMine(): void;
  /** A system's mean baseline under the setup now (Σ_R carried over its stored datasets; NaN if
   *  none are stored or they predate the baseline), and whether it reaches the baseline rule. */
  baselineOf(id: string): { baseline: number; n: number; reaches: boolean };
  /** The ranking under the setup now, and each system's bin under Default (same view). */
  ranking(): { rows: RankRow[]; def: Map<string, number> };
  /** Every weight set with the setup it stands for (in the view's family, its own strengths). */
  setCfgs(): { set: WeightSet; cfg: Config }[];
  /** Background scoring of what the setup is missing (all: every ranked system). */
  ensureFilled(all?: boolean): void;
  filling(): { sig: string; all: boolean } | null;
  /** The reference drawing of a system (the bundle's canonical one, or drawn on the reference data). */
  figure(s: RepSystem): Figure;
  /** Called on a view change, a fill step, the bundle arriving and a library change. */
  subscribe(fn: () => void): () => void;
}

export function createSystemScores(deps: SystemScoresDeps): SystemScores {
  const subs = new Set<() => void>();
  const notify = (): void => {
    for (const f of subs) f();
  };
  const cfg0 = deps.getCfg();
  const db00 = cfg0.systems.database;
  let view: ScoreView = {
    family: db00.families[0]!,
    penaltiesAt2: true,
    alpha: db00.bins.alpha,
    exactOnly: db00.exactOnly,
    systemScore: db00.systemScore,
    baselineRequired: db00.baseline.required,
    byBaseline: false,
  };

  const viewed = (cfg: Config, withStrengths = true): Config => {
    const fc = familyCfg(cfg, view.family);
    const v = scoreKindCfg(withStrengths && view.penaltiesAt2 ? familyCfg(databaseCfg(deps.cfgForValues({ ...readScoringValues(fc), ...fc.systems.database.view })), view.family) : fc, view.systemScore);
    const db0 = v.systems.database;
    return { ...v, systems: { ...v.systems, database: { ...db0, bins: { ...db0.bins, alpha: view.alpha }, baseline: { ...db0.baseline, required: view.baselineRequired } } } };
  };
  const rankOpts = (cfg: Config): RankOptions => ({ by: view.byBaseline ? 'baseline' : 'score', minBaseline: baselineRule(cfg) });
  const cfgNow = (): Config => viewed(databaseCfg(deps.getCfg()));

  // ── the bundle (read-only) and your scores (localStorage), kept apart ───────────────────
  let bundle: DatabaseBundle | null = null;
  let bundleState: 'loading' | 'ready' | 'none' = 'loading';
  let bundled: RepSystem[] = [];
  let bundledDefs = new Map<string, SystemDefinition>();
  let bundledDb: ScoreDbData = emptyDb();
  /** Built-in id → the bundle system it is (bundleTwins); the built-in itself is not ranked. */
  let twinOf = new Map<string, string>();
  const rowOf = (id: string): string => twinOf.get(id) ?? id;
  /** Bundle systems whose still readings are not held exactly (FoundSystem.loose > systems.solver.exactTol). */
  let looseIds = new Set<string>();
  // FAMILIES (core/systems/families.ts): stored in the bundle per system; a system the bundle does
  // not hold (a built-in without a twin, yours) is drawn on the family datasets once, here
  const famMemo = new Map<string, FamilyInfo>();
  const familyOf = (s: RepSystem): FamilyInfo => {
    let f = famMemo.get(s.id);
    if (!f) famMemo.set(s.id, (f = systemFamily(s, databaseCfg(deps.getCfg()))));
    return f;
  };
  const isBuiltin = (id: string): boolean => BUILTIN_SYSTEMS.some((s) => s.id === id) || [...twinOf.values()].includes(id);
  const mine = loadScoreDb();
  void (deps.loadBundle ?? (() => import('../persistence/databaseBundle').then((m) => m.loadBundledDatabase())))()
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
      rankMemo = null;
      notify();
    })
    .catch(() => {
      bundleState = 'none';
      notify();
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

  // ── which systems ────────────────────────────────────────────────────────────────────────
  const seeds = (): number[] => bundle?.seeds ?? databaseSeeds(deps.getCfg());
  // a built-in or library system that draws outside the figure space (config figureSpace: no
  // negative coordinates) is banned, as the bundle's own are (database.ts scoreSystemsSteps)
  const inSpace = new Map<string, boolean>();
  const allowed = (s: RepSystem): boolean => {
    const cfg = cfgNow();
    const key = `${s.id}|${view.family}|${JSON.stringify(cfg.figureSpace)}`;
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
    const builtinRows = new Set(twinOf.values()); // a built-in's own row is always ranked
    for (const s of bundled)
      if (!seen.has(s.id)) {
        seen.add(s.id);
        if (view.exactOnly && looseIds.has(s.id) && !builtinRows.has(s.id)) continue;
        out.push(s); // the bundle holds only systems inside the figure space
      }
    return out;
  };
  const isRanked = (id: string): boolean => {
    const row = rowOf(id);
    if (row !== id) return true; // a twin: ranked as the bundle row
    const s = BUILTIN_SYSTEMS.find((x) => x.id === id) ?? deps.library.all().find((x) => x.id === id) ?? bundled.find((x) => x.id === id);
    if (!s) return false;
    if (bundled.some((x) => x.id === id)) return !(view.exactOnly && looseIds.has(id));
    return allowed(s);
  };

  // ── weight sets ──────────────────────────────────────────────────────────────────────────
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

  // ── the ranking ──────────────────────────────────────────────────────────────────────────
  // Recombining every system is cheap, but not free (~0.3 s for the whole database). A background
  // fill writes into ONE setup's table, so each ranking is keyed by its own setup's write count:
  // filling a new setup leaves the Default bins alone.
  const written = new Map<string, number>(); // structural signature → cells written by the fill
  type RankKey = { db: ScoreDbData; sig: string; w: string; n: number; v: number; alpha: number; exact: boolean; opts: string };
  const keyOf = (d: ScoreDbData, cfg: Config, n: number): RankKey => {
    const sig = structuralSignature(cfg);
    return { db: d, sig, w: JSON.stringify(linearWeights(cfg)), n, v: written.get(sig) ?? 0, alpha: view.alpha, exact: view.exactOnly, opts: JSON.stringify(rankOpts(cfg)) };
  };
  const sameKey = (a: RankKey, b: RankKey): boolean => a.db === b.db && a.sig === b.sig && a.w === b.w && a.n === b.n && a.v === b.v && a.alpha === b.alpha && a.exact === b.exact && a.opts === b.opts;
  let rankMemo: { rowsKey: RankKey; rows: RankRow[]; defKey: RankKey; def: Map<string, number> } | null = null;
  const ranking = (): { rows: RankRow[]; def: Map<string, number> } => {
    const cfg = cfgNow();
    const dcfg = defaultCfg();
    const sys = systems();
    const d = db();
    const rowsKey = keyOf(d, cfg, sys.length);
    const defKey = keyOf(d, dcfg, sys.length);
    const rows = rankMemo && sameKey(rankMemo.rowsKey, rowsKey) ? rankMemo.rows : rank(d, cfg, sys, seeds(), linearWeights(cfg), rankOpts(cfg));
    // the BIN of each system under the Default setup (seen in the same view)
    const def = rankMemo && sameKey(rankMemo.defKey, defKey) ? rankMemo.def : new Map(rank(d, dcfg, sys, seeds(), linearWeights(dcfg), rankOpts(dcfg)).map((r) => [r.systemId, r.bin]));
    rankMemo = { rowsKey, rows, defKey, def };
    return rankMemo;
  };

  const baselineOfId = (id: string): { baseline: number; n: number; reaches: boolean } => {
    const cfg = cfgNow();
    const t = db().setups[structuralSignature(cfg)]?.entries[rowOf(id)];
    const cells = seeds().map((seed) => t?.[seed]).filter((x): x is NonNullable<typeof x> => !!x);
    const baseline = cells.length ? cells.reduce((a, r) => a + baselineOf(r), 0) / cells.length : NaN;
    const nRel = cells[0]?.carried ? Object.keys(cells[0].carried).length : 0;
    const min = baselineRule(cfg);
    return { baseline, n: cells.length, reaches: min === undefined || Number.isNaN(baseline) || baseline >= min * nRel };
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
    // a NEW setup cancels a fill running for an older one; what it finished is kept
    if (filling && filling.sig !== sig) {
      fillToken++;
      filling = null;
      saveScoreDb(mine);
    }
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
    let lastNotify = 0;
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
      if (!gens.length || Date.now() - lastNotify >= cfg.systems.database.fillRenderMs) {
        notify();
        lastNotify = Date.now();
      }
      if (gens.length) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  }

  // ── reference drawings ───────────────────────────────────────────────────────────────────
  const figMemo = new Map<string, Figure>();
  const figure = (s: RepSystem): Figure => {
    const key = `${s.id}|${view.family}`;
    let f = figMemo.get(key);
    if (!f) {
      const src = s.source;
      const cfg = cfgNow();
      f = src.kind === 'extracted' ? Float64Array.from(src.figure) : s.realize(seedToDataSet(cfg.seeds.data, cfg), cfg);
      figMemo.set(key, f);
    }
    return f;
  };

  deps.library.subscribe(() => {
    rankMemo = null;
    notify();
  });

  return {
    view: () => view,
    setView(patch) {
      view = { ...view, ...patch };
      rankMemo = null;
      notify();
    },
    viewed,
    cfg: cfgNow,
    seeds,
    bundleState: () => bundleState,
    bundle: () => bundle,
    bundleSetups: () => Object.keys(bundledDb.setups).length,
    bundledDefinition: (id) => bundledDefs.get(id),
    systems,
    rowOf,
    isBuiltin,
    isRanked,
    looseCount: () => looseIds.size,
    familyOf,
    db,
    mine: () => mine,
    reloadMine() {
      merged = null;
      rankMemo = null;
      notify();
    },
    baselineOf: baselineOfId,
    ranking,
    setCfgs,
    ensureFilled,
    filling: () => filling,
    figure,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

// ── the view's controls (the same three on both tabs, bound to the one view) ──────────────────
const escHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// α on a log slider, A_LO … A_HI
const A_LO = 0.001;
const A_HI = 0.2;
const alphaOf = (k: number): number => Number((A_LO * Math.pow(A_HI / A_LO, k / 100)).toPrecision(2));
const sliderOf = (alpha: number): number => Math.round((100 * Math.log(alpha / A_LO)) / Math.log(A_HI / A_LO));

/** Fill `el` with the view's controls (data family, penalties at 2, System/Evolver score, the
 *  baseline rule, bins α) and keep them in step
 *  with the shared view: a change on one tab shows on the other. */
export function mountScoreView(el: HTMLElement, scores: SystemScores, families: readonly DataFamily[], labels: Record<DataFamily, string>): void {
  el.classList.add('sysctl', 'dbviewctl');
  el.innerHTML = `<label title="Which datasets the systems are scored on (the same seeds, two kinds of data)">data <select class="dbfamily">${families.map((f) => `<option value="${escHtml(f)}">${escHtml(labels[f])}</option>`).join('')}</select></label> <label title="The database's default view: these two penalty strengths at 2, whatever the Scoring panel says. Untick to rank under the Scoring panel exactly."><input type="checkbox" class="dbview"> penalties at 2 (meaningless variation, ink on page)</label> <label title="System score: a reading counts only when it is perfect or nearly so (every rung of the ladder at ${scores.cfg().strict.pass} or better), for systems made by a production rule. Evolver score: readings are graded by how accurate they are, as the evolver sees them."><select class="dbscore"><option value="system">System score</option><option value="evolver">Evolver score</option></select></label> <label title="The baseline: each data relation carried at least once by a near-perfect, visible reading. Systems that do not carry every relation are left out of the ranking."><input type="checkbox" class="dbbase"> only systems that reach the baseline</label> <label title="Rank by the baseline alone (how many relations are carried at least once), instead of the full score."><input type="checkbox" class="dbbyb"> rank by baseline only</label> <label title="Bins: the chance, per round, of wrongly calling any system worse than the bin's leader (Holm-corrected). Lower: fewer, wider bins; higher: more, finer bins.">bins α <input type="range" class="dbalpha" min="0" max="100" step="1"> <span class="dbalphav"></span></label>`;
  const familySel = el.querySelector('.dbfamily') as HTMLSelectElement;
  const viewBox = el.querySelector('.dbview') as HTMLInputElement;
  const alphaIn = el.querySelector('.dbalpha') as HTMLInputElement;
  const alphaOut = el.querySelector('.dbalphav') as HTMLElement;
  const scoreSel = el.querySelector('.dbscore') as HTMLSelectElement;
  const baseBox = el.querySelector('.dbbase') as HTMLInputElement;
  const byBox = el.querySelector('.dbbyb') as HTMLInputElement;
  const sync = (): void => {
    const v = scores.view();
    scoreSel.value = v.systemScore ? 'system' : 'evolver';
    baseBox.checked = v.baselineRequired;
    byBox.checked = v.byBaseline;
    familySel.value = v.family;
    viewBox.checked = v.penaltiesAt2;
    if (alphaOf(Number(alphaIn.value)) !== v.alpha) alphaIn.value = String(sliderOf(v.alpha));
    alphaOut.textContent = String(v.alpha);
  };
  sync();
  scores.subscribe(sync);
  familySel.addEventListener('change', () => scores.setView({ family: familySel.value as DataFamily }));
  viewBox.addEventListener('change', () => scores.setView({ penaltiesAt2: viewBox.checked }));
  scoreSel.addEventListener('change', () => scores.setView({ systemScore: scoreSel.value === 'system' }));
  baseBox.addEventListener('change', () => scores.setView({ baselineRequired: baseBox.checked }));
  byBox.addEventListener('change', () => scores.setView({ byBaseline: byBox.checked }));
  alphaIn.addEventListener('input', () => scores.setView({ alpha: alphaOf(Number(alphaIn.value)) }));
}
