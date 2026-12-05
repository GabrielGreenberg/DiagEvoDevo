// @vitest-environment jsdom
//
// src/ui/scorePanel.test.ts — adversarial checks on the v2 score panel:
//  • plain-English labels only — NO ∥/⊥/∠ glyphs and no 'disp'/'mag' abbreviations anywhere,
//  • salience chip + dimming below the gate, ↑/↓ from signedTau, rung CSS classes used correctly,
//  • 'N tracking' counts DISTINCT carriers with q ≥ 0.9, data-ink penalty row, honest headline,
//  • live converged/capped status line,
//  • COINCIDENCE bonus row (value + weight, only when the term is active) and per-relation
//    "coincident:" pair lines ("aLabel ≡ bLabel eq") that never leak across relations.
// The breakdown is hand-built so every displayed branch is exercised deterministically; a second
// test feeds a REAL scoreExact breakdown to catch drift between the panel and core types.

import { describe, it, expect } from 'vitest';
import { renderScorePanel, type ScorePanelData } from './scorePanel';
import { config, type Config } from '../config';
import { ScaleType } from '../core/scale';
import { scoreExact, type Breakdown, type CarrierScore } from '../core/score';
import { goldenBarChart, wellSeparatedData } from '../core/fixtures';

/** Render helper: coincidenceWeight defaults to 0 (the fixture's disabled-term shape),
 *  coincidenceMode to 'weak' (the config default / pre-mode-snapshot fallback), and the
 *  look-based fields to their certified defaults (unit 'carriers', residue 1, inked weight 0 —
 *  the stale-snapshot fallbacks), so pre-look tests render the pre-look panel untouched. */
function panel(
  root: HTMLElement,
  d: Omit<
    ScorePanelData,
    'coincidenceWeight' | 'coincidenceMode' | 'aggregationUnit' | 'matchBonus' | 'looksResidue' | 'inkedFractionWeight'
  > & {
    coincidenceWeight?: number;
    coincidenceMode?: 'weak' | 'strong';
    aggregationUnit?: 'carriers' | 'looks';
    matchBonus?: boolean;
    looksResidue?: number;
    inkedFractionWeight?: number;
  },
): void {
  renderScorePanel(root, {
    coincidenceWeight: 0,
    coincidenceMode: 'weak',
    aggregationUnit: 'carriers',
    matchBonus: true,
    looksResidue: 1,
    inkedFractionWeight: 0,
    ...d,
  });
}

function row(p: Partial<CarrierScore> & { id: string; label: string }): CarrierScore {
  return {
    stamp: ScaleType.Ratio,
    aliases: [],
    salience: 0.95,
    q: 0.95,
    signedTau: 0.93,
    rungs: [
      { name: 'ord', f: 0.93 },
      { name: 'int', f: 0.88 },
      { name: 'ratio', f: 0.91 },
    ],
    ...p,
  };
}

function fakeBreakdown(): Breakdown {
  const salesRows = [
    row({ id: 'page.displacement.magnitude', label: 'length', aliases: ['frame.displacement.magnitude'] }),
    row({ id: 'frame.hi.projPar', label: 'right x', signedTau: -0.9, q: 0.91 }),
    row({ id: 'frame.lo.projPerp', label: 'lower y', salience: 0.12, q: 0.05 }), // sub-legible → dim
  ];
  const orderRows = [
    row({
      id: 'page.lo.projPar',
      label: 'left x',
      stamp: ScaleType.Interval,
      q: 0.97,
      rungs: [{ name: 'ord', f: 0.97 }],
    }),
  ];
  const mk = (
    key: 'sales' | 'order',
    dataType: ScaleType,
    carriers: CarrierScore[],
    aggregated: number,
  ): Breakdown['relations'][number] => ({
    key,
    dataType,
    aggregated,
    carriers,
  });
  return {
    total: 1.62,
    reward: 1.72,
    penalty: 0.1,
    maxReward: 2,
    quality: 0.86,
    relations: [
      mk('sales', ScaleType.Ratio, salesRows, 0.94),
      mk('order', ScaleType.Ordinal, orderRows, 0.97),
    ],
    penalties: [
      { name: 'spuriousness', value: 0.2, weight: 0.5, weighted: 0.1 },
      { name: 'frozenDof', value: 0.4, weight: 0, weighted: 0 }, // weight 0 → hidden
    ],
    bonuses: { coincidence: 0, relationCoin: [], pairs: [] }, // disabled-term shape (core contract)
    distinctCarriers: 14, // sorted census 2026-07-17 (synthetic fixture mirrors the live counts)
    censusSize: 24,
  };
}

describe('score panel v2', () => {
  it('uses plain-English labels — no v1 glyphs or abbreviations anywhere in the DOM', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 42, status: 'running' });
    const html = root.innerHTML;
    for (const banned of ['∥', '⊥', '∠', 'disp', 'mag', 'projPar', 'projPerp']) {
      expect(html).not.toContain(banned);
    }
    expect(html).toContain('length');
    expect(html).toContain('left x');
    expect(html).toContain('right x');
  });

  it('shows salience chips, dims sub-legible rows, and badges merged page+frame carriers', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 1, status: 'running' });
    const rows = [...root.querySelectorAll('.crow')];
    expect(rows.length).toBe(4);
    const dim = rows.filter((r) => r.classList.contains('dim'));
    expect(dim.length).toBe(1);
    expect(dim[0]!.querySelector('.cname')!.textContent).toContain('lower y');
    expect(dim[0]!.querySelector('.salchip')!.textContent).toBe('0.12');
    const badges = [...root.querySelectorAll('.cbadge')];
    expect(badges.length).toBe(1); // only the aliased carrier
    expect(badges[0]!.textContent).toBe('page+frame');
  });

  it('renders per-rung mini-bars with the right classes and signed τ arrows', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 1, status: 'running' });
    const salesRow = [...root.querySelectorAll('.crow')][0]!; // length, signedTau +0.93
    expect(salesRow.querySelectorAll('.minifill.rung-ord').length).toBe(1);
    expect(salesRow.querySelectorAll('.minifill.rung-int').length).toBe(1);
    expect(salesRow.querySelectorAll('.minifill.rung-ratio').length).toBe(1);
    expect(salesRow.textContent).toContain('↑0.93');
    const reversed = [...root.querySelectorAll('.crow')][1]!; // right x, signedTau −0.9
    expect(reversed.textContent).toContain('↓0.90');
    // ordinal relation: exactly ONE rung bar (height-capped by the data)
    const orderRow = [...root.querySelectorAll('.crow')][3]!;
    expect(orderRow.querySelectorAll('.minibar').length).toBe(1);
    expect(orderRow.querySelectorAll('.minifill.rung-ord').length).toBe(1);
  });

  it('headline: honest quality, distinct-carrier tracking count, data-ink penalty row, status', () => {
    const root = document.createElement('div');
    panel(root, {
      breakdown: fakeBreakdown(),
      steps: 42,
      status: 'running · 1 converged · 2 capped',
    });
    expect(root.querySelector('.qualbar')!.getAttribute('style')).toContain('86.0%');
    // q ≥ 0.9 in any relation: length (.95), right x (.91), left x (.97) = 3 distinct of 14
    expect(root.textContent).toContain('3/14');
    // penalty rows: only weight > 0 terms, labeled data-ink
    const pens = [...root.querySelectorAll('.penrow')];
    expect(pens.length).toBe(1);
    expect(pens[0]!.textContent).toContain('meaningless-variation penalty');
    expect(pens[0]!.textContent).toContain('−0.100');
    expect(root.querySelector('.statusrow')!.textContent).toContain('step 42');
    expect(root.querySelector('.statusrow')!.textContent).toContain('2 capped');
  });

  it('accepts a REAL scoreExact breakdown (no drift between panel and core types)', () => {
    const data = wellSeparatedData();
    const fig = goldenBarChart(data);
    const b = scoreExact(fig, data);
    const root = document.createElement('div');
    panel(root, { breakdown: b, steps: 0, status: 'idle' });
    expect(root.querySelectorAll('.crow').length).toBeGreaterThan(0);
    for (const banned of ['∥', '⊥', '∠', 'projPar', 'projPerp']) {
      expect(root.innerHTML).not.toContain(banned);
    }
    // the golden bar chart's headline is honest and high
    expect(b.quality).toBeGreaterThan(0.5);
  });
});

describe('score panel: coincidence bonus (config.bonuses.coincidence)', () => {
  /** The disabled-term fixture with the bonus term ACTIVE (core-contract shapes). */
  function withBonus(): Breakdown {
    const b = fakeBreakdown();
    b.total = 1.84; // reward − penalty + coincidence
    b.bonuses = {
      coincidence: 0.32,
      relationCoin: [
        { key: 'sales', value: 0.75 },
        { key: 'order', value: 0.32 },
      ],
      // sorted by contribution, best first; ≤ 4 per relation, > 0.01 only (core truncation)
      pairs: [
        { key: 'sales', a: 'hi.y', b: 'len', aLabel: 'upper y', bLabel: 'length', eq: 0.98, contribution: 0.75 },
        { key: 'sales', a: 'rise', b: 'len', aLabel: '|rise|', bLabel: 'length', eq: 0.91, contribution: 0.6 },
        { key: 'order', a: 'lo.x', b: 'hi.x', aLabel: 'left x', bLabel: 'right x', eq: 1.0, contribution: 0.32 },
      ],
    };
    return b;
  }

  it('renders NO bonus row and NO coincident lines when the term is disabled (weight 0 shape)', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 1, status: 'running' });
    expect(root.querySelector('.bonusrow')).toBeNull();
    expect(root.querySelector('.coinline')).toBeNull();
  });

  it('renders the bonus row (MODE + value + weight, like the data-ink row) when active', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: withBonus(), steps: 1, status: 'running', coincidenceWeight: 0.3 });
    const row = root.querySelector('.bonusrow')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('agreement bonus (same number)'); // names the running formula
    expect(row.textContent).toContain('strength 0.3');
    expect(row.textContent).toContain('+0.320'); // the WEIGHTED term that enters total, shown +
    // …and the data-ink penalty row is still there, untouched
    const pens = [...root.querySelectorAll('.penrow')].filter((p) => !p.classList.contains('bonusrow'));
    expect(pens.length).toBe(1);
    expect(pens[0]!.textContent).toContain('meaningless-variation penalty');
  });

  it('names STRONG mode on the bonus row when the breakdown was scored under it', () => {
    const root = document.createElement('div');
    panel(root, {
      breakdown: withBonus(),
      steps: 1,
      status: 'running',
      coincidenceWeight: 0.2,
      coincidenceMode: 'strong',
    });
    const row = root.querySelector('.bonusrow')!;
    expect(row.textContent).toContain('agreement bonus (same ink)');
    expect(row.textContent).not.toContain('(weak)');
    expect(row.textContent).toContain('strength 0.2');
  });

  it('lists each relation\'s top pairs as "aLabel ≡ bLabel eq" under THAT relation only', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: withBonus(), steps: 1, status: 'running', coincidenceWeight: 0.3 });
    const sections = [...root.querySelectorAll('.assign')];
    const sales = sections[0]!;
    const order = sections[1]!;
    const salesLine = sales.querySelector('.coinline')!;
    expect(salesLine.textContent).toContain('agree:');
    expect(salesLine.textContent).toContain('upper y = length 0.98');
    expect(salesLine.textContent).toContain('|rise| = length 0.91');
    // ADVERSARIAL: the order relation's pair must NOT leak into the sales line (key filter)
    expect(salesLine.textContent).not.toContain('left x');
    const orderLine = order.querySelector('.coinline')!;
    expect(orderLine.textContent).toContain('left x = right x 1.00');
    expect(orderLine.textContent).not.toContain('length');
  });

  it('STRONG pairs append their ink-path overlap; no-path (angle-fallback) pairs do not', () => {
    const b = withBonus();
    // strong-mode core contract: path-bearing pairs carry `overlap`; angle-class pairs (weak
    // fallback — no linear ink-path) omit it even in strong mode
    b.bonuses.pairs[0]!.overlap = 0.97;
    b.bonuses.pairs[1]!.overlap = 0.12;
    // pairs[2] (order relation) stays overlap-less: the angle-fallback shape
    const root = document.createElement('div');
    panel(root, {
      breakdown: b,
      steps: 1,
      status: 'running',
      coincidenceWeight: 0.2,
      coincidenceMode: 'strong',
    });
    const salesLine = root.querySelectorAll('.coinline')[0]!;
    expect(salesLine.textContent).toContain('upper y = length 0.98 · ink 0.97');
    expect(salesLine.textContent).toContain('|rise| = length 0.91 · ink 0.12'); // shown even when low
    const orderLine = root.querySelectorAll('.coinline')[1]!;
    expect(orderLine.textContent).toContain('left x = right x 1.00');
    expect(orderLine.textContent).not.toContain('ink'); // no fabricated overlap on fallback pairs
  });

  it('a REAL default-config scoreExact breakdown shows the bonus row and coincident lines', () => {
    const data = wellSeparatedData();
    const b = scoreExact(goldenBarChart(data), data); // defaults: the term is active
    expect(b.bonuses.relationCoin.length).toBeGreaterThan(0);
    expect(b.bonuses.pairs.length).toBeGreaterThan(0);
    const root = document.createElement('div');
    panel(root, { breakdown: b, steps: 0, status: 'idle', coincidenceWeight: 0.3 });
    expect(root.querySelector('.bonusrow')!.textContent).toContain(
      `+${b.bonuses.coincidence.toFixed(3)}`,
    );
    expect(root.querySelectorAll('.coinline').length).toBeGreaterThan(0);
    expect(root.querySelector('.coinline')!.textContent).toContain(' = ');
  });

  it('a REAL STRONG-mode scoreExact breakdown renders overlaps on its pair lines (no core drift)', () => {
    const cfg: Config = {
      ...config,
      bonuses: {
        ...config.bonuses,
        coincidence: { ...config.bonuses.coincidence, mode: 'strong' },
      },
    };
    const data = wellSeparatedData();
    const b = scoreExact(goldenBarChart(data), data, cfg);
    const withOverlap = b.bonuses.pairs.filter((p) => p.overlap !== undefined);
    expect(withOverlap.length).toBeGreaterThan(0); // grounded bars have path-bearing pairs
    const root = document.createElement('div');
    panel(root, {
      breakdown: b,
      steps: 0,
      status: 'idle',
      coincidenceWeight: cfg.bonuses.coincidence.weight,
      coincidenceMode: 'strong',
    });
    expect(root.querySelector('.bonusrow')!.textContent).toContain('agreement bonus (same ink)');
    const lines = [...root.querySelectorAll('.coinline')].map((l) => l.textContent!).join('\n');
    for (const p of withOverlap) {
      // every displayed overlap is the CORE's number, verbatim at 2 decimals
      expect(lines).toContain(`${p.aLabel} = ${p.bLabel} ${p.eq.toFixed(2)} · ink ${p.overlap!.toFixed(2)}`);
    }
  });

  it('tolerates a STALE persisted breakdown with no bonuses field (Load of a pre-bonus save)', () => {
    const stale = fakeBreakdown() as Partial<Breakdown>;
    delete stale.bonuses;
    const root = document.createElement('div');
    panel(root, { breakdown: stale as Breakdown, steps: 1, status: 'loaded' });
    expect(root.querySelector('.bonusrow')).toBeNull();
    expect(root.querySelector('.coinline')).toBeNull();
    expect(root.querySelector('.inkrow')).toBeNull(); // pre-look saves have no inked term either
    expect(root.querySelector('.inkline')).toBeNull();
    expect(root.querySelectorAll('.crow').length).toBe(4); // the rest of the panel is intact
  });
});

describe('score panel: look-based aggregation naming (config.aggregation.unit)', () => {
  /** The disabled-term fixture with the LOOKS-mode breakdown fields the core emits. */
  function withLooks(): Breakdown {
    const b = fakeBreakdown();
    for (const rel of b.relations) {
      rel.effectiveLooks = rel.key === 'sales' ? 2.44 : 1.0;
      for (const m of rel.carriers) m.lookWeight = 0.81;
    }
    return b;
  }

  it('renders the certified default WITHOUT any look vocabulary (bit-stable rendering)', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 1, status: 'running' });
    expect(root.innerHTML).not.toContain('(looks)');
    expect(root.innerHTML).not.toContain('effective looks');
    expect(root.querySelector('.areward')!.getAttribute('title')).toContain('every other faithful reading adds');
  });

  it('matchBonus=false: the aggregate tooltip names the best-only softmax mean, never "LSE" (2026-07-21 fix)', () => {
    // The tooltip used to claim "LSE-aggregated relation score" while the running aggregation was
    // the best-only softmax-weighted mean (config.aggregation.matchBonus=false) — the one string
    // on the carriers path that named a formula other than the one running (pre-existing wording,
    // verification pass 2026-07-21). The panel never lies about which objective produced a number.
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 1, status: 'running', matchBonus: false });
    const title = root.querySelector('.areward')!.getAttribute('title')!;
    expect(title).toContain('only the best reading counts');
    expect(title).toContain('extra matches are switched off');
    expect(title).not.toContain('LSE');
    // everything else about the carriers rendering is unchanged — no look vocabulary appears
    expect(root.innerHTML).not.toContain('(looks)');
    expect(root.innerHTML).not.toContain('effective looks');
  });

  it('names the LOOKS unit on every relation aggregate and shows the effective look count', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: withLooks(), steps: 1, status: 'running', aggregationUnit: 'looks' });
    const rewards = [...root.querySelectorAll('.areward')];
    expect(rewards.length).toBe(2);
    for (const r of rewards) {
      expect(r.textContent).toContain('(looks)'); // the aggregate names the unit that produced it
      expect(r.getAttribute('title')).toContain('same ink count once');
      expect(r.getAttribute('title')).toContain('earns 1 of full credit'); // the knob shown like a weight
    }
    const lines = [...root.querySelectorAll('.matchline')].map((l) => l.textContent!);
    expect(lines[0]).toContain('2.4 effective looks'); // sales: the core's Σc_i, 1 decimal
    expect(lines[1]).toContain('1.0 effective looks');
  });

  it('shows the residue it was given on the looks tooltip (not a hardcoded 1)', () => {
    const root = document.createElement('div');
    panel(root, {
      breakdown: withLooks(),
      steps: 1,
      status: 'running',
      aggregationUnit: 'looks',
      looksResidue: 0.5,
    });
    expect(root.querySelector('.areward')!.getAttribute('title')).toContain('earns 0.5 of full credit');
  });

  it('ADVERSARIAL: a breakdown carrying effectiveLooks must NOT be named looks under a carriers cfg', () => {
    // the panel names the cfg's objective, never guesses from stray breakdown fields (the
    // threading contract: aggregationUnit comes from the cfg the breakdown was scored under)
    const root = document.createElement('div');
    panel(root, { breakdown: withLooks(), steps: 1, status: 'running', aggregationUnit: 'carriers' });
    expect(root.innerHTML).not.toContain('(looks)');
    expect(root.innerHTML).not.toContain('effective looks');
  });

  it('a REAL looks-mode scoreExact breakdown renders the core numbers verbatim (no drift)', () => {
    const cfg: Config = {
      ...config,
      aggregation: { ...config.aggregation, unit: 'looks' },
    };
    const data = wellSeparatedData();
    const b = scoreExact(goldenBarChart(data), data, cfg);
    for (const rel of b.relations) expect(rel.effectiveLooks).toBeDefined(); // core contract
    const root = document.createElement('div');
    panel(root, {
      breakdown: b,
      steps: 0,
      status: 'idle',
      coincidenceWeight: cfg.bonuses.coincidence.weight,
      coincidenceMode: 'strong',
      aggregationUnit: 'looks',
      looksResidue: cfg.aggregation.looks.residue,
    });
    const lines = [...root.querySelectorAll('.matchline')].map((l) => l.textContent!).join('\n');
    for (const rel of b.relations) {
      expect(lines).toContain(`${rel.effectiveLooks!.toFixed(1)} effective looks`);
    }
    expect(root.querySelectorAll('.areward').length).toBe(b.relations.length);
    for (const r of root.querySelectorAll('.areward')) expect(r.textContent).toContain('(looks)');
  });
});

describe('score panel: inked-fraction bonus row (config.bonuses.inkedFraction)', () => {
  /** The fixture with the inked-fraction breakdown the core emits at weight ≠ 0. */
  function withInk(): Breakdown {
    const b = fakeBreakdown();
    b.bonuses.inkedFraction = {
      total: 0.123,
      relations: [
        { relation: 'sales', value: 0.6 },
        { relation: 'order', value: 0.02 },
      ],
      // top carriers, contribution-sorted (core display truncation); ids resolve to labels
      carriers: [
        { id: 'page.displacement.magnitude', fraction: 0.98, contribution: 0.9 },
        { id: 'frame.hi.projPar', fraction: 0.72, contribution: 0.6 },
      ],
    };
    return b;
  }

  it('renders NO row and NO inked line at the registered default (weight-0 shape)', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: fakeBreakdown(), steps: 1, status: 'running' });
    expect(root.querySelector('.inkrow')).toBeNull();
    expect(root.querySelector('.inkline')).toBeNull();
    expect(root.innerHTML).not.toContain('visible-ruler bonus');
  });

  it('renders the bonus row (name + weight + weighted value) and the top-carrier fractions', () => {
    const root = document.createElement('div');
    panel(root, { breakdown: withInk(), steps: 1, status: 'running', inkedFractionWeight: 0.3 });
    const row = root.querySelector('.inkrow')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('visible-ruler bonus');
    expect(row.textContent).toContain('strength 0.3');
    expect(row.textContent).toContain('+0.123'); // the WEIGHTED term that enters total, shown +
    // the carriers line resolves ids to the plain-English labels of the relation rows
    const line = root.querySelector('.inkline')!;
    expect(line.textContent).toContain('ruler drawn: length 0.98 · right x 0.72');
    // …and the coincidence machinery / penalty rows are untouched by the new row
    expect(root.querySelector('.bonusrow:not(.inkrow)')).toBeNull(); // coincidence still inactive
    const pens = [...root.querySelectorAll('.penrow')].filter((p) => !p.classList.contains('bonusrow'));
    expect(pens.length).toBe(1);
    expect(pens[0]!.textContent).toContain('meaningless-variation penalty');
  });

  it('degrades an unknown carrier id to the id itself (stale saves never crash the line)', () => {
    const b = withInk();
    b.bonuses.inkedFraction!.carriers.push({ id: 'no.such.reading', fraction: 0.5, contribution: 0.4 });
    const root = document.createElement('div');
    panel(root, { breakdown: b, steps: 1, status: 'running', inkedFractionWeight: 0.3 });
    expect(root.querySelector('.inkline')!.textContent).toContain('no.such.reading 0.50');
  });

  it('a REAL armed-weight scoreExact breakdown renders the core numbers verbatim (no drift)', () => {
    const cfg: Config = {
      ...config,
      bonuses: {
        ...config.bonuses,
        inkedFraction: { ...config.bonuses.inkedFraction, weight: 0.25 },
      },
    };
    const data = wellSeparatedData();
    const b = scoreExact(goldenBarChart(data), data, cfg);
    expect(b.bonuses.inkedFraction).toBeDefined(); // present exactly when the weight ≠ 0
    expect(b.bonuses.inkedFraction!.total).toBeGreaterThan(0); // grounded bars ink their plumbs
    expect(b.bonuses.inkedFraction!.carriers.length).toBeGreaterThan(0);
    const root = document.createElement('div');
    panel(root, { breakdown: b, steps: 0, status: 'idle', inkedFractionWeight: 0.25 });
    const row = root.querySelector('.inkrow')!;
    expect(row.textContent).toContain('strength 0.25');
    expect(row.textContent).toContain(`+${b.bonuses.inkedFraction!.total.toFixed(3)}`);
    const line = root.querySelector('.inkline')!.textContent!;
    for (const c of b.bonuses.inkedFraction!.carriers) {
      expect(line).toContain(` ${c.fraction.toFixed(2)}`); // every displayed fraction is the core's
    }
  });
});
