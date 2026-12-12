// scripts/database.ts — build the SYSTEM DATABASE the Database tab ranks (core/systems/database.ts)
//
//   npm run enumerate -- --database --shard k/4 --out enum-k.json   (×4) every complete system over
//   npm run enumerate -- --merge enum-*.json --keep 100000 --out enum.json   the database readings
//   npm run database -- --enum enum.json --shard k/4 --out scores-k.json     (×4) draw each system on
//                                                                     every dataset, score it
//   npm run database -- --enum enum.json --merge scores-*.json --out src/core/systems/database.json
//   npm run database -- --enum enum.json --limit 20                   a quick timing sample
//
// Each system is drawn once per dataset and scored under the Default and Neutral setups (the
// built-in weight sets' structural setups). The built-in systems are scored in shard 0.

import { readFileSync, writeFileSync } from 'node:fs';
import { config } from '../src/config';
import { BUILTIN_SYSTEMS } from '../src/core/systems/builtins';
import { bundleSystems, databaseCfg, databaseSeeds, scoreSystemsSteps, type DatabaseBundle } from '../src/core/systems/database';
import type { EnumerationReport } from '../src/core/systems/enumerate';
import { emptyDb, type ScoreDbData } from '../src/core/systems/scoreDb';
import { exportScoreDb, importScoreDb, pack } from '../src/persistence/scoreDb';
import { SCORING_PRESETS, applyScoringValues } from '../src/scoringOptions';

declare const process: { argv: string[]; stdout: { write(s: string): void } };

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const enumFile = arg('enum');
if (!enumFile) throw new Error('--enum <merged enumeration report> is required');
const rep = JSON.parse(readFileSync(enumFile, 'utf8')) as EnumerationReport;
const cfg = databaseCfg(config);
if (rep.readings.slice().sort().join() !== cfg.systems.database.readings.slice().sort().join())
  throw new Error('the enumeration was not run over the database readings (npm run enumerate -- --database)');
const seeds = databaseSeeds(cfg);
const setups = SCORING_PRESETS.map((p) => applyScoringValues(cfg, p.values));
const out = arg('out');

if (argv.includes('--merge')) {
  const files = argv.slice(argv.indexOf('--merge') + 1).filter((f, i, a) => !f.startsWith('--') && a[i - 1] !== '--out' && a[i - 1] !== '--enum');
  const db: ScoreDbData = emptyDb();
  for (const f of files) importScoreDb(db, readFileSync(f, 'utf8'));
  const bundle: DatabaseBundle = {
    version: 1,
    readings: rep.readings,
    seeds,
    enumeration: { dataSeed: rep.dataSeed, specCount: rep.specCount, feasible: rep.feasible },
    // figures exactly as the shards drew from (the merged report's, already rounded to 1e-4): the app
    // redraws each system from this template, so it must be the one the scores were made from
    systems: rep.systems.map(({ total: _t, ...s }) => s),
    scores: pack(db, 6),
    createdAt: Date.now(),
  };
  if (out) writeFileSync(out, JSON.stringify(bundle));
  const cells = Object.values(db.setups).map((t) => Object.keys(t.entries).length);
  console.log(`${bundle.systems.length} systems · ${seeds.length} datasets · setups ${cells.join(' / ')} systems scored`);
} else {
  const [k, n] = (arg('shard') ?? '0/1').split('/').map(Number);
  const limit = arg('limit') ? Number(arg('limit')) : Infinity;
  const all = bundleSystems({ systems: rep.systems, readings: rep.readings, enumeration: { dataSeed: rep.dataSeed, specCount: 0, feasible: 0 } }, cfg);
  const mine = [...(k === 0 ? BUILTIN_SYSTEMS : []), ...all.filter((_, i) => i % (n ?? 1) === (k ?? 0))].slice(0, limit);
  console.log(`shard ${k}/${n}: ${mine.length} systems × ${seeds.length} datasets × ${setups.length} setups`);
  const db = emptyDb();
  const g = scoreSystemsSteps(db, mine, seeds, setups, cfg);
  const t0 = Date.now();
  let r = g.next();
  while (!r.done) {
    if (r.value.done % 200 === 0) {
      const el = (Date.now() - t0) / 1000;
      process.stdout.write(`${r.value.done}/${r.value.total} · ${el.toFixed(0)} s · eta ${((el / r.value.done) * (r.value.total - r.value.done)).toFixed(0)} s\n`);
    }
    r = g.next();
  }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (out) writeFileSync(out, exportScoreDb(db));
}
