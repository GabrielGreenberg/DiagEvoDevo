// src/ui/fold.ts
//
// FOLDABLE PANELS (user request 2026-12-04: "the target data set and score panels should have the
// option of folding up"). A panel whose content is re-rendered wholesale (dataPanel, scorePanel)
// cannot keep a <details> inside that content — every render would reset it. So the fold is a
// SHELL built once around a body slot: renderers write into `body` (and the heading's `sub`
// slot), never touching the <details>, so the open/closed state survives every frame. The state
// also persists across reloads (persistence/prefs foldedPanels), like every other UI control.

import { loadFoldedPanels, saveFoldedPanel } from '../persistence/prefs';

export interface FoldSlots {
  /** The <details> element (its `open` is the fold state). */
  details: HTMLDetailsElement;
  /** Muted text after the title, inside the summary (e.g. "seed 1 · dollars"). */
  sub: HTMLElement;
  /** Where the panel renders its content. */
  body: HTMLElement;
}

/** Build the fold shell into `root` on first call; later calls return the existing slots. */
export function foldShell(root: HTMLElement, key: string, title: string): FoldSlots {
  let details = root.querySelector<HTMLDetailsElement>(`:scope > details.pfold[data-fold="${key}"]`);
  if (!details) {
    root.innerHTML = `<details class="readings pfold" data-fold="${key}">
      <summary><h3>${title}</h3> <span class="muted" data-fold-sub></span></summary>
      <div data-fold-body></div>
    </details>`;
    details = root.querySelector<HTMLDetailsElement>('details.pfold')!;
    details.open = !loadFoldedPanels().includes(key);
    details.addEventListener('toggle', () => saveFoldedPanel(key, !details!.open));
  }
  return {
    details,
    sub: details.querySelector<HTMLElement>('[data-fold-sub]')!,
    body: details.querySelector<HTMLElement>('[data-fold-body]')!,
  };
}
