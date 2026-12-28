// Adversarial tests for the reader, the composite moves and the hand-written strategies (stage 2).
// Each test tries to break an invariant the step-through player and the cost model rely on:
// strategies answer right on every query of every dataset; the cost is exactly the sum of the
// logged steps, recomputed here from the config units; an operation switched off cannot be used;
// the memory caps hold; the strategies see the scene only (storage order changes nothing); and the
// costs follow the formal draft's counting, crossing and sweep rules.

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS, type Config } from '../../config';
import { seedToDataSet, type DataSet } from '../data';
import { segBase, type Figure } from '../figure';
import { getKeyCase } from './keyCases';
import { Reader, ReaderError, type Step } from './reader';
import { alignmentItems, pickAlignment } from './routines';
import { queriesOf, runStrategy, summarize } from './run';
import { buildScene } from './scene';
import { STRATEGIES, available, getStrategy } from './strategies';

type Family = 'spaced' | 'logUniform' | 'uniform';
const withFamily = (f: Family, c: Config = config): Config => ({ ...c, dataInit: { ...c.dataInit, distribution: f } });
const withReader = (c: Config, r: Partial<Config['vision']['reader']>): Config => ({ ...c, vision: { ...c.vision, reader: { ...c.vision.reader, ...r } } });
const withCost = (c: Config, k: Partial<Config['vision']['cost']>): Config => ({ ...c, vision: { ...c.vision, cost: { ...c.vision.cost, ...k } } });
const sweepsOn = (c: Config): Config => withReader(c, { ops: { sweep: true } });
const datasets = (f: Family, n: number): DataSet[] => Array.from({ length: n }, (_, i) => seedToDataSet(i + 1, withFamily(f)));

/** A step's cost recomputed from the config units and the step's own record (the WM held during
 *  it is what the previous step left). */
function recompute(steps: readonly Step[], c: Config['vision']['cost']): number {
  let total = 0;
  steps.forEach((s, i) => {
    const held = i === 0 ? 0 : steps[i - 1]!.wm.length;
    const d = s.distractors?.length ?? 0;
    const unit: Record<Step['op'], number> = {
      given: 0,
      inspect: c.inspect,
      measure: c.measure,
      mark: c.mark,
      release: 0,
      compute: c.compute,
      construct: c.construct,
      count: c.countStep + c.inspect * d,
      sweep: c.countStep + c.inspect * d,
      subitize: c.subitize.base + c.subitize.perItem * (s.group?.length ?? 0),
    };
    total += unit[s.op] + c.hold * held;
  });
  return total;
}

describe('every hand-written strategy answers every query right on every dataset', () => {
  for (const f of ['spaced', 'logUniform', 'uniform'] as const)
    it(`30 ${f} datasets, every k and every Y, sweeps on`, () => {
      const cfg = sweepsOn(withFamily(f));
      for (const s of STRATEGIES) {
        const sm = summarize(s, getKeyCase(s.caseId)!, datasets(f, 30), cfg);
        expect(sm.errors, `${s.id} on ${f}`).toEqual([]);
        expect(sm.correct, s.id).toBe(30 * N_ITEMS);
        expect(Number.isFinite(sm.worst)).toBe(true);
      }
    });
});

describe('the cost is the sum of the logged steps', () => {
  it('recomputed from the config units for every strategy and query', () => {
    const cfg = sweepsOn(withFamily('logUniform'));
    for (const s of STRATEGIES) {
      const kc = getKeyCase(s.caseId)!;
      for (const d of datasets('logUniform', 3))
        for (const q of queriesOf(s.query, d)) {
          const r = runStrategy(s, kc, d, q, cfg);
          expect(r.cost).toBeCloseTo(recompute(r.steps, cfg.vision.cost), 9);
          expect(r.cost).toBeCloseTo(r.steps.reduce((a, x) => a + x.cost.total, 0), 9);
        }
    }
  });
  it('every unit is a config parameter: raising one unit raises the total by exactly its uses', () => {
    const base = sweepsOn(withFamily('spaced'));
    const d = seedToDataSet(4, base);
    for (const s of STRATEGIES) {
      const kc = getKeyCase(s.caseId)!;
      for (const q of queriesOf(s.query, d).filter((_, i) => i % 3 === 0)) {
        const r0 = runStrategy(s, kc, d, q, base);
        const inspections = r0.steps.reduce((a, x) => a + (x.op === 'inspect' ? 1 : 0) + (x.op === 'count' || x.op === 'sweep' ? (x.distractors?.length ?? 0) : 0), 0);
        const r1 = runStrategy(s, kc, d, q, withCost(base, { inspect: base.vision.cost.inspect + 1 }));
        expect(r1.cost - r0.cost, s.id).toBeCloseTo(inspections, 9);
        const counts = r0.steps.filter((x) => x.op === 'count' || x.op === 'sweep').length;
        const r2 = runStrategy(s, kc, d, q, withCost(base, { countStep: base.vision.cost.countStep + 1 }));
        expect(r2.cost - r0.cost, s.id).toBeCloseTo(counts, 9);
        const held = r0.steps.reduce((a, _, i) => a + (i ? r0.steps[i - 1]!.wm.length : 0), 0);
        const r3 = runStrategy(s, kc, d, q, withCost(base, { hold: base.vision.cost.hold + 1 }));
        expect(r3.cost - r0.cost, s.id).toBeCloseTo(held, 9);
      }
    }
  });
});

describe('optional operations and memory caps are enforced by the reader', () => {
  it('with sweeps off, no strategy takes a sweep step, and a sweeping one cannot run', () => {
    const cfg = withFamily('spaced');
    expect(cfg.vision.reader.ops.sweep).toBe(false); // off by default (Gabriel, 2026-12-28)
    const d = seedToDataSet(2, cfg);
    for (const s of STRATEGIES) {
      const kc = getKeyCase(s.caseId)!;
      for (const q of queriesOf(s.query, d)) {
        const r = runStrategy(s, kc, d, q, cfg);
        expect(r.steps.some((x) => x.op === 'sweep'), s.id).toBe(false);
        if (s.uses.includes('sweep')) {
          expect(available(s, cfg)).toBe(false);
          expect(r.correct).toBe(false);
          expect(r.error).toMatch(/sweeps are switched off/);
        } else expect(r.correct, s.id).toBe(true);
      }
    }
    expect(() => new Reader(cfg).sweepStop({ phase: 'shift', text: 'x', path: { kind: 'line', p: { x: 0, y: 0 }, u: { x: 0, y: 1 } } })).toThrow(ReaderError);
  });
  it('every run stays within the caps, and a tighter cap breaks the strategies that need more', () => {
    const cfg = sweepsOn(withFamily('spaced'));
    const d = seedToDataSet(5, cfg);
    let maxWm = 0;
    for (const s of STRATEGIES)
      for (const q of queriesOf(s.query, d)) {
        const r = runStrategy(s, getKeyCase(s.caseId)!, d, q, cfg);
        expect(r.peaks.vm).toBeLessThanOrEqual(cfg.vision.reader.markCap);
        expect(r.peaks.wm).toBeLessThanOrEqual(cfg.vision.reader.wmCap);
        maxWm = Math.max(maxWm, r.peaks.wm);
      }
    // the rounds strategy holds four things at once; at a cap of three it is no strategy
    expect(maxWm).toBe(4);
    const tight = withReader(cfg, { wmCap: 3 });
    const r = runStrategy(getStrategy('flopped-q1-rounds')!, getKeyCase('flopped-bars')!, d, { kind: 'Q1', k: 4 }, tight);
    expect(r.error).toMatch(/working memory holds at most 3/);
    const noMarks = withReader(cfg, { markCap: 0 });
    const r2 = runStrategy(getStrategy('bars-q2')!, getKeyCase('bars')!, d, { kind: 'Q2', Y: d.values[6]! }, noMarks);
    expect(r2.error).toMatch(/visual memory holds at most 0/);
    const rd = new Reader(withReader(cfg, { markCap: 1 }));
    rd.mark('a', 'a', { x: 0, y: 0 }, { phase: 'shift', text: 'a' });
    rd.mark('a', 'a again', { x: 1, y: 0 }, { phase: 'shift', text: 'moving a mark is not a second mark' });
    expect(() => rd.mark('b', 'b', { x: 0, y: 0 }, { phase: 'shift', text: 'b' })).toThrow(/at most 1/);
  });
});

/** The figure with its segments stored in another order and some ends swapped. */
function scramble(f: Figure, seed: number): Figure {
  const order = Array.from({ length: N_ITEMS }, (_, i) => i);
  let s = seed;
  const rnd = (): number => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const out = new Float64Array(f.length);
  order.forEach((from, to) => {
    const b = segBase(from);
    const seg = [f[b]!, f[b + 1]!, f[b + 2]!, f[b + 3]!];
    const flip = rnd() < 0.5;
    out.set(flip ? [seg[2]!, seg[3]!, seg[0]!, seg[1]!] : seg, segBase(to));
  });
  return out as Figure;
}

describe('strategies see the scene only', () => {
  it('storing the segments in another order, ends swapped, changes no answer and no cost', () => {
    const cfg = sweepsOn(withFamily('logUniform'));
    for (const s of STRATEGIES) {
      const kc = getKeyCase(s.caseId)!;
      const d = seedToDataSet(3, cfg);
      const f = kc.build(d, cfg);
      const g = scramble(f, 7);
      const sf = buildScene(f, cfg);
      const sg = buildScene(g, cfg);
      for (const q of queriesOf(s.query, d)) {
        const a = runStrategy(s, kc, d, q, cfg, { figure: f, scene: sf });
        const b = runStrategy(s, kc, d, q, cfg, { figure: g, scene: sg });
        expect(b.correct, `${s.id} ${JSON.stringify(q)}`).toBe(true);
        expect(b.answer).toBeCloseTo(a.answer!, 9);
        expect(b.cost).toBeCloseTo(a.cost, 9);
        expect(b.steps.map((x) => x.op)).toEqual(a.steps.map((x) => x.op));
      }
    }
  });
});

describe('the costs follow the formal draft’s rules', () => {
  const cfg = sweepsOn(withFamily('spaced'));
  const d = seedToDataSet(6, cfg);

  it('counting goes from the nearer end: month k and month n + 1 − k cost the same on bars', () => {
    const s = getStrategy('bars-q1')!;
    const kc = getKeyCase('bars')!;
    for (let k = 1; k <= N_ITEMS; k++) {
      const a = runStrategy(s, kc, d, { kind: 'Q1', k }, cfg);
      const b = runStrategy(s, kc, d, { kind: 'Q1', k: N_ITEMS + 1 - k }, cfg);
      // only the far-end arithmetic (one Compute, holding k) may differ
      expect(Math.abs(a.cost - b.cost)).toBeLessThanOrEqual(cfg.vision.cost.compute + cfg.vision.cost.hold);
    }
    // from one end only, the cost grows with k
    const oneEnd = withReader(cfg, { countFromEitherEnd: false });
    const costs = Array.from({ length: N_ITEMS }, (_, i) => runStrategy(s, kc, d, { kind: 'Q1', k: i + 1 }, oneEnd).cost);
    for (let i = 1; i < N_ITEMS; i++) expect(costs[i]!).toBeGreaterThan(costs[i - 1]!);
  });

  it('a count of at most four items standing alone is one glance; five is counted step by step', () => {
    const s = getStrategy('bars-q1')!;
    const kc = getKeyCase('bars')!;
    for (let k = 1; k <= 6; k++) {
      const r = runStrategy(s, kc, d, { kind: 'Q1', k }, cfg);
      const glance = r.steps.filter((x) => x.op === 'subitize');
      const counts = r.steps.filter((x) => x.op === 'count');
      if (k <= cfg.vision.cost.subitize.limit) {
        expect(glance).toHaveLength(1);
        expect(glance[0]!.group).toHaveLength(k);
        expect(glance[0]!.cost.op).toBeCloseTo(cfg.vision.cost.subitize.base + cfg.vision.cost.subitize.perItem * k, 12);
        expect(counts).toHaveLength(0);
      } else {
        expect(glance).toHaveLength(0);
        expect(counts).toHaveLength(k);
      }
    }
  });

  it('with subitize.beyond = continue, a long count takes in the first four at a glance and counts on (a bend, not a jump)', () => {
    const c = withCost(cfg, { subitize: { ...cfg.vision.cost.subitize, beyond: 'continue' } });
    const s = getStrategy('bars-q1')!;
    const kc = getKeyCase('bars')!;
    const L = c.vision.cost.subitize.limit;
    const costs: number[] = [];
    for (let k = 1; k <= 6; k++) {
      const r = runStrategy(s, kc, d, { kind: 'Q1', k }, c);
      expect(r.correct).toBe(true);
      const glance = r.steps.filter((x) => x.op === 'subitize');
      const counts = r.steps.filter((x) => x.op === 'count');
      expect(glance).toHaveLength(1);
      expect(glance[0]!.group).toHaveLength(Math.min(k, L));
      expect(counts).toHaveLength(Math.max(0, k - L));
      costs.push(r.cost);
    }
    // each item past the glance adds one count step (plus holding), never a restart of the count
    for (let k = L + 1; k <= 6; k++) expect(costs[k - 1]! - costs[k - 2]!).toBeLessThan(c.vision.cost.countStep + 3 * c.vision.cost.hold + 1e-9);
  });

  it('a trace inspects once to set off, once at each crossing on its line, and once on arrival', () => {
    const kc = getKeyCase('slope-graph')!;
    const scene = buildScene(kc.build(d, cfg), cfg);
    const left = alignmentItems(scene, pickAlignment(scene, 'y', 'low'));
    for (let k = 1; k <= N_ITEMS; k++) {
      const r = runStrategy(getStrategy('slope-graph-q1')!, kc, d, { kind: 'Q1', k }, cfg, { figure: kc.build(d, cfg), scene });
      const trace = r.steps.filter((x) => x.path?.kind === 'ink');
      const mark = left[k - 1]!.mark;
      const crossings = scene.crossings.filter((c) => c.marks.includes(mark)).length;
      expect(trace).toHaveLength(2 + crossings);
      expect(trace.filter((x) => x.distractors?.length)).toHaveLength(crossings);
    }
    // bars have no crossings: the Q2 trace down a bar is exactly two inspections
    const rb = runStrategy(getStrategy('bars-q2')!, getKeyCase('bars')!, d, { kind: 'Q2', Y: d.values[3]! }, cfg);
    expect(rb.steps.filter((x) => x.path?.kind === 'ink')).toHaveLength(2);
  });

  it('a sweep over flopped bars passes over exactly the longer bars at each stop', () => {
    const kc = getKeyCase('flopped-bars')!;
    for (let k = 1; k <= N_ITEMS; k++) {
      const r = runStrategy(getStrategy('flopped-q1-sweep')!, kc, d, { kind: 'Q1', k }, cfg);
      const stops = r.steps.filter((x) => x.op === 'sweep');
      const back = N_ITEMS + 1 - k < k;
      expect(stops).toHaveLength(back ? N_ITEMS + 1 - k : k);
      // the stop at the bar of rank ρ crosses the n − ρ longer bars
      stops.forEach((st, j) => {
        const rho = back ? N_ITEMS - j : j + 1;
        expect(st.distractors?.length ?? 0).toBe(N_ITEMS - rho);
      });
    }
  });

  it('flopped bars cost more than bars on average over the queries, with or without sweeps (the rank-carrier proposition)', () => {
    // The proposition is about cost(S, Q), an expectation over k or Y; single queries can go the
    // other way (Q2 at the smallest value: bars scan the line through Y past every taller bar,
    // while flopped bars find Y directly on the wall).
    for (const sweep of [false, true]) {
      const c = withReader(cfg, { ops: { sweep } });
      for (const dd of datasets('spaced', 10))
        for (const [kind, bars] of [['Q1', 'bars-q1'], ['Q2', 'bars-q2']] as const) {
          const flopped = STRATEGIES.filter((s) => s.caseId === 'flopped-bars' && s.query === kind && available(s, c));
          const qs = queriesOf(kind, dd);
          const mean = (f: (q: (typeof qs)[number]) => number): number => qs.reduce((a, q) => a + f(q), 0) / qs.length;
          const b = mean((q) => runStrategy(getStrategy(bars)!, getKeyCase('bars')!, dd, q, c).cost);
          const f = Math.min(...flopped.map((s) => mean((q) => runStrategy(s, getKeyCase('flopped-bars')!, dd, q, c).cost)));
          expect(f, `${kind} sweep ${sweep}`).toBeGreaterThan(b);
        }
    }
  });
});

describe('the step log is what the player shows', () => {
  it('fixations, memories and the final answer are recorded step by step', () => {
    const cfg = withFamily('spaced');
    const d = seedToDataSet(1, cfg);
    const r = runStrategy(getStrategy('bars-q2')!, getKeyCase('bars')!, d, { kind: 'Q2', Y: d.values[8]! }, cfg);
    expect(r.correct).toBe(true);
    expect(r.steps[0]!.op).toBe('given');
    expect(r.steps[0]!.wm.map((w) => w.name)).toEqual(['Y']);
    // the found bar is marked in visual memory while the feet are counted, and released at the end
    const counting = r.steps.filter((x) => x.op === 'count' || x.op === 'subitize');
    expect(counting.length).toBeGreaterThan(0);
    for (const st of counting) expect(st.vm.map((v) => v.id)).toEqual(['found']);
    const last = r.steps[r.steps.length - 1]!;
    expect(last.vm).toEqual([]);
    expect(last.wm).toEqual([{ name: 'answer', value: 9 }]);
    expect(r.steps.every((x, i) => x.i === i)).toBe(true);
    expect(r.steps.filter((x) => x.fixation === null).length).toBeLessThanOrEqual(1); // only the posed question
  });
});
