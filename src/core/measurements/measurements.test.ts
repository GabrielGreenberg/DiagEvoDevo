// src/core/measurements/measurements.test.ts — gate for the measurement stock + v2 carrier dedup.
//
// SORTED CENSUS REPIN (2026-07-17, via scratch/probe_census_repin.ts §2 and probe_optim_repin.ts
// §D): the part vocabulary is now {lo, hi, midpoint, displacement} (CONCEPT §3) — the stored
// start/end labels are a production convention the reader cannot see. Census counts re-derived
// from the rules (CONCEPT §5) and verified by probe: 32 cells = 24 live + 6 dead (page point-class
// magnitude/angle) + 2 DEFERRED (frame.{lo,hi}.angle — no linear order on the circle, an explicit
// census reduction); stamps 15 ratio / 6 interval / 3 cyclic; dedup 24 → 14 distinct under v1
// (12 ratio + 2 cyclic). Every count pin in this file was recomputed, not guessed.

import { describe, it, expect } from 'vitest';
import { val, type Value } from '../autograd/engine';
import { seedToFigure } from '../figure';
import type { Page, PositedFrame } from '../frame';
import { frameFromConfig, pageFromConfig } from '../frame';
import { ScaleType, commensurability } from '../scale';
import { ANCHORS, PARTS, READINGS } from './types';
import {
  REGISTRY,
  UNDEFINED_IDS,
  LIVE_COUNT,
  stampOf,
  getMeasurement,
  liveMeasurements,
  carriers,
  allCarriers,
  carrierFor,
  canonicalDisabledIds,
} from './registry';
import { N_ITEMS, config, type Config } from '../../config';

const leavesOf = (f: Float64Array): Value[] => Array.from(f, (x) => val(x));

describe('measurements: exactly 32 live of 64 (6 dead + 2 deferred + 24 cross cells)', () => {
  it('registry has 32 entries', () => {
    expect(REGISTRY.size).toBe(32);
    expect(LIVE_COUNT).toBe(32);
    expect(liveMeasurements().length).toBe(32);
  });

  it('the 32 undefined are the 6 dead page point-class cells + the 2 DEFERRED endpoint bearings + the cross cells that repeat lo/hi or are deferred', () => {
    const expectedUndefined = new Set<string>();
    // dead: a point-class reading on the bare page has no origin for magnitude/angle
    for (const part of ['lo', 'hi', 'midpoint']) {
      for (const reading of ['magnitude', 'angle']) {
        expectedUndefined.add(`page.${part}.${reading}`);
      }
    }
    // deferred (design note 2026-07-16 §4.1): no linear order on the circle ⇒ the sorted
    // selectors have no canonical min/max bearing — an EXPLICIT census reduction, not silently dead
    expectedUndefined.add('frame.lo.angle');
    expectedUndefined.add('frame.hi.angle');
    // cross-selected ends (2026-12-17): only the OTHER projection of the selected end is new;
    // its own channel is lo/hi again (left end's x = left x), its distance/bearing deferred
    const live: Record<string, string> = { loPar: 'projPerp', hiPar: 'projPerp', loPerp: 'projPar', hiPerp: 'projPar' };
    for (const anchor of ['page', 'frame'])
      for (const part of Object.keys(live))
        for (const reading of ['projPar', 'projPerp', 'magnitude', 'angle'])
          if (reading !== live[part]) expectedUndefined.add(`${anchor}.${part}.${reading}`);
    expect(new Set(UNDEFINED_IDS)).toEqual(expectedUndefined);
    expect(UNDEFINED_IDS.length).toBe(32);
    // and none of them is a registry key
    for (const id of UNDEFINED_IDS) expect(REGISTRY.has(id)).toBe(false);
  });

  it('stampOf is defined for exactly 32 of the 64 cells', () => {
    let defined = 0;
    let undef = 0;
    for (const anchor of ANCHORS) {
      for (const part of PARTS) {
        for (const reading of READINGS) {
          if (stampOf(anchor, part, reading) === undefined) undef++;
          else defined++;
        }
      }
    }
    expect(defined).toBe(32);
    expect(undef).toBe(32);
  });
});

describe('measurements: scale census is 19 ratio / 10 interval / 3 cyclic', () => {
  it('counts each bucket', () => {
    // 19 ratio = 3 page displacement + 12 frame + 4 frame cross ends; 10 interval = the page
    // point-class projections (6 sorted/mid + 4 cross ends); 3 cyclic = tilt ×2 anchors + fr·mid
    // angle (the endpoint bearings are deferred).
    const counts: Record<string, number> = { ratio: 0, interval: 0, cyclic: 0, ordinal: 0 };
    for (const m of liveMeasurements()) counts[m.stamp]!++;
    expect(counts[ScaleType.Ratio]).toBe(19);
    expect(counts[ScaleType.Interval]).toBe(10);
    expect(counts[ScaleType.Cyclic]).toBe(3);
    expect(counts[ScaleType.Ordinal]).toBe(0); // no measurement is ordinal-stamped
  });
});

describe('measurements: length is anchor-free (the 24→23 collapse)', () => {
  it('page.displacement.magnitude == frame.displacement.magnitude for ANY frame', () => {
    const pageM = getMeasurement('page.displacement.magnitude');
    const frameM = getMeasurement('frame.displacement.magnitude');
    const page: Page = pageFromConfig();
    // arbitrary rotated frame with nonzero origin — magnitude must be invariant to both
    const frame: PositedFrame = { origin: [37, -12], direction: [Math.cos(0.7), Math.sin(0.7)] };
    for (let s = 0; s < 30; s++) {
      const f = seedToFigure(s);
      const a = pageM.extract(f, frame, page);
      const b = frameM.extract(f, frame, page);
      for (let i = 0; i < N_ITEMS; i++) expect(a[i]!).toBeCloseTo(b[i]!, 9);
    }
  });
});

describe('measurements: |run|/|rise|/tilt coincide across anchors iff frame axis ∥ page axis', () => {
  const page = pageFromConfig(); // direction [1,0]
  const f = seedToFigure(5);
  const trio = ['projPar', 'projPerp', 'angle'] as const;
  it('EQUAL under an aligned frame (direction ∥ page)', () => {
    const frame: PositedFrame = { origin: [0, 0], direction: [1, 0] };
    for (const reading of trio) {
      const a = getMeasurement(`page.displacement.${reading}`).extract(f, frame, page);
      const b = getMeasurement(`frame.displacement.${reading}`).extract(f, frame, page);
      for (let i = 0; i < N_ITEMS; i++) expect(a[i]!).toBeCloseTo(b[i]!, 9);
    }
  });
  it('DIFFER under a rotated frame', () => {
    const frame: PositedFrame = { origin: [0, 0], direction: [Math.cos(0.6), Math.sin(0.6)] };
    let sawDifference = false;
    for (const reading of trio) {
      const a = getMeasurement(`page.displacement.${reading}`).extract(f, frame, page);
      const b = getMeasurement(`frame.displacement.${reading}`).extract(f, frame, page);
      for (let i = 0; i < N_ITEMS; i++) {
        if (Math.abs(a[i]! - b[i]!) > 1e-6) sawDifference = true;
      }
    }
    expect(sawDifference).toBe(true);
  });
});

describe('measurements: reading geometry sanity (sorted census)', () => {
  it('|run|² + |rise|² = length² + 2ε_sort² − ε_len for displacement (both anchors)', () => {
    // Sorted census: |run| = sabs(Δ∥) = √(Δ∥²+ε_sort²) and |rise| likewise, while length keeps
    // its √(Δx²+Δy²+ε_len) form — so the Pythagorean identity holds up to the EXACT ε bookkeeping
    // |run|²+|rise|² = Δx²+Δy²+2ε_sort² = length²+2ε_sort²−ε_len (measured residue ≤ 1.9e-12,
    // scratch/probe_census_repin.ts §6, 2026-07-17).
    const f = seedToFigure(9);
    const epsSortSq = config.census.epsSort * config.census.epsSort;
    for (const anchor of ['page', 'frame'] as const) {
      const par = getMeasurement(`${anchor}.displacement.projPar`).extract(f);
      const perp = getMeasurement(`${anchor}.displacement.projPerp`).extract(f);
      const mag = getMeasurement(`${anchor}.displacement.magnitude`).extract(f);
      for (let i = 0; i < N_ITEMS; i++) {
        expect(par[i]! * par[i]! + perp[i]! * perp[i]!).toBeCloseTo(
          mag[i]! * mag[i]! + 2 * epsSortSq - config.eps.length,
          6,
        );
      }
    }
  });

  it('AXIAL tilt: horizontal displacement is 0, vertical is exactly +π (page dir [1,0])', () => {
    // θ_ax = atan2(2·Δx·Δy, Δx²−Δy²) doubles the bearing: a vertical mark (bearing ±π/2) reads
    // θ_ax = π — and the signed-zero canonicalization pins the cut representative to +π (never −π),
    // so the reading is exchange-invariant bit-exactly (readings.ts).
    // hand-built: seg0 horizontal (3,0), seg1 vertical (0,5)
    const f = new Float64Array(48);
    f[2] = 3; // seg0 end.x (start at origin) → displacement (3,0)
    f[4] = 0;
    f[5] = 0;
    f[7] = 5; // seg1 end.y → displacement (0,5)
    const ang = getMeasurement('page.displacement.angle').extract(f);
    expect(ang[0]!).toBeCloseTo(0, 9);
    expect(ang[1]!).toBeCloseTo(Math.PI, 9); // +π exactly, the canonical cut representative
  });

  it('page.lo.projPar is the SMOOTH MIN of the two endpoint x-readings (the ε_sort tie width)', () => {
    // Replaces the retired 'page.start.projPar is the start x' pin: the sorted census never
    // consults the stored order — lo·projPar = smin(x₁, x₂) = (x₁+x₂)/2 − sabs(x₁−x₂)/2
    // (measured lockstep to < 1e-13, scratch/probe_optim_repin.ts §D, 2026-07-17).
    const f = seedToFigure(2);
    const lox = getMeasurement('page.lo.projPar').extract(f);
    const eps = config.census.epsSort;
    for (let i = 0; i < N_ITEMS; i++) {
      const a = f[i * 4]!;
      const b = f[i * 4 + 2]!;
      const smin = (a + b) / 2 - Math.sqrt((a - b) * (a - b) + eps * eps) / 2;
      expect(lox[i]!).toBeCloseTo(smin, 12);
    }
    // and the midpoint stays the univocal commutative average
    const midx = getMeasurement('page.midpoint.projPar').extract(f);
    for (let i = 0; i < N_ITEMS; i++) expect(midx[i]!).toBeCloseTo((f[i * 4]! + f[i * 4 + 2]!) / 2, 12);
  });
});

describe('measurements: differentiable path matches plain path (one code path)', () => {
  it('extractValue(leaves).data ≈ extract(f) for every live measurement', () => {
    for (let s = 0; s < 10; s++) {
      const f = seedToFigure(s + 100);
      const leaves = leavesOf(f);
      for (const m of liveMeasurements()) {
        const plain = m.extract(f);
        const diff = m.extractValue(leaves);
        for (let i = 0; i < N_ITEMS; i++) {
          expect(diff[i]!.data, `${m.id}[${i}]`).toBeCloseTo(plain[i]!, 9);
        }
      }
    }
  });
});

describe('measurements: plain-English labels + unit classes (sorted census)', () => {
  it('page cells carry the canonical plain labels; frame cells are fr·-prefixed', () => {
    // Sorted vocabulary (CONCEPT §5 table; verified via scratch/probe_optim_repin.ts §D):
    // lo/hi labels name the SORTED channel value, |run|/|rise| are unsigned, tilt is axial.
    const expected: Record<string, string> = {
      'page.lo.projPar': 'left x',
      'page.hi.projPar': 'right x',
      'page.lo.projPerp': 'lower y',
      'page.hi.projPerp': 'upper y',
      'page.midpoint.projPar': 'mid x',
      'page.midpoint.projPerp': 'mid y',
      'page.displacement.projPar': '|run|',
      'page.displacement.projPerp': '|rise|',
      'page.displacement.magnitude': 'length',
      'page.displacement.angle': 'tilt',
      'frame.lo.projPar': 'fr·left x',
      'frame.lo.magnitude': 'fr·near dist',
      'frame.hi.magnitude': 'fr·far dist',
      'frame.midpoint.magnitude': 'fr·mid dist',
      'frame.midpoint.angle': 'fr·mid angle',
      'frame.displacement.magnitude': 'fr·length',
    };
    for (const [id, label] of Object.entries(expected)) {
      expect(getMeasurement(id).label, id).toBe(label);
    }
    // every live cell has a nonempty label with NO raw glyph tokens
    for (const m of liveMeasurements()) {
      expect(m.label.length).toBeGreaterThan(0);
      expect(m.label).not.toMatch(/projPar|projPerp|magnitude|displacement/);
    }
  });
  it('unitClass: angle readings are radians, all else page-unit lengths', () => {
    for (const m of liveMeasurements()) {
      expect(m.unitClass).toBe(m.reading === 'angle' ? 'angle' : 'length');
    }
  });
  it('angleKind: the displacement angle is AXIAL, the midpoint angle a plain bearing', () => {
    // The two are INCOMMENSURABLE as numbers (types.ts): eq-pairing and the angular reader-
    // resolution scales route by this field.
    expect(getMeasurement('page.displacement.angle').angleKind).toBe('axial');
    expect(getMeasurement('frame.displacement.angle').angleKind).toBe('axial');
    expect(getMeasurement('frame.midpoint.angle').angleKind).toBe('bearing');
    for (const m of liveMeasurements()) {
      expect(m.angleKind !== undefined).toBe(m.reading === 'angle');
    }
  });
});

describe('measurements: v2 distinct-carrier dedup (10 of 24 cells are exact duplicates under v1)', () => {
  const golden = (cfg: Config = config): ReturnType<typeof carriers> => carriers(cfg);

  it('default geometry (frame ∥ page at origin) dedupes 24 → 14 distinct carriers', () => {
    const all = golden();
    expect(all.length).toBe(14);
    // every registry cell is accounted for exactly once (canonical or alias)
    const seen = new Set<string>();
    for (const c of all) {
      seen.add(c.id);
      for (const a of c.aliases) {
        expect(seen.has(a)).toBe(false);
        seen.add(a);
      }
    }
    expect(seen.size).toBe(24);
  });

  it('merged point projections keep the MAX stamp (ratio via the frame) and the plain label', () => {
    const all = golden();
    const leftX = carrierFor('page.lo.projPar', all);
    expect(leftX.id).toBe('frame.lo.projPar'); // canonical = max-stamp member
    expect(leftX.stamp).toBe(ScaleType.Ratio); // upgraded from the page cell's interval
    expect(leftX.label).toBe('left x'); // unprefixed: a page cell reads the same vector
    expect(leftX.aliases).toEqual(['page.lo.projPar']);
  });

  it('displacement cells merge with the PAGE cell canonical (stamps tie); magnitude always merges', () => {
    const all = golden();
    const len = carrierFor('frame.displacement.magnitude', all);
    expect(len.id).toBe('page.displacement.magnitude');
    expect(len.label).toBe('length');
    expect(len.aliases).toEqual(['frame.displacement.magnitude']);
    const run = carrierFor('frame.displacement.projPar', all);
    expect(run.id).toBe('page.displacement.projPar');
    expect(run.label).toBe('|run|');
  });

  it('the dedup is STRUCTURAL: a rotated frame keeps only the magnitude merge (24 → 23)', () => {
    const rotated: Config = {
      ...config,
      frame: { ...config.frame, origin: [0, 0], direction: [Math.cos(0.6), Math.sin(0.6)] },
    };
    const all = golden(rotated);
    expect(all.length).toBe(23); // only |displacement| is direction-free
    expect(carrierFor('frame.displacement.magnitude', all).id).toBe('page.displacement.magnitude');
    // point projections now genuinely differ → both anchors present as distinct carriers
    expect(all.some((c) => c.id === 'page.lo.projPar' && c.aliases.length === 0)).toBe(true);
    expect(all.some((c) => c.id === 'frame.lo.projPar' && c.aliases.length === 0)).toBe(true);
  });

  it('a shifted frame (∥ page, origin ≠ 0) unmerges the point projections but not displacement', () => {
    const shifted: Config = { ...config, frame: { ...config.frame, origin: [10, 0] } };
    const all = golden(shifted);
    expect(all.length).toBe(24 - 4); // the 4 displacement merges survive; 6 point merges do not
    expect(all.some((c) => c.id === 'page.lo.projPar' && c.aliases.length === 0)).toBe(true);
  });

  it('an ANTI-parallel frame merges the displacement channels (axial rule CHANGE) but NOT point projections', () => {
    // Sorted census rule change (CONCEPT §5, recorded in registry.ts): |run|/|rise|/θ_ax are
    // unsigned/axial, so EITHER-SENSE parallelism merges them — an anti-parallel frame now keeps
    // all 4 displacement merges (24 → 20; pre-census this was magnitude-only, 26 → 25). The
    // point-class projections still NEGATE under a reversed sense (left x ↦ −right x — a
    // negation-swap between distinct carriers), so they stay split.
    const anti: Config = { ...config, frame: { origin: [0, 0], direction: [-1, 0] } };
    const all = golden(anti);
    expect(all.length).toBe(20);
    expect(carrierFor('frame.displacement.projPar', all).id).toBe('page.displacement.projPar');
    expect(carrierFor('frame.displacement.angle', all).id).toBe('page.displacement.angle');
    expect(all.some((c) => c.id === 'page.lo.projPar' && c.aliases.length === 0)).toBe(true);
    expect(all.some((c) => c.id === 'frame.lo.projPar' && c.aliases.length === 0)).toBe(true);
  });

  it('merged members are extensionally EQUAL on random figures (the merge is sound)', () => {
    const all = golden();
    for (const c of all) {
      for (const aliasId of c.aliases) {
        const alias = getMeasurement(aliasId);
        for (let s = 0; s < 5; s++) {
          const f = seedToFigure(s + 40);
          const a = c.measurement.extract(f);
          const b = alias.extract(f);
          for (let i = 0; i < N_ITEMS; i++) expect(a[i]!, `${c.id}≡${aliasId}[${i}]`).toBeCloseTo(b[i]!, 9);
        }
      }
    }
  });

  it('carrierFor resolves canonical ids AND aliases; unknown ids throw', () => {
    const all = golden();
    expect(carrierFor('page.displacement.magnitude', all).id).toBe('page.displacement.magnitude');
    expect(carrierFor('frame.hi.projPerp', all).id).toBe('frame.hi.projPerp');
    expect(() => carrierFor('page.nothing.here', all)).toThrow(/No distinct carrier/);
  });

  it('distinct census: 12 ratio + 2 cyclic under the default geometry; BOTH relations see all 14', () => {
    const all = golden();
    const byStamp: Record<string, number> = { ratio: 0, cyclic: 0, interval: 0, ordinal: 0 };
    for (const c of all) byStamp[c.stamp]!++;
    expect(byStamp[ScaleType.Ratio]).toBe(12); // 6 point projections + 3 point dists + |run|/|rise|/length
    expect(byStamp[ScaleType.Cyclic]).toBe(2); // tilt + fr·mid angle (endpoint bearings deferred)
    expect(byStamp[ScaleType.Interval]).toBe(0); // every page projection was upgraded by its frame twin
    // v2.2 (ratio ≤ cyclic restored): sales is commensurable with EVERY distinct carrier under the
    // default geometry — no reading is structurally blocked from any relation (user directive).
    expect(all.filter((c) => commensurability(ScaleType.Ratio, c.stamp)).length).toBe(14);
    expect(all.filter((c) => commensurability(ScaleType.Ordinal, c.stamp)).length).toBe(14);
  });
});

describe('measurements: carrier toggles (cfg.carriers.disabled — the exploration filter)', () => {
  // on top of the default list (the cross-selected ends start off), so the census stays 14
  const withOff = (extra: string[], base: Config = config, disabled = [...base.carriers.disabled, ...extra]): Config => ({
    ...base,
    carriers: { disabled },
  });

  it('nothing disabled: carriers() === allCarriers() — the filter is the identity', () => {
    const none: Config = { ...config, carriers: { disabled: [] } };
    expect(carriers(none).map((c) => c.id)).toEqual(allCarriers(none).map((c) => c.id));
    expect(carriers(none).length).toBe(18); // 14 + the four cross-selected ends
  });

  it('the default list switches off exactly the four cross-selected ends (the pre-2026-12-17 census)', () => {
    expect(allCarriers(config).length).toBe(18);
    const act = carriers(config);
    expect(act.length).toBe(14);
    expect(act.some((c) => /\.(loPar|hiPar|loPerp|hiPerp)\./.test(c.id))).toBe(false);
  });

  it('disabling a merged carrier by CANONICAL id removes it AND its aliases from the census', () => {
    const cfg = withOff(['page.displacement.magnitude']); // 'length' (alias frame.displacement.magnitude)
    const act = carriers(cfg);
    expect(act.length).toBe(13);
    // the disabled reading is gone in every form: canonical id, alias, carrierFor resolution
    expect(act.some((c) => c.id === 'page.displacement.magnitude')).toBe(false);
    expect(act.some((c) => c.aliases.includes('frame.displacement.magnitude'))).toBe(false);
    expect(() => carrierFor('page.displacement.magnitude', act)).toThrow(/No distinct carrier/);
    expect(() => carrierFor('frame.displacement.magnitude', act)).toThrow(/No distinct carrier/);
    // …and allCarriers still lists it (the toggle UI must be able to re-enable it)
    expect(allCarriers(cfg).some((c) => c.id === 'page.displacement.magnitude')).toBe(true);
  });

  it('disabling by a merged-away ALIAS id removes the same carrier (lenient resolution)', () => {
    const act = carriers(withOff(['frame.displacement.magnitude']));
    expect(act.length).toBe(13);
    expect(act.some((c) => c.id === 'page.displacement.magnitude')).toBe(false);
  });

  it('census math shrinks CONSISTENTLY: stamp buckets lose exactly the disabled members', () => {
    // mid x/y (ratio, canonical frame.midpoint.proj*) + tilt (cyclic) + |run|/|rise| (ratio)
    const cfg = withOff([
      'frame.midpoint.projPar',
      'frame.midpoint.projPerp',
      'page.displacement.angle',
      'page.displacement.projPar',
      'page.displacement.projPerp',
    ]);
    const act = carriers(cfg);
    expect(act.length).toBe(9);
    const byStamp: Record<string, number> = { ratio: 0, cyclic: 0, interval: 0, ordinal: 0 };
    for (const c of act) byStamp[c.stamp]!++;
    expect(byStamp[ScaleType.Ratio]).toBe(8); // 12 − mid x − mid y − |run| − |rise|
    expect(byStamp[ScaleType.Cyclic]).toBe(1); // 2 − tilt
  });

  it('unknown / stale ids in the disabled list are ignored harmlessly', () => {
    // 'page.start.magnitude' is a genuinely stale pre-census id (start left the part vocabulary)
    const act = carriers(withOff(['no.such.reading', 'page.start.magnitude']));
    expect(act.length).toBe(14);
  });

  it("FIXED-mode guard: a disabled id that is a configured fixedCarrier is IGNORED for that carrier", () => {
    const fixedCfg: Config = { ...config, scoring: 'fixed' };
    const cfg = withOff(
      [config.fixedCarriers.sales, config.fixedCarriers.order, 'page.displacement.angle'],
      fixedCfg,
    );
    const act = carriers(cfg);
    // both fixed carriers survive (sales = length; order = mid x resolves via its page alias)…
    expect(carrierFor(config.fixedCarriers.sales, act).id).toBe('page.displacement.magnitude');
    expect(carrierFor(config.fixedCarriers.order, act).id).toBe('frame.midpoint.projPar');
    // …while a NON-fixed disabled reading is still dropped (the guard is per-carrier, not global)
    expect(act.some((c) => c.id === 'page.displacement.angle')).toBe(false);
    expect(act.length).toBe(13);
    // in COMPREHENSIVE mode the same disable list really does drop the fixed ids (no guard)
    expect(carriers(withOff([config.fixedCarriers.sales, config.fixedCarriers.order])).length).toBe(12);
  });

  it('disabling EVERYTHING empties the census (guards downstream must cope — see score tests)', () => {
    const cfg = withOff(allCarriers(config).map((c) => c.id));
    expect(carriers(cfg)).toEqual([]);
  });

  it('canonicalDisabledIds: aliases resolve to canonical ids, garbage drops, duplicates collapse', () => {
    // alias → canonical (the strip keys chips by canonical id; without this a stored alias would
    // exclude a reading whose chip still renders "on")
    expect(canonicalDisabledIds(['frame.displacement.magnitude'])).toEqual([
      'page.displacement.magnitude',
    ]);
    // canonical passes through; alias+canonical of the SAME carrier collapse to one entry
    expect(
      canonicalDisabledIds(['page.displacement.magnitude', 'frame.displacement.magnitude']),
    ).toEqual(['page.displacement.magnitude']);
    // unknown/stale ids drop out entirely (they can never match a chip OR the census filter)
    expect(canonicalDisabledIds(['no.such.reading', 'frame.midpoint.angle'])).toEqual([
      'frame.midpoint.angle',
    ]);
    expect(canonicalDisabledIds([])).toEqual([]);
    // COHERENCE: the canonicalized set filters the census exactly like the raw lenient set
    const raw = ['frame.displacement.magnitude', 'no.such.reading', 'frame.midpoint.projPar'];
    expect(carriers(withOff(canonicalDisabledIds(raw))).map((c) => c.id)).toEqual(
      carriers(withOff(raw)).map((c) => c.id),
    );
  });
});

describe('measurements: cross-reading vectors are unconstructable (structural)', () => {
  it('each measurement fixes exactly one (anchor,part,reading); ids unique', () => {
    const seen = new Set<string>();
    for (const m of liveMeasurements()) {
      const key = `${m.anchor}.${m.part}.${m.reading}`;
      expect(m.id).toBe(key);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      // extract yields a homogeneous length-12 vector of ONE reading — no way to mix readings
      expect(m.extract(seedToFigure(1)).length).toBe(N_ITEMS);
    }
    expect(seen.size).toBe(LIVE_COUNT);
  });
});

describe('measurements: reading the ink exactly (epsSort override)', () => {
  // The system solver draws with epsSort = 0 (config systems.solver.drawEpsSort): lo/hi become the
  // TRUE min/max of the two endpoints and |run|/|rise| the true |·|; omitting it keeps the reader's
  // tie-blurred readings bit-for-bit (the score's path is untouched).
  const f = new Float64Array(48);
  for (let i = 0; i < 12; i++) f.set([3 * i - 10, 2 * i - 5, 3 * i - 10 + (i % 3) - 1, 2 * i + 20 * ((i % 4) - 1.5)], 4 * i);
  it('epsSort 0 gives the true min/max/|·|; omitted gives the reader readings unchanged', () => {
    const fr = frameFromConfig();
    const pg = pageFromConfig();
    const lowerY = getMeasurement('frame.lo.projPerp');
    const ex = lowerY.extract(f, fr, pg, 0);
    for (let i = 0; i < 12; i++) expect(ex[i]).toBe(Math.min(f[4 * i + 1]!, f[4 * i + 3]!));
    expect(Array.from(lowerY.extract(f, fr, pg, undefined))).toEqual(Array.from(lowerY.extract(f, fr, pg)));
    expect(Array.from(lowerY.extract(f, fr, pg, config.census.epsSort))).toEqual(Array.from(lowerY.extract(f, fr, pg)));
    const run = getMeasurement('page.displacement.projPar').extract(f, fr, pg, 0);
    for (let i = 0; i < 12; i++) expect(run[i]).toBeCloseTo(Math.abs(f[4 * i + 2]! - f[4 * i]!), 12);
  });
});
