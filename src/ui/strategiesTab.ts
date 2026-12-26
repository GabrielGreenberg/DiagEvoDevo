// src/ui/strategiesTab.ts
//
// The STRATEGIES tab (visual-strategy model; Gabriel 2026-12-26: "I'll want a visualizer, so I can
// see the strategy at work, and visually verify that it works"). Stage 1 shows the reader's SCENE
// (core/vision/scene.ts) over a key case's figure: the points where ends sit, the contacts, the
// crossings with their angles, the found alignments with their order, and the clearance along each
// stroke. Stage 2 will play strategies step by step on the same canvas.
//
// Every control lives here (ui-layout rule): the key case, the data family and seed, the
// alignment tolerance τ, which layers to draw, and the smallest alignment drawn. The tolerance
// written here is this tab's own (it does not touch the score or other tabs).

import type { Config } from '../config';
import { seedToDataSet, type DataSet } from '../core/data';
import type { Figure, Pt } from '../core/figure';
import { FAMILY_LABELS, type DataFamily } from '../core/systems/database';
import { KEY_CASES, getKeyCase, type KeyCase } from '../core/vision/keyCases';
import { buildScene, clearanceProfile, type Alignment, type Scene } from '../core/vision/scene';
import { viewTransform, type Viewport } from './canvas';

export interface StrategiesDeps {
  getBaseCfg(): Config;
}

export interface StrategiesApi {
  refresh(): void;
  /** The scene currently shown (for tests). */
  current(): { scene: Scene; figure: Figure; data: DataSet; cfg: Config; keyCase: KeyCase } | null;
}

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
      <div class="sysintro muted">The reader’s scene: what a reader can use in a figure before any strategy runs. Rank is never read off a label, so a strategy has to count along something it can see; this shows what there is to count along. Stage 2 will play strategies step by step here.</div>
      <div class="stratbar">
        <label>Case <select class="stratcase">${KEY_CASES.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}</select></label>
        <label>Data <select class="stratfamily">${(Object.keys(FAMILY_LABELS) as DataFamily[]).map((f) => `<option value="${f}"${f === base0.dataInit.distribution ? ' selected' : ''}>${esc(FAMILY_LABELS[f])}</option>`).join('')}</select></label>
        <label>Seed <input class="stratseed" type="number" min="1" step="1" value="${base0.seeds.data}" style="width:5em"></label>
        <label title="Alignment tolerance τ, page units (the page is 200 wide)">τ <input class="strattau" type="number" min="0.25" step="0.25" value="${base0.vision.scene.alignTol}" style="width:4.5em"></label>
        <label title="Draw only alignments with at least this many points (all are listed)">show alignments of ≥ <input class="stratmin" type="number" min="3" step="1" value="6" style="width:3.5em"> points</label>
      </div>
      <div class="stratlayers">${LAYERS.map((l) => `<label title="${esc(l.help)}"><input type="checkbox" data-layer="${l.id}"${l.on ? ' checked' : ''}> ${esc(l.label)}</label>`).join('')}</div>
      <div class="stratbody">
        <canvas class="stratcanvas"></canvas>
        <div class="stratside">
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

  const layerOn = (id: Layer): boolean => q<HTMLInputElement>(`[data-layer="${id}"]`).checked;

  function state(): { keyCase: KeyCase; cfg: Config; data: DataSet } {
    const base = deps.getBaseCfg();
    const keyCase = getKeyCase(q<HTMLSelectElement>('.stratcase').value) ?? KEY_CASES[0]!;
    const family = q<HTMLSelectElement>('.stratfamily').value as DataFamily;
    const tau = Number(q<HTMLInputElement>('.strattau').value);
    const cfg: Config = {
      ...base,
      dataInit: { ...base.dataInit, distribution: family },
      vision: { ...base.vision, scene: { ...base.vision.scene, alignTol: tau > 0 ? tau : base.vision.scene.alignTol } },
    };
    const seed = Math.max(1, Math.round(Number(q<HTMLInputElement>('.stratseed').value) || 1));
    return { keyCase, cfg, data: seedToDataSet(seed, cfg) };
  }

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    const { keyCase, cfg, data } = state();
    const figure = keyCase.build(data, cfg);
    const scene = buildScene(figure, cfg);
    shown = { scene, figure, data, cfg, keyCase };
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
    draw(scene, minShown);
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
    const alignments = scene.alignments.filter((a) => (highlight === null ? a.points.length >= minShown : a.id === highlight));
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
  }

  root.addEventListener('change', (ev) => {
    const t = ev.target as HTMLElement;
    if (t.matches('.stratcase, .stratfamily, .stratseed, .strattau')) highlight = null;
    render();
  });
  root.addEventListener('click', (ev) => {
    const row = (ev.target as HTMLElement).closest('tr[data-al]') as HTMLElement | null;
    if (!row) return;
    const id = Number(row.dataset.al);
    highlight = highlight === id ? null : id;
    render();
  });

  return { refresh: render, current: () => shown };
}
