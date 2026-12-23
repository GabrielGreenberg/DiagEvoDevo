// src/core/systems/idealize.ts
//
// IDEALIZE / REDRAW (design doc build step 4; user framing 2026-12-04: "extract the clean
// representational system from the instance … zero out what contributes only slightly, then evolve
// from there"). One general solver serves three uses:
//
//   • idealize   — clean up a figure into a pure token of its own system (same data);
//   • redraw     — draw a system for NEW data, starting from its source figure (what lets an
//                  extracted system enter the census exactly like a built-in one);
//   • freeze     — the system's FREE readings (visible variation that carries nothing) are held
//                  still at their template mean, so the result keeps only meaningful variation;
//   • exact      — finally the drawing is polished until the system holds to config
//                  solver.exactTol (expressive adequacy: what carries, carries perfectly).
//
// It moves the 48 coordinates as little as possible (a weak anchor to the template) until every
// correspondence returns its scale's targets on the data, and every constant holds. Residuals are
// measured in each reading's "same number" tolerance (the agreement bonus's σ_eq), the SAME unit
// the extractor uses for identities, so "holds" means the same thing in both directions. Angles use
// the chord 2·sin(Δ/2), which is smooth across the ±π wrap.
//
// The solver does NOT consult the score: it enforces the system's definition. Relaxing back under
// the score ("then evolve from there") is the optimizer's job, started from this figure.

import type { Config } from '../../config';
import type { DataSet } from '../data';
import { inFigureSpace, type Figure } from '../figure';
import { frameFromConfig, pageFromConfig } from '../frame';
import { allCarriers, type Carrier } from '../measurements/registry';
import { anchorDir, readingScalar } from '../measurements/readings';
import { randomFigure } from '../recipes';
import { spreadFloorFor } from '../fidelity/rungs';
import { rungData, scaleTargets, tolFor } from './extract';
import type { RepSystem } from './system';

/** What the solver needs from a system. */
export type IdealizeSpec = Pick<RepSystem, 'correspondences' | 'constants' | 'free'>;

export interface IdealizeOptions {
  /** Hold the free readings still (default true). */
  freeze?: boolean;
  /** Override cfg.systems.solver.iterations. */
  iterations?: number;
  /** Polish until the system holds exactly (phase 3; default true). A caller screening many
   *  candidates can skip it and polish only the one it keeps. */
  exact?: boolean;
}

export interface ReadingResidual {
  id: string;
  /** 'levels' = an ordinal correspondence's soft preference for the template's reading levels
   *  (the hard part, the order itself, is reported under 'carries'). */
  role: 'carries' | 'constant' | 'frozen' | 'levels';
  /** RMS residual over the items, in σ_eq units (≤ 1 ⇒ within the "same number" tolerance). */
  rms: number;
}

export interface IdealizeResult {
  figure: Figure;
  loss: number;
  steps: number;
  residuals: ReadingResidual[];
  /** Free readings the system forces to vary (still > 1 σ_eq from held after freezing). */
  entailed: string[];
}

interface Target {
  carrier: Carrier;
  role: ReadingResidual['role'];
  t: Float64Array;
  tol: number;
  angle: boolean;
  weight: number;
  /** ORDINAL correspondences: instead of matching t, the readings must come in the data's order
   *  (items `order`, smallest datum first; `dir` = −1 for reversed), consecutive ones at least `gap`
   *  apart — one hinge row per consecutive pair. */
  chain?: { order: number[]; dir: 1 | -1; gap: number };
  /** A level-free constant: the target is the readings' own current mean (circular for angles). */
  levelFree?: boolean;
}

const rowsOf = (t: Target): number => (t.chain ? t.chain.order.length - 1 : t.t.length);

function circularMean(v: Float64Array): number {
  let c = 0;
  let s = 0;
  for (const x of v) {
    c += Math.cos(x);
    s += Math.sin(x);
  }
  return Math.atan2(s, c);
}

/** Residual of one reading value against its target, in tolerance units (angles by chord). */
function resid(r: number, t: number, tol: number, angle: boolean): number {
  return (angle ? 2 * Math.sin((r - t) / 2) : r - t) / tol;
}

/** The targets a system sets on a dataset, given the template figure (for the frozen means). */
function buildTargets(parts: IdealizeSpec, data: DataSet, cfg: Config, template: Figure, freeze: boolean): Target[] {
  const byId = new Map(allCarriers(cfg).map((c) => [c.id, c]));
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const n = data.values.length;
  const out: Target[] = [];
  const add1 = (id: string, role: Target['role'], t: Float64Array, weight: number, chain?: Target['chain']): Target | null => {
    const c = byId.get(id);
    if (!c) return null; // a reading unknown under this geometry (stale system): nothing to enforce
    const tg: Target = { carrier: c, role, t, tol: tolFor(c, cfg), angle: c.unitClass === 'angle', weight };
    if (chain)
      tg.chain = { ...chain, gap: cfg.systems.solver.ordGap * spreadFloorFor(c.unitClass, cfg, c.measurement.angleKind) };
    out.push(tg);
    return tg;
  };
  for (const k of parts.correspondences) {
    const g = rungData(k.relation, data);
    const t = scaleTargets(k.scale, k.strength, g);
    // an ordinal correspondence marked `exact` (a canonical drawing) falls through to the plain
    // target below: its readings sit AT the scale's levels
    if (k.strength === 'ord' && !k.exact) {
      // only ORDER is claimed: monotone + separated is the hard part; the template's levels are a
      // soft preference (they carry the template's noise, which freezing may need to override)
      const order = Array.from(g, (_, i) => i).sort((a, b) => g[a]! - g[b]! || a - b);
      for (const id of k.readings) {
        add1(id, 'carries', t, 1, { order, dir: k.direction, gap: 0 });
        add1(id, 'levels', t, 1);
      }
    } else for (const id of k.readings) add1(id, 'carries', t, 1);
  }
  for (const k of parts.constants)
    for (const id of k.readings) {
      const tg = add1(id, 'constant', new Float64Array(n).fill(k.value ?? 0), 1);
      if (tg && k.value === undefined) tg.levelFree = true;
    }
  if (freeze) {
    for (const id of parts.free) {
      const c = byId.get(id);
      if (!c) continue;
      const v = c.measurement.extract(template, frame, page, cfg.systems.solver.drawEpsSort);
      let m = 0;
      if (c.unitClass === 'angle') m = circularMean(v);
      else for (const x of v) m += x / v.length;
      add1(id, 'frozen', new Float64Array(n).fill(m), cfg.systems.solver.freezeWeight);
    }
  }
  return out;
}

/** The full residual vector: √(w/n)·(reading − target)/σ_eq per target item (angles by chord),
 *  then √anchor·(x − template)/σ_len per coordinate. The loss is its squared norm. */
function residualVector(x: Figure, targets: Target[], template: Figure, cfg: Config, out: Float64Array, eps: number): void {
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  const memo = new Map<string, Float64Array>();
  let k = 0;
  for (const tg of targets) {
    let r = memo.get(tg.carrier.id);
    if (!r) memo.set(tg.carrier.id, (r = tg.carrier.measurement.extract(x, frame, page, eps)));
    const w = Math.sqrt(tg.weight / r.length);
    if (tg.chain) {
      const { order, dir, gap } = tg.chain;
      for (let j = 0; j + 1 < order.length; j++)
        out[k++] = (w * Math.max(0, gap - dir * (r[order[j + 1]!]! - r[order[j]!]!))) / tg.tol;
    } else if (tg.levelFree) {
      const m = tg.angle ? circularMean(r) : r.reduce((a, b) => a + b, 0) / r.length;
      for (let i = 0; i < r.length; i++) out[k++] = w * resid(r[i]!, m, tg.tol, tg.angle);
    } else for (let i = 0; i < r.length; i++) out[k++] = w * resid(r[i]!, tg.t[i]!, tg.tol, tg.angle);
  }
  const a = Math.sqrt(cfg.systems.solver.anchorWeight) / cfg.bonuses.coincidence.sigmaEqLen;
  for (let i = 0; i < x.length; i++) out[k++] = a * (x[i]! - template[i]!);
}

const sq = (v: Float64Array): number => {
  let s = 0;
  for (const x of v) s += x * x;
  return s;
};

/** Solve the symmetric positive-definite system A·δ = b in place (Cholesky); null if not SPD. */
function solveSPD(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j]!;
      for (let k = 0; k < j; k++) s -= L[i * n + k]! * L[j * n + k]!;
      if (i === j) {
        if (!(s > 0)) return null;
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j]!;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i]!;
    for (let k = 0; k < i; k++) s -= L[i * n + k]! * y[k]!;
    y[i] = s / L[i * n + i]!;
  }
  const z = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]!;
    for (let k = i + 1; k < n; k++) s -= L[k * n + i]! * z[k]!;
    z[i] = s / L[i * n + i]!;
  }
  return z;
}

/** Levenberg–Marquardt over the 48 coordinates from `x0`, Jacobian by central differences on the
 *  plain-number readings. */
function solve(
  x0: Figure,
  targets: Target[],
  template: Figure,
  cfg: Config,
  iters: number,
  eps: number,
): { x: Float64Array; loss: number; it: number } {
  const S = cfg.systems.solver;
  const n = template.length;
  const m = targets.reduce((a, t) => a + rowsOf(t), 0) + n;
  let x = Float64Array.from(x0);
  const r = new Float64Array(m);
  const rh = new Float64Array(m);
  const rl = new Float64Array(m);
  const J = new Float64Array(m * n);
  residualVector(x, targets, template, cfg, r, eps);
  let loss = sq(r);
  let lambda = S.lambda0;
  let it = 0;
  for (; it < iters && Number.isFinite(loss); it++) {
    // Jacobian by CENTRAL differences: one-sided differences mis-model the |·| kink of a
    // zero-length segment's magnitude (a dot), which stalls the step; central ones read it as flat.
    for (let j = 0; j < n; j++) {
      const xj = x[j]!;
      x[j] = xj + S.fdStep;
      residualVector(x, targets, template, cfg, rh, eps);
      x[j] = xj - S.fdStep;
      residualVector(x, targets, template, cfg, rl, eps);
      x[j] = xj;
      for (let i = 0; i < m; i++) J[i * n + j] = (rh[i]! - rl[i]!) / (2 * S.fdStep);
    }
    const JtJ = new Float64Array(n * n);
    const Jtr = new Float64Array(n);
    for (let i = 0; i < m; i++) {
      const ri = r[i]!;
      const row = i * n;
      for (let a = 0; a < n; a++) {
        const ja = J[row + a]!;
        if (ja === 0) continue;
        Jtr[a] = Jtr[a]! - ja * ri;
        for (let b = 0; b <= a; b++) JtJ[a * n + b] = JtJ[a * n + b]! + ja * J[row + b]!;
      }
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) JtJ[b * n + a] = JtJ[a * n + b]!;
    // damped step; raise the damping until the loss goes down
    let accepted = false;
    let converged = false;
    for (let tries = 0; tries < 12 && !accepted; tries++) {
      const A = Float64Array.from(JtJ);
      for (let a = 0; a < n; a++) A[a * n + a] = A[a * n + a]! * (1 + lambda) + 1e-12;
      const d = solveSPD(A, Jtr, n);
      if (d) {
        const xn = new Float64Array(n);
        for (let a = 0; a < n; a++) xn[a] = x[a]! + d[a]!;
        residualVector(xn, targets, template, cfg, rh, eps);
        const ln = sq(rh);
        if (Number.isFinite(ln) && ln < loss) {
          const gain = (loss - ln) / Math.max(loss, 1e-300);
          x = xn;
          r.set(rh);
          loss = ln;
          lambda = Math.max(lambda / 10, 1e-12);
          accepted = true;
          converged = gain < S.tol;
          break;
        }
      }
      lambda *= 10;
    }
    if (!accepted || converged) {
      // converged, or no damped step improves: at a (local) minimum
      if (accepted) it++;
      break;
    }
  }
  return { x, loss, it };
}

/**
 * Draw `parts` for `data`, starting from (and anchored to) `template`. With the template's own data
 * this IDEALIZES the template; with new data it REDRAWS the system.
 *
 * Two phases, so that freezing never bends the system: (1) solve the correspondences and constants;
 * (2) hold the free readings still, with the system's terms weighted `priority` times higher, so a
 * free reading only moves in directions the system leaves open. A "free" reading the system itself
 * forces to vary (a bar's midpoint height follows its length) stays put in phase 2 and is reported
 * as ENTAILED — it was never free variation, just a consequence of the system.
 */
export function idealize(
  parts: IdealizeSpec,
  data: DataSet,
  cfg: Config,
  template: Figure,
  opts: IdealizeOptions = {},
): IdealizeResult {
  const S = cfg.systems.solver;
  const iters = opts.iterations ?? S.iterations;
  const all = buildTargets(parts, data, cfg, template, opts.freeze ?? true);
  // a DETERMINATE system (every term names a value per item) is a production rule: construct it
  if (determinate(all)) {
    const c = construct(all, cfg, template, iters, opts.exact ?? true);
    return { figure: c.x, loss: c.loss, steps: c.it, residuals: residualsOf(c.x, all, cfg), entailed: [] };
  }
  // phases (1)–(2) solve with the reader's smooth readings (they converge through endpoint ties);
  // phase (3) polishes with the exact ones (solver.drawEpsSort), from a drawing already close
  const smooth = cfg.census.epsSort;
  const primary = all.filter((t) => t.role !== 'frozen');
  const frozen = all.filter((t) => t.role === 'frozen');
  let { x, loss, it } = solve(template, primary, template, cfg, iters, smooth);
  let entailed: string[] = [];
  if (frozen.length) {
    // (2a) freeze under the WHOLE system, levels included, at priority: whatever still varies is
    //      ENTAILED — the system itself makes it vary (a bar's midpoint height follows its length)
    const hard = primary.map((t) => ({ ...t, weight: t.weight * S.priority }));
    const a = solve(x, [...hard, ...frozen], template, cfg, iters, smooth);
    entailed = residualsOf(a.x, frozen, cfg, smooth)
      .filter((r) => r.rms > 1)
      .map((r) => r.id);
    // (2b) freeze only the genuinely free readings. The ordinal levels keep their priority: they are
    //      the order's equal steps (extract.fitScale, CONCEPT §8 2026-12-20), what the data fix, no
    //      longer the template's noise that freezing used to override
    const free = frozen.filter((t) => !entailed.includes(t.carrier.id));
    if (free.length) {
      const soft = primary.map((t) => ({ ...t, weight: t.weight * S.priority }));
      const b = solve(x, [...soft, ...free], template, cfg, iters, smooth);
      x = b.x;
      it += a.it + b.it;
      loss = b.loss;
    } else {
      x = a.x;
      it += a.it;
      loss = a.loss;
    }
  }
  // (3) EXACT: the anchor pulls every solve slightly off the system. Re-anchor to the drawing just
  //     found and solve the system's hard terms again (a proximal step: it moves only as far as
  //     exactness needs), until each carrying reading and constant holds to exactTol. A system that
  //     cannot be drawn stays where it was (its residuals say so).
  const hardTargets = all.filter((t) => t.role === 'carries' || t.role === 'constant');
  const worstOf = (fig: Figure): number => Math.max(0, ...residualsOf(fig, hardTargets, cfg).map((r) => r.rms));
  let worst = worstOf(x);
  for (let k = 0; (opts.exact ?? true) && k < S.polishRounds && worst > S.exactTol && worst <= S.polishFrom; k++) {
    const p = solve(x, hardTargets, x, cfg, iters, S.drawEpsSort);
    const w = worstOf(p.x);
    if (!(w < worst)) break;
    x = p.x;
    it += p.it;
    worst = w;
  }
  const residuals = residualsOf(x, all, cfg);
  return { figure: x, loss, steps: it, residuals, entailed };
}

// ── PRODUCTION RULES: segment-by-segment construction ─────────────────────────────────────
//
// Gabriel 2026-12-13: "turn each system into a production rule … guaranteeing that the production
// rule basically takes you from the data to an accurate drawing." When every term of a system names
// a VALUE per item (a canonical system: order at exact levels, constants at standard levels, values
// on their scale), segment i's terms involve segment i alone — 12 independent problems of a few
// equations in 4 unknowns (its endpoints). Each is solved on its own, smooth readings then the ink's
// own (narrowing the tie width through solver.constructEps), from a FIXED list of starts: the previous item's construction first (so
// every segment takes the same branch — all bars stand the same way up), then generic segments
// (solver.constructSeeds), the template's segment last. The first start that holds to exactTol wins,
// so the drawing is a function of the data and the system, not of any starting figure. A segment
// that no start can construct is reported by its residual: the rule has no drawing there.

/** Every term names a value per item (no order chain, no level-free constant, nothing frozen). */
function determinate(targets: readonly Target[]): boolean {
  return targets.length > 0 && targets.every((t) => (t.role === 'carries' || t.role === 'constant') && !t.chain && !t.levelFree);
}

/** Segment i's residuals (σ_eq units), read for that segment alone. */
function segResiduals(f: Figure, i: number, targets: readonly Target[], cfg: Config, eps: number, out: Float64Array): void {
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  targets.forEach((tg, k) => {
    const m = tg.carrier.measurement;
    const r = readingScalar(f, i, m.anchor, m.part, m.reading, anchorDir(m.anchor, page.direction, frame.direction), frame, eps);
    out[k] = resid(r, tg.t[i]!, tg.tol, tg.angle);
  });
}

/** Levenberg (λ·I damping: rank-safe for 4 unknowns) on segment i's 4 coordinates, in place. */
function solveSegment(f: Float64Array, i: number, targets: readonly Target[], cfg: Config, iters: number, eps: number): number {
  const S = cfg.systems.solver;
  const m = targets.length;
  const b0 = 4 * i;
  const r = new Float64Array(m);
  const rh = new Float64Array(m);
  const rl = new Float64Array(m);
  const J = new Float64Array(m * 4);
  segResiduals(f, i, targets, cfg, eps, r);
  let loss = sq(r);
  let lambda = S.lambda0;
  let it = 0;
  for (; it < iters && loss > 0 && Number.isFinite(loss); it++) {
    for (let j = 0; j < 4; j++) {
      const xj = f[b0 + j]!;
      f[b0 + j] = xj + S.fdStep;
      segResiduals(f, i, targets, cfg, eps, rh);
      f[b0 + j] = xj - S.fdStep;
      segResiduals(f, i, targets, cfg, eps, rl);
      f[b0 + j] = xj;
      for (let q = 0; q < m; q++) J[q * 4 + j] = (rh[q]! - rl[q]!) / (2 * S.fdStep);
    }
    const JtJ = new Float64Array(16);
    const Jtr = new Float64Array(4);
    for (let q = 0; q < m; q++)
      for (let a = 0; a < 4; a++) {
        Jtr[a] = Jtr[a]! - J[q * 4 + a]! * r[q]!;
        for (let c = 0; c < 4; c++) JtJ[a * 4 + c] = JtJ[a * 4 + c]! + J[q * 4 + a]! * J[q * 4 + c]!;
      }
    let accepted = false;
    for (let tries = 0; tries < 12 && !accepted; tries++) {
      const A = Float64Array.from(JtJ);
      for (let a = 0; a < 4; a++) A[a * 5] = A[a * 5]! + lambda;
      const d = solveSPD(A, Jtr, 4);
      if (d) {
        const keep = f.slice(b0, b0 + 4);
        for (let a = 0; a < 4; a++) f[b0 + a] = keep[a]! + d[a]!;
        segResiduals(f, i, targets, cfg, eps, rh);
        const ln = sq(rh);
        if (Number.isFinite(ln) && ln < loss) {
          const gain = (loss - ln) / Math.max(loss, 1e-300);
          r.set(rh);
          loss = ln;
          lambda = Math.max(lambda / 10, 1e-12);
          accepted = true;
          if (gain < S.tol) return loss;
          break;
        }
        f.set(keep, b0);
      }
      lambda *= 10;
    }
    if (!accepted) break;
  }
  return loss;
}

/** Construct a determinate system segment by segment (see the block comment above). */
function construct(targets: Target[], cfg: Config, template: Figure, iters: number, exact: boolean): { x: Float64Array; loss: number; it: number } {
  const S = cfg.systems.solver;
  const n = template.length / 4;
  const x = new Float64Array(template.length);
  const worstSeg = (i: number): number => {
    const out = new Float64Array(targets.length);
    segResiduals(x, i, targets, cfg, S.drawEpsSort, out);
    return Math.max(0, ...Array.from(out, Math.abs));
  };
  const generic = S.constructSeeds.map((s) => randomFigure(s, cfg));
  let loss = 0;
  let it = 0;
  for (let i = 0; i < n; i++) {
    const starts: ArrayLike<number>[] = [];
    if (i > 0) starts.push(x.slice(4 * (i - 1), 4 * i));
    for (const g of generic) starts.push(g.slice(4 * i, 4 * i + 4));
    starts.push(template.slice(4 * i, 4 * i + 4));
    let best: { seg: Float64Array; w: number; inside: boolean } | null = null;
    let mirrored = false;
    for (const st of starts) {
      x.set(st, 4 * i);
      // continuation in the tie width: the reader's smooth readings, then narrower and narrower
      // down to the ink's own. A segment whose solution sits AT a tie (left x = right x: an upright
      // segment) is a kink of the exact readings, where Newton steps stall; each narrower stage
      // starts within reach of the next
      solveSegment(x, i, targets, cfg, iters, cfg.census.epsSort);
      if (exact) for (const e of S.constructEps) solveSegment(x, i, targets, cfg, iters, e);
      it++;
      const w = worstSeg(i);
      // inside the figure space beats outside (a drawing outside is banned wherever it is used),
      // then the smaller residual
      const inside = inFigureSpace(x.subarray(4 * i, 4 * i + 4), cfg);
      if (!best || (inside && !best.inside) || (inside === best.inside && w < best.w)) best = { seg: x.slice(4 * i, 4 * i + 4), w, inside };
      // a segment that holds but leaves the figure space (config figureSpace: no negative
      // coordinates) is not done: a sign-blind reading (a near distance, a length) holds on the
      // mirror side too, and the next start may land on the allowed one (the flopped bar chart's
      // bars at y = −value, 2026-12-16). It stays the fallback if no start lands inside
      const holds = w <= (exact ? S.exactTol : S.polishFrom);
      if (holds && inside) {
        best = { seg: x.slice(4 * i, 4 * i + 4), w, inside };
        break;
      }
      // a solution on the mirror side: its reflection into the allowed quadrant is the most
      // promising start of all (the near-distance bar at x = −15 instead of +15, 2026-12-17)
      if (!inside && cfg.figureSpace?.nonNegative && !mirrored) {
        mirrored = true;
        starts.push(Array.from(x.subarray(4 * i, 4 * i + 4), Math.abs));
      }
    }
    x.set(best!.seg, 4 * i);
    loss += best!.w * best!.w;
  }
  return { x, loss, it };
}

function residualsOf(fig: Figure, targets: Target[], cfg: Config, eps: number = cfg.systems.solver.drawEpsSort): ReadingResidual[] {
  const frame = frameFromConfig(cfg);
  const page = pageFromConfig(cfg);
  return targets.map((tg) => {
    const r = tg.carrier.measurement.extract(fig, frame, page, eps);
    let s = 0;
    let n = 0;
    if (tg.chain) {
      const { order, dir, gap } = tg.chain;
      for (let j = 0; j + 1 < order.length; j++, n++)
        s += (Math.max(0, gap - dir * (r[order[j + 1]!]! - r[order[j]!]!)) / tg.tol) ** 2;
    } else {
      const m = tg.levelFree ? (tg.angle ? circularMean(r) : r.reduce((a, b) => a + b, 0) / r.length) : 0;
      for (let i = 0; i < r.length; i++, n++) s += resid(r[i]!, tg.levelFree ? m : tg.t[i]!, tg.tol, tg.angle) ** 2;
    }
    return { id: tg.carrier.id, role: tg.role, rms: Math.sqrt(s / Math.max(n, 1)) };
  });
}
