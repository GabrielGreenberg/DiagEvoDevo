// scripts/probe_orientation_artifact.ts
//
// STEP-0 DIAGNOSTIC PROBE for the orientation-neutral census
// (handoffs/2026-07-16-orientation-neutral-census-design.md §6, Step 0).
//
// Every segment is stored as an ordered (start, end) pair, but the drawn mark is an UNORIENTED
// stroke of ink: swapping the stored endpoints of any subset of segments is ink-identical. The
// certified score reads the labels (`start x`, `end y`, signed rise/run, endpoint bearings…), so
// ink-identical relabelings can score differently — a score-visible, reader-invisible distinction.
// This probe MEASURES that artifact before any scoring change (Principle II; registered user
// method preference: diagnose first). It changes NO scoring code and touches NO src files.
//
// Per figure (page/saturated/loud goldens, the headline champion, random seeds):
//   1. score the stored labeling (scoreExact under the certified objective),
//   2. score K random label-subset relabelings (seeded mulberry32 — deterministic),
//   3. report stored / min / max / spread / spread-as-%-of-stored / mean |Δ|,
//   4. attribute the single WORST relabeling to Breakdown leaves (carrier q / salience / rungs,
//      coincidence pairs, penalties) — which readings move,
//   5. probe the FULL relabeling (all 12 segments swapped) separately: the census contains both
//      members of each start/end pair and the rungs are direction-symmetric, so the design note
//      predicts Δ ≈ 0 for the global swap — report the exact delta.
//
// Run: npx vite-node scripts/probe_orientation_artifact.ts [--k=128]

import { config, type Config, N_ITEMS } from '../src/config';
import { seedToDataSet, type DataSet } from '../src/core/data';
import { cloneFigure, seedToFigure, segBase, type Figure } from '../src/core/figure';
import { frameFromConfig, pageFromConfig } from '../src/core/frame';
import {
  loudGoldenBarChart,
  pageGoldenBarChart,
  saturatedGoldenBarChart,
  wellSeparatedData,
} from '../src/core/fixtures';
import { mulberry32, type Rng } from '../src/core/rng';
import { scoreExact, type Breakdown } from '../src/core/score';

// vite-node runs on Node, but the project deliberately compiles without @types/node (browser lib
// only) — declare the process member this probe needs instead of widening the whole build (the
// accept.ts pattern), and reach node:fs through a computed specifier so tsc (which has no Node
// module types) types the dynamic import as `any` while Node resolves it normally at runtime.
declare const process: { argv: string[] };
const FS_MODULE = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ FS_MODULE)) as {
  readFileSync(path: string, encoding: 'utf8'): string;
};

const kArg = process.argv.find((a) => a.startsWith('--k='));
const K = kArg ? Number(kArg.slice('--k='.length)) : 64; // random label-subsets per figure

// ── THE CERTIFIED OBJECTIVE (accept.ts:80) ────────────────────────────────────────
// offPageInk is already promoted to 0.5 in config.ts; spread it explicitly anyway so this probe
// DOCUMENTS the objective it measured, independent of future config edits.
const CFG: Config = { ...config, penalties: { ...config.penalties, offPageInk: 0.5 } };
const frame = frameFromConfig(CFG);
const page = pageFromConfig(CFG);

// ── the relabel op: swap the stored endpoints of the masked segments ──────────────
// Pure storage relabel — (sx,sy) ↔ (ex,ey) per masked segment — the ink is IDENTICAL.
const FULL_MASK = (1 << N_ITEMS) - 1; // 0xFFF: all 12 segments swapped (the global relabel)

function relabel(f: Figure, mask: number): Figure {
  const g = cloneFigure(f);
  for (let i = 0; i < N_ITEMS; i++) {
    if ((mask >>> i) & 1) {
      const b = segBase(i);
      const sx = g[b]!;
      const sy = g[b + 1]!;
      g[b] = g[b + 2]!;
      g[b + 1] = g[b + 3]!;
      g[b + 2] = sx;
      g[b + 3] = sy;
    }
  }
  return g;
}

/** A uniformly random NON-EMPTY label subset (mask 0 is the identity — trivially Δ = 0). */
function randMask(rng: Rng): number {
  let m = 0;
  while (m === 0) m = Math.floor(rng() * (FULL_MASK + 1));
  return m;
}

function popcount(m: number): number {
  let c = 0;
  for (let i = 0; i < N_ITEMS; i++) c += (m >>> i) & 1;
  return c;
}

// ── Breakdown leaf flattening (for the worst-scramble attribution) ─────────────────
// Every leaf the design note names: relations[].carriers[].{q, salience, rungs[].f},
// bonuses.coincidence / relationCoin / pairs, penalties[]. Top-level aggregates (total, reward,
// penalty) are summarized separately, not mixed into the leaf ranking.
function flattenLeaves(b: Breakdown): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of b.relations) {
    m.set(`${r.key} · aggregated`, r.aggregated);
    for (const c of r.carriers) {
      const p = `${r.key} · ${c.label}`;
      m.set(`${p} · q`, c.q);
      m.set(`${p} · salience`, c.salience);
      for (const rung of c.rungs) m.set(`${p} · F_${rung.name}`, rung.f);
    }
  }
  m.set('bonus · coincidence (weighted)', b.bonuses.coincidence);
  for (const rc of b.bonuses.relationCoin) m.set(`bonus · relationCoin(${rc.key})`, rc.value);
  // Pairs are display-truncated (top ≤ 4 per relation, contribution > 0.01); a pair missing from
  // one side of the diff is treated as contribution 0 — honest for "which pairs moved".
  for (const p of b.bonuses.pairs)
    m.set(`bonus pair [${p.key}] ${p.aLabel} ≡ ${p.bLabel}`, p.contribution);
  for (const p of b.penalties) m.set(`penalty · ${p.name} (weighted)`, p.weighted);
  return m;
}

interface LeafDelta {
  label: string;
  from: number;
  to: number;
  delta: number;
}

function leafDeltas(stored: Breakdown, other: Breakdown): LeafDelta[] {
  const a = flattenLeaves(stored);
  const b = flattenLeaves(other);
  const keys = new Set([...a.keys(), ...b.keys()]);
  const rows: LeafDelta[] = [];
  for (const k of keys) {
    const va = a.get(k) ?? 0;
    const vb = b.get(k) ?? 0;
    if (va !== vb) rows.push({ label: k, from: va, to: vb, delta: vb - va });
  }
  rows.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return rows;
}

// ── per-figure probe ───────────────────────────────────────────────────────────────
interface ProbeResult {
  name: string;
  stored: number;
  min: number; // over the K relabelings AND the stored labeling
  max: number;
  spread: number; // max − min
  spreadPct: number; // spread / |stored| · 100
  meanAbs: number; // mean |total(relabeled) − total(stored)| over the K samples
  storedB: Breakdown;
  worst: { mask: number; total: number; delta: number; breakdown: Breakdown };
  full: {
    total: number;
    delta: number;
    dReward: number;
    dPenalty: number;
    dBonus: number;
    breakdown: Breakdown;
  };
}

function probeFigure(name: string, figure: Figure, data: DataSet, seed: number): ProbeResult {
  const storedB = scoreExact(figure, data, CFG, frame, page);
  const stored = storedB.total;
  const rng = mulberry32(seed >>> 0);
  let min = stored;
  let max = stored;
  let sumAbs = 0;
  let worst: ProbeResult['worst'] | null = null;
  for (let k = 0; k < K; k++) {
    const mask = randMask(rng);
    const b = scoreExact(relabel(figure, mask), data, CFG, frame, page);
    const t = b.total;
    if (t < min) min = t;
    if (t > max) max = t;
    const d = t - stored;
    sumAbs += Math.abs(d);
    if (worst === null || Math.abs(d) > Math.abs(worst.delta))
      worst = { mask, total: t, delta: d, breakdown: b };
  }
  const fullB = scoreExact(relabel(figure, FULL_MASK), data, CFG, frame, page);
  const spread = max - min;
  return {
    name,
    stored,
    min,
    max,
    spread,
    spreadPct: (spread / Math.abs(stored)) * 100,
    meanAbs: sumAbs / K,
    storedB,
    worst: worst!,
    full: {
      total: fullB.total,
      delta: fullB.total - stored,
      dReward: fullB.reward - storedB.reward,
      dPenalty: fullB.penalty - storedB.penalty,
      dBonus: fullB.bonuses.coincidence - storedB.bonuses.coincidence,
      breakdown: fullB,
    },
  };
}

// ── figures under probe ────────────────────────────────────────────────────────────
// scratch/ lives ONLY in the main checkout (worktrees do not carry it) — absolute path on purpose.
const CHAMPION_PATH = '/Users/gabriel/Programming/DiagEvoDevo/scratch/headline_champion.json';

function loadChampion(): Figure | null {
  try {
    const parsed = JSON.parse(readFileSync(CHAMPION_PATH, 'utf8')) as { figure: number[] };
    return Float64Array.from(parsed.figure);
  } catch {
    return null;
  }
}

const fixtureData = wellSeparatedData(); // the acceptance-gate dataset (accept.ts)
const sessionData = seedToDataSet(1, CFG); // data seed 1 — sessions + the headline champion

const figures: { name: string; figure: Figure; data: DataSet }[] = [
  { name: 'page golden (+1)', figure: pageGoldenBarChart(fixtureData, CFG, 1), data: fixtureData },
  { name: 'page golden (-1)', figure: pageGoldenBarChart(fixtureData, CFG, -1), data: fixtureData },
  { name: 'saturated golden', figure: saturatedGoldenBarChart(fixtureData), data: fixtureData },
  { name: 'loud golden', figure: loudGoldenBarChart(fixtureData), data: fixtureData },
];
const champion = loadChampion();
if (champion) figures.push({ name: 'headline champion', figure: champion, data: sessionData });
else console.log(`WARNING: cannot read ${CHAMPION_PATH} — champion row skipped\n`);
for (const s of [1, 2, 3, 4, 5, 6, 7, 8])
  figures.push({ name: `random seed ${s}`, figure: seedToFigure(s, CFG), data: sessionData });

// ── run + report ───────────────────────────────────────────────────────────────────
const f6 = (x: number): string => x.toFixed(6);
const PROBE_SEED_BASE = 20260716; // per-figure rng seed = BASE + 1000·row (deterministic)

console.log('STEP-0 PROBE — orientation artifact (ink-identical start/end relabelings)');
console.log(
  `objective: certified default (coincidence ${CFG.bonuses.coincidence.mode}/${CFG.bonuses.coincidence.weight}, ` +
    `offPageInk ${CFG.penalties.offPageInk})  K = ${K} random non-empty label subsets per figure`,
);
console.log(
  'goldens scored on wellSeparatedData(); champion + random seeds on data seed 1 (headline pairing)\n',
);

const results = figures.map((f, i) =>
  probeFigure(f.name, f.figure, f.data, PROBE_SEED_BASE + 1000 * i),
);

const W = [20, 12, 12, 12, 11, 9, 11] as const;
const row = (cells: string[]): string =>
  cells.map((c, i) => (i === 0 ? c.padEnd(W[0]) : c.padStart(W[i as 1]))).join('  ');
console.log(row(['figure', 'stored', 'min', 'max', 'spread', 'spread%', 'mean|Δ|']));
for (const r of results)
  console.log(
    row([
      r.name,
      f6(r.stored),
      f6(r.min),
      f6(r.max),
      f6(r.spread),
      r.spreadPct.toFixed(1),
      f6(r.meanAbs),
    ]),
  );

console.log('\nGLOBAL SWAP (all 12 segments relabeled at once) — design note predicts Δ ≈ 0:');
for (const r of results) {
  const d = r.full.delta;
  const exact = d === 0 ? '0 (bit-exact)' : String(d);
  console.log(
    `  ${r.name.padEnd(20)} Δtotal = ${exact.padEnd(25)} ` +
      `(Δreward ${String(r.full.dReward)}, Δpenalty ${String(r.full.dPenalty)}, Δcoin ${String(r.full.dBonus)})`,
  );
}

// Attribution for any non-≈0 global-swap row. Caveat: under the GLOBAL swap the start/end carrier
// PAIRS exchange roles (start x reads the old end x cell, …), so per-carrier-id leaf deltas show
// the exchange itself; the informative rows are the ones with no swapped twin (coincidence pairs
// against SIGNED displacement carriers, tilt shifted by π, …).
console.log('\nGLOBAL-SWAP LEAF ATTRIBUTION (rows with |Δtotal| > 1e-6; leaf deltas by carrier id):');
for (const r of results) {
  if (Math.abs(r.full.delta) <= 1e-6) continue;
  console.log(`\n── ${r.name}: Δtotal ${String(r.full.delta)}`);
  const all = leafDeltas(r.storedB, r.full.breakdown);
  for (const l of all.slice(0, 8))
    console.log(
      `   Δ ${l.delta >= 0 ? '+' : ''}${f6(l.delta)}  ${l.label.padEnd(52)} ${f6(l.from)} → ${f6(l.to)}`,
    );
  // The residual usually lives in the coincidence term (pairs have no swapped twin when one member
  // is a SIGNED displacement carrier) — show the bonus rows explicitly.
  const bonus = all.filter((l) => l.label.startsWith('bonus'));
  if (bonus.length > 0) console.log('   coincidence rows:');
  for (const l of bonus.slice(0, 8))
    console.log(
      `   Δ ${l.delta >= 0 ? '+' : ''}${f6(l.delta)}  ${l.label.padEnd(52)} ${f6(l.from)} → ${f6(l.to)}`,
    );
}

console.log('\nWORST-SCRAMBLE LEAF ATTRIBUTION (top |Δ| Breakdown leaves per figure):');
for (const r of results) {
  const n = popcount(r.worst.mask);
  console.log(
    `\n── ${r.name}: mask 0b${r.worst.mask.toString(2).padStart(N_ITEMS, '0')} ` +
      `(${n}/12 swapped)  total ${f6(r.stored)} → ${f6(r.worst.total)}  Δ ${f6(r.worst.delta)}`,
  );
  const b = r.worst.breakdown;
  console.log(
    `   Δreward ${f6(b.reward - r.storedB.reward)}  Δpenalty ${f6(b.penalty - r.storedB.penalty)}  ` +
      `Δcoin ${f6(b.bonuses.coincidence - r.storedB.bonuses.coincidence)}`,
  );
  for (const l of leafDeltas(r.storedB, b).slice(0, 6))
    console.log(
      `   Δ ${l.delta >= 0 ? '+' : ''}${f6(l.delta)}  ${l.label.padEnd(44)} ${f6(l.from)} → ${f6(l.to)}`,
    );
}
