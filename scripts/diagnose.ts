// scripts/diagnose.ts
//
// W1 endpoint-certification workflow (Principle II; optimizer plan 2026-07-12). Answers, with
// measurements instead of impressions, the three questions that decide where optimizer work goes:
//
//   1. WHAT are the frozen endpoints? Each is classified at the final objective:
//      non-stationary (the plateau detector stopped a live climb — a termination failure),
//      saddle (stationary but escapable — negative-curvature escape exists), or
//      maximum (a genuine local optimum up to the score's invariances — true multimodality).
//   2. Is the GOLDEN a stable attractor? Quench from the golden fixtures: a fixture that loses
//      (or gains) score under its own objective's descent is a scoring/benchmark problem, not a
//      search problem. The saturated golden is the fair benchmark (fixtures.ts, 2026-07-12).
//   3. Are endpoints separated from the golden by BARRIERS? Straight-line probes endpoint→golden:
//      monotone ⇒ premature termination; a dip ⇒ genuine inter-basin wall (move-set work, W2).
//
// Run: npm run diagnose [-- --seeds 1,2,3 --data 1 --top 4 --max-steps 1500 --restarts 8
//                           --quench-steps 3000 --no-probes]
// Runs under config.ts defaults — GUI-session toggles (readings, match bonus) are session state,
// so reproduce them here via config edits if a reduced objective is the condition under test.

import { config, type Config } from '../src/config';
import { seedToDataSet } from '../src/core/data';
import { loudGoldenBarChart, saturatedGoldenBarChart } from '../src/core/fixtures';
import type { Figure } from '../src/core/figure';
import { createSession } from '../src/optim/session';
import {
  classifyStationarity,
  lineProbe,
  quench,
  scoreGradFn,
  scoreSmoothFn,
  type StationarityReport,
} from '../src/optim/diagnose';

// ── args ──────────────────────────────────────────────────────────────────────
// vite-node runs outside the DOM tsconfig (same pattern as accept.ts): declare the one process
// member this workflow needs instead of widening the whole build.
declare const process: { argv: string[] };
const argv = process.argv.slice(2);
const argOf = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const SEEDS = (argOf('seeds') ?? '1,2,3,4,5,6').split(',').map(Number);
const DATA_SEED = Number(argOf('data') ?? 1);
const TOP = Number(argOf('top') ?? 4);
const MAX_STEPS = Number(argOf('max-steps') ?? config.converge.maxSteps);
const RESTARTS = Number(argOf('restarts') ?? config.evolve.maxRestarts);
const QUENCH_STEPS = Number(argOf('quench-steps') ?? config.diagnose.quench.maxSteps);
const PROBES = !argv.includes('--no-probes');

const cfg: Config = {
  ...config,
  converge: { ...config.converge, maxSteps: MAX_STEPS },
  evolve: { ...config.evolve, maxRestarts: RESTARTS },
  diagnose: {
    ...config.diagnose,
    quench: { ...config.diagnose.quench, maxSteps: QUENCH_STEPS },
  },
};

const data = seedToDataSet(DATA_SEED, cfg);
const gradFn = scoreGradFn(data, cfg);
const smoothFn = scoreSmoothFn(data, cfg);

const f3 = (x: number): string => x.toFixed(3);
const e1 = (x: number): string => x.toExponential(1);
const verdictTag = (r: StationarityReport): string =>
  r.verdict === 'non-stationary'
    ? 'NONSTAT'
    : r.verdict === 'saddle'
      ? `SADDLE(${r.nEscape}↑)`
      : `MAX(${r.nFlat}flat)`;

console.log(
  `\n=== diagnose: seeds [${SEEDS.join(',')}], data ${DATA_SEED}, scoring=${cfg.scoring}, ` +
    `coincidence=${cfg.bonuses.coincidence.mode}/${cfg.bonuses.coincidence.weight}, ` +
    `matchBonus=${cfg.aggregation.matchBonus}, disabled readings=${cfg.carriers.disabled.length} ===`,
);
console.log(
  `session: maxSteps=${MAX_STEPS}/trajectory, restarts=${RESTARTS} · quench: ≤${QUENCH_STEPS} steps @ lr ${cfg.diagnose.quench.lr}`,
);

// ── 2. golden stability audit ────────────────────────────────────────────────
console.log('\n── golden stability (is the benchmark an attractor of its own objective?) ──');
const goldens: { name: string; fig: Figure }[] = [
  { name: 'golden (loud, s≈0.93)', fig: loudGoldenBarChart(data) },
  { name: 'golden (saturated)', fig: saturatedGoldenBarChart(data) },
];
for (const g of goldens) {
  const cls = classifyStationarity(gradFn, g.fig, cfg.diagnose);
  const q = quench(g.fig, data, cfg);
  console.log(
    `${g.name.padEnd(24)} exact=${f3(q.exactBefore)} → quenched=${f3(q.exactAfter)} ` +
      `(Δ=${(q.exactAfter - q.exactBefore >= 0 ? '+' : '') + f3(q.exactAfter - q.exactBefore)}, ` +
      `drift=${q.drift.toFixed(1)}pu, ${q.steps} steps${q.byCap ? ', CAP' : ''}) · ` +
      `${verdictTag(cls)} ‖∇‖∞=${e1(cls.gradNormInf)}`,
  );
}
const saturatedQuenched = quench(saturatedGoldenBarChart(data), data, cfg);

// ── 1. endpoint classification per seed ──────────────────────────────────────
interface EndpointRow {
  seed: number;
  id: number;
  exact: number;
  cls: StationarityReport;
  quenchGain: number;
  quenchedExact: number;
  drift: number;
  qSteps: number;
  figure: Figure;
  quenchedFigure: Figure;
}
const rows: EndpointRow[] = [];
const t0 = performance.now();

for (const seed of SEEDS) {
  const session = createSession(seed, DATA_SEED, cfg);
  session.run();
  const endpoints = session
    .allTrajectories()
    .filter((t) => t.status !== 'running')
    .sort((a, b) => b.exactTotal - a.exactTotal)
    .slice(0, TOP);
  console.log(`\n── seed ${seed}: ${endpoints.length} top endpoints (of ${session.allTrajectories().length}) ──`);
  console.log('  id  exact   verdict        ‖∇‖∞     quench→   Δexact    drift  steps');
  for (const ep of endpoints) {
    const cls = classifyStationarity(gradFn, ep.figure, cfg.diagnose);
    const q = quench(ep.figure, data, cfg);
    rows.push({
      seed,
      id: ep.id,
      exact: ep.exactTotal,
      cls,
      quenchGain: q.exactAfter - q.exactBefore,
      quenchedExact: q.exactAfter,
      drift: q.drift,
      qSteps: q.steps,
      figure: ep.figure,
      quenchedFigure: q.figure,
    });
    console.log(
      `  ${String(ep.id).padStart(2)}  ${f3(ep.exactTotal).padStart(6)}  ${verdictTag(cls).padEnd(13)} ` +
        `${e1(cls.gradNormInf).padStart(8)}  ${f3(q.exactAfter).padStart(7)}  ` +
        `${((q.exactAfter - q.exactBefore >= 0 ? '+' : '') + f3(q.exactAfter - q.exactBefore)).padStart(7)}  ` +
        `${q.drift.toFixed(1).padStart(6)}  ${String(q.steps).padStart(5)}${q.byCap ? ' CAP' : ''}`,
    );
  }
}

// ── 3. line probes: best (quenched) endpoint per seed → saturated golden ─────
if (PROBES) {
  console.log('\n── line probes: quenched best endpoint → quenched saturated golden (smooth objective) ──');
  console.log('  seed  S(endpoint)  S(golden)  barrier   dip      monotone?');
  for (const seed of SEEDS) {
    const best = rows
      .filter((r) => r.seed === seed)
      .sort((a, b) => b.quenchedExact - a.quenchedExact)[0];
    if (!best) continue;
    const probe = lineProbe(smoothFn, best.quenchedFigure, saturatedQuenched.figure, cfg.diagnose.probeSamples);
    console.log(
      `  ${String(seed).padStart(4)}  ${f3(probe.scores[0]!).padStart(11)}  ${f3(probe.scores[probe.scores.length - 1]!).padStart(9)}  ` +
        `${f3(probe.barrier).padStart(7)}  ${f3(probe.dip).padStart(7)}  ${probe.monotone ? 'yes — premature stop' : 'no — genuine basin wall'}`,
    );
  }
}

// ── summary ───────────────────────────────────────────────────────────────────
const wall = (performance.now() - t0) / 1000;
const counts = { 'non-stationary': 0, saddle: 0, maximum: 0 };
for (const r of rows) counts[r.cls.verdict]++;
const gains = rows.map((r) => r.quenchGain);
const meanGain = gains.reduce((a, b) => a + b, 0) / (gains.length || 1);
const beatGolden = rows.filter((r) => r.quenchedExact >= saturatedQuenched.exactAfter).length;
console.log('\n── summary ──');
console.log(
  `endpoints: ${rows.length} · verdicts: ${counts['non-stationary']} non-stationary / ` +
    `${counts.saddle} saddle / ${counts.maximum} maximum`,
);
console.log(
  `quench gain: mean ${(meanGain >= 0 ? '+' : '') + f3(meanGain)}, max ${(Math.max(...gains, 0) >= 0 ? '+' : '') + f3(Math.max(...gains, 0))} ` +
    `· endpoints ≥ quenched saturated golden (${f3(saturatedQuenched.exactAfter)}): ${beatGolden}/${rows.length}`,
);
console.log(`exact best overall: ${f3(Math.max(...rows.map((r) => r.quenchedExact)))} · wall ${wall.toFixed(1)}s\n`);
