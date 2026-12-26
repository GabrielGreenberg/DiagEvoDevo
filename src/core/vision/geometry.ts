// src/core/vision/geometry.ts
//
// Plain-number plane geometry for the reader's scene (scene.ts). Nothing here is differentiated:
// the scene is a discrete reading of a finished figure, not part of the optimized score.

import type { Pt } from '../figure';

export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
export const norm = (a: Pt): number => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The point of segment ab nearest p: its parameter t ∈ [0, 1] and the distance. A segment of
 *  zero length is its one point. */
export function nearestOnSegment(p: Pt, a: Pt, b: Pt): { t: number; d: number } {
  const ab = sub(b, a);
  const L2 = dot(ab, ab);
  const t = L2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / L2)) : 0;
  return { t, d: dist(p, lerp(a, b, t)) };
}

/** Where segments ab and cd cross, as parameters (t on ab, u on cd), when their lines are not
 *  parallel and the crossing lies on both closed segments; null otherwise. */
export function segmentIntersection(a: Pt, b: Pt, c: Pt, d: Pt): { t: number; u: number; p: Pt } | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) <= 1e-12 * Math.max(1, dot(r, r), dot(s, s))) return null;
  const qp = sub(c, a);
  const t = cross(qp, s) / den;
  const u = cross(qp, r) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u, p: lerp(a, b, t) };
}

/** The acute angle between two directions, in [0, π/2]. */
export function acuteAngle(u: Pt, v: Pt): number {
  const c = Math.abs(dot(u, v)) / (norm(u) * norm(v) || 1);
  return Math.acos(Math.min(1, c));
}

/** The direction of a line in canonical sense: pointing toward +x, or +y when vertical. Unit. */
export function canonicalDirection(v: Pt): Pt {
  const n = norm(v) || 1;
  let u = { x: v.x / n, y: v.y / n };
  if (u.x < -1e-9 || (Math.abs(u.x) <= 1e-9 && u.y < 0)) u = { x: -u.x, y: -u.y };
  return u;
}

/** Total-least-squares line through points: the centroid and the principal direction
 *  (canonical sense). Needs at least two distinct points. */
export function fitLine(pts: readonly Pt[]): { c: Pt; u: Pt } {
  const n = pts.length;
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / n, y: pts.reduce((s, p) => s + p.y, 0) / n };
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  // principal axis of the 2×2 scatter: angle ½·atan2(2sxy, sxx − syy)
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { c, u: canonicalDirection({ x: Math.cos(th), y: Math.sin(th) }) };
}

/** Distance of p from the infinite line through c with unit direction u. */
export const lineDistance = (p: Pt, c: Pt, u: Pt): number => Math.abs(cross(u, sub(p, c)));
