// scripts/basinhop.ts
//
// W2 basin-hopping workflow (Principle II): run perturb-quench-Metropolis chains from random
// figures and report whether the structured moves (kick / swap / flip) reach basins the pure
// multi-start session cannot. The reference line is the quenched saturated golden under the SAME
// per-quench budget — the inflation asymptote (PROGRESS 2026-07-13) makes unequal-budget score
// comparisons dishonest, so every number in this report ran the same quenchMaxIter.
//
// Run: npm run basinhop [-- --seeds 1,2,3 --data 1 --hops 60 --quench-iters 300 --thop 0.02]

import { config, type Config } from '../src/config';
import { seedToDataSet } from '../src/core/data';
import { saturatedGoldenBarChart } from '../src/core/fixtures';
import { basinHopFigure } from '../src/optim/basinhop';
import { scoreExactFn, scoreGradFn, scoreSmoothFn } from '../src/optim/diagnose';
import { lbfgsMaximize } from '../src/optim/lbfgs';
import { randomFigure, populationRng } from '../src/optim/evolve';

declare const process: { argv: string[] };
const argv = process.argv.slice(2);
const argOf = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const SEEDS = (argOf('seeds') ?? '1,2,3').split(',').map(Number);
const DATA_SEED = Number(argOf('data') ?? 1);
const HOPS = Number(argOf('hops') ?? config.basinhop.hops);
const QUENCH_ITERS = Number(argOf('quench-iters') ?? config.basinhop.quenchMaxIter);
const T_HOP = Number(argOf('thop') ?? config.basinhop.tHop);

const cfg: Config = {
  ...config,
  basinhop: { ...config.basinhop, hops: HOPS, quenchMaxIter: QUENCH_ITERS, tHop: T_HOP },
};
const data = seedToDataSet(DATA_SEED, cfg);
const exact = scoreExactFn(data, cfg);
const f3 = (x: number): string => x.toFixed(3);

console.log(
  `\n=== basinhop: seeds [${SEEDS.join(',')}], data ${DATA_SEED}, hops=${HOPS}, ` +
    `quenchIters=${QUENCH_ITERS}, tHop=${T_HOP}, moves k/s/f=${cfg.basinhop.moves.kick.weight}/` +
    `${cfg.basinhop.moves.swap.weight}/${cfg.basinhop.moves.flip.weight} ===`,
);

// Reference: the golden basin under the SAME quench budget.
const goldenQ = lbfgsMaximize(
  scoreSmoothFn(data, cfg),
  scoreGradFn(data, cfg),
  saturatedGoldenBarChart(data),
  { maxIter: QUENCH_ITERS },
);
console.log(
  `reference: quenched saturated golden  smooth=${f3(goldenQ.score)}  exact=${f3(exact(goldenQ.x))}` +
    `  (${goldenQ.iters} iters${goldenQ.converged ? ', stationary' : ''})`,
);

const t0 = performance.now();
for (const seed of SEEDS) {
  const rng = populationRng(seed);
  const start = randomFigure(rng, cfg);
  const r = basinHopFigure(start, data, rng, cfg);
  const byMove: Record<string, { n: number; acc: number }> = {};
  for (const rec of r.records) {
    byMove[rec.move] ??= { n: 0, acc: 0 };
    byMove[rec.move]!.n += 1;
    if (rec.accepted) byMove[rec.move]!.acc += 1;
  }
  const moveStr = Object.entries(byMove)
    .map(([m, s]) => `${m} ${s.acc}/${s.n}`)
    .join(' · ');
  console.log(
    `seed ${String(seed).padStart(2)}: best smooth=${f3(r.bestScore)}  exact=${f3(exact(r.bestX))}  ` +
      `accepts ${r.accepts}/${HOPS} (${moveStr})  quenchIters ${r.quenchIters}` +
      `  ${r.bestScore >= goldenQ.score ? '≥ GOLDEN' : `Δgolden ${f3(r.bestScore - goldenQ.score)}`}`,
  );
}
console.log(`wall ${(performance.now() - t0) / 1000 | 0}s\n`);
