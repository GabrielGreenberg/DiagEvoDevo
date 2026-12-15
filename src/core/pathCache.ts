// src/core/pathCache.ts
//
// The per-eval SHARED measurement-path machinery (look-based scoring, 2026-07-20; moved out of
// score.ts by the 2026-12-04 bonus-registry refactor). ONE MeasurementPaths instance + ONE
// per-unordered-pair overlap cache per evaluation, shared by EVERY consumer — the strong
// coincidence bonus, the 'looks' aggregation weights, and the inked-fraction bonus ("the
// equality earns once" made literal in the plumbing).
//
// Constructed LAZILY: at the certified defaults (unit 'carriers', inkedFraction weight 0) the
// ONLY caller is the strong coincidence bonus, which calls ensure() at exactly the historical
// construction point — bit-exact tape order, zero new nodes (lookAggregation.test.ts §6.1).

import type { Value } from './autograd/engine';
import { config, type Config } from '../config';
import type { Figure } from './figure';
import type { Page, PositedFrame } from './frame';
import type { Carrier } from './measurements/registry';
import {
  inkGateOf,
  MeasurementPathsValue,
  MeasurementPathsExact,
  strongOverlap,
  strongOverlapN,
} from './measurements/paths';

/** Unordered-pair cache key: pair quantities (eq, overlap) depend only on the carrier pair,
 *  never on the relation (sales' candidate pairs are a subset of order's). */
export function pairKey(a: Carrier, b: Carrier): string {
  return a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
}

export class PathCacheValue {
  private paths: MeasurementPathsValue | null = null;
  private gate: Value[] | null = null;
  private weights: Value[] | null = null;
  private readonly ov = new Map<string, Value | null>();
  constructor(
    private readonly leaves: Value[],
    private readonly frame: PositedFrame,
    private readonly page: Page,
    private readonly cfg: Config,
  ) {}
  /** The shared MeasurementPaths (built on first call, with the shared ink gate). */
  ensure(): MeasurementPathsValue {
    if (this.paths === null) {
      this.paths = new MeasurementPathsValue(this.leaves, this.frame, this.page);
      this.gate = this.paths.inkGate(inkGateOf(this.cfg));
      this.weights = this.paths.inkWeights(inkGateOf(this.cfg));
    }
    return this.paths;
  }
  /** strongOverlap of two carriers' measurement paths, cached per unordered pair; null when
   *  either has no linear ink-path (angle readings — their strong theory awaits arcs). */
  overlap(a: Carrier, b: Carrier): Value | null {
    const key = pairKey(a, b);
    let ov = this.ov.get(key);
    if (ov === undefined) {
      const pp = this.ensure();
      const pa = pp.pathsFor(a.measurement);
      const pb = pp.pathsFor(b.measurement);
      ov =
        pa !== null && pb !== null
          ? strongOverlap(pa, pb, this.gate!, this.cfg.bonuses.coincidence.sigmaPath, this.cfg.eps.absSmooth, this.weights, this.cfg.eps.inkWeight ?? config.eps.inkWeight)
          : null;
      this.ov.set(key, ov);
    }
    return ov;
  }
}

/** Exact twin of PathCacheValue. */
export class PathCacheExact {
  private paths: MeasurementPathsExact | null = null;
  private gate: Float64Array | null = null;
  private weights: Float64Array | null = null;
  private readonly ov = new Map<string, number | null>();
  constructor(
    private readonly figure: Figure,
    private readonly frame: PositedFrame,
    private readonly page: Page,
    private readonly cfg: Config,
  ) {}
  ensure(): MeasurementPathsExact {
    if (this.paths === null) {
      this.paths = new MeasurementPathsExact(this.figure, this.frame, this.page);
      this.gate = this.paths.inkGate(inkGateOf(this.cfg));
      this.weights = this.paths.inkWeights(inkGateOf(this.cfg));
    }
    return this.paths;
  }
  overlap(a: Carrier, b: Carrier): number | null {
    const key = pairKey(a, b);
    let ov = this.ov.get(key);
    if (ov === undefined) {
      const pp = this.ensure();
      const pa = pp.pathsFor(a.measurement);
      const pb = pp.pathsFor(b.measurement);
      ov =
        pa !== null && pb !== null
          ? strongOverlapN(pa, pb, this.gate!, this.cfg.bonuses.coincidence.sigmaPath, this.cfg.eps.absSmooth, this.weights, this.cfg.eps.inkWeight ?? config.eps.inkWeight)
          : null;
      this.ov.set(key, ov);
    }
    return ov;
  }
}
