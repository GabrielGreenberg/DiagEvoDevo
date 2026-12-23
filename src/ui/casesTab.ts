// src/ui/casesTab.ts
//
// The CASE STUDIES tab (core/cases): each case's figures, drawn on the same page so spacing and
// size compare at a glance, and its score table under each of the case's named setups — the
// display dataset term by term, the mean ± 95% over the case datasets, and what the
// meaningless-variation penalty charges. The case fixes its own setups, so the Scoring panel does
// not move these numbers; the theory does (they are recomputed from the current score). The same
// evaluation writes the stand-alone write-up (`npm run cases`).

import type { Config } from '../config';
import { CASES, caseView, evaluateCase, setupCfg, type CaseResult, type CaseStudy } from '../core/cases/cases';
import { seedToDataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { renderCanvas, type Viewport } from './canvas';

export interface CasesDeps {
  /** The base cfg cases are scored from (their setups overwrite every scoring option). */
  getBaseCfg(): Config;
  openInSandbox(f: Figure, dataSeed: number): void;
}

export interface CasesApi {
  refresh(): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f3 = (x: number): string => (Math.abs(x) < 5e-4 ? '0.000' : x.toFixed(3));
const signed = (x: number): string => (Math.abs(x) < 5e-4 ? '0.000' : `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`);

function caseHtml(c: CaseStudy, r: CaseResult): string {
  const figs = c.figures
    .map(
      (f) => `<div class="syscard casefig">
        <div class="syshead"><b>${esc(f.label)}</b></div>
        <canvas class="systhumb casethumb" data-case="${esc(c.id)}" data-fig="${esc(f.id)}"></canvas>
        <div class="sysnote muted">${esc(f.note)}</div>
        <div class="sysbtns"><button class="caseopen" data-case="${esc(c.id)}" data-fig="${esc(f.id)}">Open in Sandbox</button></div>
      </div>`,
    )
    .join('');
  const head = `<tr><th>Figure</th>${c.setups.map((s) => `<th class="num" title="${esc(s.help)}">${esc(s.label)}<br><span class="muted">dataset ${r.displaySeed}</span></th>`).join('')}${c.setups.map((s) => `<th class="num" title="${esc(s.help)}">${esc(s.label)}<br><span class="muted">mean of ${r.datasets.length}</span></th>`).join('')}</tr>`;
  const rows = c.figures
    .map((f) => {
      const disp = c.setups.map((s) => `<td class="num" data-setup="${esc(s.id)}">${f3(r.display[f.id]![s.id]!.total)}</td>`).join('');
      const mean = c.setups
        .map((s) => {
          const m = r.means[f.id]?.[s.id];
          return `<td class="num">${m ? `${f3(m.mean)} <span class="muted">± ${m.pm.toFixed(3)}</span>` : '…'}</td>`;
        })
        .join('');
      return `<tr data-fig="${esc(f.id)}"><td>${esc(f.label)}</td>${disp}${mean}</tr>`;
    })
    .join('');
  const breakdowns = c.setups
    .map((s) => {
      const keys = [...new Set(c.figures.flatMap((f) => r.display[f.id]![s.id]!.terms.filter((t) => Math.abs(t.value) >= 5e-4).map((t) => t.key)))];
      const label = new Map(c.figures.flatMap((f) => r.display[f.id]![s.id]!.terms.map((t) => [t.key, t.label] as const)));
      const termRows = keys
        .map((k) => `<tr><td>${esc(label.get(k) ?? k)}</td>${c.figures.map((f) => `<td class="num">${signed(r.display[f.id]![s.id]!.terms.find((t) => t.key === k)?.value ?? 0)}</td>`).join('')}</tr>`)
        .join('');
      const charged = c.figures.some((f) => r.display[f.id]![s.id]!.charged.length)
        ? `<div class="muted casecharged">Meaningless variation charged, costliest readings first:<ul>${c.figures
            .map((f) => `<li>${esc(f.label)}: ${r.display[f.id]![s.id]!.charged.slice(0, 4).map((x) => `${esc(x.label)} ${signed(-x.cost)}`).join(', ')}</li>`)
            .join('')}</ul></div>`
        : '';
      return `<div class="casesetup"><h4>${esc(s.label)}</h4><div class="muted">${esc(s.help)}</div>
        <table class="casetable"><tr><th>Term (dataset ${r.displaySeed})</th>${c.figures.map((f) => `<th class="num">${esc(f.label)}</th>`).join('')}</tr>${termRows}
        <tr class="casetotal"><td><b>Total</b></td>${c.figures.map((f) => `<td class="num"><b>${f3(r.display[f.id]![s.id]!.total)}</b></td>`).join('')}</tr></table>${charged}</div>`;
    })
    .join('');
  return `<section class="casestudy" data-case="${esc(c.id)}">
    <h3>${esc(c.title)}</h3>
    <div class="casequestion">${esc(c.question)}</div>
    <div class="casefigs">${figs}</div>
    <table class="casetable casescores">${head}${rows}</table>
    <div class="muted">± is the 95% interval of the mean over the datasets. Scores come from the current theory; each setup is fixed by the case, so the Scoring panel does not change them.</div>
    <div class="casesetups">${breakdowns}</div>
  </section>`;
}

export function mountCasesTab(root: HTMLElement, deps: CasesDeps): CasesApi {
  root.innerHTML = `<section class="tabpage casespane">
      <div class="sysintro muted">Case studies: fixed sets of figures compared under named scoring setups, for presenting what the score does and why. The figures and setups are fixed; the scores are recomputed from the current theory. <code>npm run cases</code> writes each one out as a document.</div>
      <div class="caselist"></div>
    </section>`;
  const list = root.querySelector('.caselist') as HTMLElement;
  let memo: { base: Config; results: Map<string, CaseResult> } | null = null;
  const results = (): Map<string, CaseResult> => {
    const base = deps.getBaseCfg();
    if (!memo || memo.base !== base) memo = { base, results: new Map(CASES.map((c) => [c.id, evaluateCase(c, base)])) };
    return memo.results;
  };
  const figureOf = (caseId: string, figId: string): { fig: Figure; seed: number; cfg: Config } | null => {
    const c = CASES.find((x) => x.id === caseId);
    const f = c?.figures.find((x) => x.id === figId);
    if (!c || !f) return null;
    const base = deps.getBaseCfg();
    const cfg = setupCfg(c.setups[0]!, base);
    const d = seedToDataSet(base.seeds.data, cfg);
    return { fig: f.build(d, cfg), seed: base.seeds.data, cfg };
  };

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    const rs = results();
    list.innerHTML = CASES.map((c) => caseHtml(c, rs.get(c.id)!)).join('');
    for (const cv of list.querySelectorAll<HTMLCanvasElement>('canvas.casethumb')) {
      const x = figureOf(cv.dataset.case!, cv.dataset.fig!);
      if (!x) continue;
      // every figure of a case on the same view, so spacing and size compare directly
      const c = CASES.find((k) => k.id === cv.dataset.case)!;
      const view: Viewport = caseView(c, seedToDataSet(x.seed, x.cfg), x.cfg);
      renderCanvas(cv, x.fig, view, { frame: frameFromConfig(x.cfg), page: x.cfg.pageBounds, pad: 6, lineWidth: 2 });
    }
  }

  list.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest('.caseopen') as HTMLElement | null;
    if (!b) return;
    const x = figureOf(b.dataset.case!, b.dataset.fig!);
    if (x) deps.openInSandbox(x.fig, x.seed);
  });
  render();
  return {
    refresh: () => {
      if (!root.hidden) render();
    },
  };
}
