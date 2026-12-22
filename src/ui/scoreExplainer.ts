// src/ui/scoreExplainer.ts
//
// "HOW THE SCORE WORKS" — a plain-language, step-by-step account of the objective, generated from
// the scoring values (src/scoringOptions.ts) so it always describes the score that is actually
// running: numbers are the live ones, and steps the current settings switch off are shown
// struck through. The math it paraphrases is in src/core/score.ts and CONCEPT.md §§6–8; this file
// deliberately avoids formulas.
//
// explainScore is pure (testable); mount/update follow the panel conventions (built once,
// update re-renders only the step list).

import type { ScoringValues } from '../scoringOptions';

export interface ExplainStep {
  readonly title: string;
  readonly body: string;
  /** True when the current settings skip this step entirely. */
  readonly off?: boolean;
}

const n = (x: unknown): string => {
  const v = x as number;
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)));
};

export function explainScore(v: ScoringValues): ExplainStep[] {
  const steps: ExplainStep[] = [];

  steps.push({
    title: 'List the readings',
    body:
      'For each of the 12 segments the score takes every measurement a reader could make: where its ends and middle sit, how long it is, how far it spans across and up, how it tilts, and how far and in which direction it lies from the origin. One kind of measurement taken across all 12 segments gives 12 numbers, called a reading. There are 14 kinds; the Readings panel switches them on or off.',
  });

  steps.push({
    title: 'Grade each reading against the data',
    body:
      `The data has two things to show: the values, and the order of the labels A to L. For each reading the score asks up to three questions, from easiest to hardest. ` +
      `Order: do the 12 numbers put the items in the same order as the data? (${n(v.pointsOrder)} pt) ` +
      `Differences: do equal steps in the data give equal steps in the reading? (${n(v.pointsDifferences)} pt) ` +
      `Proportions: is the reading proportional to the data, measured from zero, so twice the value gives twice the reading? (${n(v.pointsProportions)} pt) ` +
      `Near-misses earn partial points, and the grade is the share of the maximum, from 0 to 1. The label order is only checked for order.`,
  });

  steps.push({
    title: 'Discount what the eye cannot see',
    body: `A reading whose 12 numbers spread less than about ${n(v.visibleLength)} page units (or ${n(v.visibleAngle)} radians for angles) looks constant, so its grade is scaled toward zero. ${v.visibilitySharpness === 1 ? 'More spread keeps adding a little credit.' : 'Once the differences are clearly visible (a few times that spread) the reading counts in full, so how much of the page a layout uses does not matter.'}`,
  });

  let combine: string;
  if (v.extraMatches === true) {
    combine = `For each of the two things to show, the best reading counts most and every other faithful reading adds a little more, so showing the data twice beats showing it once.`;
    if (v.countLooks === true) {
      combine += ` Readings measured along the same drawn ink count as one look and share one slot; a second look on different ink is paid at ${n(v.looksResidue)} of full credit.`;
    }
  } else {
    combine = `For each of the two things to show, only the best reading counts. Extra readings showing the same thing add nothing.`;
  }
  steps.push({ title: 'Combine the readings', body: combine });

  steps.push({
    title: 'Quality',
    body: 'Average the two results. This is the quality percentage in the Score panel: 0% for a random scribble, 100% when both the values and the order are shown perfectly.',
  });

  const bonuses: string[] = [];
  if (v.agreement === true) {
    bonuses.push(
      v.agreementKind === 'strong'
        ? `Agreement (strength ${n(v.agreementStrength)}): two readings that give the same number in the same units, measured along the same drawn ink, earn extra. Grounded vertical bars earn it, because top height, vertical extent and length all agree.`
        : `Agreement (strength ${n(v.agreementStrength)}): two readings that give the same number in the same units earn extra.`,
    );
  }
  if (v.visibleRuler === true) {
    bonuses.push(
      `Visible ruler (strength ${n(v.visibleRulerStrength)}): a faithful reading earns extra for the share of its measurement line that is actually drawn.`,
    );
  }
  steps.push(
    bonuses.length > 0
      ? { title: 'Add bonuses', body: bonuses.join(' ') }
      : { title: 'Add bonuses', body: 'No bonuses are switched on.', off: true },
  );

  const penalties: string[] = [];
  if (v.meaninglessVariation === true) {
    penalties.push(
      `Meaningless variation (strength ${n(v.meaninglessVariationStrength)}): visible variation that the data do not fix costs points. The data fix equal steps for an order, proportional or evenly scaled values, and readings held still; anything else, such as uneven gaps, ragged baselines or random tilts, is charged. Readings that only follow from others (a bar top’s distance from the origin) are never charged: the figure is charged in the four readings that describe it best.`,
    );
  }
  if (v.onPage === true) {
    penalties.push(`Off the page (strength ${n(v.onPageStrength)}): ink outside the page costs points.`);
  }
  if (v.constantBaseline === true) {
    penalties.push(
      `Uneven baselines and tilts (strength ${n(v.constantBaselineStrength)}): variation in the segments' lower ends and tilts costs points directly.`,
    );
  }
  steps.push(
    penalties.length > 0
      ? { title: 'Subtract penalties', body: penalties.join(' ') }
      : { title: 'Subtract penalties', body: 'No penalties are switched on.', off: true },
  );

  steps.push({
    title: 'Total',
    body: 'The evolver climbs the total: the two results added together, plus bonuses, minus penalties. The quality bar shows only the faithfulness part; bonuses and penalties are listed separately in the Score panel.',
  });

  return steps;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function mountScoreExplainer(root: HTMLElement): void {
  root.innerHTML = `<details class="readings explainer">
    <summary><h3>How the score works</h3></summary>
    <div class="rhint muted">step by step, for the current run's settings</div>
    <ol class="exsteps" data-ex="steps"></ol>
  </details>`;
}

const lastHtml = new WeakMap<HTMLElement, string>();

export function updateScoreExplainer(root: HTMLElement, live: ScoringValues): void {
  const list = root.querySelector<HTMLElement>('[data-ex="steps"]');
  if (!list) return;
  const html = explainScore(live)
    .map(
      (s) =>
        `<li class="exstep${s.off ? ' off' : ''}"><div class="extitle">${esc(s.title)}${s.off ? ' <span class="muted">(off)</span>' : ''}</div><div class="exbody muted">${esc(s.body)}</div></li>`,
    )
    .join('');
  if (lastHtml.get(list) === html) return; // unchanged — keep the DOM (and any text selection)
  lastHtml.set(list, html);
  list.innerHTML = html;
}
