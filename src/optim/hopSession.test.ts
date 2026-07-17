// src/optim/hopSession.test.ts
//
// Adversarial tests for the basin-hopping SessionApi implementation. The contract items that
// would silently corrupt the GUI if violated: STABLE ids (selection keys on them), endpoints
// that never disappear or reorder, best() across endpoints AND live chains, detail() resolving
// every id ever shown (including a done chain's slot view), and seeded determinism (the
// GUI-reproducibility principle: what the user watches must be recreatable).

import { describe, expect, it } from 'vitest';
import { config, type Config } from '../config';
import { createHopSession } from './hopSession';

// A SHALLOW session config so integration tests run in seconds: tiny hop budgets and quench caps.
const shallow = (): Config => ({
  ...config,
  basinhop: { ...config.basinhop, chains: 2, hops: 3, quenchMaxIter: 25 },
});

describe('hopSession: contract conformance (shallow real objective)', () => {
  it('runs to done; every hop leaves a frozen endpoint; ids are stable and never reused', () => {
    const s = createHopSession(1, 1, shallow());
    expect(s.status).toBe('running');
    const seenIds = new Set<number>();
    while (s.status !== 'done') {
      for (const t of s.allTrajectories()) seenIds.add(t.id);
      s.step();
    }
    const all = s.allTrajectories();
    // 2 chains × (1 initial + 3 hops) = 8 quenches; done slots alias their last endpoint.
    expect(all.length).toBe(8);
    const ids = all.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length); // unique
    expect(ids).toEqual([...ids].sort((a, b) => a - b)); // creation order, never reordered
    for (const t of all) expect(t.status === 'plateaued' || t.status === 'capped').toBe(true);
    // every id ever displayed must still resolve
    for (const id of seenIds) expect(s.detail(id)).not.toBeNull();
  });

  it('endpoint kinds: first quench per chain is "initial", hop proposals are "restart-mutant"', () => {
    const s = createHopSession(1, 1, shallow());
    s.run();
    const all = s.allTrajectories();
    const initials = all.filter((t) => t.kind === 'initial');
    const mutants = all.filter((t) => t.kind === 'restart-mutant');
    expect(initials.length).toBe(2); // one per chain
    expect(mutants.length).toBe(6); // three hops per chain
  });

  it('best() is the max exactTotal over everything ever seen; breakdown() matches it', () => {
    // BUDGET SHRUNK 2026-07-17 (scratch/probe_hop_budget.ts): under the sorted-census strong
    // objective this seed-2 run took 33 s at quenchMaxIter 25 (strong evals ~2× weak tape nodes —
    // strongCoincidence tape report) and blew the 30 s vitest testTimeout. The contract under
    // test (best = max over all endpoints) is budget-independent; quenchMaxIter 15 exercises the
    // same 8 endpoints in ~4 s (verified: best still matches the max).
    const s = createHopSession(2, 1, {
      ...config,
      basinhop: { ...config.basinhop, chains: 2, hops: 3, quenchMaxIter: 15 },
    });
    s.run();
    const all = s.allTrajectories();
    const maxTotal = Math.max(...all.map((t) => t.exactTotal));
    expect(s.best().breakdown.total).toBeCloseTo(maxTotal, 10);
    expect(s.breakdown().total).toBeCloseTo(maxTotal, 10);
  });

  it('SEEDED DETERMINISM: same seeds ⇒ identical endpoint totals, hop for hop', () => {
    const a = createHopSession(3, 1, shallow());
    const b = createHopSession(3, 1, shallow());
    a.run();
    b.run();
    const ta = a.allTrajectories().map((t) => t.exactTotal);
    const tb = b.allTrajectories().map((t) => t.exactTotal);
    expect(ta).toEqual(tb);
  });

  it('detail(unknown id) is null; result(id) carries THAT figure; result() falls back to best', () => {
    const s = createHopSession(1, 1, shallow());
    s.run();
    expect(s.detail(9999)).toBeNull();
    const first = s.allTrajectories()[0]!;
    const r = s.result(first.id);
    expect(Array.from(r.figure)).toEqual(Array.from(first.figure));
    expect(s.result().score.total).toBeCloseTo(s.best().breakdown.total, 10);
    expect(r.configSnapshot.basinhop.hops).toBe(3); // snapshot, not global config
  });

  it('setMaxSteps caps quenches LIVE: a tiny cap forces "capped" endpoints', () => {
    const s = createHopSession(1, 1, shallow());
    s.setMaxSteps(2); // quenches may run at most 2 L-BFGS iterations
    s.run();
    const endpointsWithRealQuench = s.allTrajectories().filter((t) => t.steps >= 2);
    for (const t of endpointsWithRealQuench) expect(t.status).toBe('capped');
    for (const t of s.allTrajectories()) expect(t.steps).toBeLessThanOrEqual(2);
  });

  it('setPlateauRelEps rejects garbage and accepts a stationarity tolerance (contract)', () => {
    const s = createHopSession(1, 1, shallow());
    s.setPlateauRelEps(NaN); // must not throw or take effect
    s.setPlateauRelEps(-1);
    s.setPlateauRelEps(1e-4);
    s.step(); // still steppable
    expect(s.status).toBe('running');
  });

  it('step() after done is a no-op (no new ids, no state churn)', () => {
    const s = createHopSession(1, 1, shallow());
    s.run();
    const before = s.allTrajectories().map((t) => t.id);
    s.step();
    expect(s.allTrajectories().map((t) => t.id)).toEqual(before);
  });

  it('slot 0 starts from the figure seed (the displayed seed is in the search)', () => {
    const a = createHopSession(5, 1, shallow());
    const b = createHopSession(6, 1, shallow());
    const fa = a.trajectories()[0]!.figure;
    const fb = b.trajectories()[0]!.figure;
    expect(Array.from(fa)).not.toEqual(Array.from(fb)); // different seeds, different starts
  });
});
