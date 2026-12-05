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
import { isEnumerationReport } from '../../persistence/enumeration';
import { extractParts } from './extract';
import { systemFromDefinition, systemKey } from './define';
import { idealize } from './idealize';
import { structuralSignature } from './scoreDb';
import {
  compactReport,
  enumerateSteps,
  enumerationPlan,
  foundDefinition,
  mergeReports,
  realizeSpec,
  specParts,
  specs,
  type EnumerationReport,
  type Spec,
} from './enumerate';
import bundled from './enumerated.json';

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
    // 4 signed readings: 4⁴ − 3⁴ (no order) − 2⁴ (no values) + 1 (neither)
    expect(small.specCount).toBe(256 - 81 - 16 + 1);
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

describe('enumeration: shards and definitions', () => {
  // a small plan: one independent 4-set of mostly unsigned readings (69 specs)
  const cfg = only([NEAR, FAR, LENGTH, MID_ANGLE]);
  const data = seedToDataSet(config.seeds.data);
  let whole: EnumerationReport;

  it('merged shards equal a single run', () => {
    expect(enumerationPlan(cfg).specCount).toBe(69);
    whole = drain(enumerateSteps(cfg, data));
    const a = drain(enumerateSteps(cfg, data, { shard: 0, of: 2 }));
    const b = drain(enumerateSteps(cfg, data, { shard: 1, of: 2 }));
    expect(a.specsTried + b.specsTried).toBe(69);
    const m = mergeReports([a, b]);
    expect(m.specsTried).toBe(whole.specsTried);
    expect(m.feasible).toBe(whole.feasible);
    expect(m.systems.map((s) => s.key)).toEqual(whole.systems.map((s) => s.key));
    expect(m.systems.map((s) => s.specs)).toEqual(whole.systems.map((s) => s.specs));
    expect(whole.systems.reduce((n, s) => n + s.specs, 0)).toBe(whole.feasible);
    expect(() => mergeReports([a, { ...b, dataSeed: b.dataSeed + 1 }])).toThrow();
  }, 180_000);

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

  it('the bundled run is complete and made for the default readings', () => {
    expect(isEnumerationReport(bundled)).toBe(true);
    const rep = bundled as EnumerationReport;
    const plan = enumerationPlan(config);
    expect(rep.readings).toEqual(plan.readings.map((c) => c.id));
    expect(rep.specCount).toBe(plan.specCount);
    expect(rep.specsTried).toBe(rep.specCount);
    expect(rep.systems.length).toBeGreaterThan(0);
  });

  it('enumeration knobs do not change what a score means', () => {
    const tweaked = { ...config, systems: { ...config.systems, enumerate: { ...config.systems.enumerate, keep: 3, valueFill: 0.5 } } };
    expect(structuralSignature(tweaked)).toBe(structuralSignature(config));
  });
});
