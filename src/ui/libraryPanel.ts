// src/ui/libraryPanel.ts
//
// The run LIBRARY panel: every archived run (persistence/archive) as a browsable list — thumbnail
// of the best figure, seeds/settings/outcome meta, star toggle — with facet FILTERS over the
// summary facets, date/score sort, and whole-library Export / Import. View-only module: it renders
// a LibraryViewModel and reports intents through LibraryCallbacks; filter/sort STATE lives in the
// app store (the selectedId precedent), and `applyFilter` is a pure exported function so the
// facet algebra is testable without DOM.
//
// Conventions: one innerHTML at mount + delegated listeners (the carrierStrip/optimizerPod chip
// pattern, data-lf/data-lv/data-ls/data-rid attributes); updateLibrary re-renders rows only when
// the render signature changes, then paints each visible row's thumbnail via canvas.renderCanvas
// (static snapped viewport — the loaded-view rule; jsdom-safe: no 2d context ⇒ no-op). Rows are
// clamped at config.ui.library.pageSize with an honest "showing X of Y" note — a render bound,
// never a data bound.

import { config } from '../config';
import { frameFromConfig } from '../core/frame';
import type { RunSummary } from '../persistence/archive';
import { createViewport, updateViewport, renderCanvas } from './canvas';

export type LibrarySort = 'date' | 'score';

/** Facet filters over RunSummary. 'all' disables a facet; facets AND together. */
export interface LibraryFilter {
  optimizer: 'all' | 'multistart' | 'basinhop';
  unit: 'all' | 'carriers' | 'looks';
  matchBonus: 'all' | 'on' | 'off';
  coincidence: 'all' | 'off' | 'weak' | 'strong';
  inkedFraction: 'all' | 'on' | 'off';
  /** converged = a genuine plateau; capped = the step cap ended it (summary.convergedByCap). */
  outcome: 'all' | 'converged' | 'capped';
  starredOnly: boolean;
}

export function defaultLibraryFilter(): LibraryFilter {
  return {
    optimizer: 'all',
    unit: 'all',
    matchBonus: 'all',
    coincidence: 'all',
    inkedFraction: 'all',
    outcome: 'all',
    starredOnly: false,
  };
}

export interface LibraryCallbacks {
  onOpenRun(id: string): void;
  onToggleStar(id: string): void;
  onSetFilter(patch: Partial<LibraryFilter>): void;
  onSetSort(sort: LibrarySort): void;
  onExport(): void;
  onImportFile(text: string): void;
}

export interface LibraryViewModel {
  library: readonly RunSummary[];
  filter: LibraryFilter;
  sort: LibrarySort;
  /** The current session's archived record (row highlight), or null. */
  archivedRunId: string | null;
}

/** The facet algebra, pure: every facet is independent, facets AND together, starredOnly
 *  INTERSECTS (it narrows, never replaces). Sort: 'date' = newest first; 'score' = best total
 *  descending, ties broken newest-first then by id — deterministic for equal records. Never
 *  mutates its input. */
export function applyFilter(
  rows: readonly RunSummary[],
  f: LibraryFilter,
  sort: LibrarySort,
): RunSummary[] {
  const out = rows.filter(
    (r) =>
      (f.optimizer === 'all' || r.optimizer === f.optimizer) &&
      (f.unit === 'all' || r.aggregationUnit === f.unit) &&
      (f.matchBonus === 'all' || r.matchBonus === (f.matchBonus === 'on')) &&
      (f.coincidence === 'all' || r.coincidence === f.coincidence) &&
      (f.inkedFraction === 'all' || (r.inkedFractionWeight !== 0) === (f.inkedFraction === 'on')) &&
      (f.outcome === 'all' || r.convergedByCap === (f.outcome === 'capped')) &&
      (!f.starredOnly || r.starred),
  );
  const byDateDesc = (a: RunSummary, b: RunSummary): number =>
    b.archivedAt - a.archivedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  out.sort(sort === 'score' ? (a, b) => b.bestTotal - a.bestTotal || byDateDesc(a, b) : byDateDesc);
  return out;
}

// ── facet chip catalogue (data-driven markup + one delegated handler) ─────────────────────────

interface FacetSpec {
  key: Exclude<keyof LibraryFilter, 'starredOnly'>;
  label: string;
  options: string[];
}

const FACETS: FacetSpec[] = [
  { key: 'optimizer', label: 'optimizer', options: ['all', 'multistart', 'basinhop'] },
  { key: 'unit', label: 'unit', options: ['all', 'carriers', 'looks'] },
  { key: 'matchBonus', label: 'matches', options: ['all', 'on', 'off'] },
  { key: 'coincidence', label: 'coincidence', options: ['all', 'off', 'weak', 'strong'] },
  { key: 'inkedFraction', label: 'inked', options: ['all', 'on', 'off'] },
  { key: 'outcome', label: 'outcome', options: ['all', 'converged', 'capped'] },
];

export function mountLibrary(root: HTMLElement, cb: LibraryCallbacks): void {
  root.innerHTML = `
    <details class="readings library" open>
      <summary>Library <span class="rhint" data-t="libcount"></span></summary>
      <div class="libbar">
        <span class="rgname">sort</span>
        <span class="chip lsort" data-ls="date">date</span>
        <span class="chip lsort" data-ls="score">score</span>
        <span class="chip lstar" data-t="staronly">★ only</span>
        <span class="spacer"></span>
        <button data-a="libexport" title="download the whole library as JSON">Export</button>
        <button data-a="libimport" title="merge a library JSON export into this archive (stars are additive; duplicates are skipped)">Import</button>
        <input data-a="libimportinput" type="file" accept=".json,application/json" style="display:none" />
      </div>
      ${FACETS.map(
        (f) => `
      <div class="rgroup libfacets">
        <span class="rgname">${f.label}</span>
        ${f.options.map((o) => `<span class="chip lfacet" data-lf="${f.key}" data-lv="${o}">${o}</span>`).join('')}
      </div>`,
      ).join('')}
      <div class="librows" data-t="librows"></div>
    </details>`;

  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const star = t.closest('.libstar') as HTMLElement | null;
    if (star?.dataset.rid) {
      cb.onToggleStar(star.dataset.rid); // before the row check — a star click must NOT open
      return;
    }
    const row = t.closest('.librow') as HTMLElement | null;
    if (row?.dataset.rid) {
      cb.onOpenRun(row.dataset.rid);
      return;
    }
    const sortChip = t.closest('.chip.lsort') as HTMLElement | null;
    if (sortChip?.dataset.ls) {
      cb.onSetSort(sortChip.dataset.ls as LibrarySort);
      return;
    }
    if (t.closest('.chip.lstar')) {
      cb.onSetFilter({ starredOnly: root.dataset.staronly !== '1' });
      return;
    }
    const facet = t.closest('.chip.lfacet') as HTMLElement | null;
    if (facet?.dataset.lf && facet.dataset.lv) {
      cb.onSetFilter({ [facet.dataset.lf]: facet.dataset.lv } as Partial<LibraryFilter>);
    }
  });
  const q = <T extends HTMLElement>(sel: string): T => root.querySelector(sel) as T;
  q<HTMLButtonElement>('[data-a="libexport"]').addEventListener('click', () => cb.onExport());
  const fileInput = q<HTMLInputElement>('[data-a="libimportinput"]');
  q<HTMLButtonElement>('[data-a="libimport"]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    void f.text().then((text) => {
      cb.onImportFile(text);
      fileInput.value = ''; // re-picking the same file must fire change again
    });
  });
}

const fmtWhen = (ms: number): string => {
  const d = new Date(ms);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
};

export function updateLibrary(root: HTMLElement, vm: LibraryViewModel): void {
  const starred = vm.library.filter((r) => r.starred).length;
  const count = root.querySelector('[data-t="libcount"]') as HTMLElement;
  count.textContent =
    vm.library.length === 0
      ? '— empty'
      : `— ${vm.library.length} run${vm.library.length === 1 ? '' : 's'}${starred ? ` · ${starred} ★` : ''}`;

  // chip states (cheap, every notify)
  root.dataset.staronly = vm.filter.starredOnly ? '1' : '0';
  for (const chip of root.querySelectorAll<HTMLElement>('.chip.lsort')) {
    chip.classList.toggle('sel', chip.dataset.ls === vm.sort);
  }
  (root.querySelector('.chip.lstar') as HTMLElement).classList.toggle('sel', vm.filter.starredOnly);
  for (const chip of root.querySelectorAll<HTMLElement>('.chip.lfacet')) {
    const key = chip.dataset.lf as FacetSpec['key'];
    chip.classList.toggle('sel', vm.filter[key] === chip.dataset.lv);
  }

  // rows: rebuild + repaint only when the rendered content actually changed
  const rows = applyFilter(vm.library, vm.filter, vm.sort);
  const visible = rows.slice(0, config.ui.library.pageSize);
  // NOTE library.length is part of the signature: an empty FILTER RESULT over a non-empty
  // library renders a different message than an empty library, at identical row content.
  const sig = `${visible.map((r) => `${r.id}${r.starred ? '*' : ''}`).join(';')}|${vm.archivedRunId ?? ''}|${rows.length}|${vm.library.length}`;
  const rowsRoot = root.querySelector('[data-t="librows"]') as HTMLElement;
  if (rowsRoot.dataset.sig === sig) return;
  rowsRoot.dataset.sig = sig;

  if (vm.library.length === 0) {
    rowsRoot.innerHTML = `<div class="libempty muted">No archived runs yet — every completed run lands here automatically.</div>`;
    return;
  }
  const note =
    rows.length > visible.length
      ? `<div class="libnote muted">showing ${visible.length} of ${rows.length} — refine filters</div>`
      : rows.length === 0
        ? `<div class="libempty muted">no runs match these filters</div>`
        : '';
  rowsRoot.innerHTML =
    visible
      .map(
        (r) => `
    <div class="librow${r.id === vm.archivedRunId ? ' current' : ''}" data-rid="${r.id}" title="open this run (shown with the scoring settings it ran under)">
      <canvas class="libthumb"></canvas>
      <div class="libmeta">
        <div>${fmtWhen(r.archivedAt)} · f${r.figureSeed}/d${r.dataSeed} · ${r.optimizer}</div>
        <div>best ${r.bestTotal.toFixed(3)} · ${r.endpointCount} endpoints · ${r.convergedByCap ? 'capped' : 'converged'}</div>
        <div class="muted">${r.aggregationUnit} · matches ${r.matchBonus ? 'on' : 'off'} · coin ${r.coincidence} · ink ${r.inkedFractionWeight !== 0 ? 'on' : 'off'}${r.disabledCarriers.length ? ` · ${r.disabledCarriers.length} off` : ''}</div>
      </div>
      <button class="libstar${r.starred ? ' on' : ''}" data-rid="${r.id}" title="${r.starred ? 'unstar' : 'star'} this run">${r.starred ? '★' : '☆'}</button>
    </div>`,
      )
      .join('') + note;

  // thumbnails: static snapped viewport (the loaded-view rule) — no animation, no live state
  const posited = frameFromConfig();
  const rowEls = rowsRoot.querySelectorAll<HTMLElement>('.librow');
  rowEls.forEach((el, i) => {
    const r = visible[i];
    if (!r) return;
    const canvas = el.querySelector('.libthumb') as HTMLCanvasElement;
    renderCanvas(canvas, r.bestFigure, updateViewport(createViewport(), r.bestFigure, posited, 1), {
      pad: 4,
      lineWidth: 1.5,
    });
  });
}
