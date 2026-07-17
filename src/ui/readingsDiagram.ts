// src/ui/readingsDiagram.ts
//
// The READINGS DIAGRAM (user request 2026-07-13): an interactive key inside the Readings pod.
// Hovering (or keyboard-focusing) a reading chip lights up, on a fixed SAMPLE LINE, the exact
// geometry that reading measures — literally the reading's MEASUREMENT PATH where one exists
// (the same structural catalogue as strong coincidence, measurements/paths.ts: point x = ruler
// from the y-axis, point y = plumb from the x-axis, fr·dist = radial ruler from the origin,
// run/rise = the dogleg legs, length = the segment's own ink) and reference arcs for the two
// angle families (tilt: segment direction vs the page direction; fr·angle: the point's BEARING
// as seen from the frame origin). The value shown is computed from the sample coordinates with
// the same formulas the registry uses — pinned against REGISTRY.extract by an adversarial test,
// so the diagram cannot drift from the real semantics.
//
// Self-contained (the glossary pattern): mountReadingsDiagram(root) appends into the strip's
// <details> and attaches ONE delegated hover/focus listener; no store, no per-frame updates.

import { config } from '../config';
import { smoothMaxN, smoothMinN } from '../core/autograd/ops';
import { allCarriers, type Carrier } from '../core/measurements/registry';

// ── the sample scene (world coordinates; frame origin at 0,0; page direction = x) ──
export const SAMPLE = { sx: 35, sy: 30, ex: 80, ey: 75 } as const;

// TODO(census-2b): regenerate this catalogue (values, meaning lines, overlays) properly from the
// sorted carrier set — the edits below are the minimal dispatch for the new Part vocabulary.

const midOf = (): { x: number; y: number } => {
  const { sx, sy, ex, ey } = SAMPLE;
  return { x: (sx + ex) / 2, y: (sy + ey) / 2 };
};

/** The value each reading returns on the sample line — same formulas as readings.ts (v1 geometry:
 *  directions ∥ x, origin 0). Pinned to REGISTRY.extract by test; lengths in pu, angles in rad. */
export function sampleValue(c: Carrier): number {
  const m = c.measurement;
  const { sx, sy, ex, ey } = SAMPLE;
  if (m.part === 'displacement') {
    const dx = ex - sx;
    const dy = ey - sy;
    if (m.reading === 'projPar') return Math.sqrt(dx * dx + config.census.epsSort ** 2); // |run|
    if (m.reading === 'projPerp') return Math.sqrt(dy * dy + config.census.epsSort ** 2); // |rise|
    if (m.reading === 'magnitude') return Math.hypot(dx, dy);
    return Math.atan2(2 * dx * dy, dx * dx - dy * dy); // axial tilt θ_ax
  }
  if (m.part === 'midpoint') {
    const p = midOf();
    if (m.reading === 'projPar') return p.x;
    if (m.reading === 'projPerp') return p.y;
    if (m.reading === 'magnitude') return Math.hypot(p.x, p.y);
    return Math.atan2(p.y, p.x); // bearing-from-origin
  }
  // lo/hi: post-projection smooth sort of the two endpoint readings (readings.ts formulas)
  const epsSq = config.census.epsSort * config.census.epsSort;
  const pick = (a: number, b: number): number =>
    m.part === 'lo' ? smoothMinN(a, b, epsSq) : smoothMaxN(a, b, epsSq);
  if (m.reading === 'projPar') return pick(sx, ex);
  if (m.reading === 'projPerp') return pick(sy, ey);
  return pick(Math.hypot(sx, sy), Math.hypot(ex, ey)); // near/far dist
}

/** One-line meaning per reading, generic over (anchor, part, reading) — survives new geometries. */
export function describeReading(c: Carrier): string {
  const m = c.measurement;
  const merged = c.aliases.length > 0 ? ' (page ≡ frame here: origin at 0)' : '';
  if (m.part === 'displacement') {
    if (m.reading === 'projPar') return `|run| — the segment's unsigned horizontal extent along the page direction; a DIFFERENCE, so it has a true zero even on the bare page${merged}`;
    if (m.reading === 'projPerp') return `|rise| — the segment's unsigned vertical extent${merged}`;
    if (m.reading === 'magnitude') return `length — the segment's own ink, anchor- and direction-free${merged}`;
    return `tilt — the segment's own AXIS against the page direction (axial: a stroke read backwards is the same stroke); readable only if the segment has visible extent (the radius gate)${merged}`;
  }
  if (m.part === 'midpoint') {
    if (m.reading === 'projPar') return `x-position of the midpoint — read as a ruler from the y-axis at that height${merged}`;
    if (m.reading === 'projPerp') return `y-position of the midpoint — the plumb dropped to the frame axis${merged}`;
    if (m.reading === 'magnitude') return `straight-line distance from the FRAME ORIGIN to the midpoint — the radial ruler; the value carrier of polar/radial encodings (rays, dials)`;
    return `bearing of the midpoint as SEEN FROM the frame origin — the dial reading (cyclic); unreadable without radial distance (the radius gate)`;
  }
  // lo/hi sorted selectors (per-channel: which end is selected can differ per reading)
  if (m.reading === 'projPar') return `the ${m.part === 'lo' ? 'LEFTMOST' : 'RIGHTMOST'} of the two ends' x-positions — label-free: the reader sorts what is on the page${merged}`;
  if (m.reading === 'projPerp') return `the ${m.part === 'lo' ? 'LOWER' : 'UPPER'} of the two ends' y-positions — a grounded baseline makes lower y ≡ 0${merged}`;
  return `the ${m.part === 'lo' ? 'NEARER' : 'FARTHER'} of the two ends' distances from the frame origin — the sorted radial ruler`;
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

/** The highlight overlay for one carrier (world-geometry → svg markup).
 *  TODO(census-2b): regenerate with the soft-selected/midpoint-cross path geometry. */
export function overlayFor(c: Carrier): string {
  const m = c.measurement;
  const { sx, sy, ex, ey } = SAMPLE;
  const mid = midOf();
  if (m.part === 'displacement') {
    // |run|/|rise|: the displacement's axis shadow through the midpoint (the census-2b path form)
    if (m.reading === 'projPar') return line(Math.min(sx, ex), mid.y, Math.max(sx, ex), mid.y, 'rd-hl');
    if (m.reading === 'projPerp') return line(mid.x, Math.min(sy, ey), mid.x, Math.max(sy, ey), 'rd-hl');
    if (m.reading === 'magnitude') return line(sx, sy, ex, ey, 'rd-hl rd-ink');
    // tilt: reference ray + arc at the midpoint (axial — the arc shows the physical tilt)
    return line(mid.x, mid.y, mid.x + 18, mid.y, 'rd-ref') + arc(mid.x, mid.y, 24, Math.atan2(ey - sy, ex - sx), 'rd-hl');
  }
  // point-class: midpoint, or the sorted (lo/hi) selection per channel — display picks by
  // comparison (the smooth selection coincides away from ties)
  let p = mid;
  if (m.part === 'lo' || m.part === 'hi') {
    const wantLo = m.part === 'lo';
    if (m.reading === 'projPar') p = (sx <= ex) === wantLo ? { x: sx, y: sy } : { x: ex, y: ey };
    else if (m.reading === 'projPerp') p = (sy <= ey) === wantLo ? { x: sx, y: sy } : { x: ex, y: ey };
    else p = (Math.hypot(sx, sy) <= Math.hypot(ex, ey)) === wantLo ? { x: sx, y: sy } : { x: ex, y: ey };
  }
  if (m.reading === 'projPar') return line(0, p.y, p.x, p.y, 'rd-hl');
  if (m.reading === 'projPerp') return line(p.x, 0, p.x, p.y, 'rd-hl');
  if (m.reading === 'magnitude') return line(0, 0, p.x, p.y, 'rd-hl');
  // bearing: faint ray origin → point, reference ray, arc at the origin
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
      <text x="${X(sx) - 12}" y="${Y(sy) + 4}" class="rd-lbl">start</text>
      <text x="${X(ex) + 5}" y="${Y(ey) + 2}" class="rd-lbl">end</text>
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
