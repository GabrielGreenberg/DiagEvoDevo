// src/ui/sandboxModel.test.ts — adversarial tests for the Sandbox's pure model and the recipe
// registry it starts from. Invariants under attack:
//   • COMPARISON HONESTY: the term rows sum EXACTLY to each total (figure and bars), under every
//     scoring preset and with every optional term switched on — the panel can never show a gap
//     the score doesn't have, nor hide one it does.
//   • Bars vs bars is "level"; a figure that loses names a term that loses in the gap's direction.
//   • Dragging never mutates its input; typed coordinates never let NaN reach the scorer.
//   • Hit-testing prefers endpoints over bodies and returns null away from all ink.
//   • The pixel ↔ world transform the drag uses is the exact inverse of the one drawn with.
//   • Every recipe builds a finite figure that stays ON the page for many datasets (the rivals
//     must not pay an off-page charge the bars don't).

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../config';
import { seedToDataSet } from '../core/data';
import { seedToFigure, segBase, N_SEGMENTS } from '../core/figure';
import { scoreExact } from '../core/score';
import { RECIPES, getRecipe } from '../core/recipes';
import { pageGoldenBarChart } from '../core/fixtures';
import { applyScoringValues, SCORING_PRESETS, completeValues } from '../scoringOptions';
import { viewTransform } from './canvas';
import { compareTerms, summarizeGap, hitTest, dragHandle, setCoord } from './sandboxModel';

const everythingOn: Config = applyScoringValues(
  config,
  completeValues({ visibleRuler: true, constantBaseline: true, countLooks: true }),
);
const cfgs: { name: string; cfg: Config }[] = [
  ...SCORING_PRESETS.map((p) => ({ name: p.id, cfg: applyScoringValues(config, p.values) })),
  { name: 'everything on', cfg: everythingOn },
];

describe('compareTerms: rows sum exactly to the totals', () => {
  for (const { name, cfg } of cfgs) {
    it(`${name}: every recipe and random figures, three datasets`, () => {
      for (const dataSeed of [1, 7, 42]) {
        const data = seedToDataSet(dataSeed);
        const bars = scoreExact(getRecipe('bars')!.build(data, cfg), data, cfg);
        const figs = [...RECIPES.map((r) => r.build(data, cfg)), seedToFigure(3, cfg), seedToFigure(11, cfg)];
        for (const f of figs) {
          const bd = scoreExact(f, data, cfg);
          const rows = compareTerms(bd, bars);
          const sumFig = rows.reduce((s, r) => s + r.figure, 0);
          const sumBars = rows.reduce((s, r) => s + r.bars, 0);
          expect(sumFig).toBeCloseTo(bd.total, 10);
          expect(sumBars).toBeCloseTo(bars.total, 10);
          for (const r of rows) expect(r.delta).toBeCloseTo(r.figure - r.bars, 12);
        }
      }
    });
  }

  it('an optional term that is ON shows up as a row (not silently dropped)', () => {
    const data = seedToDataSet(1);
    const bars = scoreExact(getRecipe('bars')!.build(data, everythingOn), data, everythingOn);
    const rows = compareTerms(bars, bars);
    const keys = rows.map((r) => r.key);
    expect(keys).toContain('bonus:inkedFraction');
    expect(keys).toContain('bonus:coincidence');
    expect(keys).toContain('pen:spuriousness');
  });
});

describe('summarizeGap', () => {
  it('bars against bars reads as level', () => {
    const data = seedToDataSet(1);
    const bars = scoreExact(getRecipe('bars')!.build(data), data);
    expect(summarizeGap(bars, bars, compareTerms(bars, bars))).toBe('Level with the bar chart.');
  });

  it('a losing figure names a term that loses ground (never one that gains)', () => {
    const data = seedToDataSet(1);
    const bars = scoreExact(getRecipe('bars')!.build(data), data);
    const bd = scoreExact(seedToFigure(5), data);
    const rows = compareTerms(bd, bars);
    const text = summarizeGap(bd, bars, rows);
    expect(text).toMatch(/below the bar chart/);
    const named = rows.find((r) => text.includes(r.label.toLowerCase()))!;
    expect(named.delta).toBeLessThan(0);
  });
});

describe('dragging and typed coordinates', () => {
  const f = pageGoldenBarChart(seedToDataSet(1));

  it('dragHandle never mutates its input and moves exactly the grabbed part', () => {
    const before = Float64Array.from(f);
    const end = dragHandle(f, { seg: 2, part: 'end' }, 3, -4);
    const start = dragHandle(f, { seg: 2, part: 'start' }, 3, -4);
    const body = dragHandle(f, { seg: 2, part: 'body' }, 3, -4);
    expect(f).toEqual(before);
    const b = segBase(2);
    expect([end[b]! - f[b]!, end[b + 1]! - f[b + 1]!, end[b + 2]! - f[b + 2]!, end[b + 3]! - f[b + 3]!]).toEqual([0, 0, 3, -4]);
    expect([start[b]! - f[b]!, start[b + 1]! - f[b + 1]!, start[b + 2]! - f[b + 2]!, start[b + 3]! - f[b + 3]!]).toEqual([3, -4, 0, 0]);
    expect([body[b]! - f[b]!, body[b + 1]! - f[b + 1]!, body[b + 2]! - f[b + 2]!, body[b + 3]! - f[b + 3]!]).toEqual([3, -4, 3, -4]);
    // every other segment untouched
    for (let i = 0; i < N_SEGMENTS; i++) if (i !== 2) for (let k = 0; k < 4; k++) expect(body[segBase(i) + k]).toBe(f[segBase(i) + k]);
  });

  it('setCoord rejects NaN, ±Infinity and out-of-range segments (returns the same figure)', () => {
    for (const bad of [NaN, Infinity, -Infinity]) expect(setCoord(f, 0, 1, bad)).toBe(f);
    expect(setCoord(f, -1, 0, 5)).toBe(f);
    expect(setCoord(f, N_SEGMENTS, 0, 5)).toBe(f);
    const g = setCoord(f, 4, 3, 12.5);
    expect(g).not.toBe(f);
    expect(g[segBase(4) + 3]).toBe(12.5);
    expect(f[segBase(4) + 3]).not.toBe(12.5);
  });
});

describe('hitTest', () => {
  // two segments: a long horizontal one and a short one whose endpoint sits near the first's body
  const f = new Float64Array(N_SEGMENTS * 4).fill(1000); // park everything else far away
  f.set([0, 0, 100, 0], segBase(0));
  f.set([50, 3, 50, 10], segBase(1));

  it('prefers an endpoint over a body that is nearer', () => {
    // (50, 1.5): 1.5 from seg 0's body, 1.5 from seg 1's start — the endpoint wins
    expect(hitTest(f, 50, 1.5, 2)).toEqual({ seg: 1, part: 'start' });
  });
  it('grabs a body when no endpoint is within reach', () => {
    expect(hitTest(f, 25, 1, 2)).toEqual({ seg: 0, part: 'body' });
  });
  it('returns null away from all ink', () => {
    expect(hitTest(f, 25, 40, 2)).toBeNull();
  });
  it('a zero-length segment resolves to its END (drag pulls it out of the dot)', () => {
    const g = Float64Array.from(f);
    g.set([200, 200, 200, 200], segBase(2));
    expect(hitTest(g, 200.5, 200, 2)).toEqual({ seg: 2, part: 'end' });
  });
});

describe('viewTransform round-trip', () => {
  it('wx/wy invert tx/ty for odd viewports and canvas sizes', () => {
    const views = [
      { minX: -115, minY: -115, maxX: 115, maxY: 115 },
      { minX: -3, minY: 40, maxX: 900, maxY: 41 },
    ];
    for (const v of views)
      for (const [W, H] of [[800, 600], [301, 977], [1, 1]] as const) {
        const t = viewTransform(v, W, H);
        for (const [x, y] of [[0, 0], [12.5, -7], [v.maxX, v.minY]] as const) {
          expect(t.wx(t.tx(x))).toBeCloseTo(x, 8);
          expect(t.wy(t.ty(y))).toBeCloseTo(y, 8);
        }
      }
  });
});

describe('recipes', () => {
  it('ids are unique and every recipe builds a finite 48-number figure', () => {
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(RECIPES.length);
    const data = seedToDataSet(1);
    for (const r of RECIPES) {
      const f = r.build(data);
      expect(f.length).toBe(N_SEGMENTS * 4);
      for (const x of f) expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('every RIVAL recipe stays inside the page (plus its uncharged grace band) for many datasets', () => {
    // The grace band is where offPageInk starts charging (config.pageBounds.margin).
    // EXCLUDED, deliberately: 'bars' and 'mirrored-bars' are the Evolve reference cell's
    // origin-anchored layout (a pinned pure x-translation of the page golden, reference.test.ts),
    // which overhangs the right edge to x ≈ 184 and pays an off-page charge (≈0.21 at the default
    // data seed). That is an OPEN QUESTION put to the user (2026-12-04), not something this test
    // may paper over; the rivals must not inherit the defect.
    const m = config.pageBounds.margin;
    const pb = { x0: config.pageBounds.x0 - m, y0: config.pageBounds.y0 - m, x1: config.pageBounds.x1 + m, y1: config.pageBounds.y1 + m };
    const rivals = RECIPES.filter((r) => r.id !== 'bars' && r.id !== 'mirrored-bars');
    for (let seed = 1; seed <= 30; seed++) {
      const data = seedToDataSet(seed);
      for (const r of rivals) {
        const f = r.build(data);
        for (let i = 0; i < N_SEGMENTS; i++) {
          const b = segBase(i);
          for (const [x, y] of [[f[b]!, f[b + 1]!], [f[b + 2]!, f[b + 3]!]]) {
            expect(x, `${r.id} seed ${seed}`).toBeGreaterThanOrEqual(pb.x0);
            expect(x, `${r.id} seed ${seed}`).toBeLessThanOrEqual(pb.x1);
            expect(y, `${r.id} seed ${seed}`).toBeGreaterThanOrEqual(pb.y0);
            expect(y, `${r.id} seed ${seed}`).toBeLessThanOrEqual(pb.y1);
          }
        }
      }
    }
  });

  it("'bars' is exactly the Evolve reference cell's figure", () => {
    const data = seedToDataSet(9);
    expect(getRecipe('bars')!.build(data, config)).toEqual(
      pageGoldenBarChart(data, config, 1, config.ui.referenceAnchor),
    );
  });
});
