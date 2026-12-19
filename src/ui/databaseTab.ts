// src/ui/databaseTab.ts
//
// The DATABASE tab (Gabriel, 2026-12-11: "a database of all possible systems … we don't need all
// possible readings, just these"): every complete system over the database readings (config
// systems.database.readings), found by `npm run enumerate -- --database` and scored on a fixed set
// of datasets by `npm run database` (core/systems/database.ts; bundled as database.json), plus the
// built-in systems and the ones in your library — ranked by their average score.
//
// The ranking is always over the DATABASE readings with the scoring options you have now (the
// Scoring panel; the readings switched on in the app are a separate choice). A weight change
// re-ranks at once from stored raw terms. A structural option the bundle was not scored under is
// scored here in the background — your systems, the built-ins and the `fillTop` best bundled systems
// under Default; "Score all" does the rest — and kept (localStorage) apart from the bundle.

import type { Config } from '../config';
import type { ScoringValues } from '../scoringOptions';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { allCarriers } from '../core/measurements/registry';
import { FAMILY_LABELS, databaseCfg } from '../core/systems/database';
import { familyLabel } from '../core/systems/families';
import { LINEAR_KEYS, linearWeights, missing, rank, type RankRow, type ScoreDbData } from '../core/systems/scoreDb';
import { learnWeights, marginRows, summarize, weightRanges, type SweepSummary } from '../core/systems/sweep';
import type { RepSystem } from '../core/systems/system';
import { exportScoreDb, importScoreDb, saveScoreDb } from '../persistence/scoreDb';
import { boundsOf, learnableWeights, makeWeightSet, representable, valuesWithWeights, type WeightSet } from '../weightSets';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import type { SystemLibrary } from './systemLibrary';
import { mountScoreView, type SystemScores } from './systemScores';

export interface DatabaseDeps {
  getCfg(): Config;
  /** Hand a figure to the Sandbox, with the data seed it was drawn for. */
  openInSandbox(f: Figure, dataSeed: number): void;
  library: SystemLibrary;
  /** The scores, setup and view shared with the Systems tab. The ranking shows a column per
   *  weight set (scores.setCfgs). */
  scores: SystemScores;
  /** The full scoring setup a set of values stands for. */
  cfgForValues(values: ScoringValues): Config;
  /** The scoring values as the panel stands (what a learned set starts from). */
  currentValues(): ScoringValues;
  saveWeightSet(set: WeightSet): void;
}

export interface DatabaseApi {
  refresh(): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function mountDatabaseTab(root: HTMLElement, deps: DatabaseDeps): DatabaseApi {
  root.innerHTML = `
    <section class="syspane dbpane">
      <div class="sysintro muted">Every complete representational system over the database readings, each drawn by the solver and scored on the same datasets, ranked by its average score under the scoring options you have now. A complete system fixes four independent readings per segment: each is held still, carries label order, or carries the values. Change a weight and the ranking updates at once. The built-in systems and the ones in your library are ranked with them.</div>
      <div class="muted dbinfo"></div>
      <div class="dbviewslot"></div>
      <div class="sysctl"><label>find <input class="dbfilter" type="search" placeholder="e.g. length, tilt, Bar"></label> <label title="One row per family: what the data controls in the drawings (length, position, angle; what is held still), whichever way the figure points and wherever its still parts sit. The row shows the family's best system; open it for the rest. x↔y twin: the same drawings with x and y swapped."><input type="checkbox" class="dbgroup" checked> group by family</label> <label title="Show only systems whose drawings hold every reading exactly, the held-still ones included. A loose system's key says a reading is held still, but its best drawing lets it drift (e.g. a tilt said to be still that wanders a little), so its score is for a drawing its key does not describe. Built-ins and your systems are always shown. The Systems tab ranks under the same choice."><input type="checkbox" class="dbexact"> exact systems only</label> <span class="muted dbbars"></span></div>
      <div class="syswide"><table class="sbxterms dbtable"><thead><tr><th title="Rank bin: the systems in one bin cannot be told apart from the bin's leader on these datasets (one-sided paired t-test, Holm-corrected at 5%); every system in the next bin is shown worse than this bin's leader.">bin</th><th></th><th>system</th><th title="Baseline: how many data relations the system carries at least once (a near-perfect, visible reading), averaged over the datasets. 2.00 = carries both on every dataset.">baseline</th><th>mean score</th><th title="95% interval of the mean over the datasets. ≈ before a rank: not reliably different from the system above.">± (95%)</th><th>wins</th><th title="bin under the Default scoring setup (in this view)">Default</th><th></th></tr></thead><tbody></tbody></table></div>
      <div class="sysctl"><button class="dbmore">Show more</button></div>
    </section>
    <aside class="sidepane">
      <div class="panel sysrank">
        <h3>Database</h3>
        <div class="muted sysrankinfo"></div>
        <div class="sysctl"><button class="dbscoreall" hidden>Score all</button></div>
        <details class="sysbysets"><summary class="muted">Ranks under each weight set</summary>
          <div class="muted sysnote2">Rank of each shown system under every weight set (hover a rank for its mean score). Save weight sets from the Scoring panel's “save as…”.</div>
          <div class="syswide"><table class="sbxterms syssettable"><thead></thead><tbody></tbody></table></div>
        </details>
        <details class="syslearn"><summary class="muted">Learn a weight set</summary>
          <div class="muted sysnote2">The smallest change to the current weights under which the chosen system beats every other scored system on every dataset (by at least <span class="syslearnmargin"></span>).</div>
          <div class="sysctl"><label>make <select class="syslearntarget"></select> win</label> <button class="syslearnrun">Learn</button></div>
          <div class="syslearnout"></div>
        </details>
        <div class="sysrankbtns"><button class="sysdbexport" title="Download the scores computed here (not the bundled ones) as a JSON file">Export database</button> <label class="sysdbimportlbl"><span class="filebtn">Import…</span><input type="file" accept=".json,application/json" class="sysdbimport" hidden></label></div>
      </div>
    </aside>
    <div class="dbpop" hidden>
      <div class="dbpopbox" role="dialog" aria-modal="true" aria-labelledby="dbpoptitle">
        <div class="dbpophead"><span class="dbpoptitle" id="dbpoptitle"></span><button class="dbpopclose" title="Close (Esc)" aria-label="Close">×</button></div>
        <div class="muted dbpopspec"></div>
        <canvas class="dbpopcanvas"></canvas>
      </div>
    </div>`;
  const q = <T extends HTMLElement>(sel: string): T => root.querySelector(sel) as T;
  const info = q<HTMLElement>('.dbinfo');
  const barsLine = q<HTMLElement>('.dbbars');
  const filter = q<HTMLInputElement>('.dbfilter');

  const body = q<HTMLElement>('.dbtable tbody');
  const moreBtn = q<HTMLButtonElement>('.dbmore');
  const rankInfo = q<HTMLElement>('.sysrankinfo');
  const scoreAllBtn = q<HTMLButtonElement>('.dbscoreall');
  const setHead = q<HTMLElement>('.syssettable thead');
  const setBody = q<HTMLElement>('.syssettable tbody');
  let shown = deps.getCfg().systems.database.show;
  const scores = deps.scores;
  const groupBox = q<HTMLInputElement>('.dbgroup');
  const exactBox = q<HTMLInputElement>('.dbexact');
  /** Families opened in the grouped view (family keys). */
  const opened = new Set<string>();
  mountScoreView(q<HTMLElement>('.dbviewslot'), scores, deps.getCfg().systems.database.families, FAMILY_LABELS);
  const cfgNow = (): Config => scores.cfg();
  const seeds = (): number[] => scores.seeds();
  const systems = (): RepSystem[] => scores.systems();
  const db = (): ScoreDbData => scores.db();
  const ranking = (): { rows: RankRow[]; def: Map<string, number> } => scores.ranking();
  const rowOf = (id: string): string => scores.rowOf(id);
  const isBuiltin = (id: string): boolean => scores.isBuiltin(id);
  const refFigure = (s: RepSystem): Figure => scores.figure(s);
  q<HTMLButtonElement>('.dbscoreall').addEventListener('click', () => scores.ensureFilled(true));

  const readingLabel = (id: string): string => allCarriers(deps.getCfg()).find((c) => c.id === id)?.label ?? id;
  /** The four readings that DEFINE an enumerated system and their roles (the name only says what
   *  carries the data, so two systems can share a name and differ here). */
  const specLine = (s: RepSystem | undefined): string =>
    s && s.id.startsWith('enum-') ? `<div class="muted dbstill">${esc(s.note.replace(/^Found by enumeration: /, '').replace(/\.$/, ''))}</div>` : '';

  const unpackedSetups = (): number => scores.bundleSetups();
  function renderInfo(): void {
    const cfg = deps.getCfg();
    const names = cfg.systems.database.readings.map(readingLabel).join(', ');
    const bundle = scores.bundle();
    if (scores.bundleState() === 'loading') info.textContent = 'Loading the database…';
    else if (!bundle) info.textContent = `No bundled database: run npm run database. Ranking the built-in systems and yours over the database readings (${names}).`;
    else
      info.textContent = `${bundle.systems.length.toLocaleString()} complete systems over ${bundle.readings.length} readings (${bundle.readings.map(readingLabel).join(', ')}), from ${bundle.enumeration.specCount.toLocaleString()} candidates (${bundle.enumeration.feasible.toLocaleString()} could be drawn exactly${bundle.enumeration.uncanonical ? `, ${bundle.enumeration.uncanonical.toLocaleString()} of them not at the standard levels and left out` : ''}${bundle.enumeration.outOfSpace ? `, ${bundle.enumeration.outOfSpace.toLocaleString()} of those only with negative coordinates, which are not allowed` : ''}). Each is drawn canonically: order at evenly spaced positions, held-still readings at standard levels (on the axis; horizontal, 45° or vertical), the score choosing among them. Each is scored on ${bundle.seeds.length} datasets under every combination of the Scoring panel's switches (${unpackedSetups()} distinct setups; strengths re-rank instantly, other numbers are scored here).`;
  }

  function renderRanking(): void {
    const cfg = cfgNow();
    const sys = systems();
    const byId = new Map(sys.map((s) => [s.id, s]));
    const { rows, def } = ranking();
    const total = sys.length;
    // scored = every dataset stored, ranked or not (a system below the baseline is scored, then left out)
    const todo = new Set(missing(db(), cfg, sys, seeds()).map((m) => m.system.id));
    const scored = sys.filter((s) => !todo.has(s.id)).length;
    const ranked = new Set(rows.map((r) => r.systemId));
    const below = sys.filter((s) => !todo.has(s.id) && !ranked.has(s.id)).length;
    const nSetups = Object.keys(db().setups).length;
    rankInfo.textContent =
      `${scored.toLocaleString()} of ${total.toLocaleString()} systems scored on all ${seeds().length} datasets under this scoring setup` +
      (scores.filling() ? ', scoring more…' : '.') +
      (below ? ` ${below.toLocaleString()} below the baseline (some relation not carried at least once) left out.` : '') +
      ` The database holds ${nSetups} scoring setup${nSetups === 1 ? '' : 's'}.` +
      (scores.view().exactOnly && scores.looseCount() ? ` ${scores.looseCount().toLocaleString()} loose systems hidden.` : '');
    scoreAllBtn.hidden = scored >= total || scores.filling()?.all === true;
    if (!scoreAllBtn.hidden) scoreAllBtn.textContent = `Score all ${total.toLocaleString()} under this setup (about ${Math.max(1, Math.round((missing(db(), cfg, sys, seeds()).length * cfg.systems.database.secondsPerCell) / 60))} min)`;
    const barsAt = rows.findIndex((r) => r.systemId === rowOf('bars'));
    const nBins = rows.length ? rows[rows.length - 1]!.bin : 0;
    barsLine.textContent = barsAt >= 0 ? `Bar chart is in bin ${rows[barsAt]!.bin} of ${nBins} (${rows.filter((r) => r.bin === rows[barsAt]!.bin).length} systems in it; position ${barsAt + 1} of ${rows.length.toLocaleString()} by mean).` : '';
    const needle = filter.value.trim().toLowerCase();
    const hay = (r: RankRow): string => `${r.name} ${byId.get(r.systemId)?.note ?? ''}`.toLowerCase();
    const hits = rows.map((r, i) => ({ r, i })).filter(({ r }) => !needle || hay(r).includes(needle));
    // grouped: one row per family (its best system, rows being sorted by mean), the rest on demand
    type Shown = { r: RankRow; i: number; fam?: { key: string; size: number; leader: boolean; twin: boolean } };
    let page: Shown[];
    let more: boolean;
    if (groupBox.checked) {
      const fams = new Map<string, { r: RankRow; i: number }[]>();
      for (const h of hits) {
        const s = byId.get(h.r.systemId);
        const k = s ? scores.familyOf(s).key : `?${h.r.systemId}`;
        (fams.get(k) ?? fams.set(k, []).get(k)!).push(h);
      }
      const groups = [...fams].slice(0, shown);
      more = fams.size > shown;
      page = groups.flatMap(([key, ms]) => {
        const variants = new Set<string>();
        const twinOf = (id: string): boolean => {
          const s = byId.get(id);
          const v = s ? scores.familyOf(s).variant : id;
          const seen = variants.has(v);
          variants.add(v);
          return seen;
        };
        const shownMs = opened.has(key) ? ms : ms.slice(0, 1);
        return shownMs.map((m, j) => ({ ...m, fam: { key, size: ms.length, leader: j === 0, twin: twinOf(m.r.systemId) } }));
      });
    } else {
      page = hits.slice(0, shown);
      more = hits.length > shown;
    }
    moreBtn.hidden = !more;
    const lib = new Set(deps.library.all().map((s) => s.id));
    body.innerHTML = page
      .map((row) => {
        const { r, i } = row;
        const d = def.get(r.systemId);
        const move = d === undefined ? '' : d === r.bin ? `${d}` : `${d} <span class="${d > r.bin ? 'pos' : 'neg'}">${d > r.bin ? '▲' : '▼'}</span>`;
        const builtin = isBuiltin(r.systemId);
        const add = builtin || lib.has(r.systemId) ? '' : `<button class="dbadd" data-id="${esc(r.systemId)}" title="Add to the Systems tab library">Add</button>`;
        const fam = row.fam;
        const famCell = !fam
          ? ''
          : fam.leader
            ? `<div class="dbfam"><b>${esc(familyLabel(fam.key))}</b>${fam.size > 1 ? ` <button class="dbfamtoggle" data-fam="${esc(fam.key)}" title="${opened.has(fam.key) ? 'Hide' : 'Show'} the other systems of this family">${opened.has(fam.key) ? '−' : '+'}${fam.size - 1} more</button>` : ''}</div>`
            : '';
        const cls = [r.systemId === rowOf('bars') ? 'sysbaseline' : '', fam && !fam.leader ? 'dbmember' : ''].filter(Boolean).join(' ');
        return `<tr data-id="${esc(r.systemId)}"${cls ? ` class="${cls}"` : ''}><td class="num" title="position ${i + 1} by mean score">${r.bin}</td><td><canvas class="dbthumb" data-id="${esc(r.systemId)}" title="Click to enlarge"></canvas></td><td>${famCell}${esc(r.name)}${fam?.twin ? ' <span class="systag" title="The same drawings as a system above with x and y swapped">x↔y twin</span>' : ''}${builtin ? ' <span class="systag">built-in</span>' : lib.has(r.systemId) ? ' <span class="systag">yours</span>' : ''}${r.n < seeds().length ? ` <span class="muted">(${r.n})</span>` : ''}${specLine(byId.get(r.systemId))}</td><td class="num">${Number.isNaN(r.baseline) ? '<span class="muted" title="scored before the baseline existed">–</span>' : r.baseline.toFixed(2)}</td><td class="num">${r.mean.toFixed(3)}</td><td class="num" title="spread across datasets (SD) ${r.sd.toFixed(3)}">±${r.pm.toFixed(3)}</td><td class="num">${(100 * r.winRate).toFixed(0)}%</td><td class="num">${move}</td><td><button class="dbopen" data-id="${esc(r.systemId)}">Sandbox</button>${add}</td></tr>`;
      })
      .join('');
    const frame = frameFromConfig(cfg);
    for (const c of body.querySelectorAll<HTMLCanvasElement>('canvas.dbthumb')) {
      const s = byId.get(c.dataset.id!);
      if (!s) continue;
      const fig = refFigure(s);
      const b = figureBounds(fig, frame);
      const m = 0.08 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      const view: Viewport = { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
      renderCanvas(c, fig, view, { frame, page: cfg.pageBounds, pad: 2, lineWidth: 1.5 });
    }
    // one column per weight set: the rank of each SHOWN system under it
    const cols = scores.setCfgs().map(({ set, cfg: c }) => {
      const rs = rank(db(), c, sys, seeds());
      return { set, at: new Map(rs.map((x, j) => [x.systemId, { j, mean: x.mean }])) };
    });
    setHead.innerHTML = `<tr><th></th>${cols.map((c) => `<th title="${esc(c.set.help)}">${esc(c.set.label)}</th>`).join('')}</tr>`;
    setBody.innerHTML = page
      .map(({ r }) => {
        const cells = cols
          .map((c) => {
            const x = c.at.get(r.systemId);
            return x ? `<td class="num" title="mean ${x.mean.toFixed(3)}">${x.j + 1}</td>` : '<td class="num muted">…</td>';
          })
          .join('');
        return `<tr${r.systemId === rowOf('bars') ? ' class="sysbaseline"' : ''}><td>${esc(r.name)}</td>${cells}</tr>`;
      })
      .join('');
    renderLearnTargets(page.map(({ r }) => r));
  }

  // the exact-only choice is part of the shared view (it decides which systems are ranked)
  exactBox.addEventListener('change', () => {
    shown = deps.getCfg().systems.database.show;
    scores.setView({ exactOnly: exactBox.checked });
  });
  groupBox.addEventListener('change', () => {
    shown = deps.getCfg().systems.database.show;
    renderRanking();
  });
  filter.addEventListener('input', () => {
    shown = deps.getCfg().systems.database.show;
    renderRanking();
  });
  moreBtn.addEventListener('click', () => {
    shown += deps.getCfg().systems.database.show;
    renderRanking();
  });
  // ── the enlarged graph: click a thumbnail; close with ×, Esc or a click outside ────────────
  const pop = q<HTMLElement>('.dbpop');
  const popCanvas = q<HTMLCanvasElement>('.dbpopcanvas');
  const closePop = (): void => {
    pop.hidden = true;
    document.removeEventListener('keydown', onPopKey);
  };
  const onPopKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') closePop();
  };
  function openPop(s: RepSystem): void {
    const cfg = cfgNow();
    const frame = frameFromConfig(cfg);
    const fig = refFigure(s);
    q<HTMLElement>('.dbpoptitle').textContent = s.name;
    q<HTMLElement>('.dbpopspec').textContent = s.id.startsWith('enum-') ? s.note.replace(/^Found by enumeration: /, '').replace(/\.$/, '') : s.note;
    pop.hidden = false;
    document.addEventListener('keydown', onPopKey);
    // the whole page (so the axes and the page edge give the graph its place), widened to any overhang
    const b = figureBounds(fig, frame);
    const P = cfg.pageBounds;
    const minX = Math.min(P.x0, b.minX), maxX = Math.max(P.x1, b.maxX), minY = Math.min(P.y0, b.minY), maxY = Math.max(P.y1, b.maxY);
    const m = 0.04 * Math.max(maxX - minX, maxY - minY);
    renderCanvas(popCanvas, fig, { minX: minX - m, minY: minY - m, maxX: maxX + m, maxY: maxY + m }, { frame, page: P, pad: 8, lineWidth: 3 });
    q<HTMLButtonElement>('.dbpopclose').focus();
  }
  q<HTMLButtonElement>('.dbpopclose').addEventListener('click', closePop);
  pop.addEventListener('click', (e) => {
    if (e.target === pop) closePop(); // the backdrop, not the box
  });

  body.addEventListener('click', (e) => {
    const tog = (e.target as HTMLElement).closest('.dbfamtoggle') as HTMLElement | null;
    if (tog) {
      const k = tog.dataset.fam!;
      if (opened.has(k)) opened.delete(k);
      else opened.add(k);
      renderRanking();
      return;
    }
    const el = e.target as HTMLElement;
    const thumb = el.closest('canvas.dbthumb') as HTMLCanvasElement | null;
    if (thumb) {
      const s = systems().find((x) => x.id === thumb.dataset.id);
      if (s) openPop(s);
      return;
    }
    const open = el.closest('.dbopen') as HTMLElement | null;
    const add = el.closest('.dbadd') as HTMLButtonElement | null;
    const s = systems().find((x) => x.id === (open ?? add)?.dataset.id);
    if (!s) return;
    if (open) deps.openInSandbox(refFigure(s), deps.getCfg().seeds.data);
    else if (add) {
      const def = scores.bundledDefinition(s.id);
      if (!def) return;
      deps.library.add(def);
      add.disabled = true;
    }
  });

  // ── learn a weight set (core/systems/sweep.ts) ─────────────────────────────────────────
  const learnTarget = q<HTMLSelectElement>('.syslearntarget');
  const learnOut = q<HTMLElement>('.syslearnout');
  q<HTMLElement>('.syslearnmargin').textContent = String(deps.getCfg().systems.sweep.margin);
  let learned: { values: ScoringValues; targetName: string } | null = null;
  function renderLearnTargets(rows: readonly RankRow[]): void {
    const keep = learnTarget.value || rowOf('bars');
    const opts = [...rows];
    if (!opts.some((r) => r.systemId === keep)) {
      const extra = ranking().rows.find((r) => r.systemId === keep);
      if (extra) opts.unshift(extra);
    }
    learnTarget.innerHTML = opts.map((r) => `<option value="${esc(r.systemId)}">${esc(r.name)}</option>`).join('');
    if (opts.some((r) => r.systemId === keep)) learnTarget.value = keep;
  }
  const fmtW = (v: number): string => (v === 0 ? 'off' : v >= 0.01 ? v.toFixed(2) : v.toPrecision(2));
  const winsLine = (s: SweepSummary): string => `${s.wins} of ${s.datasets} datasets`;
  q<HTMLButtonElement>('.syslearnrun').addEventListener('click', () => {
    const cfg = cfgNow();
    const sys = systems();
    if (scores.filling()) {
      learnOut.innerHTML = '<div class="muted">The database is still scoring this setup; learn when it has finished.</div>';
      return;
    }
    const target = sys.find((s) => s.id === learnTarget.value);
    if (!target) return;
    const ls = learnableWeights(LINEAR_KEYS);
    const keys = ls.map((l) => l.key);
    const bounds = boundsOf(ls);
    // rivals: every system scored on all the datasets under this setup
    const rivals = ranking().rows.filter((r) => r.n === seeds().length).map((r) => r.systemId);
    const rows = marginRows(db(), cfg, target.id, rivals, seeds(), keys);
    const w0 = linearWeights(cfg);
    const before = summarize(rows, w0);
    const values = valuesWithWeights(deps.currentValues(), representable(learnWeights(rows, w0, bounds, cfg.systems.sweep), ls), ls);
    const w = linearWeights(databaseCfg(deps.cfgForValues(values)));
    const after = summarize(rows, w);
    const ranges = weightRanges(rows, w, bounds);
    const changed = ls.some((l) => Math.abs((w[l.key] ?? 0) - (w0[l.key] ?? 0)) > 1e-9);
    const name = target.name;
    const losses = Object.entries(after.lossesTo)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, n]) => `${esc(sys.find((x) => x.id === id)?.name ?? id)} (${n})`)
      .join(', ');
    let head: string;
    if (before.wins === before.datasets && !changed) head = `${esc(name)} already wins on all ${before.datasets} datasets under the current weights: nothing to change. The ranges show how far each weight can move before it loses one.`;
    else if (after.wins === after.datasets) head = `${esc(name)} wins on ${winsLine(after)} with these weights (now ${winsLine(before)}).`;
    else head = `No weights in range make ${esc(name)} win everywhere. The closest: it wins on ${winsLine(after)} (now ${winsLine(before)}), and still loses to ${losses}.`;
    learned = changed ? { values, targetName: name } : null;
    learnOut.innerHTML = `<div class="syslearnhead">${head}</div>
      <table class="sbxterms syslearntable"><thead><tr><th>weight</th><th>now</th><th>learned</th><th title="holding the others, the range over which it keeps every win it has">keeps its wins</th></tr></thead><tbody>${ls
        .map((l) => {
          const r = ranges[l.key]!;
          const moved = Math.abs((w[l.key] ?? 0) - (w0[l.key] ?? 0)) > 1e-9;
          return `<tr><td>${esc(l.label)}</td><td class="num">${fmtW(w0[l.key] ?? 0)}</td><td class="num${moved ? ' pos' : ''}">${fmtW(w[l.key] ?? 0)}</td><td class="num">${r.hi - r.lo < 1e-9 ? `${fmtW(r.lo)} only` : `${fmtW(r.lo)} – ${fmtW(r.hi)}`}</td></tr>`;
        })
        .join('')}</tbody></table>
      ${learned ? `<div class="sysctl"><input class="sbxsysname syslearnname" value="${esc(`${name} wins (learned)`)}"> <button class="syslearnsave">Save as weight set</button></div>` : ''}`;
  });
  learnOut.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.syslearnsave') as HTMLButtonElement | null;
    if (!btn || !learned) return;
    const label = (learnOut.querySelector('.syslearnname') as HTMLInputElement).value;
    deps.saveWeightSet(makeWeightSet(label, learned.values, 'learned', `Learned on the Database tab: the smallest change from the weights you had under which ${learned.targetName} wins on every dataset against every scored system.`));
    btn.disabled = true;
    btn.textContent = 'Saved ✓';
  });

  // ── export / import (your scores only; the bundle ships with the app) ───────────────────
  q<HTMLButtonElement>('.sysdbexport').addEventListener('click', () => {
    const blob = new Blob([exportScoreDb(scores.mine())], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'diagram-evolver-score-database.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  q<HTMLInputElement>('.sysdbimport').addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void file.text().then((txt) => {
      try {
        const added = importScoreDb(scores.mine(), txt);
        saveScoreDb(scores.mine());
        scores.reloadMine();
        rankInfo.textContent = `Imported ${added} results.`;
        renderRanking();
      } catch {
        rankInfo.textContent = 'That file is not a score database.';
      }
    });
  });

  // a view change (either tab), a fill step, the bundle arriving, a library change
  scores.subscribe(() => render());

  function render(): void {
    exactBox.checked = scores.view().exactOnly;
    if (!root.isConnected || root.hidden) return;
    renderInfo();
    scores.ensureFilled();
    renderRanking();
  }
  render();
  return { refresh: render };
}

