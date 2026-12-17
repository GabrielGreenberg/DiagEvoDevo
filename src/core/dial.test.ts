// src/core/dial.test.ts — adversarial gate for the v2.2 ratio≤cyclic restore at the SCORE level.
//
// A dial/gauge (bearings ∝ value from a common center) is a legitimate encoding and must EARN:
// the tilt carrier's sales cell reaches the full ladder (ratio rung = 1, fIntCirc ≈ 1), mirrored
// dials score identically, rotation keeps the interval rung while honestly degrading ratio (a
// gauge's zero matters). SORTED CENSUS (2026-07-17): tilt is AXIAL (θ_ax = 2·bearing mod 2π), so
// the perfect-gauge claims hold for gauges within a half-turn of AXES (bearing span ≤ π/2); the
// old full-span dial now honestly degrades (pinned below). And the v1 catastrophes must stay
// dead: the ±π wrap moves a cell by a BOUNDED, derived amount (v1: a 0.002 rad rotation collapsed
// a relation reward 5.56 → 0.84); the value-spiral's whispered angles stay salience-gated; random
// bearings earn chance-level fIntCirc; both scoring paths stay in lockstep and the full-score
// gradcheck holds with angle cells live in the sales relation.

import { describe, it, expect } from 'vitest';
import { val, type Value } from './autograd/engine';
import { gradcheckBuild } from './autograd/gradcheck';
import { config, type Config } from '../config';
import { cloneFigure, seedToFigure, type Figure } from './figure';
import { scoreExact, scoreValue, gateExact, type Breakdown, type CarrierScore } from './score';
import { rewardExact, thetaFor } from './fidelity/rungs';
import { fIntCircExact, cohCeil } from './fidelity/ladder';
import { ScaleType } from './scale';
import { carriers, carrierFor } from './measurements/registry';
import { meanN, wvarianceN } from './statsN';
import { wellSeparatedData, dialChart, valueSpiral, pageGoldenBarChart, noOcclusion } from './fixtures';
import { mulberry32, uniform } from './rng';

const data = wellSeparatedData();
const vmax = Math.max(...Array.from(data.values));
const leavesOf = (f: Figure): Value[] => Array.from(f, (x) => val(x));
const TILT = 'page.displacement.angle'; // the canonical tilt carrier (page ≡ frame under v1 geometry)

const salesRow = (b: Breakdown, id: string): CarrierScore =>
  b.relations.find((r) => r.key === 'sales')!.carriers.find((c) => c.id === id)!;
const rung = (row: CarrierScore, name: 'ord' | 'int' | 'ratio'): number =>
  row.rungs.find((r) => r.name === name)!.f;
const extract = (id: string, f: Figure): Float64Array =>
  carrierFor(id, carriers(config)).measurement.extract(f);

describe('dial: a perfect gauge earns the full sales ladder through its ANGLE carrier', () => {
  // RE-DERIVED 2026-07-17 (sorted census, scratch/probe_census_repin.ts §5): tilt is now AXIAL —
  // θ_ax = 2·bearing (mod 2π) — so a gauge is unambiguous to the axial reader only while its
  // bearing span stays within a HALF-TURN of axes (span ≤ π/2 ⇒ axial span ≤ π, no cut crossing).
  // The default 2.5-rad dial doubles to 5 rad, CROSSES the axial cut, and honestly degrades (its
  // needles' axes stop being monotone in v — pinned below). The perfect-gauge claims therefore
  // run on a NO-WRAP gauge: span 1.4 rad (axial 2.8 < π). Measured there: ord = 1.0,
  // int = 0.99141117401410217, ratio = 0.99999999367890102, salience = 0.64437422540310385.
  const SPAN = 1.4;
  const gauge = (): Figure => dialChart(data, { span: SPAN });
  // angle math under test: the gauge's needles share a hub (item visibility off — fixtures.ts)
  const b = scoreExact(gauge(), data, noOcclusion());
  const tilt = salesRow(b, TILT);

  it('sales is scored against the tilt carrier at all three rungs (the lattice edge is live)', () => {
    expect(b.relations.find((r) => r.key === 'sales')!.carriers.length).toBe(14); // nothing blocked
    expect(tilt.stamp).toBe(ScaleType.Cyclic);
    expect(tilt.rungs.map((r) => r.name)).toEqual(['ord', 'int', 'ratio']); // full ladder, not ord-only
  });

  it('ratio rung = 1 (|θ_ax| ∝ v, coherent side) AND fIntCirc ≈ 1 (measured 0.9914 at axial span 2.8)', () => {
    expect(rung(tilt, 'ratio')).toBeGreaterThan(0.999);
    expect(rung(tilt, 'int')).toBeGreaterThan(0.99);
    expect(rung(tilt, 'ord')).toBeGreaterThan(0.999); // axial angles sorted like v (no wrap at 2.8 < π)
    // the int rung really is the circular form on the extracted axial angles — WEIGHTED by the
    // W3.2 radius gate (the dial's needles share one length, so the weights are equal and cancel
    // up to the Σw+ε guard's ~1e-8 footprint; 6 digits, not 12).
    const wTilt = carrierFor(TILT, carriers(config)).measurement.visWeights!(
      gauge(),
      config.salience.thetaBearing,
    );
    expect(rung(tilt, 'int')).toBeCloseTo(
      fIntCircExact(extract(TILT, gauge()), data.values, config.eps.corrVar, wTilt),
      6,
    );
  });

  it('the WRAPPED default gauge (2.5 rad span → axial 5 rad) honestly degrades: the axial reader cannot sort it', () => {
    // The census reduction made this a DESIGN consequence, not a defect: axes identify θ with
    // θ+π, so a gauge sweeping past π/2 in bearing is ambiguous ink. Measured (probe §5):
    // ord = 0.1818, int = 0.8434, ratio = 0.4981, q = 0.4627 — far below the no-wrap gauge.
    const wrapped = salesRow(scoreExact(dialChart(data), data, noOcclusion()), TILT);
    // RE-DERIVED 2026-12-13 (visibility threshold): the gate no longer docks the needle for
    // spread, so q rose to 0.562; the ordering failure (ord < 0.3) is what degrades it.
    expect(rung(wrapped, 'ord')).toBeLessThan(0.3);
    expect(wrapped.q).toBeLessThan(0.6);
    expect(wrapped.q).toBeLessThan(tilt.q - 0.1);
  });

  it('the cell is salient and earns: q ≈ salience (rungs ≈ 1); salience uses θ_axial (radians)', () => {
    // Measured salience 0.6444 / q 0.6425: the axial reader-resolution θ_angleAxial = 0.7 gates a
    // 2.8-rad axial spread to Var/(Var+0.49) ≈ 0.65 — lower than the old bearing-census 0.8+, but
    // q tracks salience to 0.997 (rungs ≈ 1): the gauge earns everything its visibility offers.
    expect(tilt.salience).toBeGreaterThan(0.6);
    expect(tilt.q).toBeGreaterThan(0.6);
    // salience routing verified, not assumed: meanVis · Var_w(θ_ax)/(Var_w(θ_ax)+θ_axial²) on the
    // raw axial angles — the W3.2 radius gate scales angle-carrier salience by the mean visibility
    // (needle length 40 vs θ_bearing 5 ⇒ visFrac = 1600/1625 ≈ 0.985) and weights the variance.
    const th = Array.from(extract(TILT, gauge()));
    const theta = thetaFor('angle', config, 'axial');
    expect(theta).toBe(config.salience.thetaAngleAxial); // angleKind routes the axial resolution
    const wTilt2 = Array.from(
      carrierFor(TILT, carriers(config)).measurement.visWeights!(
        gauge(),
        config.salience.thetaBearing,
      ),
    );
    // 2026-12-13: the gate is the visibility THRESHOLD ρᵏ/(1+ρᵏ), ρ = Var_w/θ² (k = sharpness);
    // at the default k = 4 the needle's salience is 0.914 (0.644 on the graded k = 1 gate).
    expect(tilt.salience).toBeCloseTo(
      meanN(wTilt2) * gateExact(wvarianceN(th, wTilt2), theta, config.salience.sharpness),
      10,
    );
  });

  it('MIRRORED dial (−k) scores identically on every rung (a reversed gauge is legible)', () => {
    const m = salesRow(scoreExact(dialChart(data, { k: -SPAN / vmax }), data, noOcclusion()), TILT);
    for (const name of ['ord', 'int', 'ratio'] as const) {
      expect(rung(m, name), name).toBeCloseTo(rung(tilt, name), 6);
    }
    expect(m.q).toBeCloseTo(tilt.q, 6);
  });

  it('ROTATED dial (+φ): fIntCirc UNCHANGED (a dial\'s zero is arbitrary — interval), ratio honestly degrades', () => {
    const r = salesRow(scoreExact(dialChart(data, { span: SPAN, phase: 0.7 }), data), TILT);
    expect(rung(r, 'int')).toBeCloseTo(rung(tilt, 'int'), 9); // rotation invariance, exact
    expect(rung(r, 'ratio')).toBeLessThan(rung(tilt, 'ratio') - 0.3); // a gauge's zero matters (0.2778 measured)
    // further rotation degrades ratio further while int still holds
    const r2 = salesRow(scoreExact(dialChart(data, { span: SPAN, phase: 1.5 }), data), TILT);
    expect(rung(r2, 'int')).toBeCloseTo(rung(tilt, 'int'), 9);
    expect(rung(r2, 'ratio')).toBeLessThan(rung(r, 'ratio')); // measured 0.0389 < 0.2778
  });
});

describe('dial: the ±π wrap is a BOUNDED localized step, not the v1 cliff (5.56 → 0.84)', () => {
  // One needle crossing |θ| = π flips (a) its SIDE in fRatio's coherence — bounded by one item's
  // share (2/n)/tanh(1/2κ) — and (b) its raw-bearing RANK in the ordinal rung — bounded by its
  // 11 pairs: 2·11/66. fIntCirc is wrap-invariant: its step is O(δ), not O(1). The DERIVED bound:
  //   Δcell ≤ w_ratio·(2/12)/cohCeil(κ) + w_ord·(2·11/66) + O(δ)
  //         = 4·0.1689… + 1·0.3333… ≈ 1.009 of a 7.5-max cell.
  // v1's linear r² on raw bearings collapsed the whole RELATION by 4.72 from a 0.002 rad step.
  const dlt = 0.001;
  const k = (Math.PI - dlt) / vmax; // the max-value needle sits at π − δ
  const before = Array.from(data.values, (x) => k * x);
  const after = before.map((t, i) => (data.values[i]! === vmax ? -(Math.PI - dlt) : t)); // crossed

  it('cell reward moves by ≤ the derived bound (measured Δ = 1.000 of max 7.5; fIntCirc step < 1e-3)', () => {
    const rb = rewardExact(Float64Array.from(before), data.values, ScaleType.Ratio, config, 'angle');
    const ra = rewardExact(Float64Array.from(after), data.values, ScaleType.Ratio, config, 'angle');
    const delta = Math.abs(rb.total - ra.total);
    const bound =
      config.weights.w_ratio * ((2 / 12) / cohCeil(config.ratioSign.kappa)) +
      config.weights.w_ord * ((2 * 11) / 66) +
      0.01; // the O(δ) residue of the wrap-invariant int rung
    console.log(
      `[anti-cliff] wrap-crossing Δcell = ${delta.toFixed(4)} (bound ${bound.toFixed(4)}, cell max 7.5) — v1 cliff was Δ4.72 on the whole relation`,
    );
    expect(delta).toBeLessThan(bound);
    const dInt = Math.abs(rb.rungs.find((r) => r.name === 'int')!.f - ra.rungs.find((r) => r.name === 'int')!.f);
    expect(dInt).toBeLessThan(1e-3); // the circular interval rung reads THROUGH the cut
  });

  it('whole-figure: rotating one needle across ±π moves the TOTAL score by < 0.1 (measured 0.073)', () => {
    const figBefore = dialChart(data, { k });
    const figAfter = cloneFigure(figBefore);
    const iMax = Array.from(data.values).indexOf(vmax);
    figAfter[iMax * 4 + 2] = 50 + 40 * Math.cos(-(Math.PI - dlt));
    figAfter[iMax * 4 + 3] = 50 + 40 * Math.sin(-(Math.PI - dlt));
    const sb = scoreExact(figBefore, data);
    const sa = scoreExact(figAfter, data);
    const delta = Math.abs(sb.total - sa.total);
    console.log(`[anti-cliff] wrap-crossing Δtotal = ${delta.toFixed(4)} — v1: 5.56 → 0.84 (Δ4.72)`);
    expect(delta).toBeLessThan(0.1);
  });
});

describe('dial: honesty gates — whispered angles, chance bearings, degenerate figures', () => {
  it('value spiral STILL scores ≈ 0 sales-from-angle: its 0.22 rad whisper is salience-gated', () => {
    const b = scoreExact(valueSpiral(data), data);
    for (const c of b.relations.find((r) => r.key === 'sales')!.carriers) {
      if (!c.id.includes('angle')) continue;
      expect(c.salience, c.id).toBeLessThan(0.05); // Var(θ) ≈ 0.0048 ≪ θ_ang² = 0.1225
      expect(c.q, c.id).toBeLessThan(0.05);
    }
    // and the audit gate holds WITH the restored edges (page era, 2026-07-13: the PAGE golden —
    // the loud layout is an off-page relic that pays the certified offPageInk charge): golden still crushes the spiral
    expect(scoreExact(pageGoldenBarChart(data), data).total).toBeGreaterThan(b.total + 0.5);
  });

  it('random figures: tilt-vs-sales fIntCirc sits at the two-regressor chance floor, never near 1', () => {
    let acc = 0;
    const N = 30;
    for (let s = 0; s < N; s++) {
      const th = extract(TILT, seedToFigure(s + 300));
      const f = fIntCircExact(th, data.values, config.eps.corrVar);
      expect(f, `seed ${s + 300}`).toBeLessThan(0.85);
      acc += f;
    }
    expect(acc / N).toBeLessThan(0.35); // chance ≈ 2/(n−1) = 0.18
  });

  it('degeneracy: collapsed segments (bearing of a zero vector) stay finite on both paths', () => {
    const collapsed = new Float64Array(48); // every segment collapsed at the origin
    const b = scoreExact(collapsed, data);
    expect(Number.isFinite(b.total)).toBe(true);
    for (const r of b.relations) for (const c of r.carriers) expect(Number.isFinite(c.q)).toBe(true);
    const sv = scoreValue(leavesOf(collapsed), data);
    expect(Number.isFinite(sv.total.data)).toBe(true);
  });
});

describe('dial: coincidence — angle pairs are structurally EMPTY under the sorted census', () => {
  // RETIRED 2026-07-17: the old test pinned the origin-centered dial's arranged coincidence
  // tilt ≡ fr·end angle. That pair died twice over with the sorted census: (1) the endpoint
  // bearings frame.{lo,hi}.angle are DEFERRED cells (census reduction, design note §4.1 — no
  // linear order on the circle); (2) the two surviving angle carriers, tilt (AXIAL θ_ax) and
  // fr·mid angle (a plain bearing), have different angleKind and are INCOMMENSURABLE as numbers
  // (types.ts: axial half-turn radians vs bearing radians), so eq never pairs them. Re-authoring
  // on tilt ≡ fr·mid angle was MEASURED and rejected: the origin dial earns NO pairs at all,
  // coin(sales) = 7.3e-5 (scratch/probe_census_repin.ts §5) — the identity has no commensurable
  // partner left. This gate pins that structural emptiness so a future angle-pair revival (arcs,
  // circular eq) must consciously reopen it.
  const odial = dialChart(data, { center: [0, 0] });
  const b = scoreExact(odial, data);
  const ANGLE_IDS = new Set(['page.displacement.angle', 'frame.displacement.angle', 'frame.midpoint.angle']);

  it('the origin dial (extensional tilt ≡ mid-angle arrangement) earns NO angle pair — angleKind blocks it', () => {
    expect(b.bonuses.pairs.some((p) => ANGLE_IDS.has(p.a) && ANGLE_IDS.has(p.b))).toBe(false);
    expect(b.bonuses.relationCoin.find((r) => r.key === 'sales')!.value).toBeLessThan(1e-3);
    // the extensional near-identity is REAL at the raw-number level (|θ_ax| = 2·|bearing| on
    // origin-anchored needles up to the doubling) — the census, not the geometry, withholds it:
    // both carriers are live, salient cells on this figure
    const sales = b.relations.find((r) => r.key === 'sales')!;
    expect(sales.carriers.some((c) => c.id === TILT)).toBe(true);
    expect(sales.carriers.some((c) => c.id === 'frame.midpoint.angle')).toBe(true);
  });

  it('no figure pairs across angle kinds: the off-center dial and random figures also list none', () => {
    for (const f of [dialChart(data), seedToFigure(5), seedToFigure(21)]) {
      const bd = scoreExact(f, data);
      expect(bd.bonuses.pairs.some((p) => ANGLE_IDS.has(p.a) && ANGLE_IDS.has(p.b))).toBe(false);
    }
  });
});

describe('dial: Value ≈ exact lockstep and full-score gradcheck with live angle cells', () => {
  it('scoreValue ≈ scoreExact at small T on dial variants (only the ordinal-surrogate fork)', () => {
    const cfg: Config = { ...config, T: 0.002 };
    for (const [name, f] of [
      ['dial', dialChart(data)],
      ['origin dial', dialChart(data, { center: [0, 0] })],
      ['rotated dial', dialChart(data, { phase: 2.0 })],
      ['mirrored dial', dialChart(data, { k: -2.5 / vmax })],
    ] as [string, Figure][]) {
      const sv = scoreValue(leavesOf(f), data, cfg);
      const se = scoreExact(f, data, cfg);
      expect(Math.abs(sv.total.data - se.total), name).toBeLessThan(0.05);
      expect(Math.abs(sv.reward.data - se.reward), name).toBeLessThan(0.05);
    }
  });

  it('gradcheck: full score on a jittered dial (angle cells ACTIVE in sales) matches FD', () => {
    const rng = mulberry32(99);
    const f = cloneFigure(dialChart(data));
    for (let i = 0; i < f.length; i++) f[i] = f[i]! + uniform(rng, -0.5, 0.5);
    const rep = gradcheckBuild(
      (leaves) => scoreValue(leaves, data).total,
      Array.from(f),
      { h: config.gradcheck.epsFD, tol: 1e-5 },
    );
    expect(rep.relL2).toBeLessThan(1e-5);
  });
});
