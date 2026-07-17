// src/optim/relabelMonitor.test.ts — the design-note §6 optimizer monitor, as permanent gates
// (sorted census, 2026-07-16; ARCHITECTURE §Verification "Exchange symmetry", optimizer-monitor
// item). The relabel move is NOT a basin generator: it is the live DIAGNOSTIC of the exchange
// invariance inside the optimizer — ink-identical by construction, so post-fix every relabel
// proposal must be a Δ=0 no-op. Pre-fix, the Step-0 probe measured evolved figures actively
// FARMING the label fiber (gains up to +0.31 from lucky relabelings); these gates pin that
// exploit at exactly zero, from inside the search layer.
//
// Gates:
//   a. relabelSegment is a PURE involution (twice = identity, bit-exact; input untouched) and
//      ink-identical (the unordered endpoint pair of every segment is preserved);
//   b. Δ=0 no-op: scoreExact(relabelSegment(f,i)) === scoreExact(f) (toBe) for EVERY segment —
//      the adversarial statement that the optimizer can never gain by relabeling;
//   c. the CERTIFIED move stream is untouched: relabel ships at weight 0, chooseMove never
//      selects a zero-weight move, and the weight-0 entry's presence does not perturb the
//      seeded draw sequence (LOAD-BEARING: certified seeded runs reproduce bit-exactly);
//   d. a short seeded basin-hop chain with relabel weight overridden > 0: every relabel
//      proposal's quenched outcome is EXACTLY its pre-move score — never recorded as an
//      improvement over its own start (tiny-caps conventions of basinhop/hopSession tests).

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS, type Config } from '../config';
import { cloneFigure, seedToFigure, segBase, SEG, type Figure } from '../core/figure';
import { pageGoldenBarChart, wellSeparatedData } from '../core/fixtures';
import { scoreExact, scoreValue } from '../core/score';
import { buildLeaves } from '../core/gradient';
import { mulberry32 } from '../core/rng';
import { Chain } from './basinhop';
import { scoreGradFn, scoreSmoothFn } from './diagnose';
import { chooseMove, figureMoves, relabelSegment } from './moves';

const data = wellSeparatedData();

// ── (a) pure involution, ink-identical ─────────────────────────────────────────────

describe('relabelSegment (a): pure involution, ink-identical', () => {
  it('swaps exactly the stored endpoint pair, twice = identity bit-exact, input untouched', () => {
    const fails: string[] = [];
    const figures: [string, Figure][] = [
      ['pageGolden(+1)', pageGoldenBarChart(data, config, 1)],
      ['random#21', seedToFigure(21)],
      ['random#22', seedToFigure(22)],
    ];
    for (const [name, f] of figures) {
      const snapshot = cloneFigure(f);
      for (let i = 0; i < N_ITEMS; i++) {
        const g = relabelSegment(f, i);
        const b = segBase(i);
        // ink-identical: the relabeled segment's unordered endpoint pair is the original's —
        // stored start is the old end and vice versa, coordinate for coordinate, bit-exact
        if (!Object.is(g[b + SEG.SX], f[b + SEG.EX]!)) fails.push(`${name} seg ${i}: sx ≠ old ex`);
        if (!Object.is(g[b + SEG.SY], f[b + SEG.EY]!)) fails.push(`${name} seg ${i}: sy ≠ old ey`);
        if (!Object.is(g[b + SEG.EX], f[b + SEG.SX]!)) fails.push(`${name} seg ${i}: ex ≠ old sx`);
        if (!Object.is(g[b + SEG.EY], f[b + SEG.SY]!)) fails.push(`${name} seg ${i}: ey ≠ old sy`);
        // every other coordinate untouched, bit-exact
        for (let k = 0; k < f.length; k++) {
          if (k >= b && k < b + 4) continue;
          if (!Object.is(g[k], f[k])) fails.push(`${name} seg ${i}: foreign coordinate ${k} moved`);
        }
        // involution: relabel twice = identity, bit-exact
        const back = relabelSegment(g, i);
        for (let k = 0; k < f.length; k++) {
          if (!Object.is(back[k], f[k])) fails.push(`${name} seg ${i}: involution broken at ${k}`);
        }
      }
      // purity: the input figure was never mutated
      for (let k = 0; k < f.length; k++) {
        if (!Object.is(f[k], snapshot[k])) fails.push(`${name}: input mutated at ${k}`);
      }
    }
    expect(fails.slice(0, 10), `${fails.length} failures`).toEqual([]);
    expect(fails.length).toBe(0);
  });
});

// ── (b) Δ = 0 no-op: the optimizer can NEVER gain by relabeling ────────────────────

describe('relabel Δ=0 (b): score bit-identical under every single-segment relabel', () => {
  it('scoreExact total is Object.is-identical for every segment (4 seeded random figures + the page golden)', () => {
    const figures: [string, Figure][] = [['pageGolden(+1)', pageGoldenBarChart(data, config, 1)]];
    for (let s = 21; s < 25; s++) figures.push([`random#${s}`, seedToFigure(s)]);
    const fails: string[] = [];
    for (const [name, f] of figures) {
      const base = scoreExact(f, data).total;
      for (let i = 0; i < N_ITEMS; i++) {
        const t = scoreExact(relabelSegment(f, i), data).total;
        if (!Object.is(base, t)) fails.push(`${name} seg ${i}: ${base} vs ${t} (Δ=${t - base})`);
      }
    }
    expect(fails, `${fails.length} Δ≠0 relabels`).toEqual([]);
  });

  it('scoreValue (the objective the optimizer actually ascends) is bit-identical too (random#21, all 12)', () => {
    const f = seedToFigure(21);
    const base = scoreValue(buildLeaves(f), data).total.data;
    for (let i = 0; i < N_ITEMS; i++) {
      expect(scoreValue(buildLeaves(relabelSegment(f, i)), data).total.data, `seg ${i}`).toBe(base);
    }
  });
});

// ── (c) the certified move stream is untouched ─────────────────────────────────────

describe('certified move stream (c): relabel ships at weight 0 and never enters the draw', () => {
  it('default config pins relabel weight 0; the monitor is registered LAST in figureMoves', () => {
    // LOAD-BEARING: weight 0 + last position is what lets chooseMove skip the entry without
    // consuming rng — any change here alters certified seeded-run reproducibility and requires
    // the full `npm run accept` promotion protocol (config.basinhop.moves.relabel comment).
    expect(config.basinhop.moves.relabel.weight).toBe(0);
    const entries = figureMoves(config);
    expect(entries[entries.length - 1]!.move.name).toBe('relabel');
    expect(entries[entries.length - 1]!.weight).toBe(0);
  });

  it('chooseMove NEVER selects a zero-weight move: 20 000 seeded draws, every live move seen', () => {
    const moves = figureMoves(config);
    const counts = new Map<string, number>();
    const rng = mulberry32(0x5eed);
    for (let k = 0; k < 20_000; k++) {
      const name = chooseMove(moves, rng).name;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    expect(counts.get('relabel') ?? 0).toBe(0);
    for (const live of ['kick', 'swap', 'flip']) {
      expect(counts.get(live) ?? 0, live).toBeGreaterThan(0);
    }
  });

  it('the weight-0 entry does not perturb the certified stream: identical seeded draw sequences with and without it', () => {
    // The reproducibility statement itself: certified seeded runs were recorded WITHOUT a relabel
    // entry; shipping the monitor at weight 0 must leave every draw bit-identical.
    const withMonitor = figureMoves(config);
    const withoutMonitor = figureMoves(config).filter((m) => m.weight > 0);
    const rngA = mulberry32(0xacce97);
    const rngB = mulberry32(0xacce97);
    for (let k = 0; k < 5_000; k++) {
      expect(chooseMove(withMonitor, rngA).name).toBe(chooseMove(withoutMonitor, rngB).name);
    }
  });
});

// ── (d) the monitor LIVE inside a seeded chain (relabel weight overridden > 0) ─────

describe('relabel monitor in the chain (d): a relabel hop is NEVER an improvement over its own start', () => {
  // Tiny-caps conventions (basinhop.test.ts / hopSession.test.ts shallow pattern): few hops,
  // loose stationarity target so every quench CONVERGES (measured 2026-07-17: ‖∇S‖∞ ≈ 6e-3 at
  // the page golden, 1.4e-2 after a σ=4 kick — gradTol 0.05 certifies each accepted state
  // stationary at the test's tolerance, in ~0.5 s/chain). Convergence is the precondition that
  // makes the bit-exact claim provable: from a converged state x, the relabel proposal's gradient
  // is the block-permuted twin (same ‖·‖∞ — exchangeInvariance.test.ts gate d), so its quench
  // terminates immediately and quenchedScore === score(x) BIT-EXACT. Never toBeCloseTo.
  it('seeded chains (seeds 11, 12): every relabel proposal quenches to EXACTLY the pre-move score', () => {
    const smooth = scoreSmoothFn(data, config);
    const grad = scoreGradFn(data, config);
    // Relabel weight overridden > 0 — the §6 diagnostic run. NEVER promote this to the default
    // config without the full acceptance protocol (see gate c).
    const chainCfg: Config = {
      ...config,
      basinhop: {
        ...config.basinhop,
        moves: {
          ...config.basinhop.moves,
          kick: { weight: 1, segments: 2, sigma: 4 },
          swap: { weight: 0 },
          flip: { weight: 0, segments: 2 },
          relabel: { weight: 3, segments: 1 },
        },
      },
    };
    let relabelsSeen = 0;
    for (const seed of [11, 12]) {
      const chain = new Chain(smooth, grad, pageGoldenBarChart(data, config, 1), figureMoves(chainCfg), mulberry32(seed), {
        hops: 8,
        tHop: 0,
        quench: { gradTol: 0.05, maxIter: 200 },
      });
      let cur = NaN; // the chain's accepted score before the current proposal
      let best = -Infinity;
      while (!chain.done) {
        const ev = chain.stepIteration();
        if (!ev) continue;
        // precondition: every quench reached stationarity at the test tolerance (measured true
        // for both seeds) — without it the bit-exact claim below would be ill-posed
        expect(ev.quenchConverged, `seed ${seed} hop ${ev.record.hop} (${ev.record.move}) must converge`).toBe(true);
        if (!ev.initial && ev.record.move === 'relabel') {
          relabelsSeen += 1;
          // THE monitor: Δ=0 before the quench (gate b), quench from the permuted twin of a
          // stationary point terminates immediately ⇒ the hop's outcome IS its start, bit-exact.
          expect(Object.is(ev.quenchedScore, cur), `seed ${seed} hop ${ev.record.hop}: ${ev.quenchedScore} vs pre-move ${cur}`).toBe(true);
          // and it can never advance the chain's best — no farming of the label fiber
          expect(ev.quenchedScore).toBeLessThanOrEqual(best);
          expect(ev.record.bestSoFar).toBe(best);
        }
        cur = chain.score;
        best = Math.max(best, ev.quenchedScore);
      }
    }
    // the gate must not be vacuous (measured: 6 relabel proposals on seed 11, 4 on seed 12)
    expect(relabelsSeen).toBeGreaterThanOrEqual(4);
  });
});
