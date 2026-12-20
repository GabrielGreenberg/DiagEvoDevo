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
      { term: 'left x', def: 'How far right the left end sits. If the two ends are level, the middle is used.' },
      { term: 'right x', def: 'How far right the right end sits. For a vertical bar it equals left x and mid x.' },
      { term: 'lower y', def: 'How high the lower end sits. A bar standing on the axis puts it at 0.' },
      { term: 'upper y', def: "How high the upper end sits. For bars standing on the axis this is the bar's height, the classic way to show a value." },
      { term: 'mid x', def: "How far right the segment's middle sits." },
      { term: 'mid y', def: "How high the segment's middle sits." },
      // frame-anchored distances — straight-line from the frame's anchor (the origin flagpole)
      { term: 'fr·near dist', def: "Straight-line distance from the origin to the segment's nearer end." },
      { term: 'fr·mid dist', def: "Straight-line distance from the origin to the segment's middle." },
      { term: 'fr·far dist', def: "Straight-line distance from the origin to the segment's farther end. Spokes show values this way." },
      // frame-anchored bearing — which way you'd point from the flagpole to face the midpoint
      { term: 'fr·mid angle', def: "The direction from the origin to the segment's middle, like a clock hand. Dials show values this way." },
      // the segment's own displacement readings — unsigned/axial: a drawn stroke has no arrowhead
      { term: 'tilt', def: "Which way the segment slants. A line has no arrowhead, so a slant and its reverse count as the same." },
      { term: '|run|', def: 'How far the segment spans sideways, ignoring direction.' },
      { term: '|rise|', def: 'How far the segment spans up or down, ignoring direction. For a bar standing on the axis it equals upper y and length.' },
      { term: 'length', def: "How long the drawn line is, end to end." },
    ],
  },
  {
    title: 'Score terms',
    entries: [
      { term: 'quality', def: 'The headline grade: how faithfully the figure shows the values and the label order. 0% for a random scribble, 100% for perfect.' },
      { term: 'total', def: 'The number the evolver actually climbs: faithfulness, plus bonuses, minus penalties.' },
      { term: 'tracking', def: 'How many of the distinct readings fit the data well (grade 0.9 or more).' },
      { term: 'grade', def: "One reading's score from 0 to 1 (the number at the end of each row): how well it matches the data, scaled down if its differences are hard to see." },
      { term: 'visibility', def: 'How clearly a reading varies across the segments (the chip after its name). Below 0.5 the row fades, because the eye could barely see the differences.' },
      { term: 'τ (order)', def: 'Order test: do the segments come out in the same order as the data? ↑ means the same way round, ↓ reversed.' },
      { term: 'r² (differences)', def: 'Differences test: do equal steps in the data give equal steps in the reading? 1 is a perfect straight-line fit (a shared offset is fine).' },
      { term: '∝ (proportions)', def: 'Proportions test: is the reading the data times one scale, measured from zero? This is what bar heights do.' },
      { term: 'comparable readings', def: 'The readings in the right kind of units to show a given thing (for example, lengths and positions for the values, not angles).' },
      { term: 'distinct readings', def: 'There are 24 raw measurements, but some always give identical numbers; with those merged, 14 genuinely different readings remain.' },
      { term: 'page+frame', def: 'This reading gives the same numbers whether it is measured from the page or from the origin, so the two copies count once.' },
      { term: 'agree', def: 'Pairs of readings that give the same number (1.00 = exactly equal). "ink" says how much their measurement lines lie on the same drawn line.' },
      { term: 'ruler drawn', def: 'For the top readings: how much of the line you would measure along is actually drawn (1.00 = fully drawn).' },
      { term: 'look', def: 'The path the eye travels to take one reading. Two readings whose paths lie on the same drawn line are one look, however many numbers it delivers.' },
      { term: 'effective looks', def: 'When readings on the same ink count once: how many separate looks the readings for this item add up to.' },
      { term: 'best reading counts most', def: 'How several readings of the same thing combine: the best one dominates, and each other faithful reading adds a little (a "smooth maximum").' },
      { term: 'meaningless-variation penalty', def: 'A charge for visible variation the data do not fix, such as unevenly spaced bars, ragged baselines or random tilts. Variation that follows from the data, directly or through other readings, is never charged.' },
      { term: 'off-page penalty', def: 'A charge for ink outside the page.' },
      { term: 'agreement bonus (same number / same ink)', def: 'Extra credit when two readings give the same number. "Same ink" also requires them to be measured along the same drawn line, which rules out shrinking segments to dots.' },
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
    ],
  },
  {
    title: 'Run terms',
    entries: [
      { term: 'trajectory', def: 'One evolving figure: a single run from random segments toward a diagram. Each gallery cell is one.' },
      { term: 'plateaued vs capped', def: "A trajectory stops either because its score stopped improving (plateaued) or because it hit the step limit (capped)." },
      { term: 'restart fresh/mutant', def: "When a slot restarts it begins either from brand-new random segments (fresh) or from a mutation of a good figure (mutant)." },
      { term: 'reference bars cell', def: 'The first gallery cell (BARS): a hand-made bar chart of the dataset, scored the same way as the evolving figures, as a benchmark.' },
      { term: 'max steps', def: "The per-trajectory step limit before a run is capped — raise it to let runs go longer." },
      { term: 'plateau eps', def: 'How flat the score must get before a run counts as plateaued. Smaller is stricter, so runs keep going longer.' },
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
