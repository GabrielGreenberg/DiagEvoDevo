// src/core/systems/families.test.ts — adversarial tests of system families (families.ts)
import { describe, it, expect } from 'vitest';
import { config } from '../../config';
import { seedToDataSet, type DataSet } from '../data';
import { familyKey, familyLabel, swapXY, variantKey } from './families';

const datas: DataSet[] = [1, 2, 3].map((s) => seedToDataSet(s, config));
const scale = (d: DataSet) => 80 / Math.max(...d.values);
/** Bars: item i at x = 7.5(i+1), from y = base to base + value. */
const bars = (d: DataSet, base = 0): Float64Array => {
  const f = new Float64Array(4 * d.values.length);
  d.values.forEach((v, i) => f.set([7.5 * (i + 1), base, 7.5 * (i + 1), base + v * scale(d)], 4 * i));
  return f;
};
/** Flopped: item i at height = value, from x = 0 to x = its rank step. */
const flopped = (d: DataSet): Float64Array => {
  const f = new Float64Array(4 * d.values.length);
  d.values.forEach((v, i) => f.set([0, v * scale(d), 7.5 * (i + 1), v * scale(d)], 4 * i));
  return f;
};

describe('families', () => {
  it('vertical and horizontal bars are one family and x/y twins', () => {
    const v = datas.map((d) => bars(d));
    const h = v.map(swapXY);
    expect(familyKey(v, datas)).toBe(familyKey(h, datas));
    expect(familyLabel(familyKey(v, datas))).toBe('bars');
    expect(variantKey(v)).toBe(variantKey(h));
  });

  it('raised bars are the same family as grounded ones (where the still part sits is style), but not twins', () => {
    const g = datas.map((d) => bars(d));
    const r = datas.map((d) => bars(d, 20));
    expect(familyKey(r, datas)).toBe(familyKey(g, datas));
    expect(variantKey(r)).not.toBe(variantKey(g));
  });

  it('flopped bars are a different family', () => {
    const b = datas.map((d) => bars(d));
    const f = datas.map(flopped);
    expect(familyKey(f, datas)).not.toBe(familyKey(b, datas));
    expect(familyLabel(familyKey(f, datas))).toBe('flopped bars');
  });

  it('a one-dataset accident does not decide the family: a quantity must follow the data in every drawing', () => {
    // lengths that follow the values on dataset 1 but the label order on the others
    const odd = datas.map((d, k) => (k === 0 ? bars(d) : bars({ ...d, values: Float64Array.from(d.values, (_, i) => i + 1) })));
    expect(familyKey(odd, datas)).toContain('length=other');
    expect(familyKey(datas.map((d) => bars(d)), datas)).toContain('length=values');
  });

  it('the twin key ignores which end of a segment is stored first', () => {
    const v = datas.map((d) => bars(d));
    const flipped = v.map((f) => {
      const g = new Float64Array(f.length);
      for (let i = 0; i < f.length; i += 4) g.set([f[i + 2]!, f[i + 3]!, f[i]!, f[i + 1]!], i);
      return g;
    });
    expect(variantKey(flipped)).toBe(variantKey(v));
  });

  it('labels never merge two families: every family in the bundle has its own label', async () => {
    const b = (await import('./database.json')).default as unknown as { systems: { family?: { key: string } }[] };
    const keys = [...new Set(b.systems.map((x) => x.family?.key).filter((k): k is string => !!k))];
    expect(keys.length).toBeGreaterThan(10);
    expect(new Set(keys.map(familyLabel)).size).toBe(keys.length);
  });
});
