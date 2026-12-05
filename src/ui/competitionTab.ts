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
import type { DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { competitorSteps, TopN, type CompetitorJob, type CompetitorUpdate } from '../optim/competition';
import { loadCompetition, saveCompetition, clearCompetition, type CompetitionRecord } from '../persistence/competition';
import { figureBounds, renderCanvas, type Viewport } from './canvas';

export interface CompetitionDeps {
  getData(): DataSet;
  getCfg(): Config;
  /** Default steps per competitor (the Evolve tab's max-steps setting). */
  getMaxSteps(): number;
  openInSandbox(f: Figure): void;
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
        <label>competitors <input class="seedinput cmpruns" type="number" min="1" max="10000" step="1" value="100"></label>
        <label>keep top <input class="seedinput cmpkeep" type="number" min="1" max="500" step="1" value="25"></label>
        <label>steps each <input class="seedinput stepsinput cmpsteps" type="number" min="10" max="100000" step="10"></label>
        <label>in parallel <input class="seedinput cmppar" type="number" min="1" max="32" step="1" value="${Math.max(1, Math.min(4, hc - 1))}"></label>
        <button class="primary cmpstart">Start</button>
        <button class="cmpstop" disabled>Stop</button>
        <button class="cmpclear">Clear</button>
      </div>
      <div class="muted cmpstatus"></div>
      <div class="cmpgrid"></div>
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
  stepsIn.value = String(Math.min(deps.getMaxSteps(), 2000));

  let record: CompetitionRecord | null = loadCompetition();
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
    const data = deps.getData();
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
  grid.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.cmpopen') as HTMLElement | null;
    if (!btn) return;
    const kept = top.entries()[Number(btn.dataset.rank)];
    if (kept) deps.openInSandbox(Float64Array.from(kept.figure));
  });

  function scheduleRender(): void {
    if (renderTimer !== null) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      renderNow();
    }, 300);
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
    const html = [
      ...kept.map((e, i) => {
        figs.push(e.figure);
        return tile(
          '',
          `<b>#${i + 1}</b> <span class="cmpscore">${e.total.toFixed(3)}</span>`,
          `seed ${e.figureSeed} · ${e.steps} steps`,
          `<button class="cmpopen" data-rank="${i}">Open in Sandbox</button>`,
        );
      }),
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

  renderNow();
  return {
    refresh: () => renderNow(),
    stop: () => {
      if (running) finish('stopped');
    },
  };
}
