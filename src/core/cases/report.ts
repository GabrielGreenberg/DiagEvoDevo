// src/core/cases/report.ts
//
// A case study as a stand-alone WRITE-UP (`npm run cases` → case-studies/<id>.md + one SVG per
// figure): the question, the drawings, the score table and the term breakdown, generated from the
// same CaseResult the Case studies tab shows, so the document and the tab can never disagree. The
// generated record (JSON) is stored next to it, stamped with the date and commit, so earlier
// numbers stay on file as the score changes.

import type { Figure } from '../figure';
import type { Config } from '../../config';
import { caseDrawing, caseView, neighbourSigns, type CaseResult, type CaseSetup, type CaseStudy } from './cases';

const f3 = (x: number): string => (Math.abs(x) < 5e-4 ? '0.000' : x.toFixed(3));
const signed = (x: number): string => (Math.abs(x) < 5e-4 ? '0.000' : `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`);

/** A figure as a small SVG over the view box (y up): the frame axes and the segments. */
export function figureSvg(fig: Figure, cfg: Config, view: { minX: number; minY: number; maxX: number; maxY: number }, width = 360): string {
  const pad = 6;
  const s = (width - 2 * pad) / (view.maxX - view.minX);
  const height = Math.round(2 * pad + (view.maxY - view.minY) * s);
  const X = (x: number): string => (pad + (x - view.minX) * s).toFixed(2);
  const Y = (y: number): string => (height - pad - (y - view.minY) * s).toFixed(2);
  const [ox, oy] = cfg.frame.origin;
  const segs: string[] = [];
  for (let i = 0; i + 3 < fig.length; i += 4)
    segs.push(`<line x1="${X(fig[i]!)}" y1="${Y(fig[i + 1]!)}" x2="${X(fig[i + 2]!)}" y2="${Y(fig[i + 3]!)}" stroke="#1f4e9c" stroke-width="4"/>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<line x1="${X(view.minX)}" y1="${Y(oy!)}" x2="${X(view.maxX)}" y2="${Y(oy!)}" stroke="#9aa0aa" stroke-width="1"/>`,
    `<line x1="${X(ox!)}" y1="${Y(view.minY)}" x2="${X(ox!)}" y2="${Y(view.maxY)}" stroke="#9aa0aa" stroke-width="1"/>`,
    ...segs,
    '</svg>',
  ].join('\n');
}

/** Every figure of a case drawn on dataset `seed`, all on one view box: figure id → SVG. */
export function caseSvgs(c: CaseStudy, seed: number, base: Config, width?: number): Record<string, string> {
  const view = caseView(c, seed, base);
  return Object.fromEntries(c.figures.map((f) => {
    const { fig, cfg } = caseDrawing(c, f, seed, base);
    return [f.id, figureSvg(fig, cfg, view, width)];
  }));
}

export interface ReportMeta {
  date: string;
  commit: string;
  /** Path (relative to the markdown) of each figure's drawing. */
  image(figureId: string): string;
}

/** The case study as markdown. */
export function caseMarkdown(c: CaseStudy, r: CaseResult, meta: ReportMeta): string {
  const L: string[] = [];
  L.push(`# ${c.title}`, '');
  L.push(`_Generated ${meta.date} from commit ${meta.commit} by \`npm run cases\`. Scores are from the theory as it stood then._`, '');
  L.push(c.question, '');
  L.push('## The figures', '');
  for (const f of c.figures) L.push(`**${f.label}${f.family ? ` (${FAMILY_SHORT[f.family] ?? f.family})` : ''}.** ${f.note}`, '', `![${f.label}](${meta.image(f.id)})`, '');
  L.push(`Drawn on dataset ${r.displaySeed}. Every figure is a recipe, so it is redrawn the same way on every dataset.`, '');
  L.push('## Scores', '');
  L.push('| Figure | ' + c.setups.map((s) => `${s.label}: dataset ${r.displaySeed}`).join(' | ') + ' | ' + c.setups.map((s) => `${s.label}: mean of ${r.datasets.length}`).join(' | ') + ' |');
  L.push('|---|' + c.setups.map(() => '---:').join('|') + '|' + c.setups.map(() => '---:').join('|') + '|');
  for (const f of c.figures) {
    const disp = c.setups.map((s) => f3(r.display[f.id]![s.id]!.total));
    const mean = c.setups.map((s) => {
      const m = r.means[f.id]?.[s.id];
      return m ? `${f3(m.mean)} ± ${m.pm.toFixed(3)}` : '…';
    });
    L.push(`| ${f.label} | ${disp.join(' | ')} | ${mean.join(' | ')} |`);
  }
  L.push('', '± is the 95% interval of the mean over the datasets.', '');
  L.push('## Where each score comes from', '');
  for (const s of c.setups) {
    L.push(`### ${s.label}`, '', s.help, '');
    const keys = [...new Set(c.figures.flatMap((f) => r.display[f.id]![s.id]!.terms.filter((t) => Math.abs(t.value) >= 5e-4).map((t) => t.key)))];
    const label = new Map(c.figures.flatMap((f) => r.display[f.id]![s.id]!.terms.map((t) => [t.key, t.label] as const)));
    L.push('| Term | ' + c.figures.map((f) => f.label).join(' | ') + ' |');
    L.push('|---|' + c.figures.map(() => '---:').join('|') + '|');
    for (const k of keys) L.push(`| ${label.get(k)} | ` + c.figures.map((f) => signed(r.display[f.id]![s.id]!.terms.find((t) => t.key === k)?.value ?? 0)).join(' | ') + ' |');
    L.push('| **Total** | ' + c.figures.map((f) => `**${f3(r.display[f.id]![s.id]!.total)}**`).join(' | ') + ' |', '');
    const charged = c.figures.some((f) => r.display[f.id]![s.id]!.charged.length);
    if (charged) {
      L.push('What the meaningless-variation penalty charges (the four costliest readings):', '');
      for (const f of c.figures)
        L.push(`- ${f.label}: ` + r.display[f.id]![s.id]!.charged.slice(0, 4).map((x) => `${x.label} ${signed(-x.cost)}`).join(', '));
      L.push('');
    }
  }
  if (c.analysis) {
    L.push('## Analysis', '', `_Written ${c.analysis.asOf}, about the numbers as they were then._`, '');
    for (const sec of c.analysis.sections) L.push(`### ${sec.heading}`, '', ...sec.paragraphs.flatMap((p) => [p, '']));
  }
  return L.join('\n');
}


// ── the comparison grid (Gabriel 2026-12-21: "each diagram and then underneath rows of the kind of
// assumptions … a normalized bar … a wedge or equivalence … easy to visually read") ─────────────

const FAMILY_SHORT: Record<string, string> = { logUniform: 'Log-spread data', spaced: 'Well-spaced data', uniform: 'Uniform data' };

/** The grid's CSS (class prefix cg-): shared by the HTML page and the Case studies tab. */
export const GRID_CSS = `
  .cg-wrap { overflow-x: auto; }
  .cg { display: grid; gap: 6px 0; align-items: center; }
  .cg-fam { grid-row: 1; font-size: 12px; font-weight: 600; color: #667085; text-transform: uppercase; letter-spacing: .04em; border-bottom: 2px solid #c8ccd4; padding-bottom: 2px; }
  .cg-fig { text-align: center; padding: 0 4px; }
  .cg-fig svg { width: 100%; height: auto; display: block; border: 1px solid #e4e7ec; border-radius: 8px; background: #fff; }
  .cg-name { font-weight: 600; font-size: 13px; margin-top: 4px; color: #1d2230; }
  .cg-row { font-size: 13px; font-weight: 600; color: #1d2230; padding-right: 10px; }
  .cg-row small { display: block; font-weight: 400; color: #667085; }
  .cg-cell { background: #fff; border: 1px solid #e4e7ec; border-radius: 8px; padding: 6px 8px; margin: 0 4px; }
  .cg-score { font-variant-numeric: tabular-nums; font-size: 15px; font-weight: 600; color: #1d2230; }
  .cg-pm { font-size: 11px; color: #667085; font-weight: 400; }
  .cg-track { height: 8px; background: #eef0f3; border-radius: 4px; margin-top: 5px; overflow: hidden; }
  .cg-bar { height: 100%; background: #1f4e9c; border-radius: 0 4px 4px 0; }
  .cg-sign { text-align: center; font-size: 22px; font-weight: 700; color: #1d2230; }
  .cg-sign.cg-eq { color: #98a2b3; }
  .cg-key { font-size: 12px; color: #667085; margin-top: 8px; }
`;

/** Diagrams as columns, one row per setup: each cell the mean score (± 95%) and a bar scaled to
 *  the row's highest score (rows are not comparable: extra-matches credit changes the scale); a
 *  >, < or ≈ between neighbours on the same data family (cases.ts neighbourSigns). `svgs`: figure
 *  id → drawing. `setups`: the rows (default: the case's). */
export function caseGridHtml(c: CaseStudy, r: CaseResult, svgs: Readonly<Record<string, string>>, base: Config, setups: readonly CaseSetup[] = c.setups): string {
  const n = c.figures.length;
  const fam = (i: number): string | null => c.figures[i]!.family ?? null;
  const cols: string[] = ['minmax(120px, 170px)'];
  for (let i = 0; i < n; i++) {
    cols.push('minmax(112px, 220px)');
    if (i + 1 < n) cols.push(fam(i) === fam(i + 1) ? '30px' : '26px');
  }
  const minWidth = 120 + 112 * n + 30 * (n - 1); // narrower screens scroll sideways
  const col = (i: number): number => 2 + 2 * i; // grid column of figure i (1-based)
  const H: string[] = [`<div class="cg-wrap"><div class="cg" style="grid-template-columns:${cols.join(' ')};min-width:${minWidth}px">`];
  let row = 1;
  if (c.figures.some((f) => f.family)) {
    // one header over each run of figures on the same family
    for (let i = 0; i < n; ) {
      let j = i;
      while (j + 1 < n && fam(j + 1) === fam(i)) j++;
      H.push(`<div class="cg-fam" style="grid-column:${col(i)} / ${col(j) + 1}">${esc(FAMILY_SHORT[fam(i) ?? ''] ?? fam(i) ?? '')}</div>`);
      i = j + 1;
    }
    row++;
  }
  H.push(`<div style="grid-row:${row};grid-column:1"></div>`);
  c.figures.forEach((f, i) => H.push(`<div class="cg-fig" style="grid-row:${row};grid-column:${col(i)}" title="${esc(f.note)}">${svgs[f.id] ?? ''}<div class="cg-name">${esc(f.label)}</div></div>`));
  row++;
  for (const s of setups) {
    H.push(`<div class="cg-row" style="grid-row:${row};grid-column:1" title="${esc(s.help)}">${esc(s.label)}</div>`);
    const means = c.figures.map((f) => r.means[f.id]?.[s.id]);
    const top = Math.max(...means.map((m) => m?.mean ?? -Infinity));
    c.figures.forEach((f, i) => {
      const m = means[i];
      const w = m && top > 0 ? Math.max(0, m.mean / top) * 100 : 0;
      H.push(
        `<div class="cg-cell" style="grid-row:${row};grid-column:${col(i)}" data-fig="${esc(f.id)}" data-setup="${esc(s.id)}">` +
          (m ? `<span class="cg-score">${f3(m.mean)}</span> <span class="cg-pm">± ${m.pm.toFixed(3)}</span><div class="cg-track"><div class="cg-bar" style="width:${w.toFixed(1)}%"></div></div>` : '<span class="cg-pm">…</span>') +
          '</div>',
      );
    });
    neighbourSigns(c, r, s.id, base).forEach((g, i) => {
      if (!g) return;
      const tip = `difference ${signed(g.diff)} ± ${g.pm.toFixed(3)} (paired over ${r.datasets.length} datasets)`;
      H.push(`<div class="cg-sign${g.sign === '≈' ? ' cg-eq' : ''}" style="grid-row:${row};grid-column:${col(i) + 1}" title="${esc(tip)}">${g.sign}</div>`);
    });
    row++;
  }
  H.push('</div></div>');
  H.push(
    `<div class="cg-key">Each score is the mean over ${r.datasets.length} datasets (± its 95% interval). Bars are scaled to the highest score in their row; compare within a row only, since extra-matches credit puts scores on a different scale. Between neighbours: &gt; or &lt; when the paired difference is more than ${base.cases.aboutEqual} and its 95% interval excludes 0, otherwise ≈. Hover a sign for the difference.</div>`,
  );
  return H.join('');
}

// ── HTML ────────────────────────────────────────────────────────────────────────────────────────

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PAGE_CSS = `
  :root { --ink: #1d2230; --muted: #667085; --line: #e4e7ec; --accent: #1f4e9c; --bg: #f7f8fa; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  main { max-width: 1040px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { font-size: 30px; line-height: 1.2; margin: 0 0 6px; }
  h2 { font-size: 20px; margin: 36px 0 10px; padding-top: 8px; border-top: 1px solid var(--line); }
  h3 { font-size: 16px; margin: 18px 0 6px; }
  .stamp { color: var(--muted); font-size: 13px; margin-bottom: 18px; }
  .question { font-size: 18px; background: #fff; border-left: 4px solid var(--accent); padding: 12px 16px; border-radius: 6px; }
  .figs { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
  .fig { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 12px; }
  .fig svg { width: 100%; height: auto; display: block; margin: 6px 0; }
  .fig .name { font-weight: 600; }
  .fig .note { color: var(--muted); font-size: 13px; }
  .setups { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
  .setup { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; font-size: 14px; }
  .tablewrap { overflow-x: auto; }
  table { border-collapse: collapse; background: #fff; border: 1px solid var(--line); border-radius: 10px; font-size: 14px; min-width: 100%; }
  th, td { padding: 8px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: bottom; }
  th { font-size: 13px; color: var(--muted); font-weight: 600; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.total td { font-weight: 700; border-top: 2px solid var(--line); }
  .pm { color: var(--muted); font-size: 12px; }
  .small { color: var(--muted); font-size: 13px; }
  .analysis { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 6px 18px 12px; }
  @media print { body { background: #fff; } main { padding: 0; } h2 { break-after: avoid; } .fig, .setup, table { break-inside: avoid; } }
`;

/** The case study as ONE self-contained HTML page (drawings inline as SVG; no external files), for
 *  viewing anywhere and printing to PDF. `svgs` maps figure id → its drawing (figureSvg). */
export function caseHtml(c: CaseStudy, r: CaseResult, meta: Omit<ReportMeta, 'image'>, svgs: Readonly<Record<string, string>>, base: Config): string {
  const H: string[] = [];
  H.push(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c.title)}</title><style>${PAGE_CSS}${GRID_CSS}</style></head><body><main>`);
  H.push(`<h1>${esc(c.title)}</h1><div class="stamp">Scores generated ${esc(meta.date)} from commit ${esc(meta.commit)}, under the theory as it stood then. Drawings on dataset ${r.displaySeed}; means over ${r.datasets.length} datasets.</div>`);
  H.push(`<div class="question">${esc(c.question)}</div>`);
  // the trend first (Gabriel finds rows of numbers hard to take in): the comparison grid
  H.push(`<h2>At a glance</h2>${caseGridHtml(c, r, svgs, base)}`);
  if (c.analysis) {
    H.push(`<h2>Analysis</h2><div class="analysis"><p class="small">Written ${esc(c.analysis.asOf)}, about the numbers as they were then.</p>`);
    for (const sec of c.analysis.sections) H.push(`<h3>${esc(sec.heading)}</h3>${sec.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}`);
    H.push('</div>');
  }
  H.push(`<h2>The figures</h2><div class="figs">${c.figures.map((f) => `<div class="fig"><div class="name">${esc(f.label)}${f.family ? ` <span class="pm">${esc(FAMILY_SHORT[f.family] ?? f.family)}</span>` : ''}</div>${svgs[f.id] ?? ''}<div class="note">${esc(f.note)}</div></div>`).join('')}</div>`);
  H.push(`<h2>The scoring setups</h2><div class="setups">${c.setups.map((s) => `<div class="setup"><b>${esc(s.label)}</b><br>${esc(s.help)}</div>`).join('')}</div>`);
  H.push(`<h2>Where each score comes from</h2><p class="small">Term by term on dataset ${r.displaySeed} (one dataset, so these differ a little from the means above); the terms sum to the total.</p>`);
  for (const s of c.setups) {
    const cells = c.figures.map((f) => r.display[f.id]![s.id]!);
    const keys = [...new Set(cells.flatMap((x) => x.terms.filter((t) => Math.abs(t.value) >= 5e-4).map((t) => t.key)))];
    const label = new Map(cells.flatMap((x) => x.terms.map((t) => [t.key, t.label] as const)));
    H.push(`<h3>${esc(s.label)}</h3><div class="tablewrap"><table><tr><th>Term</th>${c.figures.map((f) => `<th class="num">${esc(f.label)}</th>`).join('')}</tr>`);
    for (const k of keys) H.push(`<tr><td>${esc(label.get(k) ?? k)}</td>${cells.map((x) => `<td class="num">${signed(x.terms.find((t) => t.key === k)?.value ?? 0)}</td>`).join('')}</tr>`);
    H.push(`<tr class="total"><td>Total</td>${cells.map((x) => `<td class="num">${f3(x.total)}</td>`).join('')}</tr></table></div>`);
    if (cells.some((x) => x.charged.length)) {
      // the costliest readings across the case, one row each, so the figures compare reading by reading
      const ids = [...new Set(cells.flatMap((x) => x.charged.slice(0, 4).map((y) => y.id)))];
      const name = new Map(cells.flatMap((x) => x.charged.map((y) => [y.id, y.label] as const)));
      H.push(`<p class="small">What the meaningless-variation penalty charges, by reading:</p><div class="tablewrap"><table><tr><th>Reading</th>${c.figures.map((f) => `<th class="num">${esc(f.label)}</th>`).join('')}</tr>`);
      for (const id of ids) H.push(`<tr><td>${esc(name.get(id) ?? id)}</td>${cells.map((x) => `<td class="num">${signed(-(x.charged.find((y) => y.id === id)?.cost ?? 0))}</td>`).join('')}</tr>`);
      H.push('</table></div>');
    }
  }
  H.push(`<p class="small" style="margin-top:28px">Generated by <code>npm run cases</code>. The same case is live in the app’s Case studies tab.</p></main></body></html>`);
  return H.join('');
}
