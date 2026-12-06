// src/optim/competition.ts
//
// COMPETITION (design doc §"Competition tab", user request 2026-12-04): run evolutions en masse and
// keep only the best. One COMPETITOR = one single-trajectory evolution (a Session with population 1
// and no restarts — the same optimizer, anneal and convergence rule as the Evolve tab, so a
// competitor's score means exactly what an Evolve trajectory's score means) from its own figure
// seed. The pool that runs competitors in parallel lives in the UI layer (Web Workers when the
// browser has them, inline slices otherwise); this file is the pure part both share:
//   • competitorSteps — a generator that advances one competitor and yields progress updates;
//   • TopN            — the keeper: the best N finished competitors by exact total, nothing else.

import type { Config } from '../config';
import { Session } from './session';
import { seedToDataSet } from '../core/data';
import { holdConstraints, type Constraint } from '../core/systems/constraints';

export interface CompetitorJob {
  id: number;
  figureSeed: number;
  dataSeed: number;
  maxSteps: number;
  cfg: Config;
  /** Evolve from this figure instead of the seeded one (Relax). */
  start?: number[];
  /** Hold these constraints after every step (the Sandbox's Relax with constraints on). Plain data,
   *  so a job stays serializable for workers. */
  constraints?: Constraint[];
}

export interface CompetitorUpdate {
  id: number;
  figureSeed: number;
  dataSeed: number;
  steps: number;
  /** Exact total of the competitor's current figure. */
  total: number;
  figure: number[];
  done: boolean;
}

/** The single-trajectory config a competitor runs under (population 1, no restarts, own cap). */
export function competitorCfg(cfg: Config, maxSteps: number): Config {
  return {
    ...cfg,
    evolve: { ...cfg.evolve, populationSize: 1, maxRestarts: 0 },
    converge: { ...cfg.converge, maxSteps: Math.max(1, Math.trunc(maxSteps)) },
  };
}

/**
 * Advance one competitor, yielding an update every `every` steps and a final `done` update as the
 * return value. Deterministic in (figureSeed, dataSeed, cfg, maxSteps).
 */
export function* competitorSteps(job: CompetitorJob, every = 50): Generator<CompetitorUpdate, CompetitorUpdate, void> {
  const cfg = competitorCfg(job.cfg, job.maxSteps);
  const cs = job.constraints;
  const data = cs?.length ? seedToDataSet(job.dataSeed, cfg) : null;
  const s = new Session(
    job.figureSeed,
    job.dataSeed,
    cfg,
    job.start ? Float64Array.from(job.start) : undefined,
    cs?.length && data ? { project: (f) => holdConstraints(cs, f, data, cfg, cfg.systems.constraints.iterations).figure } : {},
  );
  const snapshot = (done: boolean): CompetitorUpdate => {
    const r = s.result();
    return {
      id: job.id,
      figureSeed: job.figureSeed,
      dataSeed: job.dataSeed,
      steps: s.steps,
      total: r.score.total,
      figure: Array.from(r.figure),
      done,
    };
  };
  let k = 0;
  while (s.status !== 'done') {
    s.step();
    if (++k % every === 0) yield snapshot(false);
  }
  return snapshot(true);
}

export interface CompetitionEntry {
  figureSeed: number;
  dataSeed: number;
  total: number;
  steps: number;
  figure: number[];
}

/** Keeps the best `n` entries by total (descending; ties keep the earlier arrival). Non-finite
 *  totals are refused — a NaN must never displace a real result. */
export class TopN {
  private list: CompetitionEntry[];
  constructor(
    readonly n: number,
    initial: readonly CompetitionEntry[] = [],
  ) {
    this.list = [];
    for (const e of initial) this.offer(e);
  }

  /** Offer a finished competitor; returns true iff it was kept. */
  offer(e: CompetitionEntry): boolean {
    if (!Number.isFinite(e.total) || this.n <= 0) return false;
    if (this.list.length >= this.n && e.total <= this.list[this.list.length - 1]!.total) return false;
    let i = this.list.findIndex((x) => e.total > x.total);
    if (i < 0) i = this.list.length;
    this.list.splice(i, 0, e);
    if (this.list.length > this.n) this.list.length = this.n;
    return true;
  }

  /** Lowest kept total, or −∞ while there is room. */
  get floor(): number {
    return this.list.length < this.n ? -Infinity : this.list[this.list.length - 1]!.total;
  }

  entries(): readonly CompetitionEntry[] {
    return this.list;
  }
}
