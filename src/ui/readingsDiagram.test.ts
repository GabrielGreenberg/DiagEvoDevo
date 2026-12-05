// src/ui/readingsDiagram.test.ts
//
// Adversarial tests for the interactive reading key. The two invariants that make the diagram
// TRUSTWORTHY rather than decorative: (1) the catalogue covers EXACTLY the distinct-carrier set
// (drift either way fails — the glossary pattern); (2) the value shown for every reading equals
// what the REAL registry extractor returns on the sample line (the diagram cannot lie about the
// semantics it explains). Interaction: hover/focus shows exactly one overlay + caption; leaving
// restores the hint.

// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { config, N_ITEMS } from '../config';
import { segBase } from '../core/figure';
import { allCarriers } from '../core/measurements/registry';
import { mountCarrierStrip } from './carrierStrip';
import {
  SAMPLE,
  describeReading,
  mountReadingsDiagram,
  overlayFor,
  sampleValue,
} from './readingsDiagram';

const mountBoth = (): HTMLElement => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  mountCarrierStrip(root, { onToggleCarrier: vi.fn() });
  mountReadingsDiagram(root);
  return root;
};

describe('readings diagram: catalogue completeness + semantics lockstep', () => {
  it('every distinct carrier has an overlay, a description, and a finite sample value', () => {
    for (const c of allCarriers(config)) {
      expect(overlayFor(c).length, c.id).toBeGreaterThan(0);
      expect(describeReading(c).length, c.id).toBeGreaterThan(20);
      expect(Number.isFinite(sampleValue(c)), c.id).toBe(true);
    }
  });

  it('the diagram renders exactly one overlay group per distinct carrier', () => {
    const root = mountBoth();
    const groups = root.querySelectorAll('[data-oid]');
    const ids = new Set(Array.from(groups, (g) => (g as HTMLElement).dataset.oid));
    const expected = new Set(allCarriers(config).map((c) => c.id));
    expect(ids).toEqual(expected); // drift either way fails
  });

  it('SEMANTICS LOCKSTEP: every displayed value equals REGISTRY.extract on the sample line', () => {
    // A figure whose every segment IS the sample line: extract(...)[0] must equal sampleValue.
    const f = new Float64Array(N_ITEMS * 4);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      f[b] = SAMPLE.sx;
      f[b + 1] = SAMPLE.sy;
      f[b + 2] = SAMPLE.ex;
      f[b + 3] = SAMPLE.ey;
    }
    for (const c of allCarriers(config)) {
      const real = c.measurement.extract(f)[0]!;
      expect(sampleValue(c), c.id).toBeCloseTo(real, 9);
    }
  });

  it('SWAPPED-ENDPOINT DE-DEGENERACY: the catalogue is exchange-invariant, not stored-order', () => {
    // The default SAMPLE's stored start happens to be the min in EVERY channel (leftmost, lower,
    // nearer), so a catalogue that wrongly read the STORED start would pass the lockstep above.
    // Feed the same ink stored BACKWARDS: every value must still agree with the (exchange-
    // invariant) registry, and every overlay must render the identical geometry.
    const swapped: typeof SAMPLE = { sx: SAMPLE.ex, sy: SAMPLE.ey, ex: SAMPLE.sx, ey: SAMPLE.sy };
    const f = new Float64Array(N_ITEMS * 4);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      f[b] = swapped.sx;
      f[b + 1] = swapped.sy;
      f[b + 2] = swapped.ex;
      f[b + 3] = swapped.ey;
    }
    for (const c of allCarriers(config)) {
      const real = c.measurement.extract(f)[0]!;
      expect(sampleValue(c, swapped), c.id).toBeCloseTo(real, 9);
      // same ink ⇒ same markup, verbatim (the sorted census's exchange symmetry, in the GUI)
      expect(overlayFor(c, swapped), c.id).toBe(overlayFor(c, SAMPLE));
    }
  });
});

describe('readings diagram: interaction', () => {
  const hover = (root: HTMLElement, id: string): void => {
    const chip = root.querySelector(`.chip[data-cid="${id}"]`)!;
    chip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  };

  it('hovering a chip shows THAT overlay (and only it) with a value+description caption', () => {
    const root = mountBoth();
    const target = allCarriers(config).find((c) => c.label === 'fr·near dist')!;
    hover(root, target.id);
    const visible = Array.from(root.querySelectorAll('[data-oid]')).filter((g) => !g.hasAttribute('hidden'));
    expect(visible.length).toBe(1);
    expect((visible[0] as HTMLElement).dataset.oid).toBe(target.id);
    const caption = root.querySelector('[data-r="dcaption"]')!.textContent!;
    expect(caption).toContain('fr·near dist');
    expect(caption).toContain('pu');
    expect(caption).toContain('from the origin'); // the answer to "measured from the origin?"
  });

  it('mouseout restores the hint; angle captions carry radians', () => {
    const root = mountBoth();
    const tilt = allCarriers(config).find((c) => c.label === 'tilt')!;
    hover(root, tilt.id);
    expect(root.querySelector('[data-r="dcaption"]')!.textContent).toContain('rad');
    root.querySelector(`.chip[data-cid="${tilt.id}"]`)!.dispatchEvent(
      new MouseEvent('mouseout', { bubbles: true }),
    );
    expect(root.querySelector('[data-r="dcaption"]')!.textContent).toContain('hover a reading');
    expect(Array.from(root.querySelectorAll('[data-oid]')).every((g) => g.hasAttribute('hidden'))).toBe(true);
  });

  it('keyboard focus previews too (focusin/focusout)', () => {
    const root = mountBoth();
    const c = allCarriers(config)[0]!;
    root.querySelector(`.chip[data-cid="${c.id}"]`)!.dispatchEvent(
      new FocusEvent('focusin', { bubbles: true }),
    );
    expect(root.querySelector('[data-r="dcaption"]')!.textContent).toContain(c.label);
  });
});
