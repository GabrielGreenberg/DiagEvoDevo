// src/optim/hopSession.ts
//
// Basin hopping behind the SESSION API (W2-GUI, 2026-07-13; GUI-reproducibility principle): the
// same Chain the headless workflow drains (basinhop.ts) driven from requestAnimationFrame, so
// the discovery that produced the certified bar chart is WATCHABLE and RECREATABLE in the app.
//
// Mapping onto the sessionApi contract (ui/sessionApi.ts):
//   • slot        = one independent chain (config.basinhop.chains). Slot 0's chain starts from
//                   the figure seed's canonical figure (the displayed seed is in the search,
//                   like session.ts); the rest from fresh random figures off the same seeded rng.
//   • running trajectory = the chain's CURRENT quench (its figure animates as L-BFGS iterates;
//                   steps = the quench's own iteration count).
//   • endpoint    = every COMPLETED quench (one per hop): the gallery accumulates each basin the
//                   chain visited. status 'plateaued' ⇔ the quench certified stationarity
//                   (‖∇S‖∞ ≤ gradTol), 'capped' ⇔ it hit the iteration cap / stalled.
//                   kind 'initial' for a chain's first quench, 'restart-mutant' for hop
//                   proposals (they are literally mutations of the chain state).
//   • step()      = one L-BFGS iteration per ACTIVE chain (finished chains skipped).
//   • setMaxSteps = the LIVE per-quench iteration cap (chain.quenchMaxIter).
//   • setPlateauRelEps = the LIVE stationarity tolerance gradTol (hop mode's "convergence
//                   strictness" — smaller = stricter, same directionality as the plateau eps).
//   • status 'done' ⇔ every chain has spent its hop budget.
//
// NO annealing anywhere: quench-never-remelt is the W2 design (the objective is the final one
// from the first iteration). Reproducibility: all randomness flows through populationRng(seed).

import { config, type Config } from '../config';
import type { DataSet } from '../core/data';
import { seedToDataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { cloneFigure, seedToFigure } from '../core/figure';
import { frameFromConfig, pageFromConfig } from '../core/frame';
import { scoreExact, type Breakdown } from '../core/score';
import type { Rng } from '../core/rng';
import { Chain } from './basinhop';
import { scoreGradFn, scoreSmoothFn } from './diagnose';
import { figureMoves } from './moves';
import { populationRng, randomFigure } from './evolve';
import type { SessionResult } from './session';
import type {
  BestView,
  SessionApi,
  SessionStatus,
  TrajectoryKind,
  TrajectoryStatus,
  TrajectoryView,
} from '../ui/sessionApi';

interface FrozenView {
  id: number;
  slot: number;
  figure: Figure;
  status: TrajectoryStatus;
  steps: number;
  kind: TrajectoryKind;
  exact: Breakdown | null; // lazy
}

export class HopSession implements SessionApi {
  readonly figureSeed: number;
  readonly dataSeed: number;
  readonly data: DataSet;
  readonly cfg: Config;

  steps = 0;

  private readonly chains: Chain[];
  private readonly chainIds: number[] = []; // current quench's trajectory id, per chain
  private readonly chainKinds: TrajectoryKind[] = [];
  private readonly endpoints: FrozenView[] = [];
  private nextId = 0;
  private readonly frame: ReturnType<typeof frameFromConfig>;
  private readonly page: ReturnType<typeof pageFromConfig>;
  private readonly liveExact = new Map<number, { atIters: number; breakdown: Breakdown }>();
  private readonly rng: Rng;

  constructor(figureSeed: number, dataSeed: number, cfg: Config = config) {
    this.figureSeed = figureSeed;
    this.dataSeed = dataSeed;
    this.cfg = cfg;
    this.data = seedToDataSet(dataSeed, cfg);
    this.frame = frameFromConfig(cfg);
    this.page = pageFromConfig(cfg);
    this.rng = populationRng(figureSeed);
    const smooth = scoreSmoothFn(this.data, cfg);
    const grad = scoreGradFn(this.data, cfg);
    const moves = figureMoves(cfg);
    const starts: Figure[] = [seedToFigure(figureSeed, cfg)];
    for (let k = 1; k < cfg.basinhop.chains; k++) starts.push(randomFigure(this.rng, cfg));
    // Thread the SESSION's snapshotted cfg into every chain (the modularity contract): Chain's
    // own defaults read the GLOBAL config, which would silently ignore session overrides
    // (caught by the shallow-config contract tests timing out at full depth).
    this.chains = starts.map(
      (x0) =>
        new Chain(smooth, grad, x0, moves, this.rng, {
          hops: cfg.basinhop.hops,
          tHop: cfg.basinhop.tHop,
          quench: { maxIter: cfg.basinhop.quenchMaxIter },
        }),
    );
    for (let k = 0; k < this.chains.length; k++) {
      this.chainIds.push(this.nextId++);
      this.chainKinds.push('initial');
    }
  }

  get status(): SessionStatus {
    return this.chains.every((c) => c.done) ? 'done' : 'running';
  }

  /** One L-BFGS iteration per ACTIVE chain; completed quenches freeze as gallery endpoints. */
  step(): void {
    if (this.status === 'done') return;
    for (let k = 0; k < this.chains.length; k++) {
      const chain = this.chains[k]!;
      if (chain.done) continue;
      const ev = chain.stepIteration();
      if (!ev) continue;
      this.endpoints.push({
        id: this.chainIds[k]!,
        slot: k,
        figure: cloneFigure(ev.quenchedX),
        status: ev.quenchConverged ? 'plateaued' : 'capped',
        steps: ev.quenchIters,
        kind: this.chainKinds[k]!,
        exact: null,
      });
      this.liveExact.delete(this.chainIds[k]!);
      if (!chain.done) {
        // The chain has already started its next proposal: give it a fresh identity.
        this.chainIds[k] = this.nextId++;
        this.chainKinds[k] = 'restart-mutant';
      }
      // A done chain's slot keeps its LAST endpoint's id — the slot view IS that endpoint, so
      // sticky selection and detail(id) resolve without a phantom identity.
    }
    this.steps += 1;
  }

  trajectories(): TrajectoryView[] {
    return this.chains.map((chain, k) => this.liveView(chain, k));
  }

  allTrajectories(): TrajectoryView[] {
    const live = this.chains
      .map((chain, k) => (chain.done ? null : this.liveView(chain, k)))
      .filter((v): v is TrajectoryView => v !== null);
    return [...this.endpoints.map((e) => this.frozenView(e)), ...live].sort((a, b) => a.id - b.id);
  }

  detail(id: number): BestView | null {
    const e = this.endpoints.find((v) => v.id === id);
    if (e) return { figure: e.figure, breakdown: this.exactOfFrozen(e) };
    const k = this.chainIds.indexOf(id);
    if (k < 0 || this.chains[k]!.done) return null;
    const fig = this.chains[k]!.currentX;
    return { figure: fig, breakdown: this.exactOfLive(id, this.chains[k]!) };
  }

  best(): BestView {
    let bestView: BestView | null = null;
    let bestTotal = -Infinity;
    for (const e of this.endpoints) {
      const b = this.exactOfFrozen(e);
      if (b.total > bestTotal) {
        bestTotal = b.total;
        bestView = { figure: e.figure, breakdown: b };
      }
    }
    for (let k = 0; k < this.chains.length; k++) {
      const chain = this.chains[k]!;
      if (chain.done) continue;
      const b = this.exactOfLive(this.chainIds[k]!, chain);
      if (b.total > bestTotal) {
        bestTotal = b.total;
        bestView = { figure: chain.currentX, breakdown: b };
      }
    }
    // slots are never empty: before any endpoint exists the first live chain is the best
    return bestView!;
  }

  breakdown(): Breakdown {
    return this.best().breakdown;
  }

  /** In hop mode the GUI's "max steps" is the LIVE per-quench L-BFGS iteration cap. */
  setMaxSteps(n: number): void {
    const cap = Math.max(1, Math.trunc(n));
    for (const c of this.chains) c.quenchMaxIter = cap;
  }

  /** In hop mode the GUI's "plateau eps" is the LIVE stationarity tolerance ‖∇S‖∞ ≤ x. */
  setPlateauRelEps(x: number): void {
    if (!Number.isFinite(x) || x <= 0) return;
    for (const c of this.chains) c.gradTol = x;
  }

  run(maxBatch = Infinity): void {
    let n = 0;
    while (this.status !== 'done' && n < maxBatch) {
      this.step();
      n += 1;
    }
  }

  result(id?: number): SessionResult {
    const view = (id !== undefined ? this.detail(id) : null) ?? this.best();
    const topCarriers: Record<string, string> = {};
    for (const rel of view.breakdown.relations) topCarriers[rel.key] = rel.carriers[0]?.id ?? '';
    const bestIsCapped =
      this.endpoints.length > 0 &&
      this.endpoints.reduce((a, b) => (this.exactOfFrozen(a).total >= this.exactOfFrozen(b).total ? a : b))
        .status === 'capped';
    return {
      figureSeed: this.figureSeed,
      dataSeed: this.dataSeed,
      figure: cloneFigure(view.figure),
      data: this.data,
      topCarriers,
      score: view.breakdown,
      converged: this.status === 'done',
      convergedByCap: bestIsCapped,
      steps: this.steps,
      configSnapshot: JSON.parse(JSON.stringify(this.cfg)) as Config,
    };
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private liveView(chain: Chain, k: number): TrajectoryView {
    const id = this.chainIds[k]!;
    // A done chain's slot view IS its last endpoint (same id — see step()).
    if (chain.done) {
      const e = this.endpoints.find((v) => v.id === id)!;
      return this.frozenView(e);
    }
    return {
      id,
      slot: k,
      figure: chain.currentX,
      exactTotal: this.exactOfLive(id, chain).total,
      status: 'running',
      steps: chain.currentQuenchIters,
      kind: this.chainKinds[k]!,
    };
  }

  private frozenView(e: FrozenView): TrajectoryView {
    return {
      id: e.id,
      slot: e.slot,
      figure: e.figure,
      exactTotal: this.exactOfFrozen(e).total,
      status: e.status,
      steps: e.steps,
      kind: e.kind,
    };
  }

  private exactOfFrozen(e: FrozenView): Breakdown {
    if (!e.exact) e.exact = scoreExact(e.figure, this.data, this.cfg, this.frame, this.page);
    return e.exact;
  }

  private exactOfLive(id: number, chain: Chain): Breakdown {
    // Throttled: re-score the LIVE quench at most every 8 iterations — per-frame exact scoring
    // on the strong tape starves the renderer (frozen endpoints are always scored exactly).
    const iters = chain.done ? -1 : Math.floor(chain.currentQuenchIters / 8) * 8;
    const hit = this.liveExact.get(id);
    if (hit && hit.atIters === iters) return hit.breakdown;
    const fig = chain.done ? chain.x : chain.currentX;
    const breakdown = scoreExact(fig, this.data, this.cfg, this.frame, this.page);
    this.liveExact.set(id, { atIters: iters, breakdown });
    return breakdown;
  }
}

export function createHopSession(figureSeed: number, dataSeed: number, cfg: Config = config): HopSession {
  return new HopSession(figureSeed, dataSeed, cfg);
}
