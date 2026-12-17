// Adversarial tests for the enumeration of complete systems (core/systems/enumerate.ts).
//
// Invariants attacked:
//   • COUNTING — the closed-form spec count (inclusion–exclusion) equals the generator's, every spec
//     carries BOTH relations, readings are distinct, and the lossless reductions hold (no reversed
//     values on a reading that cannot be negative; order runs one way).
//   • INDEPENDENCE — a 4-set is kept iff its readings are functionally independent at generic
//     segments: the four endpoint coordinates are, a set with mid x beside left x and right x is not.
//   • REALIZATION — a bar-like spec is drawn exactly from a random start and reads back as the
//     system it asked for; a held-still reading really is constant.
//   • CANONICAL DRAWING — fixing the roles fixes the drawing: held-still readings sit at standard
//     levels (tilts at 0°/45°/90°/135° as a reader sees them, positions on the axis), order at
//     EXACTLY evenly spaced levels, and nothing of the starting figure survives (two different
//     starts give the same drawing). Bars come out as bars: upright, on the axis, evenly spaced.
//   • SHARDS — shards partition the plan: merged shards equal one run (same systems, counts).
//   • DEFINITIONS — a found system becomes a valid, persistable library definition (stable id,
//     every other reading entailed) that redraws for a new dataset.
//   • STORAGE — the guard rejects malformed reports; the bundled full run is complete and valid;
//     enumeration knobs don't change the score database's signature.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { frameFromConfig, pageFromConfig } from '../frame';
import { allCarriers, carriers } from '../measurements/registry';
import { isDefinition } from '../../persistence/systems';
import { constantSpread, extractParts } from './extract';
import { systemFromDefinition, systemKey } from './define';
import { idealize } from './idealize';
import { structuralSignature } from './scoreDb';
import {
  betterRepresentative,
  canonicalize,
  compactReport,
  enumerateSteps,
  isEnumerationReport,
  enumerationPlan,
  foundDefinition,
  mergeReports,
  realizeSpec,
  specParts,
  specWords,
  specs,
  standardLevels,
  type EnumerationReport,
  type Spec,
} from './enumerate';

const only = (ids: string[], base: Config = config): Config => ({
  ...base,
  carriers: { disabled: allCarriers(base).map((c) => c.id).filter((id) => !ids.includes(id)) },
});
const drain = <T, R>(g: Generator<T, R, void>): R => {
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
};

const LEFT_X = 'frame.lo.projPar';
const LOWER_Y = 'frame.lo.projPerp';
const RIGHT_X = 'frame.hi.projPar';
const UPPER_Y = 'frame.hi.projPerp';
const MID_X = 'frame.midpoint.projPar';
const LENGTH = 'page.displacement.magnitude';
const TILT = 'page.displacement.angle';
const NEAR = 'frame.lo.magnitude';
const FAR = 'frame.hi.magnitude';
const MID_ANGLE = 'frame.midpoint.angle';

describe('enumeration: counting', () => {
  const plan = enumerationPlan(config);

  it('the closed-form spec count equals the generator, and every spec is complete', () => {
    let n = 0;
    for (const s of specs(plan)) {
      n++;
      expect(s.readings).toHaveLength(4);
      expect(new Set(s.readings).size).toBe(4);
      expect(s.roles).toContain('order');
      expect(s.roles.some((r) => r === 'values' || r === 'values-reversed')).toBe(true);
    }
    expect(n).toBe(plan.specCount);
    expect(n).toBeGreaterThan(0);
  });

  it('by default no reading carries values reversed; with reversed "angles", only angles do', () => {
    for (const sp of specs(plan)) expect(sp.roles).not.toContain('values-reversed');
    const ang = enumerationPlan({ ...config, systems: { ...config.systems, enumerate: { ...config.systems.enumerate, reversed: 'angles' as const } } });
    const byId = new Map(ang.readings.map((c) => [c.id, c]));
    let seen = 0;
    for (const sp of specs(ang))
      sp.readings.forEach((id, i) => {
        if (sp.roles[i] === 'values-reversed') {
          seen++;
          expect(byId.get(id)!.unitClass).toBe('angle');
        }
      });
    expect(seen).toBeGreaterThan(0);
  });

  it('never asks a reading that cannot be negative to carry values reversed', () => {
    const unsigned = new Set([LENGTH, NEAR, FAR, 'page.displacement.projPar', 'page.displacement.projPerp', 'frame.midpoint.magnitude']);
    for (const s of specs(plan)) s.readings.forEach((id, i) => unsigned.has(id) && expect(s.roles[i]).not.toBe('values-reversed'));
  });

  it('keeps the four endpoint coordinates and drops a set with mid x beside left and right x', () => {
    const ids = plan.readings.map((c) => c.id);
    const has = (set: string[]): boolean =>
      plan.sets.some((s) => set.every((id) => s.map((i) => ids[i]).includes(id)) && s.length === set.length);
    expect(has([LEFT_X, LOWER_Y, RIGHT_X, UPPER_Y])).toBe(true);
    expect(has([LEFT_X, RIGHT_X, MID_X, UPPER_Y])).toBe(false);
    // the parallelogram law ties the three origin distances to length
    expect(has([NEAR, FAR, 'frame.midpoint.magnitude', LENGTH])).toBe(false);
  });

  it('counts only the readings switched on', () => {
    const small = enumerationPlan(only([LEFT_X, LOWER_Y, RIGHT_X, UPPER_Y]));
    expect(small.readings).toHaveLength(4);
    expect(small.sets).toHaveLength(1);
    // 4 signed readings, no reversed values (the default): 3⁴ − 2⁴ (no order) − 2⁴ (no values) + 1 (neither)
    expect(config.systems.enumerate.reversed).toBe('none');
    expect(small.specCount).toBe(81 - 16 - 16 + 1);
    // reversed allowed everywhere: 4⁴ − 3⁴ − 2⁴ + 1
    const all = { ...config, systems: { ...config.systems, enumerate: { ...config.systems.enumerate, reversed: 'all' as const } } };
    expect(enumerationPlan(only([LEFT_X, LOWER_Y, RIGHT_X, UPPER_Y], all)).specCount).toBe(256 - 81 - 16 + 1);
    expect(enumerationPlan(only([LEFT_X, LOWER_Y, RIGHT_X])).specCount).toBe(0);
  });
});

describe('enumeration: realization', () => {
  const data = seedToDataSet(config.seeds.data);
  const bars: Spec = { readings: [MID_X, LOWER_Y, UPPER_Y, TILT], roles: ['order', 'still', 'values', 'still'] };

  it('draws a bar-like spec exactly from a random start, and it reads back as that system', () => {
    const r = realizeSpec(bars, data, config);
    expect(r.feasible).toBe(true);
    expect(r.worst).toBeLessThanOrEqual(1);
    const ex = extractParts(r.figure, data, config);
    const carriesValues = ex.correspondences.filter((k) => k.relation === 'sales').flatMap((k) => k.readings);
    const carriesOrder = ex.correspondences.filter((k) => k.relation === 'order').flatMap((k) => k.readings);
    expect(carriesValues).toContain(UPPER_Y);
    expect(carriesOrder).toContain(MID_X);
    // held still = the same value on every segment (to within the agreement tolerance: a few % of the page)
    const frame = frameFromConfig(config);
    const page = pageFromConfig(config);
    const ly = carriers(config).find((c) => c.id === LOWER_Y)!.measurement.extract(r.figure, frame, page);
    expect(Math.max(...ly) - Math.min(...ly)).toBeLessThan(0.05 * (config.pageBounds.y1 - config.pageBounds.y0));
  });

  it('spec parts: one correspondence per carrying reading, level-free constants for still ones', () => {
    const p = specParts(bars, data, config);
    expect(p.correspondences.map((k) => k.relation).sort()).toEqual(['order', 'sales']);
    expect(p.constants.map((k) => k.readings[0]).sort()).toEqual([LOWER_Y, TILT].sort());
    for (const k of p.constants) expect(k.value).toBeUndefined();
    const rev = specParts({ ...bars, roles: ['order', 'still', 'values-reversed', 'still'] }, data, config);
    expect(rev.correspondences.find((k) => k.relation === 'sales')!.direction).toBe(-1);
  });

  it('a level-free constant leaves the level to the template but holds it still', () => {
    const p = specParts(bars, data, config);
    const res = idealize(p, data, config, Float64Array.from(realizeSpec(bars, data, config).figure), { freeze: false });
    for (const x of res.residuals.filter((q) => q.role === 'constant')) expect(x.rms).toBeLessThan(1);
  });
});

describe('enumeration: canonical drawing', () => {
  const data = seedToDataSet(config.seeds.data);
  const frame = frameFromConfig(config);
  const page = pageFromConfig(config);
  // the reader's (tie-blurred) readings, and the ink's own (true min/max: what a drawing is held to)
  const read = (id: string, fig: Float64Array): Float64Array => carriers(config).find((c) => c.id === id)!.measurement.extract(fig, frame, page);
  const ink = (id: string, fig: Float64Array): Float64Array => carriers(config).find((c) => c.id === id)!.measurement.extract(fig, frame, page, 0);
  const bars: Spec = { readings: [MID_X, LOWER_Y, UPPER_Y, TILT], roles: ['order', 'still', 'values', 'still'] };
  const tol = 0.5; // page units: well inside the agreement tolerance σ_eq (5)

  it('standard tilts are horizontal, 45°, vertical and 135° as drawn (the axial reading doubles the angle)', () => {
    const tilt = carriers(config).find((c) => c.id === TILT)!;
    const lv = standardLevels(tilt, config);
    expect(lv).toHaveLength(4);
    // one segment at each physical angle, read back
    const fig = new Float64Array(48);
    [0, 45, 90, 135].forEach((deg, k) => {
      const a = (deg * Math.PI) / 180;
      fig.set([0, 0, 10 * Math.cos(a), 10 * Math.sin(a)], 4 * k);
    });
    const r = tilt.measurement.extract(fig, frame, page);
    for (let k = 0; k < 4; k++) expect(Math.abs(Math.sin((r[k]! - lv[k]!) / 2))).toBeLessThan(1e-6);
    // positions: on the axis first
    expect(standardLevels(carriers(config).find((c) => c.id === LOWER_Y)!, config)[0]).toBe(0);
  });

  it('a canonical spec pins every level: still readings valued, order exact and evenly spaced from its start', () => {
    const p = specParts({ ...bars, canonical: { still: [0, Math.PI], start: [10] } }, data, config);
    expect(p.constants.map((k) => k.value)).toEqual([0, Math.PI]);
    const ord = p.correspondences.find((k) => k.relation === 'order')!;
    expect(ord.exact).toBe(true);
    // one step above the start (no item AT the start, where a length would be zero), reaching start + span
    const lv = ord.scale.levels!;
    const step = (lv[lv.length - 1]! - 10) / lv.length;
    expect(step).toBeGreaterThan(0);
    expect(lv[0]).toBeCloseTo(10 + step, 9);
    const gaps = ord.scale.levels!.slice(1).map((v, i) => v - ord.scale.levels![i]!);
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0]!, 9);
    // without `canonical`, nothing is pinned (the free drawing the enumeration starts from)
    const free = specParts(bars, data, config);
    expect(free.correspondences.some((k) => k.exact)).toBe(false);
  });

  it('bars come out as bars: on the axis, upright, evenly spaced — whatever figure they start from', () => {
    const a = realizeSpec(bars, data, config);
    expect(a.feasible).toBe(true);
    // a second, visibly different free drawing of the same spec: shove every endpoint around
    const shoved = Float64Array.from(a.figure, (x, i) => x + 8 * Math.sin(1.7 * i + 0.3));
    const b = { figure: idealize(specParts(bars, data, config), data, config, shoved, { freeze: false, exact: false }).figure };
    // the two free drawings really differ (the quirks a canonical drawing must remove)
    expect(Math.max(...a.figure.map((x, i) => Math.abs(x - b.figure[i]!)))).toBeGreaterThan(5);
    const ca = canonicalize(bars, data, config, a.figure)!;
    const cb = canonicalize(bars, data, config, b.figure)!;
    expect(ca && cb).toBeTruthy();
    expect(ca.result.spec.canonical).toEqual(cb.result.spec.canonical);
    const fa = ca.result.figure;
    for (const id of [MID_X, LOWER_Y, UPPER_Y]) {
      const ra = ink(id, fa);
      const rb = ink(id, cb.result.figure);
      for (let i = 0; i < ra.length; i++) expect(Math.abs(ra[i]! - rb[i]!)).toBeLessThan(tol);
    }
    // on the axis
    for (const y of ink(LOWER_Y, fa)) expect(Math.abs(y)).toBeLessThan(tol);
    // upright: every segment vertical
    for (let i = 0; i < 12; i++) expect(Math.abs(fa[4 * i]! - fa[4 * i + 2]!)).toBeLessThan(tol);
    // evenly spaced in label order
    const xs = Array.from(ink(MID_X, fa)).sort((p, q) => p - q);
    const gaps = xs.slice(1).map((v, i) => v - xs[i]!);
    for (const g of gaps) expect(Math.abs(g - gaps[0]!)).toBeLessThan(tol);
    expect(specWords(ca.result.spec, config)).toMatch(/lower y held still at 0.*tilt held still at 90°/);
  }, 60_000);

  it('EXACT (expressive adequacy): every reading holds to exactTol, read off the ink — no bar floats', () => {
    const c = canonicalize(bars, data, config, realizeSpec(bars, data, config).figure)!;
    const fig = c.result.figure;
    expect(c.result.worst).toBeLessThanOrEqual(config.systems.solver.exactTol);
    const exact = (id: string): Float64Array => carriers(config).find((k) => k.id === id)!.measurement.extract(fig, frame, page, 0);
    // the physical lower endpoint of every bar is ON the axis (to well under a thousandth of a unit)
    for (let i = 0; i < 12; i++) expect(Math.abs(Math.min(fig[4 * i + 1]!, fig[4 * i + 3]!))).toBeLessThan(1e-3);
    // heights exactly proportional to the values
    const uy = exact(UPPER_Y);
    const k = Math.max(...Array.from(uy, (u, i) => u / data.values[i]!));
    for (let i = 0; i < 12; i++) expect(Math.abs(uy[i]! - k * data.values[i]!)).toBeLessThan(1e-3);
    // the reader's own (tie-blurred) lower y is NOT constant on a perfectly grounded bar chart:
    // min is smoothed with ε_sort, so a bar of height h reads ≈ −ε²/(4h) — the score sees a slightly
    // uneven baseline that the ink does not have (a finding reported to the user, not a bug here)
    const blurred = read(LOWER_Y, fig);
    if (config.census.epsSort > 0) expect(Math.max(...blurred) - Math.min(...blurred)).toBeGreaterThan(1e-3);
  }, 60_000);


  it('the canonical drawing reads back as the system it asked for, and the guard checks its levels', () => {
    const c = canonicalize(bars, data, config, realizeSpec(bars, data, config).figure)!;
    const carriesValues = c.parts.correspondences.filter((k) => k.relation === 'sales').flatMap((k) => k.readings);
    const carriesOrder = c.parts.correspondences.filter((k) => k.relation === 'order').flatMap((k) => k.readings);
    expect(carriesValues).toContain(UPPER_Y);
    expect(carriesOrder).toContain(MID_X);
    const sys = { key: 'k', label: 'l', spec: c.result.spec, template: -1, figure: Array.from(c.result.figure), total: 1, specs: 1 };
    const rep = { dataSeed: 1, readings: bars.readings, specCount: 1, specsTried: 1, feasible: 1, uncanonical: 0, systems: [sys] };
    expect(isEnumerationReport(rep)).toBe(true);
    expect(isEnumerationReport({ ...rep, systems: [{ ...sys, spec: { ...bars, canonical: { still: [0], start: [0] } } }] })).toBe(false);
    expect(isEnumerationReport({ ...rep, systems: [{ ...sys, spec: { ...bars, canonical: { still: [0, 1], start: [] } } }] })).toBe(false);
    expect(isEnumerationReport({ ...rep, systems: [{ ...sys, spec: { ...bars, canonical: { still: [0, NaN], start: [0] } } }] })).toBe(false);
  }, 60_000);
});

describe('production rules: a canonical system is constructed segment by segment', () => {
  // Gabriel 2026-12-13: each system a production rule — data in, an accurate drawing out, whatever
  // figure the solver is handed.
  const data = seedToDataSet(config.seeds.data);
  const frame = frameFromConfig(config);
  const page = pageFromConfig(config);
  const ink = (id: string, fig: Float64Array): Float64Array => carriers(config).find((c) => c.id === id)!.measurement.extract(fig, frame, page, 0);
  const swapped: Spec = { readings: [LEFT_X, LOWER_Y, LENGTH, TILT], roles: ['values', 'still', 'order', 'still'], canonical: { still: [0, Math.PI], start: [0] } };

  it('the drawing is a function of the data and the system, not of the starting figure', () => {
    const p = specParts(swapped, data, config);
    const starts = [new Float64Array(48), Float64Array.from({ length: 48 }, (_, i) => 70 * Math.sin(3.1 * i)), realizeSpec({ readings: swapped.readings, roles: swapped.roles }, data, config).figure];
    const draws = starts.map((t) => idealize(p, data, config, t, { freeze: false }).figure);
    for (const id of [LEFT_X, LOWER_Y, RIGHT_X, UPPER_Y, LENGTH]) {
      const a = ink(id, draws[0]!);
      for (const d of draws.slice(1)) {
        const b = ink(id, d);
        for (let i = 0; i < 12; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(1e-9);
      }
    }
  }, 60_000);

  it('bar lengths = order, bar positions = values: exact to machine precision, upright on the axis', () => {
    const fig = idealize(specParts(swapped, data, config), data, config, new Float64Array(48), { freeze: false }).figure;
    const lx = ink(LEFT_X, fig);
    const rx = ink(RIGHT_X, fig);
    const ly = ink(LOWER_Y, fig);
    const len = ink(LENGTH, fig);
    const k = lx[0]! / data.values[0]!;
    const step = len[0]!; // LABEL order: item i (the i-th label) gets length (i + 1)·step
    for (let i = 0; i < 12; i++) {
      expect(Math.abs(lx[i]! - k * data.values[i]!)).toBeLessThan(1e-8); // position = value
      expect(Math.abs(rx[i]! - lx[i]!)).toBeLessThan(1e-8); // upright
      expect(Math.abs(ly[i]!)).toBeLessThan(1e-8); // on the axis
    }
    for (let i = 0; i < 12; i++) expect(Math.abs(len[i]! - (i + 1) * step)).toBeLessThan(1e-8); // length = label order, from one step
    expect(step).toBeGreaterThan(0);
  }, 60_000);

  it('one system, two rules: the rule that holds every constant EXACTLY represents it, whatever it scores', () => {
    // The swapped bar chart read back from two specs: one fixes lower y and tilt outright, the other
    // (both positions and near dist carry values, upper y carries order) leaves the baseline to fall
    // where the solver puts it — inside the quiet threshold, but off the axis.
    const free: Spec = { readings: [LEFT_X, RIGHT_X, UPPER_Y, NEAR], roles: ['values', 'values', 'order', 'values'], canonical: { still: [], start: [0] } };
    const draw = (sp: Spec) => idealize(specParts(sp, data, config), data, config, new Float64Array(48), { freeze: false }).figure;
    const fixedFig = draw(swapped);
    const fixedParts = extractParts(fixedFig, data, config);
    expect(constantSpread(fixedParts, fixedFig, config)).toBeLessThanOrEqual(config.systems.solver.exactTol);
    const freeFig = draw(free);
    const freeParts = extractParts(freeFig, data, config);
    // a loose drawing (judged against the constants the exact rule's class claims) never wins
    const freeLoose = Math.max(constantSpread(freeParts, freeFig, config), constantSpread(fixedParts, freeFig, config));
    const fixed = { loose: constantSpread(fixedParts, fixedFig, config), total: fixedParts.breakdown.total };
    const loose = { loose: Math.max(freeLoose, 2 * config.systems.solver.exactTol), total: fixed.total + 1 };
    expect(betterRepresentative(fixed, loose, config)).toBe(true);
    expect(betterRepresentative(loose, fixed, config)).toBe(false);
    // between two exact rules (or two loose ones), the score decides
    expect(betterRepresentative({ loose: 0, total: 2 }, { loose: 0, total: 1 }, config)).toBe(true);
    expect(betterRepresentative({ loose: 1, total: 1 }, { loose: 1, total: 2 }, config)).toBe(false);
    // an old report (no loose recorded) never displaces an exact one
    expect(betterRepresentative({ total: 9 }, { loose: 0, total: 1 }, config)).toBe(false);
    // among exact drawings, order starting on the axis beats a higher score elsewhere
    const at = { loose: 0, total: 1, spec: { readings: ['a'], roles: ['order'], canonical: { still: [], start: [0] } } } as const;
    const off = { loose: 0, total: 2, spec: { readings: ['a'], roles: ['order'], canonical: { still: [], start: [45] } } } as const;
    expect(betterRepresentative(at as never, off as never, config)).toBe(true);
    expect(betterRepresentative(off as never, at as never, config)).toBe(false);
  }, 120_000);

  it('a system with no drawing is reported, not faked: positions both = value force an upright segment, so tilt cannot carry order', () => {
    const imp: Spec = { readings: [LEFT_X, RIGHT_X, TILT, NEAR], roles: ['values', 'values', 'order', 'values'], canonical: { still: [], start: [0] } };
    const res = idealize(specParts(imp, data, config), data, config, new Float64Array(48), { freeze: false });
    const worst = Math.max(...res.residuals.filter((r) => r.role === 'carries' || r.role === 'constant').map((r) => r.rms));
    expect(worst).toBeGreaterThan(config.systems.solver.exactTol);
    expect(canonicalize({ readings: imp.readings, roles: imp.roles }, data, config, res.figure)).toBeNull();
  }, 120_000);
});

describe('enumeration: shards and definitions', () => {
  // a small plan: one independent 4-set of mostly unsigned readings (50 specs: no reversed values)
  const cfg = only([NEAR, FAR, LENGTH, MID_ANGLE]);
  const data = seedToDataSet(config.seeds.data);
  let whole: EnumerationReport;

  it('merged shards equal a single run', () => {
    expect(enumerationPlan(cfg).specCount).toBe(50);
    whole = drain(enumerateSteps(cfg, data));
    const a = drain(enumerateSteps(cfg, data, { shard: 0, of: 2 }));
    const b = drain(enumerateSteps(cfg, data, { shard: 1, of: 2 }));
    expect(a.specsTried + b.specsTried).toBe(50);
    const m = mergeReports([a, b], cfg);
    expect(m.specsTried).toBe(whole.specsTried);
    // the same REPRESENTATIVE spec per system, whichever shard drew it
    expect(m.systems.map((s) => JSON.stringify(s.spec))).toEqual(whole.systems.map((s) => JSON.stringify(s.spec)));
    for (const s of whole.systems) expect(Number.isFinite(s.loose)).toBe(true);
    expect(m.feasible).toBe(whole.feasible);
    expect(m.systems.map((s) => s.key)).toEqual(whole.systems.map((s) => s.key));
    expect(m.systems.map((s) => s.specs)).toEqual(whole.systems.map((s) => s.specs));
    expect(m.uncanonical).toBe(whole.uncanonical);
    // every drawable spec either has a canonical drawing (and counts toward a system) or is counted out
    expect(whole.systems.reduce((n, s) => n + s.specs, 0)).toBe(whole.feasible - whole.uncanonical);
    for (const s of whole.systems) expect(s.spec.canonical).toBeDefined();
    expect(() => mergeReports([a, { ...b, dataSeed: b.dataSeed + 1 }], cfg)).toThrow();
  }, 420_000); // three 50-spec runs; ≈ 240 s alone on one cloud core

  it('a found system is a valid definition: stable id, the rest entailed, redraws for new data', () => {
    if (!whole.systems.length) throw new Error('no feasible system in the small plan');
    const f = whole.systems[0]!;
    const def = foundDefinition(f, whole, cfg, 1);
    expect(isDefinition(JSON.parse(JSON.stringify(def)))).toBe(true);
    expect(foundDefinition(f, whole, cfg, 2).id).toBe(def.id);
    expect(def.parts.entailed.sort()).toEqual(whole.readings.filter((id) => !f.spec.readings.includes(id)).sort());
    expect(systemKey(def.parts)).toBeTypeOf('string');
    const sys = systemFromDefinition(def);
    const fig = sys.realize(seedToDataSet(7), cfg);
    expect(fig.every(Number.isFinite)).toBe(true);
    // canonical: its held-still readings are valued, its order exact — the redraw is determinate
    for (const k of def.parts.constants) expect(k.value).toBeTypeOf('number');
    for (const k of def.parts.correspondences) if (k.strength === 'ord') expect(k.exact).toBe(true);
    // the canonical levels are part of the id
    const other = { ...f, spec: { ...f.spec, canonical: { still: f.spec.canonical!.still.map((v) => v + 1), start: f.spec.canonical!.start } } };
    if (other.spec.canonical.still.length) expect(foundDefinition(other, whole, cfg, 1).id).not.toBe(def.id);
  }, 60_000);

  it('compacting keeps the best systems and rounds coordinates', () => {
    const c = compactReport(whole, 2);
    expect(c.systems.length).toBeLessThanOrEqual(2);
    expect(c.systems.map((s) => s.key)).toEqual(whole.systems.slice(0, 2).map((s) => s.key));
    for (const s of c.systems) for (const x of s.figure) expect(Math.abs(x * 1e4 - Math.round(x * 1e4))).toBeLessThan(1e-6);
    expect(isEnumerationReport(c)).toBe(true);
  });
});

describe('enumeration: storage', () => {
  it('the guard rejects malformed reports', () => {
    const good = { dataSeed: 1, readings: [LEFT_X], specCount: 1, specsTried: 1, feasible: 0, systems: [] };
    expect(isEnumerationReport(good)).toBe(true);
    expect(isEnumerationReport(null)).toBe(false);
    expect(isEnumerationReport({ ...good, readings: [1] })).toBe(false);
    const sys = { key: 'k', label: 'l', spec: { readings: [LEFT_X], roles: ['sideways'] }, template: 1, figure: new Array(48).fill(0), total: 1, specs: 1 };
    expect(isEnumerationReport({ ...good, systems: [sys] })).toBe(false);
    expect(isEnumerationReport({ ...good, systems: [{ ...sys, spec: { readings: [LEFT_X], roles: ['order'] }, figure: [0, 1] }] })).toBe(false);
    expect(isEnumerationReport({ ...good, systems: [{ ...sys, spec: { readings: [LEFT_X], roles: ['order'] } }] })).toBe(true);
  });

  it('enumeration knobs do not change what a score means', () => {
    const tweaked = { ...config, systems: { ...config.systems, enumerate: { ...config.systems.enumerate, keep: 3, valueFill: 0.5 } } };
    expect(structuralSignature(tweaked)).toBe(structuralSignature(config));
  });
});
