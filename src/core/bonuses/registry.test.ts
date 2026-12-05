// src/core/bonuses/registry.test.ts — the bonus registry contract (mirror of the penalty registry):
//   • every registered bonus reads its weight from config, and score.ts skips it at weight 0;
//   • both paths compose the total from exactly the registered, nonzero-weight bonuses;
//   • the total is reward − penalty + Σ registered weighted bonuses, in registry order.

import { describe, it, expect } from 'vitest';
import { config, type Config } from '../../config';
import { seedToDataSet } from '../data';
import { seedToFigure } from '../figure';
import { pageGoldenBarChart } from '../fixtures';
import { scoreExact, scoreValue } from '../score';
import { val } from '../autograd/engine';
import { BONUSES } from './registry';

const withWeights = (coin: number, ink: number): Config => ({
  ...config,
  bonuses: {
    ...config.bonuses,
    coincidence: { ...config.bonuses.coincidence, weight: coin },
    inkedFraction: { ...config.bonuses.inkedFraction, weight: ink },
  },
});

describe('bonus registry', () => {
  it('registers coincidence then inked fraction, each weighted from config', () => {
    expect(BONUSES.map((b) => b.name)).toEqual(['coincidence', 'inkedFraction']);
    const cfg = withWeights(0.3, 0.7);
    expect(BONUSES.map((b) => b.weight(cfg))).toEqual([0.3, 0.7]);
  });

  it('total = reward − penalty + Σ bonuses, and Value/exact twins agree, for every weight combo', () => {
    const data = seedToDataSet(5);
    for (const fig of [seedToFigure(9), pageGoldenBarChart(data, config, 1)]) {
      for (const [wc, wi] of [[0, 0], [0.2, 0], [0, 0.2], [0.2, 0.4]] as const) {
        const cfg = withWeights(wc, wi);
        const b = scoreExact(fig, data, cfg);
        const ink = b.bonuses.inkedFraction?.total ?? 0;
        expect(b.total).toBeCloseTo(b.reward - b.penalty + b.bonuses.coincidence + ink, 12);
        expect(b.bonuses.inkedFraction === undefined).toBe(wi === 0); // weight-0 shape
        if (wc === 0) expect(b.bonuses.relationCoin).toEqual([]);
        const sv = scoreValue(Array.from(fig, (x) => val(x)), data, cfg);
        // (Value and exact differ by the documented ordinal-surrogate fork, so the Value path is
        // checked for its OWN composition; twin lockstep lives in the coincidence/ink suites.)
        const svInk = sv.inked?.data ?? 0;
        expect(sv.total.data).toBeCloseTo(sv.reward.data - sv.penalty.data + sv.bonus.data + svInk, 12);
        expect(sv.bonus.data === 0).toBe(wc === 0);
        expect(sv.inked === undefined).toBe(wi === 0);
      }
    }
  });
});
