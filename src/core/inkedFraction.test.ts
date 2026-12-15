// src/core/inkedFraction.test.ts — adversarial gates for the INKED-FRACTION (self-demonstration)
// bonus (config.bonuses.inkedFraction; 2026-07-20 design memo §§3.4, 4-L2, 6.6).
//
// The term: a reading whose measurement path is fully inked DEMONSTRATES its own measurement
// (grounded bar's tip-plumb = 100% ink; floating bar = partly empty page; spoke from the origin
// inks its own radial ruler). Registered at weight 0 — the gates here are:
//   (g) weight-0 bit-exactness (the coincidence weight-0-skip pattern, NOT the penalty-registry
//       always-evaluate pattern): zero tape nodes, unchanged root, no breakdown field;
//   (h) §6.6 LONG-RANGE reach: the pull toward the axis persists at b ≥ 20 pu where the Step 0
//       probe measured the coincidence contact force DEAD (probe_look_results.json: pull.bonus
//       0.000000 from b = 15 on; contact range ~9 pu) — that persistence is the term's POINT;
//   (i) graded, collapse-proof: dot collapse earns EXACTLY 0 (ink gate); ink along the ROUTE
//       earns partial credit strictly between floating-empty and grounded;
//   (j) exchange invariance at weight 0.7 (the cfgAllPen precedent): the mirror-pair sampling +
//       midpoint-form point-to-segment distance must survive every endpoint-swap subset,
//       bit-exactly — this is where that construction proves out;
//   (k) full-tape gradcheck with the term ACTIVE.
//
// PIN PROVENANCE: all literals recomputed by scratch/repin_look.ts §2 (never guessed).

import { describe, it, expect } from 'vitest';
import { val, type Value } from './autograd/engine';
import { gradcheckBuild } from './autograd/gradcheck';
import { config, N_ITEMS, type Config } from '../config';
import { cloneFigure, seedToFigure, segBase, type Figure } from './figure';
import { scoreExact, scoreValue, type Breakdown } from './score';
import { carriers, carrierFor } from './measurements/registry';
import { MeasurementPathsExact, MeasurementPathsValue, inkGateOf } from './measurements/paths';
import { frameFromConfig, pageFromConfig } from './frame';
import {
  goldenBarChart,
  pageGoldenBarChart,
  dialChart,
  wellSeparatedData,
  valueScale,
  dotCollapseChart,
  floatingGoldenBarChart,
  gradedObjective,
} from './fixtures';
import { relabelSegment } from '../optim/moves';
import { mulberry32, uniform, type Rng } from './rng';

const data = wellSeparatedData();
const K = valueScale(data);
const golden = goldenBarChart(data, { k: K, spacing: 10, x0: 5 });
const floating = floatingGoldenBarChart(data);
const dotCollapse = dotCollapseChart(data);
const leavesOf = (f: Figure): Value[] => Array.from(f, (x) => val(x));

const withInk = (weight: number, base: Config = config): Config => ({
  ...base,
  bonuses: { ...base.bonuses, inkedFraction: { ...base.bonuses.inkedFraction, weight } },
});
const INK = withInk(0.5);

const UPPER_Y = 'frame.hi.projPerp';
const LENGTH = 'page.displacement.magnitude';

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

/** The exact inked fraction of one carrier, composed from the exported machinery (the ovOf
 *  pattern of strongCoincidence.test.ts — single source of truth). */
function fracOf(f: Figure, id: string, cfg: Config = config): number | null {
  const px = new MeasurementPathsExact(f, frameFromConfig(cfg), pageFromConfig(cfg));
  const m = carrierFor(id, carriers(cfg)).measurement;
  return px.inkedFraction(
    m,
    cfg.bonuses.inkedFraction.inkWidth,
    cfg.bonuses.inkedFraction.samples,
    inkGateOf(cfg),
    cfg.eps.length,
    cfg.eps.absSmooth,
  );
}

const inkTotalOf = (f: Figure, cfg: Config = INK): number =>
  scoreExact(f, data, cfg).bonuses.inkedFraction!.total;

// ── (g) weight 0: bit-exact removal from both paths and the tape ─────────────────

describe('inked fraction (g): weight 0 removes the term bit-exactly (the coincidence pattern)', () => {
  it('exact path: totals bit-equal to the default; no inkedFraction breakdown field', () => {
    for (const f of [golden, floating, seedToFigure(7)]) {
      const b0 = scoreExact(f, data, withInk(0));
      const bDef = scoreExact(f, data);
      expect(Object.is(b0.total, bDef.total)).toBe(true);
      expect(b0.bonuses.inkedFraction).toBeUndefined();
      expect(bDef.bonuses.inkedFraction).toBeUndefined();
    }
  });

  it('value path: node count equal at weight 0, strictly fewer than active; root op unchanged', () => {
    const sv0 = scoreValue(leavesOf(golden), data, withInk(0));
    const svDef = scoreValue(leavesOf(golden), data);
    const svOn = scoreValue(leavesOf(golden), data, INK);
    expect(Object.is(sv0.total.data, svDef.total.data)).toBe(true);
    expect(countNodes(sv0.total)).toBe(countNodes(svDef.total));
    expect(sv0.total._op).toBe(svDef.total._op); // '+' (the coincidence bonus root) — unchanged
    expect(sv0.inked).toBeUndefined();
    expect(svOn.inked).toBeDefined();
    expect(countNodes(svOn.total)).toBeGreaterThan(countNodes(sv0.total)); // the term IS on the tape when on
  });

  it('with BOTH bonus weights 0: root stays sub(), total === reward − penalty bit-exact', () => {
    const cfg00 = withInk(0, {
      ...config,
      bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, weight: 0 } },
    });
    const sv = scoreValue(leavesOf(golden), data, cfg00);
    expect(sv.total._op).toBe('-');
    expect(sv.total.data === sv.reward.data - sv.penalty.data).toBe(true);
    const b = scoreExact(golden, data, cfg00);
    expect(b.total === b.reward - b.penalty).toBe(true);
  });

  it('active shape: per-relation entries + weighted total ≥ 0, fractions ∈ [0,1]', () => {
    const b = scoreExact(golden, data, INK);
    const ink = b.bonuses.inkedFraction!;
    expect(ink.relations.map((r) => r.relation)).toEqual(['sales', 'order']);
    expect(ink.total).toBeGreaterThan(0);
    for (const r of ink.relations) expect(r.value).toBeGreaterThanOrEqual(0);
    for (const c of ink.carriers) {
      expect(c.fraction).toBeGreaterThanOrEqual(0);
      expect(c.fraction).toBeLessThanOrEqual(1);
      expect(c.contribution).toBeGreaterThan(0.01); // the display-truncation contract
    }
    expect(ink.carriers.length).toBeLessThanOrEqual(8); // ≤ 4 per relation
    // total association: (reward − penalty) + coin + ink, pinned float order
    const t1 = b.reward - b.penalty + b.bonuses.coincidence;
    expect(b.total === t1 + ink.total).toBe(true);
  });
});

// ── (h) §6.6 long-range reach: the pull persists where the contact force died ────

describe('inked fraction (h): long-range reach toward the axis (the missing guidance)', () => {
  it('grounded golden earns the gate-ceiling fraction; tall bars ≈ 1; the bonus is never negative', () => {
    // pins: scratch/repin_look.ts §2, RE-PINNED 2026-12-15 (figure-wide ink gate). Bar by bar,
    // the k = 0.1 golden's shortest bars sat BELOW θ_ink = 5 and capped the fraction at the mean
    // ink gate (tip-plumb 0.7916; the k = 1 tall golden 0.9803). Judged across the figure, every
    // bar's ink counts in full: both read 1 up to the ε feet. (gradedObjective reproduces the old.)
    expect(fracOf(golden, UPPER_Y)).toBe(0.9999999923015274);
    expect(fracOf(golden, LENGTH)).toBe(0.9999999922969963); // its own ink: same ceiling
    expect(fracOf(golden, UPPER_Y, gradedObjective())).toBe(0.7915644192084506);
    const tall = goldenBarChart(data, { k: 1, spacing: 10, x0: 5 });
    expect(fracOf(tall, UPPER_Y)).toBe(0.9999999995777743);
    expect(fracOf(tall, UPPER_Y, gradedObjective())).toBe(0.9803058701663732);
    expect(fracOf(tall, UPPER_Y)!).toBeGreaterThan(0.95); // near 1: the self-demonstrating plumb
    for (const b of [0, 5, 10, 20, 40, 60]) {
      expect(inkTotalOf(goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline: b }))).toBeGreaterThanOrEqual(0);
    }
  });

  it('the pull −d(inkBonus)/db is POSITIVE at every baseline 0..60 and persists at b ≥ 20 where the coincidence pull is dead', () => {
    // Step 0 probe (probe_look_results.json groundingProfile): the coincidence pull.bonus is
    // 0.000000 from b = 15 onward (contact range ~9 pu, σ_path = θ_ink = 5). Measured ink pulls
    // (repin §2, weight 0.5): b=10: 1.12e-3, b=20: 2.83e-4, b=40: 6.74e-5, b=60: 2.86e-5 —
    // three-plus orders above the dead contact force, decaying smoothly, never a cliff.
    const pull = (b: number): number => {
      const h = 1e-3;
      const at = (bb: number): number => inkTotalOf(goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline: bb }));
      return -(at(b + h) - at(b - h)) / (2 * h);
    };
    const profile = [0, 5, 10, 20, 40, 60].map((b) => [b, pull(b)] as const);
    for (const [b, p] of profile) expect(p, `pull at b=${b}`).toBeGreaterThan(0);
    const of = (b: number): number => profile.find(([bb]) => bb === b)![1];
    // RE-DERIVED 2026-12-15 (visible-mark ink gate; the bars now count as full ink however short):
    // b=10: 1.07e-3, b=20: 2.28e-4, b=40: 4.76e-5, b=60: 1.49e-5 — still alive far past contact
    // range, decaying smoothly (the reach is the path-proximity kernel's, not the gate's).
    expect(of(20)).toBeGreaterThan(2e-4); // measured 2.83e-4 — ALIVE far beyond the contact range
    expect(of(40)).toBeGreaterThan(4e-5);
    expect(of(60)).toBeGreaterThan(1e-5);
    expect(of(5)).toBeGreaterThan(of(20)); // and strengthens toward the axis
  });
});

// ── (i) graded and collapse-proof ────────────────────────────────────────────────

describe('inked fraction (i): the gate kills degenerate ink; route ink earns partial credit', () => {
  it('dot collapse earns EXACTLY 0 (every ink gate bit-zero)', () => {
    expect(fracOf(dotCollapse, UPPER_Y)).toBe(0);
    expect(fracOf(dotCollapse, LENGTH)).toBe(0);
    const b = scoreExact(dotCollapse, data, INK);
    expect(b.bonuses.inkedFraction!.total).toBe(0);
  });

  it('angle carriers have no fraction (null path — arcs await their strong theory)', () => {
    expect(fracOf(golden, 'page.displacement.angle')).toBeNull();
    expect(fracOf(golden, 'frame.midpoint.angle')).toBeNull();
  });

  it("ink along a floating bar's plumb ROUTE (another bar's ink) earns strictly between floating and grounded", () => {
    // floating bar 0 (x = 5) spans y ∈ [40, 70]; its tip-plumb route is x = 5, y ∈ [0, ~70].
    // Move bar 1's ink onto the route's gap — (5, 0) → (5, 40) — and the fraction must RISE
    // (the route is inked, by whosever ink) yet stay short of the fully-grounded figure
    // (the other eleven plumbs still cross empty page): the GRADED property.
    const crossed = cloneFigure(floating);
    const b1 = segBase(1);
    crossed[b1 + 0] = 5;
    crossed[b1 + 1] = 0;
    crossed[b1 + 2] = 5;
    crossed[b1 + 3] = 40;
    const fFloat = fracOf(floating, UPPER_Y)!;
    const fCross = fracOf(crossed, UPPER_Y)!;
    const fGround = fracOf(golden, UPPER_Y)!;
    expect(fFloat).toBe(0.45192582073814186); // pinned 2026-12-15 (figure-wide gate; 0.40796961523024117 bar by bar)
    expect(fracOf(floating, UPPER_Y, gradedObjective())).toBe(0.40796961523024117);
    expect(fCross).toBeGreaterThan(fFloat + 0.01);
    expect(fCross).toBeLessThan(fGround - 0.01);
  });
});

// ── (j) exchange invariance at weight 0.7 — the mirror-pair + midpoint-form proof ──

describe('inked fraction (j): relabeling any subset leaves every Breakdown leaf bit-identical at weight 0.7', () => {
  // Local replicas of the exchangeInvariance.test.ts battery helpers (house convention: import
  // or replicate; that file's walk is extended with the ink leaves too — this one exercises the
  // term at a LOUD weight, the cfgAllPen precedent).
  const cfgInk = withInk(0.7);

  function swapSubset(f: Figure, subset: readonly number[]): Figure {
    let out = f;
    for (const i of subset) out = relabelSegment(out, i);
    return out;
  }
  function randomSubset(rng: Rng): number[] {
    const s: number[] = [];
    for (let i = 0; i < N_ITEMS; i++) if (uniform(rng, 0, 1) < 0.5) s.push(i);
    if (s.length === 0) s.push(Math.min(N_ITEMS - 1, Math.floor(uniform(rng, 0, N_ITEMS))));
    return s;
  }
  function subsetsFor(figIdx: number, randoms: number): number[][] {
    const rng = mulberry32(0xc0ffee ^ figIdx);
    const subs: number[][] = [];
    for (let i = 0; i < N_ITEMS; i++) subs.push([i]);
    subs.push(Array.from({ length: N_ITEMS }, (_, i) => i));
    for (let k = 0; k < randoms; k++) subs.push(randomSubset(rng));
    return subs;
  }
  function inkLeaves(b: Breakdown): [string, number][] {
    const out: [string, number][] = [];
    out.push(['total', b.total], ['reward', b.reward], ['penalty', b.penalty]);
    const ink = b.bonuses.inkedFraction!;
    out.push(['ink.total', ink.total]);
    for (const r of ink.relations) out.push([`ink.rel.${r.relation}`, r.value]);
    for (const c of ink.carriers) {
      out.push([`ink.${c.id}.fraction`, c.fraction], [`ink.${c.id}.contribution`, c.contribution]);
    }
    return out;
  }

  it('pageGolden pair, dial, floating, two randoms × (singles + global + 6 random subsets): zero diffs', () => {
    const figures: [string, Figure][] = [
      ['pageGolden(+1)', pageGoldenBarChart(data, config, 1)],
      ['pageGolden(-1)', pageGoldenBarChart(data, config, -1)],
      ['dial', dialChart(data)],
      ['floating', floating],
      ['random#11', seedToFigure(11)],
      ['random#12', seedToFigure(12)],
    ];
    const fails: string[] = [];
    figures.forEach(([fname, f], idx) => {
      const base = inkLeaves(scoreExact(f, data, cfgInk));
      for (const sub of subsetsFor(idx, 6)) {
        const other = inkLeaves(scoreExact(swapSubset(f, sub), data, cfgInk));
        if (base.length !== other.length) {
          fails.push(`${fname} sub=[${sub.join(',')}]: leaf count ${base.length} vs ${other.length}`);
          continue;
        }
        for (let i = 0; i < base.length; i++) {
          if (base[i]![0] !== other[i]![0] || !Object.is(base[i]![1], other[i]![1])) {
            fails.push(`${fname} sub=[${sub.join(',')}] ${base[i]![0]}: ${base[i]![1]} vs ${other[i]![1]}`);
          }
        }
        if (fails.length > 30) return;
      }
    });
    expect(fails.slice(0, 12), `${fails.length} bit-exactness failures`).toEqual([]);
    expect(fails.length).toBe(0);
  });

  it('Value twin lockstep: the tape fraction equals the exact fraction (both builders, golden + floating)', () => {
    for (const f of [golden, floating]) {
      const pv = new MeasurementPathsValue(leavesOf(f), frameFromConfig(config), pageFromConfig(config));
      const px = new MeasurementPathsExact(f, frameFromConfig(config), pageFromConfig(config));
      for (const id of [UPPER_Y, LENGTH, 'frame.midpoint.projPerp']) {
        const m = carrierFor(id, carriers(config)).measurement;
        const ik = config.bonuses.inkedFraction;
        const a = pv.inkedFraction(m, ik.inkWidth, ik.samples, inkGateOf(config), config.eps.length, config.eps.absSmooth)!;
        const b = px.inkedFraction(m, ik.inkWidth, ik.samples, inkGateOf(config), config.eps.length, config.eps.absSmooth)!;
        expect(a.data, id).toBeCloseTo(b, 12);
      }
    }
  });
});

// ── (k) gradcheck with the term active ───────────────────────────────────────────

describe('inked fraction: gradcheck', () => {
  it('gradcheck: inked fraction — full tape AD vs FD at weight 0.5, jittered floating golden', { timeout: 300000 }, () => {
    const rng = mulberry32(79);
    const f = cloneFigure(floating); // baseline 40: the presence kernels are mid-slope
    for (let i = 0; i < f.length; i++) f[i] = f[i]! + uniform(rng, -0.5, 0.5);
    const rep = gradcheckBuild((leaves) => scoreValue(leaves, data, INK).total, Array.from(f), {
      h: config.gradcheck.epsFD,
      tol: 1e-5,
    });
    expect(rep.relL2).toBeLessThan(1e-5);
  });
});
