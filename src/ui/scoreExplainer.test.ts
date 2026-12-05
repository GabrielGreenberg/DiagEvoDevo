// @vitest-environment jsdom
// src/ui/scoreExplainer.test.ts — the plain-language walkthrough follows the values it is given:
// every switched-off term disappears from the text, live numbers appear, no formulas leak.

import { describe, it, expect } from 'vitest';
import { explainScore, mountScoreExplainer, updateScoreExplainer } from './scoreExplainer';
import { completeValues, defaultScoringValues, SCORING_PRESETS } from '../scoringOptions';

const text = (v = defaultScoringValues()): string =>
  explainScore(v).map((s) => `${s.title}: ${s.body}`).join('\n');

describe('score explainer', () => {
  it('defaults: describes extra-match credit, strong agreement, both penalties, with live numbers', () => {
    const t = text();
    expect(t).toContain('every other faithful reading adds a little more');
    expect(t).toContain('measured along the same drawn ink');
    expect(t).toContain('Meaningless variation (strength 0.5)');
    expect(t).toContain('Off the page');
    expect(t).toContain('(4 pt)'); // proportions points, from config.weights.w_ratio
    expect(t).not.toContain('Visible ruler');
  });

  it('neutral: best reading only, bonus step marked off, only the page penalty remains', () => {
    const steps = explainScore(SCORING_PRESETS.find((p) => p.id === 'neutral')!.values);
    const t = steps.map((s) => s.body).join('\n');
    expect(t).toContain('only the best reading counts');
    expect(steps.find((s) => s.title === 'Add bonuses')!.off).toBe(true);
    expect(t).not.toContain('Meaningless variation');
    expect(t).toContain('Off the page');
  });

  it('every penalty off ⇒ the penalty step is marked off; numbers track edits', () => {
    const v = completeValues({ ...defaultScoringValues(), meaninglessVariation: false, onPage: false, pointsOrder: 2 });
    const steps = explainScore(v);
    expect(steps.find((s) => s.title === 'Subtract penalties')!.off).toBe(true);
    expect(steps.map((s) => s.body).join(' ')).toContain('(2 pt)');
  });

  it('count-once text only appears when it is actually in effect', () => {
    const v = completeValues({ ...defaultScoringValues(), countLooks: true });
    expect(text(v)).toContain('count as one look');
    expect(text(completeValues({ ...v, extraMatches: false }))).not.toContain('count as one look');
  });

  it('no formula symbols leak into the plain text', () => {
    for (const p of SCORING_PRESETS) {
      expect(text(p.values)).not.toMatch(/[βσθτΣ∝]|LSE|log\(/);
    }
  });

  it('mounts collapsed, renders an ordered list, and marks off steps', () => {
    const root = document.createElement('div');
    mountScoreExplainer(root);
    expect(root.querySelector<HTMLDetailsElement>('details')!.open).toBe(false);
    updateScoreExplainer(root, SCORING_PRESETS.find((p) => p.id === 'neutral')!.values);
    expect(root.querySelectorAll('ol li').length).toBe(explainScore(defaultScoringValues()).length);
    expect(root.querySelector('li.off')).not.toBeNull();
  });
});
