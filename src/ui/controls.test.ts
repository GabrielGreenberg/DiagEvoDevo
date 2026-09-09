// @vitest-environment jsdom
//
// src/ui/controls.test.ts — the control bar, focused on the NEW max-steps control (spec §UI v2 #5)
// and the archive-gated ☆ Star button (run-library pass). Callbacks are spied; updateControls
// must reflect state without clobbering a focused input.

import { describe, it, expect, vi } from 'vitest';
import { mountControls, updateControls, type ControlCallbacks } from './controls';
import { config } from '../config';
import type { RunSummary } from '../persistence/archive';
import { makeFakeSession } from './fixtures';
import { REFERENCE_ID } from './reference';
import { defaultLibraryFilter } from './libraryPanel';
import type { AppState } from './store';

function spies(): ControlCallbacks {
  return {
    onNewFigureSeed: vi.fn(),
    onNewDataSeed: vi.fn(),
    onEditFigureSeed: vi.fn(),
    onEditDataSeed: vi.fn(),
    onEditMaxSteps: vi.fn(),
    onEditPlateauRelEps: vi.fn(),
    onRun: vi.fn(),
    onPause: vi.fn(),
    onStep: vi.fn(),
    onReset: vi.fn(),
    onToggleStar: vi.fn(),
    onLoadFile: vi.fn(),
  };
}

/** A minimal archived-run summary for Star-gating states. */
function summary(id: string, starred = false): RunSummary {
  return {
    id,
    archivedAt: 1,
    figureSeed: 1,
    dataSeed: 1,
    optimizer: 'multistart',
    maxSteps: config.converge.maxSteps,
    plateauRelEps: config.converge.plateauRelEps,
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
    starred,
    bestFigure: new Float64Array(config.N_PARAMS),
  };
}

function state(patch: Partial<AppState> = {}): AppState {
  return {
    session: makeFakeSession(1, 1),
    figureSeed: 1,
    dataSeed: 1,
    mode: 'idle',
    tick: 0,
    maxSteps: config.converge.maxSteps,
    plateauRelEps: config.converge.plateauRelEps,
    disabledCarriers: config.carriers.disabled,
    matchBonus: config.aggregation.matchBonus,
    coincidence: config.bonuses.coincidence.weight !== 0 ? config.bonuses.coincidence.mode : 'off',
    aggregationUnit: config.aggregation.unit,
    inkedFraction: config.bonuses.inkedFraction.weight !== 0 ? 'on' : 'off',
    optimizer: config.optimizer,
    selectedId: 0,
    loaded: null,
    library: [],
    archivedRunId: null,
    libraryFilter: defaultLibraryFilter(),
    librarySort: 'date',
    ...patch,
  };
}

const input = (root: HTMLElement, a: string): HTMLInputElement =>
  root.querySelector(`[data-a="${a}"]`) as HTMLInputElement;
const button = (root: HTMLElement, a: string): HTMLButtonElement =>
  root.querySelector(`[data-a="${a}"]`) as HTMLButtonElement;

describe('controls: max steps', () => {
  it('mounts a numeric max-steps input with a sensible min/step', () => {
    const root = document.createElement('div');
    mountControls(root, spies());
    const el = input(root, 'maxsteps');
    expect(el).toBeTruthy();
    expect(el.type).toBe('number');
    expect(Number(el.min)).toBe(config.converge.minSteps);
    expect(Number(el.step)).toBeGreaterThan(0);
    expect(el.max).toBe(''); // NO upper bound: large caps (10000+) must be allowed
  });

  it('accepts large caps (>= 10000) verbatim', () => {
    const root = document.createElement('div');
    const cb = spies();
    mountControls(root, cb);
    const el = input(root, 'maxsteps');
    el.value = '10000';
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditMaxSteps).toHaveBeenLastCalledWith(10000);
  });

  it('change fires onEditMaxSteps with a sanitized integer, clamped to the minimum', () => {
    const root = document.createElement('div');
    const cb = spies();
    mountControls(root, cb);
    const el = input(root, 'maxsteps');
    el.value = '7500.9';
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditMaxSteps).toHaveBeenLastCalledWith(7500);
    el.value = '3'; // below the convergence minimum
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditMaxSteps).toHaveBeenLastCalledWith(config.converge.minSteps);
    el.value = 'garbage'; // NaN → fall back to the config default
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditMaxSteps).toHaveBeenLastCalledWith(config.converge.maxSteps);
  });

  it('updateControls reflects maxSteps unless the user is typing in it', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountControls(root, spies());
    const el = input(root, 'maxsteps');
    updateControls(root, state({ maxSteps: 900 }));
    expect(el.value).toBe('900');
    el.focus();
    el.value = '123';
    updateControls(root, state({ maxSteps: 900 }));
    expect(el.value).toBe('123'); // not clobbered while focused
    root.remove();
  });
});

describe('controls: plateau eps (convergence strictness)', () => {
  it('mounts a numeric plateau-eps input that allows arbitrary precision (step=any)', () => {
    const root = document.createElement('div');
    mountControls(root, spies());
    const el = input(root, 'plateaueps');
    expect(el).toBeTruthy();
    expect(el.type).toBe('number');
    expect(el.step).toBe('any'); // scientific/decimal values at any precision
    expect(el.title).toContain('smaller = stricter');
  });

  it('accepts scientific notation (3e-4) and decimal (0.0003) alike', () => {
    const root = document.createElement('div');
    const cb = spies();
    mountControls(root, cb);
    const el = input(root, 'plateaueps');
    el.value = '3e-4';
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditPlateauRelEps).toHaveBeenLastCalledWith(3e-4);
    el.value = '0.0003';
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditPlateauRelEps).toHaveBeenLastCalledWith(0.0003);
    el.value = '1e-6'; // much stricter than the default — must pass through verbatim
    el.dispatchEvent(new Event('change'));
    expect(cb.onEditPlateauRelEps).toHaveBeenLastCalledWith(1e-6);
  });

  it('rejects zero, negatives, and garbage — falling back to the config default', () => {
    const root = document.createElement('div');
    const cb = spies();
    mountControls(root, cb);
    const el = input(root, 'plateaueps');
    for (const bad of ['0', '-1e-4', 'garbage', '']) {
      el.value = bad;
      el.dispatchEvent(new Event('change'));
      expect(cb.onEditPlateauRelEps).toHaveBeenLastCalledWith(config.converge.plateauRelEps);
    }
  });

  it('updateControls reflects plateauRelEps unless the user is typing in it', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountControls(root, spies());
    const el = input(root, 'plateaueps');
    updateControls(root, state({ plateauRelEps: 1e-5 }));
    expect(Number(el.value)).toBe(1e-5);
    el.focus();
    el.value = '0.5';
    updateControls(root, state({ plateauRelEps: 1e-5 }));
    expect(el.value).toBe('0.5'); // not clobbered while focused
    root.remove();
  });
});

describe('controls: run gating + ☆ Star (run-scoped, archive-gated)', () => {
  it('there is NO Load button anymore — the library panel replaced it', () => {
    const root = document.createElement('div');
    mountControls(root, spies());
    expect(root.querySelector('[data-a="load"]')).toBeNull();
    expect(root.querySelector('[data-a="save"]')).toBeNull(); // and Save became data-a="star"
    expect(root.querySelector('[data-a="loadfile"]')).not.toBeNull(); // file import survives
  });

  it('Star stays DISABLED at done while the archive write is in flight (archivedRunId null)', () => {
    // ADVERSARIAL: the done-edge capture is async — between mode:'done' and the put landing
    // there is no record to star; an enabled button here would target nothing.
    const root = document.createElement('div');
    mountControls(root, spies());
    updateControls(root, state({ mode: 'done', archivedRunId: null }));
    expect(button(root, 'star').disabled).toBe(true);
    expect(button(root, 'runpause').disabled).toBe(true); // done still kills Run
  });

  it('Star stays DISABLED when archivedRunId points at a record MISSING from the library', () => {
    const root = document.createElement('div');
    mountControls(root, spies());
    updateControls(root, state({ mode: 'done', archivedRunId: 'k1', library: [] }));
    expect(button(root, 'star').disabled).toBe(true);
  });

  it('Star arms once the record lands, and mirrors its starred flag', () => {
    const root = document.createElement('div');
    mountControls(root, spies());
    updateControls(root, state({ mode: 'done', archivedRunId: 'k1', library: [summary('k1')] }));
    const star = button(root, 'star');
    expect(star.disabled).toBe(false);
    expect(star.textContent).toBe('☆ Star');
    updateControls(root, state({ mode: 'done', archivedRunId: 'k1', library: [summary('k1', true)] }));
    expect(star.textContent).toBe('★ Starred');
  });

  it('the REFERENCE cell selected does NOT disable Star — starring is RUN-scoped', () => {
    // Deliberately the INVERSE of the old Save rule: the record holds every endpoint, so what
    // the user is looking at is irrelevant to favoriting the run.
    const root = document.createElement('div');
    mountControls(root, spies());
    updateControls(
      root,
      state({ mode: 'done', archivedRunId: 'k1', library: [summary('k1')], selectedId: REFERENCE_ID }),
    );
    expect(button(root, 'star').disabled).toBe(false);
  });

  it('clicking Star fires onToggleStar', () => {
    const root = document.createElement('div');
    const cb = spies();
    mountControls(root, cb);
    updateControls(root, state({ mode: 'done', archivedRunId: 'k1', library: [summary('k1')] }));
    button(root, 'star').click();
    expect(cb.onToggleStar).toHaveBeenCalledTimes(1);
  });

  it('run/pause toggles by mounted mode', () => {
    const root = document.createElement('div');
    const cb = spies();
    mountControls(root, cb);
    updateControls(root, state({ mode: 'idle' }));
    button(root, 'runpause').click();
    expect(cb.onRun).toHaveBeenCalledTimes(1);
    updateControls(root, state({ mode: 'running' }));
    button(root, 'runpause').click();
    expect(cb.onPause).toHaveBeenCalledTimes(1);
  });
});
