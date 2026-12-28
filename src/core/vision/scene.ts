// src/core/vision/scene.ts
//
// THE READER'S SCENE (visual-strategy model, stage 1; formal draft "Visual strategy model",
// §The reader). Before any strategy runs, a reader can use only what the figure itself offers:
//
//   • marks — the 12 strokes (a stroke no longer than the coincide tolerance is a DOT), plus the
//     frame's two axes when config.vision.scene.axes is on (ink the eye can follow);
//   • points — where mark ends sit, ends closer than the coincide tolerance being one point (the
//     hub of a spoke plot is one point holding twelve ends);
//   • contacts — a point lying on another mark's ink (a bar's foot on the floor axis);
//   • crossings — two marks' ink crossing away from their ends, with the crossing ANGLE (the
//     literature prices a shallow crossing about twice a right-angle one);
//   • overlaps — two strokes running along the same line;
//   • alignments — at least config minAligned points within τ (alignTol) of one straight line: a
//     FOUND path the eye can scan along (bar feet on a baseline, the far ends of a slope graph);
//     each is ordered along its line and notes the ink it runs along, if any;
//   • clearance — the distance from any point of a stroke to the nearest other ink, the quantity
//     a tracing step is limited by (∫ ds / max(r, floor) in the cost model, stage 2).
//
// The scene reads the FIGURE AND THE FRAME ONLY. It never sees the data: what a reader may take
// from a figure cannot depend on what the figure was drawn from. It also never consults a
// segment's stored endpoint order or the segments' storage order (CONCEPT §3: production
// coordinates); scene.test.ts permutes both and checks nothing changes.
//
// Constructed lines (perpendicular to an axis, rays through the origin) and sweeps are NOT part of
// the scene: they are the reader's own moves, built by the cost model on top of it (stage 2).

import { config, type Config } from '../../config';
import { end, N_SEGMENTS, start, type Figure, type Pt } from '../figure';
import { acuteAngle, canonicalDirection, dist, dot, fitLine, lerp, lineDistance, nearestOnSegment, segmentIntersection, sub } from './geometry';

export type MarkKind = 'stroke' | 'dot' | 'axis';

export interface SceneMark {
  /** Index into Scene.marks. Figure marks come first, in the figure's own segment order. */
  readonly id: number;
  readonly kind: MarkKind;
  /** The figure segment it is (strokes and dots), absent for axes. */
  readonly segment?: number;
  /** Which axis (axes only). */
  readonly axis?: 'x' | 'y';
  readonly a: Pt;
  readonly b: Pt;
  readonly length: number;
}

export interface SceneEnd {
  readonly mark: number;
  readonly side: 0 | 1;
  readonly p: Pt;
  /** The scene point it belongs to. */
  readonly point: number;
}

export interface ScenePoint {
  readonly id: number;
  /** The centroid of its ends. */
  readonly p: Pt;
  /** Indices into Scene.ends. */
  readonly ends: readonly number[];
  /** The figure marks with an end here (a dot counts once). */
  readonly marks: readonly number[];
}

export interface Contact {
  readonly point: number;
  /** A mark (stroke or axis) the point lies on without being one of its ends. */
  readonly mark: number;
  /** Where along that mark, 0 at a to 1 at b. */
  readonly t: number;
  readonly distance: number;
}

export interface Crossing {
  readonly marks: readonly [number, number];
  readonly p: Pt;
  /** The crossing's parameter along each of the two marks. */
  readonly t: readonly [number, number];
  /** The acute angle between the two marks, in (0, π/2]. */
  readonly angle: number;
}

export interface Overlap {
  readonly marks: readonly [number, number];
  /** The length both run along. */
  readonly length: number;
}

export interface Alignment {
  readonly id: number;
  /** Scene points, in order along `direction`. */
  readonly points: readonly number[];
  /** The fitted line: a point on it (the centroid) and its unit direction (toward +x, or +y). */
  readonly c: Pt;
  readonly direction: Pt;
  /** The largest distance of a member from the line (≤ τ). */
  readonly residual: number;
  /** The figure marks with an end among the members, in order of their first member along the
   *  line (a short bar can put both ends on a baseline: two points, one mark). */
  readonly marks: readonly number[];
  /** A mark (axis or stroke) whose ink every member lies within τ of, running along the line —
   *  the alignment is then drawn, not only found. Axes first. */
  readonly onInk?: number;
}

export interface Scene {
  readonly marks: readonly SceneMark[];
  readonly ends: readonly SceneEnd[];
  readonly points: readonly ScenePoint[];
  readonly contacts: readonly Contact[];
  readonly crossings: readonly Crossing[];
  readonly overlaps: readonly Overlap[];
  readonly alignments: readonly Alignment[];
  /** The tolerances the scene was read at. */
  readonly tol: { readonly coincide: number; readonly align: number; readonly minAligned: number };
}

export type SceneConfig = Config['vision']['scene'];

/** The frame's axes as ink: from the frame origin along the frame direction and its normal, to the
 *  page edge (config pageBounds). Figures live in the nonnegative quadrant (figureSpace), so the
 *  positive half-axes are the ones a reader sees. */
function axisMarks(cfg: Config, first: number): SceneMark[] {
  const [ox, oy] = cfg.frame.origin;
  const [dx, dy] = cfg.frame.direction;
  const n = Math.hypot(dx, dy) || 1;
  const u = { x: dx / n, y: dy / n };
  const w = { x: -u.y, y: u.x };
  const pb = cfg.pageBounds;
  // the farthest the ray from the origin reaches inside the page box
  const reach = (v: Pt): number => {
    let t = Infinity;
    if (v.x > 1e-12) t = Math.min(t, (pb.x1 - ox) / v.x);
    if (v.x < -1e-12) t = Math.min(t, (pb.x0 - ox) / v.x);
    if (v.y > 1e-12) t = Math.min(t, (pb.y1 - oy) / v.y);
    if (v.y < -1e-12) t = Math.min(t, (pb.y0 - oy) / v.y);
    return Number.isFinite(t) ? Math.max(0, t) : 0;
  };
  const o = { x: ox, y: oy };
  const mk = (v: Pt, axis: 'x' | 'y', id: number): SceneMark => {
    const L = reach(v);
    return { id, kind: 'axis', axis, a: o, b: { x: ox + v.x * L, y: oy + v.y * L }, length: L };
  };
  return [mk(u, 'x', first), mk(w, 'y', first + 1)];
}

/** Read the scene of a figure (module header). */
export function buildScene(figure: Figure, cfg: Config = config): Scene {
  const S = cfg.vision.scene;
  const tolC = S.coincideTol;
  const tolA = S.alignTol;

  // ── marks ──
  const marks: SceneMark[] = [];
  for (let i = 0; i < N_SEGMENTS; i++) {
    const a = start(figure, i);
    const b = end(figure, i);
    const length = dist(a, b);
    marks.push({ id: i, kind: length <= tolC ? 'dot' : 'stroke', segment: i, a, b, length });
  }
  if (S.axes) marks.push(...axisMarks(cfg, marks.length));
  const figureMarks = marks.filter((m) => m.kind !== 'axis');
  const ink = marks.filter((m) => m.kind !== 'dot'); // strokes and axes: ink with a direction

  // ── ends → points (single-linkage clusters within the coincide tolerance) ──
  const rawEnds = figureMarks.flatMap((m) => [
    { mark: m.id, side: 0 as const, p: m.a },
    { mark: m.id, side: 1 as const, p: m.b },
  ]);
  const parent = rawEnds.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < rawEnds.length; i++)
    for (let j = i + 1; j < rawEnds.length; j++) if (dist(rawEnds[i]!.p, rawEnds[j]!.p) <= tolC) parent[find(i)] = find(j);
  // number the clusters by their lowest-left centroid so point ids do not depend on storage order
  const groups = new Map<number, number[]>();
  rawEnds.forEach((_, i) => {
    const r = find(i);
    (groups.get(r) ?? groups.set(r, []).get(r)!).push(i);
  });
  const centroid = (idx: readonly number[]): Pt => ({
    x: idx.reduce((s, i) => s + rawEnds[i]!.p.x, 0) / idx.length,
    y: idx.reduce((s, i) => s + rawEnds[i]!.p.y, 0) / idx.length,
  });
  const clusters = [...groups.values()].map((idx) => ({ idx, p: centroid(idx) })).sort((u, v) => u.p.x - v.p.x || u.p.y - v.p.y);
  const pointOfEnd = new Array<number>(rawEnds.length);
  clusters.forEach((c, k) => c.idx.forEach((i) => (pointOfEnd[i] = k)));
  const ends: SceneEnd[] = rawEnds.map((e, i) => ({ ...e, point: pointOfEnd[i]! }));
  const points: ScenePoint[] = clusters.map((c, k) => ({
    id: k,
    p: c.p,
    ends: [...c.idx].sort((u, v) => u - v),
    marks: [...new Set(c.idx.map((i) => rawEnds[i]!.mark))].sort((u, v) => u - v),
  }));

  // ── contacts: a point on another mark's ink ──
  const contacts: Contact[] = [];
  for (const pt of points)
    for (const m of ink) {
      if (pt.marks.includes(m.id)) continue;
      const { t, d } = nearestOnSegment(pt.p, m.a, m.b);
      if (d <= tolC) contacts.push({ point: pt.id, mark: m.id, t, distance: d });
    }

  // ── crossings and overlaps among ink marks ──
  const crossings: Crossing[] = [];
  const overlaps: Overlap[] = [];
  const endsOf = (m: SceneMark): Pt[] => [m.a, m.b];
  for (let i = 0; i < ink.length; i++)
    for (let j = i + 1; j < ink.length; j++) {
      // the longer mark is the reference line, so the pair reads the same whichever is stored first
      const [m, n] = longerFirst(ink[i]!, ink[j]!);
      const um = sub(m.b, m.a);
      const un = sub(n.b, n.a);
      const angle = acuteAngle(um, un);
      // both of n's ends on m's line: the two run along one line — an overlap if they share
      // length, and never a crossing
      const dir = canonicalDirection(um);
      if (lineDistance(n.a, m.a, dir) <= tolC && lineDistance(n.b, m.a, dir) <= tolC) {
        const s = (p: Pt): number => dot(sub(p, m.a), dir);
        const [m0, m1] = [s(m.a), s(m.b)].sort((x, y) => x - y) as [number, number];
        const [n0, n1] = [s(n.a), s(n.b)].sort((x, y) => x - y) as [number, number];
        const len = Math.min(m1, n1) - Math.max(m0, n0);
        if (len > tolC) overlaps.push({ marks: [m.id, n.id], length: len });
        continue;
      }
      const hit = segmentIntersection(m.a, m.b, n.a, n.b);
      if (!hit) continue;
      // at (or within the tolerance of) an end it is a meeting or a contact, not a crossing
      if ([...endsOf(m), ...endsOf(n)].some((e) => dist(e, hit.p) <= tolC)) continue;
      crossings.push({ marks: [m.id, n.id], p: hit.p, t: [hit.t, hit.u], angle });
    }

  // ── alignments: maximal sets of ≥ minAligned points within τ of a line ──
  const alignments = findAlignments(points, S, ink);

  return { marks, ends, points, contacts, crossings, overlaps, alignments, tol: { coincide: tolC, align: tolA, minAligned: S.minAligned } };
}

/** Two marks, the longer first (ties broken by geometry, never by storage order). */
function longerFirst(p: SceneMark, q: SceneMark): [SceneMark, SceneMark] {
  if (p.length !== q.length) return p.length > q.length ? [p, q] : [q, p];
  const key = (m: SceneMark): number[] => [Math.min(m.a.x, m.b.x), Math.min(m.a.y, m.b.y), Math.max(m.a.x, m.b.x), Math.max(m.a.y, m.b.y)];
  const [kp, kq] = [key(p), key(q)];
  for (let k = 0; k < 4; k++) if (kp[k] !== kq[k]) return kp[k]! < kq[k]! ? [p, q] : [q, p];
  return p.id < q.id ? [p, q] : [q, p];
}

function findAlignments(points: readonly ScenePoint[], S: SceneConfig, ink: readonly SceneMark[]): Alignment[] {
  const tolA = S.alignTol;
  const P = points.map((p) => p.p);
  const within = (c: Pt, u: Pt): number[] => P.flatMap((p, k) => (lineDistance(p, c, u) <= tolA ? [k] : []));
  // An ALIGNMENT is declarative: a set A of ≥ minAligned points whose own least-squares line has
  // every member within τ and no other point within τ (A is closed under its line). The search
  // only proposes candidates — the points within τ of the line through each pair of points, then
  // each refit of those — and every candidate is judged by that definition alone, so the result
  // does not depend on the path that proposed it.
  const candidates = new Map<string, number[]>();
  const propose = (m: number[]): boolean => {
    if (m.length < S.minAligned) return false;
    const key = m.join(',');
    if (candidates.has(key)) return false;
    candidates.set(key, m);
    return true;
  };
  for (let i = 0; i < P.length; i++)
    for (let j = i + 1; j < P.length; j++) {
      if (dist(P[i]!, P[j]!) <= S.coincideTol) continue;
      let members = within(P[i]!, canonicalDirection(sub(P[j]!, P[i]!)));
      // follow the refits while they propose new sets (a handful of rounds settles every case seen)
      for (let round = 0; round < 8 && propose(members); round++) {
        const fit = fitLine(members.map((k) => P[k]!));
        members = within(fit.c, fit.u);
      }
    }
  const found: { members: number[]; c: Pt; u: Pt; residual: number }[] = [];
  for (const members of candidates.values()) {
    const { c, u } = fitLine(members.map((k) => P[k]!));
    const residual = Math.max(...members.map((k) => lineDistance(P[k]!, c, u)));
    if (residual > tolA) continue;
    const closed = within(c, u);
    if (closed.length !== members.length || closed.some((k, q) => k !== members[q])) continue;
    found.push({ members, c, u, residual });
  }
  // Every set is maximal for its own fitted line (no other point lies within τ of it). A set inside
  // a larger one is redundant only if the larger one is about as tight: twelve feet exactly on the
  // floor stay an alignment of their own even when a looser, tilted line also catches a thirteenth
  // point within τ. "About as tight" = within the coincide tolerance (the stroke width: a residual
  // difference below it does not show).
  const sets = found;
  const maximal = sets.filter(
    (s) => !sets.some((o) => o !== s && o.members.length > s.members.length && o.residual <= s.residual + S.coincideTol && s.members.every((k) => o.members.includes(k))),
  );
  return maximal
    .map((s) => {
      const along = (k: number): number => dot(sub(P[k]!, s.c), s.u);
      const ordered = [...s.members].sort((a, b) => along(a) - along(b));
      // the ink it runs along: axes first (x, then y), then the stroke the members sit closest to
      // (then the longer; then by geometry) — never by storage order
      const gap = (m: SceneMark): number => Math.max(...ordered.map((k) => nearestOnSegment(P[k]!, m.a, m.b).d));
      const rank = (m: SceneMark): number => (m.axis === 'x' ? 0 : m.axis === 'y' ? 1 : 2);
      const candidates = ink.filter((m) => gap(m) <= tolA);
      candidates.sort((a, b) => rank(a) - rank(b) || gap(a) - gap(b) || b.length - a.length || (longerFirst(a, b)[0] === a ? -1 : 1));
      const onInk = candidates[0];
      const marks = [...new Set(ordered.flatMap((k) => points[k]!.marks))];
      return { points: ordered, marks, c: s.c, direction: s.u, residual: s.residual, ...(onInk ? { onInk: onInk.id } : {}) };
    })
    .sort((a, b) => b.points.length - a.points.length || a.points[0]! - b.points[0]! || a.points[1]! - b.points[1]!)
    .map((a, id) => ({ id, ...a }));
}

// ── clearance ──────────────────────────────────────────────────────────────────────────────────

/** The distance from the point at parameter t along a mark to the nearest OTHER ink (strokes,
 *  dots and axes). Raw: the floor is the cost model's business. Infinity if nothing else is drawn. */
export function clearanceAt(scene: Scene, mark: number, t: number): number {
  const m = scene.marks[mark]!;
  const p = lerp(m.a, m.b, t);
  let r = Infinity;
  for (const n of scene.marks) {
    if (n.id === mark) continue;
    r = Math.min(r, nearestOnSegment(p, n.a, n.b).d);
  }
  return r;
}

/** Clearance sampled along a mark at config vision.scene.clearance.samples evenly spaced points,
 *  ends included. */
export function clearanceProfile(scene: Scene, mark: number, cfg: Config = config): { t: number; r: number }[] {
  const n = Math.max(2, cfg.vision.scene.clearance.samples);
  return Array.from({ length: n }, (_, k) => {
    const t = k / (n - 1);
    return { t, r: clearanceAt(scene, mark, t) };
  });
}
