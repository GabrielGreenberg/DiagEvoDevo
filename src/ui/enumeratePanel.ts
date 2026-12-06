// src/ui/enumeratePanel.ts
//
// "Every complete system" on the Systems tab: the enumeration (core/systems/enumerate.ts) built in.
// It counts the complete systems over the readings switched on RIGHT NOW, shows the results of the
// full run bundled with the app (`npm run enumerate`) when it was made for the same readings, and
// otherwise runs an even sample of the plan here, in slices. Results are ordered by their score on
// the dataset each was drawn for under the CURRENT scoring setup, so toggling a factor reorders
// them; "Add to Systems" puts one in the library, where the score database averages it across
// datasets alongside every other system.

import type { Config } from '../config';
import { seedToDataSet, type DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { carriers } from '../core/measurements/registry';
import { scoreExact } from '../core/score';
import {
  compactReport,
  enumerateSteps,
  enumerationPlan,
  foundDefinition,
  type EnumerationPlan,
  type EnumerationReport,
  type FoundSystem,
} from '../core/systems/enumerate';
import { isEnumerationReport, loadEnumeration, saveEnumeration } from '../persistence/enumeration';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import type { SystemLibrary } from './systemLibrary';

export interface EnumerateDeps {
  getData(): DataSet;
  getCfg(): Config;
  library: SystemLibrary;
  openInSandbox(f: Figure): void;
}

export interface EnumerateApi {
  refresh(): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sameReadings = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export function mountEnumeratePanel(root: HTMLElement, deps: EnumerateDeps): EnumerateApi {
  root.innerHTML = `
    <h3>Every complete system</h3>
    <div class="muted sysenuminfo"></div>
    <div class="muted sysenumsrc"></div>
    <div class="sysctl">
      <label>try <input class="seedinput sysenumn" type="number" min="1" step="1"> of them</label>
      <button class="sysenumrun">Run here</button>
      <button class="sysenumstop" disabled>Stop</button>
      <span class="muted sysenumprog"></span>
    </div>
    <div class="muted sysnote2">A complete system fixes four independent readings per segment: each is held still, carries label order, or carries the values. Each one is drawn by the solver from a random start and kept if it can be drawn exactly. Ordered by score on the dataset it was drawn for, under the current scoring setup. Add one to put it in the library, where the score database averages it across datasets.</div>
    <div class="sysenumbtns"><button class="sysenumaddtop">Add the top 10 to Systems</button></div>
    <div class="sysenumgrid"></div>`;
  const info = root.querySelector('.sysenuminfo') as HTMLElement;
  const src = root.querySelector('.sysenumsrc') as HTMLElement;
  const nInput = root.querySelector('.sysenumn') as HTMLInputElement;
  const runBtn = root.querySelector('.sysenumrun') as HTMLButtonElement;
  const stopBtn = root.querySelector('.sysenumstop') as HTMLButtonElement;
  const prog = root.querySelector('.sysenumprog') as HTMLElement;
  const addTop = root.querySelector('.sysenumaddtop') as HTMLButtonElement;
  const grid = root.querySelector('.sysenumgrid') as HTMLElement;

  let bundled: EnumerationReport | null = null;
  let bundledState: 'loading' | 'ready' | 'none' = 'loading';
  void import('../core/systems/enumerated.json')
    .then((m: { default: unknown }) => {
      bundled = isEnumerationReport(m.default) ? m.default : null;
      bundledState = bundled ? 'ready' : 'none';
      refresh();
    })
    .catch(() => {
      bundledState = 'none';
      refresh();
    });
  let mine = loadEnumeration();

  // the plan depends only on which readings are on: memoize on that
  let planMemo: { ids: string; plan: EnumerationPlan } | null = null;
  const planNow = (): EnumerationPlan => {
    const cfg = deps.getCfg();
    const ids = carriers(cfg).map((c) => c.id).join() + JSON.stringify(cfg.pageBounds);
    if (!planMemo || planMemo.ids !== ids) planMemo = { ids, plan: enumerationPlan(cfg) };
    return planMemo.plan;
  };

  /** The report to show: your own run if it matches the readings on, else the bundled full run. */
  const current = (): EnumerationReport | null => {
    const ids = planNow().readings.map((c) => c.id);
    if (mine && sameReadings(mine.readings, ids)) return mine;
    if (bundled && sameReadings(bundled.readings, ids)) return bundled;
    return null;
  };

  // scores under the current setup, memoized per (report, cfg)
  let scoreMemo: { rep: EnumerationReport; cfg: Config; rows: { f: FoundSystem; total: number }[] } | null = null;
  const ordered = (rep: EnumerationReport): { f: FoundSystem; total: number }[] => {
    const cfg = deps.getCfg();
    if (!scoreMemo || scoreMemo.rep !== rep || scoreMemo.cfg !== cfg) {
      const data = seedToDataSet(rep.dataSeed);
      const rows = rep.systems.map((f) => ({ f, total: scoreExact(Float64Array.from(f.figure), data, cfg).total }));
      rows.sort((a, b) => b.total - a.total);
      scoreMemo = { rep, cfg, rows };
    }
    return scoreMemo.rows;
  };

  let running: { token: number } | null = null;
  let token = 0;

  function refresh(): void {
    if (!root.isConnected) return;
    const cfg = deps.getCfg();
    const plan = planNow();
    info.textContent = `Your ${plan.readings.length} switched-on readings give ${plan.sets.length.toLocaleString()} independent sets of four and ${plan.specCount.toLocaleString()} complete systems to try (about ${Math.max(1, Math.round((plan.specCount * cfg.systems.enumerate.secondsPerSpec) / 60)).toLocaleString()} minutes on one core).`;
    if (!nInput.value) nInput.value = String(Math.min(plan.specCount, cfg.systems.enumerate.sample));
    nInput.max = String(plan.specCount);
    runBtn.disabled = !!running || plan.specCount === 0;
    stopBtn.disabled = !running;
    const rep = current();
    if (running) {
      /* the progress line says it all */
    } else if (!rep)
      src.textContent =
        bundledState === 'loading'
          ? 'Loading the full run…'
          : 'No run yet for the readings you have on (the full run bundled with the app used a different set). Run a sample here.';
    else
      src.textContent = `${rep === mine ? 'Your run' : 'The full run'}: ${rep.specsTried.toLocaleString()} of ${rep.specCount.toLocaleString()} tried, ${rep.feasible.toLocaleString()} drawable exactly, ${rep.systems.length.toLocaleString()} distinct systems kept${rep.systems.length >= cfg.systems.enumerate.keep ? ' (the best on the reference dataset)' : ''}.`;
    addTop.disabled = !rep;
    renderGrid(rep);
  }

  function renderGrid(rep: EnumerationReport | null): void {
    if (!rep) {
      grid.innerHTML = '';
      return;
    }
    const cfg = deps.getCfg();
    const rows = ordered(rep).slice(0, cfg.systems.enumerate.show);
    grid.innerHTML = rows
      .map(({ f, total }, i) => {
        const id = foundDefinition(f, rep, cfg, 0).id;
        const have = deps.library.isUser(id);
        return `<div class="sysenumtile" data-key="${esc(f.key)}">
          <canvas class="sysenumthumb" data-i="${i}"></canvas>
          <div class="sysenumlbl">${i + 1}. ${esc(f.label)}</div>
          <div class="muted">score ${total.toFixed(3)} · ${f.specs} spec${f.specs === 1 ? '' : 's'}</div>
          <div class="sysbtns"><button class="sysenumadd" data-i="${i}" ${have ? 'disabled' : ''}>${have ? 'Added ✓' : 'Add to Systems'}</button><button class="sysenumopen" data-i="${i}">Sandbox</button></div>
        </div>`;
      })
      .join('');
    const frame = frameFromConfig(cfg);
    for (const c of grid.querySelectorAll<HTMLCanvasElement>('canvas.sysenumthumb')) {
      const fig = Float64Array.from(rows[Number(c.dataset.i)]!.f.figure);
      const b = figureBounds(fig, frame);
      const m = 0.08 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      const view: Viewport = { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
      renderCanvas(c, fig, view, { frame, page: cfg.pageBounds, pad: 6, lineWidth: 2 });
    }
  }

  const rowAt = (i: number): { rep: EnumerationReport; f: FoundSystem } | null => {
    const rep = current();
    const row = rep ? ordered(rep)[i] : undefined;
    return rep && row ? { rep, f: row.f } : null;
  };

  grid.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    const add = el.closest('.sysenumadd') as HTMLButtonElement | null;
    const open = el.closest('.sysenumopen') as HTMLElement | null;
    const r = rowAt(Number((add ?? open)?.dataset.i));
    if (!r) return;
    if (add) deps.library.add(foundDefinition(r.f, r.rep, deps.getCfg()));
    else if (open) deps.openInSandbox(Float64Array.from(r.f.figure));
  });

  addTop.addEventListener('click', () => {
    const rep = current();
    if (!rep) return;
    for (const { f } of ordered(rep).slice(0, 10)) deps.library.add(foundDefinition(f, rep, deps.getCfg()));
  });

  runBtn.addEventListener('click', () => {
    const cfg = deps.getCfg();
    const plan = planNow();
    const n = Math.max(1, Math.min(plan.specCount, Math.round(Number(nInput.value) || 1)));
    // an EVEN sample of the plan: every k-th spec, so all reading sets are represented
    const of = Math.max(1, Math.floor(plan.specCount / n));
    const data = deps.getData();
    const it = enumerateSteps(cfg, data, { shard: 0, of, limit: n });
    const me = { token: ++token };
    running = me;
    refresh();
    const t0 = Date.now();
    const tick = (): void => {
      if (running !== me) return;
      const s0 = Date.now();
      for (;;) {
        const r = it.next();
        if (r.done) {
          mine = compactReport(r.value, cfg.systems.enumerate.keep);
          saveEnumeration(mine);
          running = null;
          prog.textContent = `Finished in ${Math.round((Date.now() - t0) / 1000)} s.`;
          refresh();
          return;
        }
        const el = (Date.now() - t0) / 1000;
        prog.textContent = `${r.value.done} of ${r.value.total} · about ${Math.round((el / r.value.done) * (r.value.total - r.value.done))} s left`;
        if (Date.now() - s0 > 30) break;
      }
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  });

  stopBtn.addEventListener('click', () => {
    running = null;
    prog.textContent = 'Stopped (nothing kept from a stopped run).';
    refresh();
  });

  // (the Systems tab refreshes this panel when the library or the setup changes)
  refresh();
  return { refresh };
}
