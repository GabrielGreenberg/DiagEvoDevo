// scripts/census.ts — `npm run census [-- --datasets N --baseline ID --enumerated K [--from FILE]]`
//
// The system census from the command line (CLAUDE.md principle II: a repeatable workflow). Scores
// every built-in system across N random datasets under the config defaults and prints the ranking,
// the readings that separate the baseline from most rivals, and the per-rival term gaps — the same
// generator the Systems tab runs (core/systems/census.ts). With --enumerated K the best K systems of
// the enumeration (the bundled full run, or --from a merged report) join the built-ins, as the same
// library definitions the Systems tab's "Add to Systems" makes.

import { config } from '../src/config';
import { readFileSync } from 'node:fs';
import { BUILTIN_SYSTEMS } from '../src/core/systems/builtins';
import { systemFromDefinition } from '../src/core/systems/define';
import { foundDefinition } from '../src/core/systems/enumerate';
import bundled from '../src/core/systems/enumerated.json';
import { isEnumerationReport } from '../src/persistence/enumeration';
import { runCensus, defaultSeeds, distinctiveReadings } from '../src/core/systems/census';

declare const process: { argv: string[] };

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const n = Number(arg('datasets') ?? config.systems.censusDatasets);
const baselineId = arg('baseline') ?? 'bars';

const k = Number(arg('enumerated') ?? 0);
const from = arg('from');
const enumRep: unknown = from ? JSON.parse(readFileSync(from, 'utf8')) : bundled;
if (k > 0 && !isEnumerationReport(enumRep)) throw new Error('census: not an enumeration report');
const found = k > 0 && isEnumerationReport(enumRep) ? enumRep.systems.slice(0, k).map((f) => systemFromDefinition(foundDefinition(f, enumRep, config, 0))) : [];

const t0 = Date.now();
const rep = runCensus({ systems: [...BUILTIN_SYSTEMS, ...found], baselineId, dataSeeds: defaultSeeds(n), cfg: config });
const f = (x: number): string => (x >= 0 ? ' ' : '') + x.toFixed(3);

console.log(`# System census — ${rep.datasets} datasets, baseline "${baselineId}" (${((Date.now() - t0) / 1000).toFixed(1)} s)\n`);
console.log('## Ranking\n');
console.log('| system | mean total | sd | wins | mean rank |\n|---|---|---|---|---|');
for (const r of rep.ranking)
  console.log(`| ${r.name} | ${r.mean.toFixed(3)} | ${r.sd.toFixed(3)} | ${(100 * r.winRate).toFixed(0)}% | ${r.meanRank.toFixed(2)} |`);
console.log('\n## Readings that separate the baseline from most rivals (q gap ≥ 0.1)\n');
console.log('| reading | rivals beaten | mean q gap |\n|---|---|---|');
for (const d of distinctiveReadings(rep)) console.log(`| ${d.label} | ${d.rivals}/${rep.separation.length} | ${f(d.meanGap)} |`);
console.log('\n## Term gaps, baseline − rival (positive = baseline gains)\n');
const keys = [...new Set(rep.separation.flatMap((s) => s.terms.map((t) => t.key)))];
const labels = new Map(rep.separation.flatMap((s) => s.terms.map((t) => [t.key, t.label] as const)));
console.log(`| rival | total | ${keys.map((k) => labels.get(k)).join(' | ')} |\n|---|---|${keys.map(() => '---').join('|')}|`);
for (const s of rep.separation)
  console.log(`| ${s.name} | ${f(s.totalGap)} | ${keys.map((k) => f(s.terms.find((t) => t.key === k)?.gap ?? 0)).join(' | ')} |`);
