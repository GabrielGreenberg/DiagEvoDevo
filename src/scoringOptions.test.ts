// src/scoringOptions.test.ts — adversarial invariants of the scoring options registry.
//   • defaults ARE the certified objective: applying them reproduces config's scoring fields and
//     the exact score of a fixed figure bit-for-bit;
//   • read ∘ apply is the identity on every ACTIVE option (random value maps);
//   • an INACTIVE option has no effect on the composed cfg (random flips of hidden options);
//   • gating is a tree: `requires` only depends on options declared earlier;
//   • sanitize never lets garbage through; presets are coherent; Neutral really removes the terms.

import { describe, it, expect } from 'vitest';
import { config, type Config } from './config';
import {
  SCORING_OPTIONS,
  SCORING_PRESETS,
  applyScoringValues,
  completeValues,
  defaultScoringValues,
  differingActive,
  isActive,
  overridesOf,
  presetOf,
  readScoringValues,
  sanitizeValues,
  scoringWarnings,
  type OptionValue,
  type ScoringOption,
  type ScoringValues,
} from './scoringOptions';
import { seedToDataSet } from './core/data';
import { seedToFigure } from './core/figure';
import { pageGoldenBarChart } from './core/fixtures';
import { scoreExact } from './core/score';
import { mulberry32 } from './core/rng';

function randomValue(o: ScoringOption, r: () => number): OptionValue {
  const k = o.kind;
  if (k.type === 'toggle') return r() < 0.5;
  if (k.type === 'choice') return k.choices[Math.floor(r() * k.choices.length)]!.value;
  const steps = Math.round((k.max - k.min) / k.step);
  return k.min + Math.round(r() * steps) * k.step;
}
function randomValues(seed: number): ScoringValues {
  const r = mulberry32(seed);
  const out: Record<string, OptionValue> = {};
  for (const o of SCORING_OPTIONS) out[o.id] = randomValue(o, r);
  return sanitizeValues(out);
}

describe('scoring options: defaults are the certified objective', () => {
  it('applying the defaults leaves every config field unchanged', () => {
    const cfg = applyScoringValues(config, defaultScoringValues());
    expect(cfg).toEqual(config);
  });
  it('the composed cfg is a deep clone (editing it never touches config)', () => {
    const cfg = applyScoringValues(config, defaultScoringValues());
    cfg.bonuses.coincidence.weight = 99;
    expect(config.bonuses.coincidence.weight).not.toBe(99);
  });
  it('scores a figure bit-identically to the raw config', () => {
    const data = seedToDataSet(3);
    const cfg = applyScoringValues(config, defaultScoringValues());
    for (const fig of [seedToFigure(7), pageGoldenBarChart(data, config, 1)]) {
      expect(Object.is(scoreExact(fig, data, cfg).total, scoreExact(fig, data, config).total)).toBe(true);
    }
  });
});

describe('scoring options: structure', () => {
  it('ids are unique and every option has a label, help text, and a config path', () => {
    const ids = SCORING_OPTIONS.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const o of SCORING_OPTIONS) {
      expect(o.label.length).toBeGreaterThan(3);
      expect(o.help.length).toBeGreaterThan(10);
      expect(o.configPath.length).toBeGreaterThan(3);
    }
  });
  it('has both a core and an advanced section', () => {
    expect(SCORING_OPTIONS.some((o) => o.section === 'core')).toBe(true);
    expect(SCORING_OPTIONS.some((o) => o.section === 'advanced')).toBe(true);
  });
  it('gating is a tree: requires depends only on EARLIER options (probe by flipping later ones)', () => {
    for (let i = 0; i < SCORING_OPTIONS.length; i++) {
      const o = SCORING_OPTIONS[i]!;
      if (!o.requires) continue;
      for (let s = 0; s < 40; s++) {
        const base = randomValues(1000 * i + s);
        const before = isActive(o, base);
        const flipped: Record<string, OptionValue> = { ...base };
        const r = mulberry32(77 + s);
        for (let j = i; j < SCORING_OPTIONS.length; j++) {
          flipped[SCORING_OPTIONS[j]!.id] = randomValue(SCORING_OPTIONS[j]!, r);
        }
        expect(isActive(o, sanitizeValues(flipped)), `${o.id} depends on a later option`).toBe(before);
      }
    }
  });
  it('turning a parent switch off hides its dependents (the gating the user asked for)', () => {
    const d = defaultScoringValues();
    const hidden = (v: ScoringValues): string[] =>
      SCORING_OPTIONS.filter((o) => !isActive(o, v)).map((o) => o.id);
    expect(hidden(completeValues({ ...d, agreement: false }))).toEqual(
      expect.arrayContaining(['agreementKind', 'agreementStrength', 'agreeLengthTol', 'agreeInkTol']),
    );
    expect(hidden(completeValues({ ...d, extraMatches: false }))).toEqual(
      expect.arrayContaining(['countLooks', 'looksResidue']),
    );
    expect(hidden(completeValues({ ...d, agreementKind: 'weak' }))).toContain('agreeInkTol');
    // the ink length gate is shared: visible while EITHER ink-based bonus is on
    expect(hidden(completeValues({ ...d, agreement: false, visibleRuler: true }))).not.toContain('minInkLength');
    expect(hidden(completeValues({ ...d, agreement: false, visibleRuler: true }))).not.toContain('inkWholeFigure');
    expect(hidden(completeValues({ ...d, agreement: false, visibleRuler: false }))).toContain('inkWholeFigure');
  });
  it('"judge ink across the whole figure" reads the default scope and writes both', () => {
    const o = SCORING_OPTIONS.find((x) => x.id === 'inkWholeFigure')!;
    expect(o.read(config)).toBe(config.bonuses.coincidence.inkScope === 'figure');
    const c = structuredClone(config) as Config;
    o.write(c, false, defaultScoringValues());
    expect(c.bonuses.coincidence.inkScope).toBe('item');
    o.write(c, true, defaultScoringValues());
    expect(c.bonuses.coincidence.inkScope).toBe('figure');
  });
});

describe('scoring options: read ∘ apply and inactive inertness (randomized)', () => {
  it('readScoringValues(applyScoringValues(v)) agrees with v on every ACTIVE option', () => {
    for (let s = 1; s <= 200; s++) {
      const v = randomValues(s);
      const back = readScoringValues(applyScoringValues(config, v));
      expect(differingActive(v, back), `seed ${s}`).toEqual([]);
    }
  });
  it('changing only INACTIVE options never changes the composed cfg', () => {
    for (let s = 1; s <= 200; s++) {
      const v = randomValues(s);
      const r = mulberry32(s * 31);
      const w: Record<string, OptionValue> = { ...v };
      for (const o of SCORING_OPTIONS) if (!isActive(o, v)) w[o.id] = randomValue(o, r);
      const vw = sanitizeValues(w);
      // re-randomizing hidden options cannot activate anything (tree gating), so compare cfgs
      expect(applyScoringValues(config, vw), `seed ${s}`).toEqual(applyScoringValues(config, v));
    }
  });
  it('a switched-off weighted term writes weight 0 and its strength survives a round trip', () => {
    const v = completeValues({ ...defaultScoringValues(), agreement: false, agreementStrength: 0.15 });
    const cfg = applyScoringValues(config, v);
    expect(cfg.bonuses.coincidence.weight).toBe(0);
    const on = completeValues({ ...v, agreement: true });
    expect(applyScoringValues(config, on).bonuses.coincidence.weight).toBe(0.15);
  });
  it('a registered-off term (visible ruler, config weight 0) arms at the configured arm weight', () => {
    const d = defaultScoringValues();
    expect(d.visibleRuler).toBe(false);
    expect(d.visibleRulerStrength).toBe(config.ui.scoring.armWeights.inkedFraction);
    const cfg = applyScoringValues(config, completeValues({ ...d, visibleRuler: true }));
    expect(cfg.bonuses.inkedFraction.weight).toBe(config.ui.scoring.armWeights.inkedFraction);
  });
  it('count-looks is written only where the core defines it (extra matches on)', () => {
    const v = completeValues({ ...defaultScoringValues(), extraMatches: false, countLooks: true });
    expect(applyScoringValues(config, v).aggregation.unit).toBe('carriers');
    const w = completeValues({ ...defaultScoringValues(), countLooks: true });
    expect(applyScoringValues(config, w).aggregation.unit).toBe('looks');
  });
  it('defensive read of a stale snapshot (no bonuses / aggregation blocks) does not throw', () => {
    const stale = { ...config } as Partial<Config>;
    delete stale.bonuses;
    delete stale.aggregation;
    const v = readScoringValues(stale as Config);
    expect(v.agreement).toBe(false);
    expect(v.extraMatches).toBe(true);
  });
});

describe('scoring options: sanitize / overrides', () => {
  it('garbage falls back to defaults, numbers clamp, unknown ids drop', () => {
    const d = defaultScoringValues();
    const v = sanitizeValues({
      extraMatches: 'yes',
      agreementKind: 'medium',
      agreementStrength: 1e9,
      proportionTolerance: Number.NaN,
      bogus: 3,
    });
    expect(v.extraMatches).toBe(d.extraMatches);
    expect(v.agreementKind).toBe(d.agreementKind);
    expect(v.agreementStrength).toBe(1);
    expect(v.proportionTolerance).toBe(d.proportionTolerance);
    expect('bogus' in v).toBe(false);
  });
  it('overridesOf(defaults) is empty and completeValues(overridesOf(v)) = v', () => {
    expect(overridesOf(defaultScoringValues())).toEqual({});
    for (let s = 1; s <= 50; s++) {
      const v = randomValues(s);
      expect(completeValues(overridesOf(v))).toEqual(v);
    }
  });
});

describe('scoring options: presets and warnings', () => {
  it('the default preset matches the defaults; presetOf recognizes each preset', () => {
    for (const p of SCORING_PRESETS) expect(presetOf(p.values)?.id).toBe(p.id);
    expect(presetOf(defaultScoringValues())?.id).toBe('default');
  });
  it('a hidden-only difference still matches the preset (inactive options are ignored)', () => {
    const neutral = SCORING_PRESETS.find((p) => p.id === 'neutral')!.values;
    expect(presetOf(completeValues({ ...neutral, agreementKind: 'weak', countLooks: true }))?.id).toBe('neutral');
  });
  it('NEUTRAL composes a cfg with no bonuses, best-only aggregation, no style penalties, page kept', () => {
    const cfg = applyScoringValues(config, SCORING_PRESETS.find((p) => p.id === 'neutral')!.values);
    expect(cfg.aggregation.matchBonus).toBe(false);
    expect(cfg.aggregation.unit).toBe('carriers');
    expect(cfg.bonuses.coincidence.weight).toBe(0);
    expect(cfg.bonuses.inkedFraction.weight).toBe(0);
    expect(cfg.penalties.spuriousness).toBe(0);
    expect(cfg.penalties.frozenDof).toBe(0);
    expect(cfg.penalties.offPageInk).toBe(config.penalties.offPageInk);
    expect(cfg.weights).toEqual(config.weights);
    // and the exact breakdown agrees: zero bonus, penalty = page term only
    const data = seedToDataSet(2);
    const b = scoreExact(pageGoldenBarChart(data, config, 1), data, cfg);
    expect(b.bonuses.coincidence).toBe(0);
    expect(b.total).toBeCloseTo(b.reward - b.penalty, 12);
  });
  it('defaults raise no warnings; a broken ladder order does', () => {
    expect(scoringWarnings(defaultScoringValues())).toEqual([]);
    const v = completeValues({ ...defaultScoringValues(), pointsOrder: 5 });
    expect(scoringWarnings(v).length).toBe(1);
  });
});
