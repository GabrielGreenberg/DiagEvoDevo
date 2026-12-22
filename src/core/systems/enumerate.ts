// src/core/systems/enumerate.ts
//
// ENUMERATE COMPLETE SYSTEMS (thread 2026-12-05, "level 3"; Gabriel: "I rarely use all readings,
// so the whole thing can be refined. Then they can be scored across datasets cleanly").
//
// A segment has 4 degrees of freedom, so a COMPLETE system fixes 4 functionally independent readings
// per segment; everything else follows (is entailed). A spec is therefore:
//   • a set of 4 readings, drawn from the readings switched ON, independent at generic segments
//     (the per-segment Jacobian has rank 4);
//   • a role for each: held still (level free), carries label order, or carries values (same way
//     round or reversed), and both relations must be carried somewhere.
// Strength is the strongest the reading's scale type allows (ratio for lengths/positions, interval
// for angles; order is ordinal by the data), and scales are canonical (values fill 80% of the page's
// half-extent, order spans 90%), so specs differ only in WHICH readings play WHICH role.
// Reductions that lose nothing: order runs one way only (reversal is a mirror image of the same
// kind), and a reading that cannot be negative (a length, |run|, a distance) is never asked to
// carry values reversed.
//
// Each spec is drawn by the general solver from generic templates (no bar chart in the starting
// point) and kept if every constraint holds within tolerance. It is then given its CANONICAL drawing
// (Gabriel 2026-12-12: "once you fix the variant etc, you fix the system"): order at exactly evenly
// spaced levels, each held-still reading at one of a few standard levels (config
// systems.enumerate.canonical; 0 = on the axis, angles at multiples of 45°), the score choosing the
// combination. Only then is it read back by the extractor and deduped by system key, so nothing of
// the random starting figure survives into the system or its drawings. The census then scores the
// distinct systems across datasets.

import { N_PARAMS, type Config } from '../../config';
import { seedToDataSet, type DataSet } from '../data';
import { inFigureSpace, type Figure } from '../figure';
import { frameFromConfig, pageFromConfig } from '../frame';
import { carriers, type Carrier } from '../measurements/registry';
import { randomFigure } from '../recipes';
import { constantSpread, extractParts } from './extract';
import { idealize } from './idealize';
import { systemKey, systemLabel, type SystemDefinition } from './define';
import { plainName } from './names';
import type { ConstantReading, Correspondence } from './system';

export type Role = 'still' | 'order' | 'values' | 'values-reversed';

export interface Spec {
  readings: string[];
  roles: Role[];
  /** The CANONICAL drawing (present ⇒ every reading's levels are fixed): `still` = the levels of
   *  the held-still readings, `start` = the first level of the order readings (each then evenly
   *  spaced), both in spec order, in reading units. Absent ⇒ only "held still somewhere" and "in
   *  order" are enforced, and the rest is inherited from the starting figure. */
  canonical?: Canonical;
}

export interface Canonical {
  still: number[];
  start: number[];
}

export interface EnumerationPlan {
  readings: Carrier[];
  /** The roles each reading may play (indices as `readings`). */
  roles: Role[][];
  /** Independent 4-sets (indices into readings). */
  sets: number[][];
  /** Total specs over all sets (after the lossless reductions). */
  specCount: number;
}

const SIGNED = new Set(['projPar', 'projPerp']);

/** Can this reading be negative? (Lengths, |run|/|rise| and distances cannot.) */
export function canBeNegative(c: Carrier): boolean {
  if (c.unitClass === 'angle') return true;
  const m = c.measurement;
  return m.part !== 'displacement' && SIGNED.has(m.reading);
}

/** The roles a reading may play. "Values reversed" (a bigger value → a smaller reading) only on a
 *  reading that can be negative, and only where config systems.enumerate.reversed allows it:
 *  'none' (Gabriel 2026-12-13: no negative-for-positive — no bars hanging down or pointing left, no
 *  angle growing clockwise), 'angles' (angles only), 'all'. */
function rolesFor(c: Carrier, cfg: Config): Role[] {
  const R = cfg.systems.enumerate.reversed;
  const rev = canBeNegative(c) && (R === 'all' || (R === 'angles' && c.unitClass === 'angle'));
  return rev ? ['still', 'order', 'values', 'values-reversed'] : ['still', 'order', 'values'];
}

function rank4(rows: number[][]): number {
  const m = rows.map((r) => r.slice());
  let rk = 0;
  for (let col = 0; col < 4 && rk < m.length; col++) {
    let piv = rk;
    for (let i = rk; i < m.length; i++) if (Math.abs(m[i]![col]!) > Math.abs(m[piv]![col]!)) piv = i;
    if (Math.abs(m[piv]![col]!) < 1e-6) continue;
    [m[rk], m[piv]] = [m[piv]!, m[rk]!];
    for (let i = 0; i < m.length; i++) {
      if (i === rk) continue;
      const f = m[i]![col]! / m[rk]![col]!;
      for (let j = 0; j < 4; j++) m[i]![j] = m[i]![j]! - f * m[rk]![j]!;
    }
    rk++;
  }
  return rk;
}

/** Per-segment Jacobian of every reading (item 0) w.r.t. segment 0's 4 coordinates. */
function segmentJacobian(fig: Figure, cs: readonly Carrier[], cfg: Config): number[][] {
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const h = 1e-5;
  return cs.map((c) =>
    [0, 1, 2, 3].map((p) => {
      const a = Float64Array.from(fig);
      const b = Float64Array.from(fig);
      a[p] = a[p]! + h;
      b[p] = b[p]! - h;
      return (c.measurement.extract(a, frame, page)[0]! - c.measurement.extract(b, frame, page)[0]!) / (2 * h);
    }),
  );
}

/** The independent 4-sets over the readings switched on, and how many specs they give. */
export function enumerationPlan(cfg: Config): EnumerationPlan {
  const cs = carriers(cfg);
  // generic segments: three seeded random figures (independence must hold at all three)
  const J = [11, 12, 13].map((s) => segmentJacobian(randomFigure(s, cfg), cs, cfg));
  const sets: number[][] = [];
  const n = cs.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++) if (J.every((j) => rank4([j[a]!, j[b]!, j[c]!, j[d]!]) === 4)) sets.push([a, b, c, d]);
  const roles = cs.map((c) => rolesFor(c, cfg));
  let specCount = 0;
  for (const set of sets) specCount += countComplete(set.map((i) => roles[i]!));
  return { readings: cs, roles, sets, specCount };
}

/** Role assignments carrying BOTH relations, counted without listing them. */
function countComplete(options: Role[][]): number {
  const all = options.reduce((a, o) => a * o.length, 1);
  const noOrder = options.reduce((a, o) => a * o.filter((r) => r !== 'order').length, 1);
  const noValues = options.reduce((a, o) => a * o.filter((r) => !r.startsWith('values')).length, 1);
  const neither = options.reduce((a, o) => a * o.filter((r) => r === 'still').length, 1);
  return all - noOrder - noValues + neither;
}

/** Every spec of the plan, in a fixed order (so shards and resumption are deterministic). */
export function* specs(plan: EnumerationPlan): Generator<Spec, void, void> {
  for (const set of plan.sets) {
    const opts = set.map((i) => plan.roles[i]!);
    const idx = [0, 0, 0, 0];
    for (;;) {
      const roles = idx.map((k, j) => opts[j]![k]!);
      if (roles.includes('order') && roles.some((r) => r.startsWith('values')))
        yield { readings: set.map((i) => plan.readings[i]!.id), roles };
      let j = 3;
      while (j >= 0 && ++idx[j]! === opts[j]!.length) idx[j--] = 0;
      if (j < 0) break;
    }
  }
}

/** The system parts a spec stands for, with canonical scales fitted to `data`. */
export function specParts(spec: Spec, data: DataSet, cfg: Config): { correspondences: Correspondence[]; constants: ConstantReading[]; free: string[] } {
  const byId = new Map(carriers(cfg).map((c) => [c.id, c]));
  const half = halfExtent(cfg);
  const K = spec.canonical;
  let si = 0;
  let oi = 0;
  const vals = Array.from(data.values);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const E = cfg.systems.enumerate;
  const correspondences: Correspondence[] = [];
  const constants: ConstantReading[] = [];
  spec.readings.forEach((id, i) => {
    const c = byId.get(id);
    const role = spec.roles[i]!;
    if (!c) return;
    const angle = c.unitClass === 'angle';
    const span = angle ? (c.measurement.angleKind === 'axial' ? Math.PI : Math.PI / 2) : E.orderFill * half;
    if (role === 'still') {
      constants.push(K ? { readings: [id], value: K.still[si++]! } : { readings: [id] });
    } else if (role === 'order') {
      const start = K ? K.start[oi++]! : 0;
      // n evenly spaced levels ONE STEP above the start, reaching start + span: no item sits at the
      // start itself, where a magnitude (length, a distance) would be zero — a bar of length 0 is a
      // dot, and its tilt is undefined, so such a drawing could never be exact (Gabriel 2026-12-13:
      // "bar lengths = order, bar order = value" was forced off the page by a start at 0)
      const step = span / vals.length;
      const levels = Array.from({ length: vals.length }, (_, k) => start + (k + 1) * step);
      correspondences.push({
        relation: 'order',
        readings: [id],
        strength: 'ord',
        direction: 1,
        quality: 1,
        scale: { slope: step, intercept: start + step, lo: 0, hi: vals.length - 1, levels },
        ...(K ? { exact: true } : {}),
      });
    } else {
      const dir: 1 | -1 = role === 'values' ? 1 : -1;
      if (angle) {
        // interval: the values span the angle range, a small margin off BOTH ends (an end of the
        // range is a degenerate direction — horizontal or vertical — that a system with a held-still
        // width or height could only reach at zero length, so it could never be drawn exactly)
        const a = E.angleMargin * span;
        const b = span - a;
        const slope = (dir * (b - a)) / (hi - lo);
        correspondences.push({ relation: 'sales', readings: [id], strength: 'int', direction: dir, quality: 1, scale: { slope, intercept: (dir > 0 ? a : b) - slope * lo, lo, hi } });
      } else {
        correspondences.push({ relation: 'sales', readings: [id], strength: 'ratio', direction: dir, quality: 1, scale: { slope: (dir * E.valueFill * half) / hi, intercept: 0, lo, hi } });
      }
    }
  });
  return { correspondences, constants, free: [] };
}

/** Half the page's smaller side: the unit of the canonical fills. */
export const halfExtent = (cfg: Config): number =>
  Math.min(cfg.pageBounds.x1 - cfg.pageBounds.x0, cfg.pageBounds.y1 - cfg.pageBounds.y0) / 2;

/** The STANDARD LEVELS of a reading, in reading units: where a held-still reading may sit, and
 *  where an order reading may start, in a canonical drawing. Positions and lengths: fractions of the
 *  order span (0 = on the axis). Bearings: multiples of the angle step over the quarter turn the
 *  page spans. Tilts: every multiple of the step (horizontal, 45°, vertical, 135° at 45°) — an
 *  axial reading is the DOUBLED angle (readings.ts), so tilt φ reads as 2φ wrapped to (−π, π]. */
export function standardLevels(c: Carrier, cfg: Config): number[] {
  const K = cfg.systems.enumerate.canonical;
  if (c.unitClass !== 'angle') return K.lengthLevels.map((f) => f * cfg.systems.enumerate.orderFill * halfExtent(cfg));
  const step = (K.angleStepDeg * Math.PI) / 180;
  const out: number[] = [];
  if (c.measurement.angleKind === 'axial')
    for (let k = 0; k * step < Math.PI - 1e-9; k++) out.push(Math.atan2(Math.sin(2 * k * step), Math.cos(2 * k * step)));
  else for (let k = 0; k * step < Math.PI / 2 + 1e-9; k++) out.push(k * step);
  return out;
}

/** A reading value in words: angles as the angle a reader sees (tilt = half the axial reading). */
function levelWords(c: Carrier | undefined, v: number): string {
  if (c?.unitClass !== 'angle') return `${+v.toFixed(2)}`;
  const deg = (v * 180) / Math.PI / (c.measurement.angleKind === 'axial' ? 2 : 1);
  return `${Math.round(deg < 0 ? deg + 180 : deg)}°`;
}

const hardWorst = (res: { residuals: { role: string; rms: number }[] }): number =>
  Math.max(0, ...res.residuals.filter((x) => x.role === 'carries' || x.role === 'constant').map((x) => x.rms));

function* product(options: readonly number[][]): Generator<number[]> {
  const idx = options.map(() => 0);
  if (options.some((o) => o.length === 0)) return;
  for (;;) {
    yield idx.map((k, j) => options[j]![k]!);
    let j = options.length - 1;
    while (j >= 0 && ++idx[j]! === options[j]!.length) idx[j--] = 0;
    if (j < 0) return;
  }
}

/**
 * The CANONICAL drawing of a drawable spec: every combination of standard levels for its held-still
 * readings, order at exactly evenly spaced levels from one step above the axis, solved from `figure`
 * (the spec's free drawing). A combination counts only if it holds EXACTLY (expressive adequacy:
 * every reading to solver.exactTol, read off the ink itself with solver.drawEpsSort), not merely
 * within the agreement tolerance. Of those, the score on `data` picks the best.
 * Only if none holds may the order readings start at other standard levels too (two readings that
 * both start at 0 can clash: right x at 0 forces left x ≤ 0), and only then are the generic
 * templates tried. A drawing that holds exactly but leaves the figure space (config figureSpace:
 * no negative coordinates) does not count; `why.outOfSpace` records that one did. Null if nothing
 * holds.
 */
export function canonicalize(
  spec: Spec,
  data: DataSet,
  cfg: Config,
  figure: Figure,
  why: { outOfSpace?: boolean } = {},
): { result: SpecResult; parts: ReturnType<typeof extractParts> } | null {
  const byId = new Map(carriers(cfg).map((c) => [c.id, c]));
  const levelsOf = (role: Role) => spec.readings.flatMap((id, i) => (spec.roles[i] === role ? [standardLevels(byId.get(id)!, cfg)] : []));
  const stillOptions = levelsOf('still');
  const startOptions = levelsOf('order');
  const atAxis = startOptions.map(() => [0]);
  const base: Spec = { readings: spec.readings, roles: spec.roles };
  const attempt = (starts: readonly { fig: Figure; seed: number }[], orderStarts: number[][]) => {
    // screen every combination cheaply (no polish), best score first; then polish in that order
    // and keep the first that holds EXACTLY (re-scored as polished)
    const S = cfg.systems.solver;
    const near: { spec: Spec; fig: Figure; seed: number; total: number }[] = [];
    const ns = stillOptions.length;
    for (const levels of product([...stillOptions, ...orderStarts])) {
      const s: Spec = { ...base, canonical: { still: levels.slice(0, ns), start: levels.slice(ns) } };
      const parts = specParts(s, data, cfg);
      for (const st of starts) {
        const res = idealize(parts, data, cfg, st.fig, { freeze: false, exact: false });
        if (hardWorst(res) > S.polishFrom) continue;
        // a screen that lands clearly outside the figure space would be banned once polished: try
        // the next start (the reflected one) instead
        if (!inFigureSpace(res.figure, { ...cfg, figureSpace: { ...cfg.figureSpace, tol: cfg.systems.enumerate.screenSpaceTol } })) continue;
        near.push({ spec: s, fig: res.figure, seed: st.seed, total: extractParts(res.figure, data, cfg).breakdown.total });
        break;
      }
    }
    near.sort((a, b) => b.total - a.total);
    for (const c of near) {
      const res = idealize(specParts(c.spec, data, cfg), data, cfg, c.fig, { freeze: false });
      const worst = hardWorst(res);
      if (worst > S.exactTol) continue; // expressive adequacy: exactly, not within σ_eq
      if (!inFigureSpace(res.figure, cfg)) {
        why.outOfSpace = true; // exact, but with negative coordinates: banned
        continue;
      }
      return { result: { spec: c.spec, feasible: true, worst, figure: res.figure, template: c.seed }, parts: extractParts(res.figure, data, cfg) };
    }
    return null;
  };
  // the spec's own free drawing, and — when the figure space bans negative coordinates and that
  // drawing has some — its reflection into the allowed quadrant (every coordinate made |·|). The
  // solver finishes near where it starts, so a free drawing that fell left of the axis (bars from
  // −order to 0) would otherwise only ever reach the banned mirror image, and the system would be
  // drawn at some other start level (the flopped bar chart drawn from 45, 2026-12-16).
  const own = [{ fig: figure, seed: -1 }];
  if (cfg.figureSpace?.nonNegative && !inFigureSpace(figure, cfg)) own.push({ fig: figure.map(Math.abs), seed: -1 });
  const generic = cfg.systems.enumerate.templates.map((t) => ({ fig: randomFigure(t, cfg), seed: t }));
  return attempt(own, atAxis) ?? attempt(own, startOptions) ?? attempt(generic, atAxis) ?? attempt(generic, startOptions);
}

export interface SpecResult {
  spec: Spec;
  feasible: boolean;
  /** Worst hard-constraint residual (σ_eq units). */
  worst: number;
  figure: Figure;
  /** Template seed that drew it (−1: solved from the spec's own free drawing). */
  template: number;
}

/** Draw a spec from generic templates (stop at the first that satisfies it). */
export function realizeSpec(spec: Spec, data: DataSet, cfg: Config, templates: readonly number[] = cfg.systems.enumerate.templates): SpecResult {
  const parts = specParts(spec, data, cfg);
  let best: SpecResult | null = null;
  for (const t of templates) {
    // a free drawing within σ_eq: the screen and the start for canonicalize (which draws exactly)
    const res = idealize(parts, data, cfg, randomFigure(t, cfg), { freeze: false, exact: false });
    const worst = Math.max(0, ...res.residuals.filter((x) => x.role === 'carries' || x.role === 'constant').map((x) => x.rms));
    if (!best || worst < best.worst) best = { spec, feasible: worst <= 1, worst, figure: res.figure, template: t };
    if (best.feasible) break;
  }
  return best!;
}

/** One distinct system found by the enumeration (the best-scoring spec that reads back as it). */
export interface FoundSystem {
  key: string;
  label: string;
  spec: Spec;
  template: number;
  figure: number[];
  /** Score on the reference dataset. */
  total: number;
  /** How many feasible specs read back as this system. */
  specs: number;
  /** extract.constantSpread of the drawing: ≤ solver.exactTol when every reading the system holds
   *  still is EXACTLY still. Absent in reports from before 2026-12-13. */
  loose?: number;
}

/** Do the drawing's order readings start on the axis (every canonical order start at 0)? The
 *  canonical convention (canonicalize): order starts on the axis wherever it can. */
const startsOnAxis = (spec: Spec | undefined): boolean => (spec?.canonical?.start ?? []).every((v) => v === 0);

/** Whether found system `a` should represent its key over `b`: a drawing that holds every constant
 *  exactly beats one that does not (expressive adequacy first); then one whose order starts on the
 *  axis beats one that starts elsewhere — the convention canonicalize keeps within a spec, kept
 *  across the specs of one system too (two specs of the flopped bar chart: one draws its order
 *  lengths from the axis, one from 45, and the longer bars scored higher, 2026-12-16); then the
 *  higher score. */
export function betterRepresentative(a: Pick<FoundSystem, 'loose' | 'total'> & { spec?: Spec }, b: Pick<FoundSystem, 'loose' | 'total'> & { spec?: Spec }, cfg: Config): boolean {
  const tol = cfg.systems.solver.exactTol;
  const ea = (a.loose ?? Infinity) <= tol;
  const eb = (b.loose ?? Infinity) <= tol;
  if (ea !== eb) return ea;
  const aa = startsOnAxis(a.spec);
  const ab = startsOnAxis(b.spec);
  return aa !== ab ? aa : a.total > b.total;
}

export interface EnumerationReport {
  /** The reference dataset every spec was drawn for. */
  dataSeed: number;
  /** The readings that were switched on (the plan's reading ids, in order). */
  readings: string[];
  /** Specs in the whole plan (a shard or a limited run tries fewer). */
  specCount: number;
  specsTried: number;
  feasible: number;
  /** Drawable specs with no canonical drawing (no standard levels hold): left out. */
  uncanonical: number;
  /** Of those, specs that had an exact drawing only outside the figure space (config figureSpace:
   *  negative coordinates). Absent in reports from before 2026-12-16. */
  outOfSpace?: number;
  systems: FoundSystem[];
}

/**
 * Run the enumeration on `data` (the reference dataset), yielding progress. `shard`/`of` split the
 * spec list (spec index mod `of` = `shard`) for parallel runs; merge reports with mergeReports.
 */
export function* enumerateSteps(
  cfg: Config,
  data: DataSet,
  opts: { shard?: number; of?: number; limit?: number } = {},
): Generator<{ done: number; total: number }, EnumerationReport, void> {
  const plan = enumerationPlan(cfg);
  const of = Math.max(1, opts.of ?? 1);
  const shard = opts.shard ?? 0;
  const total = Math.min(opts.limit ?? Infinity, Math.ceil((plan.specCount - shard) / of));
  const found = new Map<string, FoundSystem>();
  let i = -1;
  let done = 0;
  let feasible = 0;
  let uncanonical = 0;
  let outOfSpace = 0;
  for (const spec of specs(plan)) {
    if (++i % of !== shard) continue;
    if (done >= total) break;
    const r = realizeSpec(spec, data, cfg);
    done++;
    if (r.feasible) {
      feasible++;
      const why: { outOfSpace?: boolean } = {};
      const c = canonicalize(spec, data, cfg, r.figure, why);
      if (!c) {
        uncanonical++;
        if (why.outOfSpace) outOfSpace++;
      }
      else {
        const { spec: cs, figure, template } = c.result;
        const ex = c.parts;
        const key = systemKey(ex);
        const t = ex.breakdown.total;
        const loose = constantSpread(ex, figure, cfg);
        const prev = found.get(key);
        if (!prev) found.set(key, { key, label: systemLabel(ex, cfg), spec: cs, template, figure: Array.from(figure), total: t, specs: 1, loose });
        else {
          prev.specs++;
          if (betterRepresentative({ loose, total: t, spec: cs }, prev, cfg))
            Object.assign(prev, { spec: cs, template, figure: Array.from(figure), total: t, label: systemLabel(ex, cfg), loose });
        }
      }
    }
    yield { done, total };
  }
  return {
    dataSeed: data.seed,
    readings: plan.readings.map((c) => c.id),
    specCount: plan.specCount,
    specsTried: done,
    feasible,
    uncanonical,
    outOfSpace,
    systems: [...found.values()].sort((a, b) => b.total - a.total),
  };
}

/** Merge shard reports (all from the same plan and reference dataset). */
export function mergeReports(reports: readonly EnumerationReport[], cfg: Config): EnumerationReport {
  if (reports.length === 0) throw new Error('mergeReports: nothing to merge');
  const r0 = reports[0]!;
  for (const r of reports)
    if (r.dataSeed !== r0.dataSeed || r.readings.join() !== r0.readings.join())
      throw new Error('mergeReports: reports come from different plans or datasets');
  const found = new Map<string, FoundSystem>();
  for (const r of reports)
    for (const s of r.systems) {
      const prev = found.get(s.key);
      if (!prev) found.set(s.key, { ...s });
      else {
        const n = prev.specs + s.specs;
        if (betterRepresentative(s, prev, cfg)) Object.assign(prev, s);
        prev.specs = n;
      }
    }
  return {
    dataSeed: r0.dataSeed,
    readings: r0.readings,
    specCount: r0.specCount,
    specsTried: reports.reduce((a, r) => a + r.specsTried, 0),
    feasible: reports.reduce((a, r) => a + r.feasible, 0),
    uncanonical: reports.reduce((a, r) => a + (r.uncanonical ?? 0), 0),
    outOfSpace: reports.reduce((a, r) => a + (r.outOfSpace ?? 0), 0),
    systems: [...found.values()].sort((a, b) => b.total - a.total),
  };
}

/**
 * A found system as a library DEFINITION — the same object a system saved from the Sandbox is — so
 * it enters the Systems tab, the census and the score database on exactly the same footing. Its
 * parts are the spec's (scales fitted to the reference dataset), and because the system is complete
 * every other switched-on reading is ENTAILED: it varies only as the four chosen readings make it.
 * The id is a function of the system key (and canonical levels), so adding the same system twice
 * replaces, never duplicates.
 */
export function foundDefinition(f: FoundSystem, rep: Pick<EnumerationReport, 'dataSeed' | 'readings'>, cfg: Config, now = Date.now()): SystemDefinition {
  const data = seedToDataSet(rep.dataSeed);
  const parts = specParts(f.spec, data, cfg);
  const inSpec = new Set(f.spec.readings);
  return {
    // a canonical drawing is part of what the system IS, so its levels are part of the id (cells
    // scored from an earlier, free drawing of the same key can never be mistaken for it)
    id: `enum-${hashKey(f.spec.canonical ? `${f.key}|${[...f.spec.canonical.still, ...f.spec.canonical.start].map((v) => v.toFixed(4)).join(',')}` : f.key)}`,
    // a plain name for the picture (names.ts), the data's carriers after it
    name: plainName(Float64Array.from(f.figure), data),
    note: `Found by enumeration: ${specWords(f.spec, cfg)}.`,
    figure: f.figure.slice(),
    dataSeed: rep.dataSeed,
    parts: { ...parts, entailed: rep.readings.filter((id) => !inSpec.has(id)) },
    createdAt: now,
  };
}

const ROLE_WORDS: Record<Role, string> = {
  still: 'held still',
  order: 'carries label order',
  values: 'carries values',
  'values-reversed': 'carries values reversed',
};

const labelOf = (id: string, cfg: Config): string => carriers(cfg).find((c) => c.id === id)?.label ?? id;

/** A spec in words ("length carries values, lower y held still at 0, …"); a canonical spec names
 *  its still levels, and an order start off the axis (angles in degrees, lengths in page units). */
export function specWords(spec: Spec, cfg: Config): string {
  const byId = new Map(carriers(cfg).map((c) => [c.id, c]));
  const K = spec.canonical;
  let si = 0;
  let oi = 0;
  return spec.readings
    .map((id, i) => {
      const role = spec.roles[i]!;
      let w = `${labelOf(id, cfg)} ${ROLE_WORDS[role]}`;
      if (K && role === 'still') w += ` at ${levelWords(byId.get(id), K.still[si++]!)}`;
      if (K && role === 'order') {
        const v = K.start[oi++]!;
        if (v !== 0) w += ` from ${levelWords(byId.get(id), v)}`;
      }
      return w;
    })
    .join(', ');
}

/** A report trimmed for storage: the best `keep` systems, coordinates rounded to 1e-4 page units. */
export function compactReport(rep: EnumerationReport, keep: number): EnumerationReport {
  return {
    ...rep,
    systems: rep.systems.slice(0, keep).map((s) => ({ ...s, figure: s.figure.map((x) => Math.round(x * 1e4) / 1e4) })),
  };
}

function hashKey(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ── guards (the database bundle and merged reports are read from JSON) ────────────────────

const ROLES: readonly Role[] = ['still', 'order', 'values', 'values-reversed'];

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const strs = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

/** A found system (`withTotal` false: as the database bundle stores it, without its score). */
export function isFoundSystem(x: unknown, withTotal = true): x is FoundSystem {
  const f = x as FoundSystem;
  return (
    !!f &&
    typeof f.key === 'string' &&
    typeof f.label === 'string' &&
    !!f.spec &&
    strs(f.spec.readings) &&
    Array.isArray(f.spec.roles) &&
    f.spec.roles.length === f.spec.readings.length &&
    f.spec.roles.every((r) => ROLES.includes(r)) &&
    (f.spec.canonical === undefined ||
      (!!f.spec.canonical &&
        Array.isArray(f.spec.canonical.still) &&
        f.spec.canonical.still.every(finite) &&
        f.spec.canonical.still.length === f.spec.roles.filter((r) => r === 'still').length &&
        Array.isArray(f.spec.canonical.start) &&
        f.spec.canonical.start.every(finite) &&
        f.spec.canonical.start.length === f.spec.roles.filter((r) => r === 'order').length)) &&
    finite(f.template) &&
    Array.isArray(f.figure) &&
    f.figure.length === N_PARAMS &&
    f.figure.every(finite) &&
    (!withTotal || finite(f.total)) &&
    finite(f.specs) &&
    (f.loose === undefined || finite(f.loose))
  );
}

export function isEnumerationReport(x: unknown): x is EnumerationReport {
  const r = x as EnumerationReport;
  return (
    !!r &&
    finite(r.dataSeed) &&
    strs(r.readings) &&
    finite(r.specCount) &&
    finite(r.specsTried) &&
    finite(r.feasible) &&
    (r.uncanonical === undefined || finite(r.uncanonical)) &&
    Array.isArray(r.systems) &&
    r.systems.every((f) => isFoundSystem(f))
  );
}
