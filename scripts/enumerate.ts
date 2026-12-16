// scripts/enumerate.ts — enumerate every complete system over the readings switched on
//
//   npm run enumerate -- --shard 0/4 --out enum-0.json     one shard of the spec list
//   npm run enumerate -- --merge enum-*.json --out all.json merge shard reports (keeps the best
//                                                           config.systems.enumerate.keep; --keep N)
//   npm run enumerate -- --database ...                     over the system database's readings
//                                                           (config systems.database.readings);
//                                                           scripts/database.ts turns the merged
//                                                           report into the Database tab's bundle.
//   npm run enumerate -- --limit 200                        a quick sample (prints the top systems)
//
// The same generator the Systems tab runs (core/systems/enumerate.ts; CLAUDE.md principle II).
// Shards are deterministic (spec index mod N), so N processes cover the plan exactly once.

import { readFileSync, writeFileSync } from 'node:fs';
import { config } from '../src/config';
import { seedToDataSet } from '../src/core/data';
import { databaseCfg } from '../src/core/systems/database';
import { compactReport, enumerateSteps, enumerationPlan, mergeReports, type EnumerationReport } from '../src/core/systems/enumerate';

declare const process: { argv: string[]; stdout: { write(s: string): void } };

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const out = arg('out');
// --database: enumerate over the system database's readings (config systems.database.readings)
const cfg = argv.includes('--database') ? databaseCfg(config) : config;
const print = (rep: EnumerationReport): void => {
  console.log(`specs ${rep.specsTried}/${rep.specCount} · feasible ${rep.feasible} · no canonical drawing ${rep.uncanonical ?? 0} (only with negative coordinates: ${rep.outOfSpace ?? 0}) · distinct systems ${rep.systems.length}`);
  for (const s of rep.systems.slice(0, 25)) console.log(`${s.total.toFixed(3)}  ×${s.specs}  ${s.label}`);
};

if (argv.includes('--merge')) {
  const keep = Number(arg('keep') ?? config.systems.enumerate.keep);
  const files = argv.slice(argv.indexOf('--merge') + 1).filter((f, i, a) => !f.startsWith('--') && a[i - 1] !== '--out' && a[i - 1] !== '--keep');
  const rep = mergeReports(files.map((f) => JSON.parse(readFileSync(f, 'utf8')) as EnumerationReport), cfg);
  if (out) writeFileSync(out, JSON.stringify(compactReport(rep, keep)));
  print(rep);
} else {
  const [k, n] = (arg('shard') ?? '0/1').split('/').map(Number);
  const limit = arg('limit') ? Number(arg('limit')) : undefined;
  const plan = enumerationPlan(cfg);
  console.log(`readings ${plan.readings.length} · independent 4-sets ${plan.sets.length} · specs ${plan.specCount}`);
  const g = enumerateSteps(cfg, seedToDataSet(config.seeds.data), { shard: k ?? 0, of: n ?? 1, ...(limit ? { limit } : {}) });
  const t0 = Date.now();
  let r = g.next();
  while (!r.done) {
    if (r.value.done % 500 === 0) {
      const el = (Date.now() - t0) / 1000;
      process.stdout.write(`${r.value.done}/${r.value.total} · ${el.toFixed(0)} s · eta ${((el / r.value.done) * (r.value.total - r.value.done)).toFixed(0)} s\n`);
    }
    r = g.next();
  }
  const keep = arg('keep');
  if (out) writeFileSync(out, JSON.stringify(keep ? compactReport(r.value, Number(keep)) : r.value));
  print(r.value);
}
