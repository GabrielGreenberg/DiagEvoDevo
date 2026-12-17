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
import { mountDataSeedControl } from './dataSeedControl';
import { N_SEGMENTS, segBase, type Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { RECIPES, getRecipe, randomFigure } from '../core/recipes';
import { scoreExact, type Breakdown } from '../core/score';
import { extractParts } from '../core/systems/extract';
import { defineSystem, refineParts, systemLabel } from '../core/systems/define';
import { describeConstant, describeCorrespondence, readingList } from '../core/systems/describe';

import { competitorSteps, type CompetitorUpdate } from '../optim/competition';
import { constraintsFromParts, holdConstraints, isUsable, levelFromDisplay, type Constraint } from '../core/systems/constraints';
import { describeConstraint } from '../core/systems/describe';
import { carriers } from '../core/measurements/registry';
import type { Role } from '../core/systems/enumerate';
import type { SystemLibrary } from './systemLibrary';
import type { GalleryStore } from './galleryStore';
import { makeEntry, type ClaimKind } from '../core/gallery/gallery';
import { figureBounds, renderCanvas, viewTransform, type Viewport } from './canvas';
import { renderScorePanel } from './scorePanel';
import { compareTerms, summarizeGap, fmtSigned, hitTest, dragHandle, setCoord, type Handle } from './sandboxModel';

export interface SandboxDeps {
  /** The scoring setup to score under (the pending Scoring-panel values). */
  getCfg(): Config;
  /** The figure currently shown on the Evolve tab and the data seed it was made for, if any
   *  (for "Start from: Evolve figure" — the sandbox switches to that dataset too). */
  getEvolveFigure(): { figure: Figure; dataSeed: number } | null;
  /** The shared system library ("Add to Systems"). */
  library: SystemLibrary;
  /** The shared counterexample gallery ("Save to gallery"). */
  gallery: GalleryStore;
}

export interface SandboxApi {
  /** Re-score and redraw (call when the data or scoring setup may have changed, or on tab show). */
  refresh(): void;
  /** Replace the figure (pushes an undo step). With a data seed, the sandbox first switches to
   *  that dataset, so a figure handed over from another tab is scored on the data it was made for. */
  setFigure(f: Figure, dataSeed?: number): void;
  /** The current figure (a copy). */
  figure(): Figure;
  /** Show a one-line note under the figure's system (e.g. why the data differs from a claim's). */
  note(msg: string): void;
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
        <span class="sbxdata"></span>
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
      <div class="panel sbxsystem">
        <h3>This figure's system</h3>
        <div class="sbxsyslist"></div>
        <div class="sbxsysbtns">
          <button class="sbxideal" title="Keep what carries the data, hold everything that varies without carrying anything still, and redraw the figure cleanly (undoable)">Idealize</button>
          <button class="sbxrelax" title="Evolve from this figure under the current scoring setup, with the same optimizer as the Evolve tab">Relax</button>
          <label class="muted">for <input class="seedinput sbxrelaxn" type="number" min="10" max="20000" step="10" value="500"> steps</label>
        </div>
        <div class="sbxsysadd"><input class="sbxsysname" type="text" placeholder="name (optional)"> <button class="sbxaddsys" title="Save this figure's system to your library: it appears on the Systems tab and can be compared across datasets">Add to Systems</button></div>
        <div class="muted sbxsysmsg"></div>
      </div>
      <div class="panel sbxcons">
        <h3>Constraints</h3>
        <div class="muted sbxnote">Tie readings to the data, or hold them still. While <b>hold</b> is on, every edit is followed by the smallest correction that restores them, and Relax evolves only among figures that keep them. Constraints shape the figure; they never change its score.</div>
        <ul class="syslist sbxconslist"></ul>
        <div class="sbxconsadd">
          <select class="sbxconsreading"></select>
          <select class="sbxconsrole">
            <option value="values">carries the values</option>
            <option value="values-reversed">carries the values, reversed</option>
            <option value="order">carries label order</option>
            <option value="still">held still</option>
          </select>
          <input class="seedinput sbxconsval" type="number" step="any" placeholder="free" title="Optional. For values: the scale k (page units per unit of data). For held still: the level (degrees for angles). Empty = free: the solver picks it from the figure.">
          <button class="sbxconsaddbtn">Add</button>
        </div>
        <div class="sbxsysbtns">
          <button class="sbxconsfromsys" title="Constrain the figure to its own system: the lead reading of each correspondence and every reading held still">Use this figure's system</button>
          <button class="sbxconsclear">Clear</button>
          <label><input type="checkbox" class="sbxconshold" checked> hold</label>
        </div>
        <div class="muted sbxconsmsg"></div>
      </div>
      <div class="panel sbxgallery">
        <h3>Save to gallery</h3>
        <div class="muted sbxnote">Record an intuition about this figure as a claim. The Gallery tab judges every claim under the current scoring setup and says whether a weight change could satisfy it or the theory is missing a term.</div>
        <div class="sbxconsadd">
          <input class="sbxsysname sbxgalname" type="text" placeholder="name">
          <select class="sbxgalclaim">
            <option value="below">Bars should beat this</option>
            <option value="atLeast">This should rank at least as high as bars</option>
            <option value="same">This should score about the same as bars</option>
          </select>
        </div>
        <textarea class="sbxgalnote" rows="2" placeholder="Why? In your own words."></textarea>
        <div class="sbxsysbtns"><button class="sbxgalsave">Save to gallery</button></div>
        <div class="muted sbxgalmsg"></div>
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
  const sysList = q<HTMLElement>('.sbxsyslist');
  const sysMsg = q<HTMLElement>('.sbxsysmsg');
  const relaxBtn = q<HTMLButtonElement>('.sbxrelax');
  const relaxN = q<HTMLInputElement>('.sbxrelaxn');
  const nameIn = q<HTMLInputElement>('.sbxsysname');
  // the sandbox's OWN dataset (dataSeedControl): changing it re-scores this tab only
  const dataCtl = mountDataSeedControl(q<HTMLElement>('.sbxdata'), deps.getCfg().seeds.data, () => {
    stopRelax();
    dirty = true;
    renderConstraints();
    render();
  });

  // coordinate table: 12 rows × 4 inputs, built once; values refreshed when not being edited
  coordBody.innerHTML = Array.from({ length: N_SEGMENTS }, (_, i) => {
    const label = dataCtl.data().labels[i] ?? String(i);
    const cells = COORD_NAMES.map(
      (_n, k) => `<td><input class="seedinput sbxcoord" type="number" step="any" data-seg="${i}" data-k="${k}"></td>`,
    ).join('');
    return `<tr><td class="dlabel">${label}</td>${cells}</tr>`;
  }).join('');

  let fig: Figure = getRecipe('bars')!.build(dataCtl.data(), deps.getCfg());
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
    stopRelax();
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
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    renderCanvas(canvas, fig, view, {
      labels: data.labels,
      frame: frameFromConfig(cfg),
      page: cfg.pageBounds,
    });
    if (!dirty) return;
    dirty = false;
    const parts = extractParts(fig, data, cfg);
    const bd = parts.breakdown;
    const bars = barsBreakdown(data, cfg);
    const li = (x: string): string => `<li>${x.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`;
    sysList.innerHTML = `
      <div class="syslbl">Carries</div><ul class="syslist">${parts.correspondences.map((c) => li(describeCorrespondence(c, cfg))).join('') || '<li class="muted">nothing: no reading carries a relation</li>'}</ul>
      <div class="syslbl">Held still</div><ul class="syslist">${parts.constants.map((c) => li(describeConstant(c, cfg))).join('') || '<li class="muted">nothing</li>'}</ul>
      ${parts.free.length ? `<div class="sysfree muted">varies but carries nothing: ${readingList(parts.free, cfg)}</div>` : ''}`;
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
    stopRelax('Stopped: you moved the figure.');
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
    if (!drag) return;
    drag = null;
    applyHold(); // the drag and its correction are ONE undo step (pushed at pointerdown)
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
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    if (v.startsWith('recipe:')) {
      const r = getRecipe(v.slice('recipe:'.length));
      if (r) setFigure(r.build(data, cfg));
    } else if (v === 'random') {
      setFigure(randomFigure(Math.floor(Math.random() * 1_000_000) + 1, cfg));
    } else if (v === 'evolve') {
      const f = deps.getEvolveFigure();
      if (f) {
        dataCtl.set(f.dataSeed);
        setFigure(f.figure);
      }
    }
    applyHold();
  });
  q<HTMLButtonElement>('.sbxideal').addEventListener('click', () => {
    stopRelax();
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    const before = scoreExact(fig, data, cfg).total;
    const p = refineParts(fig, data, cfg);
    if (!p.correspondences.length) {
      sysMsg.textContent = 'Nothing to idealize: no reading carries a relation in this figure.';
      return;
    }
    setFigure(p.idealized, false);
    const after = scoreExact(fig, data, cfg).total;
    const bits = [
      `Idealized: score ${before.toFixed(3)} → ${after.toFixed(3)}.`,
      p.free.length ? `Held still: ${readingList(p.free, cfg)}.` : '',
      p.entailed.length ? `Still varies because the system makes it: ${readingList(p.entailed, cfg)}.` : '',
    ];
    sysMsg.textContent = bits.filter(Boolean).join(' ');
  });

  // Relax: evolve from the current figure (a single-trajectory Session started at it), in slices
  let relax: { it: Generator<CompetitorUpdate, CompetitorUpdate, void>; token: number } | null = null;
  let relaxToken = 0;
  function stopRelax(msg?: string): void {
    if (!relax) return;
    relax = null;
    relaxToken++;
    relaxBtn.textContent = 'Relax';
    if (msg) sysMsg.textContent = msg;
  }
  relaxBtn.addEventListener('click', () => {
    if (relax) {
      stopRelax('Stopped.');
      return;
    }
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    const n = Math.max(10, Math.min(20000, Math.round(Number(relaxN.value) || 500)));
    const before = scoreExact(fig, data, cfg).total;
    pushUndo();
    const token = ++relaxToken;
    const cs = active();
    relax = { it: competitorSteps({ id: 0, figureSeed: 1, dataSeed: data.seed, maxSteps: n, cfg, start: Array.from(fig), ...(cs.length ? { constraints: cs } : {}) }, 10), token };
    relaxBtn.textContent = 'Stop';
    const tick = (): void => {
      if (!relax || relax.token !== token) return;
      const t0 = Date.now();
      for (;;) {
        const r = relax.it.next();
        fig = Float64Array.from(r.value.figure);
        dirty = true;
        if (r.done) {
          render();
          stopRelax(`Relaxed for ${r.value.steps} steps: score ${before.toFixed(3)} → ${r.value.total.toFixed(3)}.`);
          return;
        }
        sysMsg.textContent = `Relaxing… step ${r.value.steps}, score ${r.value.total.toFixed(3)}`;
        if (Date.now() - t0 > 40) break;
      }
      render();
      setTimeout(tick, 0);
    };
    tick();
  });

  q<HTMLButtonElement>('.sbxaddsys').addEventListener('click', () => {
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    const def = defineSystem(fig, data, cfg, nameIn.value);
    deps.library.add(def);
    nameIn.value = '';
    sysMsg.textContent = `Added “${def.name}” to your systems (${systemLabel(def.parts, cfg)}). It is on the Systems tab.`;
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
    applyHold();
    render();
  });

  // ── constraints (core/systems/constraints.ts: a partial system, held by the same solver) ──────
  const consList = q<HTMLElement>('.sbxconslist');
  const consReading = q<HTMLSelectElement>('.sbxconsreading');
  const consRole = q<HTMLSelectElement>('.sbxconsrole');
  const consVal = q<HTMLInputElement>('.sbxconsval');
  const consHold = q<HTMLInputElement>('.sbxconshold');
  const consMsg = q<HTMLElement>('.sbxconsmsg');
  let constraints: Constraint[] = [];
  /** The constraints in force: hold is on, and each one's reading is switched on. */
  const active = (): Constraint[] => (consHold.checked ? constraints.filter((k) => isUsable(k, deps.getCfg())) : []);
  function applyHold(): void {
    const cs = active();
    if (!cs.length) return;
    const r = holdConstraints(cs, fig, dataCtl.data(), deps.getCfg());
    fig = r.figure;
    dirty = true;
    consMsg.textContent = r.worst <= 1 ? '' : `Could not satisfy every constraint exactly (worst miss ${r.worst.toFixed(1)}× the agreement tolerance): some may conflict.`;
    requestRender();
  }
  function renderConstraints(): void {
    const cfg = deps.getCfg();
    const keep = consReading.value;
    consReading.innerHTML = carriers(cfg).map((c) => `<option value="${c.id}">${c.label}</option>`).join('');
    if (keep && carriers(cfg).some((c) => c.id === keep)) consReading.value = keep;
    const esc = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    consList.innerHTML =
      constraints
        .map((k, i) => {
          const off = !isUsable(k, cfg);
          return `<li${off ? ' class="muted" title="its reading is switched off (or cannot take this role), so it is not applied"' : ''}>${esc(describeConstraint(k, cfg))} <button class="scdel sbxconsdel" data-i="${i}" title="remove this constraint">×</button></li>`;
        })
        .join('') || '<li class="muted">none</li>';
  }
  function setConstraints(next: Constraint[]): void {
    stopRelax();
    constraints = next;
    renderConstraints();
    if (active().length) {
      pushUndo();
      applyHold();
    }
  }
  q<HTMLButtonElement>('.sbxconsaddbtn').addEventListener('click', () => {
    const cfg = deps.getCfg();
    const c = carriers(cfg).find((x) => x.id === consReading.value);
    if (!c) return;
    const role = consRole.value as Role;
    const k: Constraint = { reading: c.id, role };
    const raw = consVal.value.trim();
    if (raw !== '' && Number.isFinite(Number(raw))) {
      if (role === 'still') k.level = levelFromDisplay(c, Number(raw));
      else if ((role === 'values' || role === 'values-reversed') && c.unitClass !== 'angle') k.scale = Math.abs(Number(raw));
    }
    if (!isUsable(k, cfg)) {
      consMsg.textContent = `${c.label} can't go below zero, so it can't carry the values reversed.`;
      return;
    }
    consVal.value = '';
    // one constraint per reading: a new one replaces the old
    setConstraints([...constraints.filter((x) => x.reading !== k.reading), k]);
  });
  consList.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('.sbxconsdel') as HTMLElement | null;
    if (!b) return;
    const i = Number(b.dataset.i);
    constraints = constraints.filter((_, j) => j !== i);
    renderConstraints();
  });
  q<HTMLButtonElement>('.sbxconsfromsys').addEventListener('click', () => {
    const parts = extractParts(fig, dataCtl.data(), deps.getCfg());
    const next = constraintsFromParts(parts);
    if (!next.length) {
      consMsg.textContent = 'This figure has no system to hold: nothing carries a relation and nothing is held still.';
      return;
    }
    setConstraints(next);
  });
  q<HTMLButtonElement>('.sbxconsclear').addEventListener('click', () => {
    constraints = [];
    consMsg.textContent = '';
    renderConstraints();
  });
  consHold.addEventListener('change', () => {
    if (consHold.checked && active().length) {
      pushUndo();
      applyHold();
    }
  });
  renderConstraints();

  // ── save to gallery (core/gallery/gallery.ts) ────────────────────────────────────────────────
  q<HTMLButtonElement>('.sbxgalsave').addEventListener('click', () => {
    const data = dataCtl.data();
    const cfg = deps.getCfg();
    const nameEl = q<HTMLInputElement>('.sbxgalname');
    const noteEl = q<HTMLTextAreaElement>('.sbxgalnote');
    const claim = q<HTMLSelectElement>('.sbxgalclaim').value as ClaimKind;
    const e = makeEntry(fig, data.seed, claim, nameEl.value, noteEl.value, cfg);
    deps.gallery.add(e);
    nameEl.value = '';
    noteEl.value = '';
    q<HTMLElement>('.sbxgalmsg').textContent = `Saved “${e.name}” to the gallery: under the current setup the claim ${e.status === 'holds' ? 'holds' : 'fails'}. See the Gallery tab.`;
  });

  return {
    refresh: () => {
      dirty = true;
      renderConstraints();
      render();
    },
    setFigure: (f, dataSeed) => {
      if (dataSeed !== undefined) dataCtl.set(dataSeed);
      setFigure(f);
    },
    figure: () => Float64Array.from(fig),
    note: (msg) => {
      sysMsg.textContent = msg;
    },
  };
}

