import { describe, it, expect } from 'vitest';
import { config } from '../../config';
import { seedToDataSet } from '../data';
import { BUILTIN_SYSTEMS } from './builtins';
import { plainName } from './names';

const d = seedToDataSet(1, config);
const nameOf = (id: string): string => plainName(BUILTIN_SYSTEMS.find((s) => s.id === id)!.realize(d, config), d);

describe('plain names read off the picture', () => {
  it('names the built-in pictures as a reader would', () => {
    expect(nameOf('bars')).toBe('vertical bars');
    expect(nameOf('floating-bars')).toBe('raised vertical bars');
    expect(nameOf('mirrored-bars')).toBe('hanging vertical bars');
    expect(nameOf('spokes')).toBe('spokes');
    expect(nameOf('dot-plot')).toMatch(/^dot plot/);
    expect(nameOf('collinear-pileup')).toMatch(/on one line$/);
  });
  it('the flopped bar chart: bars along x from the axis, length = rank, height = value', () => {
    const f = new Float64Array(48);
    for (let i = 0; i < 12; i++) {
      const y = (80 * d.values[i]!) / Math.max(...d.values);
      [f[4 * i], f[4 * i + 1], f[4 * i + 2], f[4 * i + 3]] = [0, y, 7.5 * (i + 1), y];
    }
    expect(plainName(f, d)).toBe('horizontal flopped bars');
    // quarter-turned: the same name, vertical
    const g = new Float64Array(48);
    for (let i = 0; i < 12; i++) [g[4 * i], g[4 * i + 1], g[4 * i + 2], g[4 * i + 3]] = [f[4 * i + 1]!, f[4 * i]!, f[4 * i + 3]!, f[4 * i + 2]!];
    expect(plainName(g, d)).toBe('vertical flopped bars');
  });
  it('does not depend on which end a segment is drawn from', () => {
    const f = BUILTIN_SYSTEMS.find((s) => s.id === 'bars')!.realize(d, config);
    const g = Float64Array.from(f);
    for (let i = 0; i < 12; i += 2) [g[4 * i], g[4 * i + 1], g[4 * i + 2], g[4 * i + 3]] = [f[4 * i + 2]!, f[4 * i + 3]!, f[4 * i]!, f[4 * i + 1]!];
    expect(plainName(g, d)).toBe('vertical bars');
  });
});
