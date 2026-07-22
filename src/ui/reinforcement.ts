// src/ui/reinforcement.ts
//
// The REINFORCEMENT mini-panel: controls for how redundant readings are credited by the score
// (a sibling of the Readings strip, above the score panel, same chip semantics):
//   • "matches"     → config.aggregation.matchBonus — independent doubling: several readings
//                     independently tracking a relation raise it (mean-form LSE). Off = only the
//                     best reading counts (softmax-weighted mean). A single toggle chip.
//   • coincidence   → config.bonuses.coincidence {weight, mode} — arranged equality: two readings
//                     the figure makes return the SAME number in the same page units earn a bonus.
//                     A three-state selector (one exclusive chip per setting, CONCEPT §7):
//                       off    ⇒ weight 0 — the term vanishes from the objective
//                       weak   ⇒ default weight, mode 'weak' — same-MAGNITUDE equality (cannot
//                                tell an axis from a collapse)
//                       strong ⇒ default weight, mode 'strong' — same-INK-PATH equality: the two
//                                measurement paths must coincide as ink AND the segment must have
//                                visible extent (kills collapse traps; angle pairs stay weak)
//   • counts        → config.aggregation.unit — WHAT a relation's multiplicity counts (the
//                     look-based variant family, CONCEPT §7). A two-state exclusive selector:
//                       carriers ⇒ every distinct reading is one slot of the relation smooth-max
//                                  ("more matches wins") — the certified v2 objective
//                       looks    ⇒ readings whose measurement paths coincide as ink collapse
//                                  toward ONE slot; cross-look duplication earns the configured
//                                  residue (a documented no-op while matches is off)
//     COUNTS × CREDIT interlock (honesty at the control): the looks collapse is only defined on
//     the matchBonus=true LSE branch (core scope rule), so while the PENDING matches is off the
//     looks chip renders INERT (struck + dashed, distinct from .off) and — only while looks is
//     actually selected — an inline note says so in visible text, not just on hover. The chip
//     stays clickable and the preference persists: a stored looks setting legitimately arms
//     again the moment matches returns (the optionality mandate).
//   • inked fraction→ config.bonuses.inkedFraction.weight — the self-demonstration bonus (each
//                     reading earns its measurement path's inked fraction, fidelity-gated). An
//                     off/on pair: 'on' applies the config weight verbatim (registered default 0),
//                     'off' forces weight 0 — at the default both settings are the certified
//                     objective, and the toggle arms when the weight is raised in config.
//
// Same pending/live pattern as the Readings chips (carrierStrip.ts): clicks persist immediately
// (persistence/prefs) but bite at the NEXT session only — sessions snapshot their cfg — so while
// a control's next-session state differs from the LIVE session's objective it is marked pending
// and the "applies on Reset" hint shows. The panel never lies about the running objective: the
// live values are read from session.cfg by the caller (app.ts).
//
// Like controls.ts / carrierStrip.ts: mountReinforcement builds the DOM once with one delegated
// listener; updateReinforcement only toggles chip classes.

import { config } from '../config';
import type {
  AggregationUnitSetting,
  CoincidenceSetting,
  InkedFractionSetting,
} from '../persistence/prefs';

/** The selector's settings in display order (also the exhaustive update loop). */
export const COINCIDENCE_SETTINGS: readonly CoincidenceSetting[] = ['off', 'weak', 'strong'];

/** The aggregation-unit selector's settings in display order (certified default first). */
export const AGGREGATION_UNIT_SETTINGS: readonly AggregationUnitSetting[] = ['carriers', 'looks'];

/** The inked-fraction toggle's settings in display order (registered default first). */
export const INKED_FRACTION_SETTINGS: readonly InkedFractionSetting[] = ['off', 'on'];

export interface ReinforcementState {
  /** The PENDING values (prefs/store) — what the NEXT session will use. */
  pendingMatchBonus: boolean;
  pendingCoincidence: CoincidenceSetting;
  pendingUnit: AggregationUnitSetting;
  pendingInked: InkedFractionSetting;
  /** The LIVE session's values (its snapshotted cfg) — the RUNNING objective's modes. */
  liveMatchBonus: boolean;
  liveCoincidence: CoincidenceSetting;
  liveUnit: AggregationUnitSetting;
  liveInked: InkedFractionSetting;
}

export interface ReinforcementCallbacks {
  /** Toggle the matches (matchBonus) chip in the pending set. */
  onToggleMatchBonus(): void;
  /** Select a coincidence setting in the pending set (clicking the active one is a no-op there). */
  onSelectCoincidence(mode: CoincidenceSetting): void;
  /** Select an aggregation unit in the pending set (same no-op rule). */
  onSelectUnit(unit: AggregationUnitSetting): void;
  /** Select an inked-fraction setting in the pending set (same no-op rule). */
  onSelectInkedFraction(setting: InkedFractionSetting): void;
}

const COINCIDENCE_TITLES: Record<CoincidenceSetting, string> = {
  off: 'no coincidence credit — the bonus weight is 0 and the term vanishes from the objective',
  weak: `same-MAGNITUDE coincidence (weight ${config.bonuses.coincidence.weight}) — two readings the figure ARRANGES to return the same number in the same page units earn a bonus; cannot tell an axis (identity by construction) from a collapse (identity by degeneration)`,
  strong: `same-INK-PATH coincidence (weight ${config.bonuses.coincidence.weight}) — readings must ALSO lay their measurement paths on the same ink, and only visible extent counts (kills collapse traps); angle pairs keep the weak formula`,
};

const UNIT_TITLES: Record<AggregationUnitSetting, string> = {
  carriers:
    'multiplicity counts CARRIERS — every distinct reading is one slot of the relation smooth-max ("more matches wins"); the certified v2 objective',
  looks: `multiplicity counts LOOKS — readings whose measurement paths coincide as ink collapse toward ONE slot (the eye travels the same path once); cross-look duplication earns the configured residue (r ${config.aggregation.looks.residue}). Inert (a documented no-op) while matches is off — restore matches to collapse looks`,
};

const INKED_TITLES: Record<InkedFractionSetting, string> = {
  off: 'no self-demonstration credit — the inked-fraction bonus weight is 0 and the term vanishes from the objective',
  on: `self-demonstration credit at the config weight (${config.bonuses.inkedFraction.weight}) — each reading earns the fraction of its measurement path that is actually inked, gated by earned fidelity; registered at weight 0, so raise bonuses.inkedFraction.weight in config to arm it`,
};

export function mountReinforcement(root: HTMLElement, cb: ReinforcementCallbacks): void {
  const coinChips = COINCIDENCE_SETTINGS.map(
    (m) =>
      `<button class="chip cmode" data-cm="${m}"
        title="${COINCIDENCE_TITLES[m]} — click to select; applies on Reset / new seed">${m}</button>`,
  ).join('');
  const unitChips = AGGREGATION_UNIT_SETTINGS.map(
    (u) =>
      `<button class="chip aunit" data-au="${u}"
        title="${UNIT_TITLES[u]} — click to select; applies on Reset / new seed">${u}</button>`,
  ).join('');
  const inkChips = INKED_FRACTION_SETTINGS.map(
    (s) =>
      `<button class="chip imode" data-ink="${s}"
        title="${INKED_TITLES[s]} — click to select; applies on Reset / new seed">${s}</button>`,
  ).join('');
  root.innerHTML = `<details class="readings reinforce" open>
    <summary>
      <h3>Reinforcement</h3>
      <span class="pendhint" data-r="pending" hidden>pending — applies on Reset / new seed</span>
    </summary>
    <div class="rhint muted">how redundant readings and self-demonstrating ink are credited (next session)</div>
    <div class="rgroup">
      <span class="rgname muted">credit</span>
      <button class="chip" data-rk="matchBonus"
        title="independent doubling — several readings independently tracking a relation each raise it (mean-form LSE); off = only the best reading counts — click to toggle; applies on Reset / new seed">matches</button>
    </div>
    <div class="rgroup">
      <span class="rgname muted">coincidence</span>
      ${coinChips}
    </div>
    <div class="rgroup">
      <span class="rgname muted">counts</span>
      ${unitChips}
      <span class="inertnote muted" data-r="looks-inert" hidden>inert while matches is off — restore matches to collapse looks</span>
    </div>
    <div class="rgroup">
      <span class="rgname muted">inked fraction</span>
      ${inkChips}
    </div>
  </details>`;

  root.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest('.chip') as HTMLElement | null;
    if (!chip) return;
    if (chip.dataset.rk === 'matchBonus') cb.onToggleMatchBonus();
    const cm = chip.dataset.cm;
    if (cm === 'off' || cm === 'weak' || cm === 'strong') cb.onSelectCoincidence(cm);
    const au = chip.dataset.au;
    if (au === 'carriers' || au === 'looks') cb.onSelectUnit(au);
    const ink = chip.dataset.ink;
    if (ink === 'off' || ink === 'on') cb.onSelectInkedFraction(ink);
  });
}

/** One exclusive selector's class pass: `.off` on every unselected alternative, `.pending` on the
 *  selected chip while it differs from the live objective. Returns whether it is pending. */
function updateSelector<T extends string>(
  root: HTMLElement,
  settings: readonly T[],
  attr: string,
  pending: T,
  live: T,
): boolean {
  const differs = pending !== live;
  for (const setting of settings) {
    const chip = root.querySelector<HTMLElement>(`.chip[data-${attr}="${setting}"]`);
    if (!chip) continue;
    chip.classList.toggle('off', setting !== pending); // exclusive: one selected chip
    // pending marks the SELECTED (next-session) setting while it differs from the live objective
    chip.classList.toggle('pending', differs && setting === pending);
  }
  return differs;
}

export function updateReinforcement(root: HTMLElement, s: ReinforcementState): void {
  const matches = root.querySelector<HTMLElement>('.chip[data-rk="matchBonus"]');
  if (matches) {
    matches.classList.toggle('off', !s.pendingMatchBonus);
    // pending = this chip's next-session state differs from the LIVE session's objective
    matches.classList.toggle('pending', s.pendingMatchBonus !== s.liveMatchBonus);
  }
  const coinPending = updateSelector(
    root, COINCIDENCE_SETTINGS, 'cm', s.pendingCoincidence, s.liveCoincidence);
  const unitPending = updateSelector(
    root, AGGREGATION_UNIT_SETTINGS, 'au', s.pendingUnit, s.liveUnit);
  const inkPending = updateSelector(
    root, INKED_FRACTION_SETTINGS, 'ink', s.pendingInked, s.liveInked);
  // COUNTS × CREDIT interlock: the looks collapse is only defined on the matchBonus=true branch
  // (core scope rule), so while the PENDING matches is off — the chips configure the NEXT
  // session, and this tracks the matches chip's own pending state on the same notify — the
  // looks chip is marked inert. The inline note only speaks while the inert setting is actually
  // SELECTED; unselected, the dimmed chip alone carries it. Never disabled: clicks still land
  // and the preference persists (it arms again the moment matches returns).
  const looksChip = root.querySelector<HTMLElement>('.chip[data-au="looks"]');
  if (looksChip) looksChip.classList.toggle('inert', !s.pendingMatchBonus);
  const inertNote = root.querySelector<HTMLElement>('[data-r="looks-inert"]');
  if (inertNote) inertNote.hidden = s.pendingMatchBonus || s.pendingUnit !== 'looks';
  const hint = root.querySelector<HTMLElement>('[data-r="pending"]');
  if (hint) {
    hint.hidden =
      s.pendingMatchBonus === s.liveMatchBonus && !coinPending && !unitPending && !inkPending;
  }
}
