// src/core/measurements/paths.ts
//
// MEASUREMENT PATHS (CONCEPT §7, strong coincidence): the piece of page INK a reading procedure
// traces when a reader actually performs it. The weak coincidence bonus compares two readings'
// NUMBERS; the strong version additionally requires their measurement paths to coincide as ink —
// that is what distinguishes an AXIS (identity by construction: two rulers arranged to lie on the
// same ink) from a COLLAPSE (identity by degeneration: a segment shrunk until its readings agree
// about nothing visible).
//
// Per item i, each length-class reading's path is a page segment [A, B], derived STRUCTURALLY from
// the reading's (anchor, part, reading) against the configured geometry (cfg.frame / cfg.page —
// nothing is hard-coded to the v1 axes, so the map survives the movable frame, M8). SORTED-CENSUS
// catalogue (CONCEPT §7, 2026-07-16). With O the frame origin, u the unit frame direction,
// w = perp(u), M the item's midpoint (v1 geometry in parentheses: O = (0,0), u = x̂, w = ŷ):
//   • point projPar  ("x" of P):  A = O + ((P−O)·w)·w,  B = P   (the horizontal ruler at the
//     point's height, out from the perp axis: A = (0, P_y), B = (P_x, P_y)); P = the midpoint,
//     or the SOFT-SELECTED left/right endpoint by the proj∥ channel (below)
//   • point projPerp ("y" of P):  A = O + ((P−O)·u)·u,  B = P   (the vertical plumb at the
//     point's x, up from the frame axis: A = (P_x, 0), B = (P_x, P_y)); P = mid or lower/upper
//   • point magnitude (fr·dist):  A = O,                B = P   (the radial ruler; P = mid or
//     the soft near/far endpoint by the distance channel)
//   • disp magnitude (length):    A = start,            B = end (the segment's own ink — the
//     UNORDERED {A,B}: pathOverlap's crossed pairing neutralizes orientation bit-exactly, so this
//     stored-order use is exchange-safe and must NOT be sorted)
//   • disp projPar/projPerp (|run|/|rise|): the displacement's axis SHADOW through the midpoint —
//     [M − ½·sabs(p)·d, M + ½·sabs(p)·d], p = disp·d, with d = the anchor direction (|run|) or
//     its perp (|rise|). In v1 these are the two chords of the midpoint CROSS:
//     [(left x, mid y), (right x, mid y)] and [(mid x, lower y), (mid x, upper y)] — a vertical
//     mark's |rise| chord IS its ink, up to ε_sort. (The start-anchored dogleg with its
//     parallel-leg-first convention was an explicit stored-order consumer — RETIRED 2026-07-16;
//     the midpoint cross is choice-free and exchange-invariant.)
//
// SOFT-SELECTED endpoint (the sorted lo/hi cells, CONCEPT §7): the path shape is unchanged
// (ruler / plumb / radial) but is evaluated at the blend point
//     P_sel = (P₁+P₂)/2 + (P₁−P₂)·h,   h = ±(c₁−c₂) / (2·sabs(c₁−c₂, ε_sort))   (+ hi, − lo),
// where c_k is the SAME channel coordinate the carrier reads ((P_k−O)·u for x, (P_k−O)·w for y,
// √(‖P_k−O‖²+ε_len) for dist — the readings.ts floor). Away from ties P_sel coincides with the
// winning physical endpoint; at a tie it blends to the midpoint — the path degrades exactly as
// the value does. This midpoint±half-difference form is CANONICAL for bit-exactness: under an
// exchange (P₁−P₂) and (c₁−c₂) negate exactly and sabs erases the sign, so every coordinate is
// bit-identical (a λ·P₁+(1−λ)·P₂ form computed asymmetrically is NOT — do not refactor to it).
//
// Readings with NO determinate linear ink-path return null and the strong pair falls back to the
// weak formula (documented in config.bonuses.coincidence.mode):
//   • angle readings — a bearing's ink is an ARC; its strong theory awaits arcs;
//   • page-anchored point projections — an origin-free interval position has no ruler zero to
//     start the ink from (they only exist as distinct carriers when the frame leaves the page
//     origin; under the v1 geometry every point projection is frame-merged and HAS a path).
// A merged carrier's path uses its CANONICAL member's geometry (registry dedup guarantees every
// member reads the same vector, and the canonical member is the max-stamp/origin-bearing one).
//
// The OVERLAP KERNEL (smooth, orientation-symmetric — a path traced backwards is the same ink):
//   ov_i = exp( −min(‖A₁−A₂‖²+‖B₁−B₂‖², ‖A₁−B₂‖²+‖B₁−A₂‖²) / (2σ_path²) ),  smooth min (ladder).
// The INK GATE (the collapse killer): g_i = ‖disp_i‖² / (‖disp_i‖² + θ_ink²) — a pair's overlap on
// item i counts only in proportion to that segment's visible extent (a point's paths coincide for
// free and prove nothing). strongOverlap(m₁,m₂) = mean_i( ov_i · g_i ) ∈ [0, 1] (up to the
// smoothAbs ε-rounding of the min, ≤ e^(√ε/4σ²) − 1 ≈ 1e-8 above 1 on exactly-degenerate paths).
//
// TAPE HYGIENE: builders cache every shared subexpression once per eval — the per-item start/mid/
// end points, the (P−O) components, the plumb feet's projections, the per-channel blend weights
// h₀ (shared by the lo/hi pair of a channel), the soft-selected points, the ink displacements
// (d², shared with the gate), and each carrier's full 12-path array. Score-side, the per-PAIR
// overlap is cached across relations (like eq). None of this is built in weak mode.

import { Value, val, add, sub, mul, div, exp, neg, sqrt, pow } from '../autograd/engine';
import { mean, sum, sabs, sabsN, smoothAbsSq, smoothAbsSqN } from '../autograd/ops';
import { smoothMin, smoothMinN } from '../fidelity/ladder';
import { N_ITEMS, config } from '../../config';
import type { Figure } from '../figure';
import { segBase, SEG } from '../figure';
import type { Page, PositedFrame } from '../frame';
import { unit, perp } from '../frame';
import type { Measurement, Part, Reading } from './types';
import { isCrossPart, selectChannelOf, sideOf } from './types';
import type { Config } from '../../config';

/** The INK GATE (config bonuses.coincidence.thetaInk / inkSharpness / inkScope): how much of item
 *  i's agreement and drawn-ruler credit counts, given how much ink the figure lays down.
 *    scope 'item'   — g_i = ρ_iᵏ/(1+ρ_iᵏ), ρ_i = ‖disp_i‖²/θ_ink²: each segment judged alone
 *                     (k = 1 is the pre-2026-12-15 gate ‖disp_i‖²/(‖disp_i‖²+θ_ink²) bit for bit);
 *    scope 'figure' — g_i = G = ρᵏ/(1+ρᵏ), ρ = mean_i‖disp_i‖²/θ_ink², the SAME for every item:
 *                     the figure is judged as a whole, so a short bar among tall ones (a small
 *                     value) counts fully, while a figure of dots or near-dots (mean extent below
 *                     θ_ink) earns nothing. G = 0 exactly when every segment is a point.
 *  A config written before the fields existed gets the defaults, never NaN. */
export interface InkGateSpec {
  theta: number;
  k: number;
  scope: 'item' | 'figure';
}
export const inkGateOf = (cfg: Config): InkGateSpec => ({
  theta: cfg.bonuses.coincidence.thetaInk,
  k: cfg.bonuses.coincidence.inkSharpness ?? config.bonuses.coincidence.inkSharpness,
  scope: cfg.bonuses.coincidence.inkScope ?? config.bonuses.coincidence.inkScope,
});
const gateKey = (g: InkGateSpec): string => `${g.scope}|${g.theta}|${g.k}`;

/** Internal point selector — STORAGE vocabulary for path construction. 'start'/'end' feed only
 *  exchange-safe constructions: the unordered length path, the commutative midpoint, and the
 *  soft-selected blends (whose midpoint±half-difference form erases the order bit-exactly —
 *  header). The census parts never name them. */
type PointSel = 'start' | 'end' | 'midpoint';

/** The soft-selected endpoint parts: lo/hi select by the channel they read (they never carry an
 *  angle — those cells are deferred); the cross parts select by one projection and read the
 *  other (types.ts CrossPart), so their ruler stands at the selected end. */
type SortedPart = Exclude<Part, 'midpoint' | 'displacement'>;
/** The channel a selected part picks its endpoint by, and which end. */
const selectionOf = (part: SortedPart, reading: Reading): { channel: Reading; side: 'lo' | 'hi' } =>
  isCrossPart(part) ? { channel: selectChannelOf(part), side: sideOf(part) } : { channel: reading, side: part };

// ── path types (page coordinates) ────────────────────────────────────────────────

export type Pt2V = readonly [Value, Value];
export interface PathV {
  readonly A: Pt2V;
  readonly B: Pt2V;
}

export type Pt2N = readonly [number, number];
export interface PathN {
  readonly A: Pt2N;
  readonly B: Pt2N;
}

// ── barycentric sample grid (shared ink-sampling primitive) ──────────────────────

/** The barycentric sample grid t_0..t_{S−1} (endpoints included). The mirrored weight of sample s
 *  is ts[S−1−s], INDEXED — never recomputed as 1−t: p = u·A + t·B with u = ts[S−1−s] makes the
 *  sample set map onto itself BIT-EXACTLY under an endpoint swap A↔B (u·B + t·A vs t·A + u·B —
 *  IEEE add is commutative), which mirror-pair accumulation turns into whole-term invariance.
 *  RELOCATED here from penalties/offPageInk.ts (2026-07-20, Principle I): the inked-fraction
 *  machinery below is a second consumer and the ink/geometry layer is the primitive's home;
 *  offPageInk imports it from here (penalties → measurements is the established direction). */
export function sampleGrid(samples: number): number[] {
  const ts = new Array<number>(samples);
  for (let s = 0; s < samples; s++) ts[s] = samples === 1 ? 0.5 : s / (samples - 1);
  return ts;
}

// ── overlap kernel + ink gate (Value and exact twins, same formula) ──────────────

function dist2(p: Pt2V, q: Pt2V): Value {
  const dx = sub(p[0], q[0]);
  const dy = sub(p[1], q[1]);
  return add(mul(dx, dx), mul(dy, dy));
}

/** ov = exp(−smoothmin(same-way, crossed)/(2σ_path²)): 1 when the two paths lie on the same ink
 *  (either orientation), decaying at the σ_path page-unit scale. absEps = config.eps.absSmooth. */
export function pathOverlap(p1: PathV, p2: PathV, sigmaPath: number, absEps: number): Value {
  const dpp = add(dist2(p1.A, p2.A), dist2(p1.B, p2.B));
  const dx = add(dist2(p1.A, p2.B), dist2(p1.B, p2.A));
  return exp(neg(div(smoothMin(dpp, dx, absEps), val(2 * sigmaPath * sigmaPath))));
}

/** Exact twin of pathOverlap (same smooth-min formula — lockstep by design). */
export function pathOverlapN(p1: PathN, p2: PathN, sigmaPath: number, absEps: number): number {
  const d2 = (p: Pt2N, q: Pt2N): number => {
    const dx = p[0] - q[0];
    const dy = p[1] - q[1];
    return dx * dx + dy * dy;
  };
  const dpp = d2(p1.A, p2.A) + d2(p1.B, p2.B);
  const dx = d2(p1.A, p2.B) + d2(p1.B, p2.A);
  return Math.exp(-smoothMinN(dpp, dx, absEps) / (2 * sigmaPath * sigmaPath));
}

/** strongOverlap(m₁,m₂): per-item ink alignment ov_i, gated by the shared inkGate vector g (one
 *  per eval, all pairs).
 *    weights null (scope 'item'):  mean_i( ov_i · g_i ) — each segment gated by its own extent;
 *    weights w (scope 'figure'):   Σ_i ov_i·g_i·w_i / (Σ_i w_i + ε) — g_i = G the figure's gate,
 *      w_i the item's EVIDENCE weight (its own graded extent): the paths' agreement is judged where
 *      there is ink to judge it. A short segment shows little either way, so it weighs little; it
 *      never LOWERS the overlap (a bar chart is not docked for small values), and it cannot RAISE
 *      it either (two paths on a short segment coincide for free — the mid-anchor pun). */
export function strongOverlap(
  a: readonly PathV[],
  b: readonly PathV[],
  gate: readonly Value[],
  sigmaPath: number,
  absEps: number,
  weights: readonly Value[] | null = null,
  weightEps = 0,
): Value {
  const terms = a.map((pa, i) => mul(pathOverlap(pa, b[i]!, sigmaPath, absEps), gate[i]!));
  if (weights === null) return mean(terms);
  // the INK-WEIGHTED mean (scope 'figure'): Σ_i ov_i·G·w_i / (Σ_i w_i + ε)
  return div(sum(terms.map((t, i) => mul(t, weights[i]!))), add(sum([...weights]), val(weightEps)));
}

/** Exact twin of strongOverlap. */
export function strongOverlapN(
  a: readonly PathN[],
  b: readonly PathN[],
  gate: ArrayLike<number>,
  sigmaPath: number,
  absEps: number,
  weights: ArrayLike<number> | null = null,
  weightEps = 0,
): number {
  if (weights === null) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += pathOverlapN(a[i]!, b[i]!, sigmaPath, absEps) * gate[i]!;
    return a.length > 0 ? s / a.length : 0;
  }
  let s = 0;
  let w = 0;
  for (let i = 0; i < a.length; i++) {
    const t = pathOverlapN(a[i]!, b[i]!, sigmaPath, absEps) * gate[i]!;
    s = i === 0 ? t * weights[i]! : s + t * weights[i]!; // the Value sum's left-fold order
    w = i === 0 ? weights[i]! : w + weights[i]!;
  }
  return a.length > 0 ? s / (w + weightEps) : 0;
}

// ── constant-folding helpers (keep the strong tape lean under axis-aligned geometry) ──

/** o + t·d on a CONSTANT origin, folded: a v1 plumb foot is [leaf-projection, val(0)]. */
function axisPointV(o: readonly [number, number], t: Value, d: readonly [number, number]): Pt2V {
  const comp = (oc: number, dc: number): Value => {
    if (dc === 0) return val(oc);
    const td = dc === 1 ? t : mul(t, val(dc));
    return oc === 0 ? td : add(td, val(oc));
  };
  return [comp(o[0], d[0]), comp(o[1], d[1])];
}

/** (x, y)·d folded (v1: the projection onto x̂ IS the x node — zero new nodes). */
function dotV(x: Value, y: Value, d: readonly [number, number]): Value {
  const tx = d[0] === 0 ? null : d[0] === 1 ? x : mul(x, val(d[0]));
  const ty = d[1] === 0 ? null : d[1] === 1 ? y : mul(y, val(d[1]));
  if (tx !== null && ty !== null) return add(tx, ty);
  return tx ?? ty ?? val(0);
}

/** x − k folded (v1 origin components are 0: rel ≡ the point itself). */
function subConstV(x: Value, k: number): Value {
  return k === 0 ? x : sub(x, val(k));
}

/** mc ± half·dc folded (v1 axis shadows: the zero component IS the midpoint node — no new nodes). */
function shiftV(mc: Value, half: Value, dc: number, sign: 1 | -1): Value {
  if (dc === 0) return mc;
  const term = dc === 1 ? half : mul(half, val(dc));
  return sign === 1 ? add(mc, term) : sub(mc, term);
}

// ── Value-path builder ───────────────────────────────────────────────────────────

export class MeasurementPathsValue {
  private readonly leaves: Value[];
  private readonly frame: PositedFrame;
  private readonly u: readonly [number, number]; // unit frame direction
  private readonly w: readonly [number, number]; // perp(u)
  private readonly pu: readonly [number, number]; // unit PAGE direction (page |run|/|rise| shadows)
  private readonly pw: readonly [number, number]; // perp(pu)
  private points = new Map<PointSel, Pt2V[]>(); // per-item page coords of start/mid/end
  private rels = new Map<PointSel, Pt2V[]>(); // P − O components (frame point readings)
  private projs = new Map<string, Value[]>(); // `${sel}|par` / `${sel}|per` foot projections
  private dists = new Map<'start' | 'end', Value[]>(); // frame distance channel (√(‖P−O‖²+ε_len))
  private halves = new Map<Reading, Value[]>(); // h₀ = (c₁−c₂)/(2·sabs(c₁−c₂, ε_sort)) per channel
  private diffs: Pt2V[] | null = null; // P₁ − P₂ components (the blends' half-difference)
  private sels = new Map<string, Pt2V[]>(); // soft-selected blend points per `${part}|${reading}`
  private disps: Pt2V[] | null = null; // end − start components (shared with the ink gate)
  private dispSq: Value[] | null = null; // ‖disp‖² per item
  private gates = new Map<string, Value[]>(); // ink gate per spec (gateKey)
  private byId = new Map<string, readonly PathV[] | null>(); // full per-carrier path arrays
  private inkHalves: Pt2V[] | null = null; // h_j = disp_j/2 (the ink segments' half-differences)
  private inkHSq = new Map<number, Value[]>(); // ‖h_j‖² + ε per τ-guard ε (shared across carriers)
  private inkFracs = new Map<string, Value | null>(); // inkedFraction per carrier (per-eval, one cfg)

  constructor(leaves: Value[], frame: PositedFrame, page: Page) {
    this.leaves = leaves;
    this.frame = frame;
    this.u = unit(frame.direction);
    this.w = perp(this.u);
    this.pu = unit(page.direction);
    this.pw = perp(this.pu);
  }

  private pointsOf(sel: PointSel): Pt2V[] {
    let pts = this.points.get(sel);
    if (pts === undefined) {
      pts = new Array<Pt2V>(N_ITEMS);
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        const sx = this.leaves[b + SEG.SX]!;
        const sy = this.leaves[b + SEG.SY]!;
        const ex = this.leaves[b + SEG.EX]!;
        const ey = this.leaves[b + SEG.EY]!;
        pts[i] =
          sel === 'start'
            ? [sx, sy]
            : sel === 'end'
              ? [ex, ey]
              : [div(add(sx, ex), val(2)), div(add(sy, ey), val(2))];
      }
      this.points.set(sel, pts);
    }
    return pts;
  }

  private relsOf(sel: PointSel): Pt2V[] {
    let r = this.rels.get(sel);
    if (r === undefined) {
      const [ox, oy] = this.frame.origin;
      r = this.pointsOf(sel).map((p): Pt2V => [subConstV(p[0], ox), subConstV(p[1], oy)]);
      this.rels.set(sel, r);
    }
    return r;
  }

  /** (P−O)·u ('par') or (P−O)·w ('per') per item — a plumb foot's 1-D coordinate. */
  private projOf(sel: PointSel, which: 'par' | 'per'): Value[] {
    const key = `${sel}|${which}`;
    let t = this.projs.get(key);
    if (t === undefined) {
      const d = which === 'par' ? this.u : this.w;
      t = this.relsOf(sel).map((rel) => dotV(rel[0], rel[1], d));
      this.projs.set(key, t);
    }
    return t;
  }

  /** The channel coordinate c(P) a sorted carrier reads, per stored endpoint — the SAME
   *  projection/distance formulas readings.ts extracts (incl. the eps.length distance floor). */
  private channelOf(sel: 'start' | 'end', reading: Reading): Value[] {
    if (reading !== 'magnitude') {
      return this.projOf(sel, reading === 'projPar' ? 'par' : 'per');
    }
    let d = this.dists.get(sel);
    if (d === undefined) {
      d = this.relsOf(sel).map((rel) =>
        sqrt(add(add(mul(rel[0], rel[0]), mul(rel[1], rel[1])), val(config.eps.length))),
      );
      this.dists.set(sel, d);
    }
    return d;
  }

  /** h₀ = (c₁−c₂)/(2·sabs(c₁−c₂, ε_sort)) per item — the blend half-weight of a channel, shared
   *  by its lo AND hi selectors (hi adds it, lo subtracts). Under exchange c₁−c₂ negates exactly
   *  and sabs erases the sign, so h₀ negates exactly — the products below are bit-invariant. */
  private h0Of(reading: Reading): Value[] {
    let h = this.halves.get(reading);
    if (h === undefined) {
      const c1 = this.channelOf('start', reading);
      const c2 = this.channelOf('end', reading);
      const eps = config.census.epsSort;
      h = c1.map((c, i) => {
        const t = sub(c, c2[i]!);
        return div(t, mul(val(2), sabs(t, eps)));
      });
      this.halves.set(reading, h);
    }
    return h;
  }

  /** P₁ − P₂ page components (the midpoint±half-difference blends' difference term). */
  private diffsOf(): Pt2V[] {
    if (this.diffs === null) {
      const p1 = this.pointsOf('start');
      const p2 = this.pointsOf('end');
      this.diffs = p1.map((p, i): Pt2V => [sub(p[0], p2[i]![0]), sub(p[1], p2[i]![1])]);
    }
    return this.diffs;
  }

  /** The soft-selected endpoint blend points of one sorted carrier (header):
   *  P_sel = (P₁+P₂)/2 + (P₁−P₂)·(±h₀). MANDATORY midpoint±half-difference form — bit-exact
   *  under exchange; never refactor to λ·P₁+(1−λ)·P₂. */
  private selPointsOf(part: SortedPart, reading: Reading): Pt2V[] {
    const key = `${part}|${reading}`;
    let pts = this.sels.get(key);
    if (pts === undefined) {
      const mids = this.pointsOf('midpoint');
      const diffs = this.diffsOf();
      const { channel, side } = selectionOf(part, reading);
      const h0 = this.h0Of(channel);
      pts = mids.map((mp, i): Pt2V => {
        const h = side === 'hi' ? h0[i]! : neg(h0[i]!);
        return [add(mp[0], mul(diffs[i]![0], h)), add(mp[1], mul(diffs[i]![1], h))];
      });
      this.sels.set(key, pts);
    }
    return pts;
  }

  private dispsOf(): Pt2V[] {
    if (this.disps === null) {
      this.disps = new Array<Pt2V>(N_ITEMS);
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        this.disps[i] = [
          sub(this.leaves[b + SEG.EX]!, this.leaves[b + SEG.SX]!),
          sub(this.leaves[b + SEG.EY]!, this.leaves[b + SEG.SY]!),
        ];
      }
    }
    return this.disps;
  }

  private dispSqOf(): Value[] {
    if (this.dispSq === null) {
      this.dispSq = this.dispsOf().map(([dx, dy]) => add(mul(dx, dx), mul(dy, dy)));
    }
    return this.dispSq;
  }

  /** The ink gate (InkGateSpec), shared across every pair of the eval and the inked fraction. */
  inkGate(spec: InkGateSpec): Value[] {
    const key = gateKey(spec);
    let g = this.gates.get(key);
    if (g === undefined) {
      const of = (d2: Value): Value => {
        // a fresh θ² leaf per call: scope 'item', k = 1 keeps the pre-2026-12-15 tape node for node
        if (spec.k === 1) return div(d2, add(d2, val(spec.theta * spec.theta)));
        const rk = pow(div(d2, val(spec.theta * spec.theta)), spec.k);
        return div(rk, add(val(1), rk));
      };
      if (spec.scope === 'item') g = this.dispSqOf().map(of);
      else {
        const G = of(mean(this.dispSqOf()));
        g = this.dispSqOf().map(() => G);
      }
      this.gates.set(key, g);
    }
    return g;
  }

  /** The per-item EVIDENCE weights of the ink-weighted overlap (scope 'figure'):
   *  w_i = ‖disp_i‖²/(‖disp_i‖² + θ_ink²) — how much item i's ink can show (null for 'item'). */
  inkWeights(spec: InkGateSpec): Value[] | null {
    if (spec.scope === 'item') return null;
    return this.inkGate({ theta: spec.theta, k: 1, scope: 'item' });
  }

  /** The 12 measurement paths of a reading, or null when it has no linear ink-path (header). */
  pathsFor(m: Measurement): readonly PathV[] | null {
    let paths = this.byId.get(m.id);
    if (paths === undefined) {
      paths = this.build(m);
      this.byId.set(m.id, paths);
    }
    return paths;
  }

  /** The ink segments' half-differences h_j = disp_j/2 (midpoint±half-difference vocabulary:
   *  ink segment j is M_j ± h_j). Under an endpoint exchange disp negates EXACTLY, so h does —
   *  every consumer below pairs h with an odd factor so the products are bit-invariant. */
  private inkHalvesOf(): Pt2V[] {
    if (this.inkHalves === null) {
      this.inkHalves = this.dispsOf().map(([dx, dy]): Pt2V => [div(dx, val(2)), div(dy, val(2))]);
    }
    return this.inkHalves;
  }

  /** ‖h_j‖² + ε = ‖disp_j‖²/4 + ε, the guarded τ denominator (ε = config.eps.length, threaded by
   *  the caller: a zero-length ink segment yields τ = 0 ⇒ closest point = its midpoint, smoothly). */
  private inkHSqOf(tauEps: number): Value[] {
    let h = this.inkHSq.get(tauEps);
    if (h === undefined) {
      h = this.dispSqOf().map((d2) => add(div(d2, val(4)), val(tauEps)));
      this.inkHSq.set(tauEps, h);
    }
    return h;
  }

  /**
   * INKED FRACTION (self-demonstration term, config.bonuses.inkedFraction; 2026-07-20 memo §3.4):
   * the fraction of the carrier's measurement path that is covered by the figure's own ink —
   * 1 for a grounded bar's tip-plumb (the figure exhibits its own ruler), partial for a floating
   * bar (the plumb crosses empty page), 0 for a dot collapse (the ink gate refuses zero-extent
   * marks). Returns null when the carrier has no linear ink-path (angle readings — the same
   * classes that return null from pathsFor).
   *
   *   F = (1/(12·S)) Σ_items Σ_samples [ 1 − Π_{j=0..11} (1 − g_j·prox_j(p)) ]        ∈ [0,1]
   *   prox_j(p) = w²/(w² + d²_j(p)),  d²_j = smooth squared distance from p to ink segment j,
   *   g_j = the shared inkGate (InkGateSpec; the strong bonus's cached vector — one gate per eval).
   *
   * EXCHANGE BIT-EXACTNESS (two independent swaps, both must vanish — proven by the
   * inkedFraction.test.ts battery):
   *   • sampling along the path uses the offPageInk barycentric MIRROR-PAIR pattern (p = u·A+t·B,
   *     u = ts[S−1−s] INDEXED, one commutative add per mirror pair): the displacement.magnitude
   *     path's endpoints SWAP under exchange and the pair-sums absorb it bit-exactly;
   *   • d²_j uses the canonical midpoint±half-difference form (this file's header rule):
   *     τ = (p−M_j)·h_j/(‖h_j‖²+ε), τ_c = the sabs-based smooth clamp (|τ+1|−|τ−1|)/2 — the
   *     smooth-selection identity smax(τ,−1)+smin(τ,1)−τ; sabs is EVEN bitwise so τ_c is ODD
   *     bitwise EXCEPT at signed zero and denormal underflow (measured, verification pass
   *     2026-07-21, scratch/verify_look_exchange.ts phase 4: Object.is(τ_c(−τ), −τ_c(τ)) fails
   *     for τ ∈ {±0, ~1e-300, 5e-324}, where τ_c(−τ) = +0 but −τ_c(τ) = −0 — 4 of 10009 probed
   *     τ, with ZERO score consequence: τ_c's BITS are identical (+0) under both orientations and
   *     the sign dies in the d² squaring; the machinery-level probe d²(p,{A,B}) === d²(p,{B,A})
   *     passed 10000/10000 bit-exact) — and d² = ‖p − (M_j + τ_c·h_j)‖². Under an ink-segment
   *     swap h → −h and τ → −τ exactly, so the product τ_c·h_j is bit-invariant.
   * The Π_j runs in FIXED j order (never reordered), so subset swaps stay bit-exact.
   *
   * Cached per carrier id: the per-eval instance sees ONE config, so the id is the whole key
   * (the byId/gates caching stance).
   */
  inkedFraction(
    m: Measurement,
    inkWidth: number,
    samples: number,
    gateSpec: InkGateSpec,
    tauEps: number,
    clampEpsSq: number,
  ): Value | null {
    let frac = this.inkFracs.get(m.id);
    if (frac !== undefined) return frac;
    const paths = this.pathsFor(m);
    if (paths === null) {
      this.inkFracs.set(m.id, null);
      return null;
    }
    const gate = this.inkGate(gateSpec);
    const mids = this.pointsOf('midpoint');
    const halves = this.inkHalvesOf();
    const hSq = this.inkHSqOf(tauEps);
    const w2 = inkWidth * inkWidth;
    const presenceAt = (px: Value, py: Value): Value => {
      let miss: Value | null = null;
      for (let j = 0; j < N_ITEMS; j++) {
        const [hx, hy] = halves[j]!;
        const rx = sub(px, mids[j]![0]);
        const ry = sub(py, mids[j]![1]);
        const tau = div(add(mul(rx, hx), mul(ry, hy)), hSq[j]!);
        // smooth clamp to [−1,1]: (sabs(τ+1) − sabs(τ−1))/2, bitwise ODD up to the signed-zero/
        // denormal corners (score-neutral — see doc block)
        const tauC = mul(
          val(0.5),
          sub(smoothAbsSq(add(tau, val(1)), clampEpsSq), smoothAbsSq(sub(tau, val(1)), clampEpsSq)),
        );
        const ddx = sub(px, add(mids[j]![0], mul(tauC, hx)));
        const ddy = sub(py, add(mids[j]![1], mul(tauC, hy)));
        const d2 = add(mul(ddx, ddx), mul(ddy, ddy));
        const term = sub(val(1), mul(gate[j]!, div(val(w2), add(val(w2), d2))));
        miss = miss === null ? term : mul(miss, term); // fixed j order
      }
      return sub(val(1), miss!);
    };
    const ts = sampleGrid(samples);
    const half = Math.floor(samples / 2);
    const nodes: Value[] = [];
    for (let i = 0; i < N_ITEMS; i++) {
      const { A, B } = paths[i]!;
      const at = (u: number, t: number): Value =>
        presenceAt(add(mul(val(u), A[0]), mul(val(t), B[0])), add(mul(val(u), A[1]), mul(val(t), B[1])));
      for (let k = 0; k < half; k++) {
        const mIdx = samples - 1 - k;
        // ONE commutative add per mirror pair (the offPageInk accumulation, verbatim pattern)
        nodes.push(add(at(ts[mIdx]!, ts[k]!), at(ts[k]!, ts[mIdx]!)));
      }
      if (samples % 2 === 1) nodes.push(at(ts[half]!, ts[half]!));
    }
    frac = div(sum(nodes), val(N_ITEMS * samples));
    this.inkFracs.set(m.id, frac);
    return frac;
  }

  private build(m: Measurement): readonly PathV[] | null {
    if (m.reading === 'angle') return null; // an arc, not a segment — strong theory pending
    if (m.part === 'displacement') {
      if (m.reading === 'magnitude') {
        // the segment's own ink — UNORDERED {A,B}: pathOverlap neutralizes orientation bit-exactly
        const starts = this.pointsOf('start');
        const ends = this.pointsOf('end');
        return starts.map((s, i): PathV => ({ A: s, B: ends[i]! }));
      }
      // |run|/|rise| — the axis SHADOW through the midpoint (header): [M − ½·sabs(p)·d, M + ½·
      // sabs(p)·d], p = disp·d. Exchange-safe: disp negates exactly, sabs/M erase the sign.
      const base = m.anchor === 'page' ? this.pu : this.u;
      const dir = m.reading === 'projPar' ? base : m.anchor === 'page' ? this.pw : this.w;
      const mids = this.pointsOf('midpoint');
      const disps = this.dispsOf();
      const eps = config.census.epsSort;
      return mids.map((mp, i): PathV => {
        const p = dotV(disps[i]![0], disps[i]![1], dir);
        const half = div(sabs(p, eps), val(2));
        return {
          A: [shiftV(mp[0], half, dir[0], -1), shiftV(mp[1], half, dir[1], -1)],
          B: [shiftV(mp[0], half, dir[0], +1), shiftV(mp[1], half, dir[1], +1)],
        };
      });
    }
    if (m.anchor === 'page') return null; // origin-free position: no ruler zero
    // point-class: the midpoint, or the soft-selected endpoint of the carrier's own channel
    const pts = m.part === 'midpoint' ? this.pointsOf('midpoint') : this.selPointsOf(m.part, m.reading);
    const O = this.frame.origin;
    if (m.reading === 'magnitude') {
      const origin: Pt2V = [val(O[0]), val(O[1])];
      return pts.map((p): PathV => ({ A: origin, B: p }));
    }
    // plumb feet: projPar starts on the PERP axis (A = O + per·w), projPerp on the PAR axis
    const axis = m.reading === 'projPar' ? this.w : this.u;
    return pts.map((p): PathV => {
      const rel: Pt2V = [subConstV(p[0], O[0]), subConstV(p[1], O[1])];
      return { A: axisPointV(O, dotV(rel[0], rel[1], axis), axis), B: p };
    });
  }
}

// ── exact twin (plain numbers, same geometry) ────────────────────────────────────

export class MeasurementPathsExact {
  private readonly figure: Figure;
  private readonly frame: PositedFrame;
  private readonly u: readonly [number, number];
  private readonly w: readonly [number, number];
  private readonly pu: readonly [number, number];
  private readonly pw: readonly [number, number];
  private byId = new Map<string, readonly PathN[] | null>();
  private gates = new Map<string, Float64Array>();
  private inkFracs = new Map<string, number | null>(); // inkedFraction per carrier (per-eval, one cfg)

  constructor(figure: Figure, frame: PositedFrame, page: Page) {
    this.figure = figure;
    this.frame = frame;
    this.u = unit(frame.direction);
    this.w = perp(this.u);
    this.pu = unit(page.direction);
    this.pw = perp(this.pu);
  }

  private point(i: number, sel: PointSel): Pt2N {
    const b = segBase(i);
    const sx = this.figure[b + SEG.SX]!;
    const sy = this.figure[b + SEG.SY]!;
    const ex = this.figure[b + SEG.EX]!;
    const ey = this.figure[b + SEG.EY]!;
    if (sel === 'start') return [sx, sy];
    if (sel === 'end') return [ex, ey];
    return [(sx + ex) / 2, (sy + ey) / 2];
  }

  /** Exact twin of the Value builder's soft-selected blend point (same formula, lockstep). */
  private selPoint(i: number, part: SortedPart, reading: Reading): Pt2N {
    const p1 = this.point(i, 'start');
    const p2 = this.point(i, 'end');
    const O = this.frame.origin;
    const { channel, side } = selectionOf(part, reading);
    const chan = (p: Pt2N): number => {
      const rx = p[0] - O[0];
      const ry = p[1] - O[1];
      if (channel === 'projPar') return rx * this.u[0] + ry * this.u[1];
      if (channel === 'projPerp') return rx * this.w[0] + ry * this.w[1];
      return Math.sqrt(rx * rx + ry * ry + config.eps.length); // the readings.ts distance floor
    };
    const t = chan(p1) - chan(p2);
    const h0 = t / (2 * sabsN(t, config.census.epsSort));
    const h = side === 'hi' ? h0 : -h0;
    return [
      (p1[0] + p2[0]) / 2 + (p1[0] - p2[0]) * h,
      (p1[1] + p2[1]) / 2 + (p1[1] - p2[1]) * h,
    ];
  }

  inkGate(spec: InkGateSpec): Float64Array {
    const key = gateKey(spec);
    let g = this.gates.get(key);
    if (g === undefined) {
      const t2 = spec.theta * spec.theta;
      const of = (d2: number): number => {
        if (spec.k === 1) return d2 / (d2 + t2);
        const rk = Math.pow(d2 / t2, spec.k);
        return rk / (1 + rk);
      };
      const d2s = new Float64Array(N_ITEMS);
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        const dx = this.figure[b + SEG.EX]! - this.figure[b + SEG.SX]!;
        const dy = this.figure[b + SEG.EY]! - this.figure[b + SEG.SY]!;
        d2s[i] = dx * dx + dy * dy;
      }
      g = new Float64Array(N_ITEMS);
      if (spec.scope === 'item') for (let i = 0; i < N_ITEMS; i++) g[i] = of(d2s[i]!);
      else {
        let tot = 0;
        for (let i = 0; i < N_ITEMS; i++) tot += d2s[i]!; // the Value mean's left-fold order
        g.fill(of(tot / N_ITEMS));
      }
      this.gates.set(key, g);
    }
    return g;
  }

  inkWeights(spec: InkGateSpec): Float64Array | null {
    if (spec.scope === 'item') return null;
    return this.inkGate({ theta: spec.theta, k: 1, scope: 'item' });
  }

  pathsFor(m: Measurement): readonly PathN[] | null {
    let paths = this.byId.get(m.id);
    if (paths === undefined) {
      paths = this.build(m);
      this.byId.set(m.id, paths);
    }
    return paths;
  }

  /** Exact twin of MeasurementPathsValue.inkedFraction — same formulas, same mirror-pair
   *  accumulation, same fixed j order, plain numbers (lockstep by design; see the Value doc). */
  inkedFraction(
    m: Measurement,
    inkWidth: number,
    samples: number,
    gateSpec: InkGateSpec,
    tauEps: number,
    clampEpsSq: number,
  ): number | null {
    let frac = this.inkFracs.get(m.id);
    if (frac !== undefined) return frac;
    const paths = this.pathsFor(m);
    if (paths === null) {
      this.inkFracs.set(m.id, null);
      return null;
    }
    const gate = this.inkGate(gateSpec);
    const mx = new Float64Array(N_ITEMS);
    const my = new Float64Array(N_ITEMS);
    const hx = new Float64Array(N_ITEMS);
    const hy = new Float64Array(N_ITEMS);
    const hSq = new Float64Array(N_ITEMS);
    for (let j = 0; j < N_ITEMS; j++) {
      const b = segBase(j);
      const sx = this.figure[b + SEG.SX]!;
      const sy = this.figure[b + SEG.SY]!;
      const ex = this.figure[b + SEG.EX]!;
      const ey = this.figure[b + SEG.EY]!;
      mx[j] = (sx + ex) / 2; // commutative add — bit-invariant under exchange
      my[j] = (sy + ey) / 2;
      const dx = ex - sx; // negates EXACTLY under exchange
      const dy = ey - sy;
      hx[j] = dx / 2;
      hy[j] = dy / 2;
      hSq[j] = (dx * dx + dy * dy) / 4 + tauEps;
    }
    const w2 = inkWidth * inkWidth;
    const presenceAt = (px: number, py: number): number => {
      let miss = 1;
      for (let j = 0; j < N_ITEMS; j++) {
        const tau = ((px - mx[j]!) * hx[j]! + (py - my[j]!) * hy[j]!) / hSq[j]!;
        const tauC =
          0.5 * (smoothAbsSqN(tau + 1, clampEpsSq) - smoothAbsSqN(tau - 1, clampEpsSq));
        const ddx = px - (mx[j]! + tauC * hx[j]!);
        const ddy = py - (my[j]! + tauC * hy[j]!);
        const d2 = ddx * ddx + ddy * ddy;
        miss *= 1 - gate[j]! * (w2 / (w2 + d2)); // fixed j order
      }
      return 1 - miss;
    };
    const ts = sampleGrid(samples);
    const half = Math.floor(samples / 2);
    let total = 0;
    for (let i = 0; i < N_ITEMS; i++) {
      const { A, B } = paths[i]!;
      const at = (u: number, t: number): number =>
        presenceAt(u * A[0] + t * B[0], u * A[1] + t * B[1]);
      for (let k = 0; k < half; k++) {
        const mIdx = samples - 1 - k;
        const pair = at(ts[mIdx]!, ts[k]!) + at(ts[k]!, ts[mIdx]!); // ONE commutative add per pair
        total += pair;
      }
      if (samples % 2 === 1) total += at(ts[half]!, ts[half]!);
    }
    frac = total / (N_ITEMS * samples);
    this.inkFracs.set(m.id, frac);
    return frac;
  }

  private build(m: Measurement): readonly PathN[] | null {
    if (m.reading === 'angle') return null;
    const out: PathN[] = new Array<PathN>(N_ITEMS);
    if (m.part === 'displacement') {
      if (m.reading === 'magnitude') {
        for (let i = 0; i < N_ITEMS; i++) {
          // the segment's own ink — UNORDERED {A,B} (exchange-safe via pathOverlap's crossed pairing)
          out[i] = { A: this.point(i, 'start'), B: this.point(i, 'end') };
        }
        return out;
      }
      // |run|/|rise| — the axis SHADOW through the midpoint (Value twin, lockstep)
      const base = m.anchor === 'page' ? this.pu : this.u;
      const dir = m.reading === 'projPar' ? base : m.anchor === 'page' ? this.pw : this.w;
      const eps = config.census.epsSort;
      for (let i = 0; i < N_ITEMS; i++) {
        const b = segBase(i);
        const dx = this.figure[b + SEG.EX]! - this.figure[b + SEG.SX]!;
        const dy = this.figure[b + SEG.EY]! - this.figure[b + SEG.SY]!;
        const half = sabsN(dx * dir[0] + dy * dir[1], eps) / 2;
        const mp = this.point(i, 'midpoint');
        out[i] = {
          A: [mp[0] - half * dir[0], mp[1] - half * dir[1]],
          B: [mp[0] + half * dir[0], mp[1] + half * dir[1]],
        };
      }
      return out;
    }
    if (m.anchor === 'page') return null;
    const O = this.frame.origin;
    for (let i = 0; i < N_ITEMS; i++) {
      const p = m.part === 'midpoint' ? this.point(i, 'midpoint') : this.selPoint(i, m.part, m.reading);
      if (m.reading === 'magnitude') {
        out[i] = { A: [O[0], O[1]], B: p };
        continue;
      }
      const rel: Pt2N = [p[0] - O[0], p[1] - O[1]];
      const axis = m.reading === 'projPar' ? this.w : this.u;
      const t = rel[0] * axis[0] + rel[1] * axis[1];
      out[i] = { A: [O[0] + t * axis[0], O[1] + t * axis[1]], B: p };
    }
    return out;
  }
}
