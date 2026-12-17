// src/ui/readingsDiagram.ts
//
// The READINGS DIAGRAM (user request 2026-07-13): an interactive key inside the Readings pod.
// Hovering (or keyboard-focusing) a reading chip lights up, on a fixed SAMPLE LINE, the exact
// geometry that reading measures — literally the reading's MEASUREMENT PATH where one exists
// (the same structural catalogue as strong coincidence, measurements/paths.ts: point x = ruler
// from the y-axis, point y = plumb from the x-axis, fr·dist = radial ruler from the origin, the
// sorted lo/hi channels read at their SOFT-SELECTED endpoint, |run|/|rise| = the displacement's
// axis-shadow chords through the midpoint, length = the segment's own ink) and reference arcs
// for the two angle families (tilt: the segment's UNDIRECTED axis vs the page direction, drawn
// double-headed; fr·mid angle: the midpoint's BEARING as seen from the frame origin). The value
// shown is computed from the sample coordinates with the SAME core helpers the registry uses
// (smoothMinN/smoothMaxN/sabsN with config.census.epsSort — never re-derived locally) — pinned
// against REGISTRY.extract by an adversarial test, so the diagram cannot drift from the real
// semantics. The sample line, like every mark, is an UNORIENTED stroke: the catalogue takes the
// sample points as an unordered pair, and a swapped-endpoint test enforces it.
//
// Self-contained (the glossary pattern): mountReadingsDiagram(root) appends into the strip's
// <details> and attaches ONE delegated hover/focus listener; no store, no per-frame updates.

import { config } from '../config';
import { sabsN, smoothMaxN, smoothMinN } from '../core/autograd/ops';
import { allCarriers, type Carrier } from '../core/measurements/registry';
import type { Part, Reading } from '../core/measurements/types';
import { isCrossPart, selectChannelOf, sideOf } from '../core/measurements/types';

// ── the sample scene (world coordinates; frame origin at 0,0; page direction = x) ──

/** One stored sample line — sx/sy/ex/ey name STORAGE slots, not readings (the census never
 *  consults the order; the swapped-endpoint test feeds the same ink stored backwards). */
export interface SamplePts {
  readonly sx: number;
  readonly sy: number;
  readonly ex: number;
  readonly ey: number;
}

export const SAMPLE: SamplePts = { sx: 35, sy: 30, ex: 80, ey: 75 };

/** The distance channel with the readings.ts eps.length floor (lockstep rule). */
const dist = (px: number, py: number): number =>
  Math.sqrt(px * px + py * py + config.eps.length);

/** The value each reading returns on the sample line — the SAME formulas/helpers as readings.ts
 *  (v1 geometry: directions ∥ x, origin 0). Pinned to REGISTRY.extract by test; pu / rad. */
export function sampleValue(c: Carrier, s: SamplePts = SAMPLE): number {
  const m = c.measurement;
  const { sx, sy, ex, ey } = s;
  const epsSort = config.census.epsSort;
  if (m.part === 'displacement') {
    const dx = ex - sx;
    const dy = ey - sy;
    if (m.reading === 'projPar') return sabsN(dx, epsSort); // |run|
    if (m.reading === 'projPerp') return sabsN(dy, epsSort); // |rise|
    if (m.reading === 'magnitude') return dist(dx, dy); // length
    return Math.atan2(2 * dx * dy + 0, dx * dx - dy * dy); // axial tilt θ_ax (readings.ts identity)
  }
  if (m.part === 'midpoint') {
    const px = (sx + ex) / 2;
    const py = (sy + ey) / 2;
    if (m.reading === 'projPar') return px;
    if (m.reading === 'projPerp') return py;
    if (m.reading === 'magnitude') return dist(px, py);
    return Math.atan2(py, px); // bearing-from-origin
  }
  if (isCrossPart(m.part)) {
    // the selected end's other coordinate: the soft-selected point (readings.ts crossScalar)
    const p = softPoint(m.part, m.reading, s);
    return m.reading === 'projPar' ? p.x : p.y;
  }
  // lo/hi: post-projection smooth sort of the two endpoint readings (core smoothMinN/smoothMaxN
  // with ε_sort² — the identical selectors the registry extracts through)
  const epsSq = epsSort * epsSort;
  const pick = (a: number, b: number): number =>
    m.part === 'lo' ? smoothMinN(a, b, epsSq) : smoothMaxN(a, b, epsSq);
  if (m.reading === 'projPar') return pick(sx, ex);
  if (m.reading === 'projPerp') return pick(sy, ey);
  return pick(dist(sx, sy), dist(ex, ey)); // near/far dist
}

/** The SOFT-SELECTED endpoint of a sorted channel (paths.ts blend, midpoint±half-difference
 *  form): P_sel = (P₁+P₂)/2 + (P₁−P₂)·h, h = ±(c₁−c₂)/(2·sabs(c₁−c₂, ε_sort)) — coincides with
 *  the winning endpoint away from ties, blends to the midpoint at a tie; exchange-invariant. */
function softPoint(part: Exclude<Part, 'midpoint' | 'displacement'>, reading: Reading, s: SamplePts): { x: number; y: number } {
  const { sx, sy, ex, ey } = s;
  // a cross part selects by the OTHER projection (types.ts CrossPart)
  const by = isCrossPart(part) ? selectChannelOf(part) : reading;
  const side = isCrossPart(part) ? sideOf(part) : part;
  const chan = (px: number, py: number): number =>
    by === 'projPar' ? px : by === 'projPerp' ? py : dist(px, py);
  const t = chan(sx, sy) - chan(ex, ey);
  const h0 = t / (2 * sabsN(t, config.census.epsSort));
  const h = side === 'hi' ? h0 : -h0;
  return { x: (sx + ex) / 2 + (sx - ex) * h, y: (sy + ey) / 2 + (sy - ey) * h };
}

/** One plain-language meaning line per reading, generic over (anchor, part, reading). */
export function describeReading(c: Carrier): string {
  const m = c.measurement;
  const merged = c.aliases.length > 0 ? ' (measured from the page or the origin, it is the same here)' : '';
  if (m.part === 'displacement') {
    if (m.reading === 'projPar')
      return `how far the segment spans sideways, ignoring direction${merged}`;
    if (m.reading === 'projPerp')
      return `how far the segment spans up or down, ignoring direction; for a vertical bar this is its length${merged}`;
    if (m.reading === 'magnitude')
      return `how long the drawn line is, end to end${merged}`;
    return `which way the line slants. A line has no arrowhead, so a slant and its reverse count as the same; the value shown is doubled to make that work. Only readable on lines long enough to see${merged}`;
  }
  if (m.part === 'midpoint') {
    if (m.reading === 'projPar')
      return `how far right the segment's middle sits, measured from the vertical axis${merged}`;
    if (m.reading === 'projPerp')
      return `how high the segment's middle sits above the horizontal axis${merged}`;
    if (m.reading === 'magnitude')
      return `straight-line distance from the origin to the segment's middle; what dials and spokes use to show values`;
    return `the direction you would face, standing at the origin, to look at the segment's middle (like a clock hand). Only readable when the middle is far enough from the origin`;
  }
  if (isCrossPart(m.part)) {
    const end = { loPar: 'left', hiPar: 'right', loPerp: 'lower', hiPerp: 'upper' }[m.part];
    return m.reading === 'projPerp'
      ? `how high the segment's ${end} end sits. With the two ends at fixed x, a slope graph shows one number at each end this way; if the ends are level sideways, it uses the middle${merged}`
      : `how far right the segment's ${end} end sits. The sideways twin of the ${end === 'lower' ? 'left' : 'right'}-end height; if the ends are at the same height, it uses the middle${merged}`;
  }
  // sorted selectors: each one picks its own end, so lower y and left x may pick different ends
  const lo = m.part === 'lo';
  if (m.reading === 'projPar')
    return `how far right the segment's ${lo ? 'left' : 'right'} end sits. The reader just looks for the ${lo ? 'leftmost' : 'rightmost'} end; if the ends are level, it uses the middle${merged}`;
  if (m.reading === 'projPerp')
    return lo
      ? `how high the segment's lower end sits; a bar standing on the axis puts this at 0${merged}`
      : `how high the segment's upper end sits; for bars standing on the axis this is the bar's height, the classic way to show a value${merged}`;
  return lo
    ? `straight-line distance from the origin to the segment's nearer end`
    : `straight-line distance from the origin to the segment's farther end; what spokes use to show values`;
}

// ── world → svg mapping ─────────────────────────────────────────────────────────
const W = 264;
const H = 190;
const X = (wx: number): number => 26 + wx * 2.1;
const Y = (wy: number): number => 164 - wy * 1.72;

const fmt = (c: Carrier): string => {
  const v = sampleValue(c);
  return c.unitClass === 'angle' ? `${v.toFixed(2)} rad` : `${v.toFixed(1)} pu`;
};

const line = (x1: number, y1: number, x2: number, y2: number, cls: string): string =>
  `<line x1="${X(x1).toFixed(1)}" y1="${Y(y1).toFixed(1)}" x2="${X(x2).toFixed(1)}" y2="${Y(y2).toFixed(1)}" class="${cls}"/>`;

/** CCW arc from the +x reference direction to `theta`, centered at world (cx, cy). */
const arc = (cx: number, cy: number, r: number, theta: number, cls: string): string => {
  const x0 = X(cx + r / 2.1);
  const y0 = Y(cy);
  const x1 = X(cx + (r / 2.1) * Math.cos(theta));
  const y1 = Y(cy + (r / 1.72) * Math.sin(theta));
  return `<path d="M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 0 ${x1.toFixed(1)} ${y1.toFixed(1)}" class="${cls}" fill="none"/>`;
};

/** A small open arrowhead at world (cx, cy) pointing along `theta` (double-heads the tilt axis). */
const head = (cx: number, cy: number, theta: number): string => {
  const L = 4;
  const barb = (dt: number): string =>
    line(cx, cy, cx + L * Math.cos(theta + dt), cy + L * Math.sin(theta + dt), 'rd-hl');
  return barb(Math.PI - 0.5) + barb(Math.PI + 0.5);
};

/** The highlight overlay for one carrier (world-geometry → svg markup) — the measurement-path
 *  catalogue rendered: soft-selected rulers/plumbs/radials, midpoint-cross chords, the axial
 *  (double-headed) tilt indicator, and the fr·mid bearing arc. Exchange-invariant by the same
 *  constructions as paths.ts, so a swapped-endpoint sample renders the identical markup. */
export function overlayFor(c: Carrier, s: SamplePts = SAMPLE): string {
  const m = c.measurement;
  const { sx, sy, ex, ey } = s;
  const mid = { x: (sx + ex) / 2, y: (sy + ey) / 2 };
  if (m.part === 'displacement') {
    const dx = ex - sx;
    const dy = ey - sy;
    if (m.reading === 'projPar') {
      // |run|: the axis-shadow chord [M − ½sabs(Δx)·x̂, M + ½sabs(Δx)·x̂] (paths.ts)
      const half = sabsN(dx, config.census.epsSort) / 2;
      return line(mid.x - half, mid.y, mid.x + half, mid.y, 'rd-hl');
    }
    if (m.reading === 'projPerp') {
      const half = sabsN(dy, config.census.epsSort) / 2;
      return line(mid.x, mid.y - half, mid.x, mid.y + half, 'rd-hl');
    }
    if (m.reading === 'magnitude') {
      // the segment's own ink, drawn in canonical endpoint order so the RENDER, like the ink,
      // carries no stored orientation (the core path keeps the raw pair — pathOverlap's crossed
      // pairing neutralizes it there; display just sorts)
      const flip = ex < sx || (ex === sx && ey < sy);
      return flip ? line(ex, ey, sx, sy, 'rd-hl rd-ink') : line(sx, sy, ex, ey, 'rd-hl rd-ink');
    }
    // tilt: an AXIAL indicator — the stroke's axis through the midpoint, DOUBLE-HEADED
    // (unoriented: both ends are heads), plus the +x reference ray and the arc of the PHYSICAL
    // slant θ_ax/2 (the displayed value is the doubled angle; the caption states the convention).
    const phi = sampleValue(c, s) / 2; // physical tilt = θ_ax/2 ∈ (−π/2, π/2]
    const r = 26;
    const ax = Math.cos(phi) * r;
    const ay = Math.sin(phi) * r;
    return (
      line(mid.x - ax, mid.y - ay, mid.x + ax, mid.y + ay, 'rd-hl') +
      head(mid.x + ax, mid.y + ay, phi) +
      head(mid.x - ax, mid.y - ay, phi + Math.PI) +
      line(mid.x, mid.y, mid.x + 18, mid.y, 'rd-ref') +
      arc(mid.x, mid.y, 24, phi, 'rd-hl')
    );
  }
  // point-class: the midpoint, or the sorted channel's SOFT-SELECTED endpoint (paths.ts blend —
  // visually the winning endpoint away from ties, the midpoint at a tie)
  const p = m.part === 'midpoint' ? mid : softPoint(m.part, m.reading, s);
  if (m.reading === 'projPar') return line(0, p.y, p.x, p.y, 'rd-hl'); // ruler from the y-axis
  if (m.reading === 'projPerp') return line(p.x, 0, p.x, p.y, 'rd-hl'); // plumb from the x-axis
  if (m.reading === 'magnitude') return line(0, 0, p.x, p.y, 'rd-hl'); // radial ruler
  // fr·mid angle — the census's only bearing: faint ray origin → midpoint, reference ray, arc
  return (
    line(0, 0, p.x, p.y, 'rd-ref') + line(0, 0, 20, 0, 'rd-ref') + arc(0, 0, 26, Math.atan2(p.y, p.x), 'rd-hl')
  );
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const HINT = 'hover a reading to see what it measures on a sample line';  

/**
 * Mount the diagram inside the Readings pod (call AFTER mountCarrierStrip on the same root).
 * One delegated mouseover/mouseout/focusin/focusout listener pair drives the overlays.
 */
export function mountReadingsDiagram(root: HTMLElement): void {
  const details = root.querySelector('details.readings');
  if (!details) return;
  const carriers = allCarriers(config);
  const { sx, sy, ex, ey } = SAMPLE;
  const mx = (sx + ex) / 2;
  const my = (sy + ey) / 2;

  const overlays = carriers
    .map((c) => `<g data-oid="${esc(c.id)}" hidden>${overlayFor(c)}</g>`)
    .join('');
  const host = document.createElement('div');
  host.className = 'rdiagram';
  // NEUTRAL endpoint marks: the stroke is unoriented ink, so the two ends get identical dots and
  // no 'start'/'end' captions (the storage convention is displayed on the main canvas only).
  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="reading geometry on a sample line">
      <line x1="${X(-10)}" y1="${Y(0)}" x2="${X(112)}" y2="${Y(0)}" class="rd-axis"/>
      <line x1="${X(0)}" y1="${Y(-8)}" x2="${X(0)}" y2="${Y(92)}" class="rd-axis"/>
      <circle cx="${X(0)}" cy="${Y(0)}" r="2.4" class="rd-origin"/>
      <text x="${X(0) - 4}" y="${Y(0) + 12}" class="rd-lbl">0</text>
      ${overlays}
      <line x1="${X(sx)}" y1="${Y(sy)}" x2="${X(ex)}" y2="${Y(ey)}" class="rd-seg"/>
      <circle cx="${X(sx)}" cy="${Y(sy)}" r="3" class="rd-pt"/>
      <circle cx="${X(mx)}" cy="${Y(my)}" r="2.2" class="rd-pt rd-mid"/>
      <circle cx="${X(ex)}" cy="${Y(ey)}" r="3" class="rd-pt"/>
    </svg>
    <div class="rd-caption muted" data-r="dcaption">${esc(HINT)}</div>`;
  details.appendChild(host);

  const caption = host.querySelector<HTMLElement>('[data-r="dcaption"]');
  const show = (id: string | null): void => {
    for (const g of host.querySelectorAll<SVGGElement>('[data-oid]')) {
      // SVG elements have no `hidden` IDL attribute in the TS lib — set the content attribute
      // (same rendering semantics; jsdom + browsers both honor it).
      if (g.dataset.oid === id) g.removeAttribute('hidden');
      else g.setAttribute('hidden', '');
    }
    if (!caption) return;
    if (!id) {
      caption.textContent = HINT;
      return;
    }
    const c = carriers.find((x) => x.id === id);
    caption.textContent = c
      ? `${c.label} = ${fmt(c)} — ${describeReading(c)}`
      : HINT;
  };

  const chipId = (e: Event): string | null => {
    const chip = (e.target as HTMLElement).closest?.('.chip') as HTMLElement | null;
    return chip?.dataset.cid ?? null;
  };
  root.addEventListener('mouseover', (e) => {
    const id = chipId(e);
    if (id) show(id);
  });
  root.addEventListener('mouseout', (e) => {
    if (chipId(e)) show(null);
  });
  root.addEventListener('focusin', (e) => {
    const id = chipId(e);
    if (id) show(id);
  });
  root.addEventListener('focusout', (e) => {
    if (chipId(e)) show(null);
  });
}
