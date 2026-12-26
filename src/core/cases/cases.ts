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
import { applyScoringValues, completeValues, optionById, SCORING_OPTIONS, SCORING_PRESETS, type OptionValue } from '../../scoringOptions';
import { seedToDataSet, type DataSet } from '../data';
import { segBase, type Figure } from '../figure';
import { pageGoldenBarChart } from '../fixtures';
import { getRecipe } from '../recipes';
import { halfExtent, type Spec } from '../systems/enumerate';
import { carriers } from '../measurements/registry';
import { mulberry32 } from '../rng';
import { scoreExact, type Breakdown } from '../score';
import { defaultSeeds } from '../systems/census';
import { databaseCfg, familyCfg, type DataFamily } from '../systems/database';
import { halfWidth95 } from '../systems/scoreDb';
import { termsOf, type Term } from '../terms';

export interface CaseFigure {
  readonly id: string;
  readonly label: string;
  /** One sentence: how this figure differs from the others in its case. */
  readonly note: string;
  build(data: DataSet, cfg: Config): Figure;
  /** The data family it is drawn on (systems/database.ts DataFamily); default: the setup's. A case
   *  can set one figure on two families side by side (the flopped bars on bunched and on
   *  well-spaced values). Neighbour signs compare only figures on the same family. */
  readonly family?: DataFamily;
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

const NEUTRAL_PLUS_EXTRA: CaseSetup = {
  id: 'neutral+extra',
  label: 'Neutral + extra matches',
  help: 'Neutral, plus only redundancy credit: each relation averages over every reading, the best counting most, so each further reading that also carries it adds. Full marks would need every reading to carry it, so scores sit lower; compare them only within this row.',
  preset: 'neutral',
  patch: (cfg) => ({ onPageStrength: cfg.cases.penaltyStrength, extraMatches: true }),
};

const BOTH: CaseSetup = {
  id: 'neutral+mv+extra',
  label: 'Both',
  help: 'Neutral with both the meaningless-variation penalty and extra-matches credit.',
  preset: 'neutral',
  patch: (cfg) => ({ ...NEUTRAL_PLUS_MV.patch(cfg), extraMatches: true }),
};

/** The four setups a comparison case is read under: Neutral, then each switch alone, then both. */
export const CASE_SETUPS: readonly CaseSetup[] = [NEUTRAL, NEUTRAL_PLUS_MV, NEUTRAL_PLUS_EXTRA, BOTH];

/** The switches a reader of a case can flip live (the Case studies tab's own row): every core
 *  on/off option of the Scoring panel (scoringOptions), read from the registry, never listed here. */
export const CASE_SWITCHES: readonly { id: string; label: string; help: string }[] = SCORING_OPTIONS.filter((o) => o.section === 'core' && o.kind.type === 'toggle').map((o) => ({ id: o.id, label: o.label, help: o.help }));

/** A setup from switches (Gabriel 2026-12-21: switch the assumptions on and off live): Neutral with
 *  each named switch set; a penalty switched on is at config.cases.penaltyStrength, as in the fixed
 *  setups. */
export function switchSetup(on: Readonly<Record<string, boolean>>): CaseSetup {
  const names = CASE_SWITCHES.filter((w) => on[w.id]).map((w) => w.label.toLowerCase());
  return {
    id: `custom:${CASE_SWITCHES.map((w) => (on[w.id] ? 1 : 0)).join('')}`,
    label: 'Your switches',
    help: names.length ? `Neutral's preset with these switches on: ${names.join('; ')}.` : 'Every switch off.',
    preset: 'neutral',
    patch: (cfg) => {
      const out: Record<string, OptionValue> = {};
      for (const w of CASE_SWITCHES) {
        if (on[w.id] === undefined) continue;
        out[w.id] = on[w.id]!;
        const strength = optionById(`${w.id}Strength`);
        if (on[w.id] && strength?.configPath.startsWith('penalties.')) out[strength.id] = cfg.cases.penaltyStrength;
      }
      return out;
    },
  };
}

/** The cfg a setup scores under: the preset, the patch, the database readings. */
export function setupCfg(setup: CaseSetup, base: Config = config): Config {
  const preset = SCORING_PRESETS.find((p) => p.id === setup.preset);
  if (!preset) throw new Error(`case setup ${setup.id}: no preset ${setup.preset}`);
  return databaseCfg(applyScoringValues(base, completeValues({ ...preset.values, ...setup.patch(base) })));
}

/** The cfg one figure is drawn and scored under: the setup's, on the figure's data family. */
export const figureCfg = (setup: CaseSetup, f: CaseFigure, base: Config = config): Config => (f.family ? familyCfg(setupCfg(setup, base), f.family) : setupCfg(setup, base));

/** One figure as drawn on dataset `seed` (drawings never depend on the scoring setup). */
export function caseDrawing(c: CaseStudy, f: CaseFigure, seed: number, base: Config = config): { fig: Figure; cfg: Config } {
  const cfg = figureCfg(c.setups[0]!, f, base);
  return { fig: f.build(seedToDataSet(seed, cfg), cfg), cfg };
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
    'Three bar charts with the same bars: evenly spaced, a bit randomly spaced, and logarithmically compressed. Even spacing is what a reader expects of an ordered axis; does the score prefer it, under Neutral, with the meaningless-variation penalty, with extra-matches credit, and with both?',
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
    asOf: '2026-12-22',
    sections: [
      {
        heading: 'The trend',
        paragraphs: [
          'Meaningless variation now separates even spacing from both uneven spacings, and nothing else does. Neutral and extra matches alone score the three charts the same: even ≈ random ≈ log. With the penalty on, even > random ≈ log, by 0.50 (1.964 against 1.467), whether or not extra matches is on.',
        ],
      },
      {
        heading: 'Why',
        paragraphs: [
          'Label order is ordinal, so any order-preserving x position reads it perfectly: the faithfulness terms cannot see the spacing, and neither can extra-matches credit.',
          'Under the redefined penalty (2026-12-21), each reading is charged for the visible variation its data do not fix. An order fixes its positions only up to equal steps, so uneven gaps are a free degree of freedom of each bar, and both random and log spacing pay for one fully visible free degree of freedom out of a segment’s four: 0.25 before the strength of 2, 0.50 after. Even spacing pays nothing.',
          'Random and log spacing cost the same: the penalty asks whether the gaps are fixed by the data, not how irregular they look.',
        ],
      },
      {
        heading: 'Before the redefinition',
        paragraphs: [
          'Under the old rule (2026-12-17) all three charts tied, and log spacing even came out slightly ahead (1.732 against 1.718), because the old penalty charged only readings that carried no relation at all, and x carried the label order.',
        ],
      },
    ],
  },
};

// ── the meaningless-variation test bank (and the figures the comparison cases share) ──────────────────────────────────────────────────

/** Fixed noise in [−1, 1] per item. */
function itemNoise(seed: number): number[] {
  const rng = mulberry32(seed);
  return Array.from({ length: N_ITEMS }, () => 2 * rng() - 1);
}

/** Apply `g` to every segment [x₀, y₀, x₁, y₁]. */
function mapSegments(f: Figure, g: (i: number, s: readonly number[]) => readonly number[]): Figure {
  const o = Float64Array.from(f);
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    const s = g(i, [o[b]!, o[b + 1]!, o[b + 2]!, o[b + 3]!]);
    for (let k = 0; k < 4; k++) o[b + k] = s[k]!;
  }
  return o;
}

const refBars = (d: DataSet, cfg: Config): Figure => pageGoldenBarChart(d, cfg, 1, cfg.ui.referenceAnchor);
/** The tallest bar's height. */
const barSpan = (f: Figure): number => Math.max(...Array.from({ length: N_ITEMS }, (_, i) => f[segBase(i) + 3]!));
const rankOf = (v: ArrayLike<number>): number[] => {
  const idx = Array.from({ length: v.length }, (_, i) => i).sort((a, b) => v[a]! - v[b]!);
  const r = new Array<number>(v.length);
  idx.forEach((it, k) => (r[it] = k));
  return r;
};

/** The slope graph spec in the database: left x and right x held still, left-end y = label order,
 *  right-end y = values. */
export const SLOPE_GRAPH_SPEC: Spec = {
  readings: ['frame.lo.projPar', 'frame.hi.projPar', 'frame.loPar.projPerp', 'frame.hiPar.projPerp'],
  roles: ['still', 'still', 'order', 'values'],
};

/** The database's slope graph, by its production rule (the solver's canonical drawing of
 *  SLOPE_GRAPH_SPEC, built directly — the solver takes ~0.6 s a figure; a test pins the two
 *  equal): the left ends on the axis at the evenly spaced order levels one step above it, the
 *  right ends at the far still level, at height valueFill · half-extent · v / max v. */
export function slopeGraph(d: DataSet, cfg: Config): Figure {
  const E = cfg.systems.enumerate;
  const half = halfExtent(cfg);
  const span = E.orderFill * half;
  const levels = E.canonical.lengthLevels;
  const x0 = levels[0]! * span;
  const x1 = levels[levels.length - 1]! * span;
  const top = Math.max(...d.values);
  const k = (E.valueFill * half) / top;
  const step = span / N_ITEMS;
  const f = new Float64Array(4 * N_ITEMS);
  for (let i = 0; i < N_ITEMS; i++) f.set([x0, (i + 1) * step, x1, k * d.values[i]!], segBase(i));
  return f as Figure;
}

/** Bars whose bottoms (and tops) move together by up to ± `frac` × the tallest bar. */
export function jitteredBaseline(d: DataSet, cfg: Config, frac: number): Figure {
  const f = refBars(d, cfg);
  const h = frac * barSpan(f);
  const n = itemNoise(cfg.cases.mvBank.seed);
  return mapSegments(f, (i, s) => [s[0]!, s[1]! + h + h * n[i]!, s[2]!, s[3]! + h + h * n[i]!]);
}

/** Bars leaning by up to ± `rad` radians about their foot (length kept). */
export function leaningBars(d: DataSet, cfg: Config, rad: number): Figure {
  const n = itemNoise(cfg.cases.mvBank.seed + 1);
  return mapSegments(refBars(d, cfg), (i, s) => {
    const L = s[3]! - s[1]!;
    const a = rad * n[i]!;
    return [s[0]!, s[1]!, s[0]! + L * Math.sin(a), s[1]! + L * Math.cos(a)];
  });
}

// ── comparison cases (Gabriel 2026-12-21 call) ───────────────────────────────────────────────────

/** The database's "horizontal flopped bars" (spec in FLOPPED_BARS_SPEC) by its production rule,
 *  built directly as slopeGraph is (a test pins it to the solver's drawing): bar i is horizontal,
 *  from the x axis to the order level (i + 1) · span / n, at height valueFill · half-extent · v / max v.
 *  Length carries the label order, height the values. */
export function floppedBars(d: DataSet, cfg: Config): Figure {
  const E = cfg.systems.enumerate;
  const half = halfExtent(cfg);
  const step = (E.orderFill * half) / N_ITEMS;
  const k = (E.valueFill * half) / Math.max(...d.values);
  const f = new Float64Array(4 * N_ITEMS);
  for (let i = 0; i < N_ITEMS; i++) f.set([0, k * d.values[i]!, (i + 1) * step, k * d.values[i]!], segBase(i));
  return f as Figure;
}

/** The flopped bars' database spec: length = label order, lower-end x held still at 0, upper-end x =
 *  label order, near distance from the frame origin = values (bundle system enum-7n9326). */
export const FLOPPED_BARS_SPEC: Spec = {
  readings: ['page.displacement.magnitude', 'frame.loPerp.projPar', 'frame.hiPerp.projPar', 'frame.lo.magnitude'],
  roles: ['order', 'still', 'order', 'values'],
};

const FLOATING_BASELINES: CaseStudy = {
  id: 'floating-baselines',
  title: 'Bars with floating baselines',
  question:
    'Evenly spaced bars whose bottoms float up and down: each bar keeps its height, but the whole bar is lifted by a different amount. Do meaningless variation and extra-matches credit each count against the float, and do the two add up?',
  figures: [
    { id: 'bars', label: 'Bar chart', note: 'The reference: every bar stands on the axis.', build: refBars },
    {
      id: 'floating',
      label: 'Floating baselines',
      note: 'Each bar (bottom and top together) lifted by between 0 and 60% of the tallest bar: ± 30% around a 30% lift, a fixed pattern (config cases.mvBank.baselineJitter.large).',
      build: (d, cfg) => jitteredBaseline(d, cfg, cfg.cases.mvBank.baselineJitter.large),
    },
  ],
  setups: CASE_SETUPS,
  analysis: {
    asOf: '2026-12-22',
    sections: [
      {
        heading: 'The trend',
        paragraphs: [
          'Bars beat floating bars under every setup, and each switch widens the gap: 0.09 under Neutral, 0.41 with meaningless variation, 0.18 with extra matches, and 0.50 with both — the two effects add up.',
        ],
      },
      {
        heading: 'Why',
        paragraphs: [
          'Even under Neutral the floating bars lose about 0.09: about half is ink lifted off the page, the rest is the values read a little less well (the tops no longer sit at the values).',
          'Meaningless variation charges the lift: where each bar sits is not fixed by the data, so the bottoms’ visible variation is a free degree of freedom (a raw charge of 0.16, 0.32 at strength 2).',
          'Extra-matches credit is lost: on grounded bars the top height and the lower ends also carry the values or sit still, so several readings double up; on floating bars they don’t, so the relation’s average over readings drops.',
          'Scores with extra matches on sit lower for every figure (full marks would need every reading to carry the relation), so compare scores only within a row.',
        ],
      },
    ],
  },
};

const RIVALS: CaseStudy = {
  id: 'rivals',
  title: 'Bars against the slope graph and the flopped bars',
  question:
    'How do the slope graph and the flopped bars compare with the bar chart, on values that bunch together (log-spread) and on well-spaced values, with and without meaningless variation and extra-matches credit?',
  figures: [
    { id: 'bars-log', label: 'Bar chart', note: 'Log-spread data (small values bunch together).', build: refBars, family: 'logUniform' },
    { id: 'slope-log', label: 'Slope graph', note: 'Log-spread data. Left end at the label’s rank, right end at the value.', build: slopeGraph, family: 'logUniform' },
    { id: 'flopped-log', label: 'Flopped bars', note: 'Log-spread data. Horizontal bars: length = label order, height = value. Close values put bars on top of each other.', build: floppedBars, family: 'logUniform' },
    { id: 'bars-spaced', label: 'Bar chart', note: 'Well-spaced data (no two values closer than 5% of the range).', build: refBars, family: 'spaced' },
    { id: 'slope-spaced', label: 'Slope graph', note: 'Well-spaced data.', build: slopeGraph, family: 'spaced' },
    { id: 'flopped-spaced', label: 'Flopped bars', note: 'Well-spaced data: the bars no longer cover each other.', build: floppedBars, family: 'spaced' },
  ],
  setups: CASE_SETUPS,
  analysis: {
    asOf: '2026-12-22',
    sections: [
      {
        heading: 'The trend',
        paragraphs: [
          'Bars come first everywhere. On log-spread data: bars > slope graph > flopped bars under every setup. On well-spaced data the flopped bars move up to second: bars > flopped bars > slope graph.',
          'Meaningless variation changes nothing here: none of the three charts has visible variation its data don’t fix, so its rows equal the rows without it.',
          'Extra matches widens the slope graph’s gap (0.03 → 0.20 on log-spread data) and leaves the flopped bars’ gap on well-spaced data small (0.02 → 0.03).',
        ],
      },
      {
        heading: 'Why',
        paragraphs: [
          'Slope graph: close behind bars when only the best reading counts (0.03, mostly the label order read slightly less well). With extra matches on it trails by about 0.2, because fewer of its other readings also carry the data than a bar chart’s do.',
          'Flopped bars (horizontal bars, length = label order, height = value): on log-spread data the small values bunch together, the bars land on top of each other and hide, so both relations read poorly. On well-spaced data nothing hides and they trail bars by only 0.02–0.03.',
        ],
      },
    ],
  },
};

const MV_BANK: CaseStudy = {
  id: 'meaningless-variation',
  title: 'What counts as meaningless variation?',
  question:
    'A bank of figures, each the bar chart, the spokes or the slope graph with one change. Variation the data fix (equal steps for an order, proportion for values, or held still) must cost nothing, also where another reading follows from it; visible variation the data do not fix must cost; variation below the reader’s threshold must not. Does the meaningless-variation penalty sort them correctly?',
  figures: [
    { id: 'bars', label: 'Bar chart', note: 'The reference: nothing meaningless. Its bar tops’ distance and bearing from the origin vary, but only because x and height do.', build: refBars },
    { id: 'spokes', label: 'Spokes', note: 'Needles from the origin: bearing in label order, length ∝ value. The polar twin of the bars; its x and y vary only because bearing and length do.', build: (d, cfg) => getRecipe('spokes')!.build(d, cfg) },
    { id: 'slope', label: 'Slope graph', note: 'Left end at the label’s rank, right end at the value. Each line’s tilt and length vary only because its two ends do.', build: slopeGraph },
    { id: 'random-spacing', label: 'Bars, random spacing', note: 'Gaps uneven (inner bars moved up to ± a third of a step), order kept: spacing the label order does not fix.', build: (d, cfg) => respacedBars(d, cfg, jitteredSpacing(cfg.cases.barSpacing.jitter, cfg.cases.barSpacing.jitterSeed)) },
    { id: 'log-spacing', label: 'Bars, log spacing', note: 'Gaps shrinking left to right, order kept.', build: (d, cfg) => respacedBars(d, cfg, logSpacing(cfg.cases.barSpacing.logCompression)) },
    {
      id: 'uneven-spokes',
      label: 'Spokes, uneven bearings',
      note: 'Angular steps uneven (inner spokes turned up to ± a third of a step), order kept.',
      build: (d, cfg) => {
        const n = itemNoise(cfg.cases.mvBank.seed);
        const j = cfg.cases.mvBank.bearingJitter;
        return mapSegments(getRecipe('spokes')!.build(d, cfg), (i, s) => {
          const r = Math.hypot(s[2]! - s[0]!, s[3]! - s[1]!);
          const th = 0.1 + 0.12 * (i + (i > 0 && i < N_ITEMS - 1 ? j * n[i]! : 0)); // fixtures.spokeChart's bearings
          return [s[0]!, s[1]!, s[0]! + r * Math.cos(th), s[1]! + r * Math.sin(th)];
        });
      },
    },
    { id: 'baseline-small', label: 'Bars, slight baseline wobble', note: 'Bottoms off by up to ± 5% of the tallest bar: below the reader’s threshold for a still reading.', build: (d, cfg) => jitteredBaseline(d, cfg, cfg.cases.mvBank.baselineJitter.small) },
    { id: 'baseline-large', label: 'Bars, large baseline wobble', note: 'Bottoms off by up to ± 30% of the tallest bar.', build: (d, cfg) => jitteredBaseline(d, cfg, cfg.cases.mvBank.baselineJitter.large) },
    { id: 'tilt-small', label: 'Bars, slight lean', note: 'Bars leaning up to ± 9°: below the reader’s threshold for tilt (0.7 rad on the doubled angle).', build: (d, cfg) => leaningBars(d, cfg, cfg.cases.mvBank.tiltJitter.small) },
    { id: 'tilt-large', label: 'Bars, strong lean', note: 'Bars leaning up to ± 40°.', build: (d, cfg) => leaningBars(d, cfg, cfg.cases.mvBank.tiltJitter.large) },
    {
      id: 'lift',
      label: 'Bars, all lifted',
      note: 'Every bar raised by the same amount: a constant, so nothing new varies.',
      build: (d, cfg) => {
        const f = refBars(d, cfg);
        const h = cfg.cases.mvBank.lift * barSpan(f);
        return mapSegments(f, (_i, s) => [s[0]!, s[1]! + h, s[2]!, s[3]! + h]);
      },
    },
    {
      id: 'height-noise',
      label: 'Bars, heights off by ± 5%',
      note: 'Each height off by up to ± 5%: right at the reader’s threshold for proportions.',
      build: (d, cfg) => {
        const n = itemNoise(cfg.cases.mvBank.seed + 2);
        return mapSegments(refBars(d, cfg), (i, s) => [s[0]!, s[1]!, s[2]!, s[3]! * (1 + cfg.cases.mvBank.heightNoise * n[i]!)]);
      },
    },
    {
      id: 'height-sqrt',
      label: 'Bars, height ∝ √value',
      note: 'Heights in value order but neither proportional to the values nor equally stepped.',
      build: (d, cfg) => {
        const f = refBars(d, cfg);
        const M = barSpan(f);
        const vm = Math.max(...d.values);
        return mapSegments(f, (i, s) => [s[0]!, s[1]!, s[2]!, M * Math.sqrt(d.values[i]! / vm)]);
      },
    },
    {
      id: 'height-rank',
      label: 'Bars, height = value rank',
      note: 'Heights equally stepped by value rank: licensed as the order of the values (the ladder docks the missed proportions).',
      build: (d, cfg) => {
        const f = refBars(d, cfg);
        const M = barSpan(f);
        const r = rankOf(d.values);
        return mapSegments(f, (i, s) => [s[0]!, s[1]!, s[2]!, (M * (r[i]! + 1)) / N_ITEMS]);
      },
    },
    {
      id: 'value-spaced',
      label: 'Bars, gaps = values',
      note: 'The gap before each bar is its value (as in a stacked layout). No reading reads gaps, so the spacing is not fixed by any licensed image.',
      build: (d, cfg) => {
        const cum = [0];
        for (let i = 1; i < N_ITEMS; i++) cum.push(cum[i - 1]! + d.values[i]!);
        return respacedBars(d, cfg, cum.map((x) => x / cum[N_ITEMS - 1]!));
      },
    },
    {
      id: 'shuffled',
      label: 'Bars, x shuffled',
      note: 'Bars at even positions in a scrambled order: x varies and follows nothing.',
      build: (d, cfg) => {
        const f = refBars(d, cfg);
        const perm = rankOf(itemNoise(cfg.cases.mvBank.seed + 3));
        const x0 = f[segBase(0)]!;
        const step = (f[segBase(N_ITEMS - 1)]! - x0) / (N_ITEMS - 1);
        return mapSegments(f, (i, s) => [x0 + perm[i]! * step, s[1]!, x0 + perm[i]! * step, s[3]!]);
      },
    },
  ],
  setups: [NEUTRAL_PLUS_MV],
};

/** Every case study, in presentation order. */
export const CASES: readonly CaseStudy[] = [BAR_SPACING, FLOATING_BASELINES, RIVALS, MV_BANK];

/** One view box for all of a case's figures on dataset `seed` (their joint extent with the frame
 *  origin, plus a margin; each figure on its own data family), so drawings compare at one scale. */
export function caseView(c: CaseStudy, seed: number, base: Config = config, margin = 0.06): { minX: number; minY: number; maxX: number; maxY: number } {
  const [ox, oy] = base.frame.origin;
  let minX = ox!, maxX = ox!, minY = oy!, maxY = oy!;
  for (const f of c.figures) {
    const g = caseDrawing(c, f, seed, base).fig;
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
      ? mv.parts!.map((p) => ({ id: p.id, label: labels.get(p.id) ?? p.id, cost: mv.weight * p.value })).filter((r) => r.cost > 0).sort((a, b) => b.cost - a.cost)
      : [];
  return { total: bd.total, terms: termsOf(bd), charged };
}

export interface CaseMean {
  mean: number;
  /** Half-width of the 95% interval of the mean. */
  pm: number;
  n: number;
  /** The total on each dataset, in `CaseResult.datasets` order (for paired comparisons). */
  values: number[];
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
  for (const s of c.setups)
    for (const f of c.figures) {
      const cfg = figureCfg(s, f, base);
      const d = seedToDataSet(base.seeds.data, cfg);
      (display[f.id] ??= {})[s.id] = caseCell(f.build(d, cfg), d, cfg);
    }
  return { caseId: c.id, displaySeed: base.seeds.data, display, means: {}, datasets: defaultSeeds(base.cases.datasets) };
}

/** Fill `r.means` one figure × setup at a time (yields after each, for a background fill). */
export function* caseMeanSteps(c: CaseStudy, r: CaseResult, base: Config = config): Generator<{ done: number; total: number }, void, void> {
  const total = c.figures.length * c.setups.length;
  let done = 0;
  for (const s of c.setups)
    for (const f of c.figures) {
      const cfg = figureCfg(s, f, base);
      const v = r.datasets.map((seed) => {
        const d = seedToDataSet(seed, cfg);
        return scoreExact(f.build(d, cfg), d, cfg).total;
      });
      (r.means[f.id] ??= {})[s.id] = { mean: v.reduce((a, b) => a + b, 0) / v.length, pm: halfWidth95(v), n: v.length, values: v };
      yield { done: ++done, total };
    }
}

/** Display cells and means together (scripts, tests). */
export function evaluateCase(c: CaseStudy, base: Config = config): CaseResult {
  const r = caseDisplay(c, base);
  for (const _ of caseMeanSteps(c, r, base)) void _;
  return r;
}

// ── neighbour signs ─────────────────────────────────────────────────────────────────────────────

export type Sign = '>' | '<' | '≈';

export interface NeighbourSign {
  /** left figure's mean − right figure's mean */
  diff: number;
  /** half-width of the 95% interval of the PAIRED per-dataset difference */
  pm: number;
  sign: Sign;
}

/** How each figure compares with the next under one setup, or null where the two are on different
 *  data families (not comparable) or the means are missing. '≈' when the paired difference is
 *  within config.cases.aboutEqual or its 95% interval contains 0. */
export function neighbourSigns(c: CaseStudy, r: CaseResult, setupId: string, base: Config = config): (NeighbourSign | null)[] {
  const out: (NeighbourSign | null)[] = [];
  for (let i = 0; i + 1 < c.figures.length; i++) {
    const a = c.figures[i]!;
    const b = c.figures[i + 1]!;
    const ma = r.means[a.id]?.[setupId];
    const mb = r.means[b.id]?.[setupId];
    if (!ma || !mb || (a.family ?? null) !== (b.family ?? null)) {
      out.push(null);
      continue;
    }
    const d = ma.values.map((x, k) => x - mb.values[k]!);
    const diff = d.reduce((x, y) => x + y, 0) / d.length;
    const pm = halfWidth95(d);
    const sign: Sign = Math.abs(diff) <= base.cases.aboutEqual || Math.abs(diff) <= pm ? '≈' : diff > 0 ? '>' : '<';
    out.push({ diff, pm, sign });
  }
  return out;
}
