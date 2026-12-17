// src/core/systems/families.ts
//
// FAMILIES of systems (Gabriel 2026-12-17: "a lot of 'stylistic' reduplication … X and Y based bar
// charts. i wonder if there is a rigorous way of sorting these into families, so that looking down
// the list, i can see how the best of each family does, and what really are the different
// families").
//
// A system is a production rule: data in, drawing out. Its FAMILY is what the data controls in the
// drawings it produces, read in the figure's own geometry (names.ts shapeOf), never the page's:
//
//   parallel segments   position across them · length · where each sits along its own line
//   angled segments     angle · length · how they are anchored (one hub, one meeting point, apart)
//
// each quantity marked by what it follows: the values, the label order, nothing (held still), or
// something else. A quantity counts as following the values (or the order, or as still) only if it
// does so in EVERY drawing on the family datasets (config systems.database.familySeeds), so a
// one-dataset accident (a tilt that happens to rank like the values) never decides a family.
//
// What a family leaves out is STYLE: which way the figure points (vertical or horizontal bars),
// where the held-still parts sit (bars on the axis, raised, hanging, floating at one level), and
// where the anchors of angled sticks line up (on a baseline, off a wall). Within a family, two
// systems are x/y TWINS when one's drawings are the other's with x and y swapped, on every family
// dataset (the swap is a symmetry of the reading set: left x ↔ lower y, right x ↔ upper y).

import type { DataSet } from '../data';
import type { Figure } from '../figure';
import { shapeOf, type Shape, type Track } from './names';

export interface FamilyInfo {
  /** The family (what the data controls); its plain label is familyLabel(key). */
  key: string;
  /** The x/y-twin class: equal for two systems whose drawings are each other's swapped. */
  variant: string;
}

/** One track over several drawings: the common track if all agree, otherwise 'other'. */
const agree = (ts: readonly Track[]): Track => (ts.every((t) => t === ts[0]) ? ts[0]! : 'other');

/** Where parallel segments sit along their own line: held at one level (by start, middle or end:
 *  which one is style), else what the placement follows. */
function placement(s: Track, m: Track, e: Track): Track {
  const ts = [s, m, e];
  for (const t of ['still', 'values', 'order'] as const) if (ts.includes(t)) return t;
  return 'other';
}

/** The family key of a system from its drawings on several datasets (figs[i] drawn on datas[i]). */
export function familyKey(figs: readonly Figure[], datas: readonly DataSet[]): string {
  const shapes: Shape[] = figs.map((f, i) => shapeOf(f, datas[i]!));
  const all = <K extends keyof Shape>(k: K): Shape[K][] => shapes.map((s) => s[k]);
  if (shapes.every((s) => s.parallel)) {
    const at = placement(agree(all('s')), agree(all('m')), agree(all('e')));
    return `parallel|across=${agree(all('c'))}|length=${agree(all('L'))}|at=${at}`;
  }
  // strung between two axes in every drawing: the family is what the two ends follow (which way
  // the axes stand is style); the slope graph is rank at one end, value at the other
  if (shapes.every((s) => s.rails)) {
    const ends = [agree(shapes.map((s) => s.rails!.first)), agree(shapes.map((s) => s.rails!.second))].sort();
    return `rails|ends=${ends.join(',')}`;
  }
  const anchor = shapes.every((s) => s.sharedStart) ? 'hub' : shapes.every((s) => s.sharedEnd) ? 'meet' : 'apart';
  return `angled|angle=${agree(all('tilt'))}|length=${agree(all('L'))}|anchor=${anchor}`;
}

/** A figure with x and y swapped (the reading set's own symmetry). */
export function swapXY(fig: Figure): Figure {
  const g = new Float64Array(fig.length);
  for (let i = 0; i < fig.length; i += 2) {
    g[i] = fig[i + 1]!;
    g[i + 1] = fig[i]!;
  }
  return g;
}

/** A drawing as text, item by item, each segment's endpoints in a fixed order (a segment has no
 *  direction), coordinates to `digits` decimals. */
export function drawingText(fig: Figure, digits = 2): string {
  const out: string[] = [];
  for (let i = 0; i < fig.length; i += 4) {
    const a = `${fig[i]!.toFixed(digits)},${fig[i + 1]!.toFixed(digits)}`;
    const b = `${fig[i + 2]!.toFixed(digits)},${fig[i + 3]!.toFixed(digits)}`;
    out.push(a < b ? `${a};${b}` : `${b};${a}`);
  }
  return out.join('|');
}

/** The x/y-twin class of a system from its drawings: the same for a system and its swap. */
export function variantKey(figs: readonly Figure[], digits = 2): string {
  const own = figs.map((f) => drawingText(f, digits)).join('#');
  const swapped = figs.map((f) => drawingText(swapXY(f), digits)).join('#');
  return own < swapped ? own : swapped;
}

export function familyInfo(figs: readonly Figure[], datas: readonly DataSet[]): FamilyInfo {
  return { key: familyKey(figs, datas), variant: variantKey(figs) };
}

const WORD: Record<Track, string> = { values: 'value', order: 'rank', still: 'fixed', other: 'varies' };

/** Plain words for a family key: a chart name where one fits, the tracked quantities otherwise. */
export function familyLabel(key: string): string {
  const [kind, ...parts] = key.split('|');
  const t = Object.fromEntries(parts.map((p) => p.split('='))) as Record<string, Track>;
  const said = (pairs: [string, Track][]): string => {
    const xs = pairs.filter(([, v]) => v !== undefined).map(([n, v]) => `${n} = ${WORD[v]}`);
    return xs.length ? ` (${xs.join(', ')})` : '';
  };
  if (kind === 'parallel') {
    const { across: c, length: L, at } = t as Record<string, Track>;
    if (c === 'still') return `segments on one line${said([['length', L!], ['start', at!]])}`;
    if (c === 'order' && L === 'values' && at === 'still') return 'bars';
    if (c === 'order' && L === 'values' && at === 'order') return 'staircase bars';
    if (c === 'values' && L === 'order' && at === 'still') return 'flopped bars';
    if (c === 'values' && L === 'order' && at === 'values') return 'flopped staircase bars';
    // equal marks placed by rank one way and value the other: the value runs along the marks
    // (vertical ticks stepping up) or across them (horizontal ticks stacked by value)
    if (L === 'still' && c === 'order' && at === 'values') return 'dot and tick plots (ticks along the value)';
    if (L === 'still' && c === 'values' && at === 'order') return 'dot and tick plots (ticks across the value)';
    return `parallel segments${said([['position', c!], ['length', L!], ['start', at!]])}`;
  }
  if (kind === 'rails') {
    const ends = (t as Record<string, string>).ends!.split(',') as Track[];
    if (ends.includes('order') && ends.includes('values')) return 'slope graphs';
    return `lines between two axes (ends = ${ends.map((e) => WORD[e]).join(' and ')})`;
  }
  const { angle: a, length: L, anchor } = t as Record<string, string>;
  if (anchor === 'hub' && a === 'order' && L === 'values') return 'spokes';
  if (anchor === 'hub' && a === 'values' && L === 'order') return 'flopped spokes';
  const noun = anchor === 'hub' ? 'fans' : anchor === 'meet' ? 'converging fans' : 'leaning sticks';
  return `${noun}${said([['angle', a as Track], ['length', L as Track]])}`;
}
