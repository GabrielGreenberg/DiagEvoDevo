// Origin-anchored reference (user request 2026-12-04): the reference cell's golden bars slide right
// so item A stands on the frame origin, squeezed so every bar stays on the page (user decision
// 2026-12-04, superseding the earlier pure x-translation that overhung the right edge).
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

  it('origin anchor keeps heights and baseline, A on the origin, L at the right page pad (squeezed)', () => {
    const pb = config.pageBounds;
    const pad = 0.04 * (pb.x1 - pb.x0);
    for (const seed of [1, 5, 42]) {
      const d = seedToDataSet(seed);
      const page = pageGoldenBarChart(d, config, 1, 'page');
      const orig = pageGoldenBarChart(d, config, 1, 'origin');
      expect(orig[segBase(0)]).toBe(config.frame.origin[0]);
      expect(orig[segBase(N_ITEMS - 1)]).toBeCloseTo(pb.x1 - pad, 9);
      const gaps = new Set<string>();
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        expect(orig[b + 1]).toBe(page[b + 1]); // same baseline
        expect(orig[b + 3]).toBe(page[b + 3]); // same heights
        expect(orig[b]).toBe(orig[b + 2]); // still vertical
        if (i > 0) gaps.add((orig[b]! - orig[segBase(i - 1)]!).toFixed(9)); // even spacing
      }
      expect(gaps.size).toBe(1);
    }
  });

  it('the origin-anchored reference keeps every endpoint on the page and pays ~no off-page ink', () => {
    const pb = config.pageBounds;
    for (const seed of [1, 2, 7, 123]) {
      const r = buildReference(seed, config);
      for (const x of r.figure) {
        expect(x).toBeGreaterThanOrEqual(Math.min(pb.x0, pb.y0));
        expect(x).toBeLessThanOrEqual(Math.max(pb.x1, pb.y1));
      }
      const off = r.breakdown.penalties.find((p) => p.name === 'offPageInk')!;
      expect(off.weighted).toBeLessThan(0.005);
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
