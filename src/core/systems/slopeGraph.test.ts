// src/core/systems/slopeGraph.test.ts
//
// The SLOPE GRAPH (Gabriel 2026-12-17: "two (imaginary) vertical lines, one for value, one for
// months, and the lines connect them") is a complete system over the cross-selected end readings:
// left x and right x held still (the two axes), left-end y = rank, right-end y = value. It must be
// drawable EXACTLY (expressive adequacy), and it must NOT be over lower/upper y, which take
// whichever end is lower: values read from zero dip below the rank heights, so no drawing holds.

import { describe, it, expect } from 'vitest';
import { config } from '../../config';
import { seedToDataSet } from '../data';
import { databaseCfg } from './database';
import { canonicalize, realizeSpec, type Spec } from './enumerate';

const cfg = databaseCfg(config);
const data = seedToDataSet(1, cfg);
const draw = (readings: string[]) => {
  const spec: Spec = { readings, roles: ['still', 'still', 'order', 'values'] };
  return canonicalize(spec, data, cfg, realizeSpec(spec, data, cfg).figure);
};

describe('slope graph', () => {
  it('is exactly drawable over left-end y / right-end y: every segment spans the two axes', () => {
    const c = draw(['frame.lo.projPar', 'frame.hi.projPar', 'frame.loPar.projPerp', 'frame.hiPar.projPerp']);
    expect(c).not.toBeNull();
    const f = c!.result.figure;
    const lefts: number[] = [];
    const rights: number[] = [];
    for (let i = 0; i < f.length; i += 4) {
      const [x0, y0, x1, y1] = [f[i]!, f[i + 1]!, f[i + 2]!, f[i + 3]!];
      const [lx, ly, rx, ry] = x0 < x1 ? [x0, y0, x1, y1] : [x1, y1, x0, y0];
      lefts.push(lx);
      rights.push(rx);
      expect(ly).toBeGreaterThanOrEqual(0);
      expect(ry).toBeGreaterThanOrEqual(0);
    }
    // one pair of axes, held still to the solver's exactness
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThan(1e-2);
    expect(Math.max(...rights) - Math.min(...rights)).toBeLessThan(1e-2);
    expect(Math.min(...rights) - Math.max(...lefts)).toBeGreaterThan(10);
    // the left ends step evenly by rank, the right ends sit in proportion to the values
    const ratio = (i: number) => {
      const [x0, y0, x1, y1] = [f[4 * i]!, f[4 * i + 1]!, f[4 * i + 2]!, f[4 * i + 3]!];
      return (x0 < x1 ? y1 : y0) / data.values[i]!;
    };
    for (let i = 1; i < data.values.length; i++) expect(ratio(i)).toBeCloseTo(ratio(0), 6);
  }, 300_000);

  it('is NOT drawable over lower y / upper y (values from zero dip below the ranks)', () => {
    expect(draw(['frame.lo.projPar', 'frame.hi.projPar', 'frame.lo.projPerp', 'frame.hi.projPerp'])).toBeNull();
  }, 300_000);
});

describe('slope graph: name and family', () => {
  it('is named a slope graph and has its own family', async () => {
    const { plainName } = await import('./names');
    const { familyKey, familyLabel } = await import('./families');
    const c = draw(['frame.lo.projPar', 'frame.hi.projPar', 'frame.loPar.projPerp', 'frame.hiPar.projPerp'])!;
    expect(plainName(c.result.figure, data)).toBe('slope graph');
    expect(familyLabel(familyKey([c.result.figure], [data]))).toBe('slope graphs');
    // its x/y swap is the sideways slope graph, same family
    const { swapXY } = await import('./families');
    expect(plainName(swapXY(c.result.figure), data)).toBe('sideways slope graph');
    expect(familyKey([swapXY(c.result.figure)], [data])).toBe(familyKey([c.result.figure], [data]));
  }, 300_000);
});
