// src/ui/tabs.ts
//
// The app's TABS — one per function of the workbench (design doc "tabs, sandbox and bar-chart
// census", 2026-12-04): Evolve finds figures, Sandbox builds and inspects them by hand, Library
// keeps past runs, Reference explains the score. The registry below is the single source of the
// tab list; app.ts renders one <section data-tab=id> per entry.
//
// SHARED PANELS: a panel that belongs on several tabs (the Scoring panel: on Evolve AND Sandbox,
// so a weight change is visible where its effect is) is ONE element, physically moved into the
// active tab's slot on every switch — never cloned, so its state (folds, pending marks, listeners)
// is the same object everywhere.
//
// The active tab survives reloads through the URL hash (#sandbox), which also makes a tab
// linkable. An unknown hash falls back to the first tab.

export interface TabDef {
  readonly id: TabId;
  readonly label: string;
  readonly hint: string;
}

export type TabId = 'evolve' | 'competition' | 'sandbox' | 'systems' | 'database' | 'gallery' | 'cases' | 'strategies' | 'library' | 'reference';

export const TABS: readonly TabDef[] = [
  { id: 'evolve', label: 'Evolve', hint: 'Run the optimizer from random segments and watch figures evolve' },
  { id: 'competition', label: 'Competition', hint: 'Run many evolutions in the background and keep the best, ranked by score' },
  { id: 'sandbox', label: 'Sandbox', hint: 'Build or adjust a figure by hand and see its score live, next to the bar chart' },
  { id: 'systems', label: 'Systems', hint: 'A library of representational systems, and a comparison of them across many datasets' },
  { id: 'database', label: 'Database', hint: 'Every complete system over the database readings, ranked by its average score under the current scoring' },
  { id: 'gallery', label: 'Gallery', hint: 'Counterexamples: intuitive claims about how figures should rank, judged under the current scoring' },
  { id: 'cases', label: 'Case studies', hint: 'Fixed comparisons of chosen figures under named scoring setups, for presenting what the score does' },
  { id: 'strategies', label: 'Strategies', hint: 'The visual-strategy model: what a reader can use in a figure (points, crossings, alignments, clearance), and soon strategies played step by step' },
  { id: 'library', label: 'Library', hint: 'Every completed run, saved automatically' },
  { id: 'reference', label: 'Reference', hint: 'How the score works, and a glossary of its terms' },
];

export function isTabId(x: string): x is TabId {
  return TABS.some((t) => t.id === x);
}

/** The tab named by a location hash ('#sandbox'), else the first tab. */
export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, '');
  return isTabId(id) ? id : TABS[0]!.id;
}

export interface SharedPanel {
  el: HTMLElement;
  /** Where the panel lives on each tab that shows it (tabs not listed leave it where it is). */
  slots: Partial<Record<TabId, { parent: HTMLElement; before?: HTMLElement | null }>>;
}

export interface TabsApi {
  active(): TabId;
  select(id: TabId): void;
}

/**
 * Render the tab bar into `nav` and wire the switch. `sections` maps each tab id to its content
 * section (shown iff active, via `hidden`). `onShow` runs after every switch, with the new tab.
 */
export function mountTabs(
  nav: HTMLElement,
  sections: Record<TabId, HTMLElement>,
  shared: readonly SharedPanel[],
  onShow: (id: TabId) => void,
  initial: TabId = TABS[0]!.id,
): TabsApi {
  nav.innerHTML = TABS.map(
    (t) =>
      `<button class="tab" role="tab" data-tab-btn="${t.id}" title="${t.hint}" aria-selected="false">${t.label}</button>`,
  ).join('');
  let current: TabId = initial;

  function select(id: TabId): void {
    current = id;
    for (const t of TABS) {
      const on = t.id === id;
      sections[t.id].hidden = !on;
      const btn = nav.querySelector<HTMLElement>(`[data-tab-btn="${t.id}"]`)!;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    }
    for (const p of shared) {
      const slot = p.slots[id];
      if (slot && p.el.parentElement !== slot.parent) slot.parent.insertBefore(p.el, slot.before ?? null);
    }
    if (typeof history !== 'undefined' && typeof location !== 'undefined' && location.hash !== `#${id}`) {
      history.replaceState(null, '', `#${id}`);
    }
    onShow(id);
  }

  nav.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-tab-btn]') as HTMLElement | null;
    const id = btn?.dataset.tabBtn;
    if (id && isTabId(id) && id !== current) select(id);
  });

  select(initial);
  return { active: () => current, select };
}
