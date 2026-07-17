// src/core/penalties/offPageInk.test.ts
//
// Adversarial tests for the finite-page term (W3.1). The term's job is to close the inflation
// asymptote WITHOUT disturbing in-page figures, so the tests attack both directions: in-page
// figures must pay ~nothing (the certified defaults survive), runaway figures must pay ~full
// charge with a live gradient pointing home, and the Value/exact twins must agree bit-tightly.

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { segBase } from '../figure';
import type { Figure } from '../figure';
import { loudGoldenBarChart, pageGoldenBarChart } from '../fixtures';
import { frameFromConfig, pageFromConfig } from '../frame';
import { gradcheckBuild } from '../autograd/gradcheck';
import { mulberry32, uniform } from '../rng';
import { buildLeaves } from '../gradient';
import { scoreValue, scoreExact } from '../score';
import { offPageInk } from './offPageInk';
import type { PenaltyContext } from './registry';
import { REGISTRY } from '../measurements/registry';

const ctxFor = (cfg: Config): PenaltyContext =>
  ({
    map: new Map(),
    registry: REGISTRY,
    frame: frameFromConfig(cfg),
    page: pageFromConfig(cfg),
    data: seedToDataSet(1, cfg),
    cfg,
  }) as unknown as PenaltyContext;

const shift = (f: Figure, dx: number, dy: number): Figure => {
  const out = Float64Array.from(f);
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    out[b] = out[b]! + dx;
    out[b + 1] = out[b + 1]! + dy;
    out[b + 2] = out[b + 2]! + dx;
    out[b + 3] = out[b + 3]! + dy;
  }
  return out;
};

describe('offPageInk (exact form)', () => {
  const data = seedToDataSet(1, config);
  const ctx = ctxFor(config);
  const golden = loudGoldenBarChart(data);

  it('an in-page figure pays ~nothing (certified defaults undisturbed)', () => {
    expect(offPageInk.valueExact(pageGoldenBarChart(data), ctx)).toBeLessThan(0.02);
  });

  it('GROUNDING IS NOT PUNISHED: a baseline exactly on the page edge is inside the grace band', () => {
    // The canonical optimum grounds start-y at 0 — the page edge. The membership transition sits
    // margin pu OUTSIDE the page, so on-edge ink pays ~σ(margin/softness) ≈ 2%, not σ(0) = 50%.
    // (The un-margined form failed exactly here — the term fought grounding.)
    const grounded = pageGoldenBarChart(data); // start y = 0 for every bar
    const floating = shift(grounded, 0, 30); // same bars, baseline mid-page
    const g = offPageInk.valueExact(grounded, ctx);
    expect(g).toBeLessThan(0.02);
    // Grounding may cost at most a whisker vs floating mid-page (never a structural pressure).
    expect(g - offPageInk.valueExact(floating, ctx)).toBeLessThan(0.02);
  });

  it('a fully off-page figure pays ~full charge', () => {
    const away = shift(golden, 5000, 5000);
    expect(offPageInk.valueExact(away, ctx)).toBeGreaterThan(0.98);
  });

  it('is monotone in how far a segment sits outside', () => {
    const near = shift(golden, 200, 0);
    const far = shift(golden, 2000, 0);
    expect(offPageInk.valueExact(far, ctx)).toBeGreaterThanOrEqual(
      offPageInk.valueExact(near, ctx) - 1e-12,
    );
  });

  it('charges a straddling segment its outside FRACTION, not all-or-nothing', () => {
    // One horizontal segment from x = 50 (inside) to x = 150 (outside), y = 50: roughly half the
    // samples are outside; the charge for the figure of 12 such segments sits strictly between.
    const f = new Float64Array(N_ITEMS * 4);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      f[b] = 50;
      f[b + 1] = 50;
      f[b + 2] = 150;
      f[b + 3] = 50;
    }
    const v = offPageInk.valueExact(f, ctx);
    expect(v).toBeGreaterThan(0.3);
    expect(v).toBeLessThan(0.7);
  });

  it('a collapsed segment parked off-page is still charged (hiding an item is not free)', () => {
    const f = new Float64Array(N_ITEMS * 4);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      f[b] = f[b + 2] = i < 6 ? 50 : 900; // six dots inside, six parked far off-page
      f[b + 1] = f[b + 3] = 50;
    }
    const v = offPageInk.valueExact(f, ctx);
    expect(v).toBeGreaterThan(0.45);
    expect(v).toBeLessThan(0.55);
  });
});

describe('offPageInk (Value twin + gradient)', () => {
  const cfg: Config = { ...config, penalties: { ...config.penalties, offPageInk: 0.5 } };
  const data = seedToDataSet(1, cfg);
  const ctx = ctxFor(cfg);

  it('Value and exact twins agree on a straddling figure', () => {
    const f = shift(loudGoldenBarChart(data), 40, 0); // partly out on the right
    const v = offPageInk.value(buildLeaves(f), ctx);
    expect(v.data).toBeCloseTo(offPageInk.valueExact(f, ctx), 10);
  });

  it('gradchecks through the FULL score tape at weight 0.5 on a straddling figure', () => {
    const frame = frameFromConfig(cfg);
    const page = pageFromConfig(cfg);
    // Jittered (the suite's full-score gradcheck convention): exactly-vertical bars sit ON the
    // axial tilt's ±π branch cut (sorted census: θ_ax's cut relocated to the vertical), where FD
    // straddles a genuine raw-value discontinuity of the θ_ax consumers and AD=FD is undefined.
    // This test targets offPageInk's gradient, so it tests off the cut.
    const rng = mulberry32(31);
    const f = shift(loudGoldenBarChart(data), 40, 20);
    for (let i = 0; i < f.length; i++) f[i] = f[i]! + uniform(rng, -0.5, 0.5);
    const rep = gradcheckBuild(
      (leaves) => scoreValue(leaves, data, cfg, frame, page).total,
      Array.from(f),
      { h: config.gradcheck.epsFD, tol: config.gradcheck.tol },
    );
    expect(rep.pass).toBe(true);
  }, 60_000);

  it('the weighted term reaches the exact breakdown and lowers the total', () => {
    const f = shift(loudGoldenBarChart(data), 300, 0);
    const withTerm = scoreExact(f, data, cfg);
    // explicit 0: the certified default is now 0.5 (2026-07-13 promotion), so "without" must opt out
    const without = scoreExact(f, data, { ...config, penalties: { ...config.penalties, offPageInk: 0 } });
    const term = withTerm.penalties.find((p) => p.name === 'offPageInk')!;
    expect(term.weight).toBe(0.5);
    expect(term.value).toBeGreaterThan(0.1);
    expect(withTerm.total).toBeLessThan(without.total);
  });
});
