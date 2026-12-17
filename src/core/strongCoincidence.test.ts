// src/core/strongCoincidence.test.ts — adversarial gate for the STRONG (same-ink-path) coincidence
// mode (config.bonuses.coincidence.mode; CONCEPT §7; measurements/paths.ts).
//
// The weak bonus's verified blind spot: it cannot distinguish an AXIS (identity by construction)
// from a COLLAPSE (identity by degeneration) — the dot-plot and mid-anchor traps that forced the
// weight down to 0.2. Strong = weak × path-alignment × ink. SORTED CENSUS (2026-07-17, repinned
// via scratch/probe_census_repin.ts §§3-7): the carriers are the sorted set (upper y, |rise|,
// left/right x, near/far dist …), point paths run through SOFT-SELECTED endpoints (ε_sort blend
// feet — paths.ts header), and |run|/|rise| are midpoint-cross chords. The promised consequences:
//   • grounded golden bars: the upper-y ≡ |rise| ≡ length triple's paths coincide up to the
//     ε_sort feet (overlap within 1e-3 of the mean ink gate; ≈ 1 for bars taller than θ_ink);
//   • floating bars: (upper y, length) dies — the plumb starts on the AXIS, the ink floats —
//     while (|rise|, length) survives BIT-EXACTLY (the midpoint-cross |rise| chord IS a vertical
//     mark's ink, wherever it floats);
//   • dot-plot collapse: the ink gate zeroes EVERY pair exactly — bonus EXACTLY 0 (the old
//     bearing-fallback dust died with the deferred endpoint bearings + the angleKind split);
//   • mid-anchor trap: the lone (mid-y, length) pair is path-killed; weak mode still cannot see it;
//   • spoke plots: (fr·far dist, length) coincides when segments run origin-ward — radial rulers
//     are honest ink;
//   • golden ORDER coincidence is now the VERTICALITY cluster: at a vertical tie the soft-selected
//     x-channel feet all blend to the midpoint, so left x ≡ right x ≡ mid x is honest shared ink;
//   • orientation symmetry: a path traced backwards is the same ink (kernel-exact), and the
//     x-mirror maps the carrier SET onto itself (left ↦ right) bit-exactly;
//   • the grounding gradient: the bonus pulls a floating baseline toward the axis in BOTH modes;
//   • weak mode + weight 0 stay bit-exact (pinned totals); Value ≈ exact lockstep and the
//     full-score gradcheck hold in strong mode; the tape report bounds the cost.

import { describe, it, expect } from 'vitest';
import { PathCacheExact } from './pathCache';
import { val, backward, type Value } from './autograd/engine';
import { gradcheckBuild } from './autograd/gradcheck';
import { config, type Config, N_ITEMS } from '../config';
import { cloneFigure, segBase, seedToFigure, type Figure } from './figure';
import { scoreExact, scoreValue, type Breakdown } from './score';
import { gradScore } from './gradient';
import { carriers, carrierFor, allCarriers, getMeasurement } from './measurements/registry';
import {
  MeasurementPathsValue,
  MeasurementPathsExact,
  pathOverlap,
  pathOverlapN,
  inkGateOf,
  type PathN,
} from './measurements/paths';
import { frameFromConfig, pageFromConfig } from './frame';
import { ScaleType } from './scale';
import {
  goldenBarChart,
  wellSeparatedData,
  valueScale,
  dotCollapseChart,
  midAnchorTrap,
  spokeChart,
  floatingGoldenBarChart,
  gradedObjective,
  noOcclusion,
} from './fixtures';
import { mulberry32, uniform } from './rng';

const data = wellSeparatedData();
const K = valueScale(data);
const golden = goldenBarChart(data, { k: K, spacing: 10, x0: 5 });
const leavesOf = (f: Figure): Value[] => Array.from(f, (x) => val(x));

// canonical distinct-carrier ids under the v1 geometry (registry dedup, sorted census 2026-07-17:
// the stored-order carriers start/end x/y and the endpoint bearings left the census — lo/hi are
// POST-PROJECTION sorted selectors, |run|/|rise| unsigned)
const LENGTH = 'page.displacement.magnitude';
const RISE = 'page.displacement.projPerp'; // |rise|
const RUN = 'page.displacement.projPar'; // |run|
const UPPER_Y = 'frame.hi.projPerp';
const LOWER_Y = 'frame.lo.projPerp';
const MID_Y = 'frame.midpoint.projPerp';
const LEFT_X = 'frame.lo.projPar';
const RIGHT_X = 'frame.hi.projPar';
const MID_X = 'frame.midpoint.projPar';
const FR_NEAR_DIST = 'frame.lo.magnitude';
const FR_FAR_DIST = 'frame.hi.magnitude';

const strongCfg = (over: Partial<Config['bonuses']['coincidence']> = {}): Config => ({
  ...config,
  bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, mode: 'strong', ...over } },
});
const STRONG = strongCfg();
// 'strong' is the config DEFAULT since the 2026-07-03 promotion; every weak-vs-strong contrast
// below names BOTH modes explicitly so no assertion leans on the default.
const WEAK: Config = {
  ...config,
  bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, mode: 'weak' } },
  // The weak-mode pins document the weak objective under the SORTED census (see the pin block's
  // provenance chain). offPageInk was promoted to 0.5 on 2026-07-13; the pins opt out explicitly
  // so their meaning survives default changes.
  penalties: { ...config.penalties, offPageInk: 0 },
};

const coinOf = (b: Breakdown, key: 'sales' | 'order'): number =>
  b.bonuses.relationCoin.find((r) => r.key === key)!.value;
const pairOf = (b: Breakdown, key: string, id1: string, id2: string) =>
  b.bonuses.pairs.find(
    (p) => p.key === key && ((p.a === id1 && p.b === id2) || (p.a === id2 && p.b === id1)),
  );

/** The recorded strong overlap of two carriers on a figure, composed from the exported pieces. */
function ovOf(f: Figure, id1: string, id2: string, cfg: Config = STRONG): number {
  // through the scorer's own path cache, so the pair gets the gate the score gives it
  const all = carriers(cfg);
  return new PathCacheExact(f, frameFromConfig(cfg), pageFromConfig(cfg), cfg).overlap(carrierFor(id1, all), carrierFor(id2, all))!;
}

/** Mean ink gate of a figure (the ov ceiling of exactly-coincident paths). */
function meanGateOf(f: Figure, cfg: Config = STRONG): number {
  const gate = new MeasurementPathsExact(f, frameFromConfig(cfg), pageFromConfig(cfg)).inkGate(inkGateOf(cfg));
  let m = 0;
  for (let i = 0; i < N_ITEMS; i++) m += gate[i]! / N_ITEMS;
  return m;
}

function build(fill: (i: number) => [number, number, number, number]): Figure {
  const f = new Float64Array(N_ITEMS * 4);
  for (let i = 0; i < N_ITEMS; i++) {
    const b = segBase(i);
    const [sx, sy, ex, ey] = fill(i);
    f[b] = sx;
    f[b + 1] = sy;
    f[b + 2] = ex;
    f[b + 3] = ey;
  }
  return f;
}

// ── the trap geometries (CONCEPT §7 caveats) — PROMOTED to fixtures.ts (2026-07-20, the
// audit-degenerates porting precedent): byte-identical geometry, shared with the look-based
// scoring gates (lookAggregation.test.ts / inkedFraction.test.ts). ──

const dotCollapse = dotCollapseChart(data, K);
const midAnchor = midAnchorTrap(data, K);
const spoke = spokeChart(data, K);
const floating = floatingGoldenBarChart(data, K, 40);

// ── measurement paths: the sorted design table, structurally derived ─────────────

describe('strong coincidence: measurement paths (paths.ts) match the design table under v1 geometry', () => {
  // one loud segment: start (10, 4), end (30, 24) ⇒ mid (20, 14); same on all items.
  // RE-DERIVED 2026-07-17 (sorted census): the sorted point carriers evaluate their path at the
  // SOFT-SELECTED endpoint P_sel = M + (P₁−P₂)·(±h₀), h₀ = (c₁−c₂)/(2·sabs(c₁−c₂, ε_sort)) in
  // the carrier's OWN channel — the expectations below recompute that design formula
  // INDEPENDENTLY (CONCEPT §7 / census-note §7), so the test is design-vs-implementation, not
  // implementation-vs-itself. |run|/|rise| are the midpoint-cross chords (the start-anchored
  // dogleg was an explicit stored-order consumer — retired).
  const f = build(() => [10, 4, 30, 24]);
  const frame = frameFromConfig(config);
  const page = pageFromConfig(config);
  const P = (id: string): PathN => {
    const paths = new MeasurementPathsExact(f, frame, page);
    return paths.pathsFor(getMeasurement(id))![0]!;
  };
  const eps = config.census.epsSort;
  const sabs = (t: number): number => Math.sqrt(t * t + eps * eps);
  /** Design-formula soft-selected point for the (10,4)→(30,24) segment, channel value diff t = c₁−c₂. */
  const sel = (t: number, hi: boolean): [number, number] => {
    const h0 = t / (2 * sabs(t));
    const h = hi ? h0 : -h0;
    return [20 + (10 - 30) * h, 14 + (4 - 24) * h];
  };
  const close = (got: PathN, want: PathN): void => {
    expect(got.A[0]).toBeCloseTo(want.A[0], 12);
    expect(got.A[1]).toBeCloseTo(want.A[1], 12);
    expect(got.B[0]).toBeCloseTo(want.B[0], 12);
    expect(got.B[1]).toBeCloseTo(want.B[1], 12);
  };

  it('sorted point x/y/dist paths: ruler/plumb/radial evaluated at the ε-aware soft-selected endpoint', () => {
    // upper y: plumb from the x-axis to the projPerp-channel hi blend (t = 4 − 24 = −20)
    const pUp = sel(-20, true); // ≈ (29.9504, 23.9504): the ε_sort foot sits just shy of the end
    close(P(UPPER_Y), { A: [pUp[0], 0], B: pUp });
    // lower y: same channel, lo blend ≈ (10.0496, 4.0496)
    const pLo = sel(-20, false);
    close(P(LOWER_Y), { A: [pLo[0], 0], B: pLo });
    // right x: ruler from the y-axis; the projPar channel has the SAME t = 10 − 30 = −20
    close(P(RIGHT_X), { A: [0, pUp[1]], B: pUp });
    // far dist: radial ruler to the distance-channel hi blend (t = √(116+ε_len) − √(1476+ε_len))
    const tDist =
      Math.sqrt(10 * 10 + 4 * 4 + config.eps.length) - Math.sqrt(30 * 30 + 24 * 24 + config.eps.length);
    close(P(FR_FAR_DIST), { A: [0, 0], B: sel(tDist, true) });
    // midpoint: univocal, no blend
    close(P(MID_Y), { A: [20, 0], B: [20, 14] });
    // length: the segment's own ink (stored order is exchange-safe through the crossed pairing)
    close(P(LENGTH), { A: [10, 4], B: [30, 24] });
    // |run|/|rise|: the midpoint-cross chords, half-width sabs(disp·d)/2 = √(404)/2 ≈ 10.0499
    const half = sabs(20) / 2;
    close(P(RUN), { A: [20 - half, 14], B: [20 + half, 14] });
    close(P(RISE), { A: [20, 14 - half], B: [20, 14 + half] });
  });

  it('no linear ink-path: angle readings (arcs pending) + origin-free page point projections — and NOTHING else', () => {
    const paths = new MeasurementPathsExact(f, frame, page);
    expect(paths.pathsFor(getMeasurement('page.displacement.angle'))).toBeNull();
    expect(paths.pathsFor(getMeasurement('frame.midpoint.angle'))).toBeNull();
    expect(paths.pathsFor(getMeasurement('page.lo.projPar'))).toBeNull();
    expect(paths.pathsFor(getMeasurement('page.midpoint.projPerp'))).toBeNull();
    // EXHAUSTIVE closure over the whole live census: null exactly on the two documented classes
    for (const c of allCarriers(config)) {
      for (const id of [c.id, ...c.aliases]) {
        const m = getMeasurement(id);
        const expectNull = m.reading === 'angle' || (m.anchor === 'page' && m.part !== 'displacement');
        expect(paths.pathsFor(m) === null, id).toBe(expectNull);
      }
    }
  });

  it('Value twin builds the same endpoints (lockstep of the builders)', () => {
    const pv = new MeasurementPathsValue(leavesOf(f), frame, page);
    const pe = new MeasurementPathsExact(f, frame, page);
    for (const id of [UPPER_Y, LOWER_Y, RIGHT_X, LEFT_X, FR_FAR_DIST, FR_NEAR_DIST, MID_Y, LENGTH, RUN, RISE]) {
      const m = carrierFor(id, carriers(config)).measurement;
      const a = pv.pathsFor(m)!;
      const b = pe.pathsFor(m)!;
      for (let i = 0; i < N_ITEMS; i++) {
        expect(a[i]!.A[0].data).toBeCloseTo(b[i]!.A[0], 12);
        expect(a[i]!.A[1].data).toBeCloseTo(b[i]!.A[1], 12);
        expect(a[i]!.B[0].data).toBeCloseTo(b[i]!.B[0], 12);
        expect(a[i]!.B[1].data).toBeCloseTo(b[i]!.B[1], 12);
      }
    }
    // and the ink gate twins agree
    for (const scope of ['figure', 'item'] as const) {
      const spec = { ...inkGateOf(config), scope };
      const gv = pv.inkGate(spec);
      const ge = pe.inkGate(spec);
      for (let i = 0; i < N_ITEMS; i++) expect(gv[i]!.data).toBeCloseTo(ge[i]!, 12);
    }
  });
});

// ── the overlap kernel: smooth, orientation-symmetric, gradcheckable ─────────────

describe('strong coincidence: overlap kernel (orientation-symmetric smooth min)', () => {
  const sig = config.bonuses.coincidence.sigmaPath;
  const eps = config.eps.absSmooth;
  const p1: PathN = { A: [0, 0], B: [0, 30] };
  const p2: PathN = { A: [3, 1], B: [2, 28] };

  it('a path traced backwards is the same ink: swapping either path\'s endpoints is bit-exact', () => {
    // KEPT verbatim (2026-07-17): this kernel-level reversal bit-exactness is the template the
    // figure-level exchange-invariance gates (exchangeInvariance.test.ts) build on.
    const rev = (p: PathN): PathN => ({ A: p.B, B: p.A });
    expect(pathOverlapN(rev(p1), p2, sig, eps)).toBe(pathOverlapN(p1, p2, sig, eps));
    expect(pathOverlapN(p1, rev(p2), sig, eps)).toBe(pathOverlapN(p1, p2, sig, eps));
    expect(pathOverlapN(rev(p1), rev(p2), sig, eps)).toBe(pathOverlapN(p1, p2, sig, eps));
  });

  it('identical paths ⇒ ov ≈ 1 (ε-rounding only); separation decays monotonically at σ_path scale', () => {
    expect(pathOverlapN(p1, p1, sig, eps)).toBeGreaterThan(0.999999);
    expect(pathOverlapN(p1, p1, sig, eps)).toBeLessThan(1 + 1e-6);
    let prev = Infinity;
    for (const off of [0, 2, 5, 10, 20, 40]) {
      const shifted: PathN = { A: [off, 0], B: [off, 30] };
      const ov = pathOverlapN(p1, shifted, sig, eps);
      expect(ov).toBeLessThan(prev + 1e-12);
      prev = ov;
    }
    expect(pathOverlapN(p1, { A: [40, 0], B: [40, 30] }, sig, eps)).toBeLessThan(1e-10);
  });

  it('gradcheck: pathOverlap is smooth in all 8 endpoint coordinates (mid-slope region)', () => {
    const x = [0, 0, 0, 30, 3, 1, 2, 28];
    const rep = gradcheckBuild(
      (l) =>
        pathOverlap(
          { A: [l[0]!, l[1]!], B: [l[2]!, l[3]!] },
          { A: [l[4]!, l[5]!], B: [l[6]!, l[7]!] },
          sig,
          eps,
        ),
      x,
      { h: config.gradcheck.epsFD, tol: config.gradcheck.tol },
    );
    expect(rep.relL2).toBeLessThan(config.gradcheck.tol);
  });

  it('Value twin agrees with the exact twin', () => {
    const lift = (p: PathN) => ({ A: [val(p.A[0]), val(p.A[1])] as const, B: [val(p.B[0]), val(p.B[1])] as const });
    expect(pathOverlap(lift(p1), lift(p2), sig, eps).data).toBeCloseTo(pathOverlapN(p1, p2, sig, eps), 14);
  });
});

// ── the promised consequences, pair by pair ──────────────────────────────────────

describe('strong coincidence: axis vs collapse — the expected consequences', () => {
  it('grounded golden: the sales triple\'s paths coincide up to the ε_sort feet (ov within 1e-3 of the ink gate)', () => {
    // RE-DERIVED 2026-07-17: the pure-gate identity (per-item ov exactly 1) now holds only up to
    // the soft-selected feet — each blend point sits an ε²/(2·sabs)-scale step off the physical
    // endpoint, costing < 1e-3 of overlap on the shortest bars. Measured (probe §3):
    // meanGate 0.77290708902771110; upper-y≡length 0.77282106470645118;
    // upper-y≡|rise| 0.77236616312695672; |rise|≡length 0.77265404761128675.
    // 2026-12-15 (figure-wide ink gate): the golden as a whole is far above θ_ink, so EVERY bar —
    // the shortest included — counts in full (meanGate ≈ 1, was 0.773 bar by bar).
    const meanGate = meanGateOf(golden);
    expect(meanGate).toBeGreaterThan(0.99);
    for (const [a, b] of [
      [UPPER_Y, LENGTH],
      [UPPER_Y, RISE],
      [RISE, LENGTH],
    ] as const) {
      // (3e-3: the shortest bars, where the ε feet cost most, now count in full)
      expect(Math.abs(ovOf(golden, a, b) - meanGate), `${a}~${b}`).toBeLessThan(3e-3);
      expect(ovOf(golden, a, b)).toBeGreaterThan(0.75);
    }
    // bars taller than θ_ink push the gate to 1: pairwise strong ≈ 1 (k = 1 ⇒ min height 10;
    // measured 0.9788 both — the residue is the gate's smallest-bar tail plus the ε feet)
    const tall = goldenBarChart(data, { k: 1, spacing: 10, x0: 5 });
    expect(ovOf(tall, UPPER_Y, LENGTH)).toBeGreaterThan(0.95);
    expect(ovOf(tall, RISE, LENGTH)).toBeGreaterThan(0.95);
  });

  it('FLOATING bars: (upper y, length) ≈ 0 — plumb from the axis vs floating ink — while (|rise|, length) SURVIVES', () => {
    expect(ovOf(floating, UPPER_Y, LENGTH)).toBeLessThan(1e-12); // measured 9.8e-15
    expect(ovOf(floating, LOWER_Y, RISE)).toBeLessThan(1e-12); // the lower-y plumb is not the chord either
    // the midpoint-cross |rise| chord IS a vertical mark's ink wherever it floats: BIT-equal to
    // the grounded value (measured Object.is-equal — the chord construction is translation-covariant
    // and the overlap reads only relative geometry)
    expect(ovOf(floating, RISE, LENGTH)).toBe(ovOf(golden, RISE, LENGTH));
    expect(ovOf(floating, RISE, LENGTH)).toBeGreaterThan(0.75);
    // and the breakdown shows exactly that: |rise|≡length listed, upper-y≡length gone
    const b = scoreExact(floating, data, STRONG);
    expect(pairOf(b, 'sales', RISE, LENGTH)).toBeDefined();
    expect(pairOf(b, 'sales', RISE, LENGTH)!.overlap).toBeGreaterThan(0.75);
    expect(pairOf(b, 'sales', UPPER_Y, LENGTH)).toBeUndefined(); // gated below display dust
  });

  it('DOT-PLOT COLLAPSE: the ink gate zeroes EVERY pair exactly — the strong bonus is EXACTLY 0', () => {
    const paths = new MeasurementPathsExact(dotCollapse, frameFromConfig(config), pageFromConfig(config));
    for (const scope of ['figure', 'item'] as const) {
      const gate = paths.inkGate({ ...inkGateOf(config), scope });
      for (let i = 0; i < N_ITEMS; i++) expect(gate[i]).toBe(0); // ‖disp‖² = 0 ⇒ g = 0 EXACTLY
    }
    expect(ovOf(dotCollapse, LEFT_X, RIGHT_X)).toBe(0);
    expect(ovOf(dotCollapse, MID_Y, UPPER_Y)).toBe(0);
    const bs = scoreExact(dotCollapse, data, STRONG);
    const bw = scoreExact(dotCollapse, data, WEAK);
    // the weak trap is still REAL, though the ε_sort tie split already shades it (upper y sits
    // +ε/2 off mid y at a collapse): measured weak coin sales 0.1988 / order 0.3216
    expect(coinOf(bw, 'sales')).toBeGreaterThan(0.15);
    expect(coinOf(bw, 'order')).toBeGreaterThan(0.3);
    // …and strong closes it COMPLETELY: no weak-formula fallback rows remain — the old
    // endpoint-bearing dust died with the deferred cells (census reduction §4.1), and the two
    // surviving angle carriers never pair (angleKind split) — so the bonus is bit-zero.
    expect(coinOf(bs, 'sales')).toBe(0);
    expect(coinOf(bs, 'order')).toBe(0);
    expect(bs.bonuses.coincidence).toBe(0);
    expect(bs.bonuses.pairs).toEqual([]);
  });

  it('MID-ANCHOR TRAP: (mid-y, length) is path-killed; the legitimate (|rise|, length) persists', () => {
    // RE-DERIVED 2026-12-15: mid y vs length is a MIXED pair (point vs extent), now gated by the
    // visible-mark gate, so the trap's SHORT bars — whose paths sit within σ_path anyway — count
    // in full: ov 0.0915 → 0.235. Still path-killed on every bar taller than σ_path, and the
    // relation's coincidence barely moves (0.1214 → 0.1219: the honest |rise| ≡ length dominates).
    expect(ovOf(midAnchor, MID_Y, LENGTH)).toBeLessThan(0.3);
    expect(ovOf(midAnchor, MID_Y, LENGTH)).toBeLessThan(ovOf(midAnchor, RISE, LENGTH) / 3);
    expect(ovOf(midAnchor, RISE, LENGTH)).toBeGreaterThan(0.75);
    const b = scoreExact(midAnchor, data, STRONG);
    const trapPair = pairOf(b, 'sales', MID_Y, LENGTH);
    const risePair = pairOf(b, 'sales', RISE, LENGTH);
    expect(risePair!.contribution).toBeGreaterThan(0.5);
    expect(trapPair === undefined || trapPair.contribution < risePair!.contribution / 3).toBe(true);
    // the recorded overlap is EXACTLY the exported composition (single source of truth)
    if (trapPair !== undefined) {
      expect(trapPair.overlap).toBeCloseTo(ovOf(midAnchor, MID_Y, LENGTH), 12);
    }
  });

  it('SPOKE PLOT: origin-ward segments make (fr·far dist, length) honest coincident ink', () => {
    // fr·end dist → fr·far dist (sorted census): the tip IS the far endpoint of an origin needle
    expect(ovOf(spoke, FR_FAR_DIST, LENGTH)).toBeGreaterThan(0.75); // measured 0.7728
    // the |run| chord is NOT the radial ink: 0.2222 bar by bar; 0.2875 ink-weighted (2026-12-15 —
    // the near-horizontal LONG spokes, where the chord does lie along the needle, now weigh fully)
    expect(ovOf(spoke, RUN, LENGTH)).toBeLessThan(0.3);
    expect(ovOf(spoke, RUN, LENGTH)).toBeLessThan(ovOf(spoke, FR_FAR_DIST, LENGTH) / 3);
    // the spokes share a hub, and most are short: item visibility (core/occlusion.ts) finds only
    // ~40% of them; the ink-path agreement is the subject here, so judge it with that off
    const b = scoreExact(spoke, data, noOcclusion(STRONG));
    const p = pairOf(b, 'sales', FR_FAR_DIST, LENGTH);
    expect(p).toBeDefined();
    expect(p!.overlap).toBeGreaterThan(0.75);
    expect(p!.contribution).toBeGreaterThan(0.5);
  });

  it('the AXIS is what survives: golden order coincidence is the VERTICALITY cluster (left ≡ right ≡ mid x)', () => {
    // RE-DERIVED 2026-07-17. Old form: start-x ≡ end-x rulers sat at different heights (ov < 0.05)
    // and order flowed through start-x ≡ fr·start dist — both sides consulted the stored order and
    // left the census. Sorted analogue: on a VERTICAL mark the x-channel is a tie, so the
    // soft-selected feet of left x, right x AND mid x all blend to the midpoint — the three rulers
    // are IDENTICAL ink (per-item ov exactly 1; ov = mean gate, measured 0.77290708902771110 = the
    // ceiling bit-for-bit). Verticality, once gated away as different ink, is now the honest axis.
    // 2026-12-15 (figure-wide gate): the ink-weighted mean Σ ov_i·G·w_i/(Σ w_i + ε) of per-item
    // ov exactly 1 is G up to the ε guard (1e-12 / Σ w ≈ 1e-13), no longer bit for bit.
    const meanGate = meanGateOf(golden);
    expect(ovOf(golden, LEFT_X, RIGHT_X)).toBeCloseTo(meanGate, 12);
    expect(ovOf(golden, LEFT_X, MID_X)).toBeCloseTo(meanGate, 12);
    const b = scoreExact(golden, data, STRONG);
    for (const [x, y] of [
      [LEFT_X, MID_X],
      [RIGHT_X, MID_X],
      [LEFT_X, RIGHT_X],
    ] as const) {
      const p = pairOf(b, 'order', x, y);
      expect(p, `${x} ≡ ${y}`).toBeDefined();
      expect(p!.contribution).toBeGreaterThan(0.5);
    }
    // the RETIRED axis identity's sorted analogue (mid x ≡ fr·near dist — real eq, but the radial
    // ruler is different ink away from the axis foot) survives only as an ink-gated tail:
    expect(ovOf(golden, LEFT_X, FR_NEAR_DIST)).toBeLessThan(0.15); // measured 0.1150
    const tail = pairOf(b, 'order', MID_X, FR_NEAR_DIST);
    // RE-DERIVED 2026-12-13 (visibility threshold): both carriers are now fully salient, so the
    // tail is paid up to its ink overlap (measured 0.1143 vs ov 0.1150; 0.0827 on the graded gate)
    // — still capped by the ink, and a sixth of the verticality pairs (≥ 0.71).
    expect(tail === undefined || tail.contribution < 0.15).toBe(true);
    expect(tail === undefined || tail.contribution <= ovOf(golden, MID_X, FR_NEAR_DIST) + 1e-12).toBe(true);
  });

  it('discrimination the weak mode PROVABLY lacks on the mid-anchor trap; strong separates everything', () => {
    // RE-DERIVED 2026-07-17 (probe §7): weak still TIES golden with the mid-anchor trap
    // (|Δ| = 0.0052 < 0.01 — the blind spot, pinned honestly). The dot-collapse tie is now only
    // PARTIALLY broken by the census itself (the ε_sort tie split shades a point's upper y off its
    // mid y): weak coin 0.1988 vs golden 0.3236 — degraded, but still material. Strong separates
    // ALL of it: golden 0.1854 > 1.5× midAnchor 0.0946; dotCollapse EXACTLY 0.
    const wG = coinOf(scoreExact(golden, data, WEAK), 'sales');
    const wM = coinOf(scoreExact(midAnchor, data, WEAK), 'sales');
    const wD = coinOf(scoreExact(dotCollapse, data, WEAK), 'sales');
    expect(Math.abs(wG - wM)).toBeLessThan(0.01); // the blind spot survives the census change
    expect(wD).toBeGreaterThan(0.15); // the weak dot trap is still material…
    expect(wD).toBeLessThan(wG - 0.05); // …though the ε_sort split shades it (no longer a tie)
    const sG = coinOf(scoreExact(golden, data, STRONG), 'sales');
    const sM = coinOf(scoreExact(midAnchor, data, STRONG), 'sales');
    const sD = coinOf(scoreExact(dotCollapse, data, STRONG), 'sales');
    // golden's grounded stack beats the trap's lone |rise|≡length. RE-DERIVED 2026-12-15 (figure-
    // wide ink gate): the trap's honest pair is no longer docked for its short bars, so it is paid
    // nearly in full (0.965) — measured golden 0.585 vs trap 0.446 (was 0.1854 vs 0.0946). The pun
    // itself stays path-killed (MID-ANCHOR TRAP above).
    expect(sG).toBeGreaterThan(sM + 0.1);
    expect(sD).toBe(0); // a full collapse earns bit-zero (ink gate)
    expect(sM).toBeGreaterThan(0.05); // …while real ink keeps earning
    // and the strong TOTALS rank the legible figure first
    const tG = scoreExact(golden, data, STRONG).total;
    const tM = scoreExact(midAnchor, data, STRONG).total;
    const tD = scoreExact(dotCollapse, data, STRONG).total;
    expect(tG).toBeGreaterThan(tM);
    expect(tM).toBeGreaterThan(tD);
  });

  it('NEAR-collapse pays proportionally: 3-unit whisker "dots" keep < 1/3 of their weak coincidence', () => {
    const whisker = build((i) => {
      const x = 5 + 10 * i;
      const y = K * data.values[i]!;
      return [x, y, x, y + 3];
    });
    const sw = coinOf(scoreExact(whisker, data, WEAK), 'sales');
    const ss = coinOf(scoreExact(whisker, data, STRONG), 'sales');
    expect(sw).toBeGreaterThan(0.1); // the weak bonus still likes it (measured 0.2256)…
    expect(ss).toBeLessThan(sw / 3); // …strong charges the ink gate g(3) = 9/34 ≈ 0.26 on every pair
    // (measured ratio 0.053 — the path misalignments compound the gate)
  });
});

// ── orientation symmetry at figure level ─────────────────────────────────────────

describe('strong coincidence: orientation symmetry (mirrored figure)', () => {
  // RE-AUTHORED 2026-07-17 (sorted census): the x-mirror about the FRAME AXIS (x ↦ −x, a
  // frame-preserving isometry) maps the carrier SET onto itself — left x ↦ −(right x), near/far
  // dist fixed, mid x negated (CONCEPT §5's negation-swap closure). Every unit overlap must land
  // on its SWAPPED partner bit-exactly (IEEE negation is exact and the kernel reads squared
  // distances). The old per-pair invariance under the 120−x page mirror survives at figure level
  // with the same 1e-4 tolerance (the residual asymmetry is the q-side, never the ink).
  const mirror0 = (f: Figure): Figure => {
    const m = cloneFigure(f);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      m[b] = -f[b]!;
      m[b + 2] = -f[b + 2]!;
    }
    return m;
  };
  const mirror120 = (f: Figure): Figure => {
    const m = cloneFigure(f);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      m[b] = 120 - f[b]!;
      m[b + 2] = 120 - f[b + 2]!;
    }
    return m;
  };

  it('SET-LEVEL pairing: the frame-axis mirror sends each unit overlap to its left↔right swap, bit-exactly', () => {
    // spoke has genuine left/right asymmetry (tilted needles), golden exercises the tie blends
    for (const [f, a, b, a2, b2] of [
      [spoke, LEFT_X, FR_NEAR_DIST, RIGHT_X, FR_NEAR_DIST],
      [spoke, RIGHT_X, FR_FAR_DIST, LEFT_X, FR_FAR_DIST],
      [spoke, LEFT_X, MID_X, RIGHT_X, MID_X],
      [golden, LEFT_X, MID_X, RIGHT_X, MID_X],
      [golden, LEFT_X, FR_NEAR_DIST, RIGHT_X, FR_NEAR_DIST],
      [golden, UPPER_Y, LENGTH, UPPER_Y, LENGTH], // y-carriers are fixed points of an x-mirror
    ] as const) {
      expect(ovOf(mirror0(f), a, b), `${a}~${b}`).toBe(ovOf(f, a2, b2));
    }
  });

  it('figure-level bonus is mirror-invariant to 1e-4 in both modes (120−x page mirror)', () => {
    for (const f of [golden, midAnchor]) {
      // residual asymmetry is the q-side only (fRatio carriers see mirrored x), never the ink
      // (measured 4.9e-5 weak / 2.7e-6 strong on golden — probe §7)
      expect(Math.abs(scoreExact(mirror120(f), data, WEAK).bonuses.coincidence - scoreExact(f, data, WEAK).bonuses.coincidence)).toBeLessThan(1e-4);
      expect(
        Math.abs(
          scoreExact(mirror120(f), data, STRONG).bonuses.coincidence -
            scoreExact(f, data, STRONG).bonuses.coincidence,
        ),
      ).toBeLessThan(1e-4);
    }
  });
});

// ── the grounding gradient: the axis-seeking pull ────────────────────────────────

describe('strong coincidence: the grounding gradient (∂bonus/∂baseline restores toward the axis)', () => {
  // RE-STATED exchange-symmetrically 2026-07-17: the pull is measured on the RIGID VERTICAL
  // TRANSLATION direction (the sum over BOTH stored y-leaves of every segment — the derivative
  // w.r.t. the baseline parameter itself), never on the stored start slot alone.
  const baselinePull = (baseline: number, cfg: Config): number => {
    const f = goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline });
    const leaves = leavesOf(f);
    const sv = scoreValue(leaves, data, cfg);
    backward(sv.bonus);
    let g = 0;
    for (let i = 0; i < N_ITEMS; i++) g += leaves[segBase(i) + 1]!.grad + leaves[segBase(i) + 3]!.grad;
    return g;
  };

  it('floating baselines feel a restoring pull in BOTH modes, strengthening as the baseline grounds', () => {
    // RE-DERIVED 2026-07-17 (probe §7): measured pulls (weak / strong):
    //   b=2: −0.005856 / −0.005021;  b=5: −0.002094 / −0.000804;  b=8: −0.001259 / −0.0000943.
    // The old claim "STRICTLY stronger under strong than weak" documented the retired
    // start-anchored plumb geometry and DIED with the census: the strong bonus is now the weak
    // bonus × (ov·gate) ≤ 1 on every pair, so its gradient is the ink-scaled weak pull — smaller
    // in magnitude, same restoring sign. What survives (and is pinned): both modes pull DOWN, and
    // the pull strengthens monotonically as b → 0.
    const weakPulls = [2, 5, 8].map((b) => baselinePull(b, WEAK));
    const strongPulls = [2, 5, 8].map((b) => baselinePull(b, STRONG));
    for (const g of [...weakPulls, ...strongPulls]) expect(g).toBeLessThan(0);
    for (let i = 1; i < 3; i++) {
      expect(Math.abs(weakPulls[i]!)).toBeLessThan(Math.abs(weakPulls[i - 1]!));
      expect(Math.abs(strongPulls[i]!)).toBeLessThan(Math.abs(strongPulls[i - 1]!));
    }
  });
});

// ── weak / off: bit-exact pins of the weak objective ─────────────────────────────

describe('strong coincidence: mode "weak" (explicit) and weight 0 are bit-exact', () => {
  it('the default mode is strong (2026-07-03 promotion), and the knobs keep their documented defaults', () => {
    expect(config.bonuses.coincidence.mode).toBe('strong');
    expect(config.bonuses.coincidence.sigmaPath).toBe(5);
    expect(config.bonuses.coincidence.thetaInk).toBe(5);
  });

  it('weak-mode totals reproduce the pinned SORTED-CENSUS values BIT-EXACTLY (both paths)', () => {
    // PROVENANCE CHAIN: pinned from commit c643315 via scratch/strong_baseline_head.ts
    // (2026-07-03, documentary claim: bit-parity with the pre-strong HEAD); RE-PINNED 2026-07-13
    // via scratch/repin_weak.ts after the W3.2 bearing radius gate; RE-PINNED 2026-07-17 via
    // scratch/probe_census_repin.ts §1 after the SORTED CENSUS (exchange-invariant carriers).
    // NOTE the documentary claim CHANGED at this step: the pre-strong-HEAD bit-parity died with
    // the census — these pins now document the weak objective UNDER THE SORTED CENSUS (mode:
    // 'weak', offPageInk: 0), i.e. that strong-mode machinery and future changes do not silently
    // move weak-mode numbers. The recompute-and-repin protocol on a semantics change is unchanged.
    // RE-PINNED 2026-12-13 (angles.unwrapAtGap): the three random figures each have an angle
    // carrier straddling the ±π cut, whose salience is now read from its widest gap; the golden
    // never straddles (unchanged). Old values reproduce at unwrapAtGap = false (circular.test.ts).
    // 2026-12-13 (visibility threshold): the pins are of the GRADED gate (salience.sharpness = 1),
    // which must keep reproducing them bit for bit; the default k moves them (salienceGate.test.ts).
    const W1: Config = gradedObjective(WEAK);
    expect(scoreExact(golden, data, W1).total).toBe(1.5787770965773167);
    expect(scoreExact(golden, data, W1).bonuses.coincidence).toBe(0.14659009555666086);
    expect(scoreValue(leavesOf(golden), data, W1).total.data).toBe(1.5340843628773770);
    expect(scoreExact(seedToFigure(3), data, W1).total).toBe(0.10969366840314504);
    expect(scoreExact(seedToFigure(7), data, W1).total).toBe(0.08373127643706012);
    expect(scoreExact(seedToFigure(42), data, W1).total).toBe(0.20128601692448317);
  });

  it('weak mode records NO overlap fields; strong mode records them on path pairs only, ∈ [0,1]', () => {
    for (const p of scoreExact(golden, data, WEAK).bonuses.pairs) expect(p.overlap).toBeUndefined();
    const bs = scoreExact(golden, data, STRONG);
    expect(bs.bonuses.pairs.length).toBeGreaterThan(0);
    for (const p of bs.bonuses.pairs) {
      const angle = carrierFor(p.a, carriers(config)).unitClass === 'angle';
      if (angle) expect(p.overlap).toBeUndefined();
      else {
        expect(p.overlap).toBeGreaterThanOrEqual(0);
        expect(p.overlap).toBeLessThanOrEqual(1 + 1e-6);
      }
    }
  });

  it('weight 0 disables strong mode identically to weak: root stays sub(), zero pair nodes', () => {
    const countNodes = (root: Value): number => {
      const seen = new Set<Value>();
      const stack = [root];
      while (stack.length > 0) {
        const n = stack.pop()!;
        if (seen.has(n)) continue;
        seen.add(n);
        for (const c of n._prev) stack.push(c);
      }
      return seen.size;
    };
    const sOff = scoreValue(leavesOf(golden), data, strongCfg({ weight: 0 }));
    const wOff = scoreValue(leavesOf(golden), data, {
      ...config,
      bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, mode: 'weak', weight: 0 } },
    });
    expect(sOff.total._op).toBe('-');
    expect(sOff.total.data === sOff.reward.data - sOff.penalty.data).toBe(true);
    expect(countNodes(sOff.total)).toBe(countNodes(wOff.total));
    const b = scoreExact(golden, data, strongCfg({ weight: 0 }));
    expect(b.total === b.reward - b.penalty).toBe(true);
    expect(b.bonuses.pairs).toEqual([]);
  });

  it('EMPTY/mixed censuses stay finite in strong mode (shifted frame: page projections pair weakly)', () => {
    // a shifted frame splits page/frame point projections into DISTINCT carriers; page ones have
    // no ruler zero ⇒ their pairs fall back to the weak formula (paths.ts header) — must be finite
    const shifted: Config = {
      ...STRONG,
      frame: { ...config.frame, origin: [10, 0] as [number, number] },
    };
    const b = scoreExact(golden, data, shifted);
    expect(Number.isFinite(b.bonuses.coincidence)).toBe(true);
    const gs = gradScore(golden, data, shifted);
    expect(Number.isFinite(gs.score)).toBe(true);
    for (const g of gs.grad) expect(Number.isFinite(g)).toBe(true);
    // and the disabled-everything degenerate case from the weak gate still holds under strong
    const salesIds = allCarriers(shifted)
      .filter((c) => c.stamp === ScaleType.Ratio || c.stamp === ScaleType.Cyclic)
      .map((c) => c.id);
    const cfg: Config = { ...shifted, carriers: { disabled: [...config.carriers.disabled, ...salesIds] } };
    const b2 = scoreExact(golden, data, cfg);
    expect(coinOf(b2, 'sales')).toBe(0);
    expect(Number.isFinite(b2.total)).toBe(true);
  });
});

// ── lockstep + gradcheck + tape report ───────────────────────────────────────────

describe('strong coincidence: lockstep, gradcheck, tape', () => {
  it('Value ≈ exact at small T with strong mode active', () => {
    const cfgT: Config = { ...STRONG, T: 0.002 };
    for (const [name, f] of [
      ['golden', golden],
      ['midAnchor', midAnchor],
      ['spoke', spoke],
      ['random', seedToFigure(5)],
    ] as [string, Figure][]) {
      const sv = scoreValue(leavesOf(f), data, cfgT);
      const se = scoreExact(f, data, cfgT);
      expect(Math.abs(sv.bonus.data - se.bonuses.coincidence), name).toBeLessThan(1e-3);
      expect(Math.abs(sv.total.data - se.total), name).toBeLessThan(0.05);
    }
  });

  it('gradcheck: full score in strong mode (jittered golden and jittered floating baseline)', () => {
    for (const [seed, base] of [
      [77, 0],
      [78, 5], // kernels mid-slope: the ov gradients are ACTIVE here
    ] as const) {
      const rng = mulberry32(seed);
      const f = cloneFigure(goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline: base }));
      for (let i = 0; i < f.length; i++) f[i] = f[i]! + uniform(rng, -0.5, 0.5);
      const rep = gradcheckBuild((leaves) => scoreValue(leaves, data, STRONG).total, Array.from(f), {
        h: config.gradcheck.epsFD,
        tol: 1e-5,
      });
      expect(rep.relL2, `baseline=${base}`).toBeLessThan(1e-5);
    }
  });

  it('tape report: overlaps are cached per pair across relations (strong ≤ 2.2× weak nodes)', () => {
    const countNodes = (root: Value): number => {
      const seen = new Set<Value>();
      const stack = [root];
      while (stack.length > 0) {
        const n = stack.pop()!;
        if (seen.has(n)) continue;
        seen.add(n);
        for (const c of n._prev) stack.push(c);
      }
      return seen.size;
    };
    // explicit weak vs explicit strong: the budget must not lean on whatever the default is
    // (sorted census 2026-07-17: measured 1.87× — the soft-selected feet share their channel
    // blends across lo/hi, keeping the strong tape inside the pre-census 2.2× budget)
    const nWeak = countNodes(scoreValue(leavesOf(golden), data, WEAK).total);
    const nStrong = countNodes(scoreValue(leavesOf(golden), data, STRONG).total);
    console.log(`[strong coincidence] tape nodes: weak=${nWeak} strong=${nStrong} (×${(nStrong / nWeak).toFixed(2)})`);
    expect(nStrong).toBeGreaterThan(nWeak); // the paths ARE on the tape (the pull is differentiable)
    expect(nStrong).toBeLessThan(2.2 * nWeak); // and cached: one overlap per unordered pair, ever
  });
});
