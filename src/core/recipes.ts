// src/core/recipes.ts
//
// FIGURE RECIPES — the named candidate diagrams the theory is tested against (Sandbox presets now;
// the Census's candidate set next). A recipe is a FUNCTION of the dataset (and cfg, for page
// geometry), never a fixed figure, so the same candidate can be rebuilt for any data: that is what
// lets the census average over many datasets and keeps a gallery claim like "bars beat spokes"
// meaningful beyond one seed.
//
// The geometries are the pinned test fixtures (core/fixtures.ts) — the same shapes the acceptance
// gates rank — re-laid onto the FINITE PAGE (W3.1): the fixtures' legacy layout (x = 5 + 10·i,
// heights ∝ value up to 100) predates the page and runs off its right edge, which would charge
// every rival an off-page penalty the bars don't pay. Here every row-of-items recipe uses the
// reference bars' own x layout (A on the origin, L at the right pad) and a value scale filling
// the same headroom, so the comparison is like-for-like. The fixtures themselves are untouched.

import { config, type Config, N_ITEMS } from '../config';
import type { DataSet } from './data';
import { segBase, seedToFigure, type Figure } from './figure';
import {
  pageGoldenBarChart,
  valueScale,
  valueSortedBars,
  nestedRay,
  collinearPileup,
  valueSpiral,
  dialChart,
  dotCollapseChart,
  midAnchorTrap,
  spokeChart,
  floatingGoldenBarChart,
} from './fixtures';

export interface Recipe {
  /** Stable id (persisted in gallery entries / URLs). */
  readonly id: string;
  /** Plain-language name shown in the UI. */
  readonly label: string;
  /** One sentence: what the figure is and why it is an interesting rival to bars. */
  readonly note: string;
  build(data: DataSet, cfg?: Config): Figure;
}

/** Fraction of the page's upper half the value scale fills (the page golden uses the full half). */
const HEADROOM = 0.8;

/** Value scale that fills HEADROOM of the page's upper half at the dataset's max value. */
function pageK(data: DataSet, cfg: Config): number {
  return valueScale(data, HEADROOM * cfg.pageBounds.y1);
}

/** Re-lay a legacy fixture (items at x = 5 + 10·i) onto EXACTLY the reference bars' x layout:
 *  item A on the frame origin, item L at the right page pad (fixtures.pageGoldenBarChart with the
 *  'origin' anchor). An affine map of x only, so whatever x carried (label order, or value rank)
 *  it still carries; rivals then differ from the bars ONLY in the dimension that makes them
 *  rivals. (A centered layout would make every radial reading V-shaped for the rivals but not the
 *  bars — a layout artifact, not a property of the figure kind.) */
function alignX(f: Figure, cfg: Config): Figure {
  const pb = cfg.pageBounds;
  const pad = 0.04 * (pb.x1 - pb.x0);
  const x0 = cfg.frame.origin[0];
  const spacing = (pb.x1 - pad - x0) / (N_ITEMS - 1);
  const map = (x: number): number => x0 + ((x - 5) / 10) * spacing;
  const out = Float64Array.from(f);
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    out[b] = map(out[b]!);
    out[b + 2] = map(out[b + 2]!);
  }
  return out;
}

export const RECIPES: readonly Recipe[] = [
  {
    id: 'bars',
    label: 'Bar chart',
    note: 'Grounded vertical bars on the frame axis, label-ordered, height proportional to value. The reference.',
    build: (d, cfg = config) => pageGoldenBarChart(d, cfg, 1, cfg.ui.referenceAnchor),
  },
  {
    id: 'mirrored-bars',
    label: 'Mirrored bars',
    note: 'The same bars hanging below the axis. Should tie with bars: a mirrored scale is just as readable.',
    build: (d, cfg = config) => pageGoldenBarChart(d, cfg, -1, cfg.ui.referenceAnchor),
  },
  {
    id: 'floating-bars',
    label: 'Floating bars',
    note: 'Proportional bars lifted off the axis. Lengths still read value, but the zero is no longer shown.',
    build: (d, cfg = config) => alignX(floatingGoldenBarChart(d, pageK(d, cfg) * 0.85, 15), cfg),
  },
  {
    id: 'value-sorted-bars',
    label: 'Value-sorted bars',
    note: 'Bars sorted by value instead of label: value is carried twice, the label order is lost.',
    build: (d, cfg = config) => alignX(valueSortedBars(d, pageK(d, cfg)), cfg),
  },
  {
    id: 'mid-anchored-bars',
    label: 'Mid-anchored bars',
    note: 'Bars floating at half their own height, so mid-height equals length (a known agreement trap).',
    build: (d, cfg = config) => alignX(midAnchorTrap(d, pageK(d, cfg) * 0.75), cfg),
  },
  {
    id: 'dot-plot',
    label: 'Dot plot (collapsed)',
    note: 'Every segment shrunk to a point at the bar tip. Readable as a dot plot, but the ink is gone.',
    build: (d, cfg = config) => alignX(dotCollapseChart(d, pageK(d, cfg)), cfg),
  },
  {
    id: 'spokes',
    label: 'Spokes',
    note: 'Needles from the origin, length proportional to value, bearing following the label order.',
    build: (d, cfg = config) => spokeChart(d, pageK(d, cfg)),
  },
  {
    id: 'dial',
    label: 'Dial',
    note: 'Equal needles from one center, bearing proportional to value. A gauge-style encoding.',
    build: (d, cfg = config) =>
      dialChart(d, { center: [cfg.frame.origin[0], cfg.frame.origin[1]], radius: HEADROOM * cfg.pageBounds.y1 * 0.75 }),
  },
  {
    id: 'collinear-pileup',
    label: 'Collinear pile-up',
    note: 'All segments from the origin along one direction, length proportional to value. The label order is lost.',
    build: (d, cfg = config) => collinearPileup(d, pageK(d, cfg)),
  },
  {
    id: 'nested-ray',
    label: 'Nested rays',
    note: 'Both endpoints of every segment proportional to value: everything says value, nothing says order.',
    build: (d, cfg = config) => nestedRay(d, pageK(d, cfg)),
  },
  {
    id: 'value-spiral',
    label: 'Value spiral',
    note: 'Nested rays with a tiny rotation per item, so the angle whispers the order.',
    build: (d, cfg = config) => valueSpiral(d, pageK(d, cfg)),
  },
];

/** A random starting figure (the optimizer's init distribution) — not a candidate, a start. */
export function randomFigure(seed: number, cfg: Config = config): Figure {
  return seedToFigure(seed, cfg);
}

export function getRecipe(id: string): Recipe | undefined {
  return RECIPES.find((r) => r.id === id);
}
