// scripts/cases.ts — write every CASE STUDY (core/cases) as a stand-alone write-up
//
//   npm run cases                 every case → case-studies/<id>.md, <id>.html (one self-contained
//                                 page), <id>-<figure>.svg, and a
//                                 dated record case-studies/records/<id>-<date>.json
//   npm run cases -- --case <id>  one case
//
// The write-up is generated from the same evaluation the Case studies tab shows (scores under the
// current theory); the records keep earlier numbers on file as the score changes.

import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { config } from '../src/config';
import { CASES, caseView, evaluateCase, setupCfg } from '../src/core/cases/cases';
import { caseHtml, caseMarkdown, figureSvg } from '../src/core/cases/report';
import { seedToDataSet } from '../src/core/data';

declare const process: { argv: string[] };

const argv = process.argv.slice(2);
const only = argv.includes('--case') ? argv[argv.indexOf('--case') + 1] : undefined;
const dir = 'case-studies';
mkdirSync(`${dir}/records`, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
let commit = 'unknown';
try {
  commit = execSync('git rev-parse --short HEAD').toString().trim();
} catch {
  /* not a git checkout */
}

for (const c of CASES.filter((x) => !only || x.id === only)) {
  const t0 = Date.now();
  const r = evaluateCase(c);
  // drawings: the first setup's cfg (the figures do not depend on the scoring setup)
  const cfg = setupCfg(c.setups[0]!);
  const d = seedToDataSet(config.seeds.data, cfg);
  const view = caseView(c, d, cfg);
  const svgs = Object.fromEntries(c.figures.map((f) => [f.id, figureSvg(f.build(d, cfg), cfg, view)]));
  for (const f of c.figures) writeFileSync(`${dir}/${c.id}-${f.id}.svg`, svgs[f.id]!);
  writeFileSync(`${dir}/${c.id}.md`, caseMarkdown(c, r, { date, commit, image: (id) => `${c.id}-${id}.svg` }));
  writeFileSync(`${dir}/${c.id}.html`, caseHtml(c, r, { date, commit }, svgs));
  writeFileSync(`${dir}/records/${c.id}-${date}.json`, JSON.stringify({ date, commit, ...r }, null, 1));
  console.log(`${c.id}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const f of c.figures)
    console.log(`  ${f.label.padEnd(36)} ` + c.setups.map((s) => `${s.label}: ${r.display[f.id]![s.id]!.total.toFixed(4)} (mean ${r.means[f.id]![s.id]!.mean.toFixed(4)} ± ${r.means[f.id]![s.id]!.pm.toFixed(4)})`).join('   '));
}
