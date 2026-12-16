// src/core/lookAggregation.test.ts — adversarial gates for the LOOK-BASED aggregation unit
// (config.aggregation.unit = 'carriers' | 'looks'; 2026-07-20 design memo §§4-L1, 5, 6).
//
// THE NON-NEGOTIABLE GATE (§6.1): with every new knob at its default ('carriers', residue 1,
// betaHi 64, inkedFraction weight 0) the scorer reproduces the PRE-BUILD certified objective
// BIT-EXACTLY — totals (Object.is), every Breakdown leaf, gradients elementwise, and the tape
// node count. The off-switch is STRUCTURAL (the default dispatch is the literal historical code
// path; the shared MeasurementPaths machinery is constructed lazily at the historical point),
// never a hope that floats cancel.
//
// PIN PROVENANCE: every literal below was recomputed by scratch/repin_look.ts (the
// probe_census_repin.ts protocol). §1 of that script ran on the PRE-build tree (commit 6b8149a)
// to capture the certified expectations, and re-runs bit-identically on the post-build tree;
// §2 recomputes the look-mode values. Never guess a pin — rerun the script.
//
// The other gates (memo §6): residue bounds (§6.2), strict q-monotonicity — the matchBonus-off
// dilution defect must not return through the looks door (§6.3), never-punished redundancy
// (§6.4), and the §2 calibration table asserted numerically (§6.5). The 'looks' formula is
// candidate B of scratch/probe_look_formulas.ts: rel = r·L(β) + (1−r)·L(β_hi),
// L(b) = (1/b)·log(Σcᵢe^{b·qᵢ}/Σcᵢ), cᵢ = 1/(1 + Σ_{j≠i} ov(i,j)).

import { describe, it, expect } from 'vitest';
import { val, type Value } from './autograd/engine';
import { gradcheckBuild } from './autograd/gradcheck';
import { config as shipped, type Config } from '../config';

// 2026-12-13 (visibility threshold): this file certifies the LOOK machinery against pins taken on
// the graded visibility gate, so it runs the whole objective at salience.sharpness = 1 — that k = 1
// reproduces these pins bit for bit is itself the threshold's off-switch proof. The gate's own
// shape, and what the default k changes (salienceGate.test.ts), are tested there.
const config: Config = gradedObjective(shipped);
import { cloneFigure, seedToFigure, type Figure } from './figure';
import { scoreExact, scoreValue, carriersFor, type Breakdown } from './score';
import { gradScore } from './gradient';
import { carriers } from './measurements/registry';
import { dataRelations } from './assignment';
import { looksAggregateN } from './fidelity/ladder';
import { gapUnwrapShifts } from './fidelity/circular';
import {
  goldenBarChart,
  pageGoldenBarChart,
  saturatedGoldenBarChart,
  dialChart,
  wellSeparatedData,
  valueScale,
  dotCollapseChart,
  midAnchorTrap,
  spokeChart,
  floatingGoldenBarChart,
  xyOrderBars,
  xyOrderBarsControl,
  gradedObjective,
  noOcclusion,
} from './fixtures';
import { mulberry32, uniform } from './rng';

const data = wellSeparatedData();
const K = valueScale(data);
const golden = goldenBarChart(data, { k: K, spacing: 10, x0: 5 });
const floating = floatingGoldenBarChart(data);
const dotCollapse = dotCollapseChart(data);
const midAnchor = midAnchorTrap(data);
const spoke = spokeChart(data);
const leavesOf = (f: Figure): Value[] => Array.from(f, (x) => val(x));

const LOOKS: Config = {
  ...config,
  aggregation: { ...config.aggregation, unit: 'looks' as const },
};
const looksAt = (residue: number): Config => ({
  ...config,
  aggregation: {
    ...config.aggregation,
    unit: 'looks' as const,
    looks: { ...config.aggregation.looks, residue },
  },
});
/** Every new knob EXPLICITLY at its default — must be indistinguishable from plain config. */
const EXPLICIT_DEFAULTS: Config = {
  ...config,
  aggregation: {
    ...config.aggregation,
    unit: 'carriers' as const,
    looks: { residue: 1, betaHi: 64 },
  },
  bonuses: {
    ...config.bonuses,
    inkedFraction: { ...config.bonuses.inkedFraction, weight: 0 },
  },
};

// local helper conventions (strongCoincidence.test.ts:countNodes; exchangeInvariance.test.ts walk)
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

/** Deep Breakdown leaf walk — the exchangeInvariance.test.ts walk EXTENDED with the optional
 *  look-mode leaves (lookWeight / effectiveLooks / bonuses.inkedFraction), so their absence at
 *  defaults is itself asserted (a leaf-count mismatch fails). */
function breakdownLeaves(b: Breakdown): [string, number][] {
  const out: [string, number][] = [];
  out.push(['total', b.total], ['reward', b.reward], ['penalty', b.penalty]);
  out.push(['maxReward', b.maxReward], ['quality', b.quality]);
  out.push(['distinctCarriers', b.distinctCarriers], ['censusSize', b.censusSize]);
  for (const r of b.relations) {
    out.push([`rel.${r.key}.aggregated`, r.aggregated]);
    if (r.effectiveLooks !== undefined) out.push([`rel.${r.key}.effectiveLooks`, r.effectiveLooks]);
    for (const c of r.carriers) {
      const p = `rel.${r.key}.${c.id}`;
      out.push([`${p}.salience`, c.salience], [`${p}.q`, c.q], [`${p}.signedTau`, c.signedTau]);
      if (c.lookWeight !== undefined) out.push([`${p}.lookWeight`, c.lookWeight]);
      for (const rg of c.rungs) out.push([`${p}.rung.${rg.name}.f`, rg.f]);
    }
  }
  for (const p of b.penalties) {
    out.push([`pen.${p.name}.value`, p.value], [`pen.${p.name}.weighted`, p.weighted]);
  }
  out.push(['bonus.coincidence', b.bonuses.coincidence]);
  for (const rc of b.bonuses.relationCoin) out.push([`bonus.relCoin.${rc.key}`, rc.value]);
  for (const pr of b.bonuses.pairs) {
    const p = `bonus.pair.${pr.key}.${pr.a}|${pr.b}`;
    out.push([`${p}.eq`, pr.eq], [`${p}.contribution`, pr.contribution]);
    if (pr.overlap !== undefined) out.push([`${p}.overlap`, pr.overlap]);
  }
  if (b.bonuses.inkedFraction !== undefined) {
    out.push(['bonus.ink.total', b.bonuses.inkedFraction.total]);
    for (const r of b.bonuses.inkedFraction.relations) out.push([`bonus.ink.rel.${r.relation}`, r.value]);
    for (const c of b.bonuses.inkedFraction.carriers) {
      out.push([`bonus.ink.${c.id}.fraction`, c.fraction], [`bonus.ink.${c.id}.contribution`, c.contribution]);
    }
  }
  return out;
}

function diffLeaves(tag: string, base: [string, number][], other: [string, number][]): string[] {
  const out: string[] = [];
  if (base.length !== other.length) {
    out.push(`${tag}: leaf-count mismatch ${base.length} vs ${other.length}`);
    return out;
  }
  for (let i = 0; i < base.length; i++) {
    const [pa, va] = base[i]!;
    const [pb, vb] = other[i]!;
    if (pa !== pb) {
      out.push(`${tag}: leaf path mismatch at ${i}: ${pa} vs ${pb}`);
      return out;
    }
    if (!Object.is(va, vb)) out.push(`${tag}: ${pa} differs: ${va} vs ${vb}`);
    if (out.length > 25) return out;
  }
  return out;
}

const relOf = (b: Breakdown, key: 'sales' | 'order') => b.relations.find((r) => r.key === key)!;
const rowOf = (b: Breakdown, key: 'sales' | 'order', id: string) =>
  relOf(b, key).carriers.find((c) => c.id === id)!;

const LENGTH = 'page.displacement.magnitude';
const RISE = 'page.displacement.projPerp';
const UPPER_Y = 'frame.hi.projPerp';
const MID_Y = 'frame.midpoint.projPerp';
const LEFT_X = 'frame.lo.projPar';
const RIGHT_X = 'frame.hi.projPar';
const MID_X = 'frame.midpoint.projPar';
const FR_FAR_DIST = 'frame.hi.magnitude';
const TRIPLE = [UPPER_Y, RISE, LENGTH];

/** The looks-mode (qs, lookWeights) of a relation, in candidate order (the aggregation's own
 *  order, NOT the breakdown's q-sorted row order). */
function looksVectors(f: Figure, key: 'sales' | 'order'): { qs: number[]; cs: number[]; ids: string[] } {
  const b = scoreExact(f, data, LOOKS);
  const rel = relOf(b, key);
  const cands = carriersFor(dataRelations(data).find((r) => r.key === key)!, carriers(config), config);
  const qs = cands.map((c) => rel.carriers.find((r) => r.id === c.id)!.q);
  const cs = cands.map((c) => rel.carriers.find((r) => r.id === c.id)!.lookWeight!);
  return { qs, cs, ids: cands.map((c) => c.id) };
}

// ── §6.1 the off-switch: bit-exact reproduction of the pre-build certified objective ──

describe('look aggregation §6.1: default knobs reproduce the certified objective bit-exactly', () => {
  // PRE-BUILD PINS: scratch/repin_look.ts §1 run on commit 6b8149a (before any look-based code),
  // re-run bit-identical on the post-build tree. exact = scoreExact total, value = scoreValue
  // total, nodes = tape node count (figure-independent up to the circular read, below).
  // RE-PINNED 2026-12-13 (angles.unwrapAtGap, fidelity/circular.ts): dial and the three random
  // figures have an angle carrier straddling the ±π cut, so its salience is now read from the
  // widest gap; their old values are reproduced bit-exactly at unwrapAtGap = false
  // (circular.test.ts, off-switch). The bar charts and the spoke never straddle: unchanged.
  // RE-SCOPED 2026-12-16 (item visibility, core/occlusion.ts): a new default term; these pins are
  // the objective with it OFF (salience.occlusion.on = false reproduces them bit for bit).
  const OFF = noOcclusion(config);
  const OFF_EXPLICIT = noOcclusion(EXPLICIT_DEFAULTS);
  const PRE_BUILD: [string, Figure, number, number][] = [
    ['pageGolden(+1)', pageGoldenBarChart(data, config, 1), 1.4630419862420092, 1.4234073917629753],
    ['pageGolden(-1)', pageGoldenBarChart(data, config, -1), 1.4458896940620163, 1.4072441774758235],
    ['dial', dialChart(data), 0.21291879259993934, 0.18478476920070566],
    ['spoke', spoke, 0.863818542188389, 0.84067296402871],
    ['random#3', seedToFigure(3), 0.10946564872234293, 0.11882664342605066],
    ['random#7', seedToFigure(7), 0.08359921100013365, 0.07771871791632891],
    ['random#42', seedToFigure(42), 0.2011240732592846, 0.19129859977371935],
  ];
  // The fixed tape, plus one add + one constant per item of each angle carrier the circular read
  // shifts (unwrapAtGapV builds nothing for a carrier that does not straddle).
  const PRE_BUILD_NODES = 65965;
  const nodesFor = (f: Figure): number =>
    PRE_BUILD_NODES +
    carriers(config)
      .filter((c) => c.unitClass === 'angle' && gapUnwrapShifts(c.measurement.extract(f)) !== null)
      .reduce((a, c) => a + 2 * c.measurement.extract(f).length, 0);

  it('exact-path totals Object.is the pre-build pins (default cfg AND explicit-default knobs)', () => {
    for (const [name, f, exact] of PRE_BUILD) {
      expect(Object.is(scoreExact(f, data, OFF).total, exact), `${name} default`).toBe(true);
      expect(Object.is(scoreExact(f, data, OFF_EXPLICIT).total, exact), `${name} explicit`).toBe(true);
    }
  });

  it('Value-path totals Object.is the pre-build pins; tape node count EQUALS the pre-build count', () => {
    for (const [name, f, , value] of PRE_BUILD) {
      const sv = scoreValue(leavesOf(f), data, OFF);
      expect(Object.is(sv.total.data, value), `${name} value total`).toBe(true);
      expect(countNodes(sv.total), `${name} nodes`).toBe(nodesFor(f));
      const svE = scoreValue(leavesOf(f), data, OFF_EXPLICIT);
      expect(Object.is(svE.total.data, value), `${name} explicit value total`).toBe(true);
      expect(countNodes(svE.total), `${name} explicit nodes`).toBe(nodesFor(f));
      expect(sv.inked, `${name} no inked field at defaults`).toBeUndefined();
    }
  });

  it('gradScore: elementwise Object.is between default cfg and explicit-default knobs; pageGolden grads reproduce the pre-build vector', { timeout: 60000 }, () => {
    // Pre-build 48-leaf gradient of pageGolden(+1) — scratch/repin_look.ts §1 (commit 6b8149a).
    const PRE_GRAD = [-0.0001248725786009404, -0.00015705124467510736, -0.00015178458804166196, 0.00004397039764778665, 0.000039339500486858876, -0.0019934054548541302, 0.000040884000808510916, 0.0018228365552460707, 0.000029220997592051577, -0.0003759546912458792, -0.0000359403198532868, 0.0008976021502364782, 0.000013764779833288913, -0.000373196626786765, 0.000011052864077862676, 0.00040977429223917775, 0.0000048458746267706515, -0.0001799620316330664, -0.000026298956139110904, 0.0005276111527417746, 0.00006532428158150413, -0.0009479237556001958, 0.00006697680225786371, 0.0006400350765942699, 0.00009130078043151624, -0.0004978142688571307, 0.000006367019964678662, 0.0012016036054331486, 0.00002804781002720548, -0.00010275211280718117, 3.373252329931726e-7, 0.00035942593612961634, 0.00004206519860731191, -0.00008937760357674789, 0.00003959561248949477, 0.00025508137091212154, -0.0000033885327041715478, -0.0009677715769839287, -0.00002747213770978773, 0.0009847193234776982, 0.000014345892500020502, -0.0003222613716045548, 0.00002208616139300209, 0.0006334224310021295, 0.00014647564673676426, -0.000037794747923507494, 0.00014622111313274038, -0.006444298282043008];
    const gp = gradScore(pageGoldenBarChart(data, config, 1), data, OFF).grad;
    for (let i = 0; i < 48; i++) {
      expect(Object.is(gp[i], PRE_GRAD[i]), `pageGolden pre-build grad leaf ${i}`).toBe(true);
    }
    for (const [name, f] of PRE_BUILD) {
      const g1 = gradScore(f, data, OFF).grad;
      const g2 = gradScore(f, data, OFF_EXPLICIT).grad;
      for (let i = 0; i < 48; i++) {
        expect(Object.is(g1[i], g2[i]), `${name} grad leaf ${i}`).toBe(true);
      }
    }
  });

  it('Breakdown leaf walk: zero diffs between default cfg and explicit-default knobs, and NO look-mode leaves at defaults', () => {
    const fails: string[] = [];
    for (const [name, f] of PRE_BUILD) {
      const base = breakdownLeaves(scoreExact(f, data, OFF));
      fails.push(...diffLeaves(name, base, breakdownLeaves(scoreExact(f, data, OFF_EXPLICIT))));
      // structural absence: the certified Breakdown shape carries no look-mode leaves
      expect(base.some(([p]) => p.includes('lookWeight') || p.includes('effectiveLooks') || p.startsWith('bonus.ink')), name).toBe(false);
    }
    expect(fails).toEqual([]);
  });

  it("looks at residue 1 on the all-ov-zero figure (dotCollapse) is ≈ lseMean — NEAR, not bit: the wmean Σw+ε guard", () => {
    // dotCollapse zeroes EVERY overlap exactly (ink gate: ‖disp‖² = 0), so every cᵢ = 1 exactly
    // and Σc = n exactly — the ONLY divergence from lseMean is lseMeanW's shared Σw+ε guard:
    // (1/β)·log(n/(n+ε)) ≈ ε/(β·n) = 1e-12/(8·14) ≈ 8.9e-15 (measured 8.88e-15 per relation).
    // THIS is why bit-equality is claimed ONLY for the structural 'carriers' branch: the looks
    // formula composes from wmean (the eqGaussN house rule — shared guard by construction), and
    // the guard is a different function from lseMean's plain /n even at identity weights.
    const bC = scoreExact(dotCollapse, data, config);
    const bL = scoreExact(dotCollapse, data, LOOKS);
    for (const key of ['sales', 'order'] as const) {
      const d = Math.abs(relOf(bL, key).aggregated - relOf(bC, key).aggregated);
      expect(d, `${key} diff`).toBeLessThan(2e-14);
      expect(d, `${key} diff is the ε tail, not zero`).toBeGreaterThan(0);
      for (const c of relOf(bL, key).carriers) expect(c.lookWeight, `${key} ${c.id} c=1`).toBe(1);
    }
    expect(relOf(bL, 'sales').effectiveLooks).toBe(14); // Σ of 14 exact 1.0s
  });
});

// ── §6.2 residue bounds ──────────────────────────────────────────────────────────

describe('look aggregation §6.2: residue bounds — the collapse recovers the double-count, the residue caps the duplication', () => {
  it("pageGolden's grounded triple collapses to ≈ one slot and recovers ≈ 99% of the probe's double-count", () => {
    // pins recomputed by scratch/repin_look.ts §2; probe anchors from probe_look_results.json §1.
    const { qs, cs, ids } = looksVectors(pageGoldenBarChart(data, config, 1), 'sales');
    const tripleC = ids.map((id, i) => (TRIPLE.includes(id) ? cs[i]! : null)).filter((x): x is number => x !== null);
    expect(tripleC.length).toBe(3);
    const sigma = tripleC.reduce((a, b) => a + b, 0);
    expect(sigma).toBe(1.0480322856930924); // ≈ ONE multiplicity slot (was 3 under 'carriers')
    // triple-ISOLATED collapse: force the triple's weights to 1 (uncollapsed), keep the rest —
    // the difference is what the collapse saved on the double-counted triple alone.
    const csU = ids.map((id, i) => (TRIPLE.includes(id) ? 1 : cs[i]!));
    const collapsed = looksAggregateN(qs, cs, config.aggregation.beta, 1, config.aggregation.looks.betaHi);
    const uncollapsed = looksAggregateN(qs, csU, config.aggregation.beta, 1, config.aggregation.looks.betaHi);
    expect(collapsed).toBe(relOf(scoreExact(pageGoldenBarChart(data, config, 1), data, LOOKS), 'sales').aggregated);
    const saved = uncollapsed - collapsed;
    expect(saved).toBe(0.09202749642181818);
    // the probe's measured drop-n double-count was +0.09330636512356394: ≥ 95% recovered
    expect(saved).toBeGreaterThan(0.95 * 0.09330636512356394);
    // context: the FULL-relation collapse (0.0492) is smaller than the triple's saving because
    // collapsing the LOW-q verticality cluster raises the mean-form aggregate — both effects are
    // the intended semantics; the double-count itself is gone (the isolated number above).
    const flatAgg = relOf(scoreExact(pageGoldenBarChart(data, config, 1), data, config), 'sales').aggregated;
    expect(flatAgg).toBe(0.7250402079275642); // = the probe's flatAggregate, bit-for-bit
  });

  it('adding a second path-distinct perfect carrier raises the relation by ≤ the residue anchor and > 0', () => {
    const { qs, cs } = looksVectors(golden, 'sales');
    const base = looksAggregateN(qs, cs, config.aggregation.beta, 1, config.aggregation.looks.betaHi);
    const qMax = Math.max(...qs);
    const inc =
      looksAggregateN([...qs, qMax], [...cs, 1], config.aggregation.beta, 1, config.aggregation.looks.betaHi) - base;
    expect(inc).toBe(0.06254221380233105); // recomputed by scratch/repin_look.ts §2
    expect(inc).toBeGreaterThan(0);
    expect(inc).toBeLessThanOrEqual(Math.log(2) / config.aggregation.beta + 1e-12); // ≤ 0.0866 (r=1 anchor)
    // smaller residues shrink the increment toward the (1/β_hi)·log 2 floor, monotonically
    let prev = inc;
    for (const r of [0.5, 0.25, 0.1]) {
      const b2 = looksAggregateN(qs, cs, config.aggregation.beta, r, config.aggregation.looks.betaHi);
      const i2 =
        looksAggregateN([...qs, qMax], [...cs, 1], config.aggregation.beta, r, config.aggregation.looks.betaHi) - b2;
      expect(i2, `residue ${r}`).toBeGreaterThan(0);
      expect(i2, `residue ${r} shrinks`).toBeLessThan(prev);
      prev = i2;
    }
  });
});

// ── §6.3 monotonicity: the dilution defect must not return through the looks door ──

describe('look aggregation §6.3: strictly increasing in every q (no mediocre-carrier dilution)', () => {
  const fdPartial = (qs: number[], cs: number[], i: number, r: number, h = 1e-5): number => {
    const up = qs.slice();
    const dn = qs.slice();
    up[i]! += h;
    dn[i]! -= h;
    return (
      (looksAggregateN(up, cs, config.aggregation.beta, r, config.aggregation.looks.betaHi) -
        looksAggregateN(dn, cs, config.aggregation.beta, r, config.aggregation.looks.betaHi)) /
      (2 * h)
    );
  };

  it("on the real golden's (q, c) vectors: every FD partial strictly > 0, both relations, r ∈ {1, 0.5, 0.1}", () => {
    for (const key of ['sales', 'order'] as const) {
      const { qs, cs, ids } = looksVectors(pageGoldenBarChart(data, config, 1), key);
      for (const r of [1, 0.5, 0.1]) {
        for (let i = 0; i < qs.length; i++) {
          expect(fdPartial(qs, cs, i, r), `${key} ${ids[i]} r=${r}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('200 seeded random (q, ov) draws incl. adversarial shapes: every FD partial strictly > 0', () => {
    const rng = mulberry32(0x100c5);
    let checked = 0;
    for (let draw = 0; draw < 200; draw++) {
      const n = 2 + Math.floor(uniform(rng, 0, 13)); // 2..14
      const qs = Array.from({ length: n }, () => uniform(rng, 0, 1));
      // symmetric ov matrix; adversarial shapes injected on a rotating schedule
      const ov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) ov[i]![j] = ov[j]![i] = uniform(rng, 0, 1);
      if (draw % 3 === 0 && n >= 3) {
        // mediocre carrier next to a strong same-look cluster (the classic dilution door)
        qs[0] = 1; qs[1] = 1; qs[2] = uniform(rng, 0, 0.3);
        ov[0]![1] = ov[1]![0] = 0.95;
      }
      if (draw % 3 === 1 && n >= 3) {
        // non-transitive ov (probe adversarial shape): 1~2 and 1~3 close, 2~3 far
        ov[0]![1] = ov[1]![0] = 0.9;
        ov[0]![2] = ov[2]![0] = 0.9;
        ov[1]![2] = ov[2]![1] = 0.1;
      }
      const cs = Array.from({ length: n }, (_, i) => {
        let s = 1; // ov_ii = 1
        for (let j = 0; j < n; j++) if (j !== i) s += ov[i]![j]!;
        return 1 / s;
      });
      const r = [1, 0.5, 0.1][draw % 3]!;
      for (let i = 0; i < n; i++) {
        expect(fdPartial(qs, cs, i, r), `draw ${draw} q${i} r=${r}`).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

// ── §6.4 never-punished: a redundant channel must never lower the score ──────────

describe('look aggregation §6.4: redundancy is never punished', () => {
  it('xyOrderBars (order in x AND y) ≥ its single-channel control, under looks AND carriers', () => {
    // measured margins (scratch/repin_look.ts §2): looks +0.1762, carriers +0.1728 — the
    // duplicated order channel pays its residue and never fines.
    const dupL = scoreExact(xyOrderBars(), data, LOOKS);
    const ctlL = scoreExact(xyOrderBarsControl(), data, LOOKS);
    expect(dupL.total).toBeGreaterThan(ctlL.total);
    expect(dupL.total - ctlL.total).toBeGreaterThan(0.17);
    expect(relOf(dupL, 'order').aggregated).toBeGreaterThan(relOf(ctlL, 'order').aggregated);
    const dupC = scoreExact(xyOrderBars(), data, config);
    const ctlC = scoreExact(xyOrderBarsControl(), data, config);
    expect(dupC.total).toBeGreaterThan(ctlC.total);
  });

  it('ov-sweep: a perfect redundant pair rel([q,q], ov 0→1) never falls below rel([q]) at any ov', () => {
    // The §6.4 redundant channel is SAME content re-encoded: q₂ = q₁. (For q₂ < q₁ the mean form
    // dilutes below the singleton exactly as the certified 'carriers' LSE already does — the
    // documented pre-existing property; it cannot fire at runtime, where the census n is fixed.)
    const rng = mulberry32(0xa11ce);
    for (let draw = 0; draw < 40; draw++) {
      const q = uniform(rng, 0.05, 1);
      const r = [1, 0.5, 0.1][draw % 3]!;
      const single = looksAggregateN([q], [1], config.aggregation.beta, r, config.aggregation.looks.betaHi);
      for (let s = 0; s <= 20; s++) {
        const ov = s / 20;
        const c = 1 / (1 + ov);
        const pair = looksAggregateN([q, q], [c, c], config.aggregation.beta, r, config.aggregation.looks.betaHi);
        expect(pair, `draw ${draw} q=${q} ov=${ov} r=${r}`).toBeGreaterThanOrEqual(single);
      }
    }
  });
});

// ── §6.5 the calibration table (memo §2), asserted numerically ───────────────────

describe('look aggregation §6.5: the calibration table', () => {
  // pins recomputed by scratch/repin_look.ts §2 (never guessed)
  const bGoldenL = scoreExact(golden, data, LOOKS);
  const bGoldenC = scoreExact(golden, data, config);
  const bFloatL = scoreExact(floating, data, LOOKS);
  const bDotL = scoreExact(dotCollapse, data, LOOKS);
  const bMidL = scoreExact(midAnchor, data, LOOKS);
  const bSpokeL = scoreExact(spoke, data, LOOKS);

  it('grounded golden: the value triple is ≈ ONE look, and the fusion bonus is UNCHANGED (bit-equal)', () => {
    expect(relOf(bGoldenL, 'sales').aggregated).toBe(0.6865889370197615);
    // effectiveLooks 7.59, NOT the naive 14 − 2: the collapse is GRADED (achieved, not
    // structural), and beyond the two exact clusters (value triple, verticality x-triple) the
    // golden's plumb/ruler families overlap PARTIALLY everywhere (mid-y plumb inside the upper-y
    // plumb, x-rulers near the short radial rulers, …) — every ov tail shaves multiplicity.
    // That is the intended semantics: the inverse-row-sum weight prices partial path-sharing
    // partially (probe_look_formulas S4: the graded sweep is the design, not an artifact).
    expect(relOf(bGoldenL, 'sales').effectiveLooks).toBe(7.594580425352495);
    const cSum = TRIPLE.reduce((a, id) => a + rowOf(bGoldenL, 'sales', id).lookWeight!, 0);
    expect(cSum).toBeGreaterThan(0.95); // three carriers, ≈ one slot
    expect(cSum).toBeLessThan(1.15);
    // the equality earns ONCE, via the fusion term — which the unit toggle must not move:
    for (const [name, f] of [['golden', golden], ['floating', floating], ['midAnchor', midAnchor], ['spoke', spoke]] as [string, Figure][]) {
      const cC = scoreExact(f, data, config).bonuses.coincidence;
      const cL = scoreExact(f, data, LOOKS).bonuses.coincidence;
      expect(Object.is(cC, cL), `${name} coincidence bit-equal across unit`).toBe(true);
    }
  });

  it('floating bars: tip-plumb vs length stay TWO looks (the plumb is not collapsed), |rise| ≡ length still one', () => {
    expect(rowOf(bFloatL, 'sales', UPPER_Y).lookWeight).toBe(0.7986370046033369); // NOT in the cluster
    expect(rowOf(bFloatL, 'sales', RISE).lookWeight!).toBeLessThan(0.55); // the chord IS the ink…
    expect(rowOf(bFloatL, 'sales', LENGTH).lookWeight!).toBeLessThan(0.55); // …wherever it floats
    // more looks than the grounded golden: grounding is exactly the look-merging event
    expect(relOf(bFloatL, 'sales').effectiveLooks).toBe(9.648665809552806);
    expect(relOf(bFloatL, 'sales').effectiveLooks!).toBeGreaterThan(relOf(bGoldenL, 'sales').effectiveLooks!);
  });

  it('dot collapse: the ink gate zeroes every ov AND the bonus — no free look-merging for degenerate ink', () => {
    expect(relOf(bDotL, 'sales').effectiveLooks).toBe(14); // every c exactly 1
    for (const c of relOf(bDotL, 'sales').carriers) expect(c.lookWeight).toBe(1);
    expect(bDotL.bonuses.coincidence).toBe(0);
  });

  it('mid-anchor trap: the numerical pun (mid-y ≡ length) stays path-killed; the honest |rise| ≡ length collapses', () => {
    expect(rowOf(bMidL, 'sales', MID_Y).lookWeight).toBe(0.6366277299922124); // NOT merged with length
    expect(rowOf(bMidL, 'sales', MID_Y).lookWeight!).toBeGreaterThan(0.6);
    expect(rowOf(bMidL, 'sales', RISE).lookWeight!).toBeLessThan(0.5); // the legitimate pair merged
    expect(rowOf(bMidL, 'sales', LENGTH).lookWeight!).toBeLessThan(0.5);
  });

  it('spoke: fr·far dist ≡ length collapse toward one look (the radial ruler IS the ink)', () => {
    expect(rowOf(bSpokeL, 'sales', FR_FAR_DIST).lookWeight).toBe(0.3345297201294587);
    expect(rowOf(bSpokeL, 'sales', LENGTH).lookWeight).toBe(0.3361021893813735);
    expect(relOf(bSpokeL, 'sales').effectiveLooks).toBe(6.571289784511955);
  });

  it('verticality cluster: left x ≡ right x ≡ mid x collapse in the ORDER relation (one ruler)', () => {
    // BOUNDARY CASE, registered (memo §2 row 7 / §8 Q4): under the SORTED census a vertical
    // mark's three x-readings run through literally identical ink, so the look analysis merges
    // them — correctly, they are one act. Verticality's separate virtue ("whichever route, same
    // answer" — CRISPNESS) is a different and smaller thing than fusion and is deliberately NOT
    // rewarded here; whether it deserves its own small term is open question §8-Q4.
    for (const id of [LEFT_X, RIGHT_X, MID_X]) {
      expect(rowOf(bGoldenL, 'order', id).lookWeight, id).toBe(0.33619006647815286);
    }
    expect(relOf(bGoldenL, 'order').effectiveLooks).toBe(7.594580425352495);
    expect(relOf(bGoldenL, 'order').aggregated).toBe(0.7492219568473812);
    void bGoldenC;
  });
});

// ── the residue knob is a basin-selection dial (verification pass 2026-07-21) ────

describe('look aggregation: the residue knob flips a golden-vs-trap ranking below r ≈ 0.55 — pinned as a documented hazard', () => {
  // DOCUMENTATION-BY-TEST (the "pinned as a design consequence" precedent): both facts below are
  // MEASURED, not designed — the residue sweep (scratch/verify_look_ranking_rsweep.ts) found the
  // static satG−midAnchor margin monotone in r: +0.025429 (r=1) → −0.000720 (r=0.5) → −0.021638
  // (r=0.1), i.e. midAnchorTrap outranks saturatedGolden for every r ≲ 0.55, while at the
  // CERTIFIED default r=1 every golden still outranks every trap (no inversion anywhere in the
  // 17-figure battery). This gate pins the safe default AND the hazard, so a future residue
  // retune cannot rediscover the flip by accident: any non-1 default goes through the full
  // `npm run accept` promotion protocol (config.aggregation.looks.residue DEFECT HISTORY).
  // Caveat recorded by the sweep: saturatedGolden is the pre-page-era fixture (penalty 0.470,
  // mostly off-page); the page-era goldens keep +0.035..+0.052 over midAnchor even at r=0.5.
  const satG = saturatedGoldenBarChart(data);

  it('r=1 (the certified default): saturatedGolden outranks midAnchorTrap (measured margin +0.025429)', () => {
    const margin = scoreExact(satG, data, looksAt(1)).total - scoreExact(midAnchor, data, looksAt(1)).total;
    expect(margin).toBeGreaterThan(0); // pinned loosely — the DEFAULT ranking must never invert
  });

  it('r=0.5: the inversion EXISTS (midAnchorTrap above saturatedGolden) and deepens at r=0.1', () => {
    // A future fix that removes this inversion is WELCOME — this gate then fails loudly and the
    // hazard note in config.ts gets retired with it (never silently outdated documentation).
    const m05 = scoreExact(satG, data, looksAt(0.5)).total - scoreExact(midAnchor, data, looksAt(0.5)).total;
    expect(m05).toBeLessThan(0); // measured −0.000720: the trap outranks the golden
    const m01 = scoreExact(satG, data, looksAt(0.1)).total - scoreExact(midAnchor, data, looksAt(0.1)).total;
    expect(m01).toBeLessThan(m05); // measured −0.021638: monotone worsening as r falls
  });
});

// ── gradcheck + tape budget ──────────────────────────────────────────────────────

describe('look aggregation: gradcheck and tape budget', () => {
  it('gradcheck: full tape at unit looks (jittered golden r=1; jittered floating r=0.5 — both L terms live)', { timeout: 120000 }, () => {
    for (const [seed, base, r] of [
      [77, 0, 1],
      [78, 40, 0.5], // kernels mid-slope AND the β_hi component on the tape
    ] as const) {
      const rng = mulberry32(seed);
      const f = cloneFigure(goldenBarChart(data, { k: K, spacing: 10, x0: 5, baseline: base }));
      for (let i = 0; i < f.length; i++) f[i] = f[i]! + uniform(rng, -0.5, 0.5);
      const cfg = looksAt(r);
      const rep = gradcheckBuild((leaves) => scoreValue(leaves, data, cfg).total, Array.from(f), {
        h: config.gradcheck.epsFD,
        tol: 1e-5,
      });
      expect(rep.relL2, `baseline=${base} r=${r}`).toBeLessThan(1e-5);
    }
  });

  it('tape budget: looks mode (strong wCoin 0.2) stays within 1.05× the strong tape (shared paths/ovCache)', () => {
    // measured 2026-07-20 (scratch/repin_look.ts §2): strong 65965 → looks 66191, ×1.0034 — the
    // overlaps were ALREADY on the strong tape (one per unordered pair per eval, shared cache);
    // looks adds only the c_i arithmetic and the weighted aggregate.
    const nStrong = countNodes(scoreValue(leavesOf(golden), data, config).total);
    const nLooks = countNodes(scoreValue(leavesOf(golden), data, LOOKS).total);
    console.log(`[look aggregation] tape nodes: strong=${nStrong} looks=${nLooks} (×${(nLooks / nStrong).toFixed(4)})`);
    expect(nLooks).toBeGreaterThan(nStrong); // the weights ARE on the tape (differentiable pull)
    expect(nLooks).toBeLessThan(1.05 * nStrong);
  });
});
