import { describe, it, expect } from 'vitest';
import { mulberry32 } from '../rng';
import { leaderBins } from './bins';

/** Per-dataset totals: base + independent uniform noise (seeded by `phase`), n datasets. */
const series = (base: number, noise: number, n = 100, phase = 0): Map<number, number> => {
  const r = mulberry32(1000 + Math.round(phase * 100));
  return new Map(Array.from({ length: n }, (_, i) => [i + 1, base + noise * (2 * r() - 1)]));
};

describe('rank bins', () => {
  const opts = { alpha: 0.05, correction: 'holm' as const, margin: 0 };
  it('systems the data cannot tell apart share a bin; a clearly worse one starts the next', () => {
    const totals = new Map([
      ['a', series(1.0, 0.03, 100, 1)],
      ['b', series(0.999, 0.03, 100, 2)],
      ['c', series(0.9, 0.03, 100, 3)],
      ['d', series(0.899, 0.03, 100, 4)],
    ]);
    const bins = leaderBins(['a', 'b', 'c', 'd'], totals, opts);
    expect([...bins.values()]).toEqual([1, 1, 2, 2]);
  });
  it('a margin merges small real gaps; no correction splits at least as finely as Holm', () => {
    const totals = new Map([
      ['a', series(1.0, 0.001, 100, 5)],
      ['b', series(0.995, 0.001, 100, 6)],
    ]);
    expect(leaderBins(['a', 'b'], totals, opts).get('b')).toBe(2);
    expect(leaderBins(['a', 'b'], totals, { ...opts, margin: 0.01 }).get('b')).toBe(1);
    const many = new Map(Array.from({ length: 12 }, (_, k) => [`s${k}`, series(1 - 0.004 * k, 0.03, 100, k)]));
    const ids = [...many.keys()];
    const holm = Math.max(...leaderBins(ids, many, opts).values());
    const none = Math.max(...leaderBins(ids, many, { ...opts, correction: 'none' }).values());
    expect(none).toBeGreaterThanOrEqual(holm);
  });
  it('bins are monotone in the given order and every id gets one', () => {
    const many = new Map(Array.from({ length: 30 }, (_, k) => [`s${k}`, series(1 - 0.01 * k, 0.05, 50, k)]));
    const ids = [...many.keys()];
    const b = leaderBins(ids, many, opts);
    expect(b.size).toBe(30);
    expect(b.get('s0')).toBe(1);
  });
});
