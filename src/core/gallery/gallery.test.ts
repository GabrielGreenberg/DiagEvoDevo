// The counterexample gallery as a regression gate (core/gallery/gallery.ts + entries.json).
//
// Contract with `npm run check`:
//   • every repo entry is well formed;
//   • an entry recorded as HOLDING must still hold under the Default scoring — if a change to the
//     math breaks it, this file fails the build;
//   • an entry recorded as a KNOWN VIOLATION is reported (console.info), never failed; if one now
//     holds, that is reported too, so its status can be promoted.
//
// Invariants attacked:
//   • CLAIMS — the bar chart against itself: "same" holds, "below" (strict) fails, "atLeast" holds.
//   • DIAGNOSIS — a "tuning" diagnosis is exact: applying its weights makes the claim hold; a weight
//     change that cannot help (spread bars vs bars) is diagnosed as a missing term.
//   • RECORDING — makeEntry's status is what evaluateEntry says now; malformed entries are refused.

import { describe, it, expect } from 'vitest';
import { config, N_PARAMS } from '../../config';
import { seedToDataSet } from '../data';
import { getSystem } from '../systems/builtins';
import { LINEAR_KEYS, withLinearWeights } from '../systems/scoreDb';
import { boundsOf, learnableWeights } from '../../weightSets';
import { claimHolds, evaluateEntry, isGalleryEntry, makeEntry, type GalleryEntry } from './gallery';
import repo from './entries.json';

const bounds = boundsOf(learnableWeights(LINEAR_KEYS));
const entries = repo as unknown[];

describe('gallery: the repo file', () => {
  it('every entry is well formed and ids are unique', () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) expect(isGalleryEntry(e, N_PARAMS)).toBe(true);
    const ids = (entries as GalleryEntry[]).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('claims recorded as holding still hold; known violations are reported, not failed', () => {
    for (const e of entries as GalleryEntry[]) {
      const v = evaluateEntry(e, config, bounds);
      const line = `${e.name}: ${v.total.toFixed(3)} vs ${v.refTotal.toFixed(3)} (${e.claim}) — ${v.diagnosis.kind}`;
      if (e.status === 'holds') expect(v.holds, `claim broke: ${line}`).toBe(true);
      else if (v.holds) console.info(`[gallery] known violation now holds — promote it: ${line}`);
      else console.info(`[gallery] known violation: ${line}`);
    }
  }, 60_000);
});

describe('gallery: claims and diagnosis', () => {
  const data = seedToDataSet(config.seeds.data);
  const bars = getSystem('bars')!.realize(data, config);
  const self = (claim: GalleryEntry['claim']): GalleryEntry => ({
    id: 'x',
    name: 'bars',
    note: '',
    figure: Array.from(bars),
    dataSeed: data.seed,
    claim,
    reference: 'bars',
    status: 'holds',
    createdAt: 0,
  });

  it('the bar chart against itself: same holds, below fails, atLeast holds', () => {
    expect(evaluateEntry(self('same'), config).holds).toBe(true);
    expect(evaluateEntry(self('atLeast'), config).holds).toBe(true);
    const below = evaluateEntry(self('below'), config);
    expect(below.holds).toBe(false);
    expect(Math.abs(below.gap)).toBeLessThan(1e-9);
    expect(claimHolds('same', config.systems.gallery.sameTolerance * 1.01, config)).toBe(false);
    const { noise } = config.systems.gallery;
    expect(claimHolds('below', -noise / 2, config)).toBe(false); // a numerical tie is not a win
    expect(claimHolds('below', -noise * 2, config)).toBe(true);
    expect(claimHolds('atLeast', -noise / 2, config)).toBe(true);
    expect(claimHolds('atLeast', -noise * 2, config)).toBe(false);
  });

  it('a tuning diagnosis is exact: its weights make the claim hold', () => {
    // Run on the GRADED visibility gate (salience.sharpness = 1), where the centered-bars claim
    // still fails and needs tuning; under the default threshold every tuning case already holds.
    // Also on the per-reading meaningless variation (before 2026-12-20): under 'surplus' the claims
    // hold without tuning, and the diagnosis needs a failing claim to be exercised.
    const cfg = { ...config, salience: { ...config.salience, sharpness: 1 }, dataInk: { ...config.dataInk, definition: 'perReading' as const } };
    let tuned = 0;
    for (const e of entries as GalleryEntry[]) {
      const v = evaluateEntry({ ...e, status: 'known-violation' }, cfg, bounds);
      if (v.diagnosis.kind !== 'tuning') continue;
      tuned++;
      const again = evaluateEntry(e, withLinearWeights(cfg, v.diagnosis.weights));
      // margin 0 learning: the claim holds at the boundary, up to the solver's slack
      expect(again.holds || Math.abs(again.gap) < 1e-4).toBe(true);
    }
    expect(tuned).toBeGreaterThan(0);
  }, 60_000);

  it('spread bars vs bars needs a term the weights do not have', () => {
    const spread = (entries as GalleryEntry[]).find((e) => e.claim === 'same');
    expect(spread).toBeDefined();
    const v = evaluateEntry(spread!, config, bounds);
    expect(v.holds).toBe(false);
    expect(v.diagnosis.kind).toBe('missing-term');
  }, 60_000);

  it('makeEntry records what the claim does now; malformed entries are refused', () => {
    const e = makeEntry(bars, data.seed, 'below', '  ', 'n', config);
    expect(e.status).toBe('known-violation');
    expect(e.name).toBe('Untitled counterexample');
    expect(makeEntry(bars, data.seed, 'same', 'x', '', config).status).toBe('holds');
    expect(isGalleryEntry(e, N_PARAMS)).toBe(true);
    expect(isGalleryEntry({ ...e, figure: e.figure.slice(1) }, N_PARAMS)).toBe(false);
    expect(isGalleryEntry({ ...e, figure: [...e.figure.slice(1), NaN] }, N_PARAMS)).toBe(false);
    expect(isGalleryEntry({ ...e, claim: 'beats' }, N_PARAMS)).toBe(false);
    expect(isGalleryEntry({ ...e, status: 'maybe' }, N_PARAMS)).toBe(false);
    expect(isGalleryEntry(null, N_PARAMS)).toBe(false);
  });
});
