// src/ui/dataSeedControl.ts
//
// A tab's OWN dataset: a "data seed" field + 🎲 button, and the DataSet it names. Each tab that
// works on one dataset (Sandbox, Systems, Competition) owns one of these, so its controls live
// inside it and changing the data on one tab never restarts or reshapes another (Gabriel,
// 2026-12-17: "all controls within each appropriate tab"). Evolve keeps its data seed in its run
// controls (controls.ts), because there a new seed means a new run.
//
// Hand-offs between tabs carry their dataset explicitly (e.g. "Open in Sandbox" passes the seed
// the figure was made for), so the receiving tab switches to it instead of silently rescoring the
// figure on different data.

import { seedToDataSet } from '../core/data';
import type { DataSet } from '../core/data';

export interface DataSeedControl {
  /** The dataset the tab works on now. */
  data(): DataSet;
  /** Switch to a seed (no-op when unchanged; otherwise updates the field and fires onChange). */
  set(seed: number): void;
}

export const randomDataSeed = (): number => Math.floor(Math.random() * 1_000_000) + 1;

/** Normalize typed input: a positive integer, else fall back. */
export function parseSeed(text: string, fallback: number): number {
  const x = Math.trunc(Number(text.trim()));
  return text.trim() !== '' && Number.isFinite(x) && x >= 1 ? x : fallback;
}

/**
 * Render the control into `host` (appended) and return its handle. `onChange` runs after every
 * seed change, user-made or via set(), with the new dataset.
 */
export function mountDataSeedControl(
  host: HTMLElement,
  initialSeed: number,
  onChange: (data: DataSet) => void,
): DataSeedControl {
  const wrap = host.ownerDocument.createElement('span');
  wrap.className = 'dataseedctl';
  wrap.innerHTML = `<label title="the dataset this tab works on">data seed <input type="number" class="seedinput dsinput" min="1" step="1" /></label><button class="dsnew" title="random data seed">🎲 new</button>`;
  host.appendChild(wrap);
  const input = wrap.querySelector<HTMLInputElement>('.dsinput')!;
  let data = seedToDataSet(initialSeed);
  input.value = String(data.seed);

  function set(seed: number): void {
    input.value = String(seed);
    if (seed === data.seed) return;
    data = seedToDataSet(seed);
    onChange(data);
  }
  input.addEventListener('change', () => set(parseSeed(input.value, data.seed)));
  wrap.querySelector<HTMLButtonElement>('.dsnew')!.addEventListener('click', () => set(randomDataSeed()));
  return { data: () => data, set };
}
