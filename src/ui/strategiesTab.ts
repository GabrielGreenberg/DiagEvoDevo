// src/ui/strategiesTab.ts
//
// The STRATEGIES tab (visual-strategy model; Gabriel 2026-12-26: "I'll want a visualizer, so I can
// see the strategy at work, and visually verify that it works"). Stage 1 shows the reader's SCENE
// (core/vision/scene.ts) over a key case's figure: the points where ends sit, the contacts, the
// crossings with their angles, the found alignments with their order, and the clearance along each
// stroke. Stage 2 plays a STRATEGY over it step by step (Gabriel 2026-12-28: "a dynamic display so
// I can step through the routine step by step, and see how the various memories are updated, what
// moves are made"): the eye's fixation and its trail, the path or constructed line in use, the
// marks inspected and passed over, the visual-memory marks, the working-memory slots, each step's
// cost and the running total, and at the end the answer checked against the data. The player
// replays the Reader's own step log (core/vision/reader.ts), the same log the cost is summed from.
//
// Every control lives here (ui-layout rule): the key case, the data family and seed, the
// alignment tolerance τ, which layers to draw, the smallest alignment drawn, the query, the
// strategy, and whether sweeps are allowed. These settings are this tab's own (they do not touch
// the score or other tabs).

import type { Config } from '../config';
import { seedToDataSet, type DataSet } from '../core/data';
import type { Figure, Pt } from '../core/figure';
import { FAMILY_LABELS, type DataFamily } from '../core/systems/database';
import { KEY_CASES, getKeyCase, type KeyCase } from '../core/vision/keyCases';
import type { Step, VMEntry, WMEntry } from '../core/vision/reader';
import { runStrategy, summarize, type Run } from '../core/vision/run';
import { buildScene, clearanceProfile, type Alignment, type Scene } from '../core/vision/scene';
import { available, getStrategy, strategiesFor, type Query, type QueryKind } from '../core/vision/strategies';
import { viewTransform, type Viewport } from './canvas';

export interface StrategiesDeps {
  getBaseCfg(): Config;
}

export interface StrategiesApi {
  refresh(): void;
  /** The scene currently shown, and the strategy run and step shown on it (for tests). */
  current(): { scene: Scene; figure: Figure; data: DataSet; cfg: Config; keyCase: KeyCase; run: Run | null; step: number } | null;
}

const OP_LABEL: Record<Step['op'], string> = {
  given: 'query',
  inspect: 'inspect',
  measure: 'measure',
  mark: 'mark (VM)',
  release: 'release (VM)',
  compute: 'compute',
  construct: 'construct a line',
  count: 'count',
  subitize: 'subitize',
  sweep: 'sweep stop',
};
const PHASE_LABEL: Record<Step['phase'], string> = { locate: 'locate the given', shift: 'shift to the item', read: 'read the answer' };
const SPEEDS: Record<string, number> = { slow: 900, normal: 450, fast: 150 };

type Layer = 'points' | 'alignments' | 'contacts' | 'crossings' | 'clearance' | 'ranks';
const LAYERS: readonly { id: Layer; label: string; on: boolean; help: string }[] = [
  { id: 'alignments', label: 'Alignments', on: true, help: 'Found paths: points within τ of one straight line, numbered in order along it' },
  { id: 'crossings', label: 'Crossings', on: true, help: 'Where two strokes cross away from their ends, with the crossing angle' },
  { id: 'points', label: 'Points', on: true, help: 'Where mark ends sit; a ring with a number holds several ends' },
  { id: 'contacts', label: 'Contacts', on: true, help: 'A point lying on another mark’s ink (a bar foot on the floor)' },
  { id: 'clearance', label: 'Clearance', on: false, help: 'Each stroke colored by the distance to the nearest other ink: red = crowded, green = clear' },
  { id: 'ranks', label: 'Month ranks', on: false, help: 'Label each mark with its month’s rank (from the data: the reader does not see these)' },
];

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const deg = (r: number): string => `${Math.round((r * 180) / Math.PI)}°`;

/** A plain description of what an alignment runs along. */
function inkLabel(scene: Scene, a: Alignment): string {
  if (a.onInk === undefined) return 'found (no ink)';
  const m = scene.marks[a.onInk]!;
  if (m.kind === 'axis') return m.axis === 'x' ? 'on the floor axis' : 'on the wall axis';
  return `along mark ${(m.segment ?? 0) + 1}`;
}

export function mountStrategiesTab(root: HTMLElement, deps: StrategiesDeps): StrategiesApi {
  const base0 = deps.getBaseCfg();
  root.innerHTML = `<section class="tabpage stratpane">
      <div class="sysintro muted">The reader’s scene, and a strategy played over it step by step. The scene is what a reader can use before any strategy runs (rank is never read off a label, so a strategy has to count along something it can see). Pick a query and a strategy, then step through it: the blue dot is the eye, green is the path or constructed line in use, orange marks are passed over, pink rings are visual-memory marks. Working memory is listed beside the figure. Each step’s cost is its operation’s unit plus holding what is in working memory, and the total is the sum.</div>
      <div class="stratbar">
        <label>Case <select class="stratcase">${KEY_CASES.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}</select></label>
        <label>Data <select class="stratfamily">${(Object.keys(FAMILY_LABELS) as DataFamily[]).map((f) => `<option value="${f}"${f === base0.dataInit.distribution ? ' selected' : ''}>${esc(FAMILY_LABELS[f])}</option>`).join('')}</select></label>
        <label>Seed <input class="stratseed" type="number" min="1" step="1" value="${base0.seeds.data}" style="width:5em"></label>
        <label title="Alignment tolerance τ, page units (the page is 200 wide)">τ <input class="strattau" type="number" min="0.25" step="0.25" value="${base0.vision.scene.alignTol}" style="width:4.5em"></label>
        <label title="Draw only alignments with at least this many points (all are listed)">show alignments of ≥ <input class="stratmin" type="number" min="3" step="1" value="6" style="width:3.5em"> points</label>
      </div>
      <div class="stratlayers">${LAYERS.map((l) => `<label title="${esc(l.help)}"><input type="checkbox" data-layer="${l.id}"${l.on ? ' checked' : ''}> ${esc(l.label)}</label>`).join('')}</div>
      <div class="stratbar stratrunbar">
        <label>Query <select class="stratquery"><option value="Q1">Q1: sales in month k?</option><option value="Q2">Q2: which month had sales Y?</option></select></label>
        <label class="stratmonthlabel">k = <select class="stratmonth">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}"${i === 4 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></label>
        <label>Strategy <select class="stratstrategy"></select></label>
        <label title="Sweeping a constructed line along an axis, stopping at each item (an optional operation; off by default)"><input type="checkbox" class="stratsweep"${base0.vision.reader.ops.sweep ? ' checked' : ''}> Sweeps allowed</label>
      </div>
      <div class="stratplayer">
        <button class="stratfirst" title="First step">⏮</button>
        <button class="stratprev" title="Previous step (←)">◀</button>
        <button class="stratplay" title="Play / pause">▶ Play</button>
        <button class="stratnext" title="Next step (→)">▶</button>
        <button class="stratlast" title="Last step">⏭</button>
        <input class="stratscrub" type="range" min="0" max="0" value="0">
        <span class="stratpos muted"></span>
        <label>Speed <select class="stratspeed"><option value="slow">slow</option><option value="normal" selected>normal</option><option value="fast">fast</option></select></label>
      </div>
      <div class="stratbody">
        <canvas class="stratcanvas"></canvas>
        <div class="stratside">
          <div class="stratstep"></div>
          <div class="stratmem"></div>
          <div class="stratcmp"></div>
          <details class="stratsteps"><summary>All steps</summary><ol class="stratsteplist"></ol></details>
          <div class="stratnote"></div>
          <div class="stratsummary"></div>
          <div class="stratalign"></div>
          <details class="stratdata"><summary>Data</summary><div class="stratdatatable"></div></details>
        </div>
      </div>
    </section>`;
  const q = <T extends HTMLElement>(sel: string): T => root.querySelector(sel) as T;
  const canvas = q<HTMLCanvasElement>('.stratcanvas');
  let shown: ReturnType<StrategiesApi['current']> = null;
  let highlight: number | null = null;
  let run: Run | null = null;
  let stepAt = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const layerOn = (id: Layer): boolean => q<HTMLInputElement>(`[data-layer="${id}"]`).checked;

  function state(): { keyCase: KeyCase; cfg: Config; data: DataSet } {
    const base = deps.getBaseCfg();
    const keyCase = getKeyCase(q<HTMLSelectElement>('.stratcase').value) ?? KEY_CASES[0]!;
    const family = q<HTMLSelectElement>('.stratfamily').value as DataFamily;
    const tau = Number(q<HTMLInputElement>('.strattau').value);
    const cfg: Config = {
      ...base,
      dataInit: { ...base.dataInit, distribution: family },
      vision: {
        ...base.vision,
        scene: { ...base.vision.scene, alignTol: tau > 0 ? tau : base.vision.scene.alignTol },
        reader: { ...base.vision.reader, ops: { ...base.vision.reader.ops, sweep: q<HTMLInputElement>('.stratsweep').checked } },
      },
    };
    const seed = Math.max(1, Math.round(Number(q<HTMLInputElement>('.stratseed').value) || 1));
    return { keyCase, cfg, data: seedToDataSet(seed, cfg) };
  }

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    const { keyCase, cfg, data } = state();
    const figure = keyCase.build(data, cfg);
    const scene = buildScene(figure, cfg);
    prepareRun(keyCase, data, cfg, figure, scene);
    shown = { scene, figure, data, cfg, keyCase, run, step: stepAt };
    const minShown = Math.max(3, Math.round(Number(q<HTMLInputElement>('.stratmin').value) || 3));

    q('.stratnote').innerHTML = `<b>${esc(keyCase.label)}</b> <span class="muted">(${keyCase.role})</span><div class="muted">${esc(keyCase.note)}</div><div><span class="muted">Where rank lives:</span> ${esc(keyCase.rankCarrier)}</div>`;
    const strokes = scene.marks.filter((m) => m.kind === 'stroke').length;
    const dots = scene.marks.filter((m) => m.kind === 'dot').length;
    const meanAngle = scene.crossings.length ? scene.crossings.reduce((s, c) => s + c.angle, 0) / scene.crossings.length : 0;
    const drawnAl = scene.alignments.filter((a) => a.points.length >= minShown).length;
    q('.stratsummary').innerHTML = `<table class="casetable">
      <tr><td>Marks</td><td class="num" data-k="marks">${strokes} strokes, ${dots} dots${cfg.vision.scene.axes ? ', 2 axes' : ''}</td></tr>
      <tr><td>Points (where ends sit)</td><td class="num" data-k="points">${scene.points.length}</td></tr>
      <tr><td>Contacts</td><td class="num" data-k="contacts">${scene.contacts.length}</td></tr>
      <tr><td>Crossings</td><td class="num" data-k="crossings">${scene.crossings.length}${scene.crossings.length ? ` <span class="muted">(mean angle ${deg(meanAngle)})</span>` : ''}</td></tr>
      <tr><td>Overlaps</td><td class="num" data-k="overlaps">${scene.overlaps.length}</td></tr>
      <tr><td>Alignments</td><td class="num" data-k="alignments">${scene.alignments.length} <span class="muted">(${drawnAl} drawn)</span></td></tr>
    </table>`;
    q('.stratalign').innerHTML = scene.alignments.length
      ? `<table class="casetable stratal"><tr><th>#</th><th class="num">points</th><th class="num">marks</th><th>runs</th><th class="num">off line</th></tr>${scene.alignments
          .map(
            (a) => `<tr data-al="${a.id}" class="${a.points.length >= minShown ? '' : 'muted'}${highlight === a.id ? ' strathl' : ''}"><td>${a.id + 1}</td><td class="num">${a.points.length}</td><td class="num">${a.marks.length}</td><td>${esc(inkLabel(scene, a))}</td><td class="num">${a.residual.toFixed(1)}</td></tr>`,
          )
          .join('')}</table><div class="muted">Click a row to draw that alignment alone.</div>`
      : '<div class="muted">No alignments.</div>';
    q('.stratdatatable').innerHTML = `<table class="casetable"><tr><th>month (rank)</th><th class="num">sales</th></tr>${Array.from(data.values)
      .map((v, i) => `<tr><td>${i + 1}</td><td class="num">${v.toFixed(1)}</td></tr>`)
      .join('')}</table>`;
    showStep();
  }

  /** The query the controls pose, on this dataset. */
  function query(data: DataSet): { kind: QueryKind; q: Query; month: number } {
    const kind = q<HTMLSelectElement>('.stratquery').value as QueryKind;
    const month = Number(q<HTMLSelectElement>('.stratmonth').value) || 1;
    return { kind, month, q: kind === 'Q1' ? { kind, k: month } : { kind, Y: data.values[month - 1]! } };
  }

  /** Fill the strategy list for the case and query, and run the chosen strategy. */
  function prepareRun(keyCase: KeyCase, data: DataSet, cfg: Config, figure: Figure, scene: Scene): void {
    const { kind, q: qy } = query(data);
    q<HTMLElement>('.stratmonthlabel').firstChild!.textContent = kind === 'Q1' ? 'k = ' : 'Y = sales of month ';
    const sel = q<HTMLSelectElement>('.stratstrategy');
    const list = strategiesFor(keyCase.id, kind);
    const prev = sel.value;
    sel.innerHTML =
      `<option value="">(none: the scene only)</option>` +
      list.map((s) => `<option value="${s.id}">${esc(s.label)}${available(s, cfg) ? '' : ' (needs sweeps)'}</option>`).join('');
    // keep the choice when it still applies (including "none", once chosen); otherwise the first
    // strategy that can run, else the first one (which then says what it needs)
    const keep = list.find((s) => s.id === prev);
    const chosenNone = prev === '' && sel.dataset.touched === '1';
    sel.value = keep ? keep.id : chosenNone ? '' : (list.find((s) => available(s, cfg)) ?? list[0])?.id ?? '';
    const s = getStrategy(sel.value);
    const prevRun = run;
    run = s && available(s, cfg) ? runStrategy(s, keyCase, data, qy, cfg, { figure, scene }) : null;
    if (!run || !prevRun || prevRun.strategy !== run.strategy || JSON.stringify(prevRun.query) !== JSON.stringify(run.query)) stepAt = 0;
    stepAt = run ? Math.min(stepAt, run.steps.length - 1) : 0;
    if (!run) stop();
    // the comparison: every strategy for this case and query, over all twelve months of this dataset
    const cmp = q('.stratcmp');
    if (!list.length) {
      cmp.innerHTML = `<div class="muted">No strategy is written yet for ${esc(keyCase.label)}.</div>`;
      return;
    }
    const rows = list.map((st) => {
      if (!available(st, cfg)) return `<tr class="muted" data-st="${st.id}"><td>${esc(st.label)}</td><td colspan="3">needs sweeps (switched off)</td></tr>`;
      const sm = summarize(st, keyCase, [data], cfg);
      const ok = sm.correct === sm.runs;
      return `<tr data-st="${st.id}" class="${st.id === sel.value ? 'strathl' : ''}"><td>${esc(st.label)}</td><td class="num ${ok ? 'good' : 'bad'}">${sm.correct}/${sm.runs}</td><td class="num">${Number.isFinite(sm.mean) ? sm.mean.toFixed(1) : '–'}</td><td class="num">${Number.isFinite(sm.worst) ? sm.worst.toFixed(1) : '–'}</td></tr>`;
    });
    cmp.innerHTML = `<table class="casetable stratcmptable"><tr><th>${kind} strategies on this dataset</th><th class="num">right</th><th class="num">mean cost</th><th class="num">worst</th></tr>${rows.join('')}</table>
      <div class="muted">Each asked about all 12 months (${kind === 'Q1' ? 'k = 1…12' : 'every month’s sales'}). Click a row to play it.${s && !available(s, cfg) ? ` <b>${esc(s.label)}</b> sweeps: tick “Sweeps allowed” to play it.` : ''}</div>`;
  }

  const fmtCost = (c: number): string => (Number.isInteger(c) ? String(c) : c.toFixed(2));
  const wmRow = (wm: readonly WMEntry[], cap: number): string =>
    Array.from({ length: cap }, (_, i) => {
      const e = wm[i];
      return `<span class="stratslot${e ? ' full' : ''}">${e ? `<b>${esc(e.name)}</b> ${esc(String(e.value))}` : '&nbsp;'}</span>`;
    }).join('') + (wm.length > cap ? ' <span class="bad">over the cap</span>' : '');
  const vmRow = (vm: readonly VMEntry[], cap: number): string =>
    Array.from({ length: cap }, (_, i) => {
      const e = vm[i];
      return `<span class="stratslot vm${e ? ' full' : ''}">${e ? `<b>${i + 1}</b> ${esc(e.label)}` : '&nbsp;'}</span>`;
    }).join('');

  /** Show the current step: the step panel, the memories, the step list, and the canvas. */
  function showStep(): void {
    if (!shown) return;
    const { cfg, data, scene } = shown;
    shown = { ...shown, run, step: stepAt };
    const scrub = q<HTMLInputElement>('.stratscrub');
    const player = q<HTMLElement>('.stratplayer');
    player.classList.toggle('off', !run);
    if (!run) {
      q('.stratstep').innerHTML = '';
      q('.stratmem').innerHTML = '';
      q('.stratsteplist').innerHTML = '';
      q('.stratpos').textContent = '';
      scrub.max = '0';
      scrub.value = '0';
    } else {
      const st = run.steps[stepAt]!;
      const total = run.steps.slice(0, stepAt + 1).reduce((a, x) => a + x.cost.total, 0);
      const last = stepAt === run.steps.length - 1;
      scrub.max = String(run.steps.length - 1);
      scrub.value = String(stepAt);
      q('.stratpos').textContent = `step ${stepAt + 1} of ${run.steps.length}`;
      const truth = run.query.kind === 'Q1' ? `sales ${run.truth.toFixed(1)}` : `month ${run.truth}`;
      const verdict = run.error
        ? `<div class="bad">The strategy cannot finish here: ${esc(run.error)}</div>`
        : last
          ? `<div class="${run.correct ? 'good' : 'bad'}"><b>${run.correct ? '✓ Right' : '✗ Wrong'}</b>: answered ${run.query.kind === 'Q1' ? `sales ${run.answer!.toFixed(1)}` : `month ${run.answer}`}; the data say ${truth}. Total cost ${fmtCost(run.cost)}.</div>`
          : `<div class="muted">The data say ${truth} (the reader does not know this).</div>`;
      q('.stratstep').innerHTML = `<div class="stratstepbox">
          <div class="muted">${esc(PHASE_LABEL[st.phase])} · <b>${esc(OP_LABEL[st.op])}</b></div>
          <div class="stratsteptext" data-k="steptext">${esc(st.text)}</div>
          <div><span class="muted">this step</span> <span data-k="stepcost">${fmtCost(st.cost.total)}</span>${st.cost.hold ? ` <span class="muted">(${esc(OP_LABEL[st.op])} ${fmtCost(st.cost.op)} + holding ${Math.round(st.cost.hold / cfg.vision.cost.hold)} in working memory ${fmtCost(st.cost.hold)})</span>` : ''}
          · <span class="muted">so far</span> <b data-k="sofar">${fmtCost(total)}</b>${st.distractors?.length ? ` · <span class="muted">passed over</span> ${st.distractors.length}` : ''}</div>
          ${verdict}
        </div>`;
      const rc = cfg.vision.reader;
      q('.stratmem').innerHTML = `<div><span class="muted">Working memory</span> <span class="stratslots" data-k="wm">${wmRow(st.wm, rc.wmCap)}</span></div>
        <div><span class="muted">Visual memory</span> <span class="stratslots" data-k="vm">${vmRow(st.vm, rc.markCap)}</span></div>`;
      const list = q<HTMLOListElement>('.stratsteplist');
      if (list.dataset.run !== `${run.strategy}|${JSON.stringify(run.query)}|${data.values.join(',')}|${cfg.vision.scene.alignTol}`) {
        list.dataset.run = `${run.strategy}|${JSON.stringify(run.query)}|${data.values.join(',')}|${cfg.vision.scene.alignTol}`;
        list.innerHTML = run.steps.map((x) => `<li data-step="${x.i}"><span class="muted">${esc(OP_LABEL[x.op])}</span> ${esc(x.text)} <span class="muted num">${fmtCost(x.cost.total)}</span></li>`).join('');
      }
      list.querySelectorAll('li.strathl').forEach((li) => li.classList.remove('strathl'));
      list.querySelector(`li[data-step="${stepAt}"]`)?.classList.add('strathl');
    }
    const minShown = Math.max(3, Math.round(Number(q<HTMLInputElement>('.stratmin').value) || 3));
    draw(scene, minShown);
  }

  function go(i: number): void {
    if (!run) return;
    stepAt = Math.max(0, Math.min(run.steps.length - 1, i));
    showStep();
  }
  function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
    const b = root.querySelector('.stratplay');
    if (b) b.textContent = '▶ Play';
  }
  function play(): void {
    if (!run) return;
    if (timer) return stop();
    if (stepAt >= run.steps.length - 1) stepAt = 0;
    q('.stratplay').textContent = '❚❚ Pause';
    timer = setInterval(() => {
      if (!run || stepAt >= run.steps.length - 1 || !root.isConnected) return stop();
      go(stepAt + 1);
    }, SPEEDS[q<HTMLSelectElement>('.stratspeed').value] ?? 450);
  }

  function draw(scene: Scene, minShown: number): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(1, rect.width);
    const H = Math.max(1, rect.height);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // the view: the figure space's quadrant, grown to hold anything drawn outside it
    const view: Viewport = { minX: -8, minY: -8, maxX: 108, maxY: 108 };
    for (const m of scene.marks)
      for (const p of [m.a, m.b]) {
        view.minX = Math.min(view.minX, p.x - 4);
        view.minY = Math.min(view.minY, p.y - 4);
        view.maxX = Math.max(view.maxX, p.x + 4);
        view.maxY = Math.max(view.maxY, p.y + 4);
      }
    const T = viewTransform(view, W, H, 18);
    const X = (p: Pt): [number, number] => [T.tx(p.x), T.ty(p.y)];
    const line = (a: Pt, b: Pt): void => {
      ctx.beginPath();
      ctx.moveTo(...X(a));
      ctx.lineTo(...X(b));
      ctx.stroke();
    };
    ctx.lineCap = 'round';
    ctx.font = '11px ui-monospace, monospace';

    // alignments under the ink: a band of ±τ along each, so membership can be judged by eye
    // while a strategy plays, only the alignments it uses (the rest are clutter for that purpose)
    const used = run ? new Set(run.steps.flatMap((x) => (x.path?.kind === 'alignment' ? [x.path.id] : []))) : null;
    const alignments = scene.alignments.filter((a) => (highlight !== null ? a.id === highlight : used ? used.has(a.id) : a.points.length >= minShown));
    if (layerOn('alignments'))
      alignments.forEach((a, k) => {
        const P = a.points.map((i) => scene.points[i]!.p);
        const along = (p: Pt): number => (p.x - a.c.x) * a.direction.x + (p.y - a.c.y) * a.direction.y;
        const s0 = along(P[0]!) - 3;
        const s1 = along(P[P.length - 1]!) + 3;
        const at = (s: number): Pt => ({ x: a.c.x + s * a.direction.x, y: a.c.y + s * a.direction.y });
        const hue = (200 + 67 * k) % 360;
        ctx.strokeStyle = `hsla(${hue}, 80%, 60%, 0.16)`;
        ctx.lineWidth = Math.max(2, 2 * scene.tol.align * T.scale);
        ctx.lineCap = 'butt';
        line(at(s0), at(s1));
        ctx.strokeStyle = `hsla(${hue}, 80%, 65%, 0.85)`;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        line(at(s0), at(s1));
        ctx.setLineDash([]);
        ctx.lineCap = 'round';
        // the order along it
        ctx.fillStyle = `hsla(${hue}, 80%, 72%, 0.95)`;
        P.forEach((p, n) => {
          const [x, y] = X(p);
          ctx.fillText(String(n + 1), x + 5 - 11 * a.direction.y, y - 5 - 11 * a.direction.x);
        });
      });

    // ink: axes, then strokes (plain, or colored by clearance)
    for (const m of scene.marks) {
      if (m.kind === 'axis') {
        ctx.strokeStyle = 'rgba(158,168,198,0.75)';
        ctx.lineWidth = 1.5;
        line(m.a, m.b);
      }
    }
    const floor = shown!.cfg.vision.scene.clearance.floor;
    for (const m of scene.marks) {
      if (m.kind === 'axis') continue;
      if (m.kind === 'dot') {
        ctx.fillStyle = '#e8ebf5';
        const [x, y] = X(m.a);
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      if (layerOn('clearance')) {
        const prof = clearanceProfile(scene, m.id, shown!.cfg);
        for (let k = 1; k < prof.length; k++) {
          const r = Math.min(prof[k - 1]!.r, prof[k]!.r);
          // red at or under the floor, green at ten floors and beyond (log scale between)
          const f = Math.max(0, Math.min(1, Math.log(Math.max(r, floor) / floor) / Math.log(10)));
          ctx.strokeStyle = `hsl(${Math.round(120 * f)}, 75%, 55%)`;
          ctx.lineWidth = 3;
          const p = (t: number): Pt => ({ x: m.a.x + (m.b.x - m.a.x) * t, y: m.a.y + (m.b.y - m.a.y) * t });
          line(p(prof[k - 1]!.t), p(prof[k]!.t));
        }
      } else {
        ctx.strokeStyle = 'rgba(232,235,245,0.85)';
        ctx.lineWidth = 2;
        line(m.a, m.b);
      }
    }

    if (layerOn('crossings'))
      for (const c of scene.crossings) {
        const [x, y] = X(c.p);
        // shallow crossings (which slow a trace most) in warmer colors
        const f = c.angle / (Math.PI / 2);
        ctx.strokeStyle = `hsl(${Math.round(10 + 40 * f)}, 90%, 60%)`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x - 4, y - 4);
        ctx.lineTo(x + 4, y + 4);
        ctx.moveTo(x - 4, y + 4);
        ctx.lineTo(x + 4, y - 4);
        ctx.stroke();
      }

    if (layerOn('contacts'))
      for (const c of scene.contacts) {
        const [x, y] = X(scene.points[c.point]!.p);
        ctx.strokeStyle = 'rgba(120, 220, 160, 0.95)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
      }

    if (layerOn('points'))
      for (const p of scene.points) {
        const [x, y] = X(p.p);
        ctx.fillStyle = 'rgba(255, 210, 110, 0.95)';
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        if (p.ends.length > 2 || (p.ends.length === 2 && p.marks.length === 2)) {
          ctx.strokeStyle = 'rgba(255, 210, 110, 0.95)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(x, y, 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillText(String(p.marks.length), x + 7, y + 12);
        }
      }

    if (layerOn('ranks'))
      for (const m of scene.marks) {
        if (m.kind === 'axis' || m.segment === undefined) continue;
        const mid = { x: (m.a.x + m.b.x) / 2, y: (m.a.y + m.b.y) / 2 };
        const [x, y] = X(mid);
        ctx.fillStyle = 'rgba(200, 180, 255, 0.95)';
        ctx.fillText(String(m.segment + 1), x + 4, y - 4);
      }

    if (run) drawStep(ctx, scene, X, line, T.scale, view);
  }

  /** The strategy overlay at the current step. */
  function drawStep(
    ctx: CanvasRenderingContext2D,
    scene: Scene,
    X: (p: Pt) => [number, number],
    line: (a: Pt, b: Pt) => void,
    scale: number,
    view: Viewport,
  ): void {
    const st = run!.steps[stepAt]!;
    // the path in use
    if (st.path?.kind === 'alignment') {
      const a = scene.alignments[st.path.id]!;
      const P = a.points.map((i) => scene.points[i]!.p);
      ctx.strokeStyle = 'rgba(124, 255, 107, 0.35)';
      ctx.lineWidth = Math.max(4, 2 * scene.tol.align * scale);
      ctx.lineCap = 'butt';
      line(P[0]!, P[P.length - 1]!);
      ctx.lineCap = 'round';
    } else if (st.path?.kind === 'line') {
      const { p, u } = st.path;
      const L = 4 * Math.max(view.maxX - view.minX, view.maxY - view.minY);
      ctx.strokeStyle = 'rgba(124, 255, 107, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([7, 5]);
      line({ x: p.x - L * u.x, y: p.y - L * u.y }, { x: p.x + L * u.x, y: p.y + L * u.y });
      ctx.setLineDash([]);
    }
    // the marks passed over at this step
    for (const d of st.distractors ?? []) {
      const m = scene.marks[d]!;
      ctx.strokeStyle = 'rgba(255, 159, 67, 0.95)';
      ctx.lineWidth = 3.5;
      line(m.a, m.b);
    }
    // the attended mark (and, for a trace, its ink)
    if (st.mark !== undefined) {
      const m = scene.marks[st.mark]!;
      ctx.strokeStyle = st.path?.kind === 'ink' ? 'rgba(124, 255, 107, 1)' : 'rgba(79, 209, 255, 0.95)';
      ctx.lineWidth = 4;
      line(m.a, m.b);
    }
    // a subitized group
    for (const g of st.group ?? []) {
      const [x, y] = X(g);
      ctx.strokeStyle = 'rgba(79, 209, 255, 0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.stroke();
    }
    // the eye's trail so far
    const trail = run!.steps.slice(0, stepAt + 1).map((x) => x.fixation).filter((p): p is Pt => p !== null);
    if (trail.length > 1) {
      ctx.strokeStyle = 'rgba(79, 209, 255, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(...X(trail[0]!));
      for (const p of trail.slice(1)) ctx.lineTo(...X(p));
      ctx.stroke();
    }
    // visual-memory marks
    st.vm.forEach((v, i) => {
      const [x, y] = X(v.p);
      ctx.strokeStyle = 'rgba(255, 106, 213, 1)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 106, 213, 1)';
      ctx.fillText(String(i + 1), x + 12, y - 10);
    });
    // the fixation
    if (st.fixation) {
      const [x, y] = X(st.fixation);
      ctx.fillStyle = 'rgba(79, 209, 255, 1)';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(79, 209, 255, 1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 14, y);
      ctx.lineTo(x - 7, y);
      ctx.moveTo(x + 7, y);
      ctx.lineTo(x + 14, y);
      ctx.moveTo(x, y - 14);
      ctx.lineTo(x, y - 7);
      ctx.moveTo(x, y + 7);
      ctx.lineTo(x, y + 14);
      ctx.stroke();
    }
  }

  root.addEventListener('change', (ev) => {
    const t = ev.target as HTMLElement;
    if (t.matches('.stratspeed')) {
      if (timer) {
        stop();
        play();
      }
      return;
    }
    if (t.matches('.stratcase, .stratfamily, .stratseed, .strattau')) highlight = null;
    if (t.matches('.stratstrategy')) (t as HTMLElement).dataset.touched = '1';
    if (t.matches('.stratcase, .stratquery')) q<HTMLElement>('.stratstrategy').removeAttribute('data-touched');
    stop();
    render();
  });
  root.addEventListener('input', (ev) => {
    if ((ev.target as HTMLElement).matches('.stratscrub')) {
      stop();
      go(Number((ev.target as HTMLInputElement).value));
    }
  });
  root.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t.closest('.stratfirst')) return (stop(), go(0));
    if (t.closest('.stratprev')) return (stop(), go(stepAt - 1));
    if (t.closest('.stratnext')) return (stop(), go(stepAt + 1));
    if (t.closest('.stratlast')) return (stop(), go(run ? run.steps.length - 1 : 0));
    if (t.closest('.stratplay')) return play();
    const li = t.closest('li[data-step]') as HTMLElement | null;
    if (li) return (stop(), go(Number(li.dataset.step)));
    const st = t.closest('tr[data-st]') as HTMLElement | null;
    if (st) {
      const sel = q<HTMLSelectElement>('.stratstrategy');
      sel.value = st.dataset.st!;
      sel.dataset.touched = '1';
      stop();
      return render();
    }
    const row = t.closest('tr[data-al]') as HTMLElement | null;
    if (!row) return;
    const id = Number(row.dataset.al);
    highlight = highlight === id ? null : id;
    render();
  });
  root.addEventListener('keydown', (ev) => {
    if ((ev.target as HTMLElement).matches('input[type="number"], select')) return;
    const d = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    stop();
    go(stepAt + d);
  });

  return { refresh: render, current: () => shown };
}
