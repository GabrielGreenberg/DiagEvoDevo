// src/core/assignment.test.ts — M4 gate for assignment legality + policies.

import { describe, it, expect } from 'vitest';
import {
  dataRelations,
  legalCandidates,
  assertLegal,
  FixedAssignment,
  BestAssignment,
  makeContext,
  type AssignmentMap,
} from './assignment';
import { REGISTRY } from './measurements/registry';
import { ScaleType } from './scale';
import { rewardOf, resolveAssignment } from './score';
import { wellSeparatedData, goldenBarChart } from './fixtures';
import { config } from '../config';

const data = wellSeparatedData();
const golden = goldenBarChart(data);

describe('assignment: legal candidates (commensurability dataType ≤ stamp, sorted census)', () => {
  // REPINNED 2026-07-17 (sorted census, scratch/probe_census_repin.ts §9): the raw census is
  // 24 = 15 ratio + 6 interval + 3 cyclic (endpoint bearings deferred — census reduction §4.1);
  // 2026-12-17 the four cross-selected ends add 4 ratio (frame) + 4 interval (page): 32.
  const [sales, order] = dataRelations(data);
  it('sales (ratio) → all 22 ratio ∪ cyclic measurements pre-dedup (v2.2: dials stay legal)', () => {
    const c = legalCandidates(sales!, REGISTRY);
    expect(c.length).toBe(22);
    expect(c.filter((m) => m.stamp === ScaleType.Ratio).length).toBe(19);
    expect(c.filter((m) => m.stamp === ScaleType.Cyclic).length).toBe(3); // tilt ×2 + fr·mid angle
    expect(c.some((m) => m.stamp === ScaleType.Interval)).toBe(false); // baseline demotion stays illegal
  });
  it('order (ordinal) → all 32 measurements (interval ∪ ratio ∪ cyclic; order readable from angles)', () => {
    const c = legalCandidates(order!, REGISTRY);
    expect(c.length).toBe(32);
    expect(c.filter((m) => m.stamp === ScaleType.Interval).length).toBe(10);
    expect(c.filter((m) => m.stamp === ScaleType.Ratio).length).toBe(19);
    expect(c.filter((m) => m.stamp === ScaleType.Cyclic).length).toBe(3); // angles carry order
  });
});

describe('assignment: FixedAssignment', () => {
  it('maps sales→length, order→mid x (the univocal x — sorted census re-point), both legal', () => {
    const ctx = makeContext(data, golden, () => 0, config);
    const map = FixedAssignment.choose(ctx);
    expect(map.get('sales')).toBe('page.displacement.magnitude');
    // 2026-07-17: the old 'page.start.projPar' consulted the stored endpoint order and left the
    // census; config.fixedCarriers.order now names the mark's univocal x-position (mid x).
    expect(map.get('order')).toBe('page.midpoint.projPar');
    expect(() => assertLegal(map, dataRelations(data))).not.toThrow();
  });
  it('rejects an illegal map (sales → an interval measurement)', () => {
    const illegal: AssignmentMap = new Map([
      ['sales', 'page.lo.projPar'], // interval (page point-class projection) — illegal for ratio sales
      ['order', 'page.lo.projPar'],
    ]);
    expect(() => assertLegal(illegal, dataRelations(data))).toThrow(/Illegal assignment/);
  });
});

describe('assignment: BestAssignment (argmax over legal maps)', () => {
  it('returns a legal map and reward ≥ the fixed reward on the golden chart', () => {
    const fixedReward = rewardOf(golden, data, resolveAssignment(FixedAssignment, data, golden));
    const bestMap = resolveAssignment(BestAssignment, data, golden);
    expect(() => assertLegal(bestMap, dataRelations(data))).not.toThrow();
    const bestReward = rewardOf(golden, data, bestMap);
    expect(bestReward).toBeGreaterThanOrEqual(fixedReward - 1e-9);
  });
  it('a cyclic carrier is LEGAL for sales now (v2.2: dials are legitimate); the best map stays legal', () => {
    // legality: sales → an angle measurement passes assertLegal (would have thrown pre-v2.2)
    const dialMap: AssignmentMap = new Map([
      ['sales', 'page.displacement.angle'],
      ['order', 'page.midpoint.projPar'],
    ]);
    expect(() => assertLegal(dialMap, dataRelations(data))).not.toThrow();
    // behavior: on the GOLDEN BARS the argmax still prefers a non-cyclic sales carrier (the bars'
    // angles are constant — salience 0), while the whole map remains legal
    const bestMap = resolveAssignment(BestAssignment, data, golden);
    expect(REGISTRY.get(bestMap.get('sales')!)!.stamp).not.toBe(ScaleType.Cyclic);
    expect(() => assertLegal(bestMap, dataRelations(data))).not.toThrow();
  });
});
