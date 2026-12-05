// @vitest-environment jsdom
// Foldable panels: the fold survives re-renders and reloads, and garbage prefs never break it.
import { beforeEach, describe, expect, it } from 'vitest';
import { loadFoldedPanels, saveFoldedPanel } from '../persistence/prefs';
import { storage } from '../persistence/storage';
import { foldShell } from './fold';
import { renderDataPanel } from './dataPanel';
import { seedToDataSet } from '../core/data';

describe('fold shell', () => {
  beforeEach(() => {
    storage()?.clear();
    document.body.innerHTML = '<div id="r"></div>';
  });

  it('a folded panel stays folded through content re-renders', () => {
    const root = document.getElementById('r')!;
    renderDataPanel(root, seedToDataSet(1));
    const d = root.querySelector<HTMLDetailsElement>('details.pfold')!;
    expect(d.open).toBe(true);
    d.open = false;
    renderDataPanel(root, seedToDataSet(2));
    expect(root.querySelector('details.pfold')).toBe(d); // same element, not rebuilt
    expect(d.open).toBe(false);
    expect(root.textContent).toContain('seed 2');
  });

  it('remembers the fold across a reload', () => {
    const root = document.getElementById('r')!;
    const a = foldShell(root, 'score', 'Score');
    a.details.open = false;
    a.details.dispatchEvent(new Event('toggle'));
    expect(loadFoldedPanels()).toEqual(['score']);
    root.innerHTML = ''; // "reload"
    expect(foldShell(root, 'score', 'Score').details.open).toBe(false);
    expect(foldShell(document.body.appendChild(document.createElement('div')), 'data', 'Target dataset').details.open).toBe(true);
  });

  it('garbage in storage reads as nothing folded; saves are idempotent', () => {
    storage()?.setItem('diagram-evolver:prefs:foldedPanels', '{"not":"an array"}');
    expect(loadFoldedPanels()).toEqual([]);
    storage()?.setItem('diagram-evolver:prefs:foldedPanels', 'not json');
    expect(loadFoldedPanels()).toEqual([]);
    saveFoldedPanel('data', true);
    saveFoldedPanel('data', true);
    expect(loadFoldedPanels()).toEqual(['data']);
    saveFoldedPanel('data', false);
    expect(loadFoldedPanels()).toEqual([]);
  });
});
