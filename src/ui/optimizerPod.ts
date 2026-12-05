// src/ui/optimizerPod.ts
//
// The OPTIMIZER mini-panel (W2-GUI, 2026-07-13; GUI-reproducibility): selects which search layer
// the NEXT session runs — a sibling of the Reinforcement panel with the same chip semantics.
//   • multistart — the certified v2 session layer: independent played-out Adam trajectories with
//     annealing, plateau detection, fresh/mutant restarts (the gate-5 certification ran this).
//   • basin hop  — the W2 chain layer (optim/hopSession.ts): parallel perturb-QUENCH-Metropolis
//     chains with the structured move library (kick / swap / flip) and per-frame L-BFGS
//     iterations; every completed quench freezes into the gallery as the basin it found. Won the
//     equal-compute bench on every seed and produced the certified bar-chart discovery.
//
// Same pending/live pattern as the Readings/Reinforcement chips: clicks persist immediately
// (persistence/prefs) but bite at the NEXT session only (sessions snapshot their factory at
// construction); while the pending choice differs from the LIVE session's layer the chip is
// marked pending and the "applies on Reset" hint shows.
//
// In basin-hop mode the two header controls change meaning (documented in the chip titles):
// "max steps" = the live per-QUENCH L-BFGS iteration cap; "plateau eps" = the live stationarity
// tolerance ‖∇S‖∞ (quench convergence).

import type { OptimizerSetting } from '../persistence/prefs';

/** The selector's settings in display order (also the exhaustive update loop). */
export const OPTIMIZER_SETTINGS: readonly OptimizerSetting[] = ['multistart', 'basinhop'];

export interface OptimizerPodState {
  /** The PENDING value (prefs/store) — what the NEXT session will run. */
  pending: OptimizerSetting;
  /** The LIVE session's layer — what is RUNNING now. */
  live: OptimizerSetting;
}

export interface OptimizerPodCallbacks {
  onSelectOptimizer(mode: OptimizerSetting): void;
}

const TITLES: Record<OptimizerSetting, string> = {
  multistart:
    'several figures each climb the score on their own until they stop improving; a finished slot restarts from fresh random segments or from a tweaked copy of a good figure. The tested default',
  basinhop:
    'shake a figure (nudge, swap or flip segments), let it settle to the nearest peak of the score, keep it if it scored better (sometimes even if not), repeat. Every settled figure appears in the gallery. In this mode "max steps" caps each settling and "plateau eps" is how flat the score must be to count as settled',
};

const LABELS: Record<OptimizerSetting, string> = {
  multistart: 'multi-start',
  basinhop: 'basin hop',
};

export function mountOptimizerPod(root: HTMLElement, cb: OptimizerPodCallbacks): void {
  const chips = OPTIMIZER_SETTINGS.map(
    (m) =>
      `<button class="chip omode" data-om="${m}"
        title="${TITLES[m]} — click to select; applies on Reset / new seed">${LABELS[m]}</button>`,
  ).join('');
  root.innerHTML = `<details class="readings optimizer" open>
    <summary>
      <h3>Optimizer <span class="muted" data-o="live"></span></h3>
      <span class="pendhint" data-o="pending" hidden>pending — applies on Reset / new seed</span>
    </summary>
    <div class="rhint muted">how the next run searches for good figures: multi-start climbs several at once; basin hop shakes and re-settles one, showing each settled figure</div>
    <div class="rgroup"><span class="rgname muted">search</span>${chips}</div>
  </details>`;

  root.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest('.chip.omode') as HTMLElement | null;
    if (!chip || !chip.dataset.om) return;
    cb.onSelectOptimizer(chip.dataset.om as OptimizerSetting);
  });
}

export function updateOptimizerPod(root: HTMLElement, s: OptimizerPodState): void {
  const pending = s.pending !== s.live;
  for (const m of OPTIMIZER_SETTINGS) {
    const chip = root.querySelector<HTMLElement>(`.chip[data-om="${m}"]`);
    if (!chip) continue;
    chip.classList.toggle('off', s.pending !== m);
    chip.classList.toggle('pending', pending && (s.pending === m || s.live === m));
  }
  const live = root.querySelector<HTMLElement>('[data-o="live"]');
  if (live) live.textContent = `running: ${LABELS[s.live]}`;
  const hint = root.querySelector<HTMLElement>('[data-o="pending"]');
  if (hint) hint.hidden = !pending;
}
