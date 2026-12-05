// Origin-anchored reference (user request 2026-12-04): the reference cell's golden bars slide right
// so item A stands on the frame origin — a PURE x-translation of the page golden, nothing else.
import { describe, expect, it } from 'vitest';
import { N_ITEMS, config } from '../config';
import { seedToDataSet } from '../core/data';
import { pageGoldenBarChart } from '../core/fixtures';
import { segBase } from '../core/figure';
import { buildReference } from './reference';

describe('reference anchor', () => {
  it("default config anchors the reference at the frame origin: A's bar is at x = origin.x, y from 0", () => {
    expect(config.ui.referenceAnchor).toBe('origin');
    for (const seed of [1, 2, 7, 123]) {
      const f = buildReference(seed, config).figure;
      expect(f[segBase(0) + 0]).toBe(config.frame.origin[0]);
      expect(f[segBase(0) + 2]).toBe(config.frame.origin[0]);
      expect(f[segBase(0) + 1]).toBe(0);
    }
  });

  it('origin anchor is a pure rigid x-translation of the page layout (same heights, spacing, baseline)', () => {
    for (const seed of [1, 5, 42]) {
      const d = seedToDataSet(seed);
      const page = pageGoldenBarChart(d, config, 1, 'page');
      const orig = pageGoldenBarChart(d, config, 1, 'origin');
      const dx = orig[segBase(0)]! - page[segBase(0)]!;
      expect(dx).toBeGreaterThan(0); // slid to the RIGHT
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        expect(orig[b]! - page[b]!).toBeCloseTo(dx, 12);
        expect(orig[b + 2]! - page[b + 2]!).toBeCloseTo(dx, 12);
        expect(orig[b + 1]).toBe(page[b + 1]);
        expect(orig[b + 3]).toBe(page[b + 3]);
      }
    }
  });

  it("follows a moved frame origin, and 'page' restores the original layout bit-for-bit", () => {
    const d = seedToDataSet(3);
    const moved = { ...config, frame: { ...config.frame, origin: [-30, 0] as [number, number] } };
    expect(pageGoldenBarChart(d, moved, 1, 'origin')[segBase(0)]).toBe(-30);
    const pageCfg = { ...config, ui: { ...config.ui, referenceAnchor: 'page' as const } };
    expect(Array.from(buildReference(3, pageCfg).figure)).toEqual(Array.from(pageGoldenBarChart(d, config)));
  });
});
