import { describe, it, expect } from 'vitest';
import { holmReject, incBeta, logGamma, pairedOneSidedP, tSurvival } from './stats';

describe('stats: Student t and Holm', () => {
  it('logGamma matches factorials; incBeta has its symmetry and known values', () => {
    expect(logGamma(5)).toBeCloseTo(Math.log(24), 12);
    expect(logGamma(0.5)).toBeCloseTo(0.5 * Math.log(Math.PI), 12);
    expect(incBeta(0.3, 2, 3) + incBeta(0.7, 3, 2)).toBeCloseTo(1, 12);
    expect(incBeta(0.5, 1, 1)).toBeCloseTo(0.5, 12);
  });
  it('t tail probabilities match tables (one-sided)', () => {
    expect(tSurvival(0, 7)).toBeCloseTo(0.5, 12);
    expect(tSurvival(2.015, 5)).toBeCloseTo(0.05, 3); // t_0.95(5)
    expect(tSurvival(1.984, 99)).toBeCloseTo(0.025, 3); // t_0.975(99)
    expect(tSurvival(12.706, 1)).toBeCloseTo(0.025, 4);
    expect(tSurvival(-1.5, 9) + tSurvival(1.5, 9)).toBeCloseTo(1, 12);
  });
  it('paired one-sided test: a clear lead is significant, a tie is not, a margin raises the bar', () => {
    const lead = Array.from({ length: 30 }, (_, i) => 0.05 + 0.01 * Math.sin(i));
    const tie = Array.from({ length: 30 }, (_, i) => 0.01 * Math.sin(i));
    expect(pairedOneSidedP(lead)).toBeLessThan(1e-10);
    expect(pairedOneSidedP(tie)).toBeGreaterThan(0.1);
    expect(pairedOneSidedP(lead, 0.06)).toBeGreaterThan(0.5);
    expect(pairedOneSidedP([0.1])).toBe(1);
    expect(pairedOneSidedP([0.1, 0.1])).toBe(0); // no spread, positive: certain
  });
  it('Holm steps down and stops at the first failure', () => {
    expect(holmReject([0.01, 0.04, 0.03], 0.05)).toEqual([true, false, false]); // 0.01 ≤ .05/3; 0.03 > .05/2
    expect(holmReject([0.001, 0.02, 0.04], 0.05)).toEqual([true, true, true]);
    expect(holmReject([], 0.05)).toEqual([]);
  });
});
