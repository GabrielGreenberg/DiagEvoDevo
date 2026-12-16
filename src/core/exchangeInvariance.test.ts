// src/core/exchangeInvariance.test.ts — THE permanent adversarial gates for exchange symmetry
// (sorted census, design note 2026-07-16 §5; ARCHITECTURE §Verification "Exchange symmetry").
//
// THE invariant: for any figure and ANY subset of segments, swapping the stored endpoints of that
// subset changes the total score — and EVERY Breakdown leaf — by exactly zero, BIT-EXACT
// (Object.is, never toBeCloseTo). This is the permanent negative of the Step-0 probe (PROGRESS
// 2026-07-16), which measured the pre-fix artifact at 18.6–27.7% of the goldens' stored totals:
// the number this suite pins at zero, forever.
//
// Bit-exactness is achievable by construction (readings.ts header): both endpoints flow through
// IDENTICAL formulas, smin/smax are IEEE-commutative, and θ_ax's double-angle identity is computed
// from second-moment components. HOUSE RULE (design note §5): if fp non-associativity ever
// intrudes somewhere in the pipeline, DOCUMENT the measured bound in this file — never weaken the
// gates silently (no toBeCloseTo laundering).
//
// Gates in this file:
//   a. bit-exact subset invariance of every Breakdown leaf (exact path), under the certified
//      strong mode, weak mode, an ALL-penalties-nonzero variant (a zero-weighted term that
//      consulted stored order — frozenDof's old baseline — would hide from a default-weights run;
//      the walk reads RAW penalty values, weight-independent), and fixed scoring mode;
//   b. value-path (optimizer objective) total invariance under the same relabelings;
//   c. scrambled golden ≡ golden, stated by name (subsumed by (a); the design note demands it —
//      the old exploit is dead);
//   d. gradient permutation-equivariance: bit-exact (ZERO tolerance) at the certified DEFAULT
//      config, and within a DOCUMENTED measured bound (≤ 12 ulp, confined to the swapped
//      segment's own coordinates — the house rule's "document the measured bound" applied) with
//      the new look/ink terms active; + an AD=FD gradcheck at a relabeled twin;
//   e. set-level direction symmetry at the extraction level (mirror c ↦ −c sends smax ↦ −smin:
//      upper y ↦ −lower y — CONCEPT §5's negation-swap closure; IEEE negation is exact);
//   f. the RELOCATED ±π cut: θ_ax crosses ±π at PHYSICAL VERTICALITY (tilt = π/2) — a bounded,
//      measured, localized step, never a cliff (dial.test.ts anti-cliff conventions);
//   g. meta: the deep walk itself is falsifiable (mutation guard — a walk that silently skips
//      leaves is the classic false green).

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS, type Config } from '../config';
import { scoreExact, scoreValue, type Breakdown } from './score';
import { buildLeaves, gradScore } from './gradient';
import { cloneFigure, seedToFigure, segBase, SEG, type Figure } from './figure';
import type { DataSet } from './data';
import {
  pageGoldenBarChart,
  saturatedGoldenBarChart,
  loudGoldenBarChart,
  dialChart,
  auditDegenerates,
  wellSeparatedData,
  noOcclusion,
} from './fixtures';
import { gradcheckBuild } from './autograd/gradcheck';
import { getMeasurement } from './measurements/registry';
import { rewardExact } from './fidelity/rungs';
import { cohCeil } from './fidelity/ladder';
import { ScaleType } from './scale';
import { relabelSegment } from '../optim/moves';
import { mulberry32, uniform, type Rng } from './rng';

const data: DataSet = wellSeparatedData();
const vmax = Math.max(...Array.from(data.values));

// ── relabeling helpers ────────────────────────────────────────────────────────────

/** Swap the stored endpoints of every segment in `subset` (ink-identical by construction). */
function swapSubset(f: Figure, subset: readonly number[]): Figure {
  let out = f;
  for (const i of subset) out = relabelSegment(out, i);
  return out;
}

/** Seeded random subset of segments (non-empty). */
function randomSubset(rng: Rng): number[] {
  const s: number[] = [];
  for (let i = 0; i < N_ITEMS; i++) if (uniform(rng, 0, 1) < 0.5) s.push(i);
  if (s.length === 0) s.push(Math.min(N_ITEMS - 1, Math.floor(uniform(rng, 0, N_ITEMS))));
  return s;
}

const GLOBAL_SWAP: readonly number[] = Array.from({ length: N_ITEMS }, (_, i) => i);

/** The adversarial subset battery: every single segment, the all-12 global swap (the probe's
 *  falsified ≈-invariance claim — now exact), and seeded random subsets. */
function subsetsFor(figIdx: number, randoms: number): number[][] {
  const rng = mulberry32(0xc0ffee ^ figIdx);
  const subs: number[][] = [];
  for (let i = 0; i < N_ITEMS; i++) subs.push([i]);
  subs.push([...GLOBAL_SWAP]);
  for (let k = 0; k < randoms; k++) subs.push(randomSubset(rng));
  return subs;
}

// ── the deep walk: EVERY numeric Breakdown leaf, as [path, value] pairs ──────────

function breakdownLeaves(b: Breakdown): [string, number][] {
  const out: [string, number][] = [];
  out.push(['total', b.total], ['reward', b.reward], ['penalty', b.penalty]);
  out.push(['maxReward', b.maxReward], ['quality', b.quality]);
  out.push(['distinctCarriers', b.distinctCarriers], ['censusSize', b.censusSize]);
  for (const r of b.relations) {
    out.push([`rel.${r.key}.aggregated`, r.aggregated]);
    // look-mode leaves (config.aggregation.unit = 'looks', 2026-07-20): absent at defaults —
    // structurally absent leaves keep the certified walk length; present ones are gated too.
    if (r.effectiveLooks !== undefined) out.push([`rel.${r.key}.effectiveLooks`, r.effectiveLooks]);
    for (const c of r.carriers) {
      const p = `rel.${r.key}.${c.id}`;
      out.push([`${p}.salience`, c.salience], [`${p}.q`, c.q], [`${p}.signedTau`, c.signedTau]);
      if (c.lookWeight !== undefined) out.push([`${p}.lookWeight`, c.lookWeight]);
      for (const rg of c.rungs) out.push([`${p}.rung.${rg.name}.f`, rg.f]);
    }
  }
  // RAW penalty values (weight-independent): a weight-0 term that consulted stored order —
  // frozenDof's old start-y baseline — is caught HERE even though it never enters the total.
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
  // inked-fraction leaves (config.bonuses.inkedFraction, 2026-07-20): present only at weight ≠ 0
  if (b.bonuses.inkedFraction !== undefined) {
    out.push(['bonus.ink.total', b.bonuses.inkedFraction.total]);
    for (const r of b.bonuses.inkedFraction.relations) out.push([`bonus.ink.rel.${r.relation}`, r.value]);
    for (const c of b.bonuses.inkedFraction.carriers) {
      out.push([`bonus.ink.${c.id}.fraction`, c.fraction], [`bonus.ink.${c.id}.contribution`, c.contribution]);
    }
  }
  return out;
}

/** Bit-exact comparator: returns human-readable diffs (empty = identical). Structural mismatch
 *  (leaf count / path alignment) is a failure too — a shorter walk must never pass silently.
 *  `cap` truncates the report on regression (the meta gate lifts it to see every family). */
function diffLeaves(tag: string, base: [string, number][], other: [string, number][], cap = 25): string[] {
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
    if (!Object.is(va, vb)) {
      out.push(`${tag}: ${pa} differs: ${va} vs ${vb} (Δ=${vb - va})`);
      if (out.length >= cap) {
        out.push(`${tag}: … (truncated)`);
        return out;
      }
    }
  }
  return out;
}

/** Assert an accumulated diff list is empty, showing the first few failures on regression. */
function expectNoDiffs(fails: string[]): void {
  expect(fails.slice(0, 12), `${fails.length} bit-exactness failures`).toEqual([]);
  expect(fails.length).toBe(0);
}

// ── figures & config variants ────────────────────────────────────────────────────

const FIGURES: [string, Figure][] = [
  ['pageGolden(+1)', pageGoldenBarChart(data, config, 1)],
  ['pageGolden(-1)', pageGoldenBarChart(data, config, -1)],
  ['saturatedGolden', saturatedGoldenBarChart(data)],
  ['loudGolden', loudGoldenBarChart(data)],
  ['dial', dialChart(data)],
  ...auditDegenerates(data).map(({ name, figure }) => [name, figure] as [string, Figure]),
];
for (let s = 11; s < 19; s++) FIGURES.push([`random#${s}`, seedToFigure(s)]);

/** Reduced adversarial battery for the non-default config variants (runtime budget: the
 *  EXHAUSTIVE battery ran in phase 2a's scratch self-check; these gates keep a representative
 *  cross-section — both goldens, the dial's live angle cells, two degenerates, two randoms). */
const REDUCED = ['pageGolden(+1)', 'pageGolden(-1)', 'dial', 'nested ray', 'collinear pileup', 'random#11', 'random#12'];
const reducedFigures = (): [string, Figure][] => FIGURES.filter(([n]) => REDUCED.includes(n));

const cfgWeak: Config = {
  ...config,
  bonuses: { ...config.bonuses, coincidence: { ...config.bonuses.coincidence, mode: 'weak' as const } },
};
// ALL registered penalties at nonzero weight (ARCHITECTURE: "Run it with every registered penalty
// at nonzero weight" — a zero-weighted term that consulted stored order would hide from the
// default-weights TOTAL; the raw-leaf walk catches it either way, the weighted total here too).
const cfgAllPen: Config = {
  ...config,
  penalties: { ...config.penalties, frozenDof: 0.7, economy: 0.3 },
};
const cfgFixed: Config = { ...config, scoring: 'fixed' as const };
// LOOK-BASED aggregation unit (2026-07-20) at residue 0.5 so BOTH L(β) and L(β_hi) build — the
// look weights c = 1/(1+Σov) read the census-canonical measurement paths (ov symmetric,
// orientation-neutral kernel), so the battery must stay bit-exact; the walk above also covers
// the new lookWeight/effectiveLooks leaves.
const cfgLooks: Config = {
  ...config,
  aggregation: {
    ...config.aggregation,
    unit: 'looks' as const,
    looks: { ...config.aggregation.looks, residue: 0.5 },
  },
};
// INKED-FRACTION at a LOUD weight (0.7 — the cfgAllPen stance: weight 0 builds ZERO tape nodes,
// so there would be nothing to gate). Used by the active-terms gradient gate in (d): the term's
// backward pass is where the measured own-coords accumulation asymmetry lives.
const cfgInkLoud: Config = {
  ...config,
  bonuses: { ...config.bonuses, inkedFraction: { ...config.bonuses.inkedFraction, weight: 0.7 } },
};

// ── (a) bit-exact subset invariance: every Breakdown leaf, exact path ─────────────

describe('exchange invariance (a): relabeling ANY subset leaves every Breakdown leaf bit-identical', () => {
  const runBattery = (cfg: Config, figures: [string, Figure][], randoms: number): string[] => {
    const fails: string[] = [];
    figures.forEach(([fname, f], idx) => {
      const base = breakdownLeaves(scoreExact(f, data, cfg));
      for (const sub of subsetsFor(idx, randoms)) {
        const g = swapSubset(f, sub);
        fails.push(...diffLeaves(`${fname} sub=[${sub.join(',')}]`, base, breakdownLeaves(scoreExact(g, data, cfg))));
        if (fails.length > 40) return; // enough evidence on regression
      }
    });
    return fails;
  };

  it('STRONG mode (the certified default): goldens, dial, audit degenerates, 8 random figures', () => {
    expectNoDiffs(runBattery(config, FIGURES, 6));
  });

  it('WEAK coincidence mode: same subsets, same bit-exactness', () => {
    expectNoDiffs(runBattery(cfgWeak, reducedFigures(), 6));
  });

  it('ALL penalties nonzero (frozenDof 0.7, economy 0.3): the weight-0-hiding gotcha is closed', () => {
    expectNoDiffs(runBattery(cfgAllPen, reducedFigures(), 6));
  });

  it('FIXED scoring mode (the repointed fixedCarriers consult no stored order)', () => {
    expectNoDiffs(runBattery(cfgFixed, reducedFigures(), 6));
  });

  it("LOOKS aggregation unit (residue 0.5 — both L terms and the look weights on the walk)", () => {
    expectNoDiffs(runBattery(cfgLooks, reducedFigures(), 6));
  });
});

// ── (b) value-path invariance: the optimizer objective's total ─────────────────────

describe('exchange invariance (b): scoreValue (the optimizer objective) total is bit-identical', () => {
  it('same relabelings, Value-path total Object.is-identical (strong tape)', () => {
    const fails: string[] = [];
    const figures = FIGURES.filter(([n]) =>
      ['pageGolden(+1)', 'saturatedGolden', 'dial', 'nested ray', 'random#11'].includes(n),
    );
    figures.forEach(([fname, f], idx) => {
      const base = scoreValue(buildLeaves(f), data).total.data;
      for (const sub of subsetsFor(0xbeef ^ idx, 4)) {
        const v = scoreValue(buildLeaves(swapSubset(f, sub)), data).total.data;
        if (!Object.is(base, v)) fails.push(`${fname} sub=[${sub.join(',')}]: ${base} vs ${v}`);
      }
    });
    expectNoDiffs(fails);
  });
});

// ── (c) scrambled golden ≡ golden (stated by name, per the design note) ────────────

describe('exchange invariance (c): the scrambled golden IS the golden', () => {
  it('random scrambles of every golden fixture score bit-identically with identical full breakdowns', () => {
    // Subsumed by (a); stated by name because it is the design note's original thought experiment
    // (§1) and the Step-0 probe's headline number (goldens moved 18.6–27.7% pre-fix).
    const fails: string[] = [];
    const goldens: [string, Figure][] = [
      ['pageGolden(+1)', pageGoldenBarChart(data, config, 1)],
      ['pageGolden(-1)', pageGoldenBarChart(data, config, -1)],
      ['saturatedGolden', saturatedGoldenBarChart(data)],
      ['loudGolden', loudGoldenBarChart(data)],
    ];
    goldens.forEach(([fname, f], idx) => {
      const rng = mulberry32(0x601de ^ (idx + 1));
      const base = breakdownLeaves(scoreExact(f, data));
      for (let k = 0; k < 8; k++) {
        const scramble = randomSubset(rng);
        fails.push(
          ...diffLeaves(`${fname} scramble=[${scramble.join(',')}]`, base, breakdownLeaves(scoreExact(swapSubset(f, scramble), data))),
        );
      }
    });
    expectNoDiffs(fails);
  });
});

// ── (d) gradient permutation-equivariance + AD=FD at a relabeled twin ──────────────

describe('exchange invariance (d): gradients permute with the relabeling, bit-exact', () => {
  it('∇S at a relabeled twin equals ∇S at the original with (b,b+1)↔(b+2,b+3) swapped per relabeled segment — ZERO tolerance', () => {
    // Phase 2a verified zero tolerance holds (the backward pass accumulates through the same
    // symmetric formulas); pinned at toBe per the house rule — if fp non-associativity ever
    // intrudes, document the measured bound here instead of loosening silently. (fp
    // non-associativity DID intrude for the NEW look/ink terms' backward pass — its measured
    // bound is documented in the companion active-terms gate below; THIS default-config gate
    // stays ZERO tolerance, re-verified 0/261 subsets bit-exact on a hardened battery,
    // verification pass 2026-07-21.)
    const fails: string[] = [];
    for (let s = 11; s < 15; s++) {
      const f = seedToFigure(s);
      const rng = mulberry32(0xabcd ^ s);
      const subs = [[0], [...GLOBAL_SWAP], randomSubset(rng), randomSubset(rng)];
      for (const sub of subs) {
        const gf = gradScore(f, data).grad;
        const gg = gradScore(swapSubset(f, sub), data).grad;
        const perm = new Float64Array(gg);
        for (const i of sub) {
          const b = segBase(i);
          perm[b + SEG.SX] = gg[b + SEG.EX]!;
          perm[b + SEG.EX] = gg[b + SEG.SX]!;
          perm[b + SEG.SY] = gg[b + SEG.EY]!;
          perm[b + SEG.EY] = gg[b + SEG.SY]!;
        }
        for (let k = 0; k < gf.length; k++) {
          if (!Object.is(gf[k], perm[k])) {
            fails.push(`fig#${s} sub=[${sub.join(',')}] leaf ${k}: ${gf[k]} vs ${perm[k]}`);
          }
        }
      }
    }
    expectNoDiffs(fails);
  });

  it('ACTIVE NEW TERMS (looks r=0.5; inkedFraction 0.7): equivariance within the DOCUMENTED measured bound — own coords ≤ 1e-14 relative, remote coords still bit-exact', { timeout: 180000 }, () => {
    // HOUSE-RULE DOCUMENTATION of a measured fp non-associativity (verification pass 2026-07-21;
    // probes scratch/verify_look_exchange.ts, verify_look_gradstats.ts, verify_look_graddet.ts):
    // with either new term active, REVERSE-MODE accumulation order is no longer exchange-
    // symmetric at the last bit. Measured over 9 figures × 29 subsets × 4 active-term configs
    // (1044 comparisons): ≤ 12 ulp ≈ 2.7e-15 RELATIVE, confined WITHOUT EXCEPTION to the swapped
    // segment's OWN 4 coordinates (own: 153 failing entries, remote: 0); forward totals and every
    // Breakdown leaf stay bit-exact under the same battery, gradScore is deterministic (0 diffs
    // over repeated evals), and the DEFAULT config passes the identical battery 0/261 bit-exact —
    // the asymmetry is introduced by the new terms' backward pass, so the ZERO-tolerance default
    // gate above is untouched. Asserted bound: 1e-14 relative (≈ 3.7× the measured 2.7e-15 —
    // headroom for platform fp variation, still far below display or optimizer-step precision),
    // AND remote coordinates must remain bit-exact: the own-coords confinement is part of the
    // documented signature, not an accident. Anchor case included below: ink 0.7 on
    // pageGolden(+1) sub=[3] measured 6 ulp on seg3.SY/EY (verify_look_graddet.ts minimal pin).
    const REL_BOUND = 1e-14;
    const fails: string[] = [];
    const battery: [string, Config][] = [
      ['looks r=0.5', cfgLooks],
      ['ink 0.7', cfgInkLoud],
    ];
    const figures: [string, Figure][] = [
      ['pageGolden(+1)', pageGoldenBarChart(data, config, 1)],
      ['random#11', seedToFigure(11)],
    ];
    for (const [cname, cfg] of battery) {
      figures.forEach(([fname, f], idx) => {
        const rng = mulberry32(0x1a7e ^ idx);
        const subs = [[3], [0], [...GLOBAL_SWAP], randomSubset(rng)];
        const gf = gradScore(f, data, cfg).grad;
        for (const sub of subs) {
          const gg = gradScore(swapSubset(f, sub), data, cfg).grad;
          const perm = new Float64Array(gg);
          for (const i of sub) {
            const b = segBase(i);
            perm[b + SEG.SX] = gg[b + SEG.EX]!;
            perm[b + SEG.EX] = gg[b + SEG.SX]!;
            perm[b + SEG.SY] = gg[b + SEG.EY]!;
            perm[b + SEG.EY] = gg[b + SEG.SY]!;
          }
          for (let k = 0; k < gf.length; k++) {
            if (Object.is(gf[k], perm[k])) continue;
            if (!sub.includes(Math.floor(k / 4))) {
              // remote leaf: the measured signature says these NEVER drift — bit-exact required
              fails.push(`${cname} ${fname} sub=[${sub.join(',')}] REMOTE leaf ${k}: ${gf[k]} vs ${perm[k]}`);
              continue;
            }
            const rel = Math.abs(gf[k]! - perm[k]!) / Math.max(Math.abs(gf[k]!), Math.abs(perm[k]!));
            if (!(rel <= REL_BOUND)) {
              fails.push(`${cname} ${fname} sub=[${sub.join(',')}] own leaf ${k}: ${gf[k]} vs ${perm[k]} (rel ${rel} > ${REL_BOUND})`);
            }
          }
        }
      });
    }
    expectNoDiffs(fails);
  });

  it('gradcheck: AD=FD at a relabeled twin (house tolerances; measured relL2 2.7e-8, 2026-07-17)', () => {
    const twin = swapSubset(seedToFigure(11), [0, 3, 7]);
    const rep = gradcheckBuild((leaves) => scoreValue(leaves, data).total, Array.from(twin), {
      h: config.gradcheck.epsFD,
      tol: config.gradcheck.tol,
    });
    expect(rep.relL2).toBeLessThan(config.gradcheck.tol);
  });
});

// ── (e) set-level direction symmetry at the extraction level (CONCEPT §5) ──────────

describe('direction symmetry (e): the sorted carrier set is closed under negation-swap, bit-exact', () => {
  // Under a global mirror c ↦ −c, smax ↦ −smin: upper y ↦ −lower y (and left x ↦ −right x under
  // x-negation) — a negation-SWAP between distinct carriers, while the unsigned differential
  // channels (|run|, |rise|, length) and the magnitudes (near/far/mid dist) are invariant.
  // IEEE negation is exact (round(−x) = −round(x); (−t)² = t²), so toBe is achievable.
  // Fixtures are in generic position (no coordinate is exactly 0 at a measured leaf), keeping the
  // ±0 corner of the projection dot products out of play — see the readings.ts signed-zero note.
  const mirrorY = (f: Figure): Figure => {
    const g = cloneFigure(f);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      g[b + SEG.SY] = -g[b + SEG.SY]!;
      g[b + SEG.EY] = -g[b + SEG.EY]!;
    }
    return g;
  };
  const mirrorX = (f: Figure): Figure => {
    const g = cloneFigure(f);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      g[b + SEG.SX] = -g[b + SEG.SX]!;
      g[b + SEG.EX] = -g[b + SEG.EX]!;
    }
    return g;
  };
  const ext = (id: string, f: Figure): Float64Array => getMeasurement(id).extract(f);
  const figures: [string, Figure][] = [
    ['pageGolden(+1)', pageGoldenBarChart(data, config, 1)],
    ['dial', dialChart(data)],
    ['random#31', seedToFigure(31)],
    ['random#32', seedToFigure(32)],
  ];
  // Every identity checked for BOTH anchors where the census defines the cell (page point-class
  // magnitudes are dead cells; near/far/mid dist exist frame-anchored only).
  const checkSwap = (fails: string[], tag: string, m: Figure, f: Figure, idHiM: string, idLoF: string): void => {
    const a = ext(idHiM, m);
    const b = ext(idLoF, f);
    for (let i = 0; i < N_ITEMS; i++) {
      if (!Object.is(a[i], -b[i]!)) fails.push(`${tag}: ${idHiM}(mirror)[${i}] = ${a[i]} ≠ −${idLoF}[${i}] = ${-b[i]!}`);
    }
  };
  const checkInvariant = (fails: string[], tag: string, m: Figure, f: Figure, id: string): void => {
    const a = ext(id, m);
    const b = ext(id, f);
    for (let i = 0; i < N_ITEMS; i++) {
      if (!Object.is(a[i], b[i])) fails.push(`${tag}: ${id} not invariant at [${i}]: ${a[i]} vs ${b[i]}`);
    }
  };

  it('y-negation: upper y ↦ −lower y and lower y ↦ −upper y; x/|run|/|rise|/length/dist leaves invariant', () => {
    const fails: string[] = [];
    for (const [name, f] of figures) {
      const m = mirrorY(f);
      for (const anchor of ['page', 'frame'] as const) {
        checkSwap(fails, `${name}/y`, m, f, `${anchor}.hi.projPerp`, `${anchor}.lo.projPerp`);
        checkSwap(fails, `${name}/y`, m, f, `${anchor}.lo.projPerp`, `${anchor}.hi.projPerp`);
        checkSwap(fails, `${name}/y`, m, f, `${anchor}.midpoint.projPerp`, `${anchor}.midpoint.projPerp`); // univocal: mid y ↦ −mid y
        checkInvariant(fails, `${name}/y`, m, f, `${anchor}.lo.projPar`);
        checkInvariant(fails, `${name}/y`, m, f, `${anchor}.hi.projPar`);
        checkInvariant(fails, `${name}/y`, m, f, `${anchor}.midpoint.projPar`);
        checkInvariant(fails, `${name}/y`, m, f, `${anchor}.displacement.projPar`); // |run|
        checkInvariant(fails, `${name}/y`, m, f, `${anchor}.displacement.projPerp`); // |rise| — sabs erases the negation
        checkInvariant(fails, `${name}/y`, m, f, `${anchor}.displacement.magnitude`); // length
      }
      checkInvariant(fails, `${name}/y`, m, f, 'frame.lo.magnitude'); // near dist
      checkInvariant(fails, `${name}/y`, m, f, 'frame.hi.magnitude'); // far dist
      checkInvariant(fails, `${name}/y`, m, f, 'frame.midpoint.magnitude'); // mid dist
    }
    expectNoDiffs(fails);
  });

  it('x-negation: left x ↦ −right x and right x ↦ −left x; y/|run|/|rise|/length/dist leaves invariant', () => {
    const fails: string[] = [];
    for (const [name, f] of figures) {
      const m = mirrorX(f);
      for (const anchor of ['page', 'frame'] as const) {
        checkSwap(fails, `${name}/x`, m, f, `${anchor}.hi.projPar`, `${anchor}.lo.projPar`);
        checkSwap(fails, `${name}/x`, m, f, `${anchor}.lo.projPar`, `${anchor}.hi.projPar`);
        checkSwap(fails, `${name}/x`, m, f, `${anchor}.midpoint.projPar`, `${anchor}.midpoint.projPar`); // mid x ↦ −mid x
        checkInvariant(fails, `${name}/x`, m, f, `${anchor}.lo.projPerp`);
        checkInvariant(fails, `${name}/x`, m, f, `${anchor}.hi.projPerp`);
        checkInvariant(fails, `${name}/x`, m, f, `${anchor}.midpoint.projPerp`);
        checkInvariant(fails, `${name}/x`, m, f, `${anchor}.displacement.projPar`); // |run| — sabs erases the negation
        checkInvariant(fails, `${name}/x`, m, f, `${anchor}.displacement.projPerp`); // |rise|
        checkInvariant(fails, `${name}/x`, m, f, `${anchor}.displacement.magnitude`); // length
      }
      checkInvariant(fails, `${name}/x`, m, f, 'frame.lo.magnitude');
      checkInvariant(fails, `${name}/x`, m, f, 'frame.hi.magnitude');
      checkInvariant(fails, `${name}/x`, m, f, 'frame.midpoint.magnitude');
    }
    expectNoDiffs(fails);
  });
});

// ── (f) the relocated ±π cut: θ_ax at PHYSICAL VERTICALITY — bounded, localized ────

describe('axial cut (f): θ_ax crossing ±π at tilt = π/2 is a BOUNDED localized step, not a cliff', () => {
  // The design note's flagged risk: the sorted census's axial tilt θ_ax = 2·tilt (mod 2π) moves
  // the angle branch cut from bearing ±π to PHYSICAL VERTICALITY — exactly where bar charts live.
  // Following dial.test.ts's anti-cliff conventions: the fixture is dial-like (needles from a
  // common center, bearings ∝ value, max needle just below vertical) so the tilt carrier genuinely
  // EARNS (measured salience 0.69, q 0.69, sales aggregated 0.45 — an adversarial, live cell, not
  // a quiet one); one needle then crosses verticality. One crossing flips (a) that item's SIDE in
  // fRatio's coherence — bounded by one item's share (2/n)/cohCeil(κ) — and (b) its raw-θ_ax RANK
  // in the ordinal rung — bounded by its 11 pairs: 2·11/66. fIntCirc is wrap-invariant (O(δ)).
  // MEASURED 2026-07-17 (recomputed, never guessed): Δcell = 1.0000 of a 7.5-max cell (derived
  // bound 1.0190), Δint = 7.6e-6, whole-figure Δtotal across the cut = 0.0022, max consecutive
  // sweep step 0.0021. DOCUMENTED LIMITATION: the cut is a localized bounded step by the same
  // wrap treatment as the bearing carriers' (dial.test.ts) — not removed, relocated and bounded.
  const dlt = 0.001;
  const k0 = (Math.PI / 2 - dlt) / vmax; // max-value needle sits at tilt π/2 − δ
  const iMax = Array.from(data.values).indexOf(vmax);
  const TILT = 'page.displacement.angle';
  const mkFig = (bearingMax: number): Figure => {
    const f = new Float64Array(N_ITEMS * 4);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      const th = i === iMax ? bearingMax : k0 * data.values[i]!;
      f[b + SEG.SX] = 50;
      f[b + SEG.SY] = 50;
      f[b + SEG.EX] = 50 + 40 * Math.cos(th);
      f[b + SEG.EY] = 50 + 40 * Math.sin(th);
    }
    return f;
  };
  const before = mkFig(Math.PI / 2 - dlt);
  const after = mkFig(Math.PI / 2 + dlt);

  it('the fixture is adversarial: the tilt cell is salient and earning, and the straddle crosses the cut', () => {
    // the needles share a hub: judge the angle cell with item visibility off (fixtures.ts)
    const tilt = scoreExact(before, data, noOcclusion())
      .relations.find((r) => r.key === 'sales')!
      .carriers.find((c) => c.id === TILT)!;
    expect(tilt.salience).toBeGreaterThan(0.5); // measured 0.6934
    expect(tilt.q).toBeGreaterThan(0.5); // measured 0.6901
    const thB = getMeasurement(TILT).extract(before);
    const thA = getMeasurement(TILT).extract(after);
    expect(thB[iMax]!).toBeGreaterThan(3.1); // ≈ +π − 2δ
    expect(thA[iMax]!).toBeLessThan(-3.1); // ≈ −π + 2δ — the cut is genuinely crossed
  });

  it('cell level: the crossing moves the sales tilt cell by ≤ the derived one-item bound (measured Δ = 1.0000 of max 7.5); int reads THROUGH the cut', () => {
    const thB = getMeasurement(TILT).extract(before);
    const thA = getMeasurement(TILT).extract(after);
    const rb = rewardExact(thB, data.values, ScaleType.Ratio, config, 'angle', undefined, 'axial');
    const ra = rewardExact(thA, data.values, ScaleType.Ratio, config, 'angle', undefined, 'axial');
    const delta = Math.abs(rb.total - ra.total);
    // Same derivation as dial.test.ts's wrap bound (the axial cut is the same wrap, relocated):
    // w_ratio·(2/12)/cohCeil(κ) + w_ord·(2·11/66) + O(δ) for the wrap-invariant int rung.
    const bound =
      config.weights.w_ratio * (2 / 12 / cohCeil(config.ratioSign.kappa)) +
      config.weights.w_ord * ((2 * 11) / 66) +
      0.01;
    console.log(
      `[axial cut] verticality-crossing Δcell = ${delta.toFixed(4)} (derived bound ${bound.toFixed(4)}, cell max 7.5)`,
    );
    expect(delta).toBeLessThan(bound);
    const dInt = Math.abs(rb.rungs.find((r) => r.name === 'int')!.f - ra.rungs.find((r) => r.name === 'int')!.f);
    expect(dInt).toBeLessThan(1e-4); // measured 7.6e-6 — the circular interval rung is wrap-invariant
  });

  it('whole figure: a small tilt sweep through vertical steps the total by at most the salience-gated cell bound, once', () => {
    const steps = 21;
    const half = 0.01; // ±0.01 rad of bearing around verticality, the cut inside the sweep
    let prev: number | null = null;
    let maxStep = 0;
    for (let s = 0; s < steps; s++) {
      const tot = scoreExact(mkFig(Math.PI / 2 - half + (2 * half * s) / (steps - 1)), data).total;
      if (prev !== null) maxStep = Math.max(maxStep, Math.abs(tot - prev));
      prev = tot;
    }
    const straddle = Math.abs(scoreExact(before, data).total - scoreExact(after, data).total);
    console.log(`[axial cut] sweep max consecutive Δtotal = ${maxStep.toFixed(4)}, straddle Δtotal = ${straddle.toFixed(4)}`);
    // 2026-12-13 (angles.unwrapAtGap): the tilt's SALIENCE is now read on its circle, so it no
    // longer jumps at the crossing (it used to jump 0.69 → 0.80 and, by luck, cancel most of the
    // rung steps: measured 0.0022). What remains is the documented one-item step of the ratio and
    // ordinal rungs, bounded per cell (test above) and gated by the now-CONTINUOUS salience: each
    // of the two relations moves by ≤ s·bound/maxRung (LSE aggregation is 1-Lipschitz in each q).
    // Measured 0.0376 against the derived 0.188. Everything else in the sweep stays smooth.
    const s = scoreExact(before, data).relations[0]!.carriers.find((c) => c.id === TILT)!.salience;
    const sAfter = scoreExact(after, data).relations[0]!.carriers.find((c) => c.id === TILT)!.salience;
    expect(Math.abs(s - sAfter)).toBeLessThan(1e-3); // the salience no longer jumps at the cut
    const cellBound =
      config.weights.w_ratio * (2 / 12 / cohCeil(config.ratioSign.kappa)) + config.weights.w_ord * ((2 * 11) / 66) + 0.01;
    const maxRung = config.weights.w_ord + config.weights.w_int + config.weights.w_ratio;
    const bound = (2 * s * cellBound) / maxRung;
    expect(maxStep).toBeLessThan(bound);
    expect(straddle).toBeLessThan(bound);
    // and only the crossing itself steps: the rest of the sweep moves by < 0.001 per step
    let steps2 = 0;
    for (let k = 0; k < 20; k++) {
      const a = scoreExact(mkFig(Math.PI / 2 - half + (2 * half * k) / 20), data).total;
      const b = scoreExact(mkFig(Math.PI / 2 - half + (2 * half * (k + 1)) / 20), data).total;
      if (Math.abs(a - b) >= 1e-3) steps2++;
    }
    expect(steps2).toBe(1);
  });
});

// ── (g) meta: the deep walk is falsifiable (mutation guard) ────────────────────────

describe('meta (g): the deep walk itself detects differences — no silent leaf-skipping', () => {
  // The classic false green of an invariance suite is a walk that quietly skips (or truncates)
  // leaves. These gates falsify the comparator itself: family coverage, 1-ulp sensitivity, and a
  // genuinely-different pair failing in EVERY family.
  const golden = pageGoldenBarChart(data, config, 1);

  it('inventory: the walk covers every Breakdown family, including RAW weight-0 penalty values', () => {
    const leaves = breakdownLeaves(scoreExact(golden, data));
    expect(leaves.length).toBeGreaterThan(150); // measured 173 under the certified default
    const paths = leaves.map(([p]) => p);
    for (const must of ['total', 'reward', 'penalty', 'quality', 'rel.sales.aggregated', 'rel.order.aggregated', 'bonus.coincidence']) {
      expect(paths).toContain(must);
    }
    expect(paths.some((p) => p.includes('.rung.'))).toBe(true);
    expect(paths.some((p) => p.startsWith('bonus.pair.'))).toBe(true);
    // frozenDof ships at weight 0 — its RAW value must still be walked AND be a live number
    // (measured 0.0331 on the golden): the weight-0-hiding gotcha stays closed forever.
    const frozen = leaves.find(([p]) => p === 'pen.frozenDof.value');
    expect(frozen).toBeDefined();
    expect(frozen![1]).toBeGreaterThan(0);
    for (const pen of ['spuriousness', 'economy', 'offPageInk']) {
      expect(paths).toContain(`pen.${pen}.value`);
    }
  });

  it('sensitivity: a single-ulp change in a single leaf is reported', () => {
    const base = breakdownLeaves(scoreExact(golden, data));
    const mutated = base.map(([p, v]) => [p, v] as [string, number]);
    const idx = mutated.findIndex(([, v]) => Number.isFinite(v) && v !== 0);
    mutated[idx] = [mutated[idx]![0], mutated[idx]![1] * (1 + Number.EPSILON)];
    expect(mutated[idx]![1]).not.toBe(base[idx]![1]); // the mutation is real at fp resolution
    const diffs = diffLeaves('ulp', base, mutated);
    expect(diffs.length).toBe(1);
    expect(diffs[0]).toContain(base[idx]![0]);
  });

  it('a genuinely different figure fails in every family (golden vs 1-pu-perturbed golden)', () => {
    const g2 = cloneFigure(golden);
    g2[3] = g2[3]! + 1; // one endpoint y moved 1 page unit — VISIBLE ink change, must fail
    const diffs = diffLeaves('perturbed', breakdownLeaves(scoreExact(golden, data)), breakdownLeaves(scoreExact(g2, data)), Infinity);
    expect(diffs.length).toBeGreaterThan(0);
    for (const family of ['total', 'rel.', 'pen.', 'bonus.']) {
      expect(
        diffs.some((d) => d.includes(` ${family}`) || d.includes(`: ${family}`)),
        `family ${family} must register a diff`,
      ).toBe(true);
    }
    // structural sensitivity: a truncated walk (fewer leaves) is a failure, never a pass
    const base = breakdownLeaves(scoreExact(golden, data));
    expect(diffLeaves('trunc', base, base.slice(0, base.length - 1)).length).toBeGreaterThan(0);
  });
});
