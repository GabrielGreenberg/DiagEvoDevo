// scripts/variants.ts — `npm run variants [-- --top N --penalty X]`: rank every system in the
// database (database.json) under every combination of the Scoring panel's switches that changes the
// ranking, and print a markdown report: where the Bar chart lands in each variant, its margin, and
// what beats it. Pure recombination of the bundled raw terms (no drawing, no scoring), so it runs
// in seconds. Gabriel, 2026-12-11: "run variants on all the different score permutations (set the
// last two penalties to max)" — meaningless variation and off-page ink, at their panel maximum.
//
// Variants: extra matching readings (off / on / on, same ink counts once) × agreement (off / same
// ink / same number) × visible ruler (off / on) × uneven baselines (off / on at its default
// strength). Strengths not varied stay at their defaults.

import { config } from '../src/config';
import { BUILTIN_SYSTEMS } from '../src/core/systems/builtins';
import { bundleSystems, databaseCfg, isDatabaseBundle } from '../src/core/systems/database';
import { rank, structuralSignature } from '../src/core/systems/scoreDb';
import { loadBundledDatabase } from '../src/persistence/databaseBundle';
import { unpack } from '../src/persistence/scoreDb';
import { SCORING_OPTIONS, applyScoringValues, defaultScoringValues, type OptionValue } from '../src/scoringOptions';

declare const process: { argv: string[] };
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const b: unknown = await loadBundledDatabase();
if (!isDatabaseBundle(b)) throw new Error('no system database bundled (npm run database)');
const db = unpack(b.scores);
const systems = [...BUILTIN_SYSTEMS, ...bundleSystems(b, databaseCfg(config))];
const top = Number(arg('top') ?? 3);
const maxOf = (id: string): number => {
  const o = SCORING_OPTIONS.find((x) => x.id === id);
  if (!o || o.kind.type !== 'number') throw new Error(`no number option ${id}`);
  return o.kind.max;
};
const penalty = arg('penalty') !== undefined ? Number(arg('penalty')) : undefined;

const extra: [string, Record<string, OptionValue>][] = [
  ['off', { extraMatches: false }],
  ['on', { extraMatches: true, countLooks: false }],
  ['on, same ink once', { extraMatches: true, countLooks: true }],
];
const agree: [string, Record<string, OptionValue>][] = [
  ['off', { agreement: false }],
  ['same ink', { agreement: true, agreementKind: 'strong' }],
  ['same number', { agreement: true, agreementKind: 'weak' }],
];
const ruler: [string, Record<string, OptionValue>][] = [
  ['off', { visibleRuler: false }],
  ['on', { visibleRuler: true }],
];
const baseline: [string, Record<string, OptionValue>][] = [
  ['off', { constantBaseline: false }],
  ['on', { constantBaseline: true }],
];
const pen = {
  meaninglessVariation: true,
  meaninglessVariationStrength: penalty ?? maxOf('meaninglessVariationStrength'),
  onPage: true,
  onPageStrength: penalty ?? maxOf('onPageStrength'),
};

// enumerated systems share labels ("values → length · label order → lower y" names many): name
// them by their defining spec, which is unique
const name = (id: string): string => {
  const s = systems.find((x) => x.id === id);
  if (!s) return id;
  return id.startsWith('enum-') ? s.note.replace(/^Found by enumeration: /, '').replace(/\.$/, '') : s.name;
};
console.log(`# Database variants: ${systems.length.toLocaleString()} systems × ${b.seeds.length} datasets`);
console.log(`\nMeaningless variation and off-page ink at ${pen.meaninglessVariationStrength} and ${pen.onPageStrength}; every other strength at its default.\n`);
console.log(`| extra matches | agreement | ruler | uneven baselines | Bar chart rank | Bar chart mean | best other | its mean | bars − best other | wins (bars) | top ${top} |`);
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
let missingSetups = 0;
for (const [en, ev] of extra)
  for (const [an, av] of agree)
    for (const [rn, rv] of ruler)
      for (const [bn, bv] of baseline) {
        const values = { ...defaultScoringValues(), ...ev, ...av, ...rv, ...bv, ...pen };
        const cfg = databaseCfg(applyScoringValues(config, values));
        if (!db.setups[structuralSignature(cfg)]) {
          missingSetups++;
          console.log(`| ${en} | ${an} | ${rn} | ${bn} | (setup not in the database) |||||||`);
          continue;
        }
        const rows = rank(db, cfg, systems, b.seeds);
        const at = rows.findIndex((r) => r.systemId === 'bars');
        const bars = rows[at]!;
        const other = rows.find((r) => r.systemId !== 'bars')!;
        const tops = rows.slice(0, top).map((r) => `${name(r.systemId)} (${r.mean.toFixed(3)})`).join('; ');
        console.log(`| ${en} | ${an} | ${rn} | ${bn} | ${at + 1} | ${bars.mean.toFixed(3)} | ${name(other.systemId)} | ${other.mean.toFixed(3)} | ${(bars.mean - other.mean >= 0 ? '+' : '')}${(bars.mean - other.mean).toFixed(3)} | ${(100 * bars.winRate).toFixed(0)}% | ${tops} |`);
      }
if (missingSetups) console.log(`\n${missingSetups} variants need a setup the bundle lacks: rebuild it (npm run database).`);
