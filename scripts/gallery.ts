// scripts/gallery.ts — `npm run gallery`: judge every counterexample claim under the Default
// scoring (or a named preset) and print the verdicts and diagnoses. The same judgement the Gallery
// tab shows and gallery.test.ts gates on `npm run check`, as a repeatable workflow.
//
//   npm run gallery                    all repo claims under Default
//   npm run gallery -- --preset neutral
//   npm run gallery -- --file my.json  claims exported from the Gallery tab

import { readFileSync } from 'node:fs';
import { config, N_PARAMS } from '../src/config';
import { CLAIM_TEXT, evaluateEntry, isGalleryEntry, tuningMoves, type GalleryEntry } from '../src/core/gallery/gallery';
import repo from '../src/core/gallery/entries.json';
import { getSystem } from '../src/core/systems/builtins';
import { LINEAR_KEYS } from '../src/core/systems/scoreDb';
import { SCORING_PRESETS, applyScoringValues } from '../src/scoringOptions';
import { boundsOf, learnableWeights } from '../src/weightSets';

declare const process: { argv: string[] };

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const presetId = arg('preset');
const preset = presetId ? SCORING_PRESETS.find((p) => p.id === presetId) : undefined;
if (presetId && !preset) throw new Error(`unknown preset ${presetId}: ${SCORING_PRESETS.map((p) => p.id).join(', ')}`);
const cfg = preset ? applyScoringValues(config, preset.values) : config;
const file = arg('file');
const raw = (file ? JSON.parse(readFileSync(file, 'utf8')) : repo) as unknown[];
const entries = raw.filter((e): e is GalleryEntry => isGalleryEntry(e, N_PARAMS));
if (entries.length < raw.length) console.warn(`skipped ${raw.length - entries.length} malformed entr${raw.length - entries.length === 1 ? 'y' : 'ies'}`);
const bounds = boundsOf(learnableWeights(LINEAR_KEYS));
const keys = Object.keys(bounds);

console.log(`Gallery under ${preset?.label ?? 'Default'}: ${entries.length} claims\n`);
for (const e of entries) {
  const v = evaluateEntry(e, cfg, bounds);
  const ref = getSystem(e.reference)?.name ?? e.reference;
  const flag = v.holds ? 'HOLDS ' : 'FAILS ';
  const was = e.status === 'holds' ? '' : '  (recorded as a known violation)';
  console.log(`${flag} ${e.name} — ${CLAIM_TEXT[e.claim](ref)}${was}`);
  console.log(`       ${v.total.toFixed(3)} vs ${v.refTotal.toFixed(3)}  gap ${v.gap >= 0 ? '+' : ''}${v.gap.toFixed(3)}  seed ${e.dataSeed}`);
  if (v.diagnosis.kind === 'tuning') {
    const moves = tuningMoves(v.diagnosis.weights, cfg, keys);
    console.log(`       tuning: ${moves.map((m) => `${m.key} ${m.from.toPrecision(2)} → ${m.to.toPrecision(2)}`).join(', ') || 'a tiny change'}`);
  } else if (v.diagnosis.kind === 'missing-term') console.log('       missing term: no bonus/penalty weights in their ranges make it hold');
}
