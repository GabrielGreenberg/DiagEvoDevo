// src/ui/optimizerPod.test.ts
//
// Adversarial tests for the Optimizer pod: the pending/live honesty rules (the chip may never lie
// about what is RUNNING), selection callbacks, and the hint's appearance exactly when the pending
// choice differs from the live layer.

// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import { OPTIMIZER_SETTINGS, mountOptimizerPod, updateOptimizerPod } from './optimizerPod';

const mount = (): { root: HTMLElement; onSelect: ReturnType<typeof vi.fn> } => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const onSelect = vi.fn();
  mountOptimizerPod(root, { onSelectOptimizer: onSelect });
  return { root, onSelect };
};

describe('optimizer pod', () => {
  it('renders exactly one chip per setting', () => {
    const { root } = mount();
    const chips = root.querySelectorAll('.chip.omode');
    expect(chips.length).toBe(OPTIMIZER_SETTINGS.length);
    for (const m of OPTIMIZER_SETTINGS) {
      expect(root.querySelector(`.chip[data-om="${m}"]`)).not.toBeNull();
    }
  });

  it('clicking a chip reports THAT setting', () => {
    const { root, onSelect } = mount();
    (root.querySelector('.chip[data-om="basinhop"]') as HTMLElement).click();
    expect(onSelect).toHaveBeenCalledWith('basinhop');
    (root.querySelector('.chip[data-om="multistart"]') as HTMLElement).click();
    expect(onSelect).toHaveBeenCalledWith('multistart');
  });

  it('agreement: selected chip on, other off, no pending marks, no hint, live label honest', () => {
    const { root } = mount();
    updateOptimizerPod(root, { pending: 'multistart', live: 'multistart' });
    expect(root.querySelector('.chip[data-om="multistart"]')!.classList.contains('off')).toBe(false);
    expect(root.querySelector('.chip[data-om="basinhop"]')!.classList.contains('off')).toBe(true);
    expect(root.querySelectorAll('.chip.pending').length).toBe(0);
    expect((root.querySelector('[data-o="pending"]') as HTMLElement).hidden).toBe(true);
    expect(root.querySelector('[data-o="live"]')!.textContent).toContain('multi-start');
  });

  it('difference: BOTH chips marked pending, hint shown, live label stays the RUNNING layer', () => {
    const { root } = mount();
    updateOptimizerPod(root, { pending: 'basinhop', live: 'multistart' });
    expect(root.querySelector('.chip[data-om="basinhop"]')!.classList.contains('pending')).toBe(true);
    expect(root.querySelector('.chip[data-om="multistart"]')!.classList.contains('pending')).toBe(true);
    expect((root.querySelector('[data-o="pending"]') as HTMLElement).hidden).toBe(false);
    expect(root.querySelector('[data-o="live"]')!.textContent).toContain('multi-start'); // honest
  });
});
