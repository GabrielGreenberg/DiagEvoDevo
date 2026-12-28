// src/core/vision/strategies.ts
//
// HAND-WRITTEN STRATEGIES for the key cases (visual-strategy model, stage 2). A strategy answers
// one query on one system:
//
//   • Q1 (function direction) — "what were sales in the k-th month?": the answer is a value;
//   • Q2 (inverse direction)  — "in which month were sales Y?": the answer is a rank, so it is
//     counted (months are known only by rank; the frame labels values at 0 and one high point).
//
// A strategy is a program over the Reader's primitive operations and the composite moves of
// routines.ts. It sees the SCENE, the frame's value scale and n — never the data — and it must
// answer correctly on every figure the system draws (run.ts checks it against the data). The
// strategy finder (stage 3) will search this program space; these hand-written ones are the
// reference programs the formal draft works by hand, so that the step-through player can show each
// one doing what it promises.
//
// Some strategies use an optional operation (`uses`). Sweeps are off by default (Gabriel
// 2026-12-28); a strategy that sweeps is then unavailable, and the Reader refuses its sweep step
// if it is run anyway.

import type { Config } from '../../config';
import type { Pt } from '../figure';
import type { ValueScale } from './keyCases';
import { Reader, ReaderError, type Phase } from './reader';
import {
  alignmentItems,
  countedBack,
  countTo,
  lineHits,
  pickAlignment,
  rankFromCount,
  scanLine,
  sweepOrder,
  sweepTo,
  traceInk,
  type Item,
} from './routines';
import type { Scene } from './scene';

export type QueryKind = 'Q1' | 'Q2';
export type Query = { readonly kind: 'Q1'; readonly k: number } | { readonly kind: 'Q2'; readonly Y: number };

/** Everything a strategy may use: the scene, the frame (origin and value scale), and n. */
export interface StrategyContext {
  readonly scene: Scene;
  readonly scale: ValueScale;
  readonly origin: Pt;
  readonly n: number;
  readonly cfg: Config;
}

export type OptionalOp = keyof Config['vision']['reader']['ops'];

export interface Strategy {
  readonly id: string;
  readonly caseId: string;
  readonly query: QueryKind;
  readonly label: string;
  /** One sentence: the idea of the strategy. */
  readonly idea: string;
  readonly uses: readonly OptionalOp[];
  /** Run on the reader; returns the answer (a value for Q1, a rank for Q2). */
  run(r: Reader, ctx: StrategyContext, q: Query): number;
}

const fmt = (v: number): string => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));

/** Sales from a reading of the value carrier. */
const valueOf = (ctx: StrategyContext, reading: number): number => (reading - ctx.scale.zero) / ctx.scale.per;
/** The carrier reading of sales Y. */
const levelOf = (ctx: StrategyContext, Y: number): number => ctx.scale.zero + Y * ctx.scale.per;

const kOf = (q: Query): number => {
  if (q.kind !== 'Q1') throw new ReaderError('a Q1 strategy needs a rank k');
  return q.k;
};
const yOf = (q: Query): number => {
  if (q.kind !== 'Q2') throw new ReaderError('a Q2 strategy needs a value Y');
  return q.Y;
};

const nth = (k: number): string => `${k}${k % 10 === 1 && k % 100 !== 11 ? 'st' : k % 10 === 2 && k % 100 !== 12 ? 'nd' : k % 10 === 3 && k % 100 !== 13 ? 'rd' : 'th'}`;

/** Pose Q1: hold k. */
function poseQ1(r: Reader, k: number): void {
  r.given({ phase: 'locate', text: `The question: what were sales in the ${nth(k)} month?`, set: { k } });
}

/** Pose Q2 and locate Y on the value axis (one Measure: interpolate between the two labels), then
 *  imagine the constructed line through it, perpendicular to the value axis. */
function poseQ2(r: Reader, ctx: StrategyContext, Y: number, valueAxis: 'x' | 'y'): { level: number; line: { p: Pt; u: Pt } } {
  r.given({ phase: 'locate', text: `The question: in which month were sales ${fmt(Y)}?`, set: { Y: fmt(Y) } });
  const level = levelOf(ctx, Y);
  const at = valueAxis === 'y' ? { x: ctx.origin.x, y: ctx.origin.y + level } : { x: ctx.origin.x + level, y: ctx.origin.y };
  r.measure({ phase: 'locate', text: `Find ${fmt(Y)} on the value axis, between its two labels`, at });
  const line = { p: at, u: valueAxis === 'y' ? { x: 1, y: 0 } : { x: 0, y: 1 } };
  r.construct({ phase: 'locate', text: `Imagine the ${valueAxis === 'y' ? 'horizontal' : 'vertical'} line through ${fmt(Y)}`, path: { kind: 'line', ...line } });
  return { level, line };
}

/** Q1's target on an ordered path: count from the nearer end; from the far end the reader first
 *  works out how far in month k is (one Compute). */
function aimAt(r: Reader, n: number, k: number): void {
  if (countedBack(r, n, k - 1)) r.compute({ phase: 'locate', text: `Month ${k} is nearer the far end: it is ${n + 1 - k} in from there`, set: { k: n + 1 - k } });
}

function requireAll(items: readonly Item[], n: number, what: string): void {
  if (items.length !== n) throw new ReaderError(`the ${what} holds ${items.length} items, not ${n}: it cannot be counted to a month`);
}

/** Read sales off a position along the value axis at p (one Measure). */
function measurePosition(r: Reader, ctx: StrategyContext, p: Pt, mark: number, axis: 'x' | 'y', phase: Phase, drop: string[]): number {
  const v = valueOf(ctx, axis === 'y' ? p.y - ctx.origin.y : p.x - ctx.origin.x);
  r.measure({ phase, text: `Read its height against the value scale: ${fmt(v)}`, at: p, mark, set: { answer: fmt(v) }, drop });
  return v;
}

/** The far end of each mark from the wall (the free ends of flopped bars). */
function freeEnds(scene: Scene, wallX: number): Item[] {
  return scene.marks
    .filter((m) => m.kind !== 'axis')
    .map((m) => ({ mark: m.id, p: Math.abs(m.a.x - wallX) >= Math.abs(m.b.x - wallX) ? m.a : m.b }));
}

/** How close counts as "on" a line or a height: measurement precision is set aside. */
const onTol = (ctx: StrategyContext): number => ctx.cfg.vision.reader.precision;

/** The two strategies of a two-rail system (slope graph, L-rail slope graph): rank lives on the
 *  ends along one rail, value on the ends along the other, and each line joins its month's two
 *  ends through whatever crossings lie between. */
function railPair(o: {
  caseId: string;
  rank: { along: 'x' | 'y'; prefer: 'low' | 'high'; name: string; ends: readonly [string, string]; up: string };
  value: { along: 'x' | 'y'; prefer: 'low' | 'high'; name: string };
}): Strategy[] {
  return [
    {
      id: `${o.caseId}-q1`,
      caseId: o.caseId,
      query: 'Q1',
      label: `Count ${o.rank.up}, trace across, read the ${o.value.name} end`,
      idea: `Count the ${o.rank.name} ends to month k, trace its line through the crossings to the ${o.value.name}, and read the height there.`,
      uses: [],
      run(r, ctx, q) {
        const k = kOf(q);
        const rail = pickAlignment(ctx.scene, o.rank.along, o.rank.prefer);
        const items = alignmentItems(ctx.scene, rail);
        requireAll(items, ctx.n, o.rank.name);
        poseQ1(r, k);
        aimAt(r, ctx.n, k);
        const i = countTo(r, items, { index: k - 1 }, { phase: 'shift', noun: 'end', ends: o.rank.ends, path: { kind: 'alignment', id: rail.id } });
        const mark = items[i]!.mark;
        const to = traceInk(r, ctx.scene, mark, { phase: 'shift', text: 'Trace the line across', arrive: `Arrive at the ${o.value.name}` });
        return measurePosition(r, ctx, to, mark, 'y', 'read', ['k', 'count']);
      },
    },
    {
      id: `${o.caseId}-q2`,
      caseId: o.caseId,
      query: 'Q2',
      label: `Find Y on the ${o.value.name}, trace back, count ${o.rank.up}`,
      idea: `Find the ${o.value.name} end at height Y, trace its line back through the crossings, mark its ${o.rank.name} end, and count the ${o.rank.name} to it.`,
      uses: [],
      run(r, ctx, q) {
        const Y = yOf(q);
        const rail = pickAlignment(ctx.scene, o.rank.along, o.rank.prefer);
        const other = pickAlignment(ctx.scene, o.value.along, o.value.prefer);
        const items = alignmentItems(ctx.scene, rail);
        requireAll(items, ctx.n, o.rank.name);
        const { level } = poseQ2(r, ctx, Y, 'y');
        const y = ctx.origin.y + level;
        const hit = alignmentItems(ctx.scene, other).find((it) => Math.abs(it.p.y - y) <= onTol(ctx));
        if (!hit) throw new ReaderError(`no line ends on the ${o.value.name} at that height`);
        r.inspect({ phase: 'shift', text: `Where the line meets the ${o.value.name}, a line ends`, at: hit.p, mark: hit.mark, path: { kind: 'alignment', id: other.id } });
        const back = traceInk(r, ctx.scene, hit.mark, { phase: 'shift', text: 'Trace the line back', arrive: `Arrive at the ${o.rank.name}` });
        r.mark('found', 'the line found', back, { phase: 'shift', text: `Mark its ${o.rank.name} end`, at: back, mark: hit.mark, onMark: hit.mark, drop: ['Y'] });
        const i = countTo(r, items, { vmId: 'found' }, { phase: 'read', noun: 'end', ends: o.rank.ends, path: { kind: 'alignment', id: rail.id } });
        const rank = rankFromCount(r, ctx.n, 'count', countedBack(r, ctx.n, i), { phase: 'read' });
        r.release('found', { phase: 'read', text: `Reached the mark: the ${nth(rank)} month`, set: { answer: rank }, drop: ['count'] });
        return rank;
      },
    },
  ];
}

export const STRATEGIES: readonly Strategy[] = [
  // ── bars: rank lives on the floor, an ordered path ──
  {
    id: 'bars-q1',
    caseId: 'bars',
    query: 'Q1',
    label: 'Count along the floor, measure the bar',
    idea: 'Count the feet along the floor to month k, then read that bar’s length against the scale.',
    uses: [],
    run(r, ctx, q) {
      const k = kOf(q);
      const floor = pickAlignment(ctx.scene, 'x', 'low');
      const items = alignmentItems(ctx.scene, floor);
      requireAll(items, ctx.n, 'floor');
      poseQ1(r, k);
      aimAt(r, ctx.n, k);
      const i = countTo(r, items, { index: k - 1 }, { phase: 'shift', noun: 'foot', ends: ['left', 'right'], path: { kind: 'alignment', id: floor.id } });
      const m = ctx.scene.marks[items[i]!.mark]!;
      const v = valueOf(ctx, m.length);
      r.measure({ phase: 'read', text: `Measure the bar’s length against the scale: ${fmt(v)}`, at: { x: (m.a.x + m.b.x) / 2, y: (m.a.y + m.b.y) / 2 }, mark: m.id, set: { answer: fmt(v) }, drop: ['k', 'count'] });
      return v;
    },
  },
  {
    id: 'bars-q2',
    caseId: 'bars',
    query: 'Q2',
    label: 'Scan the line at Y, trace down, count the feet',
    idea: 'Scan along the horizontal through Y for the bar that ends on it, trace down to its foot, mark it, and count the feet to the mark.',
    uses: [],
    run(r, ctx, q) {
      const Y = yOf(q);
      const floor = pickAlignment(ctx.scene, 'x', 'low');
      const items = alignmentItems(ctx.scene, floor);
      requireAll(items, ctx.n, 'floor');
      const { level, line } = poseQ2(r, ctx, Y, 'y');
      const hit = scanLine(r, lineHits(ctx.scene, 'x', ctx.origin.y + level, onTol(ctx)), { phase: 'shift', line, noun: 'bar that ends on the line' });
      const foot = traceInk(r, ctx.scene, hit.mark, { phase: 'shift', text: 'Trace down the bar', arrive: 'Arrive at its foot on the floor' });
      r.mark('found', 'the bar found', foot, { phase: 'shift', text: 'Mark its foot', at: foot, mark: hit.mark, onMark: hit.mark, drop: ['Y'] });
      const i = countTo(r, items, { vmId: 'found' }, { phase: 'read', noun: 'foot', ends: ['left', 'right'], path: { kind: 'alignment', id: floor.id } });
      const rank = rankFromCount(r, ctx.n, 'count', countedBack(r, ctx.n, i), { phase: 'read' });
      r.release('found', { phase: 'read', text: `Reached the mark: the ${nth(rank)} month`, set: { answer: rank }, drop: ['count'] });
      return rank;
    },
  },

  // ── slope graphs: rank lives on one rail; the value is across the crossings, on the other ──
  ...railPair({
    caseId: 'slope-graph',
    rank: { along: 'y', prefer: 'low', name: 'left rail', ends: ['bottom', 'top'], up: 'up the left rail' },
    value: { along: 'y', prefer: 'high', name: 'right rail' },
  }),
  ...railPair({
    caseId: 'l-rail-slope-graph',
    rank: { along: 'x', prefer: 'low', name: 'floor', ends: ['left', 'right'], up: 'along the floor' },
    value: { along: 'y', prefer: 'low', name: 'wall' },
  }),

  // ── flopped bars: rank lives in the bars' lengths (their free ends' x), value on the wall ──
  {
    id: 'flopped-q1-sweep',
    caseId: 'flopped-bars',
    query: 'Q1',
    label: 'Sweep across the free ends, read the height',
    idea: 'Sweep a vertical line out from the nearer side, stopping at each free end, to the k-th; read its height against the scale.',
    uses: ['sweep'],
    run(r, ctx, q) {
      const k = kOf(q);
      const tips = sweepOrder(freeEnds(ctx.scene, ctx.origin.x), 'x');
      requireAll(tips, ctx.n, 'set of free ends');
      poseQ1(r, k);
      aimAt(r, ctx.n, k);
      const i = sweepTo(r, ctx.scene, tips, 'x', { index: k - 1 }, { phase: 'shift', noun: 'free end', ends: ['wall', 'far side'], tol: 0 });
      return measurePosition(r, ctx, tips[i]!.p, tips[i]!.mark, 'y', 'read', ['k', 'count']);
    },
  },
  {
    id: 'flopped-q1-rounds',
    caseId: 'flopped-bars',
    query: 'Q1',
    label: 'Rounds up the wall: find the next shortest, k times',
    idea: 'Without a sweep: go up the wall bar by bar, measuring each length and keeping the shortest one longer than the last round’s, and repeat until the k-th.',
    uses: [],
    run(r, ctx, q) {
      const k = kOf(q);
      const wall = pickAlignment(ctx.scene, 'y', 'low');
      const items = alignmentItems(ctx.scene, wall);
      requireAll(items, ctx.n, 'wall');
      poseQ1(r, k);
      const back = countedBack(r, ctx.n, k - 1);
      const rounds = back ? ctx.n + 1 - k : k;
      const word = back ? 'longest' : 'shortest';
      r.compute({ phase: 'locate', text: back ? `Month ${k} is among the longer bars: find the ${nth(rounds)} longest` : `Find the ${nth(rounds)} shortest bar`, set: { left: rounds }, drop: ['k'] });
      const path = { kind: 'alignment' as const, id: wall.id };
      let last = back ? Infinity : -Infinity;
      let winner: Item | null = null;
      for (let j = 1; j <= rounds; j++) {
        let best: { it: Item; len: number } | null = null;
        items.forEach((it, b) => {
          r.inspect({ phase: 'shift', text: b === 0 ? `Round ${j}: start at the bottom of the wall` : `Next bar up the wall`, at: it.p, mark: it.mark, path });
          const len = ctx.scene.marks[it.mark]!.length;
          r.measure({ phase: 'shift', text: 'Measure its length', at: it.p, mark: it.mark, set: { len: fmt(valueOf(ctx, len)) } });
          const beyondLast = back ? len < last : len > last;
          const better = beyondLast && (best === null || (back ? len > best.len : len < best.len));
          if (better) {
            best = { it, len };
            r.compute({ phase: 'shift', text: `Compare: the ${word} so far${Number.isFinite(last) ? ' past the last round’s' : ''}`, at: it.p, mark: it.mark, set: { best: fmt(valueOf(ctx, len)) }, drop: ['len'] });
            r.mark('best', `the ${word} so far`, it.p, { phase: 'shift', text: 'Mark it', at: it.p, mark: it.mark, onMark: it.mark });
          } else r.compute({ phase: 'shift', text: beyondLast ? 'Compare: not better' : 'Compare: already found in an earlier round', at: it.p, mark: it.mark, drop: ['len'] });
        });
        if (!best) throw new ReaderError('a round found no bar');
        const won: { it: Item; len: number } = best;
        winner = won.it;
        last = won.len;
        r.countStep({ phase: 'shift', text: `The marked bar is the ${nth(j)} ${word}`, at: won.it.p, mark: won.it.mark, set: { left: rounds - j, last: fmt(valueOf(ctx, last)) }, drop: ['best'] });
      }
      const w = winner!;
      const v = measurePosition(r, ctx, w.p, w.mark, 'y', 'read', ['left', 'last']);
      r.release('best', { phase: 'read', text: 'Done', set: {} });
      return v;
    },
  },
  {
    id: 'flopped-q2-sweep',
    caseId: 'flopped-bars',
    query: 'Q2',
    label: 'Find Y on the wall, sweep to its free end',
    idea: 'Find the bar at height Y on the wall, follow it to its free end and mark it, then sweep a vertical line in from the nearer side, counting free ends to the mark.',
    uses: ['sweep'],
    run(r, ctx, q) {
      const Y = yOf(q);
      const wall = pickAlignment(ctx.scene, 'y', 'low');
      const tips = sweepOrder(freeEnds(ctx.scene, ctx.origin.x), 'x');
      requireAll(tips, ctx.n, 'set of free ends');
      const { level } = poseQ2(r, ctx, Y, 'y');
      const y = ctx.origin.y + level;
      const hit = alignmentItems(ctx.scene, wall).find((it) => Math.abs(it.p.y - y) <= onTol(ctx));
      if (!hit) throw new ReaderError('no bar leaves the wall at that height');
      r.inspect({ phase: 'shift', text: 'The bar leaving the wall on the line', at: hit.p, mark: hit.mark, path: { kind: 'alignment', id: wall.id } });
      const tip = traceInk(r, ctx.scene, hit.mark, { phase: 'shift', text: 'Follow the bar out', arrive: 'Arrive at its free end' });
      r.mark('found', 'the bar found', tip, { phase: 'shift', text: 'Mark its free end', at: tip, mark: hit.mark, onMark: hit.mark, drop: ['Y'] });
      const i = sweepTo(r, ctx.scene, tips, 'x', { vmId: 'found' }, { phase: 'read', noun: 'free end', ends: ['wall', 'far side'], tol: 0 });
      const rank = rankFromCount(r, ctx.n, 'count', countedBack(r, ctx.n, i), { phase: 'read' });
      r.release('found', { phase: 'read', text: `Reached the mark: the ${nth(rank)} month`, set: { answer: rank }, drop: ['count'] });
      return rank;
    },
  },
  {
    id: 'flopped-q2-pass',
    caseId: 'flopped-bars',
    query: 'Q2',
    label: 'Find Y on the wall, count the shorter bars',
    idea: 'Without a sweep: find the bar at height Y and measure it, then go up the wall once, counting the bars shorter than it; its rank is one more.',
    uses: [],
    run(r, ctx, q) {
      const Y = yOf(q);
      const wall = pickAlignment(ctx.scene, 'y', 'low');
      const items = alignmentItems(ctx.scene, wall);
      requireAll(items, ctx.n, 'wall');
      const { level } = poseQ2(r, ctx, Y, 'y');
      const y = ctx.origin.y + level;
      const hit = items.find((it) => Math.abs(it.p.y - y) <= onTol(ctx));
      if (!hit) throw new ReaderError('no bar leaves the wall at that height');
      const path = { kind: 'alignment' as const, id: wall.id };
      r.inspect({ phase: 'shift', text: 'The bar leaving the wall on the line', at: hit.p, mark: hit.mark, path });
      const target = ctx.scene.marks[hit.mark]!.length;
      r.measure({ phase: 'shift', text: 'Measure its length', at: hit.p, mark: hit.mark, set: { target: fmt(valueOf(ctx, target)), count: 0 }, drop: ['Y'] });
      let shorter = 0;
      items.forEach((it, b) => {
        r.inspect({ phase: 'read', text: b === 0 ? 'Start at the bottom of the wall' : 'Next bar up the wall', at: it.p, mark: it.mark, path });
        const len = ctx.scene.marks[it.mark]!.length;
        r.measure({ phase: 'read', text: 'Measure its length', at: it.p, mark: it.mark, set: { len: fmt(valueOf(ctx, len)) } });
        if (it.mark === hit.mark) r.compute({ phase: 'read', text: 'Compare: the bar itself', at: it.p, mark: it.mark, drop: ['len'] });
        else if (len < target) {
          shorter++;
          r.compute({ phase: 'read', text: 'Compare: shorter', at: it.p, mark: it.mark, drop: ['len'] });
          r.countStep({ phase: 'read', text: `Count it: ${shorter} shorter`, at: it.p, mark: it.mark, set: { count: shorter } });
        } else r.compute({ phase: 'read', text: 'Compare: longer', at: it.p, mark: it.mark, drop: ['len'] });
      });
      const rank = shorter + 1;
      r.compute({ phase: 'read', text: `${shorter} bars are shorter, so it is the ${nth(rank)} month`, set: { answer: rank }, drop: ['count', 'target'] });
      return rank;
    },
  },
];

export const strategiesFor = (caseId: string, query: QueryKind): Strategy[] => STRATEGIES.filter((s) => s.caseId === caseId && s.query === query);
export const getStrategy = (id: string): Strategy | undefined => STRATEGIES.find((s) => s.id === id);
/** Whether every optional operation the strategy uses is switched on. */
export const available = (s: Strategy, cfg: Config): boolean => s.uses.every((op) => cfg.vision.reader.ops[op]);
