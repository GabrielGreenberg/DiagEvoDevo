// src/core/cases/cases.ts
//
// CASE STUDIES (Gabriel 2026-12-17: "a sequence of examples with different scoring analyses … for
// a presentation"). A case is a fixed question: a few hand-chosen FIGURES (each a recipe, a
// function of the dataset, so it can be redrawn on any data — not every case figure is a database
// system) scored under a few named scoring SETUPS. The case fixes the figures and the setups; the
// numbers always come from the CURRENT theory (score.ts), so they move as the score is changed.
//
// What a case reports, per figure × setup:
//   • the score on the display dataset (config.seeds.data), term by term (terms.ts: the terms sum
//     exactly to the total), with the readings the meaningless-variation penalty charges
//     (spuriousness partsExact), and
//   • the mean ± 95% over the first config.cases.datasets datasets of the data family, so a
//     difference can be told from the luck of one dataset.
//
// Each setup is a patch on a built-in preset (scoringOptions SCORING_PRESETS), written through the
// Scoring panel's own options, so a setup means exactly what the panel would mean. A penalty a
// setup switches on is set to config.cases.penaltyStrength. Readings: the database's
// (systems/database.ts databaseCfg), so cases and the Database tab read figures the same way.

import { config, N_ITEMS, type Config } from '../../config';
import { applyScoringValues, completeValues, SCORING_PRESETS, type OptionValue } from '../../scoringOptions';
import { seedToDataSet, type DataSet } from '../data';
import { segBase, type Figure } from '../figure';
import { pageGoldenBarChart } from '../fixtures';
import { carriers } from '../measurements/registry';
import { mulberry32 } from '../rng';
import { scoreExact, type Breakdown } from '../score';
import { defaultSeeds } from '../systems/census';
import { databaseCfg } from '../systems/database';
import { halfWidth95 } from '../systems/scoreDb';
import { termsOf, type Term } from '../terms';

export interface CaseFigure {
  readonly id: string;
  readonly label: string;
  /** One sentence: how this figure differs from the others in its case. */
  readonly note: string;
  build(data: DataSet, cfg: Config): Figure;
}

export interface CaseSetup {
  readonly id: string;
  readonly label: string;
  readonly help: string;
  /** The built-in preset it starts from. */
  readonly preset: string;
  /** Scoring-option values written over the preset (a penalty's strength comes from config). */
  patch(cfg: Config): Record<string, OptionValue>;
}

export interface CaseStudy {
  readonly id: string;
  readonly title: string;
  /** What the case is meant to show (the question it asks of the score). */
  readonly question: string;
  readonly figures: readonly CaseFigure[];
  readonly setups: readonly CaseSetup[];
  /** What the case showed when it was written up: prose, dated, because the numbers it explains
   *  are recomputed and can move away from it (the write-ups print the date beside it). */
  readonly analysis?: { readonly asOf: string; readonly sections: readonly { readonly heading: string; readonly paragraphs: readonly string[] }[] };
}

// ── setups ──────────────────────────────────────────────────────────────────────────────────────

/** Both penalties the database view sets (meaningless variation, ink on page) at the case strength;
 *  the page penalty is already on in Neutral (a reader-model constraint), only its strength moves. */
const NEUTRAL: CaseSetup = {
  id: 'neutral',
  label: 'Neutral',
  help: 'Faithfulness only: the best reading per relation, graded on order, differences and proportions. No bonuses, no style penalties; ink must stay on the page.',
  preset: 'neutral',
  patch: (cfg) => ({ onPageStrength: cfg.cases.penaltyStrength }),
};

const NEUTRAL_PLUS_MV: CaseSetup = {
  id: 'neutral+mv',
  label: 'Neutral + meaningless variation',
  help: 'Neutral, plus only the penalty for meaningless variation: any reading that varies visibly without tracking the data costs.',
  preset: 'neutral',
  patch: (cfg) => ({ onPageStrength: cfg.cases.penaltyStrength, meaninglessVariation: true, meaninglessVariationStrength: cfg.cases.penaltyStrength }),
};

export const CASE_SETUPS: readonly CaseSetup[] = [NEUTRAL, NEUTRAL_PLUS_MV];

/** The cfg a setup scores under: the preset, the patch, the database readings. */
export function setupCfg(setup: CaseSetup, base: Config = config): Config {
  const preset = SCORING_PRESETS.find((p) => p.id === setup.preset);
  if (!preset) throw new Error(`case setup ${setup.id}: no preset ${setup.preset}`);
  return databaseCfg(applyScoringValues(base, completeValues({ ...preset.values, ...setup.patch(base) })));
}

// ── figures ─────────────────────────────────────────────────────────────────────────────────────

/** The reference bar chart (recipes.ts 'bars'), re-spaced: bar i moves to x_A + t_i·(x_L − x_A).
 *  Heights, baseline and the first and last bar are untouched; only the spacing changes. */
export function respacedBars(data: DataSet, cfg: Config, t: readonly number[]): Figure {
  const f = pageGoldenBarChart(data, cfg, 1, cfg.ui.referenceAnchor);
  const xA = f[segBase(0)]!;
  const xL = f[segBase(N_ITEMS - 1)]!;
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    f[b] = f[b + 2] = xA + t[i]! * (xL - xA);
  }
  return f;
}

/** Even positions t_i = i / (n − 1). */
export const evenSpacing = (): number[] => Array.from({ length: N_ITEMS }, (_, i) => i / (N_ITEMS - 1));

/** Each inner bar moved by up to ± `jitter` of one even step (fixed seed); a jitter below ½ step
 *  keeps the label order. */
export function jitteredSpacing(jitter: number, seed: number): number[] {
  const rng = mulberry32(seed);
  return Array.from({ length: N_ITEMS }, (_, i) => {
    const u = rng(); // drawn for every bar, so bar i's move does not depend on the end rule
    return i === 0 || i === N_ITEMS - 1 ? i / (N_ITEMS - 1) : (i + (2 * u - 1) * jitter) / (N_ITEMS - 1);
  });
}

/** Logarithmically compressed positions t_i = log(1 + c·i) / log(1 + c·(n − 1)): gaps shrink
 *  steadily from left to right. */
export function logSpacing(c: number): number[] {
  return Array.from({ length: N_ITEMS }, (_, i) => Math.log1p(c * i) / Math.log1p(c * (N_ITEMS - 1)));
}

const BAR_SPACING: CaseStudy = {
  id: 'bar-spacing',
  title: 'Does the score care how bars are spaced?',
  question:
    'Three bar charts with the same bars: evenly spaced, a bit randomly spaced, and logarithmically compressed. Even spacing is what a reader expects of an ordered axis; does the score prefer it, under Neutral and when only the meaningless-variation penalty is added?',
  figures: [
    { id: 'even', label: 'Bar chart, even spacing', note: 'The reference bar chart: grounded bars, label order left to right, equal gaps.', build: (d, cfg) => pageGoldenBarChart(d, cfg, 1, cfg.ui.referenceAnchor) },
    {
      id: 'random',
      label: 'Bar chart, random spacing',
      note: 'The same bars; each inner bar shifted sideways by up to ± a fixed fraction of a step (config cases.barSpacing.jitter), so gaps are uneven but the order is kept.',
      build: (d, cfg) => respacedBars(d, cfg, jitteredSpacing(cfg.cases.barSpacing.jitter, cfg.cases.barSpacing.jitterSeed)),
    },
    {
      id: 'log',
      label: 'Bar chart, log-compressed spacing',
      note: 'The same bars at positions ∝ log(1 + c·i) (config cases.barSpacing.logCompression): gaps shrink steadily from left to right.',
      build: (d, cfg) => respacedBars(d, cfg, logSpacing(cfg.cases.barSpacing.logCompression)),
    },
  ],
  setups: CASE_SETUPS,
  analysis: {
    asOf: '2026-12-17',
    sections: [
      {
        heading: 'What it shows',
        paragraphs: [
          'The score cannot tell the three charts apart. Under Neutral all three score 1.964 (mean of 100 datasets), identical to three decimals. Adding the meaningless-variation penalty does not separate them in favour of even spacing either: the log-compressed chart comes out slightly ahead (1.732 against 1.718, a gap larger than the noise).',
        ],
      },
      {
        heading: 'Why',
        paragraphs: [
          'Label order is read only as an order. A bar’s x position carries the label order perfectly as long as the bars stay in sequence; the gaps between them don’t matter, so every order-preserving spacing gets full credit.',
          'The penalty charges readings that carry nothing, not readings that carry something unevenly. In all three charts x position fully “uses up” its variation on the label order, so uneven gaps cost nothing. The penalty lands on other readings, such as the distance and angle of each bar seen from the frame origin, which are almost the same in all three.',
          'The log-compressed chart edges ahead because pushing the right-hand bars together makes their angles from the origin vary a little less, so that reading is charged less.',
        ],
      },
      {
        heading: 'What it means for the theory',
        paragraphs: [
          'Even spacing is a convention the score does not yet explain. The Database gets even spacing by building it into how every system is drawn (order readings at evenly spaced levels), not because the score rewards it. For the score to prefer even spacing, it would need something like an expectation that equal steps in an ordered relation look like equal steps on the page: reading positions at the interval level, or charging the gaps as meaningless variation when they track nothing.',
        ],
      },
    ],
  },
};

/** Every case study, in presentation order. */
export const CASES: readonly CaseStudy[] = [BAR_SPACING];

/** One view box for all of a case's figures on a dataset (their joint extent with the frame
 *  origin, plus a margin), so drawings compare at the same scale. */
export function caseView(c: CaseStudy, data: DataSet, cfg: Config, margin = 0.06): { minX: number; minY: number; maxX: number; maxY: number } {
  const [ox, oy] = cfg.frame.origin;
  let minX = ox!, maxX = ox!, minY = oy!, maxY = oy!;
  for (const f of c.figures) {
    const g = f.build(data, cfg);
    for (let i = 0; i + 1 < g.length; i += 2) {
      minX = Math.min(minX, g[i]!);
      maxX = Math.max(maxX, g[i]!);
      minY = Math.min(minY, g[i + 1]!);
      maxY = Math.max(maxY, g[i + 1]!);
    }
  }
  const m = margin * Math.max(maxX - minX, maxY - minY, 1);
  return { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m };
}

// ── evaluation ──────────────────────────────────────────────────────────────────────────────────

export interface ChargedReading {
  id: string;
  label: string;
  /** Its share of the meaningless-variation penalty, as it enters the total (weight · ink / #readings). */
  cost: number;
}

export interface CaseCell {
  total: number;
  /** Signed terms; they sum exactly to `total`. */
  terms: Term[];
  /** The readings the meaningless-variation penalty charges, largest first (empty when it is off). */
  charged: ChargedReading[];
}

/** Score one figure on one dataset, explained. */
export function caseCell(fig: Figure, data: DataSet, cfg: Config): CaseCell {
  const bd: Breakdown = scoreExact(fig, data, cfg);
  const labels = new Map(carriers(cfg).map((c) => [c.id, c.label]));
  const mv = bd.penalties.find((p) => p.name === 'spuriousness');
  const n = mv?.parts?.length ?? 0;
  const charged =
    mv && mv.weight > 0 && n
      ? mv.parts!.map((p) => ({ id: p.id, label: labels.get(p.id) ?? p.id, cost: (mv.weight * p.value) / n })).sort((a, b) => b.cost - a.cost)
      : [];
  return { total: bd.total, terms: termsOf(bd), charged };
}

export interface CaseMean {
  mean: number;
  /** Half-width of the 95% interval of the mean. */
  pm: number;
  n: number;
}

export interface CaseResult {
  caseId: string;
  displaySeed: number;
  /** figure id → setup id → the explained score on the display dataset. */
  display: Record<string, Record<string, CaseCell>>;
  /** figure id → setup id → mean over the datasets (filled by caseMeanSteps). */
  means: Record<string, Record<string, CaseMean>>;
  datasets: number[];
}

/** The display-dataset cells (fast: one score per figure × setup). */
export function caseDisplay(c: CaseStudy, base: Config = config): CaseResult {
  const display: CaseResult['display'] = {};
  for (const s of c.setups) {
    const cfg = setupCfg(s, base);
    const d = seedToDataSet(base.seeds.data, cfg);
    for (const f of c.figures) (display[f.id] ??= {})[s.id] = caseCell(f.build(d, cfg), d, cfg);
  }
  return { caseId: c.id, displaySeed: base.seeds.data, display, means: {}, datasets: defaultSeeds(base.cases.datasets) };
}

/** Fill `r.means` one figure × setup at a time (yields after each, for a background fill). */
export function* caseMeanSteps(c: CaseStudy, r: CaseResult, base: Config = config): Generator<{ done: number; total: number }, void, void> {
  const total = c.figures.length * c.setups.length;
  let done = 0;
  for (const s of c.setups) {
    const cfg = setupCfg(s, base);
    const datas = r.datasets.map((seed) => seedToDataSet(seed, cfg));
    for (const f of c.figures) {
      const v = datas.map((d) => scoreExact(f.build(d, cfg), d, cfg).total);
      (r.means[f.id] ??= {})[s.id] = { mean: v.reduce((a, b) => a + b, 0) / v.length, pm: halfWidth95(v), n: v.length };
      yield { done: ++done, total };
    }
  }
}

/** Display cells and means together (scripts, tests). */
export function evaluateCase(c: CaseStudy, base: Config = config): CaseResult {
  const r = caseDisplay(c, base);
  for (const _ of caseMeanSteps(c, r, base)) void _;
  return r;
}
