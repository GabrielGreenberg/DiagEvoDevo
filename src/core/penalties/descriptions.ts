// src/core/penalties/descriptions.ts
//
// DESCRIPTIONS — the figure-level half of the meaningless-variation definition (CONCEPT §8,
// 2026-12-20). Meaningless variation belongs to the figure's independent degrees of freedom, not to
// its readings: a segment has 4, so 4 readings that jointly fix it say everything the figure shows,
// and every other reading is a fixed geometric function of them (it asserts no new fact). A
// DESCRIPTION is such a set of 4 readings — Cartesian (left x, right x, lower y, upper y), polar
// about the frame origin (near and far distance, mid bearing, tilt), anchored (one end, length,
// tilt), or any other that fixes the segment. The figure is charged in the description that explains
// it best (penalties/spuriousness.ts), so a derived reading is never charged — the general form of
// the 2026-12-18 end-reading exemption, with no hand-made list.
//
// Descriptions are found MECHANICALLY from the active readings (Gabriel 2026-12-19, choice 1: no
// hand-picked coordinate systems): 4 readings fix a segment locally iff their Jacobian with respect
// to the segment's 4 coordinates is non-singular. Every census reading is per-item (item i's reading
// depends on segment i alone), so one random figure gives N_ITEMS samples of each Jacobian. A set is
// a description when its row-normalized Jacobian determinant clears `detTol` on at least `share` of
// the generic samples (an analytic set is either generically full-rank or nowhere; the share only
// absorbs the odd sample on a sort cusp). The readings are taken exactly (epsSort 0), by central
// differences. Discrete ambiguities (a segment's / vs \ sense, which end is which) are not degrees
// of freedom and are not counted.

import { N_ITEMS, type Config } from '../../config';
import type { Figure } from '../figure';
import { segBase } from '../figure';
import type { Page, PositedFrame } from '../frame';
import type { Carrier } from '../measurements/registry';
import { mulberry32 } from '../rng';

/** Per carrier, per item: the gradient of the reading at `f` with respect to the item's segment's 4
 *  coordinates, by central differences of size h. `epsSort` as Measurement.extract (undefined: the
 *  reader's own smooth readings). */
function gradientsAt(f: Figure, cars: readonly Carrier[], frame: PositedFrame, page: Page, h: number, epsSort?: number): Float64Array[][] {
  const grads = cars.map(() => Array.from({ length: N_ITEMS }, () => new Float64Array(4)));
  for (let k = 0; k < 4; k++) {
    const plus = Float64Array.from(f);
    const minus = Float64Array.from(f);
    for (let i = 0; i < N_ITEMS; i++) {
      plus[segBase(i) + k]! += h;
      minus[segBase(i) + k]! -= h;
    }
    cars.forEach((car, ci) => {
      const a = car.measurement.extract(plus, frame, page, epsSort);
      const b = car.measurement.extract(minus, frame, page, epsSort);
      for (let i = 0; i < N_ITEMS; i++) {
        let dv = a[i]! - b[i]!;
        // an angle reading crossing its ±π cut inside the step: take the short way round
        if (car.unitClass === 'angle') dv = Math.atan2(Math.sin(dv), Math.cos(dv));
        grads[ci]![i]![k] = dv / (2 * h);
      }
    });
  }
  return grads;
}

/** Generic samples: per carrier, the gradients on `figures` random figures (N_ITEMS each), exact readings. */
function jacobianSamples(cars: readonly Carrier[], frame: PositedFrame, page: Page, cfg: Config): Float64Array[][] {
  const d = cfg.dataInk.descriptions;
  const rng = mulberry32(d.seed);
  const out: Float64Array[][] = cars.map(() => []);
  for (let s = 0; s < d.figures; s++) {
    const f: Figure = new Float64Array(4 * N_ITEMS);
    for (let k = 0; k < f.length; k++) f[k] = d.extent * (2 * rng() - 1);
    const g = gradientsAt(f, cars, frame, page, d.step, 0);
    cars.forEach((_, ci) => out[ci]!.push(...g[ci]!));
  }
  return out;
}

/** det of a 4×4 matrix given as rows (Gaussian elimination with partial pivoting). */
function det4(rows: readonly Float64Array[]): number {
  const m = rows.map((r) => Array.from(r));
  let det = 1;
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    if (m[p]![c] === 0) return 0;
    if (p !== c) {
      [m[p], m[c]] = [m[c]!, m[p]!];
      det = -det;
    }
    det *= m[c]![c]!;
    for (let r = c + 1; r < 4; r++) {
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k < 4; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return det;
}

const unit = (g: Float64Array): Float64Array => {
  const n = Math.hypot(g[0]!, g[1]!, g[2]!, g[3]!);
  return n === 0 ? g : g.map((x) => x / n);
};

const cache = new Map<string, readonly (readonly number[])[]>();

/**
 * The descriptions among `cars`: every 4-subset (as indices into `cars`) whose readings jointly fix
 * a segment. Cached per reading set, frame, page and description settings.
 */
export function descriptionsOf(cars: readonly Carrier[], frame: PositedFrame, page: Page, cfg: Config): readonly (readonly number[])[] {
  const d = cfg.dataInk.descriptions;
  const key = JSON.stringify([cars.map((c) => c.id), frame, page, d]);
  const hit = cache.get(key);
  if (hit) return hit;
  const J = jacobianSamples(cars, frame, page, cfg).map((rows) => rows.map(unit));
  const n = cars.length;
  const samples = J[0]?.length ?? 0;
  const out: number[][] = [];
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let e = c + 1; e < n; e++) {
          let ok = 0;
          for (let s = 0; s < samples; s++) if (Math.abs(det4([J[a]![s]!, J[b]![s]!, J[c]![s]!, J[e]![s]!])) > d.detTol) ok++;
          if (ok >= d.share * samples) out.push([a, b, c, e]);
        }
  cache.set(key, out);
  return out;
}

/**
 * How well a description fixes THIS figure, in [0, 1]. A generic description can be singular at a
 * special figure (on vertical bars left x and right x read the same x, so {left x, right x, tilt,
 * near distance} says nothing about heights), or register a degree of freedom only at second order
 * (a grounded bar's near-end distance moves with its height by h²/2x); such a set does not SEPARATE
 * the figure's degrees of freedom and must not stand for it. Per item, the row-normalized Jacobian
 * determinant u there (the reader's own smooth readings) passes a smootherstep that is ½ at
 * conditionTol and runs over the band (1 ± conditionBand)·conditionTol; the fit is the mean over
 * items. Graded, not pass/fail, so the penalty that uses it stays continuous as a figure moves; and
 * EXACTLY 1 for a well-separated description, so its misfit is exactly 0 and carries no gradient
 * (the misfit is a constant on the Value tape, which is exact wherever the best description's fit
 * is 0 or 1 — everywhere except the band itself).
 *
 * Returns a scorer with the figure's gradients computed lazily per reading (a caller looking for
 * the best description scores a few candidates, not all of them).
 */
export function fitAt(f: Figure, cars: readonly Carrier[], frame: PositedFrame, page: Page, cfg: Config): (ds: readonly number[]) => number {
  const d = cfg.dataInk.descriptions;
  const lo = d.conditionTol * (1 - d.conditionBand);
  const hi = d.conditionTol * (1 + d.conditionBand);
  const G = new Map<number, Float64Array[]>();
  const grads = (ci: number): Float64Array[] => {
    let g = G.get(ci);
    if (!g) {
      g = gradientsAt(f, [cars[ci]!], frame, page, d.step)[0]!.map(unit);
      G.set(ci, g);
    }
    return g;
  };
  return (ds) => {
    const rows = ds.map(grads);
    let s = 0;
    for (let i = 0; i < N_ITEMS; i++) {
      const u = Math.abs(det4([rows[0]![i]!, rows[1]![i]!, rows[2]![i]!, rows[3]![i]!]));
      const t = Math.min(1, Math.max(0, (u - lo) / (hi - lo)));
      s += t * t * t * (t * (6 * t - 15) + 10);
    }
    return s / N_ITEMS;
  };
}

/** Every description that fixes `f` (fit > ½). For tests and reports. */
export function descriptionsAt(f: Figure, cars: readonly Carrier[], frame: PositedFrame, page: Page, cfg: Config): readonly (readonly number[])[] {
  const fit = fitAt(f, cars, frame, page, cfg);
  return descriptionsOf(cars, frame, page, cfg).filter((ds) => fit(ds) > 0.5);
}
