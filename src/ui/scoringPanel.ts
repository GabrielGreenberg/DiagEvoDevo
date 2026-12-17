// src/ui/scoringPanel.ts
//
// The SCORING panel: one control per entry of the scoring options registry (src/scoringOptions.ts),
// replacing the old Reinforcement chips (2026-12-04 "score controls" redesign). Layout:
//   • a PRESET row (Default = the tested config objective, Neutral = faithfulness only); the chip
//     matching the pending values is selected, and "custom" shows when none matches;
//   • the CORE section, grouped under plain headings, always open;
//   • an ADVANCED fold (collapsed by default) with the remaining options;
//   • warnings for combinations the theory flags as unsafe (never blocking).
// GATING: an option whose `requires` fails under the PENDING values is hidden (and a group whose
// options are all hidden hides its heading). Hidden options keep their values, so switching a
// parent back on restores the children as the user left them.
//
// Same pending/live pattern as the Readings chips: edits persist immediately (prefs) but bite at
// the NEXT session only — sessions snapshot their cfg — so an option whose next-session value
// differs from the LIVE session's is marked pending and the "applies on Reset" hint shows.
//
// Built once (mountScoringPanel) with one delegated listener per event type; updateScoringPanel
// only flips classes / hidden / input values (never rebuilding, so a focused input is not lost).

import {
  SCORING_OPTIONS,
  SCORING_PRESETS,
  differingActive,
  isActive,
  presetOf,
  scoringWarnings,
  type OptionSection,
  type OptionValue,
  type ScoringOption,
  type ScoringValues,
} from '../scoringOptions';
import { BUILTIN_WEIGHT_SETS, weightSetMatching, type WeightSet } from '../weightSets';

export interface ScoringPanelState {
  /** Values the NEXT session will use (store / prefs). */
  pending: ScoringValues;
  /** Values the LIVE session runs (read back from its snapshotted cfg). */
  live: ScoringValues;
  /** Every weight set (built-in presets first, then saved / learned). Defaults to the built-ins. */
  sets?: readonly WeightSet[];
  /** Show the pending marks and hint (default true). Off on tabs that score under the pending
   *  values at once, where "applies on Reset" would be false. */
  showPending?: boolean;
}

export interface ScoringPanelCallbacks {
  onSetValue(id: string, value: OptionValue): void;
  /** Apply a weight set (built-in preset or saved / learned) by id. */
  onApplyPreset(presetId: string): void;
  /** Save the pending values as a new weight set. */
  onSaveWeightSet?(label: string): void;
  onDeleteWeightSet?(id: string): void;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function controlHtml(o: ScoringOption): string {
  const k = o.kind;
  if (k.type === 'toggle') {
    return `<button class="chip sctoggle" data-opt="${o.id}" data-v="toggle" title="click to switch on/off">on</button>`;
  }
  if (k.type === 'choice') {
    return k.choices
      .map(
        (c) =>
          `<button class="chip scchoice" data-opt="${o.id}" data-v="${esc(c.value)}" title="${esc(c.help)}">${esc(c.label)}</button>`,
      )
      .join('');
  }
  return `<input class="seedinput scnum" type="number" data-opt="${o.id}" min="${k.min}" max="${k.max}" step="${k.step}" />`;
}

function optionHtml(o: ScoringOption): string {
  const badge = o.experimental ? ' <span class="cbadge" title="non-default values of this option have not been through the acceptance suite">untested</span>' : '';
  return `<div class="scopt" data-row="${o.id}" title="config: ${esc(o.configPath)}">
    <div class="sclabel">${esc(o.label)}${badge}</div>
    <div class="scctl">${controlHtml(o)}</div>
    <div class="schelp muted">${esc(o.help)}</div>
  </div>`;
}

function sectionHtml(section: OptionSection): string {
  const groups: string[] = [];
  for (const o of SCORING_OPTIONS) if (o.section === section && !groups.includes(o.group)) groups.push(o.group);
  return groups
    .map((g) => {
      const rows = SCORING_OPTIONS.filter((o) => o.section === section && o.group === g)
        .map(optionHtml)
        .join('');
      return `<div class="scgroup" data-group="${esc(section + ':' + g)}">
        <div class="rgname muted scghead">${esc(g)}</div>
        ${rows}
      </div>`;
    })
    .join('');
}

export function mountScoringPanel(root: HTMLElement, cb: ScoringPanelCallbacks): void {
  const presetChips = SCORING_PRESETS.map(
    (p) => `<button class="chip scpreset" data-preset="${p.id}" title="${esc(p.help)}">${esc(p.label)}</button>`,
  ).join('');
  root.innerHTML = `<details class="readings scoring" open>
    <summary>
      <h3>Scoring</h3>
      <span class="pendhint" data-sc="pending" hidden>pending — applies on Reset / new seed</span>
    </summary>
    <div class="rhint muted">the choices built into the score — <span data-sc="when">they apply to the next run</span></div>
    <div class="rgroup scpresets">
      <span class="rgname muted">preset</span>
      ${presetChips}
      <span class="scusersets"></span>
      <span class="chip sccustom" data-sc="custom" hidden title="the settings match no weight set">custom</span>
      <button class="chip scsave" title="Save the current settings as a named weight set: it appears here on every tab, and the Systems tab ranks the systems under it">＋ save as…</button>
      <span class="scsaveform" hidden><input class="scsavename" type="text" placeholder="name this weight set"> <button class="chip scsaveok">Save</button></span>
    </div>
    <div class="scsection" data-section="core">${sectionHtml('core')}</div>
    <details class="scadvanced">
      <summary><span class="rgname muted">Advanced</span></summary>
      <div class="scsection" data-section="advanced">${sectionHtml('advanced')}</div>
    </details>
    <div class="scwarn" data-sc="warn" hidden></div>
  </details>`;

  const form = root.querySelector<HTMLElement>('.scsaveform')!;
  const nameIn = root.querySelector<HTMLInputElement>('.scsavename')!;
  const save = (): void => {
    cb.onSaveWeightSet?.(nameIn.value);
    nameIn.value = '';
    form.hidden = true;
  };
  nameIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') form.hidden = true;
  });
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const del = t.closest<HTMLElement>('.scdel');
    if (del?.dataset.del) {
      cb.onDeleteWeightSet?.(del.dataset.del);
      return;
    }
    if (t.closest('.scsave')) {
      form.hidden = !form.hidden;
      if (!form.hidden) nameIn.focus();
      return;
    }
    if (t.closest('.scsaveok')) {
      save();
      return;
    }
    const preset = t.closest<HTMLElement>('.scpreset');
    if (preset?.dataset.preset) {
      cb.onApplyPreset(preset.dataset.preset);
      return;
    }
    const chip = t.closest<HTMLElement>('.sctoggle, .scchoice');
    if (!chip) return;
    const id = chip.dataset.opt!;
    if (chip.dataset.v === 'toggle') cb.onSetValue(id, !chip.classList.contains('scon'));
    else cb.onSetValue(id, chip.dataset.v!);
  });
  root.addEventListener('change', (e) => {
    const input = (e.target as HTMLElement).closest<HTMLInputElement>('.scnum');
    if (!input) return;
    const x = Number(input.value);
    if (input.value.trim() !== '' && Number.isFinite(x)) cb.onSetValue(input.dataset.opt!, x);
  });
}

export function updateScoringPanel(root: HTMLElement, s: ScoringPanelState): void {
  const pendingIds = new Set(s.showPending === false ? [] : differingActive(s.pending, s.live));
  for (const o of SCORING_OPTIONS) {
    const row = root.querySelector<HTMLElement>(`[data-row="${o.id}"]`);
    if (!row) continue;
    row.hidden = !isActive(o, s.pending);
    row.classList.toggle('pending', pendingIds.has(o.id));
    const v = s.pending[o.id];
    if (o.kind.type === 'toggle') {
      const chip = row.querySelector<HTMLElement>('.sctoggle')!;
      chip.classList.toggle('scon', v === true);
      chip.classList.toggle('off', v !== true);
      chip.textContent = v === true ? 'on' : 'off';
    } else if (o.kind.type === 'choice') {
      for (const chip of row.querySelectorAll<HTMLElement>('.scchoice')) {
        chip.classList.toggle('off', chip.dataset.v !== v);
      }
    } else {
      const input = row.querySelector<HTMLInputElement>('.scnum')!;
      // never clobber what the user is typing
      if (input.ownerDocument.activeElement !== input) input.value = String(v);
    }
  }
  for (const g of root.querySelectorAll<HTMLElement>('.scgroup')) {
    g.hidden = [...g.querySelectorAll<HTMLElement>('.scopt')].every((r) => r.hidden);
  }
  const sets = s.sets ?? BUILTIN_WEIGHT_SETS;
  // saved / learned sets: rebuilt only when the list changes (built-in chips are static)
  const user = sets.filter((w) => w.origin !== 'builtin');
  const ids = user.map((w) => w.id + ':' + w.label).join('|');
  const holder = root.querySelector<HTMLElement>('.scusersets')!;
  if (holder.dataset.ids !== ids) {
    holder.dataset.ids = ids;
    holder.innerHTML = user
      .map(
        (w) =>
          `<span class="chip scpreset scuser${w.origin === 'learned' ? ' sclearned' : ''}" data-preset="${esc(w.id)}" title="${esc(w.help)}">${esc(w.label)}<button class="scdel" data-del="${esc(w.id)}" title="delete this weight set">×</button></span>`,
      )
      .join('');
  }
  const preset = weightSetMatching(s.pending, sets) ?? (s.sets ? null : presetOf(s.pending));
  for (const chip of root.querySelectorAll<HTMLElement>('.scpreset')) {
    chip.classList.toggle('sel', chip.dataset.preset === preset?.id);
  }
  root.querySelector<HTMLElement>('[data-sc="custom"]')!.hidden = preset !== null;
  root.querySelector<HTMLElement>('[data-sc="pending"]')!.hidden = pendingIds.size === 0;
  root.querySelector<HTMLElement>('[data-sc="when"]')!.textContent =
    s.showPending === false ? 'changes apply here at once' : 'they apply to the next run';
  const warn = root.querySelector<HTMLElement>('[data-sc="warn"]')!;
  const warnings = scoringWarnings(s.pending);
  warn.hidden = warnings.length === 0;
  warn.innerHTML = warnings.map((w) => `<div>⚠ ${esc(w)}</div>`).join('');
}
