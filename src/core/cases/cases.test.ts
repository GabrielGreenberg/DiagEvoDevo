// Adversarial tests for the case studies (core/cases): the figures are what each case says they
// are, the setups mean exactly what the Scoring panel would, and every reported number is the
// real score, explained term by term.

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS } from '../../config';
import { applyScoringValues, completeValues, readScoringValues, SCORING_PRESETS } from '../../scoringOptions';
import { seedToDataSet } from '../data';
import { segBase } from '../figure';
import { getRecipe } from '../recipes';
import { scoreExact } from '../score';
import { defaultSeeds } from '../systems/census';
import { databaseCfg, familyCfg } from '../systems/database';
import { CASES, CASE_SETUPS, caseCell, caseDisplay, caseDrawing, caseView, figureCfg, floppedBars, FLOPPED_BARS_SPEC, neighbourSigns, evaluateCase, evenSpacing, jitteredSpacing, logSpacing, respacedBars, setupCfg } from './cases';
import { caseGridHtml, caseHtml, caseMarkdown, figureSvg } from './report';
import { canonicalize, realizeSpec } from '../systems/enumerate';


const xs = (f: Float64Array): number[] => Array.from({ length: N_ITEMS }, (_, i) => f[segBase(i)]!);

describe('case studies: figures', () => {
  const cfg = setupCfg(CASE_SETUPS[0]!);
  const d = seedToDataSet(3, cfg);

  it("the case's even-spacing figure is the reference bar chart, bit for bit; re-spacing it evenly changes nothing", () => {
    const ref = Array.from(getRecipe('bars')!.build(d, cfg));
    expect(Array.from(CASES[0]!.figures.find((f) => f.id === 'even')!.build(d, cfg))).toEqual(ref);
    Array.from(respacedBars(d, cfg, evenSpacing())).forEach((x, i) => expect(x).toBeCloseTo(ref[i]!, 10));
  });

  it('re-spacing moves only x: heights, baseline and both ends of the axis are untouched; bars stay vertical', () => {
    const ref = getRecipe('bars')!.build(d, cfg);
    for (const t of [jitteredSpacing(0.35, 7), logSpacing(0.5), logSpacing(3)]) {
      const f = respacedBars(d, cfg, t);
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        expect(f[b + 1]).toBe(ref[b + 1]);
        expect(f[b + 3]).toBe(ref[b + 3]);
        expect(f[b]).toBe(f[b + 2]);
      }
      expect(xs(f)[0]).toBe(xs(ref)[0]);
      expect(xs(f)[N_ITEMS - 1]).toBeCloseTo(xs(ref)[N_ITEMS - 1]!, 12);
    }
  });

  it('random spacing keeps the label order but its gaps are uneven; any jitter below half a step keeps order', () => {
    for (const seed of [1, 7, 99, 12345])
      for (const j of [0.1, 0.35, 0.49]) {
        const t = jitteredSpacing(j, seed);
        for (let i = 1; i < N_ITEMS; i++) expect(t[i]!).toBeGreaterThan(t[i - 1]!);
      }
    const t = jitteredSpacing(config.cases.barSpacing.jitter, config.cases.barSpacing.jitterSeed);
    const gaps = t.slice(1).map((x, i) => x - t[i]!);
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThan(1.5);
    jitteredSpacing(0, 7).forEach((x, i) => expect(x).toBeCloseTo(evenSpacing()[i]!, 14));
  });

  it('log spacing: gaps shrink strictly left to right, ends fixed, and c → 0 tends to even spacing', () => {
    for (const c of [0.1, 0.5, 2]) {
      const t = logSpacing(c);
      expect(t[0]).toBe(0);
      expect(t[N_ITEMS - 1]).toBeCloseTo(1, 14);
      const gaps = t.slice(1).map((x, i) => x - t[i]!);
      for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeLessThan(gaps[i - 1]!);
    }
    logSpacing(1e-9).forEach((x, i) => expect(x).toBeCloseTo(evenSpacing()[i]!, 6));
  });

  it("a case's view holds every figure of the case and the frame origin", () => {
    for (const c of CASES)
      for (const seed of [1, 9]) {
        const v = caseView(c, seed, config);
        expect(v.minX).toBeLessThan(cfg.frame.origin[0]!);
        expect(v.minY).toBeLessThan(cfg.frame.origin[1]!);
        for (const f of c.figures) {
          const g = caseDrawing(c, f, seed, config).fig;
          for (let i = 0; i < g.length; i += 2) {
            expect(g[i]!).toBeGreaterThan(v.minX);
            expect(g[i]!).toBeLessThan(v.maxX);
            expect(g[i + 1]!).toBeGreaterThan(v.minY);
            expect(g[i + 1]!).toBeLessThan(v.maxY);
          }
        }
      }
  });

  it('every case figure draws on any dataset (finite numbers, inside the figure space where bars are)', () => {
    for (const c of CASES)
      for (const f of c.figures)
        for (const seed of [1, 2, 50]) {
          const dd = seedToDataSet(seed, cfg);
          expect(Array.from(f.build(dd, cfg)).every(Number.isFinite), `${c.id}/${f.id}/${seed}`).toBe(true);
        }
  });
});

describe('case studies: setups', () => {
  it('Neutral is the Neutral preset (page penalty at the case strength) on the database readings', () => {
    const neutral = SCORING_PRESETS.find((p) => p.id === 'neutral')!;
    const want = databaseCfg(applyScoringValues(config, completeValues({ ...neutral.values, onPageStrength: config.cases.penaltyStrength })));
    expect(setupCfg(CASE_SETUPS[0]!)).toEqual(want);
  });

  it('the second setup differs from Neutral ONLY by the meaningless-variation penalty, at the case strength', () => {
    const a = readScoringValues(setupCfg(CASE_SETUPS[0]!));
    const b = readScoringValues(setupCfg(CASE_SETUPS[1]!));
    const diff = Object.keys(a).filter((k) => a[k] !== b[k]);
    expect(diff.sort()).toEqual(['meaninglessVariation', 'meaninglessVariationStrength']);
    expect(setupCfg(CASE_SETUPS[1]!).penalties.spuriousness).toBe(config.cases.penaltyStrength);
    expect(setupCfg(CASE_SETUPS[0]!).penalties.spuriousness).toBe(0);
  });

  it('a setup ignores whatever scoring the base cfg carries (the case fixes its own)', () => {
    const noisy = { ...config, penalties: { ...config.penalties, spuriousness: 1.3, frozenDof: 0.7 }, aggregation: { ...config.aggregation, matchBonus: true } };
    const d = seedToDataSet(1, config);
    const f = respacedBars(d, config, logSpacing(0.5));
    for (const s of CASE_SETUPS) expect(scoreExact(f, d, setupCfg(s, noisy)).total).toBe(scoreExact(f, d, setupCfg(s)).total);
  });
});

describe('case studies: the numbers', () => {
  it('a cell is the real score: total = scoreExact, the terms sum to it, and the charged readings sum to the penalty', () => {
    for (const s of CASE_SETUPS) {
      const cfg = setupCfg(s);
      for (const seed of [1, 4]) {
        const d = seedToDataSet(seed, cfg);
        for (const t of [evenSpacing(), jitteredSpacing(0.35, 7), logSpacing(0.5)]) {
          const f = respacedBars(d, cfg, t);
          const cell = caseCell(f, d, cfg);
          const bd = scoreExact(f, d, cfg);
          expect(cell.total).toBe(bd.total);
          expect(cell.terms.reduce((a, x) => a + x.value, 0)).toBeCloseTo(bd.total, 12);
          const pen = bd.penalties.find((p) => p.name === 'spuriousness')!;
          if (pen.weight > 0) expect(cell.charged.reduce((a, x) => a + x.cost, 0)).toBeCloseTo(pen.weighted, 12);
          else expect(cell.charged).toEqual([]);
          for (let i = 1; i < cell.charged.length; i++) expect(cell.charged[i]!.cost).toBeLessThanOrEqual(cell.charged[i - 1]!.cost);
        }
      }
    }
  });

  it('means: one per figure × setup over config.cases.datasets datasets, equal to scoring them one by one', () => {
    const base = { ...config, cases: { ...config.cases, datasets: 5 } };
    const c = CASES[0]!;
    const r = evaluateCase(c, base);
    expect(r.datasets).toEqual(defaultSeeds(5));
    for (const s of c.setups) {
      const cfg = setupCfg(s, base);
      for (const f of c.figures) {
        const v = r.datasets.map((seed) => {
          const d = seedToDataSet(seed, cfg);
          return scoreExact(f.build(d, cfg), d, cfg).total;
        });
        expect(r.means[f.id]![s.id]!.n).toBe(5);
        expect(r.means[f.id]![s.id]!.mean).toBeCloseTo(v.reduce((a, b) => a + b, 0) / 5, 12);
      }
    }
  });

  it('the write-up reports exactly the evaluated numbers and links every drawing', () => {
    const base = { ...config, cases: { ...config.cases, datasets: 3 } };
    const c = CASES[0]!;
    const r = evaluateCase(c, base);
    const md = caseMarkdown(c, r, { date: 'D', commit: 'C', image: (id) => `img-${id}.svg` });
    for (const f of c.figures) {
      expect(md).toContain(`(img-${f.id}.svg)`);
      for (const s of c.setups) expect(md).toContain(r.display[f.id]![s.id]!.total.toFixed(3));
    }
    const d1 = seedToDataSet(1, config);
    const view = caseView(c, 1, config);
    const svg = figureSvg(c.figures[0]!.build(d1, config), config, view);
    expect(svg.match(/<line /g)!.length).toBe(N_ITEMS + 2); // the bars + two axes
  });

  it('the HTML page is self-contained: every figure drawn inline, every number shown, the analysis dated, no outside files', () => {
    const base = { ...config, cases: { ...config.cases, datasets: 3 } };
    const c = CASES[0]!;
    const r = evaluateCase(c, base);
    const svgs = Object.fromEntries(c.figures.map((f) => [f.id, `<svg data-fig="${f.id}"></svg>`]));
    const html = caseHtml(c, r, { date: 'D', commit: 'C' }, svgs, base);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    for (const f of c.figures) {
      expect(html).toContain(`<svg data-fig="${f.id}">`);
      for (const s of c.setups) {
        expect(html).toContain(r.display[f.id]![s.id]!.total.toFixed(3));
        expect(html).toContain(r.means[f.id]![s.id]!.mean.toFixed(3));
      }
    }
    if (c.analysis) expect(html).toContain(`Written ${c.analysis.asOf}`);
    expect(html).not.toMatch(/<(img|link|script)\b|src=|href=/);
    // text is escaped (a title with markup cannot break the page)
    expect(caseHtml({ ...c, title: '<b>x</b>' }, r, { date: 'D', commit: 'C' }, svgs, base)).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

describe('case studies: the four setups, data families and the comparison grid', () => {
  it('the four setups are Neutral, each switch alone, and both — and differ from Neutral only by those switches', () => {
    expect(CASE_SETUPS.map((s) => s.id)).toEqual(['neutral', 'neutral+mv', 'neutral+extra', 'neutral+mv+extra']);
    const v = CASE_SETUPS.map((s) => readScoringValues(setupCfg(s)));
    const diff = (a: Record<string, unknown>, b: Record<string, unknown>): string[] => Object.keys(a).filter((k) => a[k] !== b[k]).sort();
    expect(diff(v[0]!, v[1]!)).toEqual(['meaninglessVariation', 'meaninglessVariationStrength']);
    expect(diff(v[0]!, v[2]!)).toEqual(['extraMatches']);
    expect(diff(v[0]!, v[3]!)).toEqual(['extraMatches', 'meaninglessVariation', 'meaninglessVariationStrength']);
    expect(setupCfg(CASE_SETUPS[2]!).aggregation.matchBonus).toBe(true);
    expect(setupCfg(CASE_SETUPS[0]!).aggregation.matchBonus).toBe(false);
  });

  it('a figure with a data family is drawn and scored on that family, whatever the setup', () => {
    const c = CASES.find((x) => x.id === 'rivals')!;
    for (const f of c.figures) {
      expect(f.family).toBeDefined();
      for (const s of c.setups) expect(figureCfg(s, f).dataInit.distribution).toBe(f.family);
    }
    const r = caseDisplay(c);
    const f = c.figures.find((x) => x.id === 'flopped-spaced')!;
    const cfg = familyCfg(setupCfg(c.setups[0]!), 'spaced');
    const d = seedToDataSet(config.seeds.data, cfg);
    expect(r.display[f.id]![c.setups[0]!.id]!.total).toBe(scoreExact(floppedBars(d, cfg), d, cfg).total);
  });

  it("the flopped bars' direct production rule equals the solver's canonical drawing of their spec (up to which end is which)", () => {
    for (const family of ['logUniform', 'spaced'] as const)
      for (const seed of [1, 7]) {
        const dc = familyCfg(databaseCfg(config), family);
        const d = seedToDataSet(seed, dc);
        const r = canonicalize(FLOPPED_BARS_SPEC, d, dc, realizeSpec(FLOPPED_BARS_SPEC, d, dc).figure);
        expect(r, `${family} ${seed}`).not.toBeNull();
        const a = floppedBars(d, dc);
        const b = r!.result.figure;
        for (let i = 0; i < N_ITEMS; i++) {
          const k = segBase(i);
          const same = Math.max(...[0, 1, 2, 3].map((j) => Math.abs(a[k + j]! - b[k + j]!)));
          const swapped = Math.max(...[0, 1, 2, 3].map((j) => Math.abs(a[k + j]! - b[k + ((j + 2) % 4)]!)));
          expect(Math.min(same, swapped), `${family} seed ${seed} bar ${i}`).toBeLessThan(1e-3);
        }
      }
  }, 60000);

  it('neighbour signs: ≈ within the tolerance or the noise, > / < otherwise, none across data families; antisymmetric', () => {
    const c = CASES.find((x) => x.id === 'rivals')!;
    const base = { ...config, cases: { ...config.cases, datasets: 8 } };
    const r = evaluateCase(c, base);
    for (const s of c.setups) {
      const g = neighbourSigns(c, r, s.id, base);
      expect(g).toHaveLength(c.figures.length - 1);
      g.forEach((x, i) => {
        const a = c.figures[i]!;
        const b = c.figures[i + 1]!;
        if (a.family !== b.family) return expect(x).toBeNull();
        expect(x).not.toBeNull();
        const want = Math.abs(x!.diff) <= base.cases.aboutEqual || Math.abs(x!.diff) <= x!.pm ? '≈' : x!.diff > 0 ? '>' : '<';
        expect(x!.sign).toBe(want);
        expect(x!.diff).toBeCloseTo(r.means[a.id]![s.id]!.mean - r.means[b.id]![s.id]!.mean, 12);
      });
      // reversing the figures flips every sign
      const rev = { ...c, figures: [...c.figures].reverse() };
      const gr = neighbourSigns(rev, r, s.id, base);
      g.forEach((x, i) => {
        const y = gr[g.length - 1 - i];
        if (!x) return expect(y).toBeNull();
        expect(y!.sign).toBe(x.sign === '>' ? '<' : x.sign === '<' ? '>' : '≈');
      });
    }
    // a figure against itself is always ≈
    const twin = { ...c, figures: [c.figures[0]!, { ...c.figures[0]!, id: 'twin' }] };
    const rt = evaluateCase(twin, base);
    for (const s of c.setups) expect(neighbourSigns(twin, rt, s.id, base)[0]!.sign).toBe('≈');
  });

  it('the grid: one cell per figure × setup showing its mean, bars scaled to the row maximum (the best is full), one sign per comparable neighbour', () => {
    const c = CASES.find((x) => x.id === 'rivals')!;
    const base = { ...config, cases: { ...config.cases, datasets: 4 } };
    const r = evaluateCase(c, base);
    const html = caseGridHtml(c, r, {}, base);
    for (const s of c.setups) {
      const top = Math.max(...c.figures.map((f) => r.means[f.id]![s.id]!.mean));
      for (const f of c.figures) {
        const m = r.means[f.id]![s.id]!;
        const cell = html.match(new RegExp(`data-fig="${f.id}" data-setup="${s.id.replace(/\+/g, '\\+')}">(.*?)</div></div></div>`))![1]!;
        expect(cell).toContain(m.mean.toFixed(3));
        const w = Number(cell.match(/width:([0-9.]+)%/)![1]);
        expect(w).toBeCloseTo((100 * Math.max(0, m.mean)) / top, 1);
      }
    }
    const signs = html.match(/class="cg-sign/g)!.length;
    expect(signs).toBe(c.setups.length * 4); // 2 comparable pairs per family × 2 families
  });
});
