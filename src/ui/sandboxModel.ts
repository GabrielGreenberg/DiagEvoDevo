// src/ui/sandboxModel.ts
//
// The Sandbox's pure model (no DOM): hit-testing and dragging segment handles in WORLD units, and
// the term-by-term comparison of a figure's breakdown against the reference bars'. Kept DOM-free so
// the adversarial tests can drive it directly; ui/sandbox.ts only translates pointer pixels to world
// coordinates (through canvas.viewTransform, the exact inverse of what was drawn) and renders.

import { N_SEGMENTS, segBase, type Figure } from '../core/figure';
import type { Breakdown } from '../core/score';

/** What a pointer grabbed: one endpoint of a segment, or the whole segment (its body). */
export interface Handle {
  seg: number;
  part: 'start' | 'end' | 'body';
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * The handle under the world point (x, y), or null. Endpoints win over bodies (so a short segment
 * can still be stretched), and among endpoints the nearest within `tol` wins. A zero-length
 * segment's coincident endpoints resolve to 'end' — dragging pulls a segment out of a dot, the
 * useful direction (the start stays put as the anchor).
 */
export function hitTest(f: Figure, x: number, y: number, tol: number): Handle | null {
  let best: Handle | null = null;
  let bestD = tol;
  for (let i = 0; i < N_SEGMENTS; i++) {
    const b = segBase(i);
    const ds = Math.hypot(x - f[b]!, y - f[b + 1]!);
    const de = Math.hypot(x - f[b + 2]!, y - f[b + 3]!);
    if (de <= bestD) {
      bestD = de;
      best = { seg: i, part: 'end' };
    }
    if (ds < bestD) {
      bestD = ds;
      best = { seg: i, part: 'start' };
    }
  }
  if (best) return best;
  bestD = tol;
  for (let i = 0; i < N_SEGMENTS; i++) {
    const b = segBase(i);
    const d = distToSegment(x, y, f[b]!, f[b + 1]!, f[b + 2]!, f[b + 3]!);
    if (d <= bestD) {
      bestD = d;
      best = { seg: i, part: 'body' };
    }
  }
  return best;
}

/** A NEW figure with the handle moved by (dx, dy) world units. The input is never mutated. */
export function dragHandle(f: Figure, h: Handle, dx: number, dy: number): Figure {
  const out = Float64Array.from(f);
  const b = segBase(h.seg);
  if (h.part !== 'end') {
    out[b] = out[b]! + dx;
    out[b + 1] = out[b + 1]! + dy;
  }
  if (h.part !== 'start') {
    out[b + 2] = out[b + 2]! + dx;
    out[b + 3] = out[b + 3]! + dy;
  }
  return out;
}

/** A NEW figure with one coordinate set (the coordinate table's edit). Non-finite input is
 *  rejected (returns the figure unchanged) — the scorer must never see NaN from a typo. */
export function setCoord(f: Figure, seg: number, k: 0 | 1 | 2 | 3, value: number): Figure {
  if (!Number.isFinite(value) || seg < 0 || seg >= N_SEGMENTS) return f;
  const out = Float64Array.from(f);
  out[segBase(seg) + k] = value;
  return out;
}

// ── comparison with the reference bars ───────────────────────────────────────────

export interface TermRow {
  /** Stable key (tests, CSS). */
  key: string;
  /** Plain-language name. */
  label: string;
  /** Signed contribution to the total: reward and bonuses positive, penalties NEGATIVE. */
  figure: number;
  bars: number;
  /** figure − bars: negative = this term is where the figure loses ground to bars. */
  delta: number;
}

const RELATION_LABEL: Record<string, string> = {
  sales: 'Values read',
  order: 'Label order read',
};

const PENALTY_LABEL: Record<string, string> = {
  spuriousness: 'Meaningless-variation penalty',
  offPageInk: 'Off-page penalty',
  frozenDof: 'Uneven-baseline penalty',
  economy: 'Economy penalty',
};

/**
 * Every term of the total, signed as it enters it, for the figure and the bars side by side. The
 * rows sum EXACTLY to the totals (reward rows + bonus rows − penalty rows = total), which the tests
 * pin: the comparison can never show a gap the score doesn't have. Terms that are zero on both
 * sides (switched-off penalties/bonuses) are omitted.
 */
export function compareTerms(fig: Breakdown, bars: Breakdown): TermRow[] {
  const rows: TermRow[] = [];
  const push = (key: string, label: string, a: number, b: number): void => {
    if (a === 0 && b === 0) return;
    rows.push({ key, label, figure: a, bars: b, delta: a - b });
  };
  for (const rel of fig.relations) {
    const other = bars.relations.find((r) => r.key === rel.key);
    push(`rel:${rel.key}`, RELATION_LABEL[rel.key] ?? rel.key, rel.aggregated, other?.aggregated ?? 0);
  }
  push('bonus:coincidence', 'Agreement bonus', fig.bonuses.coincidence, bars.bonuses.coincidence);
  push(
    'bonus:inkedFraction',
    'Visible-ruler bonus',
    fig.bonuses.inkedFraction?.total ?? 0,
    bars.bonuses.inkedFraction?.total ?? 0,
  );
  for (const p of fig.penalties) {
    const other = bars.penalties.find((q) => q.name === p.name);
    push(`pen:${p.name}`, PENALTY_LABEL[p.name] ?? p.name, -p.weighted, -(other?.weighted ?? 0));
  }
  return rows;
}

/** One plain sentence on the gap: how far from bars, and which term accounts for most of it. */
export function summarizeGap(fig: Breakdown, bars: Breakdown, rows: readonly TermRow[]): string {
  const gap = fig.total - bars.total;
  const tol = 5e-4;
  if (Math.abs(gap) < tol) return 'Level with the bar chart.';
  const side = gap < 0 ? 'below' : 'above';
  // the term that moves the total most IN the gap's direction
  let top: TermRow | null = null;
  for (const r of rows) {
    if (Math.sign(r.delta) !== Math.sign(gap)) continue;
    if (!top || Math.abs(r.delta) > Math.abs(top.delta)) top = r;
  }
  const head = `${Math.abs(gap).toFixed(3)} ${side} the bar chart`;
  return top ? `${head}, mostly from ${top.label.toLowerCase()} (${fmtSigned(top.delta)}).` : `${head}.`;
}

export function fmtSigned(x: number): string {
  // anything that rounds to 0.000 prints as +0.000 (never a stray "−0.000")
  return `${x >= 0 || Math.abs(x) < 5e-4 ? '+' : '−'}${Math.abs(x).toFixed(3)}`;
}
