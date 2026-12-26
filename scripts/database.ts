// scripts/database.ts — build the SYSTEM DATABASE the Database tab ranks (core/systems/database.ts)
//
//   npm run enumerate -- --database --shard k/4 --out enum-k.json   (×4) every complete system over
//   npm run enumerate -- --merge enum-*.json --keep 100000 --out enum.json   the database readings
//   npm run database -- --enum enum.json --shard k/4 --out scores-k.json     (×4) draw each system on
//                                                                     every dataset, score it
//   npm run database -- --enum enum.json --merge scores-*.json --out src/core/systems/database.json
//                       (writes database.json and, beside it, database.scores.bin: the score
//                       columns, gzipped binary — persistence/databaseBundle.ts)
//   npm run database -- --enum enum.json --limit 20                   a quick timing sample
//   npm run database -- --from-bundle src/core/systems/database.json --shard k/4 --out scores-k.json
//                       (and --merge … with --from-bundle) rescore the bundle's own systems: no
//                       enumeration (a scoring change that alters every setup's signature)
//
// Each system is drawn once per dataset and scored under every distinct structural setup the
// Scoring panel's switches can reach (core/systems/database.ts structuralSetups — 6 today; every
// other switch is a linear weight). The built-in systems are scored in shard 0.
//   npm run database -- --families src/core/systems/database.json   (re)work out every bundled
//                                                                     system's family in place
//   --drawings-out FILE / --drawings-in FILE   save / reuse the drawings (a later scalar sweep then
//                                             only scores; drawings never depend on the setup)

import { readFileSync, writeFileSync } from 'node:fs';
import { config } from '../src/config';
import { BUILTIN_SYSTEMS } from '../src/core/systems/builtins';
import { bundleSystems, databaseCfg, databaseSeeds, scoreSystemsSteps, structuralSetups, systemFamily, type DatabaseBundle } from '../src/core/systems/database';
import type { EnumerationReport } from '../src/core/systems/enumerate';
import { emptyDb, type ScoreDbData } from '../src/core/systems/scoreDb';
import { bundleFiles, scoresFileOf } from '../src/persistence/databaseBundle';
import { exportScoreDb, importScoreDb } from '../src/persistence/scoreDb';

declare const process: { argv: string[]; stdout: { write(s: string): void }; exit(code: number): never };

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
// every bundled system's family (core/systems/families.ts), written into the bundle in place; the
// merge below does the same for a new bundle
const withFamilies = (b: Pick<DatabaseBundle, 'systems' | 'readings' | 'enumeration'>): void => {
  const live = bundleSystems(b, databaseCfg(config));
  b.systems.forEach((s, i) => (s.family = systemFamily(live[i]!, databaseCfg(config))));
  console.log(`${new Set(b.systems.map((s) => s.family!.key)).size} families, ${new Set(b.systems.map((s) => s.family!.variant)).size} x/y-twin classes over ${b.systems.length} systems`);
};
const famFile = arg('families');
if (famFile) {
  const b = JSON.parse(readFileSync(famFile, 'utf8')) as DatabaseBundle;
  withFamilies(b);
  writeFileSync(famFile, JSON.stringify(b));
  process.exit(0);
}
// --from-bundle FILE: rescore the systems an existing bundle holds (same templates, no
// enumeration) — for a scoring change that alters every setup's signature
const fromBundle = (f: string): EnumerationReport => {
  const b = JSON.parse(readFileSync(f, 'utf8')) as DatabaseBundle;
  const e = b.enumeration;
  return { dataSeed: e.dataSeed, readings: b.readings, specCount: e.specCount, specsTried: e.specCount, feasible: e.feasible, uncanonical: e.uncanonical, outOfSpace: e.outOfSpace ?? 0, systems: b.systems.map(({ family: _f, ...s }) => ({ ...s, total: 0 })) };
};
const enumFile = arg('enum');
const bundleFile = arg('from-bundle');
if (!enumFile && !bundleFile) throw new Error('--enum <merged enumeration report> (or --from-bundle <bundle>) is required');
const rep = enumFile ? (JSON.parse(readFileSync(enumFile, 'utf8')) as EnumerationReport) : fromBundle(bundleFile!);
const cfg = databaseCfg(config);
if (rep.readings.slice().sort().join() !== cfg.systems.database.readings.slice().sort().join())
  throw new Error('the enumeration was not run over the database readings (npm run enumerate -- --database)');
const seeds = databaseSeeds(cfg);
const setups = structuralSetups(config).map((x) => x.cfg);
const out = arg('out');

if (argv.includes('--merge')) {
  const files = argv.slice(argv.indexOf('--merge') + 1).filter((f, i, a) => !f.startsWith('--') && a[i - 1] !== '--out' && a[i - 1] !== '--enum' && a[i - 1] !== '--from-bundle');
  const db: ScoreDbData = emptyDb();
  for (const f of files) importScoreDb(db, readFileSync(f, 'utf8'));
  // systems the shards banned (a drawing left the figure space, config figureSpace) have no scores:
  // leave them out of the bundle
  const ids = bundleSystems({ systems: rep.systems, readings: rep.readings, enumeration: { dataSeed: rep.dataSeed, specCount: 0, feasible: 0, uncanonical: 0 } }, cfg).map((x) => x.id);
  const scored = (id: string): boolean => Object.values(db.setups).some((t) => !!t.entries[id]);
  const kept = rep.systems.filter((_, i) => scored(ids[i]!));
  console.log(`${rep.systems.length - kept.length} systems left out: a drawing on some dataset left the figure space`);
  const bundle: Omit<DatabaseBundle, 'scores'> = {
    version: 2,
    readings: rep.readings,
    seeds,
    enumeration: { dataSeed: rep.dataSeed, specCount: rep.specCount, feasible: rep.feasible, uncanonical: rep.uncanonical ?? 0, outOfSpace: rep.outOfSpace ?? 0 },
    // figures exactly as the shards drew from (the merged report's, already rounded to 1e-4): the app
    // redraws each system from this template, so it must be the one the scores were made from
    systems: kept.map(({ total: _t, ...s }) => s),
    createdAt: Date.now(),
  };
  withFamilies(bundle);
  if (out) {
    // two files: the JSON, and the score columns beside it (persistence/databaseBundle.ts)
    const files = await bundleFiles(bundle, db);
    writeFileSync(out, files.json);
    writeFileSync(scoresFileOf(out), files.scores);
  }
  const cells = Object.values(db.setups).map((t) => Object.keys(t.entries).length);
  console.log(`${bundle.systems.length} systems · ${seeds.length} datasets · setups ${cells.join(' / ')} systems scored`);
} else {
  const [k, n] = (arg('shard') ?? '0/1').split('/').map(Number);
  const limit = arg('limit') ? Number(arg('limit')) : Infinity;
  const all = bundleSystems({ systems: rep.systems, readings: rep.readings, enumeration: { dataSeed: rep.dataSeed, specCount: 0, feasible: 0, uncanonical: 0 } }, cfg);
  const mine = [...(k === 0 ? BUILTIN_SYSTEMS : []), ...all.filter((_, i) => i % (n ?? 1) === (k ?? 0))].slice(0, limit);
  console.log(`shard ${k}/${n}: ${mine.length} systems × ${seeds.length} datasets × ${setups.length} setups`);
  const db = emptyDb();
  const drawings = new Map<string, Float64Array>();
  const din = arg('drawings-in');
  if (din) for (const [k, v] of Object.entries(JSON.parse(readFileSync(din, 'utf8')) as Record<string, number[]>)) drawings.set(k, Float64Array.from(v));
  const banned: string[] = [];
  const g = scoreSystemsSteps(db, mine, seeds, setups, cfg, drawings, banned);
  const t0 = Date.now();
  let r = g.next();
  while (!r.done) {
    if (r.value.done % 200 === 0) {
      const el = (Date.now() - t0) / 1000;
      process.stdout.write(`${r.value.done}/${r.value.total} · ${el.toFixed(0)} s · eta ${((el / r.value.done) * (r.value.total - r.value.done)).toFixed(0)} s\n`);
    }
    r = g.next();
  }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s · ${banned.length} systems banned (a drawing left the figure space)${banned.length ? `: ${banned.filter((id) => !id.startsWith('enum-')).join(', ')}` : ''}`);
  if (out) writeFileSync(out, exportScoreDb(db));
  const dout = arg('drawings-out');
  if (dout) writeFileSync(dout, JSON.stringify(Object.fromEntries([...drawings].map(([k, f]) => [k, Array.from(f)]))));
}
