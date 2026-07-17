// src/optim/anneal.test.ts
//
// Adversarial tests for the extracted continuation schedule (anneal.ts). The v1 T-anneal behavior
// must be BIT-COMPATIBLE with session.ts's old inline formula (a refactor that changes certified
// dynamics is a regression, not a refactor); the GNC generalization must reach the tape, run in
// the right DIRECTION per knob (σ falls, β rises), and leave the input config unmutated.

import { describe, expect, it } from 'vitest';
import { config, type Config } from '../config';
import { seedToDataSet } from '../core/data';
import { loudGoldenBarChart } from '../core/fixtures';
import { gradScore } from '../core/gradient';
import { annealValue, annealedConfig } from './anneal';

const gncOn = (cfg: Config = config): Config => ({
  ...cfg,
  anneal: { ...cfg.anneal, enabled: true, gnc: { ...cfg.anneal.gnc, enabled: true } },
});

describe('annealValue (the shared law)', () => {
  it('starts at start, decays to final, in either direction', () => {
    expect(annealValue(0.1, 3.0, 0, 250)).toBeCloseTo(3.0, 12);
    expect(annealValue(0.1, 3.0, 1e9, 250)).toBeCloseTo(0.1, 12);
    expect(annealValue(8, 2, 0, 250)).toBeCloseTo(2, 12); // β RISES toward its final
    expect(annealValue(8, 2, 1e9, 250)).toBeCloseTo(8, 12);
  });

  it('passes through final + (start−final)/e at exactly k = τ', () => {
    expect(annealValue(0.1, 3.0, 250, 250)).toBeCloseTo(0.1 + 2.9 / Math.E, 12);
  });
});

describe('annealedConfig', () => {
  it('reproduces the v1 T-anneal bit-exactly and touches nothing else when gnc is off', () => {
    const k = 137;
    const a = config.anneal;
    const c = annealedConfig(config, k);
    expect(c.T).toBe(config.T + (a.tStart - config.T) * Math.exp(-k / a.tau)); // the old formula
    expect(c.aggregation.beta).toBe(config.aggregation.beta);
    expect(c.bonuses.coincidence.sigmaPath).toBe(config.bonuses.coincidence.sigmaPath);
  });

  it('returns the config object ITSELF when annealing is disabled (identity, not a copy)', () => {
    const off: Config = { ...config, anneal: { ...config.anneal, enabled: false } };
    expect(annealedConfig(off, 50)).toBe(off);
  });

  it('gnc: every scheduled knob starts smoothed and converges to its certified final', () => {
    const cfg = gncOn();
    const g = cfg.anneal.gnc;
    const early = annealedConfig(cfg, 0);
    expect(early.aggregation.beta).toBeCloseTo(g.betaStart, 12);
    expect(early.bonuses.coincidence.sigmaPath).toBeCloseTo(g.sigmaPathStart, 12);
    expect(early.bonuses.coincidence.sigmaEqLen).toBeCloseTo(g.sigmaEqLenStart, 12);
    expect(early.bonuses.coincidence.sigmaEqAngle).toBeCloseTo(g.sigmaEqAngleStart, 12);
    const late = annealedConfig(cfg, 1e9);
    expect(late.aggregation.beta).toBeCloseTo(config.aggregation.beta, 9);
    expect(late.bonuses.coincidence.sigmaPath).toBeCloseTo(config.bonuses.coincidence.sigmaPath, 9);
    expect(late.bonuses.coincidence.sigmaEqLen).toBeCloseTo(config.bonuses.coincidence.sigmaEqLen, 9);
    expect(late.bonuses.coincidence.sigmaEqAngle).toBeCloseTo(
      config.bonuses.coincidence.sigmaEqAngle,
      9,
    );
  });

  it('never mutates the input config (deep spread, not in-place)', () => {
    const cfg = gncOn();
    const betaBefore = cfg.aggregation.beta;
    const sigmaBefore = cfg.bonuses.coincidence.sigmaPath;
    annealedConfig(cfg, 0);
    expect(cfg.aggregation.beta).toBe(betaBefore);
    expect(cfg.bonuses.coincidence.sigmaPath).toBe(sigmaBefore);
  });

  it('the smoothed landscape reaches the tape: k=0 and k=∞ score a real figure differently', () => {
    const data = seedToDataSet(1, config);
    const fig = loudGoldenBarChart(data);
    const cfg = gncOn();
    const early = gradScore(fig, data, annealedConfig(cfg, 0));
    const late = gradScore(fig, data, annealedConfig(cfg, 1e9));
    expect(early.score).not.toBeCloseTo(late.score, 6);
  }, 30_000);
});
