// @vitest-environment jsdom
// Scoring diagram: every option in the registry has a picture or an explicit reason it has none,
// hovering a row shows that option's scene, and the scenes stay honest pictures of the idea.
import { beforeEach, describe, expect, it } from 'vitest';
import { SCORING_OPTIONS } from '../scoringOptions';
import { mountScoringPanel } from './scoringPanel';
import { SCENE_IDS, TOY_VALUES, mountScoringDiagram, sceneFor, sceneSvg } from './scoringDiagram';

const NO_PICTURE = new Set(['orderAnneal', 'orderAnnealTau', 'toleranceAnneal']);

describe('scoring diagram', () => {
  let root: HTMLElement;
  beforeEach(() => {
    document.body.innerHTML = '<div id="r"></div>';
    root = document.getElementById('r')!;
    mountScoringPanel(root, { onSetValue: () => {}, onApplyPreset: () => {} });
    mountScoringDiagram(root);
  });

  it('covers the registry: every option has a scene, except the search-schedule ones', () => {
    for (const o of SCORING_OPTIONS) {
      if (NO_PICTURE.has(o.id)) expect(sceneFor(o.id), o.id).toBeNull();
      else expect(sceneFor(o.id), o.id).not.toBeNull();
    }
    // no scene is orphaned: each own-scene id is a real option
    const ids = new Set(SCORING_OPTIONS.map((o) => o.id));
    for (const id of SCENE_IDS) expect(ids.has(id), id).toBe(true);
  });

  it('a strength row shows its term’s picture', () => {
    expect(sceneFor('agreementStrength')).toBe(sceneFor('agreement'));
    expect(sceneFor('onPageStrength')).toBe(sceneFor('onPage'));
  });

  it('each scene contrasts a good picture with a poor one and has a caption', () => {
    for (const id of SCENE_IDS) {
      const s = sceneFor(id)!;
      expect(s.left.good !== s.right.good, id).toBe(true);
      expect(s.caption.length, id).toBeGreaterThan(20);
      const svg = sceneSvg(s);
      expect(svg).toContain('✓');
      expect(svg).toContain('✗');
      expect(svg).not.toMatch(/NaN|undefined/);
    }
  });

  it('the reference picture really is proportional bars on the axis (heights ∝ toy values)', () => {
    const lines = [...sceneSvg(sceneFor('pointsProportions')!).matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" class="sd-ink"/g)];
    const left = lines.slice(0, TOY_VALUES.length).map((m) => Number(m[2]) - Number(m[4]));
    for (let i = 1; i < left.length; i++) expect(left[i]! / left[0]!).toBeCloseTo(TOY_VALUES[i]! / TOY_VALUES[0]!, 1);
  });

  it('hovering a row shows its scene and caption; leaving the panel restores the hint', () => {
    const fig = root.querySelector<HTMLElement>('[data-sd="fig"]')!;
    const cap = root.querySelector<HTMLElement>('[data-sd="caption"]')!;
    expect(fig.hidden).toBe(true);
    const hint = cap.textContent;
    const row = root.querySelector<HTMLElement>('[data-row="visibleRuler"]')!;
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(fig.hidden).toBe(false);
    expect(fig.innerHTML).toContain('ruler missing');
    expect(cap.textContent).toBe(sceneFor('visibleRuler')!.caption);
    root.querySelector<HTMLElement>('[data-row="orderAnneal"]')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(fig.hidden).toBe(true);
    expect(cap.textContent).toContain('nothing to picture');
    root.dispatchEvent(new MouseEvent('mouseleave'));
    expect(cap.textContent).toBe(hint);
  });

  it('keyboard focus on a control shows its row’s scene', () => {
    const chip = root.querySelector<HTMLElement>('[data-row="agreement"] .chip')!;
    chip.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(root.querySelector('[data-sd="fig"]')!.innerHTML).toContain('readings agree');
  });
});
