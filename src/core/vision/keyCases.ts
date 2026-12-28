// src/core/vision/keyCases.ts
//
// THE KEY CASES of the visual analysis (Claude Doc "Visual analysis: key cases", as Gabriel edited
// it 2026-12-18): the systems the visual-strategy model is built and checked on. Two anchors whose
// costs are known by hand, the Frege cases — expressively equivalent to bars, scored about as well
// as bars by the existing score, yet dissonant — and two contrasts the existing score already
// separates.
//
// Each case is a PRODUCTION RULE (dataset → figure), so a strategy can be run on any dataset of
// either data family. Where a built-in recipe or case figure already draws the system, the case
// uses it; the rest are drawn in the database's canonical layout (config systems.enumerate:
// rank levels at even steps over orderFill of the half-extent, the largest value at valueFill,
// rails at lengthLevels), so they look like the database's drawings of the same systems.
//
// Months are known only by rank (formal draft, §Data and system): item i of the dataset is the
// (i+1)-th month of the sample. Each case's `rankCarrier` says in words where rank lives, which is
// what the strategies of stage 2 will have to count along.

import { config, N_ITEMS, type Config } from '../../config';
import { jitteredBaseline, slopeGraph } from '../cases/cases';
import type { DataSet } from '../data';
import { segBase, type Figure } from '../figure';
import { valueScale } from '../fixtures';
import { getRecipe } from '../recipes';
import { halfExtent } from '../systems/enumerate';

export type KeyCaseRole = 'anchor' | 'control' | 'frege' | 'contrast';

export interface KeyCase {
  readonly id: string;
  readonly label: string;
  readonly role: KeyCaseRole;
  /** One sentence: what the figure is. */
  readonly note: string;
  /** Where rank lives, in words (the hand-worked table of the formal draft). */
  readonly rankCarrier: string;
  build(data: DataSet, cfg: Config): Figure;
  /** The value scale the frame's two labels give (formal draft §Frame and labels: the value axis is
   *  labelled at 0 and one high point). A reading r of the value carrier (a length or position in
   *  page units, or an angle in radians) means sales (r − zero) / per: two labelled points fix
   *  exactly such an affine map. A reader may convert any reading with it; it says nothing about
   *  rank. */
  scale(data: DataSet, cfg: Config): ValueScale;
}

export interface ValueScale {
  /** The carrier's reading at sales 0. */
  readonly zero: number;
  /** The carrier's units per unit of sales. */
  readonly per: number;
}

/** The database's canonical layout for a dataset: rank level of item i (page units), the value
 *  scale, and the two rail positions. */
export function canonicalLayout(d: DataSet, cfg: Config): { rank(i: number): number; value(i: number): number; rail0: number; rail1: number } {
  const E = cfg.systems.enumerate;
  const half = halfExtent(cfg);
  const span = E.orderFill * half;
  const step = span / N_ITEMS;
  const k = (E.valueFill * half) / Math.max(...d.values);
  const levels = E.canonical.lengthLevels;
  return {
    rank: (i) => (i + 1) * step,
    value: (i) => k * d.values[i]!,
    rail0: levels[0]! * span,
    rail1: levels[levels.length - 1]! * span,
  };
}

/** A figure from one [sx, sy, ex, ey] per item. */
function figureOf(seg: (i: number) => readonly [number, number, number, number]): Figure {
  const f = new Float64Array(4 * N_ITEMS);
  for (let i = 0; i < N_ITEMS; i++) f.set(seg(i), segBase(i));
  return f as Figure;
}

/** The angle a value is drawn at (angle-coded cases): linear in value over config angleRange. */
function valueAngle(d: DataSet, i: number, cfg: Config): number {
  const [a0, a1] = cfg.vision.keyCases.angleRange;
  return a0 + ((a1 - a0) * d.values[i]!) / Math.max(...d.values);
}

/** The canonical layout's value scale. */
const canonicalScale = (d: DataSet, cfg: Config): ValueScale => ({ zero: 0, per: (cfg.systems.enumerate.valueFill * halfExtent(cfg)) / Math.max(...d.values) });
/** The angle-coded cases' scale: radians from the floor, linear over config angleRange. */
const angleScale = (d: DataSet, cfg: Config): ValueScale => {
  const [a0, a1] = cfg.vision.keyCases.angleRange;
  return { zero: a0, per: (a1 - a0) / Math.max(...d.values) };
};
/** The value scales of the recipes the key cases borrow (core/recipes.ts: the reference bars fill
 *  0.95 of the page's upper half, the other row-of-items recipes 0.8). */
const barsScale = (d: DataSet, cfg: Config): ValueScale => ({ zero: 0, per: valueScale(d, 0.95 * cfg.pageBounds.y1) });
const recipeScale = (d: DataSet, cfg: Config): ValueScale => ({ zero: 0, per: valueScale(d, 0.8 * cfg.pageBounds.y1) });

const recipe = (id: string) => (d: DataSet, cfg: Config): Figure => getRecipe(id)!.build(d, cfg);

export const KEY_CASES: readonly KeyCase[] = [
  {
    id: 'bars',
    label: 'Bar graph',
    role: 'anchor',
    note: 'Grounded vertical bars on the floor, in month order left to right, height proportional to sales. The built-in Bar chart.',
    rankCarrier: 'Bar feet on the floor: an ordered path.',
    build: recipe('bars'),
    scale: barsScale,
  },
  {
    id: 'dot-plot',
    label: 'Dot plot',
    role: 'control',
    note: 'Each bar shrunk to a dot at its tip. The built-in Dot plot.',
    rankCarrier: 'Dots ordered by x but not on one line: a sweep that crosses nothing.',
    build: recipe('dot-plot'),
    scale: recipeScale,
  },
  {
    id: 'flopped-bars',
    label: 'Flopped bars',
    role: 'frege',
    note: 'The bar graph with its roles swapped: horizontal bars off the wall, length = rank, height = sales.',
    rankCarrier: 'Bar tips, ordered by x but scattered in y: a sweep crossing every longer bar.',
    build: (d, cfg) => {
      const L = canonicalLayout(d, cfg);
      return figureOf((i) => [L.rail0, L.value(i), L.rank(i), L.value(i)]);
    },
    scale: canonicalScale,
  },
  {
    id: 'slope-graph',
    label: 'Slope graph',
    role: 'frege',
    note: 'A line per month from the left rail at its rank to the right rail at its sales. The database slope graph.',
    rankCarrier: 'Left-rail ends: an ordered path. Reading the value means tracing through crossings.',
    build: (d, cfg) => slopeGraph(d, cfg),
    scale: canonicalScale,
  },
  {
    id: 'l-rail-slope-graph',
    label: 'L-rail slope graph',
    role: 'frege',
    note: 'A slope graph folded onto the axes: each line runs from the floor at its rank to the wall at its sales.',
    rankCarrier: 'Floor ends: an ordered path. Reading the value means tracing through crossings.',
    build: (d, cfg) => {
      const L = canonicalLayout(d, cfg);
      return figureOf((i) => [L.rank(i), L.rail0, L.rail0, L.value(i)]);
    },
    scale: canonicalScale,
  },
  {
    id: 'angle-flopped',
    label: 'Angle-flopped cousins',
    role: 'frege',
    note: 'Sticks with length = rank and angle = sales: the value end sits at x = sales, the upper end at the rank’s height.',
    rankCarrier: 'Upper ends at rank heights, scattered in x: a sweep crossing the sticks spanning each height.',
    build: (d, cfg) => {
      const L = canonicalLayout(d, cfg);
      return figureOf((i) => {
        const th = valueAngle(d, i, cfg);
        const len = L.rank(i);
        return [L.value(i), L.rank(i) - len * Math.sin(th), L.value(i) + len * Math.cos(th), L.rank(i)];
      });
    },
    scale: angleScale,
  },
  {
    id: 'polar-flopped',
    label: 'Polar flopped chart',
    role: 'frege',
    note: 'Each stick lies on the ray from the origin at its sales’ angle, from the rank’s radius out to a fixed outer radius.',
    rankCarrier: 'Near ends on concentric circles, which no allowed line follows: 2D search.',
    build: (d, cfg) => {
      const L = canonicalLayout(d, cfg);
      const R = cfg.vision.keyCases.polarOuter;
      const [ox, oy] = cfg.frame.origin;
      return figureOf((i) => {
        const th = valueAngle(d, i, cfg);
        const r = L.rank(i);
        return [ox + r * Math.cos(th), oy + r * Math.sin(th), ox + R * Math.cos(th), oy + R * Math.sin(th)];
      });
    },
    scale: angleScale,
  },
  {
    id: 'spokes',
    label: 'Spokes',
    role: 'contrast',
    note: 'Needles from the origin, bearing in month order, length proportional to sales. The built-in Spokes.',
    rankCarrier: 'Needles in bearing order around the hub: a ray rotating about the origin crosses nothing.',
    build: recipe('spokes'),
    scale: recipeScale,
  },
  {
    id: 'scattered-bars',
    label: 'Scattered bars',
    role: 'contrast',
    note: 'The bar graph with each bar lifted or lowered at random, by up to 30% of the tallest bar (the talk’s Case 1).',
    rankCarrier: 'Bars in x order at scattered heights: a sweep along x that crosses nothing, but no shared baseline.',
    build: (d, cfg) => jitteredBaseline(d, cfg, cfg.cases.mvBank.baselineJitter.large),
    scale: barsScale,
  },
];

export function getKeyCase(id: string): KeyCase | undefined {
  return KEY_CASES.find((c) => c.id === id);
}

/** The figure of a key case for a dataset (config default). */
export const keyCaseFigure = (c: KeyCase, d: DataSet, cfg: Config = config): Figure => c.build(d, cfg);
