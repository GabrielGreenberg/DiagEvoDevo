// @vitest-environment jsdom
//
// src/ui/libraryPanel.test.ts — the library panel's facet ALGEBRA (applyFilter, pure) and its DOM
// contract. Adversarial targets:
//   • every facet filters independently and they AND together; starredOnly INTERSECTS (never
//     replaces); outcome discriminates on convergedByCap (a capped run must NOT pass 'converged');
//   • sort 'score' breaks ties newest-first (deterministic), 'date' is newest-first;
//   • applyFilter never mutates its input;
//   • rows clamp at config.ui.library.pageSize with an honest "showing X of Y" note;
//   • a star click fires onToggleStar and NOT onOpenRun (event containment); a row click opens;
//   • chip clicks patch exactly the right facet; the ★-only chip toggles off its own state;
//   • empty library and empty FILTER RESULT render distinct honest states;
//   • re-rendering with unchanged content is a no-op (signature gate), and the fold stays open.

import { describe, it, expect, vi } from 'vitest';
import { config } from '../config';
import type { RunSummary } from '../persistence/archive';
import {
  applyFilter,
  defaultLibraryFilter,
  mountLibrary,
  updateLibrary,
  type LibraryCallbacks,
  type LibraryViewModel,
} from './libraryPanel';

let seq = 0;
function summary(patch: Partial<RunSummary> = {}): RunSummary {
  seq += 1;
  return {
    id: `run-${seq}`,
    archivedAt: seq,
    figureSeed: 1,
    dataSeed: 1,
    optimizer: 'multistart',
    maxSteps: 5000,
    plateauRelEps: 3e-4,
    aggregationUnit: 'carriers',
    matchBonus: true,
    coincidence: 'strong',
    inkedFractionWeight: 0,
    disabledCarriers: [],
    bestTotal: 1,
    converged: true,
    convergedByCap: false,
    steps: 10,
    endpointCount: 3,
    starred: false,
    bestFigure: new Float64Array(config.N_PARAMS),
    ...patch,
  };
}

function spies(): LibraryCallbacks {
  return {
    onOpenRun: vi.fn(),
    onToggleStar: vi.fn(),
    onSetFilter: vi.fn(),
    onSetSort: vi.fn(),
    onExport: vi.fn(),
    onImportFile: vi.fn(),
  };
}

function vm(patch: Partial<LibraryViewModel> = {}): LibraryViewModel {
  return {
    library: [],
    filter: defaultLibraryFilter(),
    sort: 'date',
    archivedRunId: null,
    ...patch,
  };
}

describe('applyFilter: the facet algebra', () => {
  const f = defaultLibraryFilter();

  it('every facet filters independently', () => {
    const rows = [
      summary({ optimizer: 'basinhop' }),
      summary({ aggregationUnit: 'looks' }),
      summary({ matchBonus: false }),
      summary({ coincidence: 'off' }),
      summary({ inkedFractionWeight: 0.3 }),
      summary({ convergedByCap: true }),
      summary({ starred: true }),
      summary(), // the all-defaults row
    ];
    expect(applyFilter(rows, f, 'date')).toHaveLength(8); // 'all' everywhere = no filtering
    expect(applyFilter(rows, { ...f, optimizer: 'basinhop' }, 'date').map((r) => r.optimizer)).toEqual(['basinhop']);
    expect(applyFilter(rows, { ...f, unit: 'looks' }, 'date')).toHaveLength(1);
    expect(applyFilter(rows, { ...f, matchBonus: 'off' }, 'date')).toHaveLength(1);
    expect(applyFilter(rows, { ...f, coincidence: 'off' }, 'date')).toHaveLength(1);
    expect(applyFilter(rows, { ...f, inkedFraction: 'on' }, 'date')).toHaveLength(1);
    expect(applyFilter(rows, { ...f, inkedFraction: 'off' }, 'date')).toHaveLength(7);
    expect(applyFilter(rows, { ...f, starredOnly: true }, 'date')).toHaveLength(1);
  });

  it('outcome discriminates on convergedByCap: a CAPPED run never passes "converged"', () => {
    // ADVERSARIAL: every record has converged:true (the session finished); the honest split is
    // whether the step CAP ended it — filtering on `converged` alone would be vacuous.
    const rows = [summary({ convergedByCap: true }), summary({ convergedByCap: false })];
    const conv = applyFilter(rows, { ...f, outcome: 'converged' }, 'date');
    expect(conv).toHaveLength(1);
    expect(conv[0]!.convergedByCap).toBe(false);
    const capped = applyFilter(rows, { ...f, outcome: 'capped' }, 'date');
    expect(capped).toHaveLength(1);
    expect(capped[0]!.convergedByCap).toBe(true);
  });

  it('facets AND together, and starredOnly INTERSECTS the facet result', () => {
    const rows = [
      summary({ optimizer: 'basinhop', starred: true }),
      summary({ optimizer: 'basinhop', starred: false }),
      summary({ optimizer: 'multistart', starred: true }),
    ];
    const both = applyFilter(rows, { ...f, optimizer: 'basinhop', starredOnly: true }, 'date');
    expect(both).toHaveLength(1);
    expect(both[0]!.optimizer).toBe('basinhop');
    expect(both[0]!.starred).toBe(true); // NOT the multistart-starred row: intersection, not union
  });

  it('sorts: date = newest first; score = best first with ties broken newest-first', () => {
    const rows = [
      summary({ archivedAt: 10, bestTotal: 1.0 }),
      summary({ archivedAt: 30, bestTotal: 0.5 }),
      summary({ archivedAt: 20, bestTotal: 1.0 }), // ties with the first on score
    ];
    expect(applyFilter(rows, f, 'date').map((r) => r.archivedAt)).toEqual([30, 20, 10]);
    expect(applyFilter(rows, f, 'score').map((r) => r.archivedAt)).toEqual([20, 10, 30]);
  });

  it('never mutates its input', () => {
    const rows = [summary({ archivedAt: 1 }), summary({ archivedAt: 2 })];
    const order = rows.map((r) => r.id);
    applyFilter(rows, f, 'date'); // date sort would REVERSE this order if it mutated
    expect(rows.map((r) => r.id)).toEqual(order);
  });
});

describe('library panel DOM', () => {
  function mounted(model: LibraryViewModel): { root: HTMLElement; cb: LibraryCallbacks } {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const cb = spies();
    mountLibrary(root, cb);
    updateLibrary(root, model);
    return { root, cb };
  }
  const click = (el: Element): void =>
    void el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

  it('renders one row per run with meta, star, and the current-run highlight', () => {
    const a = summary({ starred: true });
    const b = summary();
    const { root } = mounted(vm({ library: [a, b], archivedRunId: b.id }));
    const rows = [...root.querySelectorAll<HTMLElement>('.librow')];
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.dataset.rid)).toEqual([b.id, a.id]); // date sort: newest first
    expect(rows[0]!.classList.contains('current')).toBe(true); // the live session's record
    expect(rows[1]!.classList.contains('current')).toBe(false);
    expect(rows[1]!.querySelector('.libstar')!.textContent).toBe('★');
    expect(root.querySelector('[data-t="libcount"]')!.textContent).toContain('2 runs');
    expect(root.querySelector('[data-t="libcount"]')!.textContent).toContain('1 ★');
    root.remove();
  });

  it('clamps rows at config.ui.library.pageSize with an honest showing-X-of-Y note', () => {
    const many = Array.from({ length: config.ui.library.pageSize + 5 }, () => summary());
    const { root } = mounted(vm({ library: many }));
    expect(root.querySelectorAll('.librow')).toHaveLength(config.ui.library.pageSize);
    expect(root.querySelector('.libnote')!.textContent).toContain(
      `showing ${config.ui.library.pageSize} of ${many.length}`,
    );
    root.remove();
  });

  it('a star click fires onToggleStar with the id and does NOT open the run', () => {
    const a = summary();
    const { root, cb } = mounted(vm({ library: [a] }));
    click(root.querySelector('.libstar')!);
    expect(cb.onToggleStar).toHaveBeenCalledWith(a.id);
    expect(cb.onOpenRun).not.toHaveBeenCalled(); // containment: the star is INSIDE the row
    root.remove();
  });

  it('a row click (outside the star) opens the run', () => {
    const a = summary();
    const { root, cb } = mounted(vm({ library: [a] }));
    click(root.querySelector('.libmeta')!);
    expect(cb.onOpenRun).toHaveBeenCalledWith(a.id);
    expect(cb.onToggleStar).not.toHaveBeenCalled();
    root.remove();
  });

  it('facet chips patch exactly their facet; sort chips set the sort; ★-only toggles OFF its own state', () => {
    const { root, cb } = mounted(vm({ library: [summary()] }));
    click(root.querySelector('.chip.lfacet[data-lf="optimizer"][data-lv="basinhop"]')!);
    expect(cb.onSetFilter).toHaveBeenLastCalledWith({ optimizer: 'basinhop' });
    click(root.querySelector('.chip.lsort[data-ls="score"]')!);
    expect(cb.onSetSort).toHaveBeenLastCalledWith('score');
    click(root.querySelector('.chip.lstar')!);
    expect(cb.onSetFilter).toHaveBeenLastCalledWith({ starredOnly: true });
    // with starredOnly ACTIVE, the same chip must patch it back OFF (reads its rendered state)
    updateLibrary(root, vm({ library: [summary()], filter: { ...defaultLibraryFilter(), starredOnly: true } }));
    click(root.querySelector('.chip.lstar')!);
    expect(cb.onSetFilter).toHaveBeenLastCalledWith({ starredOnly: false });
    root.remove();
  });

  it('marks the ACTIVE facet/sort chips and renders honest empty states', () => {
    const { root } = mounted(vm({ library: [] }));
    expect(root.querySelector('.libempty')!.textContent).toContain('No archived runs yet');
    expect(root.querySelector('[data-t="libcount"]')!.textContent).toContain('empty');
    // active chips: the default filter selects 'all' everywhere + sort 'date'
    expect(root.querySelector('.chip.lfacet[data-lf="optimizer"][data-lv="all"]')!.classList.contains('sel')).toBe(true);
    expect(root.querySelector('.chip.lsort[data-ls="date"]')!.classList.contains('sel')).toBe(true);
    // a filter that matches NOTHING is a different honest message than an empty library
    updateLibrary(
      root,
      vm({ library: [summary()], filter: { ...defaultLibraryFilter(), optimizer: 'basinhop' } }),
    );
    expect(root.querySelector('.libempty')!.textContent).toContain('no runs match');
    root.remove();
  });

  it('unchanged content re-renders are a NO-OP (signature gate) and the fold stays open', () => {
    const a = summary();
    const model = vm({ library: [a] });
    const { root } = mounted(model);
    const details = root.querySelector('details.library') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    const rowBefore = root.querySelector('.librow');
    updateLibrary(root, model); // same signature → the DOM must not be rebuilt
    expect(root.querySelector('.librow')).toBe(rowBefore); // identity, not equality
    expect(details.open).toBe(true);
    // …but a star change DOES rebuild (the row's glyph must update)
    updateLibrary(root, vm({ library: [{ ...a, starred: true }] }));
    expect(root.querySelector('.libstar')!.textContent).toBe('★');
    expect(details.open).toBe(true);
    root.remove();
  });

  it('Export fires onExport; Import clicks the hidden file input', () => {
    const { root, cb } = mounted(vm({ library: [summary()] }));
    (root.querySelector('[data-a="libexport"]') as HTMLButtonElement).click();
    expect(cb.onExport).toHaveBeenCalledTimes(1);
    const fileInput = root.querySelector('[data-a="libimportinput"]') as HTMLInputElement;
    const spy = vi.spyOn(fileInput, 'click');
    (root.querySelector('[data-a="libimport"]') as HTMLButtonElement).click();
    expect(spy).toHaveBeenCalledTimes(1);
    root.remove();
  });
});
