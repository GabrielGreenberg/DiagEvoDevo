// src/ui/casesTab.ts
//
// The CASE STUDIES tab (core/cases). Each case is shown as its COMPARISON GRID (core/cases/report.ts
// caseGridHtml — the same renderer as the case's HTML page, so the tab and the page cannot
// disagree): the diagrams as columns, one row per scoring setup, each cell the mean score with a
// bar scaled to its row, and >, < or ≈ between neighbours (Gabriel 2026-12-21).
//
// Controls live in the tab (his standing rule): per case, a checkbox per fixed row (show or hide
// it), and "your switches" — the Scoring panel's core on/off options, which add a live row
// scored under exactly those switches (cases.ts switchSetup). The case's fixed setups never follow
// the Scoring panel; the numbers are recomputed from the current theory. `npm run cases` writes the
// same case as a document.

import type { Config } from '../config';
import { CASE_SWITCHES, CASES, caseDrawing, evaluateCase, switchSetup, type CaseResult, type CaseSetup, type CaseStudy } from '../core/cases/cases';
import { caseGridHtml, caseSvgs, GRID_CSS } from '../core/cases/report';
import type { Figure } from '../core/figure';
import { SCORING_PRESETS } from '../scoringOptions';

export interface CasesDeps {
  /** The base cfg cases are scored from (their setups overwrite every scoring option). */
  getBaseCfg(): Config;
  openInSandbox(f: Figure, dataSeed: number): void;
}

export interface CasesApi {
  refresh(): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The switches a fresh "your switches" row starts from: the Neutral preset's. */
function neutralSwitches(): Record<string, boolean> {
  const v = SCORING_PRESETS.find((p) => p.id === 'neutral')!.values;
  return Object.fromEntries(CASE_SWITCHES.map((w) => [w.id, v[w.id] === true]));
}

interface CaseView {
  hidden: Set<string>; // fixed rows switched off
  custom: boolean; // show "your switches"
  switches: Record<string, boolean>;
}

export function mountCasesTab(root: HTMLElement, deps: CasesDeps): CasesApi {
  root.innerHTML = `<section class="tabpage casespane">
      <style>${GRID_CSS}</style>
      <div class="sysintro muted">Case studies: chosen diagrams compared under scoring setups, for presenting what the score does and why. Each row is a setup; each cell is the mean score over the datasets with a bar scaled to its row, and the sign between neighbours says greater, less or about equal. Tick “your switches” to add a row under any combination of the core switches. Scores come from the current theory. <code>npm run cases</code> writes each case out as a page.</div>
      <div class="caselist"></div>
    </section>`;
  const list = root.querySelector('.caselist') as HTMLElement;
  const views = new Map<string, CaseView>(CASES.map((c) => [c.id, { hidden: new Set(), custom: false, switches: neutralSwitches() }]));

  // results per (base cfg, case, setup): the fixed rows once, each switch combination once
  type Memo = { base: Config; fixed: Map<string, CaseResult>; custom: Map<string, CaseResult>; svgs: Map<string, Record<string, string>> };
  let memo: Memo | null = null;
  const store = (): Memo => {
    const base = deps.getBaseCfg();
    if (!memo || memo.base !== base) memo = { base, fixed: new Map(), custom: new Map(), svgs: new Map() };
    return memo;
  };
  const fixedResult = (c: CaseStudy): CaseResult => {
    const m = store();
    let r = m.fixed.get(c.id);
    if (!r) m.fixed.set(c.id, (r = evaluateCase(c, m.base)));
    return r;
  };
  const customResult = (c: CaseStudy, s: CaseSetup): CaseResult => {
    const m = store();
    const key = `${c.id}|${s.id}`;
    let r = m.custom.get(key);
    if (!r) m.custom.set(key, (r = evaluateCase({ ...c, setups: [s] }, m.base)));
    return r;
  };
  const svgsOf = (c: CaseStudy): Record<string, string> => {
    const m = store();
    let s = m.svgs.get(c.id);
    if (!s) m.svgs.set(c.id, (s = caseSvgs(c, m.base.seeds.data, m.base, 240)));
    return s;
  };

  function caseSection(c: CaseStudy): string {
    const v = views.get(c.id)!;
    const base = store().base;
    const r = fixedResult(c);
    const rows: CaseSetup[] = c.setups.filter((s) => !v.hidden.has(s.id));
    let merged = r;
    if (v.custom) {
      const s = switchSetup(v.switches);
      const rc = customResult(c, s);
      merged = { ...r, means: Object.fromEntries(c.figures.map((f) => [f.id, { ...r.means[f.id], ...rc.means[f.id] }])) };
      rows.push(s);
    }
    const rowBoxes = c.setups
      .map((s) => `<label title="${esc(s.help)}"><input type="checkbox" class="caserow" data-case="${esc(c.id)}" data-setup="${esc(s.id)}" ${v.hidden.has(s.id) ? '' : 'checked'}> ${esc(s.label)}</label>`)
      .join(' ');
    const switchBoxes = CASE_SWITCHES.map(
      (w) => `<label title="${esc(w.help)}"><input type="checkbox" class="caseswitch" data-case="${esc(c.id)}" data-switch="${esc(w.id)}" ${v.switches[w.id] ? 'checked' : ''} ${v.custom ? '' : 'disabled'}> ${esc(w.label)}</label>`,
    ).join(' ');
    const opens = c.figures
      .map((f) => `<button class="caseopen" data-case="${esc(c.id)}" data-fig="${esc(f.id)}" title="${esc(f.note)}">${esc(f.label)}${f.family ? ` (${f.family === 'spaced' ? 'well spaced' : 'log-spread'})` : ''}</button>`)
      .join(' ');
    const analysis = c.analysis
      ? `<details class="caseanalysis"><summary>Analysis (written ${esc(c.analysis.asOf)})</summary>${c.analysis.sections.map((s) => `<h4>${esc(s.heading)}</h4>${s.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}`).join('')}</details>`
      : '';
    return `<section class="casestudy" data-case="${esc(c.id)}">
      <h3>${esc(c.title)}</h3>
      <div class="casequestion">${esc(c.question)}</div>
      <div class="casecontrols muted"><span>Rows:</span> ${rowBoxes}
        <label><input type="checkbox" class="casecustom" data-case="${esc(c.id)}" ${v.custom ? 'checked' : ''}> <b>Your switches</b></label>
        <div class="caseswitches">${switchBoxes}</div></div>
      ${caseGridHtml(c, merged, svgsOf(c), base, rows)}
      ${analysis}
      <div class="sysbtns muted">Open in Sandbox: ${opens}</div>
    </section>`;
  }

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    list.innerHTML = CASES.map(caseSection).join('');
  }

  list.addEventListener('change', (ev) => {
    const el = ev.target as HTMLInputElement;
    const v = views.get(el.dataset.case ?? '');
    if (!v) return;
    if (el.classList.contains('caserow')) {
      if (el.checked) v.hidden.delete(el.dataset.setup!);
      else v.hidden.add(el.dataset.setup!);
    } else if (el.classList.contains('casecustom')) v.custom = el.checked;
    else if (el.classList.contains('caseswitch')) v.switches[el.dataset.switch!] = el.checked;
    else return;
    render();
  });
  list.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest('.caseopen') as HTMLElement | null;
    if (!b) return;
    const c = CASES.find((x) => x.id === b.dataset.case);
    const f = c?.figures.find((x) => x.id === b.dataset.fig);
    if (!c || !f) return;
    const seed = store().base.seeds.data;
    deps.openInSandbox(caseDrawing(c, f, seed, store().base).fig, seed);
  });
  render();
  return {
    refresh: () => {
      if (!root.hidden) render();
    },
  };
}
