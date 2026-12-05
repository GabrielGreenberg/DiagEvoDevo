// src/ui/glossary.ts
//
// The GLOSSARY panel: a read-only, newcomer-friendly key to every term the UI puts on screen — the
// 14 readings, the score terms, the scoring options, and the run vocabulary. It sits between
// the Scoring panels and the Score panel, and reuses the Readings strip's fold mechanism
// EXACTLY (a <details class="readings"> with the ▸/▾ summary; see carrierStrip.ts / index.html CSS)
// so it looks and folds like its siblings. Collapsed by default (no `open` attribute).
//
// Unlike the Readings/Reinforcement panels there is NO pending/live state and no callbacks: the
// glossary is static reference text, so it mounts once and never updates. The Readings strip does
// not persist its fold state in prefs (its `open` is hard-coded in HTML), so — per spec — the
// glossary invents no persistence either; the browser tracks the <details> open/closed state.
//
// CONTENT lives in the exported GLOSSARY structure (a list of titled groups of {term, def} rows) so
// it is testable in isolation. The READINGS group's terms are the EXACT plain-English labels the
// measurement registry emits (registry.labelOf / carriers(cfg).label); an adversarial test iterates
// carriers(config) and asserts every live carrier label appears here, so a new/renamed reading that
// slips past the glossary fails CI rather than silently going undocumented.

import { SCORING_OPTIONS, SCORING_PRESETS } from '../scoringOptions';

/** One glossary entry: a term exactly as it appears in the UI, and a one- (max two-) line gloss. */
export interface GlossaryEntry {
  readonly term: string;
  readonly def: string;
}

/** A titled group of entries (rendered as a labelled subsection, mirroring the readings groups). */
export interface GlossaryGroup {
  readonly title: string;
  readonly entries: readonly GlossaryEntry[];
}

/**
 * The glossary content. The four groups match the four families of on-screen vocabulary. The
 * READINGS terms are verbatim carrier labels (registry.ts) — do not paraphrase them or the census
 * test breaks; the imagery (flagpole anchor, ruler laid across the page) is the project's voice.
 */
export const GLOSSARY: readonly GlossaryGroup[] = [
  {
    title: 'Readings',
    entries: [
      // sorted point positions (the sorted census) — the reader sorts what is on the page, never
      // the stored labels; when the two ends tie in a channel the mark is unorientable there and
      // the reading blends to the honest midpoint. Page and frame read the same vector under the
      // v1 geometry, so these show unprefixed.
      { term: 'left x', def: 'The leftmost of the two ends: its horizontal position, read like a mark on a ruler laid across the page (at a tie, the midpoint).' },
      { term: 'right x', def: 'The rightmost of the two ends: its horizontal position on that same page-ruler — for a vertical bar it agrees with left x and mid x.' },
      { term: 'lower y', def: 'The lower of the two ends: its vertical position — a grounded bar plants this on the axis.' },
      { term: 'upper y', def: "The upper of the two ends: its vertical position — an upward bar's tip height, the classic value reading." },
      { term: 'mid x', def: "Horizontal position of the segment's midpoint: the mark's one unambiguous x." },
      { term: 'mid y', def: "Vertical position of the segment's midpoint." },
      // frame-anchored distances — straight-line from the frame's anchor (the origin flagpole)
      { term: 'fr·near dist', def: "Straight-line distance from the frame's anchor point to the NEARER of the segment's two ends." },
      { term: 'fr·mid dist', def: "Straight-line distance from the frame's anchor point to the segment's midpoint." },
      { term: 'fr·far dist', def: "Straight-line distance from the frame's anchor point to the FARTHER end — the value carrier of rays and spokes." },
      // frame-anchored bearing — which way you'd point from the flagpole to face the midpoint
      { term: 'fr·mid angle', def: "The bearing from the frame's anchor to the segment's midpoint — the dial reading." },
      // the segment's own displacement readings — unsigned/axial: a drawn stroke has no arrowhead
      { term: 'tilt', def: "The segment's slant as an AXIS: a line read backwards is the same line, so a tilt and its 180° opposite are one reading (stored as the doubled angle)." },
      { term: '|run|', def: 'How far the segment spans sideways — its horizontal extent, unsigned: sideways-ness, not direction.' },
      { term: '|rise|', def: 'How far the segment spans up or down — its vertical extent, unsigned; a grounded vertical bar makes it equal upper y and length.' },
      { term: 'length', def: "The segment's total length: how long the drawn line is, end to end." },
    ],
  },
  {
    title: 'Score terms',
    entries: [
      { term: 'quality', def: "The headline 0–1 grade for one figure: how faithfully it diagrams the data, chance-corrected so a random scribble scores near 0." },
      { term: 'total', def: "The raw objective the evolver climbs, before it is rescaled into the plain-English quality grade." },
      { term: 'tracking', def: "How many distinct readings genuinely carry the data — the count of relations the figure gets right at once." },
      { term: 'salience', def: "A reader-resolution gate: differences too small for a viewer's eye to resolve are dimmed, so the score can't cash in on invisible precision (why some rows dim)." },
      { term: 'τ (order)', def: "Rank agreement, with ± direction: do the segments come out in the same order as the data values, and the right way round?" },
      { term: 'r² (linear fit)', def: "How close a reading is to a straight-line match with the data — 1 means it rises in perfect lockstep, offset allowed." },
      { term: '∝ (proportionality)', def: "Strict proportionality: the reading is the data times a single scale with no offset — true bar-chart behaviour." },
      { term: 'commensurable', def: "Two readings are commensurable when they are in the same units, so their numbers can be compared or set equal." },
      { term: 'distinct carriers vs census', def: "The census is all 24 raw measurements; distinct carriers are the 14 that read genuinely different things once exact duplicates are merged." },
      { term: 'deferred bearings', def: "An explicit census reduction: the two endpoint-bearing cells sit out this census — angles have no smaller/larger (no linear order on the circle), so a sorted 'near/far bearing' has no canonical meaning; only the midpoint keeps its bearing." },
      { term: 'data-ink penalty', def: "A cost for ink that carries no data: extra or wasted marks lower the score, rewarding lean diagrams." },
      { term: 'LSE / smooth-max', def: "A soft maximum: the best reading dominates the score, but extra matches that also agree still nudge it up." },
      { term: 'look', def: "The path the eye travels to perform one reading — its measurement path. Two readings whose paths lie on the same ink are one look: one act of reading, however many numbers it happens to deliver." },
      { term: 'aggregation unit (carriers | looks)', def: "What a relation's multiplicity counts. carriers — every distinct reading is its own slot (more matches wins, the certified default); looks — readings sharing one look collapse toward a single slot. At the default residue r = 1, repeating the data another way still earns the full carriers-style increment; lowering r shrinks that payment toward a small residue." },
      { term: 'inked-fraction bonus', def: "A self-demonstration credit, off by default: each reading earns the fraction of its measurement path that is actually inked — a grounded bar traces its own tip-height plumb — gated by the fidelity the reading has already earned." },
    ],
  },
  {
    // The Scoring panel's switches come straight from the options registry (label + help), so
    // the glossary can never drift from the panel; presets likewise.
    title: 'Scoring options',
    entries: [
      ...SCORING_OPTIONS.filter((o) => o.section === 'core' && o.kind.type !== 'number').map(
        (o) => ({ term: o.label, def: o.help }),
      ),
      ...SCORING_PRESETS.map((p) => ({ term: `${p.label} preset`, def: p.help })),
      { term: 'coincidence weak', def: "The score panel's name for the agreement bonus when equal numbers are enough." },
      { term: 'coincidence strong', def: "The score panel's name for the agreement bonus when the two readings must also lie on the same drawn ink (the 'ink' factor), and the segment must have real extent." },
      { term: 'enacted equations', def: "Equalities the figure physically enacts — like an axis identity — grounding the score in relations the drawing itself makes true." },
    ],
  },
  {
    title: 'Run terms',
    entries: [
      { term: 'trajectory', def: "One evolving figure's run: a single line of descent from random segments toward a diagram." },
      { term: 'plateaued vs capped', def: "A trajectory stops either because its score stopped improving (plateaued) or because it hit the step limit (capped)." },
      { term: 'restart fresh/mutant', def: "When a slot restarts it begins either from brand-new random segments (fresh) or from a mutation of a good figure (mutant)." },
      { term: 'reference bars cell', def: "A permanent gallery cell showing the ideal golden bar chart of the dataset, scored the same way as a benchmark to compare against." },
      { term: 'max steps', def: "The per-trajectory step limit before a run is capped — raise it to let runs go longer." },
      { term: 'plateau eps', def: "How flat the score must go before a run counts as plateaued — smaller is stricter, so runs keep going longer." },
    ],
  },
];

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Mount the read-only glossary once. Static content ⇒ no update function and no listeners: the
 * <details> open/closed state is handled natively by the browser, exactly like the Readings strip
 * (which also mounts its fold once and never rebuilds it). Collapsed by default: no `open`.
 */
export function mountGlossary(root: HTMLElement): void {
  const groupsHtml = GLOSSARY.map((g) => {
    const rows = g.entries
      .map(
        (e) =>
          `<div class="grow"><dt class="gterm">${esc(e.term)}</dt><dd class="gdef muted">${esc(e.def)}</dd></div>`,
      )
      .join('');
    return `<div class="gsection">
      <div class="rgname muted">${esc(g.title)}</div>
      <dl class="glist">${rows}</dl>
    </div>`;
  }).join('');

  root.innerHTML = `<details class="readings glossary">
    <summary>
      <h3>Glossary</h3>
    </summary>
    <div class="rhint muted">a plain-English key to every reading, score term, and control on screen</div>
    ${groupsHtml}
  </details>`;
}
