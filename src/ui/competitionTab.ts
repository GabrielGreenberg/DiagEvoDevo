// src/ui/competitionTab.ts
//
// The COMPETITION tab (design doc §"Competition tab"): run many evolutions in the background, show
// them as a grid ordered by score, keep only the top N. Each competitor is one single-trajectory
// evolution from its own figure seed, on the app's current dataset, under the PENDING scoring setup
// (the Scoring panel as it stands). Competitors run in a pool of Web Workers so the page stays
// responsive; where Workers are unavailable (tests, old browsers) the same generator runs inline in
// short slices. The kept grid is persisted (persistence/competition) and resumes after a reload.
//
// Comparability rule: a competition is stamped with its dataset and a signature of its scoring
// setup. Starting under a different dataset or setup begins a NEW competition (the grid says so) —
// totals scored under different objectives are never ranked against each other.

import type { Config } from '../config';
import { seedToDataSet, type DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { competitorSteps, TopN, type CompetitorJob, type CompetitorUpdate } from '../optim/competition';
import { loadCompetition, saveCompetition, clearCompetition, type CompetitionRecord } from '../persistence/competition';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import { extractParts } from '../core/systems/extract';
import { defineSystem, systemFromDefinition, systemKey, systemLabel } from '../core/systems/define';
import { getSystem } from '../core/systems/builtins';
import { censusSteps, defaultSeeds } from '../core/systems/census';
import type { RepSystem } from '../core/systems/system';
import { renderReport } from './systemsTab';
import type { SystemLibrary } from './systemLibrary';
import { mountDataSeedControl } from './dataSeedControl';
import type { CompetitionEntry } from '../optim/competition';

export interface CompetitionDeps {
  getCfg(): Config;
  /** Hand a kept figure to the Sandbox, with the data seed it competed on. */
  openInSandbox(f: Figure, dataSeed: number): void;
  /** The shared system library ("Add to Systems"). */
  library: SystemLibrary;
}

export interface CompetitionApi {
  refresh(): void;
  /** Stop every running competitor (tab teardown, tests). */
  stop(): void;
}

/** A runner executes one competitor at a time. */
interface Runner {
  run(job: CompetitorJob, every: number, onUpdate: (u: CompetitorUpdate) => void, onDone: (u: CompetitorUpdate) => void): void;
  stop(): void;
}

function workerRunner(): Runner | null {
  if (typeof Worker === 'undefined') return null;
  let w: Worker | null = null;
  try {
    w = new Worker(new URL('../optim/competition.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  let handlers: { up: (u: CompetitorUpdate) => void; done: (u: CompetitorUpdate) => void } | null = null;
  w.onmessage = (ev: MessageEvent<{ type: 'update' | 'done'; update: CompetitorUpdate }>): void => {
    if (!handlers) return;
    if (ev.data.type === 'update') handlers.up(ev.data.update);
    else {
      const h = handlers;
      handlers = null;
      h.done(ev.data.update);
    }
  };
  return {
    run(job, every, up, done) {
      handlers = { up, done };
      w!.postMessage({ type: 'run', job, every });
    },
    stop() {
      handlers = null;
      w!.postMessage({ type: 'stop' });
    },
  };
}

function inlineRunner(): Runner {
  let token = 0;
  return {
    run(job, every, up, done) {
      const my = ++token;
      const it = competitorSteps(job, every);
      const slice = (): void => {
        if (my !== token) return;
        const t0 = Date.now();
        for (;;) {
          const r = it.next();
          if (r.done) {
            done(r.value);
            return;
          }
          up(r.value);
          if (Date.now() - t0 > 25) break;
        }
        setTimeout(slice, 0);
      };
      setTimeout(slice, 0);
    },
    stop() {
      token++;
    },
  };
}

/** Deterministic short signature of a config (djb2 over its JSON). */
export function cfgSignature(cfg: Config): string {
  const s = JSON.stringify(cfg);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function mountCompetitionTab(root: HTMLElement, deps: CompetitionDeps): CompetitionApi {
  const hc = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  root.innerHTML = `
    <section class="cmppane">
      <div class="cmpbar">
        <span class="cmpdata"></span>
        <label>competitors <input class="seedinput cmpruns" type="number" min="1" max="10000" step="1" value="100"></label>
        <label>keep top <input class="seedinput cmpkeep" type="number" min="1" max="500" step="1" value="25"></label>
        <label>steps each <input class="seedinput stepsinput cmpsteps" type="number" min="10" max="100000" step="10"></label>
        <label>in parallel <input class="seedinput cmppar" type="number" min="1" max="32" step="1" value="${Math.max(1, Math.min(4, hc - 1))}"></label>
        <button class="primary cmpstart">Start</button>
        <button class="cmpstop" disabled>Stop</button>
        <button class="cmpclear">Clear</button>
      </div>
      <div class="muted cmpstatus"></div>
      <div class="cmpbar cmpsysbar">
        <label title="Put the kept figures that share a representational system together"><input type="checkbox" class="cmpgroupby"> group by system</label>
        <span class="spacer"></span>
        <label>datasets <input class="seedinput cmpcensusn" type="number" min="1" max="500" step="1" value="20"></label>
        <button class="cmpcompare" title="Take the best figure of each system among the kept ones, redraw each system for many datasets, and compare them with the bar chart">Compare the winners' systems across datasets</button>
      </div>
      <div class="cmpgrid"></div>
      <div class="cmpreport"></div>
    </section>`;
  const q = <T extends HTMLElement>(s: string): T => root.querySelector(s) as T;
  const runsIn = q<HTMLInputElement>('.cmpruns');
  const keepIn = q<HTMLInputElement>('.cmpkeep');
  const stepsIn = q<HTMLInputElement>('.cmpsteps');
  const parIn = q<HTMLInputElement>('.cmppar');
  const startBtn = q<HTMLButtonElement>('.cmpstart');
  const stopBtn = q<HTMLButtonElement>('.cmpstop');
  const clearBtn = q<HTMLButtonElement>('.cmpclear');
  const status = q<HTMLElement>('.cmpstatus');
  const grid = q<HTMLElement>('.cmpgrid');
  const groupBox = q<HTMLInputElement>('.cmpgroupby');
  const censusN = q<HTMLInputElement>('.cmpcensusn');
  const compareBtn = q<HTMLButtonElement>('.cmpcompare');
  const report = q<HTMLElement>('.cmpreport');
  // the tab's own step budget (independent of the Evolve tab's max steps)
  stepsIn.value = String(Math.min(deps.getCfg().converge.maxSteps, 2000));

  let record: CompetitionRecord | null = loadCompetition();
  // the tab's OWN dataset: starts on the stored competition's data, so its results stay in view;
  // a Start on a different seed begins a new competition (the record is per dataset)
  const dataCtl = mountDataSeedControl(q<HTMLElement>('.cmpdata'), record?.dataSeed ?? deps.getCfg().seeds.data, () => renderNow());
  // each kept figure is read on the data it competed on, never on whatever the field shows now
  const dataFor = (seed: number): DataSet => (seed === dataCtl.data().seed ? dataCtl.data() : seedToDataSet(seed));
  if (record) keepIn.value = String(record.keep);
  let top = new TopN(record?.keep ?? 25, record?.entries ?? []);
  const live = new Map<number, CompetitorUpdate>(); // running competitors by job id
  let runners: Runner[] = [];
  let running = false;
  let target = 0; // competitors this Start asked for
  let launched = 0;
  let jobId = 0;
  let newNote = ''; // shown while a competition that REPLACED an older one is running
  let renderTimer: ReturnType<typeof setTimeout> | null = null;
  let endNote = ''; // why the last run ended ('Finished.'/'Stopped.'); kept until the next Start

  const ints = (el: HTMLInputElement, lo: number, hi: number, dflt: number): number =>
    Math.max(lo, Math.min(hi, Math.round(Number(el.value)) || dflt));

  function persist(): void {
    if (record) {
      record.entries = [...top.entries()];
      saveCompetition(record);
    }
  }

  function startNext(r: Runner): void {
    if (!running || !record || launched >= target) {
      if (running && live.size === 0) finish('done');
      return;
    }
    launched++;
    const job: CompetitorJob = {
      id: jobId++,
      figureSeed: record.nextSeed++,
      dataSeed: record.dataSeed,
      maxSteps: ints(stepsIn, 10, 100000, 2000),
      cfg: deps.getCfg(),
    };
    live.set(job.id, { id: job.id, figureSeed: job.figureSeed, dataSeed: job.dataSeed, steps: 0, total: NaN, figure: [], done: false });
    r.run(
      job,
      50,
      (u) => {
        live.set(u.id, u);
        scheduleRender();
      },
      (u) => {
        live.delete(u.id);
        if (record) {
          record.finished++;
          top.offer({ figureSeed: u.figureSeed, dataSeed: u.dataSeed, total: u.total, steps: u.steps, figure: u.figure });
          persist();
        }
        scheduleRender();
        startNext(r);
      },
    );
  }

  function finish(why: 'done' | 'stopped'): void {
    running = false;
    for (const r of runners) r.stop();
    runners = [];
    live.clear();
    startBtn.disabled = false;
    stopBtn.disabled = true;
    persist();
    if (renderTimer !== null) {
      clearTimeout(renderTimer);
      renderTimer = null;
    }
    endNote = why === 'stopped' ? 'Stopped.' : 'Finished.';
    renderNow();
  }

  startBtn.addEventListener('click', () => {
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    const sig = cfgSignature(cfg);
    const keep = ints(keepIn, 1, 500, 25);
    newNote = '';
    endNote = '';
    if (!record || record.dataSeed !== data.seed || record.signature !== sig) {
      if (record && record.entries.length) newNote = 'The dataset or scoring setup changed, so this is a new competition.';
      record = { dataSeed: data.seed, signature: sig, keep, nextSeed: 1, finished: 0, entries: [] };
      top = new TopN(keep);
    } else if (record.keep !== keep) {
      record.keep = keep;
      top = new TopN(keep, top.entries());
    }
    target = ints(runsIn, 1, 10000, 100);
    launched = 0;
    running = true;
    startBtn.disabled = true;
    stopBtn.disabled = false;
    const par = ints(parIn, 1, 32, 1);
    runners = Array.from({ length: par }, () => workerRunner() ?? inlineRunner());
    for (const r of runners) startNext(r);
    persist();
    renderNow();
  });
  stopBtn.addEventListener('click', () => finish('stopped'));
  clearBtn.addEventListener('click', () => {
    if (running) finish('stopped');
    clearCompetition();
    record = null;
    endNote = '';
    top = new TopN(ints(keepIn, 1, 500, 25));
    renderNow('Cleared.');
  });
  groupBox.addEventListener('change', () => renderNow());
  grid.addEventListener('click', (e) => {
    const add = (e.target as HTMLElement).closest('.cmpaddsys') as HTMLElement | null;
    if (add) {
      const kept = top.entries()[Number(add.dataset.rank)];
      if (!kept) return;
      const def = defineSystem(Float64Array.from(kept.figure), dataFor(kept.dataSeed), deps.getCfg(), '', `Competition winner #${Number(add.dataset.rank) + 1}, seed ${kept.figureSeed}, data ${kept.dataSeed}.`);
      deps.library.add(def);
      add.textContent = 'Added ✓';
      (add as HTMLButtonElement).disabled = true;
      return;
    }
    const btn = (e.target as HTMLElement).closest('.cmpopen') as HTMLElement | null;
    if (!btn) return;
    const kept = top.entries()[Number(btn.dataset.rank)];
    if (kept) deps.openInSandbox(Float64Array.from(kept.figure), kept.dataSeed);
  });

  function scheduleRender(): void {
    if (renderTimer !== null) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      renderNow();
    }, 300);
  }

  // Each kept figure's system, read under the pending scoring setup (cached per entry and setup).
  let sysCfg: Config | null = null;
  let sysCache = new WeakMap<CompetitionEntry, { key: string; label: string }>();
  function sysOf(e: CompetitionEntry): { key: string; label: string } {
    const cfg = deps.getCfg();
    if (cfg !== sysCfg) {
      sysCfg = cfg;
      sysCache = new WeakMap();
    }
    let v = sysCache.get(e);
    if (!v) {
      const p = extractParts(Float64Array.from(e.figure), dataFor(e.dataSeed), cfg);
      v = { key: systemKey(p), label: systemLabel(p, cfg) };
      sysCache.set(e, v);
    }
    return v;
  }
  const escHtml = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** Groups of kept entries sharing a system, best group first (each group best-first). */
  function groups(kept: readonly CompetitionEntry[]): { key: string; label: string; items: { e: CompetitionEntry; rank: number }[] }[] {
    const m = new Map<string, { key: string; label: string; items: { e: CompetitionEntry; rank: number }[] }>();
    kept.forEach((e, rank) => {
      const s = sysOf(e);
      let g = m.get(s.key);
      if (!g) m.set(s.key, (g = { key: s.key, label: s.label, items: [] }));
      g.items.push({ e, rank });
    });
    return [...m.values()];
  }

  function tile(cls: string, head: string, sub: string, action: string): string {
    return `<div class="cmptile ${cls}"><canvas class="cmpthumb"></canvas><div class="cmphead">${head}</div><div class="muted cmpsub">${sub}</div>${action}</div>`;
  }

  function renderNow(msg?: string): void {
    if (!root.isConnected || root.hidden) return;
    const kept = top.entries();
    const runningList = [...live.values()];
    const done = record?.finished ?? 0;
    const lines: string[] = [];
    if (msg) lines.push(msg);
    else if (!running && endNote) lines.push(endNote);
    if (record) {
      lines.push(
        `${done} finished${running ? `, ${runningList.length} running, ${Math.max(0, target - launched)} waiting` : ''}. Keeping the top ${record.keep} on dataset ${record.dataSeed}.`,
      );
      if (record.signature !== cfgSignature(deps.getCfg()))
        lines.push('The scoring setup has changed since this competition ran; Start will begin a new one.');
    } else if (!msg) lines.push('No competition yet. Start runs the competitors on the current dataset under the current scoring setup.');
    if (newNote) lines.unshift(newNote);
    status.textContent = lines.join(' ');
    const figs: number[][] = [];
    const keptTile = (e: CompetitionEntry, i: number): string => {
      figs.push(e.figure);
      return tile(
        '',
        `<b>#${i + 1}</b> <span class="cmpscore">${e.total.toFixed(3)}</span>`,
        `seed ${e.figureSeed} · ${e.steps} steps<br><span class="cmpsys">${escHtml(sysOf(e).label)}</span>`,
        `<div class="cmpbtns"><button class="cmpopen" data-rank="${i}">Open in Sandbox</button><button class="cmpaddsys" data-rank="${i}" title="Save this figure's system to your library (Systems tab)">Add to Systems</button></div>`,
      );
    };
    const keptHtml = groupBox.checked
      ? groups(kept)
          .map(
            (g) =>
              `<div class="cmpgroup"><b>${escHtml(g.label)}</b> <span class="muted">${g.items.length} figure${g.items.length === 1 ? '' : 's'}, best ${g.items[0]!.e.total.toFixed(3)}</span></div>` +
              g.items.map(({ e, rank }) => keptTile(e, rank)).join(''),
          )
          .join('')
      : kept.map((e, i) => keptTile(e, i)).join('');
    const html = [
      keptHtml,
      ...runningList.map((u) => {
        figs.push(u.figure);
        return tile(
          'running',
          `running <span class="cmpscore">${Number.isFinite(u.total) ? u.total.toFixed(3) : '…'}</span>`,
          `seed ${u.figureSeed} · step ${u.steps}`,
          '',
        );
      }),
    ].join('');
    grid.innerHTML = html;
    const cfg = deps.getCfg();
    const frame = frameFromConfig(cfg);
    grid.querySelectorAll<HTMLCanvasElement>('canvas.cmpthumb').forEach((c, i) => {
      const f = figs[i];
      if (!f || f.length !== 48) return;
      const fig = Float64Array.from(f);
      const b = figureBounds(fig, frame);
      const m = 0.08 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      const view: Viewport = { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
      renderCanvas(c, fig, view, { frame, pad: 4, lineWidth: 2 });
    });
  }

  // ── compare the winners' systems across datasets ─────────────────────────────────
  let compareToken = 0;
  compareBtn.addEventListener('click', () => {
    const kept = top.entries();
    if (!kept.length) {
      report.innerHTML = '<div class="muted">Run a competition first.</div>';
      return;
    }
    const token = ++compareToken;
    const cfg = deps.getCfg();
    const n = Math.max(1, Math.min(500, Math.round(Number(censusN.value) || 20)));
    const gs = groups(kept).slice(0, 8);
    compareBtn.disabled = true;
    report.innerHTML = '<div class="muted">Reading each winner\'s system…</div>';
    // define the systems one per tick (each runs the solver), then the census in slices
    const systems: RepSystem[] = [getSystem('bars')!];
    let k = 0;
    const defineNext = (): void => {
      if (token !== compareToken) return;
      if (k < gs.length) {
        const g = gs[k]!;
        const best = g.items[0]!;
        const def = defineSystem(Float64Array.from(best.e.figure), dataFor(best.e.dataSeed), cfg, `#${best.rank + 1}: ${g.label}`);
        systems.push({ ...systemFromDefinition(def), id: `winner-${k}` });
        k++;
        report.innerHTML = `<div class="muted">Reading each winner's system… ${k} of ${gs.length}</div>`;
        setTimeout(defineNext, 0);
        return;
      }
      const it = censusSteps({ systems, baselineId: 'bars', dataSeeds: defaultSeeds(n), cfg });
      const tick = (): void => {
        if (token !== compareToken) return;
        const t0 = Date.now();
        for (;;) {
          const r = it.next();
          if (r.done) {
            compareBtn.disabled = false;
            report.innerHTML = `<h3>The winners' systems across ${n} datasets</h3><div class="muted">The best figure of each system (up to 8), redrawn for each dataset by the solver, compared with the bar chart.</div>${renderReport(r.value)}`;
            return;
          }
          report.innerHTML = `<div class="muted">Comparing across datasets… ${r.value.done} of ${r.value.total}</div>`;
          if (Date.now() - t0 > 40) break;
        }
        setTimeout(tick, 0);
      };
      tick();
    };
    defineNext();
  });

  renderNow();
  return {
    refresh: () => renderNow(),
    stop: () => {
      if (running) finish('stopped');
    },
  };
}
