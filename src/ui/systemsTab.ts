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
import type { ScoringValues } from '../scoringOptions';
import { boundsOf, learnableWeights, makeWeightSet, representable, valuesWithWeights, type WeightSet } from '../weightSets';
import { learnWeights, marginRows, summarize, weightRanges, type SweepSummary } from '../core/systems/sweep';
import { LINEAR_KEYS, fillSteps, linearWeights, missing, rank, structuralSignature, type RankRow } from '../core/systems/scoreDb';
import { loadScoreDb, saveScoreDb, exportScoreDb, importScoreDb } from '../persistence/scoreDb';
import type { DataSet } from '../core/data';
import type { Figure } from '../core/figure';
import { frameFromConfig } from '../core/frame';
import { censusSteps, defaultSeeds, distinctiveReadings, type CensusReport } from '../core/systems/census';
import { describeConstant, describeCorrespondence, readingList } from '../core/systems/describe';
import { extractParts, type ExtractedParts } from '../core/systems/extract';
import type { RepSystem } from '../core/systems/system';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import type { SystemLibrary } from './systemLibrary';
import { mountEnumeratePanel } from './enumeratePanel';

export interface SystemsDeps {
  getData(): DataSet;
  getCfg(): Config;
  openInSandbox(f: Figure): void;
  library: SystemLibrary;
  /** Every weight set (built-in presets first). The Rankings show a column per set. */
  getWeightSets(): readonly WeightSet[];
  /** The full scoring setup a set of values stands for (with the readings currently in use). */
  cfgForValues(values: ScoringValues): Config;
  /** The scoring values as the panel stands (what a learned set starts from). */
  currentValues(): ScoringValues;
  /** Add a weight set to the global list (Scoring panel chips, rank columns). */
  saveWeightSet(set: WeightSet): void;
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
      <div class="sysintro muted">Each card is a representational system: which readings carry the data, and which are held still. It is read off the system's figure on the current dataset, under the current scoring setup and readings. Systems you add from the Sandbox, Competition or Evolve tab appear after the built-in ones and are redrawn for each dataset by the solver. Tick the systems to compare, then run <b>Compare across datasets</b>.</div>
      <div class="sysgrid"></div>
      <div class="panel sysenum"></div>
    </section>
    <aside class="sidepane">
      <div class="panel sysrank">
        <h3>Rankings</h3>
        <div class="muted sysrankinfo"></div>
        <table class="sbxterms sysranktable"><thead><tr><th>#</th><th></th><th>mean score</th><th>spread</th><th>wins</th><th title="rank under the Default scoring setup">Default</th></tr></thead><tbody></tbody></table>
        <div class="muted sysnote2">Every system's average over the datasets below, from the score database. Change any scoring option (here or on another tab) and the ranking updates: weights re-rank at once; other options are scored once in the background and kept.</div>
        <details class="sysbysets"><summary class="muted">Ranks under each weight set</summary>
          <div class="muted sysnote2">Rank of each system under every weight set (hover a rank for its mean score). Save weight sets from the Scoring panel's “save as…”.</div>
          <div class="syswide"><table class="sbxterms syssettable"><thead></thead><tbody></tbody></table></div>
        </details>
        <details class="syslearn"><summary class="muted">Learn a weight set</summary>
          <div class="muted sysnote2">The smallest change to the current weights under which the chosen system beats every other system on every dataset in the database (by at least <span class="syslearnmargin"></span>). It reads the stored scores, so it is instant.</div>
          <div class="sysctl"><label>make <select class="syslearntarget"></select> win</label> <button class="syslearnrun">Learn</button></div>
          <div class="syslearnout"></div>
        </details>
        <div class="sysrankbtns"><button class="sysdbexport" title="Download the whole score database as a JSON file">Export database</button> <label class="sysdbimportlbl"><span class="filebtn">Import…</span><input type="file" accept=".json,application/json" class="sysdbimport" hidden></label></div>
      </div>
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
  const enumPanel = mountEnumeratePanel(root.querySelector('.sysenum') as HTMLElement, {
    getData: deps.getData,
    getCfg: deps.getCfg,
    library: lib,
    openInSandbox: deps.openInSandbox,
  });
  const nInput = root.querySelector('.sysn') as HTMLInputElement;
  const baseSel = root.querySelector('.sysbase') as HTMLSelectElement;
  const runBtn = root.querySelector('.sysrun') as HTMLButtonElement;
  const progress = root.querySelector('.sysprogress') as HTMLElement;
  const result = root.querySelector('.sysresult') as HTMLElement;
  const rankInfo = root.querySelector('.sysrankinfo') as HTMLElement;
  const rankBody = root.querySelector('.sysranktable tbody') as HTMLElement;
  const setHead = root.querySelector('.syssettable thead') as HTMLElement;
  const setBody = root.querySelector('.syssettable tbody') as HTMLElement;
  nInput.value = String(deps.getCfg().systems.censusDatasets);

  // per-(system, data, cfg) description cache: re-extract only when the data or setup changes
  let cacheKey: { data: DataSet; cfg: Config } | null = null;
  const parts = new Map<string, { fig: Figure; parts: ExtractedParts }>();
  function describe(s: RepSystem): { fig: Figure; parts: ExtractedParts } {
    const data = deps.getData();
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
    if (s) deps.openInSandbox(describe(s).fig);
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

  // ── rankings from the score database ────────────────────────────────────────────
  const db = loadScoreDb();
  // setups per weight set, memoized on the set list and the base setup they inherit readings from
  let setCfgMemo: { sets: readonly WeightSet[]; base: Config; cfgs: Config[] } | null = null;
  const setCfgs = (): { set: WeightSet; cfg: Config }[] => {
    const sets = deps.getWeightSets();
    const base = deps.getCfg();
    const same = setCfgMemo && setCfgMemo.base === base && setCfgMemo.sets.length === sets.length && setCfgMemo.sets.every((w, i) => w === sets[i]);
    if (!same) setCfgMemo = { sets, base, cfgs: sets.map((w) => deps.cfgForValues(w.values)) };
    return sets.map((set, i) => ({ set, cfg: setCfgMemo!.cfgs[i]! }));
  };
  const defaultCfg = (): Config => setCfgs().find((x) => x.set.id === 'default')?.cfg ?? deps.getCfg();
  let filling: { sig: string; token: number } | null = null;
  let fillToken = 0;
  const seedsNow = (): number[] => defaultSeeds(Math.max(1, Math.min(1000, Math.round(Number(nInput.value) || 1))));

  function renderRanking(): void {
    const cfg = deps.getCfg();
    const seeds = seedsNow();
    const rows: RankRow[] = rank(db, cfg, systems, seeds);
    const defRank = new Map(rank(db, defaultCfg(), systems, seeds).map((r, i) => [r.systemId, i + 1]));
    const todo = missing(db, cfg, systems, seeds).length;
    const total = systems.length * seeds.length;
    const nSetups = Object.keys(db.setups).length;
    rankInfo.textContent =
      `${total - todo} of ${total} results stored for this scoring setup (${systems.length} systems × ${seeds.length} datasets)` +
      (filling ? ', scoring the rest…' : '.') +
      ` The database holds ${nSetups} scoring setup${nSetups === 1 ? '' : 's'}.`;
    rankBody.innerHTML = rows
      .map((r, i) => {
        const d = defRank.get(r.systemId);
        const move = d === undefined ? '' : d === i + 1 ? `${d}` : `${d} <span class="${d > i + 1 ? 'pos' : 'neg'}">${d > i + 1 ? '▲' : '▼'}</span>`;
        return `<tr${r.systemId === 'bars' ? ' class="sysbaseline"' : ''}><td class="num">${i + 1}</td><td>${esc(r.name)}${r.n < seeds.length ? ` <span class="muted">(${r.n})</span>` : ''}</td><td class="num">${r.mean.toFixed(3)}</td><td class="num">±${r.sd.toFixed(3)}</td><td class="num">${(100 * r.winRate).toFixed(0)}%</td><td class="num">${move}</td></tr>`;
      })
      .join('');
    // one column per weight set: the rank of each system under it (rows in the current order)
    const cols = setCfgs().map(({ set, cfg: c }) => ({ set, rows: rank(db, c, systems, seeds) }));
    setHead.innerHTML = `<tr><th></th>${cols.map((c) => `<th title="${esc(c.set.help)}">${esc(c.set.label)}</th>`).join('')}</tr>`;
    setBody.innerHTML = rows
      .map((r) => {
        const cells = cols
          .map((c) => {
            const i = c.rows.findIndex((x) => x.systemId === r.systemId);
            return i < 0 ? '<td class="num muted">…</td>' : `<td class="num" title="mean ${c.rows[i]!.mean.toFixed(3)}">${i + 1}</td>`;
          })
          .join('');
        return `<tr${r.systemId === 'bars' ? ' class="sysbaseline"' : ''}><td>${esc(r.name)}</td>${cells}</tr>`;
      })
      .join('');
  }

  /** Score whatever this setup (and the Default reference) is missing, in slices. */
  function ensureFilled(): void {
    const cfg = deps.getCfg();
    const sig = structuralSignature(cfg);
    if (filling?.sig === sig) return;
    const seeds = seedsNow();
    // the current setup first, then every weight set's (distinct structural setups only)
    const seen = new Set<string>();
    const jobs = [cfg, ...setCfgs().map((x) => x.cfg)].filter((c) => {
      const k = structuralSignature(c);
      if (seen.has(k)) return false;
      seen.add(k);
      return missing(db, c, systems, seeds).length > 0;
    });
    if (!jobs.length) {
      filling = null;
      return;
    }
    const token = ++fillToken;
    filling = { sig, token };
    const gens = jobs.map((c) => fillSteps(db, c, systems, seeds));
    let lastSave = Date.now();
    const tick = (): void => {
      if (token !== fillToken) return;
      const t0 = Date.now();
      while (gens.length && Date.now() - t0 < 30) if (gens[0]!.next().done) gens.shift();
      if (Date.now() - lastSave > 3000) {
        saveScoreDb(db);
        lastSave = Date.now();
      }
      if (!gens.length) {
        filling = null;
        saveScoreDb(db);
        ensureFilled(); // systems added (or seeds raised) while this fill ran
      }
      if (root.isConnected && !root.hidden) renderRanking();
      if (gens.length) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  }

  root.querySelector('.sysdbexport')!.addEventListener('click', () => {
    const blob = new Blob([exportScoreDb(db)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'diagram-evolver-score-database.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  root.querySelector('.sysdbimport')!.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void file.text().then((txt) => {
      try {
        const added = importScoreDb(db, txt);
        saveScoreDb(db);
        rankInfo.textContent = `Imported ${added} results.`;
        renderRanking();
      } catch {
        rankInfo.textContent = 'That file is not a score database.';
      }
    });
  });
  nInput.addEventListener('change', () => render());

  // ── learn a weight set from the database (core/systems/sweep.ts) ───────────────────────
  const learnTarget = root.querySelector('.syslearntarget') as HTMLSelectElement;
  const learnOut = root.querySelector('.syslearnout') as HTMLElement;
  (root.querySelector('.syslearnmargin') as HTMLElement).textContent = String(deps.getCfg().systems.sweep.margin);
  let learned: { values: ScoringValues; targetName: string } | null = null;
  const renderLearnTargets = (): void => {
    const keep = learnTarget.value || 'bars';
    learnTarget.innerHTML = systems.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    learnTarget.value = systems.some((s) => s.id === keep) ? keep : systems[0]!.id;
  };
  const fmtW = (v: number): string => (v === 0 ? 'off' : v.toFixed(2));
  const winsLine = (s: SweepSummary): string => `${s.wins} of ${s.datasets} datasets`;
  const lossLine = (s: SweepSummary): string =>
    Object.entries(s.lossesTo)
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => `${esc(systems.find((x) => x.id === id)?.name ?? id)} (${n})`)
      .join(', ');
  root.querySelector('.syslearnrun')!.addEventListener('click', () => {
    const cfg = deps.getCfg();
    const seeds = seedsNow();
    const target = systems.find((s) => s.id === learnTarget.value);
    if (!target) return;
    const todo = missing(db, cfg, systems, seeds).length;
    if (todo > 0) {
      learnOut.innerHTML = `<div class="muted">The database is still scoring ${todo} results for this setup; learn when it has finished.</div>`;
      return;
    }
    const ls = learnableWeights(LINEAR_KEYS);
    const keys = ls.map((l) => l.key);
    const bounds = boundsOf(ls);
    const rows = marginRows(db, cfg, target.id, systems.map((s) => s.id), seeds, keys);
    const w0 = linearWeights(cfg);
    const before = summarize(rows, w0);
    const values = valuesWithWeights(deps.currentValues(), representable(learnWeights(rows, w0, bounds, cfg.systems.sweep), ls), ls);
    // report what the SAVED values actually do (snapped to the panel's steps, gating applied)
    const w = linearWeights(deps.cfgForValues(values));
    const after = summarize(rows, w);
    const ranges = weightRanges(rows, w, bounds);
    const changed = ls.some((l) => Math.abs((w[l.key] ?? 0) - (w0[l.key] ?? 0)) > 1e-9);
    const name = target.name;
    let head: string;
    if (before.wins === before.datasets && !changed)
      head = `${esc(name)} already wins on all ${before.datasets} datasets under the current weights: nothing to change. The ranges show how far each weight can move before it loses one.`;
    else if (after.wins === after.datasets)
      head = `${esc(name)} wins on ${winsLine(after)} with these weights (now ${winsLine(before)}).`;
    else
      head = `No weights in range make ${esc(name)} win everywhere. The closest: it wins on ${winsLine(after)} (now ${winsLine(before)}), and still loses to ${lossLine(after)}.`;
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
    deps.saveWeightSet(makeWeightSet(label, learned.values, 'learned', `Learned: the smallest change from the weights you had under which ${learned.targetName} wins on every stored dataset.`));
    btn.disabled = true;
    btn.textContent = 'Saved ✓';
  });

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    renderCards();
    renderLearnTargets();
    enumPanel.refresh();
    // a NEW setup cancels a fill running for an older one; the database keeps what it finished
    if (filling && filling.sig !== structuralSignature(deps.getCfg())) {
      fillToken++;
      filling = null;
      saveScoreDb(db);
    }
    ensureFilled();
    renderRanking();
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
