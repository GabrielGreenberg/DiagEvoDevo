// src/ui/scoringDiagram.ts
//
// The SCORING DIAGRAM (user request 2026-12-04: "maybe there can be a diagram, like there is for
// readings?"). The Readings pod has a hover key; this is its sibling for the Scoring panel.
// Hovering (or keyboard-focusing) a scoring option shows a side-by-side PICTURE CONTRAST: a small
// figure that earns what the option rewards (or avoids what it charges for) next to one that does
// not, with a one-line caption. Every scene is drawn from the same four-item toy dataset, so the
// pictures read as one story: bars standing on the axis are the reference, and each option is
// shown by what breaks when you take the bar chart apart.
//
// The scenes are illustrations of the IDEA, not computed scores — the real numbers are in the
// Score panel. Options without a picture of their own borrow their parent's (a strength or a
// tolerance shows the term it tunes); the search-schedule options have none and show a caption.
//
// Self-contained (the readingsDiagram pattern): mountScoringDiagram(root) inserts the figure into
// the Scoring panel and attaches one delegated hover/focus listener pair. No store, no per-frame
// updates.

/** The toy dataset every scene draws: four values, in label order. */
export const TOY_VALUES = [3, 5, 2, 4] as const;

// ── marks (world coordinates per panel: x ∈ [0, 60], y ∈ [−4, 44]; axis at y = 0) ──

type MarkClass = 'ink' | 'hl' | 'bad' | 'ghost';
type Mark =
  | { t: 'seg'; x1: number; y1: number; x2: number; y2: number; c: MarkClass }
  | { t: 'dot'; x: number; y: number; c: MarkClass }
  | { t: 'text'; x: number; y: number; s: string; c?: 'bad' | 'hl' }
  | { t: 'page'; x0: number; y0: number; x1: number; y1: number };

interface Panel {
  readonly label: string;
  readonly good: boolean;
  readonly marks: readonly Mark[];
}

export interface Scene {
  readonly left: Panel;
  readonly right: Panel;
  readonly caption: string;
}

const XS = [10, 22, 34, 46];
const K = 6; // bar height per unit of value
const seg = (x1: number, y1: number, x2: number, y2: number, c: MarkClass = 'ink'): Mark => ({ t: 'seg', x1, y1, x2, y2, c });
const dot = (x: number, y: number, c: MarkClass = 'ink'): Mark => ({ t: 'dot', x, y, c });
const text = (x: number, y: number, s: string, c?: 'bad' | 'hl'): Mark => (c ? { t: 'text', x, y, s, c } : { t: 'text', x, y, s });

/** Bars standing on the axis, heights = K·value (the reference picture). */
const bars = (heights: readonly number[] = TOY_VALUES.map((v) => v * K), c: MarkClass = 'ink'): Mark[] =>
  heights.map((h, i) => seg(XS[i]!, 0, XS[i]!, h, c));

/** Bars of the right length lifted to the given baselines (floating bars). */
const floating = (bases: readonly number[], c: MarkClass = 'ink'): Mark[] =>
  TOY_VALUES.map((v, i) => seg(XS[i]!, bases[i]!, XS[i]!, bases[i]! + v * K, c));

const FLOAT_BASES = [10, 4, 14, 7];

/** Dashed plumb lines from the axis up to each bar's foot (an undrawn ruler). */
const gaps = (bases: readonly number[]): Mark[] => bases.map((b, i) => seg(XS[i]!, 0, XS[i]!, b, 'ghost'));

const SCENES: Record<string, Scene> = {
  extraMatches: {
    left: {
      label: 'shows it two ways',
      good: true,
      marks: [...bars(undefined, 'hl'), text(30, 40, 'top height ✓  length ✓', 'hl')],
    },
    right: {
      label: 'shows it one way',
      good: false,
      marks: [...TOY_VALUES.map((v, i) => dot(XS[i]!, v * K, 'hl')), text(30, 40, 'top height ✓')],
    },
    caption:
      'On: a figure that shows the values in two ways (here each bar’s top height and its length) beats one that shows them once.',
  },
  countLooks: {
    left: {
      label: 'one look',
      good: false,
      marks: [...bars(undefined, 'hl'), text(30, 40, 'height and length: same line')],
    },
    right: {
      label: 'two looks',
      good: true,
      marks: [
        // horizontal strokes whose LENGTH and HEIGHT both track the value: two different lines
        ...TOY_VALUES.map((v, i) => seg(6 + i * 5, v * K, 6 + i * 5 + v * 7, v * K, 'hl')),
        ...TOY_VALUES.map((v, i) => seg(6 + i * 5, 0, 6 + i * 5, v * K, 'ghost')),
        text(30, 40, 'length across, height up'),
      ],
    },
    caption:
      'On: two readings measured along the same drawn line are one act of looking and share one slot of credit. Showing the data along two different lines still pays.',
  },
  agreement: {
    left: {
      label: 'readings agree',
      good: true,
      marks: [...bars(undefined, 'hl'), text(30, 40, 'top height = length', 'hl')],
    },
    right: {
      label: 'readings differ',
      good: false,
      marks: [...floating(FLOAT_BASES), ...gaps(FLOAT_BASES), text(30, 40, 'top height ≠ length', 'bad')],
    },
    caption:
      'Extra credit when two readings give the same number. A bar standing on the axis has top height = length; lift it off the axis and they no longer match.',
  },
  agreementKind: {
    left: {
      label: 'same number, same ink',
      good: true,
      marks: [...bars(undefined, 'hl'), text(30, 40, 'equal and on one line', 'hl')],
    },
    right: {
      label: 'the collapse trick',
      good: false,
      marks: [...TOY_VALUES.map((_, i) => dot(XS[i]!, 12, 'bad')), text(30, 40, 'dots: all readings 0', 'bad')],
    },
    caption:
      '“Same number” alone can be gamed: shrink every segment to a dot and all its readings agree for free. “Same ink” only pays when the two measurements run along a real drawn line.',
  },
  visibleRuler: {
    left: {
      label: 'ruler drawn',
      good: true,
      marks: [...bars(undefined, 'hl'), text(30, 40, 'axis to top is all ink', 'hl')],
    },
    right: {
      label: 'ruler missing',
      good: false,
      marks: [...floating(FLOAT_BASES), ...gaps(FLOAT_BASES), text(30, 40, 'dashes: undrawn ruler', 'bad')],
    },
    caption:
      'Extra credit when the line a reader would measure along is actually drawn. To read a bar’s top height you measure up from the axis; a bar on the axis draws that whole line itself.',
  },
  meaninglessVariation: {
    left: {
      label: 'unused properties constant',
      good: true,
      marks: [...bars(), text(30, 40, 'same baseline, same tilt')],
    },
    right: {
      label: 'meaningless variation',
      good: false,
      marks: [
        seg(9, 6, 11, 6 + 18, 'bad'),
        seg(22, 0, 22, 30),
        seg(32, 9, 37, 9 + 12, 'bad'),
        seg(46, 3, 44, 3 + 24, 'bad'),
        text(30, 40, 'ragged feet, random tilts', 'bad'),
      ],
    },
    caption:
      'Charges for any property that varies visibly but carries no data, like ragged baselines or random tilts. A reader would wonder what they mean.',
  },
  onPage: {
    left: {
      label: 'on the page',
      good: true,
      marks: [{ t: 'page', x0: 2, y0: -2, x1: 58, y1: 36 }, ...bars()],
    },
    right: {
      label: 'runs off the page',
      good: false,
      marks: [
        { t: 'page', x0: 2, y0: -2, x1: 58, y1: 36 },
        ...TOY_VALUES.map((v, i) => seg(XS[i]!, 0, XS[i]!, Math.min(36, v * 11))),
        ...TOY_VALUES.filter((v) => v * 11 > 36).map((v) => {
          const i = TOY_VALUES.indexOf(v);
          return seg(XS[i]!, 36, XS[i]!, Math.min(46, v * 11), 'bad');
        }),
      ],
    },
    caption:
      'Charges for ink outside the page (the box). Without it, nothing stops a figure from growing forever, because the faithfulness tests ignore scale.',
  },
  itemVisibility: {
    left: {
      label: 'every item shows',
      good: true,
      marks: [...bars(), text(30, 40, 'four bars, four found')],
    },
    right: {
      label: 'items hide each other',
      good: false,
      marks: [
        ...TOY_VALUES.map((v) => seg(30, 0, 30, v * 5.5, 'bad')),
        text(30, 40, 'stacked on one line: only the longest shows', 'bad'),
      ],
    },
    caption:
      'Checks that each item can actually be seen. An item counts as found if at least half its ink, or a clear stretch of it, is not covered by other items; the score is scaled by the share found. Without it, segments piled on one line can still read “correctly”.',
  },
  pointsOrder: {
    left: {
      label: 'right order',
      good: true,
      marks: [...bars(), text(30, 40, 'data 3 5 2 4 → tall/short match')],
    },
    right: {
      label: 'wrong order',
      good: false,
      marks: [...bars([12, 18, 30, 24].map((h) => h), 'bad'), text(30, 40, 'B is not the tallest', 'bad')],
    },
    caption:
      'Order (the easiest test): do the readings rank the items the same way the data does? The data is 3, 5, 2, 4, so B should come out tallest and C shortest.',
  },
  pointsDifferences: {
    left: {
      label: 'equal steps',
      good: true,
      marks: [...floating([7, 7, 7, 7]), ...gaps([7, 7, 7, 7]), text(30, 40, 'all lifted by the same amount: fine')],
    },
    right: {
      label: 'uneven steps',
      good: false,
      marks: [...bars([3, 5, 2, 4].map((v) => v * v * 1.4), 'bad'), text(30, 40, 'order right, steps squashed', 'bad')],
    },
    caption:
      'Differences: equal steps in the data should give equal steps in the reading. A shared offset is allowed; stretching some gaps and squeezing others is not.',
  },
  pointsProportions: {
    left: {
      label: 'proportional',
      good: true,
      marks: [...bars(), text(30, 40, 'twice the value, twice as tall')],
    },
    right: {
      label: 'offset from zero',
      good: false,
      marks: [
        ...bars([3, 5, 2, 4].map((v) => (v + 2) * 4.5), 'bad'),
        text(30, 40, 'steps right, ratios wrong', 'bad'),
      ],
    },
    caption:
      'Proportions (the hardest test): measured from zero, twice the value must give twice the reading. This is what makes a bar chart a bar chart.',
  },
  visibleLength: {
    left: {
      label: 'differences visible',
      good: true,
      marks: [...bars()],
    },
    right: {
      label: 'too small to see',
      good: false,
      marks: [...bars([20, 20.8, 19.6, 20.4], 'bad'), text(30, 40, 'right order, but who could tell?', 'bad')],
    },
    caption:
      'A reading whose values barely differ looks constant to the eye, so it earns nothing even if the tiny differences are technically right. Once the differences are clearly visible the reading counts in full, however much of the page it uses.',
  },
};

/** Options that borrow another option's picture (strengths, tolerances, related knobs). */
const BORROW: Record<string, string> = {
  bestDominance: 'extraMatches',
  looksResidue: 'countLooks',
  agreeLengthTol: 'agreement',
  agreeAngleTol: 'agreement',
  agreeFaithfulGate: 'agreement',
  agreeInkTol: 'agreementKind',
  minInkLength: 'agreementKind',
  inkWholeFigure: 'agreementKind',
  rulerInkWidth: 'visibleRuler',
  rulerFaithfulGate: 'visibleRuler',
  constantBaseline: 'meaninglessVariation',
  proportionTolerance: 'pointsProportions',
  visibleAngle: 'visibleLength',
  visibilitySharpness: 'visibleLength',
};

/** Options with no picture: the caption says why. */
const NO_PICTURE: Record<string, string> = {
  orderAnneal: 'This changes how the search moves early on, not which figure wins, so there is nothing to picture.',
  orderAnnealTau: 'This changes how the search moves early on, not which figure wins, so there is nothing to picture.',
  toleranceAnneal: 'This changes how the search moves early on, not which figure wins, so there is nothing to picture.',
};

/** The scene for an option row id (`fooStrength` shows `foo`'s scene), or null. */
export function sceneFor(id: string): Scene | null {
  const base = id.endsWith('Strength') ? id.slice(0, -'Strength'.length) : id;
  return SCENES[base] ?? SCENES[BORROW[base] ?? ''] ?? null;
}

/** Every option id that has a picture of its own (for tests). */
export const SCENE_IDS: readonly string[] = Object.keys(SCENES);

// ── rendering ────────────────────────────────────────────────────────────────

const PW = 130; // panel width (svg units)
const PH = 104;
const X = (wx: number): number => 6 + wx * 1.97;
const Y = (wy: number): number => 88 - wy * 1.62;

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const f1 = (v: number): string => v.toFixed(1);

function markSvg(m: Mark): string {
  switch (m.t) {
    case 'seg':
      return `<line x1="${f1(X(m.x1))}" y1="${f1(Y(m.y1))}" x2="${f1(X(m.x2))}" y2="${f1(Y(m.y2))}" class="sd-${m.c}"/>`;
    case 'dot':
      return `<circle cx="${f1(X(m.x))}" cy="${f1(Y(m.y))}" r="2.6" class="sd-dot sd-${m.c}"/>`;
    case 'text':
      return `<text x="${f1(X(m.x))}" y="${f1(Y(m.y))}" class="sd-note${m.c ? ' sd-note-' + m.c : ''}" text-anchor="middle">${esc(m.s)}</text>`;
    case 'page':
      return `<rect x="${f1(X(m.x0))}" y="${f1(Y(m.y1))}" width="${f1(X(m.x1) - X(m.x0))}" height="${f1(Y(m.y0) - Y(m.y1))}" class="sd-page"/>`;
  }
}

function panelSvg(p: Panel, dx: number): string {
  return `<g transform="translate(${dx} 0)">
    <line x1="${f1(X(0))}" y1="${f1(Y(0))}" x2="${f1(X(58))}" y2="${f1(Y(0))}" class="rd-axis"/>
    ${p.marks.map(markSvg).join('')}
    <text x="${PW / 2}" y="${PH - 3}" class="sd-label ${p.good ? 'sd-good' : 'sd-poor'}" text-anchor="middle">${p.good ? '✓' : '✗'} ${esc(p.label)}</text>
  </g>`;
}

/** The figure markup for one scene (two panels side by side). */
export function sceneSvg(s: Scene): string {
  return `<svg viewBox="0 0 ${2 * PW + 8} ${PH}" role="img" aria-label="${esc(s.left.label)} versus ${esc(s.right.label)}">
    ${panelSvg(s.left, 0)}
    <line x1="${PW + 4}" y1="6" x2="${PW + 4}" y2="${PH - 6}" class="sd-divider"/>
    ${panelSvg(s.right, PW + 8)}
  </svg>`;
}

const HINT = 'Hover an option to see a picture of what it rewards or charges for.';

/**
 * Mount the diagram in the Scoring panel (call AFTER mountScoringPanel on the same root). It sits
 * just under the presets and stays in view (sticky) while the options scroll past.
 */
export function mountScoringDiagram(root: HTMLElement): void {
  const anchor = root.querySelector('.scpresets');
  if (!anchor) return;
  const host = document.createElement('div');
  host.className = 'sdiagram';
  host.innerHTML = `<div class="sd-fig" data-sd="fig"></div>
    <div class="rd-caption muted" data-sd="caption">${esc(HINT)}</div>`;
  anchor.insertAdjacentElement('afterend', host);
  const fig = host.querySelector<HTMLElement>('[data-sd="fig"]')!;
  const caption = host.querySelector<HTMLElement>('[data-sd="caption"]')!;
  let shown: string | null | undefined;

  const show = (id: string | null): void => {
    if (id === shown) return;
    shown = id;
    const scene = id ? sceneFor(id) : null;
    fig.innerHTML = scene ? sceneSvg(scene) : '';
    fig.hidden = !scene;
    caption.textContent = scene ? scene.caption : (id && NO_PICTURE[id]) || HINT;
  };
  show(null);

  const rowId = (e: Event): string | null =>
    ((e.target as HTMLElement).closest?.('.scopt') as HTMLElement | null)?.dataset.row ?? null;
  root.addEventListener('mouseover', (e) => {
    const id = rowId(e);
    if (id) show(id);
  });
  root.addEventListener('focusin', (e) => {
    const id = rowId(e);
    if (id) show(id);
  });
  // Leaving the options keeps the last picture up (so it can be studied while moving to it);
  // leaving the whole panel resets to the hint.
  root.addEventListener('mouseleave', () => show(null));
}
