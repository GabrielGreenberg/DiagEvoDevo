// src/ui/systemsTab.ts
//
// The SYSTEMS tab (design doc §"Systems tab"): a library of representational systems as cards, and
// the census built in — select cards, press "Compare across datasets", read the ranking, the
// readings that separate the baseline from most rivals, and the per-rival term gaps.
//
// Honesty rules (the Sandbox's): cards are DESCRIBED and the census SCORES under the pending
// scoring setup (the Scoring panel as it stands, including which readings are switched on), so a
// reading you have turned off never appears in a system, and a weight change shows up here at once.
// Descriptions are read off each system's figure by core/systems/extract — the same extractor that
// will read evolved figures — never hand-written.

import type { Config } from '../config';
import type { DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { censusSteps, defaultSeeds, distinctiveReadings, type CensusReport } from '../core/systems/census';
import { describeConstant, describeCorrespondence, readingList } from '../core/systems/describe';
import { extractParts, type ExtractedParts } from '../core/systems/extract';
import type { RepSystem } from '../core/systems/system';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import { mountDataSeedControl } from './dataSeedControl';
import type { SystemLibrary } from './systemLibrary';

export interface SystemsDeps {
  getCfg(): Config;
  /** Hand a card's figure to the Sandbox, with the data seed it was drawn for. */
  openInSandbox(f: Figure, dataSeed: number): void;
  library: SystemLibrary;
}

export interface SystemsApi {
  refresh(): void;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f3 = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`;

export function mountSystemsTab(root: HTMLElement, deps: SystemsDeps): SystemsApi {
  const lib = deps.library;
  let systems: readonly RepSystem[] = lib.all();
  const selected = new Set(systems.map((s) => s.id));
  lib.subscribe(() => {
    const before = new Set(systems.map((s) => s.id));
    systems = lib.all();
    for (const s of systems) if (!before.has(s.id)) selected.add(s.id); // new systems start ticked
    for (const id of [...selected]) if (!systems.some((s) => s.id === id)) selected.delete(id);
    parts.clear();
    render();
  });
  root.innerHTML = `
    <section class="syspane">
      <div class="sysintro muted">Each card is a representational system: which readings carry the data, and which are held still. It is read off the system's figure on the dataset chosen below, under the current scoring setup and readings. Systems you add from the Sandbox, Competition or Evolve tab appear after the built-in ones and are redrawn for each dataset by the solver. Tick the systems to compare, then run <b>Compare across datasets</b>.</div>
      <div class="sbxbar sysbar"></div>
      <div class="sysgrid"></div>
    </section>
    <aside class="sidepane">
      <div class="panel syscensus">
        <h3>Compare across datasets</h3>
        <div class="sysctl">
          <label>datasets <input class="seedinput sysn" type="number" min="1" max="1000" step="1"></label>
          <label>compare with <select class="sysbase"></select></label>
          <button class="primary sysrun">Run</button>
        </div>
        <div class="muted sysprogress"></div>
        <div class="sysresult"></div>
      </div>
    </aside>`;
  const grid = root.querySelector('.sysgrid') as HTMLElement;
  // the tab's OWN dataset for the cards (the census below runs over its own datasets)
  const dataCtl = mountDataSeedControl(root.querySelector('.sysbar') as HTMLElement, deps.getCfg().seeds.data, () => render());
  const nInput = root.querySelector('.sysn') as HTMLInputElement;
  const baseSel = root.querySelector('.sysbase') as HTMLSelectElement;
  const runBtn = root.querySelector('.sysrun') as HTMLButtonElement;
  const progress = root.querySelector('.sysprogress') as HTMLElement;
  const result = root.querySelector('.sysresult') as HTMLElement;
  nInput.value = String(deps.getCfg().systems.censusDatasets);

  // per-(system, data, cfg) description cache: re-extract only when the data or setup changes
  let cacheKey: { data: DataSet; cfg: Config } | null = null;
  const parts = new Map<string, { fig: Figure; parts: ExtractedParts }>();
  function describe(s: RepSystem): { fig: Figure; parts: ExtractedParts } {
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    if (!cacheKey || cacheKey.data !== data || cacheKey.cfg !== cfg) {
      parts.clear();
      cacheKey = { data, cfg };
    }
    let p = parts.get(s.id);
    if (!p) {
      const fig = s.realize(data, cfg);
      p = { fig, parts: extractParts(fig, data, cfg) };
      parts.set(s.id, p);
    }
    return p;
  }

  function renderBaseOptions(): void {
    const keep = baseSel.value || 'bars';
    baseSel.innerHTML = systems.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    baseSel.value = systems.some((s) => s.id === keep) ? keep : systems[0]!.id;
  }

  function renderCards(): void {
    const cfg = deps.getCfg();
    renderBaseOptions();
    grid.innerHTML = systems
      .map((s) => {
        const { parts: p } = describe(s);
        const corr = p.correspondences.map((c) => `<li>${esc(describeCorrespondence(c, cfg))}</li>`).join('');
        const cons = p.constants.map((c) => `<li>${esc(describeConstant(c, cfg))}</li>`).join('');
        return `<div class="syscard" data-id="${s.id}">
          <div class="syshead"><label><input type="checkbox" class="syspick" data-id="${s.id}" ${selected.has(s.id) ? 'checked' : ''}> <b>${esc(s.name)}</b></label>${lib.isUser(s.id) ? ' <span class="systag">yours</span>' : ''}
            <span class="systotal muted">score ${p.breakdown.total.toFixed(3)}</span></div>
          <canvas class="systhumb" data-id="${s.id}"></canvas>
          <div class="sysnote muted">${esc(s.note)}</div>
          <div class="syslbl">Carries</div><ul class="syslist">${corr || '<li class="muted">nothing above the carrying threshold</li>'}</ul>
          <div class="syslbl">Held still</div><ul class="syslist">${cons || '<li class="muted">nothing</li>'}</ul>
          ${(() => {
            // split what varies without carrying into what the system FORCES to vary (entailed,
            // e.g. a bar's midpoint height) and genuinely free variation (what idealizing freezes)
            const ent = new Set(s.entailed);
            const forced = p.free.filter((id) => ent.has(id));
            const loose = p.free.filter((id) => !ent.has(id));
            return (
              (forced.length ? `<div class="sysfree muted" title="readings that vary only because the system makes them vary">varies because the system makes it: ${esc(readingList(forced, cfg))}</div>` : '') +
              (loose.length ? `<div class="sysfree muted" title="readings that vary visibly but carry nothing: what idealizing would hold still">varies but carries nothing: ${esc(readingList(loose, cfg))}</div>` : '')
            );
          })()}
          <div class="sysbtns"><button class="sysopen" data-id="${s.id}">Open in Sandbox</button>${lib.isUser(s.id) ? `<button class="sysremove" data-id="${s.id}" title="Remove this system from your library">Remove</button>` : ''}</div>
        </div>`;
      })
      .join('');
    for (const c of grid.querySelectorAll<HTMLCanvasElement>('canvas.systhumb')) {
      const s = systems.find((x) => x.id === c.dataset.id)!;
      const fig = describe(s).fig;
      // frame the figure and the origin (not the whole page: most systems use one quadrant)
      const frame = frameFromConfig(cfg);
      const b = figureBounds(fig, frame);
      const m = 0.08 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      const view: Viewport = { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
      renderCanvas(c, fig, view, { frame, page: cfg.pageBounds, pad: 6, lineWidth: 2 });
    }
  }

  grid.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement;
    if (!box.classList.contains('syspick')) return;
    if (box.checked) selected.add(box.dataset.id!);
    else selected.delete(box.dataset.id!);
  });
  grid.addEventListener('click', (e) => {
    const rm = (e.target as HTMLElement).closest('.sysremove') as HTMLElement | null;
    if (rm) {
      lib.remove(rm.dataset.id!);
      return;
    }
    const btn = (e.target as HTMLElement).closest('.sysopen') as HTMLElement | null;
    if (!btn) return;
    const s = systems.find((x) => x.id === btn.dataset.id);
    if (s) deps.openInSandbox(describe(s).fig, dataCtl.data().seed);
  });

  // ── census, run in slices so the page stays responsive ──────────────────────────
  let runToken = 0;
  runBtn.addEventListener('click', () => {
    const chosen = systems.filter((s) => selected.has(s.id));
    const baselineId = baseSel.value;
    if (!chosen.some((s) => s.id === baselineId)) {
      progress.textContent = 'Tick the system you are comparing with, too.';
      return;
    }
    if (chosen.length < 2) {
      progress.textContent = 'Tick at least two systems.';
      return;
    }
    const n = Math.max(1, Math.min(1000, Math.round(Number(nInput.value) || 1)));
    const token = ++runToken;
    const it = censusSteps({ systems: chosen, baselineId, dataSeeds: defaultSeeds(n), cfg: deps.getCfg() });
    runBtn.disabled = true;
    result.innerHTML = '';
    const tick = (): void => {
      if (token !== runToken) return;
      const t0 = Date.now();
      for (;;) {
        const r = it.next();
        if (r.done) {
          runBtn.disabled = false;
          progress.textContent = `${n} datasets, compared with ${chosen.find((s) => s.id === baselineId)!.name}.`;
          result.innerHTML = renderReport(r.value);
          return;
        }
        progress.textContent = `dataset ${r.value.done} of ${r.value.total}…`;
        if (Date.now() - t0 > 30) break;
      }
      setTimeout(tick, 0);
    };
    tick();
  });


  function render(): void {
    if (!root.isConnected || root.hidden) return;
    renderCards();
  }
  render();
  return { refresh: render };
}

/** The census report as HTML tables (pure: tests call it directly). */
export function renderReport(rep: CensusReport): string {
  const ranking = rep.ranking
    .map(
      (r) =>
        `<tr${r.systemId === rep.baselineId ? ' class="sysbaseline"' : ''}><td>${esc(r.name)}</td><td class="num">${r.mean.toFixed(3)}</td><td class="num">±${r.sd.toFixed(3)}</td><td class="num">${(100 * r.winRate).toFixed(0)}%</td></tr>`,
    )
    .join('');
  const distinct = distinctiveReadings(rep)
    .slice(0, 12)
    .map((d) => `<tr><td>${esc(d.label)}</td><td class="num">${d.rivals}/${rep.separation.length}</td><td class="num">${f3(d.meanGap)}</td></tr>`)
    .join('');
  const keys = [...new Set(rep.separation.flatMap((s) => s.terms.map((t) => t.key)))];
  const labels = new Map(rep.separation.flatMap((s) => s.terms.map((t) => [t.key, t.label] as const)));
  const cell = (x: number): string => `<td class="num ${x > 5e-4 ? 'pos' : x < -5e-4 ? 'neg' : ''}">${f3(x)}</td>`;
  const gaps = rep.separation
    .map((s) => `<tr><td>${esc(s.name)}</td>${cell(s.totalGap)}${keys.map((k) => cell(s.terms.find((t) => t.key === k)?.gap ?? 0)).join('')}</tr>`)
    .join('');
  return `
    <h4>Ranking</h4>
    <table class="sbxterms"><thead><tr><th></th><th>mean score</th><th>spread</th><th>wins</th></tr></thead><tbody>${ranking}</tbody></table>
    <h4>Readings that set it apart</h4>
    <div class="muted sysnote2">Readings the compared system uses much better (by at least 0.1 in quality) than most rivals.</div>
    <table class="sbxterms"><thead><tr><th></th><th>rivals beaten</th><th>mean gap</th></tr></thead><tbody>${distinct || '<tr><td class="muted">none</td></tr>'}</tbody></table>
    <h4>Where the score gap comes from</h4>
    <div class="muted sysnote2">Average of (compared system − rival) per term. Positive means the compared system gains there. Each row adds up to its total.</div>
    <div class="syswide"><table class="sbxterms"><thead><tr><th></th><th>total</th>${keys.map((k) => `<th>${esc(labels.get(k) ?? k)}</th>`).join('')}</tr></thead><tbody>${gaps}</tbody></table></div>`;
}
