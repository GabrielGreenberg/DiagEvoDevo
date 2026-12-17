// src/core/systems/names.ts
//
// PLAIN NAMES for systems (Gabriel 2026-12-16: "give the systems intuitive names, like … 'floating
// bars'"). A name is read off the system's drawing of a dataset, in the figure's own geometry, not
// off reading ids: are the segments parallel (and which way), where do they start, and which of
// their geometric quantities follow the values, the label order, or stay put. So two systems that
// draw the same picture get the same name, whichever readings define them.
//
// Parallel segments are described in a frame along them (u) and across them (p): per segment the
// across position c, the start s and end e along u (s < e), the length L and the midpoint m.

import type { DataSet } from '../data';
import { orderVector } from '../data';
import type { Figure } from '../figure';

export type Track = 'still' | 'values' | 'order' | 'other';

/** Spearman rank correlation (average ranks for ties). */
function spearman(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const rank = (v: ArrayLike<number>): number[] => {
    const idx = Array.from(v, (x, i) => ({ x, i })).sort((p, q) => p.x - q.x);
    const r = new Array<number>(v.length);
    for (let k = 0; k < idx.length; ) {
      let j = k;
      while (j + 1 < idx.length && Math.abs(idx[j + 1]!.x - idx[k]!.x) < 1e-6) j++;
      for (let t = k; t <= j; t++) r[idx[t]!.i] = (k + j) / 2;
      k = j + 1;
    }
    return r;
  };
  const ra = rank(a);
  const rb = rank(b);
  const n = ra.length;
  const ma = ra.reduce((x, y) => x + y, 0) / n;
  const mb = rb.reduce((x, y) => x + y, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (ra[i]! - ma) * (rb[i]! - mb);
    saa += (ra[i]! - ma) ** 2;
    sbb += (rb[i]! - mb) ** 2;
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}

/** What a per-segment quantity follows on `data`: still (spread under `tol` page units), the
 *  values, the label order (|Spearman| ≥ 0.999), or something else. */
export function trackOf(q: readonly number[], data: DataSet, tol = 0.5): Track {
  if (Math.max(...q) - Math.min(...q) < tol) return 'still';
  if (Math.abs(spearman(q, data.values)) >= 0.999) return 'values';
  if (Math.abs(spearman(q, orderVector())) >= 0.999) return 'order';
  return 'other';
}

export interface Shape {
  parallel: boolean;
  /** Direction of parallel segments, degrees in [0, 180): 90 vertical, 0 horizontal. */
  angle: number;
  c: Track; s: Track; e: Track; L: Track; m: Track; tilt: Track;
  /** The start along u sits at 0 (on the axis) for every segment. */
  onAxis: boolean;
  /** Every segment starts from one point. */
  sharedStart: boolean;
  /** Every segment ends at one point. */
  sharedEnd: boolean;
  /** Every segment runs between the same two lines (two imaginary axes): its left ends share one x
   *  and its right ends another ('vertical' rails), or its lower ends one y and its upper ends
   *  another ('horizontal'), with what the end positions along the rails follow. Null when not. */
  rails: { orient: 'vertical' | 'horizontal'; first: Track; second: Track } | null;
}

export function shapeOf(fig: Figure, data: DataSet): Shape {
  const n = fig.length / 4;
  const seg = Array.from({ length: n }, (_, i) => ({ x0: fig[4 * i]!, y0: fig[4 * i + 1]!, x1: fig[4 * i + 2]!, y1: fig[4 * i + 3]! }));
  const tilts = seg.map((g) => {
    let a = (Math.atan2(g.y1 - g.y0, g.x1 - g.x0) * 180) / Math.PI;
    a = ((a % 180) + 180) % 180;
    return a > 179.5 ? 0 : a;
  });
  // axial spread of tilts (on the doubled circle)
  const cx = tilts.reduce((s, a) => s + Math.cos((a * Math.PI) / 90), 0) / n;
  const cy = tilts.reduce((s, a) => s + Math.sin((a * Math.PI) / 90), 0) / n;
  const parallel = Math.hypot(cx, cy) > 0.9999;
  const angle = ((((Math.atan2(cy, cx) * 90) / Math.PI) % 180) + 180) % 180;
  const ua = (angle * Math.PI) / 180;
  const u = { x: Math.cos(ua), y: Math.sin(ua) };
  // u points up or right-up: along-coordinates grow away from the axis
  if (u.y < -1e-9 || (Math.abs(u.y) < 1e-9 && u.x < 0)) { u.x = -u.x; u.y = -u.y; }
  const p = { x: -u.y, y: u.x };
  const along = (x: number, y: number): number => x * u.x + y * u.y;
  const across = (x: number, y: number): number => x * p.x + y * p.y;
  const s = seg.map((g) => Math.min(along(g.x0, g.y0), along(g.x1, g.y1)));
  const e = seg.map((g) => Math.max(along(g.x0, g.y0), along(g.x1, g.y1)));
  const c = seg.map((g) => (across(g.x0, g.y0) + across(g.x1, g.y1)) / 2);
  const L = seg.map((g) => Math.hypot(g.x1 - g.x0, g.y1 - g.y0));
  const m = s.map((v, i) => (v + e[i]!) / 2);
  const starts = seg.map((g) => (along(g.x0, g.y0) <= along(g.x1, g.y1) ? { x: g.x0, y: g.y0 } : { x: g.x1, y: g.y1 }));
  const ends = seg.map((g) => (along(g.x0, g.y0) <= along(g.x1, g.y1) ? { x: g.x1, y: g.y1 } : { x: g.x0, y: g.y0 }));
  const near = (pts: { x: number; y: number }[]): boolean => pts.every((q) => Math.hypot(q.x - pts[0]!.x, q.y - pts[0]!.y) < 0.5);
  // for non-parallel figures, start = the endpoint nearer the origin
  const nearO = seg.map((g) => (Math.hypot(g.x0, g.y0) <= Math.hypot(g.x1, g.y1) ? { x: g.x0, y: g.y0 } : { x: g.x1, y: g.y1 }));
  const farO = seg.map((g) => (Math.hypot(g.x0, g.y0) <= Math.hypot(g.x1, g.y1) ? { x: g.x1, y: g.y1 } : { x: g.x0, y: g.y0 }));
  // two rails: by x (left/right ends) or by y (lower/upper ends)
  const railsBy = (k: 0 | 1): Shape['rails'] => {
    const lo = seg.map((g) => ((k === 0 ? g.x0 <= g.x1 : g.y0 <= g.y1) ? [g.x0, g.y0] : [g.x1, g.y1]));
    const hi = seg.map((g) => ((k === 0 ? g.x0 <= g.x1 : g.y0 <= g.y1) ? [g.x1, g.y1] : [g.x0, g.y0]));
    const on = (pts: number[][]) => trackOf(pts.map((q) => q[k]!), data) === 'still';
    const gap = hi.reduce((a, q) => a + q[k]!, 0) / n - lo.reduce((a, q) => a + q[k]!, 0) / n;
    if (!on(lo) || !on(hi) || gap < 0.5) return null;
    const along = 1 - k;
    return { orient: k === 0 ? 'vertical' : 'horizontal', first: trackOf(lo.map((q) => q[along]!), data), second: trackOf(hi.map((q) => q[along]!), data) };
  };
  return {
    rails: parallel ? null : railsBy(0) ?? railsBy(1),
    parallel,
    angle,
    c: trackOf(c, data), s: trackOf(s, data), e: trackOf(e, data), L: trackOf(L, data), m: trackOf(m, data),
    tilt: parallel ? 'still' : trackOf(tilts.map((a) => (a < 0.25 ? 180 : a)), data, 0.5),
    onAxis: s.every((v) => Math.abs(v) < 0.5),
    sharedStart: parallel ? near(starts) : near(nearO),
    sharedEnd: parallel ? near(ends) : near(farO),
  };
}

const orient = (a: number): string => (Math.abs(a - 90) < 1 ? 'vertical' : a < 1 || a > 179 ? 'horizontal' : Math.abs(a - 45) < 1 ? 'rising' : Math.abs(a - 135) < 1 ? 'falling' : 'slanted');
const word = (t: Track): string => (t === 'values' ? 'value' : t === 'order' ? 'rank' : '');
/** "(angle = value, length = rank)" over the tracked quantities; '' when none is tracked. */
const attrs = (pairs: [string, Track][]): string => {
  const xs = pairs.filter(([, t]) => t === 'values' || t === 'order').map(([n, t]) => `${n} = ${word(t)}`);
  return xs.length ? ` (${xs.join(', ')})` : '';
};

/** A plain name for the picture a system draws on `data`. */
export function plainName(fig: Figure, data: DataSet): string {
  const k = shapeOf(fig, data);
  const n = fig.length / 4;
  if (k.parallel) {
    const o = orient(k.angle);
    if (k.c === 'still') return k.sharedStart ? `nested ${o} segments on one line` : `${o} segments on one line${attrs([['length', k.L], ['start', k.s]])}`;
    // where the segments start along their direction: on the axis, at one level off it, …
    const base = k.onAxis ? '' : k.s === 'still' ? 'raised ' : k.m === 'still' ? 'centered ' : k.e === 'still' ? 'hanging ' : 'floating ';
    if (k.L === 'values' && k.c === 'order') return k.s === 'order' ? `${o} staircase bars` : `${base}${o} bars`;
    if (k.L === 'order' && k.c === 'values') return k.s === 'values' ? `${o} flopped staircase bars` : `${base}${o} flopped bars`;
    if (k.L === 'still') {
      // equal segments: ticks (dots when short), placed by both position readings
      let len = 0;
      for (let i = 0; i < n; i++) len += Math.hypot(fig[4 * i + 2]! - fig[4 * i]!, fig[4 * i + 3]! - fig[4 * i + 1]!) / n;
      const what = len < 2 ? 'dot plot' : 'tick plot';
      if ((k.c === 'order' && k.m === 'values') || (k.c === 'values' && k.m === 'order')) return `${what}, ${o} ticks`;
      return `${o} ${what === 'dot plot' ? 'dots' : 'ticks'}${attrs([['position', k.c], ['offset', k.m]])}`;
    }
    if (k.L === 'values' && k.c === 'values') return `${base}${o} bars placed by value`;
    if (k.L === 'order' && k.c === 'order') return `${base}${o} bars, rank twice`;
    if (k.L === 'values') return `${base}${o} bars, scattered`;
    if (k.L === 'order') return `${base}${o} flopped bars, scattered`;
    return `${o} segments${attrs([['position', k.c], ['start', k.s], ['length', k.L]])}`;
  }
  // lines strung between two imaginary axes: a slope graph when one end carries the rank and the
  // other the value
  if (k.rails) {
    const { first, second } = k.rails;
    const o = k.rails.orient === 'vertical' ? '' : 'sideways ';
    if ((first === 'order' && second === 'values') || (first === 'values' && second === 'order')) return `${o}slope graph`;
    const ends = k.rails.orient === 'vertical' ? [['left end', first], ['right end', second]] : [['lower end', first], ['upper end', second]];
    return `${o}lines between two axes${attrs(ends as [string, Track][])}`;
  }
  // the tilts vary: sticks at different angles, described by where they start (the end nearer
  // the origin) and what the angle and the length follow
  const near = Array.from({ length: n }, (_, i) =>
    Math.hypot(fig[4 * i]!, fig[4 * i + 1]!) <= Math.hypot(fig[4 * i + 2]!, fig[4 * i + 3]!) ? [fig[4 * i]!, fig[4 * i + 1]!] : [fig[4 * i + 2]!, fig[4 * i + 3]!],
  );
  const xs = trackOf(near.map((p) => p[0]!), data);
  const ys = trackOf(near.map((p) => p[1]!), data);
  const what = attrs([['angle', k.tilt], ['length', k.L]]) || (k.L === 'still' ? ' (equal lengths)' : '');
  if (k.sharedStart) {
    if (k.tilt === 'order' && k.L === 'values') return 'spokes';
    if (k.tilt === 'values' && k.L === 'order') return 'flopped spokes';
    return k.L === 'still' ? `dial${what}` : `fan${what}`;
  }
  if (k.sharedEnd) return `converging fan${what}`;
  const where = ys === 'still' ? 'on a baseline' : xs === 'still' ? 'off a wall' : xs === ys && xs !== 'other' ? 'along a diagonal' : xs === 'order' || ys === 'order' ? 'in rank order' : 'scattered';
  return `leaning sticks ${where}${what}`;
}
