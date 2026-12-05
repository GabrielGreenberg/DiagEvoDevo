// @vitest-environment jsdom
//
// src/ui/app.test.ts — the wired app against a CONTRACT fake session (./fixtures), centered on the
// sticky-selection/gallery/persistence pass:
//   • STICKY SELECTION (adversarial): the displayed trajectory NEVER auto-switches — not when
//     another trajectory's score overtakes, not when the selected one finishes and its slot
//     restarts. It changes only on a user thumbnail click.
//   • GALLERY: every trajectory ever started stays visible (endpoints frozen, never dropped).
//   • PERSISTENT RESULTS: nothing clears at 'done'.
//   • PERSISTENT maxSteps: localStorage round-trip across Reset AND a fresh startApp ("reload").
//   • RUN LIBRARY (2026-08-05): the done-EDGE auto-archives exactly once (all endpoints, live
//     caps, stamped optimizer); identical reruns dedup; a REVIVED run (cap raised at done) re-
//     archives iff its content signature differs; ☆ Star gates on the landed record; legacy
//     manual saves MIGRATE (starred) exactly once; library rows open runs in review mode under
//     their OWN stored snapshot.
// (Canvas 2D is unavailable in jsdom; drawing is skipped, DOM structure is not. jsdom also has no
// IndexedDB, so an un-injected mount exercises openArchive's silent in-memory degradation path.)

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { startApp } from './app';
import { config, type Config } from '../config';
import { seedToDataSet } from '../core/data';
import { seedToFigure } from '../core/figure';
import { pageGoldenBarChart } from '../core/fixtures';
import { scoreExact } from '../core/score';
import { allCarriers } from '../core/measurements/registry';
import { REFERENCE_ID } from './reference';
import { makeFakeSession, type FakeSession, type FakeSessionOptions } from './fixtures';
import { clearResults, saveResult, listSerialized } from '../persistence/store';
import { memoryArchive, type ArchiveStore } from '../persistence/archive';
import {
  clearMaxSteps,
  clearPlateauRelEps,
  clearDisabledCarriers,
  loadDisabledCarriers,
  clearMatchBonus,
  clearCoincidence,
  clearAggregationUnit,
  clearInkedFraction,
  clearOptimizer,
  loadMatchBonus,
  loadCoincidence,
  loadAggregationUnit,
  loadInkedFraction,
} from '../persistence/prefs';

// jsdom's localStorage lacks the Storage methods in this environment (no URL origin); persistence
// treats it as absent. Stub a real in-memory Storage so Save/Load AND prefs exercise the true path.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  };
}
beforeAll(() => vi.stubGlobal('localStorage', memoryStorage()));
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  clearMaxSteps(); // each test starts from the config-default cap
  clearPlateauRelEps(); // …and the config-default convergence strictness
  clearDisabledCarriers(); // …and every reading on
  clearMatchBonus(); // …and both reinforcement toggles at their config defaults (on)
  clearCoincidence();
  clearAggregationUnit(); // …and the look-based controls at their config defaults
  clearInkedFraction();
  clearOptimizer();
  clearResults();
});

function mount(
  opts: FakeSessionOptions = {},
  archive?: ArchiveStore, // omitted → startApp's default openArchive() (jsdom: memory fallback)
): {
  root: HTMLElement;
  sessions: FakeSession[];
} {
  const sessions: FakeSession[] = [];
  const root = document.createElement('div');
  document.body.appendChild(root);
  startApp(
    root,
    (f, d, cfg) => {
      const s = makeFakeSession(f, d, { ...opts, cfg }); // thread the composed cfg (contract)
      sessions.push(s);
      return s;
    },
    undefined,
    archive,
  );
  return { root, sessions };
}

const q = <T extends HTMLElement>(root: HTMLElement, sel: string): T =>
  root.querySelector(sel) as T;
const cells = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.traj')];
const selectedId = (root: HTMLElement): string | undefined =>
  q<HTMLElement>(root, '.traj.selected')?.dataset.id;
const bestId = (root: HTMLElement): string | undefined =>
  q<HTMLElement>(root, '.traj.best')?.dataset.id;
/** The score panel's displayed TOTAL — identifies WHICH trajectory the main display shows. */
const displayedTotal = (root: HTMLElement): string =>
  q<HTMLElement>(root, '.scoretop .bignum:nth-child(3) .bigval').textContent!;
const step = (root: HTMLElement): void => q<HTMLButtonElement>(root, '[data-a="step"]').click();

describe('app: trajectory gallery', () => {
  it('renders one thumbnail per trajectory with score, status badge, kind, and steps', () => {
    const { root } = mount({ slots: 3 });
    const slots = cells(root);
    expect(slots.length).toBe(3);
    expect(slots.map((c) => c.dataset.id)).toEqual(['0', '1', '2']);
    expect(slots[0]!.querySelector('.tbadge')!.textContent).toBe('running');
    expect(slots[0]!.querySelector('[data-t="kind"]')!.textContent).toContain('init');
    expect(slots[0]!.querySelector('.tscore')!.textContent).toMatch(/-?\d+\.\d{3}/);
    expect(root.querySelectorAll('.traj.best').length).toBe(1);
    expect(root.querySelectorAll('.traj.selected').length).toBe(1);
    root.remove();
  });

  it('GROWS across restarts and never drops a finished endpoint', () => {
    // ids 0 and 2 plateau at their own step 1; budget 2 → replacements id 2 (fresh), id 3 (mutant)
    const { root } = mount({ slots: 2, plateauAt: [1, undefined, 1], maxRestarts: 2 });
    step(root); // id 0 plateaus
    step(root); // id 0 retired → id 2 spawned (fresh), advances to 1 → plateaus
    expect(cells(root).map((c) => c.dataset.id)).toEqual(['0', '1', '2']);
    step(root); // id 2 retired → id 3 spawned (mutant)
    step(root); // everything left keeps running — endpoints must still be there
    const all = cells(root);
    expect(all.map((c) => c.dataset.id)).toEqual(['0', '1', '2', '3']);
    // the endpoints stay, frozen with their badges; kinds label the lineage
    expect(all[0]!.querySelector('.tbadge')!.textContent).toBe('converged');
    expect(all[2]!.querySelector('[data-t="kind"]')!.textContent).toContain('fresh');
    expect(all[3]!.querySelector('[data-t="kind"]')!.textContent).toContain('mutant');
    root.remove();
  });
});

describe('app: STICKY selection (never auto-switches)', () => {
  it('defaults to the first trajectory and IGNORES a score overtake by another trajectory', () => {
    const { root, sessions } = mount({ slots: 3 });
    const s = sessions[0]!;
    expect(selectedId(root)).toBe('0'); // default: slot 0's trajectory
    const t0 = s.allTrajectories()[0]!.exactTotal;
    expect(displayedTotal(root)).toBe(t0.toFixed(3));
    // ADVERSARIAL: trajectory 2 takes the lead — display must not follow
    s.forceTotal(2, t0 + 100);
    step(root); // forces a re-render
    expect(selectedId(root)).toBe('0'); // selection unchanged
    expect(displayedTotal(root)).toBe(t0.toFixed(3)); // main display still trajectory 0
    expect(bestId(root)).toBe('2'); // …while the subtle best marker moved
    root.remove();
  });

  it('changes ONLY on a thumbnail click', () => {
    const { root, sessions } = mount({ slots: 3 });
    const t1 = sessions[0]!.allTrajectories()[1]!.exactTotal;
    q<HTMLElement>(root, '.traj[data-id="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(selectedId(root)).toBe('1');
    expect(displayedTotal(root)).toBe(t1.toFixed(3));
    root.remove();
  });

  it('survives the selected trajectory finishing AND its slot restarting (stays on the endpoint)', () => {
    // id 0 (the default selection) plateaus at step 1; its slot then starts replacement id 2
    const { root, sessions } = mount({ slots: 2, plateauAt: [1], maxRestarts: 1 });
    const s = sessions[0]!;
    const t0 = s.allTrajectories()[0]!.exactTotal;
    step(root); // id 0 plateaus
    step(root); // id 0 RETIRED, id 2 now occupies slot 0
    expect(s.trajectories()[0]!.id).toBe(2); // the slot really was recycled
    expect(selectedId(root)).toBe('0'); // selection stayed on the finished endpoint…
    expect(displayedTotal(root)).toBe(t0.toFixed(3)); // …and the display shows its frozen score
    step(root);
    step(root);
    expect(selectedId(root)).toBe('0'); // still no auto-switch as others keep running
    root.remove();
  });
});

describe('app: persistent results at done', () => {
  it('clears NOTHING when the session reaches done: gallery, score panel, caption all stay', async () => {
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] });
    step(root); // both plateau → done (no restart budget)
    expect(sessions[0]!.status).toBe('done');
    // gallery intact, endpoints shown frozen
    expect(cells(root).length).toBe(2);
    const badges = [...root.querySelectorAll('.tbadge')].map((b) => b.textContent);
    expect(badges).toEqual(['converged', 'converged']);
    // score panel still shows the selected trajectory
    expect(displayedTotal(root)).toMatch(/-?\d+\.\d{3}/);
    expect(selectedId(root)).toBe('0');
    // caption keeps the live run info (not reset/cleared)
    const cap = q<HTMLElement>(root, '#figcaption').textContent!;
    expect(cap).toContain('figure seed');
    expect(cap).toContain('step 1');
    // done disables Run and (once the async auto-archive lands) arms ☆ Star — the only state
    // change at completion; the display itself is untouched
    expect(q<HTMLButtonElement>(root, '[data-a="runpause"]').disabled).toBe(true);
    await vi.waitFor(() =>
      expect(q<HTMLButtonElement>(root, '[data-a="star"]').disabled).toBe(false),
    );
    root.remove();
  });

  it('Reset remains an explicit full clear (fresh session, selection back to first)', () => {
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] });
    step(root); // done
    q<HTMLElement>(root, '.traj[data-id="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(selectedId(root)).toBe('1');
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2); // brand-new session, same seeds
    expect(sessions[1]!.figureSeed).toBe(sessions[0]!.figureSeed);
    expect(selectedId(root)).toBe('0'); // selection reset to the new first trajectory
    expect(cells(root).length).toBe(2);
    root.remove();
  });
});

describe('app: persistent maxSteps (localStorage)', () => {
  it('initializes from config when nothing is stored, and persists edits across Reset', () => {
    const { root, sessions } = mount();
    const el = q<HTMLInputElement>(root, '[data-a="maxsteps"]');
    expect(Number(el.value)).toBe(config.converge.maxSteps); // no stored pref → config default
    el.value = '777';
    el.dispatchEvent(new Event('change'));
    expect(sessions[0]!.setMaxStepsCalls).toContain(777);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.setMaxStepsCalls).toContain(777); // the cap persisted across Reset
    expect(q<HTMLInputElement>(root, '[data-a="maxsteps"]').value).toBe('777');
    root.remove();
  });

  it('round-trips through localStorage: a fresh startApp ("reload") restores the edited cap', () => {
    const a = mount();
    const el = q<HTMLInputElement>(a.root, '[data-a="maxsteps"]');
    el.value = '12345'; // the user "might need ~10k" — well past the default
    el.dispatchEvent(new Event('change'));
    a.root.remove();
    // simulate a page reload: a brand-new app instance over the same localStorage
    const b = mount();
    expect(q<HTMLInputElement>(b.root, '[data-a="maxsteps"]').value).toBe('12345');
    expect(b.sessions[0]!.setMaxStepsCalls).toContain(12345); // applied to the initial session
    b.root.remove();
  });
});

describe('app: persistent plateauRelEps (localStorage)', () => {
  it('initializes from config when nothing is stored, and persists edits across Reset', () => {
    const { root, sessions } = mount();
    const el = q<HTMLInputElement>(root, '[data-a="plateaueps"]');
    expect(Number(el.value)).toBe(config.converge.plateauRelEps); // no stored pref → config default
    el.value = '1e-5'; // stricter than default — "keep going while it still improves"
    el.dispatchEvent(new Event('change'));
    expect(sessions[0]!.setPlateauRelEpsCalls).toContain(1e-5);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.setPlateauRelEpsCalls).toContain(1e-5); // persisted across Reset
    expect(Number(q<HTMLInputElement>(root, '[data-a="plateaueps"]').value)).toBe(1e-5);
    root.remove();
  });

  it('persists across a NEW SEED session too (same precedence as maxSteps)', () => {
    const { root, sessions } = mount();
    const el = q<HTMLInputElement>(root, '[data-a="plateaueps"]');
    el.value = '0.002';
    el.dispatchEvent(new Event('change'));
    q<HTMLButtonElement>(root, '[data-a="newfig"]').click(); // new figure seed → new session
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.setPlateauRelEpsCalls).toContain(0.002);
    root.remove();
  });

  it('round-trips through localStorage: a fresh startApp ("reload") restores the edited strictness', () => {
    const a = mount();
    const el = q<HTMLInputElement>(a.root, '[data-a="plateaueps"]');
    el.value = '3e-6'; // scientific input, far stricter than the default
    el.dispatchEvent(new Event('change'));
    a.root.remove();
    // simulate a page reload: a brand-new app instance over the same localStorage
    const b = mount();
    expect(Number(q<HTMLInputElement>(b.root, '[data-a="plateaueps"]').value)).toBe(3e-6);
    expect(b.sessions[0]!.setPlateauRelEpsCalls).toContain(3e-6); // applied to the initial session
    b.root.remove();
  });

  it('editing plateau eps never disturbs the run mode or the display (non-retroactive contract)', async () => {
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] });
    step(root); // both plateau → done
    expect(sessions[0]!.status).toBe('done');
    await vi.waitFor(() =>
      expect(q<HTMLButtonElement>(root, '[data-a="star"]').disabled).toBe(false),
    ); // the done-edge capture landed
    const el = q<HTMLInputElement>(root, '[data-a="plateaueps"]');
    el.value = '1e-9'; // drastically stricter, AFTER everything finished
    el.dispatchEvent(new Event('change'));
    // finished endpoints stay converged; done stays done; ☆ Star stays armed on the same record
    expect(sessions[0]!.status).toBe('done');
    const badges = [...root.querySelectorAll('.tbadge')].map((b) => b.textContent);
    expect(badges).toEqual(['converged', 'converged']);
    expect(q<HTMLButtonElement>(root, '[data-a="star"]').disabled).toBe(false);
    root.remove();
  });
});

describe('app: readings toggles (carrier on/off chips)', () => {
  const LEN = 'page.displacement.magnitude'; // 'length' — a merged carrier with an alias
  const chip = (root: HTMLElement, id: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `.chip[data-cid="${id}"]`);
  const pendhint = (root: HTMLElement): HTMLElement => q<HTMLElement>(root, '[data-r="pending"]');

  it('renders one chip per DISTINCT carrier, grouped, all on by default', () => {
    const { root } = mount();
    const chips = [...root.querySelectorAll<HTMLElement>('#readingspanel .chip')];
    const all = allCarriers(config);
    expect(chips.length).toBe(all.length); // 16 under the v1 geometry — but derived, not hardcoded
    expect(new Set(chips.map((c) => c.dataset.cid))).toEqual(new Set(all.map((c) => c.id)));
    expect(chips.every((c) => !c.classList.contains('off'))).toBe(true);
    expect(chip(root, LEN).textContent).toBe('length'); // plain-English label, no ids
    expect(root.querySelectorAll('#readingspanel .rgroup').length).toBe(5); // x·y·dist·extent·angles (sorted census)
    expect(pendhint(root).hidden).toBe(true); // pending = live at start
    expect(q<HTMLElement>(root, '[data-r="count"]').textContent).toBe(`${all.length}/${all.length} on`);
    root.remove();
  });

  it('clicking toggles the PENDING set only: persisted at once, live session untouched', () => {
    const { root, sessions } = mount();
    const before = displayedTotal(root);
    chip(root, LEN).click();
    // persisted immediately (survives reloads)…
    expect(loadDisabledCarriers()).toEqual([LEN]);
    // …chip shows off + pending, strip hints "applies on Reset"
    expect(chip(root, LEN).classList.contains('off')).toBe(true);
    expect(chip(root, LEN).classList.contains('pending')).toBe(true);
    expect(pendhint(root).hidden).toBe(false);
    // ADVERSARIAL: the LIVE session keeps its objective — cfg snapshot unchanged, display unchanged
    expect(sessions.length).toBe(1); // no new session was created
    expect(sessions[0]!.cfg.carriers.disabled).toEqual([]);
    step(root);
    expect(displayedTotal(root)).toBe(before);
    // clicking again re-enables and clears the hint
    chip(root, LEN).click();
    expect(loadDisabledCarriers()).toEqual([]);
    expect(chip(root, LEN).classList.contains('off')).toBe(false);
    expect(pendhint(root).hidden).toBe(true);
    root.remove();
  });

  it('applies on Reset: the NEXT session is constructed with the disabled set; hint clears', () => {
    const { root, sessions } = mount();
    chip(root, LEN).click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.carriers.disabled).toEqual([LEN]); // the toggle BIT at construction
    // pending == live again: hint gone, chip stays off (still excluded, no longer "pending")
    expect(pendhint(root).hidden).toBe(true);
    expect(chip(root, LEN).classList.contains('off')).toBe(true);
    expect(chip(root, LEN).classList.contains('pending')).toBe(false);
    // …and the disabled reading is genuinely OUT of the running objective's breakdown
    const b = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    expect(b.distinctCarriers).toBe(allCarriers(config).length - 1);
    for (const r of b.relations) expect(r.carriers.some((c) => c.id === LEN)).toBe(false);
    root.remove();
  });

  it('applies on a NEW SEED session too, and round-trips a "reload" (fresh startApp)', () => {
    const a = mount();
    a.root.querySelector<HTMLButtonElement>(`.chip[data-cid="${LEN}"]`)!.click();
    q<HTMLButtonElement>(a.root, '[data-a="newfig"]').click(); // new figure seed → new session
    expect(a.sessions[1]!.cfg.carriers.disabled).toEqual([LEN]);
    a.root.remove();
    // simulate a page reload: a brand-new app instance over the same localStorage
    const b = mount();
    expect(b.sessions[0]!.cfg.carriers.disabled).toEqual([LEN]); // applied to the INITIAL session
    expect(chip(b.root, LEN).classList.contains('off')).toBe(true);
    expect(pendhint(b.root).hidden).toBe(true); // pending == live: restored, not "pending"
    b.root.remove();
  });

  it('CANONICALIZES stored ids at the boundary: an ALIAS or stale id can never make chips lie', () => {
    // hand-edited / legacy storage: a merged-away alias of 'length' plus a stale garbage id
    localStorage.setItem(
      'diagram-evolver:prefs:disabledCarriers',
      JSON.stringify(['frame.displacement.magnitude', 'no.such.reading']),
    );
    const { root, sessions } = mount();
    // the session excludes the reading AND the chip shows it — same canonical set everywhere
    expect(sessions[0]!.cfg.carriers.disabled).toEqual([LEN]);
    expect(chip(root, LEN).classList.contains('off')).toBe(true);
    expect(pendhint(root).hidden).toBe(true); // pending == live (no phantom "pending" from garbage)
    // and the toggle is CLEARABLE: one click re-enables (the alias can't linger in the set)
    chip(root, LEN).click();
    expect(loadDisabledCarriers()).toEqual([]);
    expect(chip(root, LEN).classList.contains('off')).toBe(false);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions[1]!.cfg.carriers.disabled).toEqual([]); // fully back on
    root.remove();
  });
});

describe('app: reinforcement controls (matches chip / coincidence 3-state selector)', () => {
  const rchip = (root: HTMLElement, key: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#reinforcepanel .chip[data-rk="${key}"]`);
  const cchip = (root: HTMLElement, mode: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#reinforcepanel .chip[data-cm="${mode}"]`);
  const rpend = (root: HTMLElement): HTMLElement =>
    q<HTMLElement>(root, '#reinforcepanel [data-r="pending"]');
  /** The selector's SELECTED (not .off) settings — must always be exactly one. */
  const selectedModes = (root: HTMLElement): string[] =>
    [...root.querySelectorAll<HTMLElement>('#reinforcepanel .chip[data-cm]')]
      .filter((c) => !c.classList.contains('off'))
      .map((c) => c.dataset.cm!);

  it('renders defaults: matches ON, coincidence selector on the CONFIG mode, no pending hint', () => {
    const { root, sessions } = mount();
    expect(rchip(root, 'matchBonus').classList.contains('off')).toBe(false);
    expect(rchip(root, 'matchBonus').classList.contains('pending')).toBe(false);
    // exactly one selected mode chip: the config default (weight ≠ 0 ⇒ its mode, i.e. 'weak')
    expect(selectedModes(root)).toEqual([config.bonuses.coincidence.mode]);
    for (const m of ['off', 'weak', 'strong']) {
      expect(cchip(root, m).classList.contains('pending')).toBe(false);
    }
    expect(rpend(root).hidden).toBe(true);
    // the initial session runs the config defaults
    expect(sessions[0]!.cfg.aggregation.matchBonus).toBe(true);
    expect(sessions[0]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe(config.bonuses.coincidence.mode);
    root.remove();
  });

  it('selecting a mode changes the PENDING set only: persisted at once, live session untouched', () => {
    const { root, sessions } = mount();
    const before = displayedTotal(root);
    rchip(root, 'matchBonus').click();
    cchip(root, 'weak').click(); // live default is 'strong' (2026-07-03 promotion) — weak is a CHANGE
    // persisted immediately (survives reloads)…
    expect(loadMatchBonus()).toBe(false);
    expect(loadCoincidence()).toBe('weak');
    // …the selector moved to weak (exclusive) and marks it pending; the hint shows
    expect(selectedModes(root)).toEqual(['weak']);
    expect(cchip(root, 'weak').classList.contains('pending')).toBe(true);
    expect(cchip(root, 'strong').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(false);
    // ADVERSARIAL: the LIVE session keeps its objective — cfg snapshot unchanged, display unchanged
    expect(sessions.length).toBe(1); // no new session was created
    expect(sessions[0]!.cfg.aggregation.matchBonus).toBe(true);
    expect(sessions[0]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe('strong');
    step(root);
    expect(displayedTotal(root)).toBe(before);
    // …and each further transition re-persists: weak → off → back to the live strong clears all
    cchip(root, 'off').click();
    expect(loadCoincidence()).toBe('off');
    expect(selectedModes(root)).toEqual(['off']);
    expect(cchip(root, 'off').classList.contains('pending')).toBe(true);
    rchip(root, 'matchBonus').click();
    cchip(root, 'strong').click();
    expect(loadMatchBonus()).toBe(true);
    expect(loadCoincidence()).toBe('strong');
    expect(rpend(root).hidden).toBe(true); // pending == live again
    root.remove();
  });

  it('matchBonus applies on Reset: the NEXT session aggregates differently on the SAME seed', () => {
    const { root, sessions } = mount();
    const id0 = sessions[0]!.trajectories()[0]!.id;
    const before = sessions[0]!.detail(id0)!.breakdown.total;
    const beforeShown = displayedTotal(root);
    rchip(root, 'matchBonus').click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.aggregation.matchBonus).toBe(false); // the toggle BIT at construction
    // same figure/data seeds, different RELATION AGGREGATION ⇒ a genuinely different total
    const id0b = sessions[1]!.trajectories()[0]!.id;
    const after = sessions[1]!.detail(id0b)!.breakdown.total;
    expect(sessions[1]!.figureSeed).toBe(sessions[0]!.figureSeed);
    expect(after).not.toBe(before);
    expect(displayedTotal(root)).not.toBe(beforeShown); // visible at 3 decimals too
    // pending == live again: hint gone, chip stays off (still applied, no longer "pending")
    expect(rpend(root).hidden).toBe(true);
    expect(rchip(root, 'matchBonus').classList.contains('off')).toBe(true);
    expect(rchip(root, 'matchBonus').classList.contains('pending')).toBe(false);
    root.remove();
  });

  it('live → off applies on Reset: weight 0 removes exactly the bonus from the total', () => {
    const { root, sessions } = mount();
    const id0 = sessions[0]!.trajectories()[0]!.id;
    const before = sessions[0]!.detail(id0)!.breakdown;
    expect(before.bonuses.relationCoin.length).toBeGreaterThan(0); // active at defaults
    cchip(root, 'off').click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.bonuses.coincidence.weight).toBe(0); // off ⇒ weight 0 (core skips)
    const after = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    expect(after.bonuses.coincidence).toBe(0);
    expect(after.bonuses.relationCoin).toEqual([]);
    expect(after.bonuses.pairs).toEqual([]);
    // reward and penalty are untouched — the total lost exactly the bonus term
    expect(after.reward).toBe(before.reward);
    expect(after.penalty).toBe(before.penalty);
    expect(after.total).toBeCloseTo(before.total - before.bonuses.coincidence, 12);
    // pending == live again: the selector rests on 'off', no pending mark, no hint
    expect(selectedModes(root)).toEqual(['off']);
    expect(cchip(root, 'off').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(true);
    root.remove();
  });

  it('strong → weak applies on Reset: the NEXT session scores under mode weak (same weight)', () => {
    const { root, sessions } = mount();
    cchip(root, 'weak').click(); // the non-default direction since the 2026-07-03 promotion
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.bonuses.coincidence.mode).toBe('weak'); // the selection BIT here
    expect(sessions[1]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    // the fake session scores under ITS cfg: the breakdown really is the weak-mode scoring
    const b = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    const want = scoreExact(
      seedToFigure(sessions[1]!.figureSeed),
      seedToDataSet(sessions[1]!.dataSeed),
      sessions[1]!.cfg,
    );
    expect(b.total).toBe(want.total);
    expect(b.bonuses.coincidence).toBe(want.bonuses.coincidence);
    // pending == live again on the weak chip
    expect(selectedModes(root)).toEqual(['weak']);
    expect(cchip(root, 'weak').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(true);
    root.remove();
  });

  it('off → strong applies on Reset: the term returns AT the strong mode, not the weak one', () => {
    const { root, sessions } = mount();
    cchip(root, 'off').click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions[1]!.cfg.bonuses.coincidence.weight).toBe(0);
    cchip(root, 'strong').click();
    expect(cchip(root, 'strong').classList.contains('pending')).toBe(true); // live is still off
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(3);
    expect(sessions[2]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    expect(sessions[2]!.cfg.bonuses.coincidence.mode).toBe('strong');
    expect(rpend(root).hidden).toBe(true);
    root.remove();
  });

  it('round-trips a "reload": a fresh startApp restores both controls into the INITIAL session', () => {
    const a = mount();
    rchip(a.root, 'matchBonus').click();
    cchip(a.root, 'strong').click();
    a.root.remove();
    // simulate a page reload: a brand-new app instance over the same localStorage
    const b = mount();
    expect(b.sessions[0]!.cfg.aggregation.matchBonus).toBe(false);
    expect(b.sessions[0]!.cfg.bonuses.coincidence.mode).toBe('strong');
    expect(b.sessions[0]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    expect(rchip(b.root, 'matchBonus').classList.contains('off')).toBe(true);
    expect(selectedModes(b.root)).toEqual(['strong']);
    expect(rpend(b.root).hidden).toBe(true); // pending == live: restored, not "pending"
    b.root.remove();
  });

  it('MIGRATES a legacy boolean pref on startup: "false" → off, "true" → weak', () => {
    const KEY = 'diagram-evolver:prefs:coincidence';
    localStorage.setItem(KEY, 'false'); // a pre-3-state user who had turned the bonus off
    const a = mount();
    expect(a.sessions[0]!.cfg.bonuses.coincidence.weight).toBe(0);
    expect(selectedModes(a.root)).toEqual(['off']);
    expect(rpend(a.root).hidden).toBe(true);
    a.root.remove();
    localStorage.setItem(KEY, 'true'); // …and one who had it on: the weak formula, the only one then
    const b = mount();
    expect(b.sessions[0]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    expect(b.sessions[0]!.cfg.bonuses.coincidence.mode).toBe('weak');
    expect(selectedModes(b.root)).toEqual(['weak']);
    b.root.remove();
  });
});

describe('app: look-based controls (aggregation-unit selector / inked-fraction toggle)', () => {
  const uchip = (root: HTMLElement, u: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#reinforcepanel .chip[data-au="${u}"]`);
  const ichip = (root: HTMLElement, s: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#reinforcepanel .chip[data-ink="${s}"]`);
  const rpend = (root: HTMLElement): HTMLElement =>
    q<HTMLElement>(root, '#reinforcepanel [data-r="pending"]');
  /** The unit selector's SELECTED (not .off) settings — must always be exactly one. */
  const selectedUnits = (root: HTMLElement): string[] =>
    [...root.querySelectorAll<HTMLElement>('#reinforcepanel .chip[data-au]')]
      .filter((c) => !c.classList.contains('off'))
      .map((c) => c.dataset.au!);
  /** The inked toggle's SELECTED settings — must always be exactly one. */
  const selectedInk = (root: HTMLElement): string[] =>
    [...root.querySelectorAll<HTMLElement>('#reinforcepanel .chip[data-ink]')]
      .filter((c) => !c.classList.contains('off'))
      .map((c) => c.dataset.ink!);
  const panelHtml = (root: HTMLElement): string => q<HTMLElement>(root, '.scorepanel').innerHTML;

  it('renders defaults: counts on CARRIERS, inked fraction OFF, nothing pending, certified cfg', () => {
    const { root, sessions } = mount();
    expect(selectedUnits(root)).toEqual(['carriers']);
    expect(selectedInk(root)).toEqual(['off']);
    for (const u of ['carriers', 'looks']) expect(uchip(root, u).classList.contains('pending')).toBe(false);
    for (const s of ['off', 'on']) expect(ichip(root, s).classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(true);
    // the initial session runs the certified defaults (unit 'carriers'; weight 0 is the
    // REGISTERED default — a flip goes through the promotion protocol, never a UI change)
    expect(sessions[0]!.cfg.aggregation.unit).toBe('carriers');
    expect(sessions[0]!.cfg.bonuses.inkedFraction.weight).toBe(0);
    // …and the certified-default panel carries NO look vocabulary and NO inked row
    expect(panelHtml(root)).not.toContain('(looks)');
    expect(panelHtml(root)).not.toContain('effective looks');
    expect(root.querySelector('.inkrow')).toBeNull();
    root.remove();
  });

  it('selecting looks changes the PENDING set only: persisted at once, live session untouched', () => {
    const { root, sessions } = mount();
    const before = displayedTotal(root);
    uchip(root, 'looks').click();
    // persisted immediately (survives reloads)…
    expect(loadAggregationUnit()).toBe('looks');
    // …the selector moved (exclusive) and marks looks pending; the hint shows
    expect(selectedUnits(root)).toEqual(['looks']);
    expect(uchip(root, 'looks').classList.contains('pending')).toBe(true);
    expect(uchip(root, 'carriers').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(false);
    // ADVERSARIAL: the LIVE session keeps its objective — cfg snapshot unchanged, display unchanged
    expect(sessions.length).toBe(1); // no new session was created
    expect(sessions[0]!.cfg.aggregation.unit).toBe('carriers');
    step(root);
    expect(displayedTotal(root)).toBe(before);
    // …and the panel keeps naming the RUNNING objective: no look vocabulary before the bite
    expect(panelHtml(root)).not.toContain('(looks)');
    root.remove();
  });

  it('applies on Reset: the NEXT session scores look-collapsed and the panel names it; carriers restores the certified objective bit-exactly', () => {
    const { root, sessions } = mount();
    const certified = sessions[0]!.detail(sessions[0]!.trajectories()[0]!.id)!.breakdown.total;
    uchip(root, 'looks').click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.aggregation.unit).toBe('looks'); // the selection BIT here
    // the fake session scores under ITS cfg: the breakdown really is the look-collapsed scoring
    const b = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    const want = scoreExact(
      seedToFigure(sessions[1]!.figureSeed),
      seedToDataSet(sessions[1]!.dataSeed),
      sessions[1]!.cfg,
    );
    expect(b.total).toBe(want.total);
    expect(b.total).not.toBe(certified); // the collapse genuinely changed the objective
    // the LOOKS breakdown fields are present and sane: c ∈ (0,1], Σc ∈ (0, n]
    for (const rel of b.relations) {
      expect(rel.effectiveLooks).toBeDefined();
      expect(rel.effectiveLooks!).toBeGreaterThan(0);
      expect(rel.effectiveLooks!).toBeLessThanOrEqual(rel.carriers.length);
      for (const m of rel.carriers) {
        expect(m.lookWeight).toBeDefined();
        expect(m.lookWeight!).toBeGreaterThan(0);
        expect(m.lookWeight!).toBeLessThanOrEqual(1);
      }
    }
    // the panel names the objective actually running: every aggregate is labelled, the
    // relation lines show the effective look counts
    const rewards = [...root.querySelectorAll('.areward')];
    expect(rewards.length).toBeGreaterThan(0);
    for (const r of rewards) expect(r.textContent).toContain('(looks)');
    expect(q<HTMLElement>(root, '.matchline').textContent).toContain('effective looks');
    // pending == live again: hint gone, looks selected without a pending mark
    expect(uchip(root, 'looks').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(true);
    // …and BACK: re-selecting carriers restores the certified objective bit-exactly
    uchip(root, 'carriers').click();
    expect(uchip(root, 'carriers').classList.contains('pending')).toBe(true); // live is looks
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(3);
    expect(sessions[2]!.cfg.aggregation.unit).toBe('carriers');
    expect(sessions[2]!.detail(sessions[2]!.trajectories()[0]!.id)!.breakdown.total).toBe(certified);
    expect(panelHtml(root)).not.toContain('(looks)');
    root.remove();
  });

  it('looks under matches-off is the documented no-op: the cfg carries it, the score and panel do not', () => {
    const { root, sessions } = mount();
    q<HTMLButtonElement>(root, '#reinforcepanel .chip[data-rk="matchBonus"]').click();
    uchip(root, 'looks').click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions[1]!.cfg.aggregation.matchBonus).toBe(false);
    expect(sessions[1]!.cfg.aggregation.unit).toBe('looks');
    // the core's scope rule: bit-identical to the same cfg at unit 'carriers'
    const b = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    const carriersCfg: Config = {
      ...sessions[1]!.cfg,
      aggregation: { ...sessions[1]!.cfg.aggregation, unit: 'carriers' },
    };
    const want = scoreExact(
      seedToFigure(sessions[1]!.figureSeed),
      seedToDataSet(sessions[1]!.dataSeed),
      carriersCfg,
    );
    expect(b.total).toBe(want.total);
    // the panel must NOT claim looks ran (the honesty rule) while the selector rests on looks
    expect(panelHtml(root)).not.toContain('(looks)');
    expect(selectedUnits(root)).toEqual(['looks']);
    expect(uchip(root, 'looks').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(true);
    // …and the CONTROL is honest too: the selected-but-no-op chip is marked inert with the
    // visible note (pending matches is off here), not just a hover tooltip
    expect(uchip(root, 'looks').classList.contains('inert')).toBe(true);
    expect(q<HTMLElement>(root, '#reinforcepanel [data-r="looks-inert"]').hidden).toBe(false);
    root.remove();
  });

  it('COUNTS × CREDIT interlock at the control: looks goes visibly inert while PENDING matches is off; the note speaks only while looks is selected', () => {
    const { root } = mount();
    const mchip = q<HTMLButtonElement>(root, '#reinforcepanel .chip[data-rk="matchBonus"]');
    const note = q<HTMLElement>(root, '#reinforcepanel [data-r="looks-inert"]');
    // (a) defaults (matches ON): no inert marking anywhere, note silent
    expect(uchip(root, 'looks').classList.contains('inert')).toBe(false);
    expect(uchip(root, 'carriers').classList.contains('inert')).toBe(false);
    expect(note.hidden).toBe(true);
    // (b) matches off with looks UNSELECTED: the chip dims (inert), the note stays silent —
    //     "not selected" needs no explanation; only carriers' sibling is marked, never carriers
    mchip.click();
    expect(uchip(root, 'looks').classList.contains('inert')).toBe(true);
    expect(uchip(root, 'carriers').classList.contains('inert')).toBe(false);
    expect(note.hidden).toBe(true);
    // (c) select looks while matches is off: the note appears, in visible text, exactly
    uchip(root, 'looks').click();
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe('inert while matches is off — restore matches to collapse looks');
    // the interlock follows the PENDING matches (what the NEXT session will do) and updates
    // IMMEDIATELY on the matches chip's own notify path — no Reset in between
    mchip.click(); // matches back on
    expect(uchip(root, 'looks').classList.contains('inert')).toBe(false);
    expect(note.hidden).toBe(true);
    mchip.click(); // …and off again: both markings return at once
    expect(uchip(root, 'looks').classList.contains('inert')).toBe(true);
    expect(note.hidden).toBe(false);
    root.remove();
  });

  it('an inert looks chip stays CLICKABLE and the pref persists — it arms when matches returns', () => {
    const { root, sessions } = mount();
    const mchip = q<HTMLButtonElement>(root, '#reinforcepanel .chip[data-rk="matchBonus"]');
    mchip.click(); // pending matches off ⇒ looks inert
    uchip(root, 'looks').click(); // the click still lands (never disabled)
    expect(loadAggregationUnit()).toBe('looks'); // …and persisted despite inertness
    expect(selectedUnits(root)).toEqual(['looks']);
    // clicking away and back also works under the interlock
    uchip(root, 'carriers').click();
    expect(loadAggregationUnit()).toBe('carriers');
    uchip(root, 'looks').click();
    expect(loadAggregationUnit()).toBe('looks');
    // restore matches: the stored looks preference is ARMED — the next session really collapses
    mchip.click();
    expect(uchip(root, 'looks').classList.contains('inert')).toBe(false);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions[1]!.cfg.aggregation.matchBonus).toBe(true);
    expect(sessions[1]!.cfg.aggregation.unit).toBe('looks');
    expect(q<HTMLElement>(root, '.matchline').textContent).toContain('effective looks');
    root.remove();
  });

  it('inked fraction at the REGISTERED weight 0: both settings are the certified objective — no pending lie', () => {
    const { root, sessions } = mount();
    const before = sessions[0]!.detail(sessions[0]!.trajectories()[0]!.id)!.breakdown.total;
    ichip(root, 'on').click();
    // persisted immediately and the selector moved…
    expect(loadInkedFraction()).toBe('on');
    expect(selectedInk(root)).toEqual(['on']);
    // ADVERSARIAL honesty: 'on' applies the config weight VERBATIM — 0 — so the next-session
    // objective does NOT differ from the live one and NOTHING may claim to be pending
    expect(ichip(root, 'on').classList.contains('pending')).toBe(false);
    expect(rpend(root).hidden).toBe(true);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions[1]!.cfg.bonuses.inkedFraction.weight).toBe(0); // the config weight, verbatim
    const after = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    expect(after.total).toBe(before); // BIT-identical: the certified objective either way
    expect(after.bonuses.inkedFraction).toBeUndefined();
    expect(root.querySelector('.inkrow')).toBeNull();
    root.remove();
  });

  it('with the weight ARMED in config the toggle is live: off removes exactly the term, on restores it', () => {
    const prev = config.bonuses.inkedFraction.weight;
    config.bonuses.inkedFraction.weight = 0.25; // "the user edits the math in config"
    try {
      const { root, sessions } = mount();
      // no stored pref ⇒ the config's own weight read as a setting (the coinSettingOf
      // precedent): the initial session runs 'on' at the armed weight
      expect(sessions[0]!.cfg.bonuses.inkedFraction.weight).toBe(0.25);
      expect(selectedInk(root)).toEqual(['on']);
      expect(rpend(root).hidden).toBe(true);
      const withTerm = sessions[0]!.detail(sessions[0]!.trajectories()[0]!.id)!.breakdown;
      expect(withTerm.bonuses.inkedFraction).toBeDefined();
      // the reference cell (grounded golden bars ink their own plumbs) shows the row + fractions
      q<HTMLElement>(root, '.refcell').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const d = seedToDataSet(config.seeds.data);
      const want = scoreExact(pageGoldenBarChart(d, sessions[0]!.cfg, 1, sessions[0]!.cfg.ui.referenceAnchor), d, sessions[0]!.cfg);
      expect(want.bonuses.inkedFraction!.total).toBeGreaterThan(0);
      const row = root.querySelector('.inkrow')!;
      expect(row).not.toBeNull();
      expect(row.textContent).toContain('inked-fraction bonus');
      expect(row.textContent).toContain('w 0.25');
      expect(row.textContent).toContain(`+${want.bonuses.inkedFraction!.total.toFixed(3)}`);
      expect(root.querySelector('.inkline')!.textContent).toContain('inked:');
      // OFF is now a REAL change: pending mark + hint, live session untouched
      ichip(root, 'off').click();
      expect(ichip(root, 'off').classList.contains('pending')).toBe(true);
      expect(rpend(root).hidden).toBe(false);
      expect(sessions.length).toBe(1); // pending only — the live session is untouched
      q<HTMLButtonElement>(root, '[data-a="reset"]').click();
      expect(sessions[1]!.cfg.bonuses.inkedFraction.weight).toBe(0); // 'off' forces 0
      const base = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
      expect(base.bonuses.inkedFraction).toBeUndefined();
      // reward and penalty are untouched — the total lost exactly the weighted term
      expect(base.reward).toBe(withTerm.reward);
      expect(base.penalty).toBe(withTerm.penalty);
      expect(withTerm.total).toBeCloseTo(base.total + withTerm.bonuses.inkedFraction!.total, 12);
      expect(root.querySelector('.inkrow')).toBeNull();
      // pending == live again on the off chip
      expect(ichip(root, 'off').classList.contains('pending')).toBe(false);
      expect(rpend(root).hidden).toBe(true);
      // …and ON again returns the term bit-exactly
      ichip(root, 'on').click();
      expect(ichip(root, 'on').classList.contains('pending')).toBe(true);
      q<HTMLButtonElement>(root, '[data-a="reset"]').click();
      expect(sessions[2]!.cfg.bonuses.inkedFraction.weight).toBe(0.25);
      expect(sessions[2]!.detail(sessions[2]!.trajectories()[0]!.id)!.breakdown.total).toBe(withTerm.total);
      root.remove();
    } finally {
      config.bonuses.inkedFraction.weight = prev;
    }
  });

  it('round-trips a "reload": a fresh startApp restores both look controls into the INITIAL session', () => {
    const a = mount();
    uchip(a.root, 'looks').click();
    ichip(a.root, 'on').click();
    a.root.remove();
    // simulate a page reload: a brand-new app instance over the same localStorage
    const b = mount();
    expect(b.sessions[0]!.cfg.aggregation.unit).toBe('looks');
    expect(b.sessions[0]!.cfg.bonuses.inkedFraction.weight).toBe(0); // 'on' at the registered 0
    expect(selectedUnits(b.root)).toEqual(['looks']);
    expect(selectedInk(b.root)).toEqual(['on']);
    expect(rpend(b.root).hidden).toBe(true); // pending == live: restored, not "pending"
    b.root.remove();
  });

  it('garbage stored prefs fall back to the config defaults (no phantom looks, no pending)', () => {
    localStorage.setItem('diagram-evolver:prefs:aggregationUnit', 'sorta');
    localStorage.setItem('diagram-evolver:prefs:inkedFraction', 'TRUE');
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.aggregation.unit).toBe('carriers');
    expect(sessions[0]!.cfg.bonuses.inkedFraction.weight).toBe(0);
    expect(selectedUnits(root)).toEqual(['carriers']);
    expect(selectedInk(root)).toEqual(['off']);
    expect(rpend(root).hidden).toBe(true);
    root.remove();
  });

  it('LOADS a STALE persisted result (pre-look configSnapshot) without throwing: certified defaults', async () => {
    // a memo saved BEFORE this build: its snapshot lacks aggregation.unit, aggregation.looks,
    // and bonuses.inkedFraction entirely — the defensive readers must serve 'carriers' / 0.
    // Route (run-library pass): the legacy save MIGRATES into the archive at mount, and its
    // library row opens it in review mode under the STORED stale snapshot.
    const staleCfg = JSON.parse(JSON.stringify(config)) as {
      aggregation: Record<string, unknown>;
      bonuses: Record<string, unknown>;
    };
    delete staleCfg.aggregation.unit;
    delete staleCfg.aggregation.looks;
    delete staleCfg.bonuses.inkedFraction;
    const data = seedToDataSet(1);
    const figure = seedToFigure(1);
    const score = scoreExact(figure, data); // certified-default breakdown (no look fields)
    saveResult({
      figureSeed: 1,
      dataSeed: 1,
      figure,
      data,
      topCarriers: {},
      score,
      converged: true,
      convergedByCap: false,
      steps: 7,
      configSnapshot: staleCfg as unknown as Config,
    });
    const { root } = mount();
    await vi.waitFor(() => expect(root.querySelector('.librow')).not.toBeNull()); // migrated
    q<HTMLElement>(root, '.librow').click(); // must not throw
    await vi.waitFor(() =>
      expect(q<HTMLElement>(root, '#figcaption').textContent).toContain('Loaded'),
    );
    expect(displayedTotal(root)).toBe(score.total.toFixed(3));
    // the stale snapshot reads as the certified defaults: no look naming, no inked row
    expect(panelHtml(root)).not.toContain('(looks)');
    expect(panelHtml(root)).not.toContain('effective looks');
    expect(root.querySelector('.inkrow')).toBeNull();
    root.remove();
  });

  it('LIE-SEAM regression: a snapshot {unit:looks, NO matchBonus key} renders as CARRIERS — unitOf strict-mirrors the core', async () => {
    // Verification pass 2026-07-21 (scratch/verify_look_ui.test.ts spec (9)): unitOf used to
    // default a MISSING matchBonus to true, but the core's branch read (score.ts:
    // `cfg.aggregation.unit === 'looks' && cfg.aggregation.matchBonus`) treats it as FALSY — the
    // documented no-op, carriers. A hand-edited/partial memo snapshot (reachable via "Load
    // file…": parseImport accepts configSnapshot as any truthy object) therefore rendered
    // "(looks)" around certified-carriers numbers. unitOf now mirrors the core exactly; this
    // gate pins the honest rendering for all three key populations.
    const data = seedToDataSet(1);
    const figure = seedToFigure(1);
    const score = scoreExact(figure, data); // certified-default numbers: NOT look-collapsed
    expect(score.relations.every((r) => r.effectiveLooks === undefined)).toBe(true);
    const memo = (snap: unknown) => ({
      figureSeed: 1,
      dataSeed: 1,
      figure,
      data,
      topCarriers: {},
      score,
      converged: true,
      convergedByCap: false,
      steps: 3,
      configSnapshot: snap as Config,
    });
    const craft = (mutate: (agg: Record<string, unknown>) => void): Config => {
      const c = JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
      const agg = c.aggregation as Record<string, unknown>;
      agg.unit = 'looks';
      mutate(agg);
      return c as unknown as Config;
    };
    // Route (run-library pass): each crafted memo migrates into a fresh mount's archive and is
    // opened from its library row — the same review-mode display path the old Load button fed.
    const load = async (snap: Config): Promise<{ root: HTMLElement; html: string }> => {
      clearResults();
      saveResult(memo(snap));
      const { root } = mount();
      await vi.waitFor(() => expect(root.querySelector('.librow')).not.toBeNull());
      q<HTMLElement>(root, '.librow').click();
      // wait on the CAPTION, not the total: the live session's slot-0 figure is the same
      // seedToFigure(1), so the total alone cannot distinguish live from loaded
      await vi.waitFor(() =>
        expect(q<HTMLElement>(root, '#figcaption').textContent).toContain('Loaded'),
      );
      expect(displayedTotal(root)).toBe(score.total.toFixed(3));
      return { root, html: panelHtml(root) };
    };
    // (1) THE SEAM: missing matchBonus key ⇒ the core's no-op branch ⇒ the panel says carriers
    const missing = await load(craft((agg) => void delete agg.matchBonus));
    expect(missing.html).not.toContain('(looks)');
    expect(missing.html).not.toContain('effective looks');
    missing.root.remove();
    // (2) explicit matchBonus:false ⇒ the documented no-op ⇒ carriers (unchanged behavior)
    const explicitOff = await load(craft((agg) => void (agg.matchBonus = false)));
    expect(explicitOff.html).not.toContain('(looks)');
    explicitOff.root.remove();
    // (3) NON-VACUITY control: explicit matchBonus:true ⇒ the looks branch DID run per the cfg,
    // and the panel says so — proving this gate discriminates on exactly the matchBonus read
    const explicitOn = await load(craft((agg) => void (agg.matchBonus = true)));
    expect(explicitOn.html).toContain('(looks)');
    explicitOn.root.remove();
  });
});

describe('app: RUN LIBRARY (auto-archive, dedup, star, migration, review mode)', () => {
  /** Settle the fire-and-forget archive chains (put → list → store.set). */
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const star = (root: HTMLElement): HTMLButtonElement =>
    q<HTMLButtonElement>(root, '[data-a="star"]');

  it('AUTO-archives exactly once at the done-edge: all endpoints, live caps, no re-fire while done', async () => {
    const archive = memoryArchive();
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] }, archive);
    expect(await archive.list()).toHaveLength(0); // nothing before done
    step(root); // both plateau → done
    expect(sessions[0]!.status).toBe('done');
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(1));
    const rec = (await archive.list())[0]!;
    expect(rec.figureSeed).toBe(sessions[0]!.figureSeed);
    expect(rec.endpointCount).toBe(2); // ALL trajectory endpoints, not just the best
    expect(rec.maxSteps).toBe(config.converge.maxSteps); // the LIVE cap at completion
    expect(rec.optimizer).toBe('multistart'); // the stamped composed-cfg optimizer
    expect(rec.starred).toBe(false);
    expect(rec.converged).toBe(true);
    // ADVERSARIAL: further notifies while done (Step clicks no-op but renders keep flowing)
    // must NOT re-archive — the capture is edge-triggered, not level-triggered
    step(root);
    step(root);
    await flush();
    expect(await archive.list()).toHaveLength(1);
    root.remove();
  });

  it('an IDENTICAL rerun (Reset → done on the same seeds+settings) dedups to ONE record', async () => {
    const archive = memoryArchive();
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] }, archive);
    step(root); // done #1
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(1));
    const firstId = (await archive.list())[0]!.id;
    q<HTMLButtonElement>(root, '[data-a="reset"]').click(); // fresh session, same seeds
    expect(sessions).toHaveLength(2);
    step(root); // done #2 — bit-identical content (the fake is deterministic)
    await vi.waitFor(() => expect(star(root).disabled).toBe(false)); // capture landed
    expect(await archive.list()).toHaveLength(1); // collided — the archive did not grow
    expect((await archive.list())[0]!.id).toBe(firstId); // and Star re-points at the SAME record
    root.remove();
  });

  it('a REVIVED run (cap raised at done, run finishes again) re-archives iff content differs', async () => {
    const min = config.converge.minSteps;
    const archive = memoryArchive();
    const { root, sessions } = mount({ slots: 1 }, archive); // no plateau — cap is the only exit
    const el = q<HTMLInputElement>(root, '[data-a="maxsteps"]');
    el.value = String(min);
    el.dispatchEvent(new Event('change'));
    for (let i = 0; i < min; i++) step(root); // run to the cap → done #1
    expect(sessions[0]!.status).toBe('done');
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(1));
    expect((await archive.list())[0]!.convergedByCap).toBe(true);
    // raise the cap: the done session COMES BACK TO LIFE (app.ts onEditMaxSteps → 'paused')
    el.value = String(min * 2);
    el.dispatchEvent(new Event('change'));
    expect(sessions[0]!.status).toBe('running');
    for (let i = 0; i < min; i++) step(root); // …and finishes AGAIN at the higher cap
    expect(sessions[0]!.status).toBe('done');
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(2)); // NEW content → NEW record
    const caps = (await archive.list()).map((r) => r.maxSteps).sort((a, b) => a - b);
    expect(caps).toEqual([min, min * 2]); // the two completions are distinguishable by facet
    // ADVERSARIAL: revive once more but change NOTHING (raise then lower back, no steps) —
    // the re-fired done-edge carries an identical signature and must be ABSORBED by dedup
    el.value = String(min * 3);
    el.dispatchEvent(new Event('change')); // revive → paused
    el.value = String(min * 2);
    el.dispatchEvent(new Event('change')); // re-done, bit-identical to completion #2
    await flush();
    expect(await archive.list()).toHaveLength(2);
    root.remove();
  });

  it('☆ Star round-trips through the controls button AND a library-row star (one record)', async () => {
    const archive = memoryArchive();
    const { root } = mount({ slots: 2, plateauAt: [1, 1] }, archive);
    step(root); // done
    await vi.waitFor(() => expect(star(root).disabled).toBe(false));
    expect(star(root).textContent).toBe('☆ Star');
    star(root).click();
    await vi.waitFor(() => expect(star(root).textContent).toBe('★ Starred'));
    expect((await archive.list())[0]!.starred).toBe(true);
    // the library row mirrors it, and its star button targets the SAME record
    const rowStar = q<HTMLButtonElement>(root, '.libstar');
    expect(rowStar.classList.contains('on')).toBe(true);
    rowStar.click();
    await vi.waitFor(() => expect(star(root).textContent).toBe('☆ Star'));
    expect((await archive.list())[0]!.starred).toBe(false);
    root.remove();
  });

  it('MIGRATES legacy manual saves exactly once: starred records, localStorage cleared', async () => {
    const data = seedToDataSet(1);
    const figure = seedToFigure(1);
    saveResult({
      figureSeed: 7,
      dataSeed: 1,
      figure,
      data,
      topCarriers: {},
      score: scoreExact(figure, data),
      converged: true,
      convergedByCap: false,
      steps: 5,
      configSnapshot: JSON.parse(JSON.stringify(config)) as Config,
    });
    const archive = memoryArchive(); // the PERSISTENT archive shared across "reloads"
    const { root } = mount({}, archive);
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(1));
    const rec = (await archive.list())[0]!;
    expect(rec.starred).toBe(true); // a manual save was a deliberate act — exactly what ★ means
    expect(rec.figureSeed).toBe(7);
    expect(rec.endpointCount).toBe(1);
    expect(listSerialized()).toEqual([]); // legacy key cleared AFTER the archive write landed
    root.remove();
    // "reload": a fresh startApp over the same storage + archive must not duplicate anything
    const { root: root2 } = mount({}, archive);
    await flush();
    expect(await archive.list()).toHaveLength(1);
    root2.remove();
  });

  it('OPENS an archived run under its OWN stored snapshot, not the live objective', async () => {
    // Archive carries a coincidence-OFF snapshot; the live session runs the config default
    // (weight 0.2, strong) — the review display must show NO bonus row (GUI-reproducibility).
    const offCfg = JSON.parse(JSON.stringify(config)) as Config;
    offCfg.bonuses.coincidence.weight = 0;
    const data = seedToDataSet(1);
    const figure = seedToFigure(1);
    const score = scoreExact(figure, data, offCfg); // scored UNDER that snapshot — honest memo
    saveResult({
      figureSeed: 1,
      dataSeed: 1,
      figure,
      data,
      topCarriers: {},
      score,
      converged: true,
      convergedByCap: false,
      steps: 4,
      configSnapshot: offCfg,
    });
    const { root } = mount(); // un-injected: the default openArchive() degradation path
    expect(root.querySelector('.bonusrow')).not.toBeNull(); // live default HAS the bonus row
    await vi.waitFor(() => expect(root.querySelector('.librow')).not.toBeNull());
    q<HTMLElement>(root, '.librow').click();
    await vi.waitFor(() =>
      expect(q<HTMLElement>(root, '#figcaption').textContent).toContain('Loaded'),
    );
    expect(displayedTotal(root)).toBe(score.total.toFixed(3));
    expect(root.querySelector('.bonusrow')).toBeNull(); // the STORED snapshot rules the display
    expect(cells(root).length).toBe(0); // review mode is the explicit display takeover
    root.remove();
  });

  it('Run after reviewing an archived run exits review mode and the LIVE run archives cleanly', async () => {
    const data = seedToDataSet(1);
    const figure = seedToFigure(1);
    saveResult({
      figureSeed: 9,
      dataSeed: 1,
      figure,
      data,
      topCarriers: {},
      score: scoreExact(figure, data),
      converged: true,
      convergedByCap: false,
      steps: 3,
      configSnapshot: JSON.parse(JSON.stringify(config)) as Config,
    });
    const archive = memoryArchive();
    const { root, sessions } = mount({ slots: 2, plateauAt: [2, 2] }, archive);
    await vi.waitFor(() => expect(root.querySelector('.librow')).not.toBeNull()); // migrated
    q<HTMLElement>(root, '.librow').click();
    await vi.waitFor(() =>
      expect(q<HTMLElement>(root, '#figcaption').textContent).toContain('Loaded'),
    );
    q<HTMLButtonElement>(root, '[data-a="runpause"]').click(); // Run clears the review takeover
    step(root); // Step works again (loaded is null) — and pauses the run
    step(root); // both plateau at 2 → done
    expect(sessions[0]!.status).toBe('done');
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(2));
    const seeds = (await archive.list()).map((r) => r.figureSeed).sort((a, b) => a - b);
    expect(seeds).toEqual([1, 9]); // the migrated memo AND the live run — no cross-contamination
    root.remove();
  });

  it('the REFERENCE cell selected at done: the run STILL archives and Star STILL arms (run-scoped)', async () => {
    const archive = memoryArchive();
    const { root } = mount({ slots: 2, plateauAt: [1, 1] }, archive);
    q<HTMLElement>(root, '.refcell').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    step(root); // done with the benchmark selected
    await vi.waitFor(async () => expect(await archive.list()).toHaveLength(1)); // capture is selection-independent
    await vi.waitFor(() => expect(star(root).disabled).toBe(false)); // the old Save rule is GONE
    root.remove();
  });

  it('stamps the ACTUAL optimizer into the composed session cfg (snapshots stop lying)', () => {
    const { sessions } = mount();
    expect(sessions[0]!.cfg.optimizer).toBe('multistart'); // default path stamps the default
    // and the pref round-trip: select basinhop, Reset → the NEXT composed cfg carries it
    const hopSessions: FakeSession[] = [];
    const root2 = document.createElement('div');
    document.body.appendChild(root2);
    startApp(
      root2,
      (f, d, cfg) => {
        const s = makeFakeSession(f, d, { cfg });
        hopSessions.push(s);
        return s;
      },
      (f, d, cfg) => {
        const s = makeFakeSession(f, d, { cfg }); // the hop-factory spy — same fake, hop route
        hopSessions.push(s);
        return s;
      },
    );
    q<HTMLElement>(root2, '.chip.omode[data-om="basinhop"]').dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    q<HTMLButtonElement>(root2, '[data-a="reset"]').click();
    expect(hopSessions).toHaveLength(2);
    expect(hopSessions[1]!.cfg.optimizer).toBe('basinhop'); // the snapshot tells the truth now
    root2.remove();
  });
});

describe('app: REFERENCE cell (golden bars benchmark)', () => {
  const LEN = 'page.displacement.magnitude';
  const click = (el: HTMLElement): void =>
    void el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const refCell = (root: HTMLElement): HTMLElement => q<HTMLElement>(root, '.refcell');
  const refScore = (root: HTMLElement): string =>
    q<HTMLElement>(root, '.refcell .tscore').textContent!;
  /** The reference's expected displayed total: golden bars of the dataset, scored under cfg. */
  const refTotal = (dataSeed: number, cfg: Config = config): string => {
    const d = seedToDataSet(dataSeed);
    return scoreExact(pageGoldenBarChart(d, cfg, 1, cfg.ui.referenceAnchor), d, cfg).total.toFixed(3);
  };

  it('renders FIRST with the "bars" badge (no status badge, no kind tag) and its exact total', () => {
    const { root } = mount({ slots: 3 });
    const strip = q<HTMLElement>(root, '#trajstrip');
    const first = strip.firstElementChild as HTMLElement;
    expect(first.classList.contains('refcell')).toBe(true);
    expect(first.dataset.id).toBe(String(REFERENCE_ID));
    expect(first.querySelector('[data-t="ref"]')!.textContent).toBe('bars'); // badge, not a kind tag
    expect(first.querySelector('[data-t="status"]')).toBeNull(); // it is not an optimization
    expect(first.querySelector('[data-t="kind"]')).toBeNull();
    expect(refScore(root)).toBe(refTotal(config.seeds.data));
    // every trajectory thumbnail comes AFTER it, untouched (ids and count as before)
    expect([...strip.children].slice(1).every((c) => c.classList.contains('traj'))).toBe(true);
    expect(cells(root).map((c) => c.dataset.id)).toEqual(['0', '1', '2']);
    // default selection at session start remains the FIRST REAL TRAJECTORY, never the reference
    expect(selectedId(root)).toBe('0');
    expect(first.classList.contains('selected')).toBe(false);
    root.remove();
  });

  it('selecting it shows its full breakdown; ☆ Star stays armed either way (run-scoped)', async () => {
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] });
    step(root); // both plateau → done → the auto-archive lands and arms Star
    expect(sessions[0]!.status).toBe('done');
    const star = q<HTMLButtonElement>(root, '[data-a="star"]');
    await vi.waitFor(() => expect(star.disabled).toBe(false));
    click(refCell(root));
    // sticky rules unchanged: the reference is now the ONE selected cell
    expect(refCell(root).classList.contains('selected')).toBe(true);
    expect(root.querySelectorAll('.traj.selected').length).toBe(0);
    // main display shows the reference figure's breakdown (total + status marker)
    expect(displayedTotal(root)).toBe(refTotal(config.seeds.data));
    expect(q<HTMLElement>(root, '.statusrow').textContent).toContain('reference');
    // Star stays ENABLED — starring favorites the RUN's archive record (every endpoint), so the
    // old "reference chart — not an evolved result" Save gate deliberately does NOT apply
    expect(star.disabled).toBe(false);
    // …and the reference itself SURVIVED done untouched (still first, still badged)
    expect(q<HTMLElement>(root, '#trajstrip').firstElementChild).toBe(refCell(root));
    expect(refCell(root).querySelector('[data-t="ref"]')!.textContent).toBe('bars');
    // a real-trajectory click leaves Star exactly as armed as before
    click(q<HTMLElement>(root, '.traj[data-id="0"]'));
    expect(star.disabled).toBe(false);
    root.remove();
  });

  it('is scored under the SESSION cfg: a disabled reading changes it on the NEXT session only', () => {
    const { root, sessions } = mount();
    const before = refScore(root);
    q<HTMLButtonElement>(root, `.chip[data-cid="${LEN}"]`).click(); // pending toggle
    step(root);
    // ADVERSARIAL: the live session's reference is a construction-time snapshot — untouched
    expect(refScore(root)).toBe(before);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click(); // the toggle BITES here
    expect(sessions.length).toBe(2);
    const after = refScore(root);
    expect(after).not.toBe(before); // the objective really changed the reference's total
    expect(after).toBe(refTotal(config.seeds.data, { ...config, carriers: { disabled: [LEN] } }));
    // its breakdown EXCLUDES the disabled id: select it and read the panel's census + rows
    click(refCell(root));
    expect(displayedTotal(root)).toBe(after);
    expect(q<HTMLElement>(root, '.comphdr').textContent).toContain(
      `${allCarriers(config).length - 1} distinct carriers`,
    );
    const names = [...root.querySelectorAll<HTMLElement>('.scorepanel .cname')];
    expect(names.some((n) => n.textContent!.startsWith('length'))).toBe(false);
    root.remove();
  });

  it('is NEVER the ★ best, even when its total beats every trajectory; selection stays sticky', () => {
    const { root, sessions } = mount({ slots: 3 });
    const s = sessions[0]!;
    for (const t of s.allTrajectories()) s.forceTotal(t.id, -999); // reference now beats them all
    step(root);
    expect(refCell(root).classList.contains('best')).toBe(false);
    expect(root.querySelectorAll('.refcell.best').length).toBe(0);
    expect(bestId(root)).toBeDefined(); // the ★ stayed among the (worse) trajectories
    // select the reference, keep stepping: no auto-switch away from it (sticky rules unchanged)
    click(refCell(root));
    step(root);
    step(root);
    expect(refCell(root).classList.contains('selected')).toBe(true);
    expect(displayedTotal(root)).toBe(refTotal(config.seeds.data));
    root.remove();
  });

  it('a NEW DATA SEED rebuilds it from the new dataset (deterministic seed edit)', () => {
    const { root, sessions } = mount();
    const el = q<HTMLInputElement>(root, '[data-a="dataseed"]');
    el.value = '2';
    el.dispatchEvent(new Event('change'));
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.dataSeed).toBe(2);
    expect(refScore(root)).toBe(refTotal(2)); // golden bars OF THE NEW DATA, rescored
    expect(refTotal(2)).not.toBe(refTotal(1)); // a real rebuild, not a stale repaint
    root.remove();
  });

  it('a "reload" with a stored disabled reading scores the INITIAL reference under it', () => {
    // ADVERSARIAL: prefs precedence (localStorage > config default) must reach the reference on
    // the very FIRST session of a fresh startApp — not only after a toggle + Reset.
    localStorage.setItem(
      'diagram-evolver:prefs:disabledCarriers',
      JSON.stringify([LEN]),
    );
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.carriers.disabled).toEqual([LEN]); // the composed session cfg…
    const want = refTotal(config.seeds.data, { ...config, carriers: { disabled: [LEN] } });
    expect(refScore(root)).toBe(want); // …is the cfg the reference was scored under
    expect(want).not.toBe(refTotal(config.seeds.data)); // and it genuinely differs from all-on
    // its breakdown census shrank by exactly the one disabled reading
    click(refCell(root));
    expect(q<HTMLElement>(root, '.comphdr').textContent).toContain(
      `${allCarriers(config).length - 1} distinct carriers`,
    );
    root.remove();
  });

  it('Reset while the reference is selected returns selection to the first trajectory', async () => {
    const { root, sessions } = mount({ slots: 2, plateauAt: [1, 1] });
    step(root); // done → the auto-archive lands
    click(refCell(root));
    const star = q<HTMLButtonElement>(root, '[data-a="star"]');
    await vi.waitFor(() => expect(star.disabled).toBe(false)); // armed even with the benchmark selected
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    // default selection is the NEW session's first trajectory — never the reference
    expect(refCell(root).classList.contains('selected')).toBe(false);
    expect(selectedId(root)).toBe(String(sessions[1]!.trajectories()[0]!.id));
    // Reset cleared the Star target (a fresh session has no archived record yet)
    expect(star.disabled).toBe(true);
    step(root); // the fresh session plateaus → done → the (deduped) capture re-arms Star
    await vi.waitFor(() => expect(star.disabled).toBe(false));
    root.remove();
  });

  it("shows the golden bars' COINCIDENT TRIPLE (upper y ≡ |rise| ≡ length) and the bonus row", () => {
    const { root, sessions } = mount();
    click(refCell(root));
    // the bonus row shows the exact weighted term of an independent rescoring under session cfg
    const d = seedToDataSet(config.seeds.data);
    const want = scoreExact(pageGoldenBarChart(d, sessions[0]!.cfg, 1, sessions[0]!.cfg.ui.referenceAnchor), d, sessions[0]!.cfg).bonuses.coincidence;
    expect(want).toBeGreaterThan(0); // grounded vertical bars really earn the bonus
    const row = root.querySelector('.bonusrow')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('coincidence bonus');
    expect(row.textContent).toContain(`w ${config.bonuses.coincidence.weight}`);
    expect(row.textContent).toContain(`+${want.toFixed(3)}`);
    // grounding + verticality make upper-y ≡ |rise| ≡ length (sorted census 2026-07-17): all
    // three pairs, eq 1.00 at display precision, under sales
    const salesLine = root.querySelectorAll('.scorepanel .coinline')[0]!; // sections: sales first
    expect(salesLine.textContent).toContain('coincident:');
    for (const pair of ['upper y ≡ |rise| 1.00', 'upper y ≡ length 1.00', '|rise| ≡ length 1.00']) {
      expect(salesLine.textContent).toContain(pair);
    }
    // strong is the DEFAULT since the 2026-07-03 promotion: the bonus row names the mode and
    // the path pairs carry their ink factor
    expect(root.querySelector('.bonusrow')!.textContent).toContain('coincidence bonus (strong)');
    expect(salesLine.textContent).toContain('ink');
    root.remove();
  });

  it('under a stored WEAK pref keeps the v2.2 rendering: mode named, NO ink factor on pair lines', () => {
    localStorage.setItem('diagram-evolver:prefs:coincidence', 'weak');
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe('weak'); // pref overrides the strong default
    click(refCell(root));
    const d = seedToDataSet(config.seeds.data);
    const want = scoreExact(pageGoldenBarChart(d, sessions[0]!.cfg, 1, sessions[0]!.cfg.ui.referenceAnchor), d, sessions[0]!.cfg).bonuses.coincidence;
    expect(root.querySelector('.bonusrow')!.textContent).toContain('coincidence bonus (weak)');
    expect(root.querySelector('.bonusrow')!.textContent).toContain(`+${want.toFixed(3)}`);
    const salesLine = root.querySelectorAll('.scorepanel .coinline')[0]!;
    expect(salesLine.textContent).toContain('upper y ≡ |rise| 1.00');
    expect(salesLine.textContent).not.toContain('ink');
    root.remove();
  });

  it('under STRONG mode shows the golden triple WITH high ink-path overlaps (mode + ink rendering)', () => {
    // a stored 'strong' pref reaches the very first session — and therefore the reference cell
    localStorage.setItem('diagram-evolver:prefs:coincidence', 'strong');
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe('strong');
    click(refCell(root));
    expect(root.querySelector('.bonusrow')!.textContent).toContain('coincidence bonus (strong)');
    // ground truth: the same figure rescored independently under the session cfg
    const d = seedToDataSet(config.seeds.data);
    const want = scoreExact(pageGoldenBarChart(d, sessions[0]!.cfg, 1, sessions[0]!.cfg.ui.referenceAnchor), d, sessions[0]!.cfg);
    expect(root.querySelector('.bonusrow')!.textContent).toContain(
      `+${want.bonuses.coincidence.toFixed(3)}`,
    );
    // the grounded triple survives strong mode: same ink (bar ≡ plumb from the axis ≡ its rise
    // leg), each pair showing ITS core-computed overlap — high, though < 1.00: the dataset's
    // smallest bars pay the θ_ink visible-extent gate (documented core behavior, not a defect)
    const salesLine = root.querySelectorAll('.scorepanel .coinline')[0]!;
    const triple = ['upper y ≡ |rise|', 'upper y ≡ length', '|rise| ≡ length'];
    for (const label of triple) {
      const pair = want.bonuses.pairs.find(
        (p) => p.key === 'sales' && `${p.aLabel} ≡ ${p.bLabel}` === label,
      )!;
      expect(pair).toBeDefined(); // the triple still earns the bonus in strong mode
      expect(pair.overlap!).toBeGreaterThan(0.7); // near-1 alignment (θ_ink discount only)
      expect(salesLine.textContent).toContain(
        `${label} ${pair.eq.toFixed(2)} · ink ${pair.overlap!.toFixed(2)}`,
      );
    }
    root.remove();
  });

  it('loses the bonus when the coincidence "off" selection bites (NEXT session), like any cfg knob', () => {
    const { root, sessions } = mount();
    q<HTMLButtonElement>(root, '#reinforcepanel .chip[data-cm="off"]').click();
    click(refCell(root));
    step(root);
    // ADVERSARIAL: the live session's reference is a construction-time snapshot — bonus still shown
    expect(root.querySelector('.bonusrow')).not.toBeNull();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click(); // the toggle BITES here
    expect(sessions.length).toBe(2);
    click(refCell(root));
    expect(root.querySelector('.bonusrow')).toBeNull();
    expect(root.querySelector('.coinline')).toBeNull();
    // and the displayed total is the golden bars rescored WITHOUT the term
    const cfg0: Config = {
      ...config,
      bonuses: {
        ...config.bonuses,
        coincidence: { ...config.bonuses.coincidence, weight: 0 },
      },
    };
    expect(displayedTotal(root)).toBe(refTotal(config.seeds.data, cfg0));
    expect(refTotal(config.seeds.data, cfg0)).not.toBe(refTotal(config.seeds.data));
    root.remove();
  });

  it('config.ui.showReferenceBars = false simply removes the cell (gallery unaffected)', () => {
    const prev = config.ui.showReferenceBars;
    config.ui.showReferenceBars = false;
    try {
      const { root } = mount({ slots: 3 });
      expect(root.querySelector('.refcell')).toBeNull();
      expect(cells(root).map((c) => c.dataset.id)).toEqual(['0', '1', '2']);
      expect(selectedId(root)).toBe('0');
      root.remove();
    } finally {
      config.ui.showReferenceBars = prev;
    }
  });
});


// ── optimizer pod: pending/live + factory switch (W2-GUI, 2026-07-13) ─────────────
describe('app: optimizer selection (basin hop as a next-session factory switch)', () => {
  function mountWithHopSpy(): { root: HTMLElement; sessions: FakeSession[]; hopCalls: number[] } {
    const sessions: FakeSession[] = [];
    const hopCalls: number[] = [];
    const root = document.createElement('div');
    document.body.appendChild(root);
    startApp(
      root,
      (f, d, cfg) => {
        const s = makeFakeSession(f, d, { cfg });
        sessions.push(s);
        return s;
      },
      (f, d, cfg) => {
        hopCalls.push(f);
        const s = makeFakeSession(f, d, { cfg });
        sessions.push(s);
        return s;
      },
    );
    return { root, sessions, hopCalls };
  }

  it('default is multistart; selecting basin hop is PENDING until Reset, then the hop factory runs', () => {
    const { root, hopCalls } = mountWithHopSpy();
    expect(hopCalls.length).toBe(0);
    (root.querySelector('.chip[data-om="basinhop"]') as HTMLElement).click();
    expect(hopCalls.length).toBe(0); // pending only — the live session is untouched
    expect((root.querySelector('[data-o="pending"]') as HTMLElement).hidden).toBe(false);
    (root.querySelector('[data-a="reset"]') as HTMLElement).click();
    expect(hopCalls.length).toBe(1); // the NEXT session runs the hop layer
  });

  it('the choice persists across a "reload" (fresh startApp reads the stored pref)', () => {
    const first = mountWithHopSpy();
    (first.root.querySelector('.chip[data-om="basinhop"]') as HTMLElement).click();
    const second = mountWithHopSpy(); // fresh app, same storage
    expect(second.hopCalls.length).toBe(1); // initial session already uses the hop factory
  });
});
