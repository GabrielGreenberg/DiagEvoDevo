// src/core/cases/report.ts
//
// A case study as a stand-alone WRITE-UP (`npm run cases` → case-studies/<id>.md + one SVG per
// figure): the question, the drawings, the score table and the term breakdown, generated from the
// same CaseResult the Case studies tab shows, so the document and the tab can never disagree. The
// generated record (JSON) is stored next to it, stamped with the date and commit, so earlier
// numbers stay on file as the score changes.

import type { Config } from '../../config';
import type { Figure } from '../figure';
import type { CaseResult, CaseStudy } from './cases';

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
  for (const f of c.figures) L.push(`**${f.label}.** ${f.note}`, '', `![${f.label}](${meta.image(f.id)})`, '');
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
  return L.join('\n');
}
