// src/core/vision/routines.ts
//
// COMPOSITE MOVES (formal draft §Deriving trace < 1D search < 2D search). Search, trace, count and
// sweep are not primitives: each is a sequence of primitive steps on the Reader, so its cost is
// what it inspects, marks and holds, never a number assigned to the composite itself.
//
//   • count along a path — the items of an ordered path (an alignment), counted from whichever end
//     is nearer (the reader knows n): one count step per item, or one glance for a small group
//     standing alone (subitizing);
//   • trace along ink — one inspection to set off, plus one at every crossing on the way (the two
//     continuations must be told apart; the flat 1 + x rule);
//   • scan along a constructed line — inspect the marks it meets, in order, until one passes the
//     test (a 1D search);
//   • sweep — slide a constructed line along an axis, stopping at each item: a count whose every
//     stop also inspects the other marks the line crosses there (optional operation).
//
// Every routine reads the SCENE only (positions, marks, alignments), never the data.

import type { Pt } from '../figure';
import { dist, lineDistance, scale, sub } from './geometry';
import { Reader, ReaderError, type Phase } from './reader';
import type { Alignment, Scene } from './scene';

/** An item to count: a figure mark and the place where the eye meets it. */
export interface Item {
  readonly mark: number;
  readonly p: Pt;
}

/** The items of an alignment, in order along it: each mark once, placed at its end lying closest
 *  to the alignment's line. A mark can put both ends among the members (a short bar's foot and
 *  tip on the floor; an L-rail line of small value, nearly lying on the floor); its place on the
 *  path is the end that is ON it, not the end that only comes near. A reading uses the end itself,
 *  not the merged point. */
export function alignmentItems(scene: Scene, a: Alignment): Item[] {
  // "on it": on the ink the alignment runs along when it is drawn (a floor axis), else on its
  // fitted line (which the near ends themselves pull toward them)
  const ink = a.onInk === undefined ? null : scene.marks[a.onInk]!;
  const c = ink ? ink.a : a.c;
  const u = ink ? scale(sub(ink.b, ink.a), 1 / Math.max(1e-12, ink.length)) : a.direction;
  const best = new Map<number, { p: Pt; d: number }>();
  for (const pid of a.points)
    for (const ei of scene.points[pid]!.ends) {
      const e = scene.ends[ei]!;
      const d = lineDistance(e.p, c, u);
      const cur = best.get(e.mark);
      if (!cur || d < cur.d) best.set(e.mark, { p: e.p, d });
    }
  const along = (p: Pt): number => (p.x - a.c.x) * a.direction.x + (p.y - a.c.y) * a.direction.y;
  return [...best]
    .map(([mark, { p }]) => ({ mark, p }))
    .sort((u, v) => along(u.p) - along(v.p) || u.mark - v.mark);
}

export type Axis = 'x' | 'y';

/** The best alignment running along an axis direction (within `slack` radians): the one holding
 *  the most marks, ties broken by position across the axis (`prefer` 'low' = smallest x for a
 *  vertical alignment, smallest y for a horizontal one). The system tells the reader WHICH line
 *  carries rank ("the floor", "the left rail"); the scene tells it where that line is. */
export function pickAlignment(scene: Scene, along: Axis, prefer: 'low' | 'high', slack = 0.1): Alignment {
  const cands = scene.alignments.filter((a) => Math.abs(along === 'x' ? a.direction.y : a.direction.x) <= Math.sin(slack));
  if (!cands.length) throw new ReaderError(`no alignment runs along ${along}`);
  const across = (a: Alignment): number => (along === 'x' ? a.c.y : a.c.x);
  cands.sort((p, q) => q.marks.length - p.marks.length || (prefer === 'low' ? across(p) - across(q) : across(q) - across(p)));
  return cands[0]!;
}

export interface CountOptions {
  readonly phase: Phase;
  /** Words for an item ("foot", "left end"). */
  readonly noun: string;
  /** Words for the two ends of the order: [the first item's end, the last item's end]. */
  readonly ends: readonly [string, string];
  /** The path counted along, for the display. */
  readonly path?: { readonly kind: 'alignment'; readonly id: number };
  /** The WM name of the running count. */
  readonly counter?: string;
}

/** Which end to count from, and how many count steps that takes, to reach the item at `index`. */
function plan(r: Reader, n: number, index: number): { back: boolean; steps: number } {
  const fwd = index + 1;
  const back = n - index;
  return r.rc.countFromEitherEnd && back < fwd ? { back: true, steps: back } : { back: false, steps: fwd };
}

/** Count along ordered items to the one at `target` (an index into `items`, when the rank is
 *  given, or the item on VM mark `vmId`, when the item has been found and marked). Returns the
 *  item's index. The count goes from the nearer end; counting from the far end costs one Compute
 *  (n + 1 − count) to turn the count into a rank. */
export function countTo(r: Reader, items: readonly Item[], target: { index: number } | { vmId: string }, o: CountOptions): number {
  const n = items.length;
  let index: number;
  if ('index' in target) index = target.index;
  else {
    const m = r.vmMark(target.vmId);
    if (!m) throw new ReaderError(`no visual-memory mark “${target.vmId}”`);
    index = items.findIndex((it) => it.mark === m.mark || dist(it.p, m.p) < 1e-9);
    if (index < 0) throw new ReaderError(`the marked ${o.noun} is not on the path counted`);
  }
  if (index < 0 || index >= n) throw new ReaderError(`there is no ${o.noun} ${index + 1} of ${n}`);
  const { back, steps } = plan(r, n, index);
  const counter = o.counter ?? 'count';
  const order = back ? items.slice(index).reverse() : items.slice(0, index + 1);
  const from = back ? o.ends[1] : o.ends[0];
  const glance = r.cc.subitize.limit;
  // how many of the first items are taken in at a glance: all of a short count; for a longer one,
  // the first `limit` when counting continues from the glance, else none
  const seen = steps <= glance ? steps : r.cc.subitize.beyond === 'continue' ? glance : 0;
  if (seen > 0)
    r.subitize(seen, {
      phase: o.phase,
      text: `Take in the ${seen === 1 ? `${o.noun} at the ${from} end` : `${seen} ${o.noun}s from the ${from} end`} at a glance`,
      at: order[seen - 1]!.p,
      mark: order[seen - 1]!.mark,
      ...(o.path ? { path: o.path } : {}),
      group: order.slice(0, seen).map((it) => it.p),
      set: { [counter]: seen },
    });
  order.slice(seen).forEach((it, j) =>
    r.countStep({
      phase: o.phase,
      text: seen === 0 && j === 0 ? `Start counting at the ${from} end: ${o.noun} 1` : `Count ${o.noun} ${seen + j + 1}`,
      at: it.p,
      mark: it.mark,
      ...(o.path ? { path: o.path } : {}),
      set: { [counter]: seen + j + 1 },
    }),
  );
  return index;
}

/** Turn a count from the far end into a rank (one Compute). */
export function rankFromCount(r: Reader, n: number, counter: string, back: boolean, o: { phase: Phase; set?: Record<string, number> }): number {
  const c = Number(r.held(counter));
  if (!back) return c;
  r.compute({ phase: o.phase, text: `Counted ${c} from the far end, so the rank is ${n} + 1 − ${c} = ${n + 1 - c}`, set: { ...(o.set ?? {}), [counter]: n + 1 - c } });
  return n + 1 - c;
}

/** Was the count to `index` among n made from the far end? */
export const countedBack = (r: Reader, n: number, index: number): boolean => plan(r, n, index).back;

/** The far end of `mark` from point p (the end the eye is not at). */
export function otherEnd(scene: Scene, mark: number, from: Pt): Pt {
  const m = scene.marks[mark]!;
  return dist(m.a, from) <= dist(m.b, from) ? m.b : m.a;
}

/** Trace along a mark's ink from the end nearest the fixation to its other end: one inspection to
 *  set off, plus one at each crossing passed (the continuation must be chosen against the other
 *  line). Returns the far end. */
export function traceInk(r: Reader, scene: Scene, mark: number, o: { phase: Phase; text: string; arrive: string }): Pt {
  const from = r.fixation;
  if (!from) throw new ReaderError('a trace starts at the fixation');
  const m = scene.marks[mark]!;
  const startIsA = dist(m.a, from) <= dist(m.b, from);
  const to = startIsA ? m.b : m.a;
  const cr = scene.crossings
    .filter((c) => c.marks[0] === mark || c.marks[1] === mark)
    .map((c) => ({ c, t: c.marks[0] === mark ? c.t[0] : c.t[1], other: c.marks[0] === mark ? c.marks[1] : c.marks[0] }))
    .map((x) => ({ ...x, s: startIsA ? x.t : 1 - x.t }))
    .sort((p, q) => p.s - q.s);
  const path = { kind: 'ink' as const, mark };
  r.inspect({ phase: o.phase, text: o.text, at: from, mark, path });
  cr.forEach(({ c, other }, j) =>
    r.inspect({ phase: o.phase, text: `Crossing ${j + 1} of ${cr.length}: keep to the line, not the one crossing it`, at: c.p, mark, path, distractors: [other] }),
  );
  r.inspect({ phase: o.phase, text: o.arrive, at: to, mark, path });
  return to;
}

/** A candidate a constructed line meets: its mark, where, and whether it passes the test. */
export interface LineHit {
  readonly mark: number;
  readonly p: Pt;
  readonly pass: boolean;
}

/** The figure marks a horizontal (along 'x') or vertical (along 'y') constructed line at `level`
 *  meets, in order along the line: where each crosses it, or the end of it nearest the line when
 *  it ends within `tol` of it; `pass` = it ends there. */
export function lineHits(scene: Scene, along: Axis, level: number, tol: number): LineHit[] {
  const out: LineHit[] = [];
  const across = (p: Pt): number => (along === 'x' ? p.y : p.x);
  const on = (p: Pt): number => (along === 'x' ? p.x : p.y);
  for (const m of scene.marks) {
    if (m.kind === 'axis') continue;
    const ea = Math.abs(across(m.a) - level);
    const eb = Math.abs(across(m.b) - level);
    if (Math.min(ea, eb) <= tol) {
      const p = ea <= eb ? m.a : m.b;
      out.push({ mark: m.id, p, pass: true });
      continue;
    }
    const lo = Math.min(across(m.a), across(m.b));
    const hi = Math.max(across(m.a), across(m.b));
    if (level > lo && level < hi) {
      const t = (level - across(m.a)) / (across(m.b) - across(m.a));
      const p = { x: m.a.x + t * (m.b.x - m.a.x), y: m.a.y + t * (m.b.y - m.a.y) };
      out.push({ mark: m.id, p, pass: false });
    }
  }
  return out.sort((p, q) => on(p.p) - on(q.p));
}

/** Scan along a constructed line from its start, inspecting each mark met until one passes.
 *  Returns it (a 1D search: up to every mark the line meets, no marks needed). */
export function scanLine(r: Reader, hits: readonly LineHit[], o: { phase: Phase; line: { p: Pt; u: Pt }; noun: string }): LineHit {
  const path = { kind: 'line' as const, ...o.line };
  for (let j = 0; j < hits.length; j++) {
    const h = hits[j]!;
    r.inspect({
      phase: o.phase,
      text: h.pass ? `Mark ${j + 1} met along the line ends here: the ${o.noun}` : `Mark ${j + 1} met along the line runs on past it: not it`,
      at: h.p,
      mark: h.mark,
      path,
    });
    if (h.pass) return h;
  }
  throw new ReaderError(`no ${o.noun} on the line`);
}

/** The figure marks (other than `own`) a constructed line perpendicular to `along` through `level`
 *  crosses: the sweep's distractors at a stop. */
export function sweepDistractors(scene: Scene, along: Axis, level: number, own: number, tol: number): number[] {
  const out: number[] = [];
  const co = (p: Pt): number => (along === 'x' ? p.x : p.y);
  for (const m of scene.marks) {
    if (m.kind === 'axis' || m.id === own) continue;
    const lo = Math.min(co(m.a), co(m.b));
    const hi = Math.max(co(m.a), co(m.b));
    if (level >= lo - tol && level <= hi + tol) out.push(m.id);
  }
  return out;
}

/** Sweep a constructed line along `along` over the items (sorted along that axis here), counting
 *  stops to the target from the nearer end. Each stop costs a count step plus one inspection per
 *  other mark the line crosses there. Never subitized: the items do not stand alone on a path. */
export function sweepTo(
  r: Reader,
  scene: Scene,
  items: readonly Item[],
  along: Axis,
  target: { index: number } | { vmId: string },
  o: { phase: Phase; noun: string; ends: readonly [string, string]; counter?: string; tol: number },
): number {
  const co = (p: Pt): number => (along === 'x' ? p.x : p.y);
  const sorted = [...items].sort((p, q) => co(p.p) - co(q.p));
  const n = sorted.length;
  let index: number;
  if ('index' in target) index = target.index;
  else {
    const m = r.vmMark(target.vmId);
    if (!m) throw new ReaderError(`no visual-memory mark “${target.vmId}”`);
    index = sorted.findIndex((it) => it.mark === m.mark);
    if (index < 0) throw new ReaderError(`the marked ${o.noun} is not among the items swept`);
  }
  const { back } = plan(r, n, index);
  const order = back ? sorted.slice(index).reverse() : sorted.slice(0, index + 1);
  const from = back ? o.ends[1] : o.ends[0];
  const counter = o.counter ?? 'count';
  const u = along === 'x' ? { x: 0, y: 1 } : { x: 1, y: 0 };
  order.forEach((it, j) => {
    const distractors = sweepDistractors(scene, along, co(it.p), it.mark, o.tol);
    r.sweepStop({
      phase: o.phase,
      text: `${j === 0 ? `Sweep in from the ${from}: stop 1` : `Sweep on: stop ${j + 1}`}${distractors.length ? `, passing over ${distractors.length} mark${distractors.length > 1 ? 's' : ''} the line crosses` : ''}`,
      at: it.p,
      mark: it.mark,
      path: { kind: 'line', p: it.p, u },
      distractors,
      set: { [counter]: j + 1 },
    });
  });
  return index;
}

/** The items of a sweep, sorted along the axis (for the caller's rank arithmetic). */
export const sweepOrder = (items: readonly Item[], along: Axis): Item[] =>
  [...items].sort((p, q) => (along === 'x' ? p.p.x - q.p.x : p.p.y - q.p.y));
