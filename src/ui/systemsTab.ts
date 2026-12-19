// src/ui/systemsTab.ts
//
// The SYSTEMS tab (design doc §"Systems tab"): a library of representational systems as cards, and
// the census built in — select cards, press "Compare", read the ranking, the readings that separate
// the baseline from most rivals, and the per-rival term gaps.
//
// One footing with the Database tab (Gabriel, 2026-12-17: "the systems tab should get all its
// scoring options, and the score data, from the database, so they can be freely compared"): the
// cards are described, and the comparison is scored, under the SAME setup the Database tab ranks by
// (ui/systemScores: the Scoring panel over the database readings, in the chosen data family, with
// the view's strengths), on the database's datasets, from the same stored scores. A card's score
// is its database row (mean, ±, bin); a built-in that is a bundled system IS that row. The view's
// controls (data, penalties at 2, bins α) are the same object on both tabs. Only the per-reading
// gaps, which the database does not store, are scored here — on the same setup and datasets.
// Descriptions are read off each system's figure by core/systems/extract — never hand-written.

import type { Config } from '../config';
import type { DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { censusFromDb, censusSteps, distinctiveReadings, type CensusReport } from '../core/systems/census';
import { FAMILY_LABELS } from '../core/systems/database';
import { describeConstant, describeCorrespondence, readingList } from '../core/systems/describe';
import { extractParts, type ExtractedParts } from '../core/systems/extract';
import { missing } from '../core/systems/scoreDb';
import type { RepSystem } from '../core/systems/system';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import { mountDataSeedControl } from './dataSeedControl';
import type { SystemLibrary } from './systemLibrary';
import { mountScoreView, type SystemScores } from './systemScores';

export interface SystemsDeps {
  getCfg(): Config;
  /** Hand a card's figure to the Sandbox, with the data seed it was drawn for. */
  openInSandbox(f: Figure, dataSeed: number): void;
  library: SystemLibrary;
  /** The scores, setup and view shared with the Database tab. */
  scores: SystemScores;
}

export interface SystemsApi {
  refresh(): void;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f3 = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`;

export function mountSystemsTab(root: HTMLElement, deps: SystemsDeps): SystemsApi {
  const lib = deps.library;
  const scores = deps.scores;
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
      <div class="sysintro muted">Each card is a representational system: which readings carry the data, and which are held still. Cards and scores use the same scoring setup, readings and datasets as the Database tab, so the two tabs can be compared directly. Each card's score is its database score: the mean over the database's datasets, its 95% interval, and its rank bin. A card's readings are taken from the system's figure on the dataset chosen below. Systems you add from the Sandbox, Competition, Evolve or Database tab appear after the built-in ones. Tick the systems to compare, then run <b>Compare</b>.</div>
      <div class="sbxbar sysbar"></div>
      <div class="sysgrid"></div>
    </section>
    <aside class="sidepane">
      <div class="panel syscensus">
        <h3>Compare across the database's datasets</h3>
        <div class="sysviewslot"></div>
        <div class="sysctl">
          <label>compare with <select class="sysbase"></select></label>
          <button class="primary sysrun">Compare</button>
        </div>
        <div class="muted sysprogress"></div>
        <div class="sysresult"></div>
      </div>
    </aside>`;
  const grid = root.querySelector('.sysgrid') as HTMLElement;
  // the tab's OWN dataset for the cards' readings and thumbnails (scores are the database's)
  const dataCtl = mountDataSeedControl(root.querySelector('.sysbar') as HTMLElement, deps.getCfg().seeds.data, () => render());
  const baseSel = root.querySelector('.sysbase') as HTMLSelectElement;
  const runBtn = root.querySelector('.sysrun') as HTMLButtonElement;
  const progress = root.querySelector('.sysprogress') as HTMLElement;
  const result = root.querySelector('.sysresult') as HTMLElement;
  mountScoreView(root.querySelector('.sysviewslot') as HTMLElement, scores, deps.getCfg().systems.database.families, FAMILY_LABELS);

  // per-(system, data, setup) description cache: re-extract only when the data or setup changes
  let cacheKey: { data: DataSet; cfg: Config } | null = null;
  const parts = new Map<string, { fig: Figure; parts: ExtractedParts }>();
  function describe(s: RepSystem): { fig: Figure; parts: ExtractedParts } {
    const data = dataCtl.data();
    const cfg = scores.cfg();
    if (!cacheKey || cacheKey.data !== data || cacheKey.cfg.systems !== cfg.systems || cacheKey.cfg !== cfg) {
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

  /** A card's database score: its row's mean, ± and bin (or why it has none). */
  function scoreLine(s: RepSystem): string {
    if (scores.bundleState() === 'loading') return '<span class="systotal muted">loading the database…</span>';
    if (!scores.isRanked(s.id)) return '<span class="systotal muted" title="Systems that need negative coordinates are not ranked in the database">not ranked: draws below or left of the axes</span>';
    const { rows } = scores.ranking();
    const at = rows.findIndex((r) => r.systemId === scores.rowOf(s.id));
    const r = rows[at];
    const n = scores.seeds().length;
    const b = scores.baselineOf(s.id);
    if (!r && b.n >= n && !b.reaches)
      return `<span class="systotal muted" title="The baseline: every data relation carried at least once by a near-perfect, visible reading. Systems below it are not ranked (untick &quot;only systems that reach the baseline&quot; to rank them).">not ranked: below the baseline (carries ${b.baseline.toFixed(2)} relations on average)</span>`;
    if (!r || r.n < n) return `<span class="systotal muted">scoring… (${r?.n ?? 0} of ${n} datasets)</span>`;
    const nBins = rows[rows.length - 1]!.bin;
    return `<span class="systotal muted" title="Database score: mean over ${n} datasets, 95% interval, rank bin (position ${at + 1} of ${rows.length.toLocaleString()} by mean)">${Number.isNaN(r.baseline) ? '' : `baseline ${r.baseline.toFixed(2)} · `}score ${r.mean.toFixed(3)} ±${r.pm.toFixed(3)} · bin ${r.bin} of ${nBins}</span>`;
  }

  function renderCards(): void {
    const cfg = scores.cfg();
    renderBaseOptions();
    grid.innerHTML = systems
      .map((s) => {
        const { parts: p } = describe(s);
        const corr = p.correspondences.map((c) => `<li>${esc(describeCorrespondence(c, cfg))}</li>`).join('');
        const cons = p.constants.map((c) => `<li>${esc(describeConstant(c, cfg))}</li>`).join('');
        return `<div class="syscard" data-id="${s.id}">
          <div class="syshead"><label><input type="checkbox" class="syspick" data-id="${s.id}" ${selected.has(s.id) ? 'checked' : ''}> <b>${esc(s.name)}</b></label>${lib.isUser(s.id) ? ' <span class="systag">yours</span>' : ''}
            ${scoreLine(s)}</div>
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

  // ── the comparison: ranking and term gaps from the database, reading gaps scored here ────
  // A pending comparison waits for the database (the bundle loading, or the fill scoring the
  // chosen systems under this setup), then reports; reading gaps follow in slices.
  let runToken = 0;
  let pending: { token: number; chosen: RepSystem[]; baselineId: string } | null = null;
  /** The ranked system standing for a card (a built-in's bundle twin is that row), under the
   *  card's name: the report scores rows, as the Database tab does. */
  const rowFor = (s: RepSystem): RepSystem => {
    const id = scores.rowOf(s.id);
    const row = id === s.id ? s : (scores.systems().find((x) => x.id === id) ?? s);
    return { ...row, name: s.name };
  };

  function tryReport(): void {
    if (!pending || pending.token !== runToken) return;
    const { token, chosen, baselineId } = pending;
    if (scores.bundleState() === 'loading') {
      progress.textContent = 'Loading the database…';
      return;
    }
    // a system drawing below or left of the axes is not in the database (as on the Database tab)
    const out = chosen.filter((s) => !scores.isRanked(s.id));
    if (out.length) {
      pending = null;
      runBtn.disabled = false;
      progress.textContent = out.some((s) => s.id === baselineId)
        ? `${chosen.find((s) => s.id === baselineId)!.name} is not ranked in the database (it draws below or left of the axes): compare with another system.`
        : `Not ranked in the database (they draw below or left of the axes): ${out.map((s) => s.name).join(', ')}. Untick them to compare the rest.`;
      return;
    }
    const cfg = scores.cfg();
    const seeds = scores.seeds();
    // one row per ranked system (two cards may be the same row: a built-in and its twin)
    const rows = [...new Map(chosen.map((s) => [scores.rowOf(s.id), rowFor(s)] as const)).values()];
    const baseRow = scores.rowOf(baselineId);
    if (rows.length < 2) {
      pending = null;
      runBtn.disabled = false;
      progress.textContent = 'These cards are all the same system in the database: tick another.';
      return;
    }
    const todo = missing(scores.db(), cfg, rows, seeds).length;
    if (todo > 0) {
      scores.ensureFilled();
      progress.textContent = `The database is scoring these systems under this setup: ${todo} of ${rows.length * seeds.length} results to go…`;
      return;
    }
    pending = null;
    runBtn.disabled = false;
    const { rows: all } = scores.ranking();
    const binOf = new Map(all.map((r) => [r.systemId, r.bin] as const));
    const rep = censusFromDb(scores.db(), { systems: rows, baselineId: baseRow, dataSeeds: seeds, cfg, binOf });
    const baseName = chosen.find((s) => s.id === baselineId)!.name;
    const head = (more: string): string => `${rep.datasets} datasets of the database, compared with ${baseName}${more}`;
    result.innerHTML = renderReport(rep, { readingsPending: true });
    progress.textContent = head(': reading which readings set it apart…');
    // reading × relation gaps are not stored: score them on the same setup, datasets and drawings
    const it = censusSteps({ systems: rows, baselineId: baseRow, dataSeeds: seeds, cfg });
    const tick = (): void => {
      if (token !== runToken) return;
      const t0 = Date.now();
      for (;;) {
        const r = it.next();
        if (r.done) {
          const readings = new Map(r.value.separation.map((x) => [x.rivalId, x.readings]));
          const full: CensusReport = { ...rep, separation: rep.separation.map((x) => ({ ...x, readings: readings.get(x.rivalId) ?? [] })) };
          progress.textContent = head('.');
          result.innerHTML = renderReport(full);
          return;
        }
        progress.textContent = head(`: reading which readings set it apart (dataset ${r.value.done} of ${r.value.total})…`);
        if (Date.now() - t0 > 30) break;
      }
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  }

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
    const token = ++runToken;
    pending = { token, chosen, baselineId };
    runBtn.disabled = true;
    result.innerHTML = '';
    tryReport();
  });

  function render(): void {
    tryReport();
    if (!root.isConnected || root.hidden) return;
    renderCards();
  }
  // a view change (either tab), a fill step, the bundle arriving
  scores.subscribe(() => {
    if (pending) tryReport();
    if (pending || !root.isConnected || root.hidden) return;
    renderCards();
  });
  render();
  return { refresh: render };
}

/** The census report as HTML tables (pure: tests call it directly). */
export function renderReport(rep: CensusReport, opts: { readingsPending?: boolean } = {}): string {
  // a report from the score database carries ±95% and the database bin; a live census, the spread
  const fromDb = rep.ranking.some((r) => r.pm !== undefined);
  const ranking = rep.ranking
    .map(
      (r) =>
        `<tr${r.systemId === rep.baselineId ? ' class="sysbaseline"' : ''}>${fromDb ? `<td class="num">${r.bin ?? ''}</td>` : ''}<td>${esc(r.name)}</td><td class="num">${r.mean.toFixed(3)}</td><td class="num">±${(fromDb ? r.pm! : r.sd).toFixed(3)}</td><td class="num">${(100 * r.winRate).toFixed(0)}%</td></tr>`,
    )
    .join('');
  const rankHead = fromDb
    ? '<tr><th title="Rank bin in the whole database (as on the Database tab)">bin</th><th></th><th>mean score</th><th title="95% interval of the mean over the datasets">± (95%)</th><th title="Datasets on which it scores highest of these systems">wins</th></tr>'
    : '<tr><th></th><th>mean score</th><th>spread</th><th>wins</th></tr>';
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
    <table class="sbxterms"><thead>${rankHead}</thead><tbody>${ranking}</tbody></table>
    <h4>Readings that set it apart</h4>
    <div class="muted sysnote2">Readings the compared system uses much better (by at least 0.1 in quality) than most rivals.</div>
    <table class="sbxterms"><thead><tr><th></th><th>rivals beaten</th><th>mean gap</th></tr></thead><tbody>${opts.readingsPending ? '<tr><td class="muted">reading…</td></tr>' : distinct || '<tr><td class="muted">none</td></tr>'}</tbody></table>
    <h4>Where the score gap comes from</h4>
    <div class="muted sysnote2">Average of (compared system − rival) per term. Positive means the compared system gains there. Each row adds up to its total.</div>
    <div class="syswide"><table class="sbxterms"><thead><tr><th></th><th>total</th>${keys.map((k) => `<th>${esc(labels.get(k) ?? k)}</th>`).join('')}</tr></thead><tbody>${gaps}</tbody></table></div>`;
}
