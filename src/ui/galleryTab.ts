// src/ui/galleryTab.ts
//
// The GALLERY tab (design doc §"Counterexample gallery"): every claim in the gallery, judged under
// the CURRENT scoring setup (the Scoring panel as it stands), so changing a weight shows at once
// which intuitions the score now respects. A violated claim is diagnosed exactly
// (core/gallery/gallery.ts): TUNING — the smallest change to the bonus and penalty weights that
// would make it hold — or a MISSING TERM — no setting of those weights can.

import type { Config } from '../config';
import { evaluateEntry, tuningMoves, CLAIM_TEXT, type GalleryEntry, type Verdict } from '../core/gallery/gallery';
import { frameFromConfig } from '../core/frame';
import type { Figure } from '../core/figure';
import { getSystem } from '../core/systems/builtins';
import { LINEAR_KEYS } from '../core/systems/scoreDb';
import { boundsOf, learnableWeights } from '../weightSets';
import { figureBounds, renderCanvas, type Viewport } from './canvas';
import type { GalleryStore } from './galleryStore';

export interface GalleryDeps {
  getCfg(): Config;
  gallery: GalleryStore;
  openInSandbox(f: Figure, dataSeed: number): void;
}

export interface GalleryApi {
  refresh(): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sgn = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`;
const fmtW = (v: number): string => (v === 0 ? 'off' : v >= 0.01 ? v.toFixed(2) : v.toPrecision(2));

export function mountGalleryTab(root: HTMLElement, deps: GalleryDeps): GalleryApi {
  root.innerHTML = `
    <section class="tabpage galpane">
      <div class="sysintro muted">Each card is an intuitive claim about how a figure should rank against a reference system, judged under the current scoring setup. When a claim fails, the diagnosis says whether some setting of the bonus and penalty weights would fix it (<b>tuning</b>) or none can (<b>missing term</b>: the theory needs another ingredient). Save new claims from the Sandbox. Claims in the repo are checked on every test run.</div>
      <div class="galsummary"></div>
      <div class="galbtns"><button class="galexport" title="Download the claims you saved, to merge into src/core/gallery/entries.json">Export your claims</button></div>
      <div class="galgrid"></div>
    </section>`;
  const grid = root.querySelector('.galgrid') as HTMLElement;
  const summary = root.querySelector('.galsummary') as HTMLElement;

  // verdicts per (entry, cfg): diagnosis runs a small optimization, so cache it
  let memo: { cfg: Config; v: Map<string, Verdict> } | null = null;
  const ls = learnableWeights(LINEAR_KEYS);
  const bounds = boundsOf(ls);
  const verdict = (e: GalleryEntry): Verdict => {
    const cfg = deps.getCfg();
    if (!memo || memo.cfg !== cfg) memo = { cfg, v: new Map() };
    let v = memo.v.get(e.id);
    if (!v) memo.v.set(e.id, (v = evaluateEntry(e, cfg, bounds)));
    return v;
  };

  function diagnosisHtml(v: Verdict, cfg: Config): string {
    const d = v.diagnosis;
    if (d.kind === 'holds') return '';
    if (d.kind === 'missing-term') return `<div class="galdiag galmissing"><b>Missing term.</b> No setting of the bonus and penalty weights makes this claim hold. Something the score does not measure decides it.</div>`;
    if (d.kind === 'unknown') return '';
    const label = new Map(ls.map((l) => [l.key, l.label]));
    const moves = tuningMoves(d.weights, cfg, ls.map((l) => l.key)).map((m) => `${esc(label.get(m.key) ?? m.key)} ${fmtW(m.from)} → ${fmtW(m.to)}`);
    return `<div class="galdiag galtuning"><b>Tuning.</b> It would hold with ${moves.join(', ') || 'a tiny change'} (the smallest change that works).</div>`;
  }

  function render(): void {
    if (!root.isConnected || root.hidden) return;
    const cfg = deps.getCfg();
    const all = deps.gallery.all();
    const vs = all.map((e) => ({ e, v: verdict(e) }));
    const held = vs.filter((x) => x.v.holds).length;
    const missing = vs.filter((x) => x.v.diagnosis.kind === 'missing-term').length;
    summary.textContent = all.length
      ? `${all.length} claim${all.length === 1 ? '' : 's'}: ${held} hold${held === 1 ? 's' : ''}, ${all.length - held} fail${all.length - held === 1 ? 's' : ''} under the current setup${missing ? ` (${missing} need${missing === 1 ? 's' : ''} a missing term)` : ''}.`
      : 'No claims yet. Build or load a figure in the Sandbox and use “Save to gallery”.';
    grid.innerHTML = vs
      .map(({ e, v }) => {
        const refName = getSystem(e.reference)?.name ?? e.reference;
        const user = deps.gallery.isUser(e.id);
        return `<div class="syscard galcard ${v.holds ? 'galok' : 'galbad'}" data-id="${esc(e.id)}">
          <div class="syshead"><b>${esc(e.name)}</b> <span class="systag">${user ? 'yours' : 'repo'}</span>
            <span class="galverdict ${v.holds ? 'pos' : 'neg'}">${v.holds ? 'holds' : 'fails'}</span></div>
          <canvas class="systhumb galthumb" data-id="${esc(e.id)}"></canvas>
          <div class="galclaim">Claim: ${esc(CLAIM_TEXT[e.claim](refName.toLowerCase()))}.</div>
          <div class="muted">this ${v.total.toFixed(3)} · ${esc(refName.toLowerCase())} ${v.refTotal.toFixed(3)} · difference ${sgn(v.gap)} (data seed ${e.dataSeed})</div>
          ${diagnosisHtml(v, cfg)}
          ${e.note ? `<div class="sysnote muted">${esc(e.note)}</div>` : ''}
          ${!user && e.status === 'known-violation' ? '<div class="muted galknown">Recorded as a known violation under Default.</div>' : ''}
          <div class="sysbtns"><button class="galopen" data-id="${esc(e.id)}">Open in Sandbox</button>${user ? `<button class="galremove" data-id="${esc(e.id)}">Remove</button>` : ''}</div>
        </div>`;
      })
      .join('');
    const frame = frameFromConfig(cfg);
    for (const c of grid.querySelectorAll<HTMLCanvasElement>('canvas.galthumb')) {
      const e = all.find((x) => x.id === c.dataset.id);
      if (!e) continue;
      const fig = Float64Array.from(e.figure);
      const b = figureBounds(fig, frame);
      const m = 0.08 * Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
      const view: Viewport = { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
      renderCanvas(c, fig, view, { frame, page: cfg.pageBounds, pad: 6, lineWidth: 2 });
    }
  }

  grid.addEventListener('click', (ev) => {
    const el = ev.target as HTMLElement;
    const open = el.closest('.galopen') as HTMLElement | null;
    const rm = el.closest('.galremove') as HTMLElement | null;
    const e = deps.gallery.all().find((x) => x.id === (open ?? rm)?.dataset.id);
    if (!e) return;
    if (rm) deps.gallery.remove(e.id);
    else if (open) deps.openInSandbox(Float64Array.from(e.figure), e.dataSeed);
  });
  root.querySelector('.galexport')!.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(deps.gallery.user(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'diagram-evolver-gallery.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  deps.gallery.subscribe(() => refresh());
  render();
  // Judging runs a small optimization per failed claim: render only while the tab is shown (the
  // app calls refresh again when it is opened), never in the background on every setup change.
  const refresh = (): void => {
    if (!root.hidden) render();
  };
  return { refresh };
}
