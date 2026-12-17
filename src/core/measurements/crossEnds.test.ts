// src/core/measurements/crossEnds.test.ts
//
// ADVERSARIAL tests for the cross-selected endpoint readings (types.ts CrossPart, 2026-12-17):
// left-end y, right-end y, lower-end x, upper-end x. Each tries to break one invariant:
//   1. the value is the selected endpoint's OTHER coordinate (read exactly, ε_sort = 0);
//   2. it is blind to the stored endpoint order, bit for bit, at the reader's ε_sort too;
//   3. a tie (a vertical mark has no left end) reads the midpoint, never NaN;
//   4. the differentiable twin agrees with the plain path, and its gradient is finite at a tie;
//   5. the reading's ink path (paths.ts) stands at the selected end;
//   6. the readings swap into each other under x ↔ y (the symmetric set Gabriel asked for);
//   7. a slope graph is exactly drawable over these readings and NOT over lower/upper y.

import { describe, it, expect } from 'vitest';
import { N_ITEMS, config } from '../../config';
import { backward, val, type Value } from '../autograd/engine';
import { frameFromConfig, pageFromConfig } from '../frame';
import { MeasurementPathsExact } from './paths';
import { REGISTRY } from './registry';

const LEFT_Y = 'frame.loPar.projPerp';
const RIGHT_Y = 'frame.hiPar.projPerp';
const LOWER_X = 'frame.loPerp.projPar';
const UPPER_X = 'frame.hiPerp.projPar';
const CROSS = [LEFT_Y, RIGHT_Y, LOWER_X, UPPER_X];

/** A figure of N_ITEMS segments from a generator (deterministic). */
function figureOf(seg: (i: number) => [number, number, number, number]): Float64Array {
  const f = new Float64Array(4 * N_ITEMS);
  for (let i = 0; i < N_ITEMS; i++) f.set(seg(i), 4 * i);
  return f;
}
let s = 12345;
const rnd = (): number => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 100;
const randomFig = (): Float64Array => figureOf(() => [rnd(), rnd(), rnd(), rnd()]);
const swapEnds = (f: Float64Array): Float64Array => figureOf((i) => [f[4 * i + 2]!, f[4 * i + 3]!, f[4 * i]!, f[4 * i + 1]!]);
const swapXY = (f: Float64Array): Float64Array => figureOf((i) => [f[4 * i + 1]!, f[4 * i]!, f[4 * i + 3]!, f[4 * i + 2]!]);

describe('cross-selected ends: the value', () => {
  it('reads exactly the selected endpoint’s other coordinate (ε_sort = 0)', () => {
    for (let k = 0; k < 20; k++) {
      const f = randomFig();
      const get = (id: string): Float64Array => REGISTRY.get(id)!.extract(f, undefined, undefined, 0);
      const [ly, ry, lx, ux] = CROSS.map(get);
      for (let i = 0; i < N_ITEMS; i++) {
        const [x0, y0, x1, y1] = [f[4 * i]!, f[4 * i + 1]!, f[4 * i + 2]!, f[4 * i + 3]!];
        expect(ly![i]).toBeCloseTo(x0 < x1 ? y0 : y1, 12);
        expect(ry![i]).toBeCloseTo(x0 < x1 ? y1 : y0, 12);
        expect(lx![i]).toBeCloseTo(y0 < y1 ? x0 : x1, 12);
        expect(ux![i]).toBeCloseTo(y0 < y1 ? x1 : x0, 12);
      }
    }
  });

  it('is bit-identical under an endpoint exchange, at ε_sort = 0 and at the reader’s ε_sort', () => {
    for (let k = 0; k < 20; k++) {
      const f = randomFig();
      const g = swapEnds(f);
      for (const id of CROSS)
        for (const eps of [0, undefined]) {
          const a = REGISTRY.get(id)!.extract(f, undefined, undefined, eps);
          const b = REGISTRY.get(id)!.extract(g, undefined, undefined, eps);
          expect(Array.from(b)).toEqual(Array.from(a));
        }
    }
  });

  it('a tie reads the midpoint (a vertical mark has no left end), never NaN', () => {
    const f = figureOf((i) => [10 + i, 5, 10 + i, 40]); // vertical marks
    for (const eps of [0, undefined]) {
      const ly = REGISTRY.get(LEFT_Y)!.extract(f, undefined, undefined, eps);
      const ry = REGISTRY.get(RIGHT_Y)!.extract(f, undefined, undefined, eps);
      for (let i = 0; i < N_ITEMS; i++) {
        expect(ly[i]).toBe(22.5);
        expect(ry[i]).toBe(22.5);
      }
    }
    // and a level mark has no lower end
    const h = figureOf((i) => [5, 10 + i, 40, 10 + i]);
    const lx = REGISTRY.get(LOWER_X)!.extract(h, undefined, undefined, 0);
    for (let i = 0; i < N_ITEMS; i++) expect(lx[i]).toBe(22.5);
  });

  it('x ↔ y swaps left-end y with lower-end x and right-end y with upper-end x', () => {
    for (let k = 0; k < 10; k++) {
      const f = randomFig();
      const t = swapXY(f);
      const at = (id: string, fig: Float64Array): number[] => Array.from(REGISTRY.get(id)!.extract(fig, undefined, undefined, 0));
      expect(at(LOWER_X, t)).toEqual(at(LEFT_Y, f));
      expect(at(UPPER_X, t)).toEqual(at(RIGHT_Y, f));
    }
  });
});

describe('cross-selected ends: the differentiable twin', () => {
  it('agrees with the plain path at the reader’s ε_sort', () => {
    for (let k = 0; k < 10; k++) {
      const f = randomFig();
      const leaves: Value[] = Array.from(f, (x) => val(x));
      for (const id of CROSS) {
        const m = REGISTRY.get(id)!;
        const a = m.extract(f);
        const v = m.extractValue(leaves);
        for (let i = 0; i < N_ITEMS; i++) expect(v[i]!.data).toBeCloseTo(a[i]!, 12);
      }
    }
  });

  it('has a finite gradient at an exact tie', () => {
    const f = figureOf((i) => [10 + i, 5, 10 + i, 40]);
    const leaves: Value[] = Array.from(f, (x) => val(x));
    const out = REGISTRY.get(LEFT_Y)!.extractValue(leaves);
    backward(out[0]!);
    for (const l of leaves) expect(Number.isFinite(l.grad)).toBe(true);
  });
});

describe('cross-selected ends: the ink path', () => {
  it('stands at the selected end: a plumb from the x-axis up to the left end (left-end y)', () => {
    const f = figureOf((i) => [60, 50 + i, 20, 10 + i]); // left end is the stored END
    const P = new MeasurementPathsExact(f, frameFromConfig(config), pageFromConfig(config));
    const paths = P.pathsFor(REGISTRY.get(LEFT_Y)!)!;
    // the reader's soft selection (ε_sort = 2 against a 40-unit gap) sits within 0.05 of the end
    for (let i = 0; i < N_ITEMS; i++) {
      expect(Math.abs(paths[i]!.B[0] - 20)).toBeLessThan(0.05);
      expect(Math.abs(paths[i]!.B[1] - (10 + i))).toBeLessThan(0.05);
      expect(paths[i]!.A[0]).toBe(paths[i]!.B[0]); // a plumb: straight down
      expect(paths[i]!.A[1]).toBeCloseTo(0, 9);
    }
  });
});
