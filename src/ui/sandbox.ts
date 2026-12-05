// src/ui/sandbox.ts
//
// The SANDBOX tab (design doc "tabs, sandbox and bar-chart census", 2026-12-04): build a figure by
// hand and watch its score change as you drag. The pure parts (hit-testing, dragging, the
// comparison with bars) live in ./sandboxModel; this file owns the DOM, pointer input and rendering.
//
// Honesty rules (the reference-cell pattern):
//   • The sandbox scores under the PENDING scoring setup (what the Scoring panel shows right now),
//     not the running session's snapshot — the sandbox has no session; its whole point is to see a
//     scoring change bite immediately. The bars it compares against are scored under the SAME cfg
//     and the SAME dataset, so the comparison is always like-for-like.
//   • The dataset is the app's current data seed (the Evolve tab's), so a figure carried over from
//     Evolve is scored against the data it was evolved for.
//   • Every displayed number comes from scoreExact — the same exact scorer as the Evolve score panel.

import type { Config } from '../config';
import {
  coinWeightOf,
  coinModeOf,
  unitOf,
  matchBonusOf,
  looksResidueOf,
  inkWeightOf,
} from '../configReaders';
import type { DataSet } from '../core/data';
import { N_SEGMENTS, segBase, type Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { RECIPES, getRecipe, randomFigure } from '../core/recipes';
import { scoreExact, type Breakdown } from '../core/score';
import { figureBounds, renderCanvas, viewTransform, type Viewport } from './canvas';
import { renderScorePanel } from './scorePanel';
import { compareTerms, summarizeGap, fmtSigned, hitTest, dragHandle, setCoord, type Handle } from './sandboxModel';

export interface SandboxDeps {
  /** The dataset to score against (the app's current data seed). */
  getData(): DataSet;
  /** The scoring setup to score under (the pending Scoring-panel values). */
  getCfg(): Config;
  /** The figure currently shown on the Evolve tab, if any (for "Start from: Evolve figure"). */
  getEvolveFigure(): Figure | null;
}

export interface SandboxApi {
  /** Re-score and redraw (call when the data or scoring setup may have changed, or on tab show). */
  refresh(): void;
  /** Replace the figure (pushes an undo step). */
  setFigure(f: Figure): void;
  /** The current figure (a copy). */
  figure(): Figure;
}

/** Pointer grab radius in CSS px (converted to world units through the live transform). */
const GRAB_PX = 9;
const UNDO_LIMIT = 200;
const COORD_NAMES = ['x start', 'y start', 'x end', 'y end'] as const;

export function mountSandbox(root: HTMLElement, deps: SandboxDeps): SandboxApi {
  const options = [
    ...RECIPES.map((r) => `<option value="recipe:${r.id}" title="${r.note}">${r.label}</option>`),
    '<option value="random">Random figure</option>',
    '<option value="evolve">Figure shown on the Evolve tab</option>',
  ].join('');
  root.innerHTML = `
    <section class="figpane sbxpane">
      <div class="sbxbar">
        <label>Start from <select class="sbxstart">${options}</select></label>
        <button class="sbxload" title="Replace the figure with this starting point">Load</button>
        <span class="spacer"></span>
        <button class="sbxundo" title="Undo (Ctrl/⌘+Z)">Undo</button>
        <button class="sbxredo" title="Redo (Ctrl/⌘+Shift+Z)">Redo</button>
        <button class="sbxfit" title="Fit the view to the page and the figure">Fit view</button>
      </div>
      <canvas class="sbxcanvas"></canvas>
      <div class="caption muted sbxcaption">Drag an endpoint to move it, or the middle of a segment to move the whole segment. The faint box is the page.</div>
    </section>
    <aside class="sidepane">
      <div class="panel sbxcompare">
        <h3>Compared with the bar chart</h3>
        <div class="sbxsummary"></div>
        <table class="sbxterms"><thead><tr><th></th><th>this figure</th><th>bars</th><th>difference</th></tr></thead><tbody></tbody></table>
        <div class="muted sbxnote">Same data, same scoring setup. Penalties are shown as negative numbers, so each column adds up to its total. Scoring changes apply here immediately; on Evolve they wait for the next run.</div>
      </div>
      <div class="panel scorepanel sbxscore"></div>
      <div class="panel sbxcoords">
        <details class="readings"><summary><h3>Coordinates</h3> <span class="muted">type exact values</span></summary>
          <table class="sbxcoordtable"><thead><tr><th></th>${COORD_NAMES.map((n) => `<th>${n}</th>`).join('')}</tr></thead><tbody></tbody></table>
        </details>
      </div>
    </aside>`;

  const q = <T extends HTMLElement>(sel: string): T => root.querySelector(sel) as T;
  const canvas = q<HTMLCanvasElement>('.sbxcanvas');
  const startSel = q<HTMLSelectElement>('.sbxstart');
  const summary = q<HTMLElement>('.sbxsummary');
  const termsBody = q<HTMLElement>('.sbxterms tbody');
  const scoreRoot = q<HTMLElement>('.sbxscore');
  const coordBody = q<HTMLElement>('.sbxcoordtable tbody');
  const undoBtn = q<HTMLButtonElement>('.sbxundo');
  const redoBtn = q<HTMLButtonElement>('.sbxredo');

  // coordinate table: 12 rows × 4 inputs, built once; values refreshed when not being edited
  coordBody.innerHTML = Array.from({ length: N_SEGMENTS }, (_, i) => {
    const label = deps.getData().labels[i] ?? String(i);
    const cells = COORD_NAMES.map(
      (_n, k) => `<td><input class="seedinput sbxcoord" type="number" step="any" data-seg="${i}" data-k="${k}"></td>`,
    ).join('');
    return `<tr><td class="dlabel">${label}</td>${cells}</tr>`;
  }).join('');

  let fig: Figure = getRecipe('bars')!.build(deps.getData(), deps.getCfg());
  const undo: Figure[] = [];
  const redo: Figure[] = [];
  let view: Viewport = fitView(fig, deps.getCfg());
  let drag: { h: Handle; lastX: number; lastY: number } | null = null;
  let dirty = true;
  // bars breakdown cache, keyed by the identity of the data + cfg objects it was scored under
  let barsCache: { data: DataSet; cfg: Config; bd: Breakdown } | null = null;

  function fitView(f: Figure, cfg: Config): Viewport {
    const pb = cfg.pageBounds;
    const b = figureBounds(f, frameFromConfig(cfg));
    const minX = Math.min(pb.x0, b.minX);
    const minY = Math.min(pb.y0, b.minY);
    const maxX = Math.max(pb.x1, b.maxX);
    const maxY = Math.max(pb.y1, b.maxY);
    const m = 0.06 * Math.max(maxX - minX, maxY - minY);
    return { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m };
  }

  function pushUndo(): void {
    undo.push(Float64Array.from(fig));
    if (undo.length > UNDO_LIMIT) undo.shift();
    redo.length = 0;
  }

  function setFigure(f: Figure, refit = true): void {
    pushUndo();
    fig = Float64Array.from(f);
    if (refit) view = fitView(fig, deps.getCfg());
    dirty = true;
    render();
  }

  function barsBreakdown(data: DataSet, cfg: Config): Breakdown {
    if (!barsCache || barsCache.data !== data || barsCache.cfg !== cfg) {
      barsCache = { data, cfg, bd: scoreExact(getRecipe('bars')!.build(data, cfg), data, cfg) };
    }
    return barsCache.bd;
  }

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    const data = deps.getData();
    const cfg = deps.getCfg();
    renderCanvas(canvas, fig, view, {
      labels: data.labels,
      frame: frameFromConfig(cfg),
      page: cfg.pageBounds,
    });
    if (!dirty) return;
    dirty = false;
    const bd = scoreExact(fig, data, cfg);
    const bars = barsBreakdown(data, cfg);
    const rows = compareTerms(bd, bars);
    summary.textContent = summarizeGap(bd, bars, rows);
    const cell = (x: number): string => `<td class="num">${fmtSigned(x)}</td>`;
    termsBody.innerHTML =
      rows
        .map(
          (r) =>
            `<tr data-key="${r.key}"><td>${r.label}</td>${cell(r.figure)}${cell(r.bars)}<td class="num ${r.delta < -5e-4 ? 'neg' : r.delta > 5e-4 ? 'pos' : ''}">${fmtSigned(r.delta)}</td></tr>`,
        )
        .join('') +
      `<tr class="sbxtotal" data-key="total"><td>Total</td>${cell(bd.total)}${cell(bars.total)}<td class="num ${bd.total - bars.total < -5e-4 ? 'neg' : bd.total - bars.total > 5e-4 ? 'pos' : ''}">${fmtSigned(bd.total - bars.total)}</td></tr>`;
    renderScorePanel(scoreRoot, {
      breakdown: bd,
      steps: 0,
      status: 'hand-built (sandbox)',
      coincidenceWeight: coinWeightOf(cfg),
      coincidenceMode: coinModeOf(cfg),
      aggregationUnit: unitOf(cfg),
      matchBonus: matchBonusOf(cfg),
      looksResidue: looksResidueOf(cfg),
      inkedFractionWeight: inkWeightOf(cfg),
    });
    for (const input of coordBody.querySelectorAll<HTMLInputElement>('input.sbxcoord')) {
      if (input === document.activeElement) continue;
      const v = fig[segBase(Number(input.dataset.seg)) + Number(input.dataset.k)]!;
      input.value = String(Math.round(v * 100) / 100);
    }
    undoBtn.disabled = undo.length === 0;
    redoBtn.disabled = redo.length === 0;
  }

  // ── pointer input ──────────────────────────────────────────────────────────────
  function toWorld(ev: PointerEvent): { x: number; y: number; tol: number } {
    const rect = canvas.getBoundingClientRect();
    const t = viewTransform(view, Math.max(1, rect.width), Math.max(1, rect.height));
    return { x: t.wx(ev.clientX - rect.left), y: t.wy(ev.clientY - rect.top), tol: GRAB_PX / t.scale };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const p = toWorld(ev);
    const h = hitTest(fig, p.x, p.y, p.tol);
    if (!h) return;
    pushUndo();
    drag = { h, lastX: p.x, lastY: p.y };
    canvas.setPointerCapture?.(ev.pointerId);
    ev.preventDefault();
  });
  canvas.addEventListener('pointermove', (ev) => {
    const p = toWorld(ev);
    if (!drag) {
      const h = hitTest(fig, p.x, p.y, p.tol);
      canvas.style.cursor = h ? (h.part === 'body' ? 'move' : 'grab') : 'default';
      return;
    }
    fig = dragHandle(fig, drag.h, p.x - drag.lastX, p.y - drag.lastY);
    drag.lastX = p.x;
    drag.lastY = p.y;
    dirty = true;
    requestRender();
  });
  const endDrag = (): void => {
    drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  let rafPending = false;
  function requestRender(): void {
    if (rafPending) return;
    rafPending = true;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 0);
    raf(() => {
      rafPending = false;
      render();
    });
  }

  // ── controls ────────────────────────────────────────────────────────────────────
  q<HTMLButtonElement>('.sbxload').addEventListener('click', () => {
    const v = startSel.value;
    const data = deps.getData();
    const cfg = deps.getCfg();
    if (v.startsWith('recipe:')) {
      const r = getRecipe(v.slice('recipe:'.length));
      if (r) setFigure(r.build(data, cfg));
    } else if (v === 'random') {
      setFigure(randomFigure(Math.floor(Math.random() * 1_000_000) + 1, cfg));
    } else if (v === 'evolve') {
      const f = deps.getEvolveFigure();
      if (f) setFigure(f);
    }
  });
  undoBtn.addEventListener('click', () => doUndo());
  redoBtn.addEventListener('click', () => doRedo());
  q<HTMLButtonElement>('.sbxfit').addEventListener('click', () => {
    view = fitView(fig, deps.getCfg());
    render();
  });
  function doUndo(): void {
    const prev = undo.pop();
    if (!prev) return;
    redo.push(fig);
    fig = prev;
    dirty = true;
    render();
  }
  function doRedo(): void {
    const next = redo.pop();
    if (!next) return;
    undo.push(fig);
    fig = next;
    dirty = true;
    render();
  }
  root.addEventListener('keydown', (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'z') return;
    if ((ev.target as HTMLElement).tagName === 'INPUT') return; // let inputs keep their own undo
    ev.preventDefault();
    if (ev.shiftKey) doRedo();
    else doUndo();
  });
  coordBody.addEventListener('change', (ev) => {
    const input = ev.target as HTMLInputElement;
    if (!input.classList.contains('sbxcoord')) return;
    // An empty or unparseable box reads as '' — and Number('') is 0, which would silently drag
    // the endpoint to the axis. Treat it as "no edit" and restore the shown value.
    const raw = input.value.trim();
    const next =
      raw === ''
        ? fig
        : setCoord(fig, Number(input.dataset.seg), Number(input.dataset.k) as 0 | 1 | 2 | 3, Number(raw));
    if (next === fig) {
      dirty = true;
      input.blur();
      render();
      return;
    }
    pushUndo();
    fig = next;
    dirty = true;
    render();
  });

  return {
    refresh: () => {
      dirty = true;
      render();
    },
    setFigure: (f) => setFigure(f),
    figure: () => Float64Array.from(fig),
  };
}

