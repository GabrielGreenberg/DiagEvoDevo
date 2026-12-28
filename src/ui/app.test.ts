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
import { bundleSystems, bundleTwins, databaseCfg, drawsInFigureSpace, type DatabaseBundle } from '../core/systems/database';
import bundledDb from '../core/systems/database.json';
import { loadUserSystems } from '../persistence/systems';
import { seedToDataSet } from '../core/data';
import { seedToFigure } from '../core/figure';
import { pageGoldenBarChart } from '../core/fixtures';
import { scoreExact } from '../core/score';
import { applyScoringValues, SCORING_PRESETS } from '../scoringOptions';
import { BUILTIN_SYSTEMS } from '../core/systems/builtins';
import { TABS } from './tabs';
import { buildScene } from '../core/vision/scene';
import { runStrategy } from '../core/vision/run';
import { getStrategy } from '../core/vision/strategies';
import { getKeyCase } from '../core/vision/keyCases';
import { CASES, caseDisplay } from '../core/cases/cases';
import { allCarriers, canonicalDisabledIds, carriers } from '../core/measurements/registry';
/** The readings a fresh app starts with off (config carriers.disabled: the cross-selected ends). */
const DEF = canonicalDisabledIds(config.carriers.disabled);
import { REFERENCE_ID } from './reference';
import { makeFakeSession, type FakeSession, type FakeSessionOptions } from './fixtures';
import { REPO_GALLERY } from './galleryStore';
import { clearResults, saveResult, listSerialized } from '../persistence/store';
import { memoryArchive, type ArchiveStore } from '../persistence/archive';
import {
  clearMaxSteps,
  clearPlateauRelEps,
  clearDisabledCarriers,
  loadDisabledCarriers,
  clearScoringValues,
  clearOptimizer,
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
  clearScoringValues(); // …and every scoring option at its config default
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

  it('renders one chip per DISTINCT carrier, grouped, on by default except the config’s off list', () => {
    const { root } = mount();
    const chips = [...root.querySelectorAll<HTMLElement>('#readingspanel .chip')];
    const all = allCarriers(config);
    expect(chips.length).toBe(all.length); // 18 under the v1 geometry — but derived, not hardcoded
    expect(new Set(chips.map((c) => c.dataset.cid))).toEqual(new Set(all.map((c) => c.id)));
    expect(chips.filter((c) => c.classList.contains('off')).map((c) => c.dataset.cid).sort()).toEqual([...DEF].sort());
    expect(chip(root, LEN).textContent).toBe('length'); // plain-English label, no ids
    expect(root.querySelectorAll('#readingspanel .rgroup').length).toBe(5); // x·y·dist·extent·angles (sorted census)
    expect(pendhint(root).hidden).toBe(true); // pending = live at start
    expect(q<HTMLElement>(root, '[data-r="count"]').textContent).toBe(`${all.length - DEF.length}/${all.length} on`);
    root.remove();
  });

  it('clicking toggles the PENDING set only: persisted at once, live session untouched', () => {
    const { root, sessions } = mount();
    const before = displayedTotal(root);
    chip(root, LEN).click();
    // persisted immediately (survives reloads)…
    expect(loadDisabledCarriers()).toEqual([...DEF, LEN]);
    // …chip shows off + pending, strip hints "applies on Reset"
    expect(chip(root, LEN).classList.contains('off')).toBe(true);
    expect(chip(root, LEN).classList.contains('pending')).toBe(true);
    expect(pendhint(root).hidden).toBe(false);
    // ADVERSARIAL: the LIVE session keeps its objective — cfg snapshot unchanged, display unchanged
    expect(sessions.length).toBe(1); // no new session was created
    expect(sessions[0]!.cfg.carriers.disabled).toEqual(DEF);
    step(root);
    expect(displayedTotal(root)).toBe(before);
    // clicking again re-enables and clears the hint
    chip(root, LEN).click();
    expect(loadDisabledCarriers()).toEqual(DEF);
    expect(chip(root, LEN).classList.contains('off')).toBe(false);
    expect(pendhint(root).hidden).toBe(true);
    root.remove();
  });

  it('applies on Reset: the NEXT session is constructed with the disabled set; hint clears', () => {
    const { root, sessions } = mount();
    chip(root, LEN).click();
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.carriers.disabled).toEqual([...DEF, LEN]); // the toggle BIT at construction
    // pending == live again: hint gone, chip stays off (still excluded, no longer "pending")
    expect(pendhint(root).hidden).toBe(true);
    expect(chip(root, LEN).classList.contains('off')).toBe(true);
    expect(chip(root, LEN).classList.contains('pending')).toBe(false);
    // …and the disabled reading is genuinely OUT of the running objective's breakdown
    const b = sessions[1]!.detail(sessions[1]!.trajectories()[0]!.id)!.breakdown;
    expect(b.distinctCarriers).toBe(carriers(config).length - 1);
    for (const r of b.relations) expect(r.carriers.some((c) => c.id === LEN)).toBe(false);
    root.remove();
  });

  it('applies on a NEW SEED session too, and round-trips a "reload" (fresh startApp)', () => {
    const a = mount();
    a.root.querySelector<HTMLButtonElement>(`.chip[data-cid="${LEN}"]`)!.click();
    q<HTMLButtonElement>(a.root, '[data-a="newfig"]').click(); // new figure seed → new session
    expect(a.sessions[1]!.cfg.carriers.disabled).toEqual([...DEF, LEN]);
    a.root.remove();
    // simulate a page reload: a brand-new app instance over the same localStorage
    const b = mount();
    expect(b.sessions[0]!.cfg.carriers.disabled).toEqual([...DEF, LEN]); // applied to the INITIAL session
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
    expect(sessions[0]!.cfg.carriers.disabled).toEqual([LEN, ...DEF]);
    expect(chip(root, LEN).classList.contains('off')).toBe(true);
    expect(pendhint(root).hidden).toBe(true); // pending == live (no phantom "pending" from garbage)
    // and the toggle is CLEARABLE: one click re-enables (the alias can't linger in the set)
    chip(root, LEN).click();
    expect(loadDisabledCarriers()).toEqual(DEF);
    expect(chip(root, LEN).classList.contains('off')).toBe(false);
    q<HTMLButtonElement>(root, '[data-a="reset"]').click();
    expect(sessions[1]!.cfg.carriers.disabled).toEqual(DEF); // back to the defaults
    root.remove();
  });

  it('a reading added after the set was stored starts OFF; one the user switched on stays on', () => {
    const CROSS = DEF[0]!;
    // a set stored before the cross-selected ends existed: they come up off, LEN stays off
    localStorage.setItem('diagram-evolver:prefs:disabledCarriers', JSON.stringify([LEN]));
    const a = mount();
    expect(chip(a.root, CROSS).classList.contains('off')).toBe(true);
    // switch it ON: saved with the readings known now…
    chip(a.root, CROSS).click();
    expect(loadDisabledCarriers()).not.toContain(CROSS);
    a.root.remove();
    // …so a reload keeps it on (it is no longer new to this set)
    const b = mount();
    expect(chip(b.root, CROSS).classList.contains('off')).toBe(false);
    expect(chip(b.root, LEN).classList.contains('off')).toBe(true);
    b.root.remove();
  });
});

describe('app: SCORING panel (registry-driven controls, gating, presets, explainer)', () => {
  const row = (root: HTMLElement, id: string): HTMLElement =>
    q<HTMLElement>(root, `#scoringpanel [data-row="${id}"]`);
  const toggle = (root: HTMLElement, id: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#scoringpanel .sctoggle[data-opt="${id}"]`);
  const choice = (root: HTMLElement, id: string, v: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#scoringpanel .scchoice[data-opt="${id}"][data-v="${v}"]`);
  const preset = (root: HTMLElement, id: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `#scoringpanel .scpreset[data-preset="${id}"]`);
  const pend = (root: HTMLElement): HTMLElement => q<HTMLElement>(root, '#scoringpanel [data-sc="pending"]');
  const custom = (root: HTMLElement): HTMLElement => q<HTMLElement>(root, '#scoringpanel [data-sc="custom"]');
  const setNum = (root: HTMLElement, id: string, x: number): void => {
    const input = q<HTMLInputElement>(root, `#scoringpanel .scnum[data-opt="${id}"]`);
    input.value = String(x);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const reset = (root: HTMLElement): void => q<HTMLButtonElement>(root, '[data-a="reset"]').click();
  const explainer = (root: HTMLElement): string => q<HTMLElement>(root, '#explainerpanel').textContent!;
  const stored = (): Record<string, unknown> | null => {
    const raw = localStorage.getItem('diagram-evolver:prefs:scoring');
    return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
  };

  it('renders defaults: Default preset selected, core open, advanced folded, nothing pending, certified cfg', () => {
    const { root, sessions } = mount();
    expect(preset(root, 'default').classList.contains('sel')).toBe(true);
    expect(preset(root, 'neutral').classList.contains('sel')).toBe(false);
    expect(custom(root).hidden).toBe(true);
    expect(pend(root).hidden).toBe(true);
    expect(toggle(root, 'extraMatches').textContent).toBe('on');
    expect(toggle(root, 'agreement').textContent).toBe('on');
    expect(choice(root, 'agreementKind', 'strong').classList.contains('off')).toBe(false);
    expect(row(root, 'agreementStrength').hidden).toBe(false);
    expect(row(root, 'visibleRulerStrength').hidden).toBe(true); // ruler off ⇒ its strength hidden
    expect(q<HTMLDetailsElement>(root, '#scoringpanel .scadvanced').open).toBe(false);
    expect(root.querySelector('#scoringpanel [data-section="core"] [data-row="extraMatches"]')).not.toBeNull();
    expect(root.querySelector('#scoringpanel [data-section="advanced"] [data-row="pointsOrder"]')).not.toBeNull();
    // the initial session runs EXACTLY the config's scoring fields
    const c = sessions[0]!.cfg;
    expect(c.aggregation).toEqual(config.aggregation);
    expect(c.bonuses).toEqual(config.bonuses);
    expect(c.penalties).toEqual(config.penalties);
    expect(c.weights).toEqual(config.weights);
    root.remove();
  });

  it('switching a term off: persisted at once, dependents HIDE, live session untouched until Reset', () => {
    const { root, sessions } = mount();
    const before = displayedTotal(root);
    toggle(root, 'agreement').click();
    expect(stored()).toEqual({ agreement: false });
    expect(toggle(root, 'agreement').textContent).toBe('off');
    for (const id of ['agreementKind', 'agreementStrength', 'agreeLengthTol', 'agreeInkTol', 'minInkLength']) {
      expect(row(root, id).hidden, id).toBe(true);
    }
    // a group whose options are all hidden loses its heading too
    expect(q<HTMLElement>(root, '#scoringpanel [data-group="advanced:Agreement bonus details"]').hidden).toBe(true);
    expect(row(root, 'agreement').classList.contains('pending')).toBe(true);
    expect(pend(root).hidden).toBe(false);
    expect(custom(root).hidden).toBe(false); // matches no preset
    // ADVERSARIAL: the live session keeps its objective
    expect(sessions.length).toBe(1);
    expect(sessions[0]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    step(root);
    expect(displayedTotal(root)).toBe(before);
    // Reset bites: weight 0, nothing pending, and switching back on restores the dependents
    reset(root);
    expect(sessions.length).toBe(2);
    expect(sessions[1]!.cfg.bonuses.coincidence.weight).toBe(0);
    expect(pend(root).hidden).toBe(true);
    toggle(root, 'agreement').click();
    expect(row(root, 'agreementKind').hidden).toBe(false);
    expect(choice(root, 'agreementKind', 'strong').classList.contains('off')).toBe(false); // remembered
    root.remove();
  });

  it('a hidden option keeps its value: weak kind survives the agreement bonus going off and on', () => {
    const { root, sessions } = mount();
    choice(root, 'agreementKind', 'weak').click();
    toggle(root, 'agreement').click(); // off
    toggle(root, 'agreement').click(); // on again
    expect(choice(root, 'agreementKind', 'weak').classList.contains('off')).toBe(false);
    reset(root);
    expect(sessions[1]!.cfg.bonuses.coincidence.mode).toBe('weak');
    expect(sessions[1]!.cfg.bonuses.coincidence.weight).toBe(config.bonuses.coincidence.weight);
    root.remove();
  });

  it('extra matches OFF hides "count once" (core scope rule) and the cfg never carries looks', () => {
    const { root, sessions } = mount();
    toggle(root, 'countLooks').click(); // on
    expect(row(root, 'looksResidue').hidden).toBe(false);
    toggle(root, 'extraMatches').click(); // off ⇒ countLooks + residue disappear
    expect(row(root, 'countLooks').hidden).toBe(true);
    expect(row(root, 'looksResidue').hidden).toBe(true);
    reset(root);
    expect(sessions[1]!.cfg.aggregation.matchBonus).toBe(false);
    expect(sessions[1]!.cfg.aggregation.unit).toBe('carriers');
    toggle(root, 'extraMatches').click(); // back on: the remembered countLooks re-arms
    expect(toggle(root, 'countLooks').textContent).toBe('on');
    reset(root);
    expect(sessions[2]!.cfg.aggregation.unit).toBe('looks');
    // the score panel names the objective the session actually runs
    expect(q<HTMLElement>(root, '.scorepanel').innerHTML).toContain('(looks)');
    root.remove();
  });

  it('NEUTRAL preset: one click, applies on Reset, explainer then shows bonuses/penalty steps honestly', () => {
    const { root, sessions } = mount();
    preset(root, 'neutral').click();
    expect(preset(root, 'neutral').classList.contains('sel')).toBe(true);
    expect(preset(root, 'default').classList.contains('sel')).toBe(false);
    expect(pend(root).hidden).toBe(false);
    // explainer describes the LIVE run, not the pending one
    expect(explainer(root)).toContain('Agreement (strength');
    reset(root);
    const c = sessions[1]!.cfg;
    expect(c.aggregation.matchBonus).toBe(false);
    expect(c.bonuses.coincidence.weight).toBe(0);
    expect(c.bonuses.inkedFraction.weight).toBe(0);
    expect(c.penalties.spuriousness).toBe(0);
    expect(c.penalties.offPageInk).toBe(config.penalties.offPageInk);
    expect(pend(root).hidden).toBe(true);
    expect(explainer(root)).toContain('only the best reading counts');
    expect(explainer(root)).toContain('No bonuses are switched on.');
    expect(explainer(root)).toContain('Off the page');
    expect(explainer(root)).not.toContain('Meaningless variation');
    expect(root.querySelector('#explainerpanel .exstep.off')).not.toBeNull();
    // and Default brings everything back
    preset(root, 'default').click();
    reset(root);
    expect(sessions[2]!.cfg.bonuses).toEqual(config.bonuses);
    expect(stored()).toEqual({});
    root.remove();
  });

  it('a number edit is sanitized, persisted, pending, and bites on Reset; warnings speak', () => {
    const { root, sessions } = mount();
    setNum(root, 'proportionTolerance', 3);
    expect(stored()).toEqual({ proportionTolerance: 3 });
    expect(row(root, 'proportionTolerance').classList.contains('pending')).toBe(true);
    setNum(root, 'bestDominance', 1e6); // clamps to the option's max
    expect(stored()!.bestDominance).toBe(32);
    setNum(root, 'pointsOrder', 9); // breaks the ladder order ⇒ a warning, never a block
    expect(q<HTMLElement>(root, '#scoringpanel [data-sc="warn"]').hidden).toBe(false);
    reset(root);
    expect(sessions[1]!.cfg.sigma0Sq).toBe(3);
    expect(sessions[1]!.cfg.aggregation.beta).toBe(32);
    expect(sessions[1]!.cfg.weights.w_ord).toBe(9);
    root.remove();
  });

  it('round-trips a "reload": a fresh startApp builds the INITIAL session from the stored values', () => {
    const first = mount();
    toggle(first.root, 'meaninglessVariation').click();
    first.root.remove();
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.penalties.spuriousness).toBe(0);
    expect(toggle(root, 'meaninglessVariation').textContent).toBe('off');
    expect(pend(root).hidden).toBe(true);
    root.remove();
  });

  it('MIGRATES legacy per-control prefs on startup (matches off, coincidence boolean true ⇒ weak)', () => {
    localStorage.setItem('diagram-evolver:prefs:matchBonus', 'false');
    localStorage.setItem('diagram-evolver:prefs:coincidence', 'true');
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.aggregation.matchBonus).toBe(false);
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe('weak');
    expect(toggle(root, 'extraMatches').textContent).toBe('off');
    root.remove();
  });

  it('garbage stored values fall back to the defaults (no phantom terms, nothing pending)', () => {
    localStorage.setItem('diagram-evolver:prefs:scoring', '{"visibleRuler":"TRUE","agreementKind":"sorta"}');
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.bonuses.inkedFraction.weight).toBe(0);
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe(config.bonuses.coincidence.mode);
    expect(preset(root, 'default').classList.contains('sel')).toBe(true);
    root.remove();
  });

  it('switching ON the registered-off visible-ruler bonus arms it at the configured weight and the score row appears', () => {
    const { root, sessions } = mount();
    toggle(root, 'visibleRuler').click();
    expect(row(root, 'visibleRulerStrength').hidden).toBe(false);
    expect(row(root, 'minInkLength').hidden).toBe(false);
    reset(root);
    expect(sessions[1]!.cfg.bonuses.inkedFraction.weight).toBe(config.ui.scoring.armWeights.inkedFraction);
    expect(explainer(root)).toContain('Visible ruler (strength');
    root.remove();
  });
});

describe('app: score panel under stale or partial snapshots', () => {
  const panelHtml = (root: HTMLElement): string => q<HTMLElement>(root, '.scorepanel').innerHTML;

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
    expect(after).toBe(refTotal(config.seeds.data, { ...config, carriers: { disabled: [...DEF, LEN] } }));
    // its breakdown EXCLUDES the disabled id: select it and read the panel's census + rows
    click(refCell(root));
    expect(displayedTotal(root)).toBe(after);
    expect(q<HTMLElement>(root, '.comphdr').textContent).toContain(
      `${carriers(config).length - 1} distinct readings`,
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
    expect(sessions[0]!.cfg.carriers.disabled).toEqual([LEN, ...DEF]); // the composed session cfg (a set stored before the cross ends existed gets them off)…
    const want = refTotal(config.seeds.data, { ...config, carriers: { disabled: [...DEF, LEN] } });
    expect(refScore(root)).toBe(want); // …is the cfg the reference was scored under
    expect(want).not.toBe(refTotal(config.seeds.data)); // and it genuinely differs from all-on
    // its breakdown census shrank by exactly the one disabled reading
    click(refCell(root));
    expect(q<HTMLElement>(root, '.comphdr').textContent).toContain(
      `${carriers(config).length - 1} distinct readings`,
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
    expect(row.textContent).toContain('agreement bonus');
    expect(row.textContent).toContain(`strength ${config.bonuses.coincidence.weight}`);
    expect(row.textContent).toContain(`+${want.toFixed(3)}`);
    // grounding + verticality make upper-y ≡ |rise| ≡ length (sorted census 2026-07-17): all
    // three pairs, eq 1.00 at display precision, under sales
    const salesLine = root.querySelectorAll('.scorepanel .coinline')[0]!; // sections: sales first
    expect(salesLine.textContent).toContain('agree:');
    for (const pair of ['upper y = |rise| 1.00', 'upper y = length 1.00', '|rise| = length 1.00']) {
      expect(salesLine.textContent).toContain(pair);
    }
    // strong is the DEFAULT since the 2026-07-03 promotion: the bonus row names the mode and
    // the path pairs carry their ink factor
    expect(root.querySelector('.bonusrow')!.textContent).toContain('agreement bonus (same ink)');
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
    expect(root.querySelector('.bonusrow')!.textContent).toContain('agreement bonus (same number)');
    expect(root.querySelector('.bonusrow')!.textContent).toContain(`+${want.toFixed(3)}`);
    const salesLine = root.querySelectorAll('.scorepanel .coinline')[0]!;
    expect(salesLine.textContent).toContain('upper y = |rise| 1.00');
    expect(salesLine.textContent).not.toContain('ink');
    root.remove();
  });

  it('under STRONG mode shows the golden triple WITH high ink-path overlaps (mode + ink rendering)', () => {
    // a stored 'strong' pref reaches the very first session — and therefore the reference cell
    localStorage.setItem('diagram-evolver:prefs:coincidence', 'strong');
    const { root, sessions } = mount();
    expect(sessions[0]!.cfg.bonuses.coincidence.mode).toBe('strong');
    click(refCell(root));
    expect(root.querySelector('.bonusrow')!.textContent).toContain('agreement bonus (same ink)');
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
    const triple = ['upper y = |rise|', 'upper y = length', '|rise| = length'];
    for (const label of triple) {
      const pair = want.bonuses.pairs.find(
        (p) => p.key === 'sales' && `${p.aLabel} = ${p.bLabel}` === label,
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
    q<HTMLButtonElement>(root, '#scoringpanel .sctoggle[data-opt="agreement"]').click();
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

describe('app: tabs and the sandbox (2026-12-04 workbench design)', () => {
  const tabBtn = (root: HTMLElement, id: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `[data-tab-btn="${id}"]`);
  const section = (root: HTMLElement, id: string): HTMLElement => q<HTMLElement>(root, `main[data-tab="${id}"]`);
  const sandboxTotal = (root: HTMLElement): string =>
    q<HTMLElement>(root, '.sbxterms tr[data-key="total"] td.num').textContent!;

  beforeEach(() => history.replaceState(null, '', '#'));

  it('renders one tab per registry entry; Evolve is shown by default and the others hidden', () => {
    const { root } = mount();
    expect([...root.querySelectorAll<HTMLElement>('[data-tab-btn]')].map((b) => b.dataset.tabBtn)).toEqual(
      TABS.map((t) => t.id),
    );
    expect(section(root, 'evolve').hidden).toBe(false);
    for (const t of TABS.slice(1)) expect(section(root, t.id).hidden).toBe(true);
    expect(tabBtn(root, 'evolve').classList.contains('active')).toBe(true);
    root.remove();
  });

  it('switching shows exactly one tab, records it in the URL hash, and a fresh mount restores it', () => {
    const { root } = mount();
    tabBtn(root, 'library').click();
    expect(section(root, 'library').hidden).toBe(false);
    expect(section(root, 'evolve').hidden).toBe(true);
    expect(location.hash).toBe('#library');
    root.remove();
    const again = mount(); // "reload"
    expect(section(again.root, 'library').hidden).toBe(false);
    again.root.remove();
  });

  it('the ONE scoring panel moves to the sandbox and back (same element, never cloned)', () => {
    const { root } = mount();
    const panel = q<HTMLElement>(root, '#scoringpanel');
    expect(section(root, 'evolve').contains(panel)).toBe(true);
    tabBtn(root, 'sandbox').click();
    expect(section(root, 'sandbox').contains(panel)).toBe(true);
    expect(root.querySelectorAll('#scoringpanel').length).toBe(1);
    tabBtn(root, 'evolve').click();
    expect(section(root, 'evolve').contains(panel)).toBe(true);
    expect(q<HTMLElement>(root, '#scoringpanel')).toBe(panel);
    root.remove();
  });

  it('the sandbox starts from the reference bars and reads level with them', () => {
    const { root } = mount();
    tabBtn(root, 'sandbox').click();
    expect(q<HTMLElement>(root, '.sbxsummary').textContent).toBe('Level with the bar chart.');
    expect(q<HTMLElement>(root, '.sbxterms tr[data-key="total"] td:last-child').textContent).toBe('+0.000');
    root.remove();
  });

  it('a scoring preset change re-scores the sandbox immediately (pending setup, no new run needed)', () => {
    const { root } = mount();
    tabBtn(root, 'sandbox').click();
    const before = sandboxTotal(root);
    q<HTMLButtonElement>(root, '[data-preset="neutral"]').click();
    const after = sandboxTotal(root);
    expect(after).not.toBe(before);
    // and the sandbox's number is the exact score of the bars under the NEUTRAL setup
    const neutral = applyScoringValues(config, SCORING_PRESETS.find((p) => p.id === 'neutral')!.values);
    const d = seedToDataSet(config.seeds.data);
    const want = scoreExact(pageGoldenBarChart(d, neutral, 1, neutral.ui.referenceAnchor), d, neutral).total;
    expect(after).toBe(`+${want.toFixed(3)}`);
    root.remove();
  });

  it('a typed coordinate re-scores; a non-number is ignored (no NaN reaches the score)', () => {
    const { root } = mount();
    tabBtn(root, 'sandbox').click();
    const before = sandboxTotal(root);
    const input = q<HTMLInputElement>(root, 'input.sbxcoord[data-seg="3"][data-k="3"]');
    input.value = 'abc';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sandboxTotal(root)).toBe(before);
    input.value = '5';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sandboxTotal(root)).not.toBe(before);
    expect(sandboxTotal(root)).not.toMatch(/NaN/);
    q<HTMLButtonElement>(root, '.sbxundo').click();
    expect(sandboxTotal(root)).toBe(before);
    root.remove();
  });

  it('"Load" swaps in a rival recipe and the comparison names a term', () => {
    const { root } = mount();
    tabBtn(root, 'sandbox').click();
    q<HTMLSelectElement>(root, '.sbxstart').value = 'recipe:dot-plot';
    q<HTMLButtonElement>(root, '.sbxload').click();
    expect(q<HTMLElement>(root, '.sbxsummary').textContent).toMatch(/(below|above) the bar chart, mostly from /);
    root.remove();
  });
});

describe('app: Sandbox constraints and the counterexample gallery (workbench step 7)', () => {
  const tabBtn = (root: HTMLElement, id: string): HTMLButtonElement => q<HTMLButtonElement>(root, `[data-tab-btn="${id}"]`);
  const items = (root: HTMLElement): string[] =>
    [...root.querySelectorAll<HTMLElement>('.sbxconslist li')].map((li) => li.textContent!.replace('×', '').trim());
  const coord = (root: HTMLElement, seg: number, k: number): HTMLInputElement =>
    q<HTMLInputElement>(root, `input.sbxcoord[data-seg="${seg}"][data-k="${k}"]`);
  const lowY = (root: HTMLElement, seg: number): number => Math.min(Number(coord(root, seg, 1).value), Number(coord(root, seg, 3).value));
  const add = (root: HTMLElement, reading: string, role: string, val = ''): void => {
    q<HTMLSelectElement>(root, '.sbxconsreading').value = reading;
    q<HTMLSelectElement>(root, '.sbxconsrole').value = role;
    q<HTMLInputElement>(root, '.sbxconsval').value = val;
    q<HTMLButtonElement>(root, '.sbxconsaddbtn').click();
  };
  const edit = (root: HTMLElement, seg: number, k: number, v: number): void => {
    const input = coord(root, seg, k);
    input.value = String(v);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:gallery');
  });

  it('constraints: "use this figure\'s system" lists the bar chart\'s system; clear empties it; impossible roles are refused', () => {
    const { root } = mount();
    tabBtn(root, 'sandbox').click();
    expect(items(root)).toEqual(['none']);
    q<HTMLButtonElement>(root, '.sbxconsfromsys').click();
    const sys = items(root);
    expect(sys.length).toBeGreaterThanOrEqual(3);
    expect(sys.some((t) => /carries the values/.test(t))).toBe(true);
    expect(sys.some((t) => /carries label order/.test(t))).toBe(true);
    q<HTMLButtonElement>(root, '.sbxconsclear').click();
    expect(items(root)).toEqual(['none']);
    add(root, 'page.displacement.magnitude', 'values-reversed');
    expect(items(root)).toEqual(['none']);
    expect(q<HTMLElement>(root, '.sbxconsmsg').textContent).toMatch(/can't carry the values reversed/);
    add(root, 'page.displacement.magnitude', 'values');
    add(root, 'page.displacement.magnitude', 'values', '0.2'); // one constraint per reading: replaces
    expect(items(root)).toHaveLength(1);
    expect(items(root)[0]).toMatch(/length/i);
    root.remove();
  });

  it('constraints are held after every edit while "hold" is on, and not when it is off', () => {
    const { root } = mount();
    tabBtn(root, 'sandbox').click();
    add(root, 'frame.lo.projPerp', 'still'); // every bar's lower end level (free level)
    const level = lowY(root, 0);
    const tol = config.bonuses.coincidence.sigmaEqLen / 2;
    edit(root, 3, 1, Number(coord(root, 3, 1).value) + 30);
    edit(root, 3, 3, Number(coord(root, 3, 3).value) + 30);
    expect(Math.abs(lowY(root, 3) - lowY(root, 0))).toBeLessThan(tol);
    expect(Math.abs(lowY(root, 0) - level)).toBeLessThan(30); // the correction is shared, not dumped on bar 0
    q<HTMLInputElement>(root, '.sbxconshold').checked = false;
    q<HTMLInputElement>(root, '.sbxconshold').dispatchEvent(new Event('change'));
    const before = lowY(root, 5);
    edit(root, 5, 1, Number(coord(root, 5, 1).value) + 40);
    edit(root, 5, 3, Number(coord(root, 5, 3).value) + 40);
    expect(lowY(root, 5)).toBeCloseTo(before + 40, 1);
    root.remove();
  });

  it('the Case studies tab shows every case: its figures, a score per figure × setup equal to the evaluation, and Open in Sandbox', () => {
    const { root } = mount();
    tabBtn(root, 'cases').click();
    const cases = root.querySelectorAll<HTMLElement>('.casestudy');
    expect(cases.length).toBe(CASES.length);
    const c = CASES[0]!;
    const r = caseDisplay(c);
    const el = cases[0]!;
    expect(el.querySelectorAll('canvas.casethumb').length).toBe(c.figures.length);
    for (const f of c.figures)
      for (const s of c.setups)
        expect(el.querySelector(`.casescores tr[data-fig="${f.id}"] td[data-setup="${s.id}"]`)!.textContent).toBe(r.display[f.id]![s.id]!.total.toFixed(3));
    // the Scoring panel does not move a case's numbers (each setup is fixed by the case)
    expect(el.querySelector('.casescores')!.textContent).not.toMatch(/…/); // the means are filled
    q<HTMLButtonElement>(el, `.caseopen[data-fig="${c.figures[2]!.id}"]`).click();
    expect(q<HTMLElement>(root, 'main[data-tab="sandbox"]').hidden).toBe(false);
    root.remove();
  });

  it('the Strategies tab shows the reader’s scene of a key case, equal to buildScene, and redraws on every control', () => {
    const { root } = mount();
    tabBtn(root, 'strategies').click();
    const sel = (cls: string, v: string): void => {
      const el = q<HTMLSelectElement | HTMLInputElement>(root, cls);
      el.value = v;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const num = (k: string): number => Number(q<HTMLElement>(root, `.stratsummary [data-k="${k}"]`).textContent!.trim().split(/\s/)[0]);
    for (const [id, fam, seed] of [['slope-graph', 'spaced', '3'], ['bars', 'logUniform', '2'], ['l-rail-slope-graph', 'spaced', '5']] as const) {
      sel('.stratcase', id);
      sel('.stratfamily', fam);
      sel('.stratseed', seed);
      const cfg = { ...config, dataInit: { ...config.dataInit, distribution: fam } };
      const want = buildScene(getKeyCase(id)!.build(seedToDataSet(Number(seed), cfg), cfg), cfg);
      expect(num('crossings'), id).toBe(want.crossings.length);
      expect(num('points'), id).toBe(want.points.length);
      expect(num('contacts'), id).toBe(want.contacts.length);
      expect(num('alignments'), id).toBe(want.alignments.length);
      expect(root.querySelectorAll('.stratal tr[data-al]').length).toBe(want.alignments.length);
    }
    // τ is the tab's own: a tighter τ finds no more alignments, and the score's config is untouched
    const before = num('alignments');
    sel('.strattau', '1');
    expect(num('alignments')).toBeLessThanOrEqual(before);
    expect(config.vision.scene.alignTol).toBe(4);
    // a row click draws that alignment alone (and marks the row); a second click clears it
    const row = q<HTMLElement>(root, '.stratal tr[data-al]');
    row.click();
    expect(q<HTMLElement>(root, '.stratal tr[data-al]').classList.contains('strathl')).toBe(true);
    q<HTMLElement>(root, '.stratal tr[data-al]').click();
    expect(root.querySelectorAll('.stratal tr.strathl').length).toBe(0);
    root.remove();
  });

  it('the Strategies tab plays a strategy step by step: the step, the memories, the verdict; sweeps are the tab’s own switch', () => {
    const { root } = mount();
    tabBtn(root, 'strategies').click();
    const sel = (cls: string, v: string): void => {
      const el = q<HTMLSelectElement | HTMLInputElement>(root, cls);
      el.value = v;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const click = (cls: string): void => q<HTMLButtonElement>(root, cls).click();
    const pos = (): string => q<HTMLElement>(root, '.stratpos').textContent!;
    sel('.stratcase', 'bars');
    sel('.stratfamily', 'spaced');
    sel('.stratseed', '2');
    sel('.stratquery', 'Q2');
    sel('.stratmonth', '9');
    expect(q<HTMLSelectElement>(root, '.stratstrategy').value).toBe('bars-q2');
    const cfg = { ...config, dataInit: { ...config.dataInit, distribution: 'spaced' as const } };
    const d = seedToDataSet(2, cfg);
    const want = runStrategy(getStrategy('bars-q2')!, getKeyCase('bars')!, d, { kind: 'Q2', Y: d.values[8]! }, cfg);
    expect(pos()).toBe(`step 1 of ${want.steps.length}`);
    expect(q<HTMLElement>(root, '[data-k="steptext"]').textContent).toBe(want.steps[0]!.text);
    expect(q<HTMLElement>(root, '[data-k="wm"]').textContent).toMatch(/Y/);
    click('.stratnext');
    click('.stratnext');
    expect(pos()).toBe(`step 3 of ${want.steps.length}`);
    expect(Number(q<HTMLElement>(root, '[data-k="sofar"]').textContent)).toBeCloseTo(want.steps.slice(0, 3).reduce((a, x) => a + x.cost.total, 0), 6);
    click('.stratprev');
    expect(pos()).toBe(`step 2 of ${want.steps.length}`);
    click('.stratlast');
    expect(q<HTMLElement>(root, '.stratstep').textContent).toMatch(/✓ Right: answered month 9; the data say month 9/);
    expect(Number(q<HTMLElement>(root, '[data-k="sofar"]').textContent)).toBeCloseTo(want.cost, 6);
    // clicking a listed step jumps to it
    q<HTMLElement>(root, '.stratsteplist li[data-step="1"]').click();
    expect(pos()).toBe(`step 2 of ${want.steps.length}`);
    // the comparison table: every Q2 strategy for bars, right on all 12 months
    expect(q<HTMLElement>(root, '.stratcmptable tr[data-st="bars-q2"]').textContent).toMatch(/12\/12/);
    // flopped bars: the sweeping strategy needs the tab's own switch; the config default stays off
    sel('.stratcase', 'flopped-bars');
    sel('.stratquery', 'Q1');
    expect(q<HTMLElement>(root, '.stratcmptable tr[data-st="flopped-q1-sweep"]').textContent).toMatch(/needs sweeps/);
    expect(q<HTMLSelectElement>(root, '.stratstrategy').value).toBe('flopped-q1-rounds');
    const sweep = q<HTMLInputElement>(root, '.stratsweep');
    sweep.checked = true;
    sweep.dispatchEvent(new Event('change', { bubbles: true }));
    expect(q<HTMLElement>(root, '.stratcmptable tr[data-st="flopped-q1-sweep"]').textContent).toMatch(/12\/12/);
    q<HTMLElement>(root, '.stratcmptable tr[data-st="flopped-q1-sweep"]').click();
    expect(q<HTMLSelectElement>(root, '.stratstrategy').value).toBe('flopped-q1-sweep');
    expect(config.vision.reader.ops.sweep).toBe(false);
    // "none" shows the scene alone, and the player is idle
    sel('.stratstrategy', '');
    expect(q<HTMLElement>(root, '.stratplayer').classList.contains('off')).toBe(true);
    root.remove();
  });

  it('the Gallery tab judges the repo claims; Save to gallery adds yours; Remove takes it out', () => {
    const { root } = mount();
    tabBtn(root, 'gallery').click();
    const repoCards = root.querySelectorAll('.galcard').length;
    expect(repoCards).toBe(REPO_GALLERY.length);
    expect(q<HTMLElement>(root, '.galsummary').textContent).toMatch(new RegExp(`^${repoCards} claims: \\d+ holds?, \\d+ fails?`));
    expect(root.querySelectorAll('.galremove').length).toBe(0); // repo claims are not removable here
    expect(root.querySelectorAll('.galdiag.galmissing').length).toBeGreaterThan(0);
    // the reference bars against themselves, claimed strictly worse: recorded, and failing
    tabBtn(root, 'sandbox').click();
    q<HTMLInputElement>(root, '.sbxgalname').value = 'Bars again';
    q<HTMLSelectElement>(root, '.sbxgalclaim').value = 'below';
    q<HTMLButtonElement>(root, '.sbxgalsave').click();
    expect(q<HTMLElement>(root, '.sbxgalmsg').textContent).toMatch(/Saved “Bars again”.*fails/);
    tabBtn(root, 'gallery').click();
    expect(root.querySelectorAll('.galcard').length).toBe(repoCards + 1);
    const mine = [...root.querySelectorAll<HTMLElement>('.galcard')].find((c) => /Bars again/.test(c.textContent!))!;
    expect(mine.classList.contains('galbad')).toBe(true);
    expect(JSON.parse(localStorage.getItem('diagram-evolver:gallery')!)).toHaveLength(1);
    (mine.querySelector('.galremove') as HTMLButtonElement).click();
    expect(root.querySelectorAll('.galcard').length).toBe(repoCards);
    expect(JSON.parse(localStorage.getItem('diagram-evolver:gallery')!)).toHaveLength(0);
    // re-judged under another setup: the spread bars fail under Default and hold under Neutral
    // (since the visibility threshold). The fan used to fail under Neutral too; since item
    // visibility (2026-12-16) its sheaf — every segment converging on one point — hides too much
    // of itself, and bars beat it under both.
    const fails = (): string[] => [...root.querySelectorAll<HTMLElement>('.galcard.galbad')].map((c) => c.dataset.id!).sort();
    const fan = REPO_GALLERY.find((e) => e.name.startsWith('Fan'))!.id;
    const before = fails();
    expect(before).not.toContain(fan);
    tabBtn(root, 'sandbox').click();
    q<HTMLButtonElement>(root, '[data-preset="neutral"]').click();
    tabBtn(root, 'gallery').click();
    expect(root.querySelectorAll('.galcard').length).toBe(repoCards);
    expect(fails()).not.toContain(fan);
    expect(fails()).not.toEqual(before);
    root.remove();
  });
});

describe('app: the Systems tab (cards + census)', () => {
  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:systems');
  });
  const open = (root: HTMLElement): void => q<HTMLButtonElement>(root, '[data-tab-btn="systems"]').click();

  it('shows one card per built-in system, each stating what it carries', () => {
    const { root } = mount();
    open(root);
    const cards = [...root.querySelectorAll<HTMLElement>('.syscard')];
    expect(cards.length).toBe(BUILTIN_SYSTEMS.length);
    const bars = cards.find((c) => c.dataset.id === 'bars')!;
    expect(bars.textContent).toMatch(/values → length/);
    expect(bars.textContent).toMatch(/tilt held vertical/);
    root.remove();
  });

  it('cards read the DATABASE readings, whatever readings the app has switched on (as the Database tab)', () => {
    const { root } = mount();
    open(root);
    const before = q<HTMLElement>(root, '.syscard[data-id="bars"] .syslist').textContent;
    expect(q<HTMLElement>(root, '.syscard[data-id="bars"]').textContent).toMatch(/fr·near dist/);
    // switch a database reading off through the Readings strip: the cards do not change
    q<HTMLButtonElement>(root, '[data-tab-btn="evolve"]').click();
    q<HTMLButtonElement>(root, '#readingspanel [data-cid="frame.lo.magnitude"]').click();
    open(root);
    expect(q<HTMLElement>(root, '.syscard[data-id="bars"] .syslist').textContent).toBe(before);
    expect(q<HTMLElement>(root, '.syscard[data-id="bars"]').textContent).toMatch(/fr·near dist/);
    root.remove();
  });

  it("a card's score IS its Database row (same mean, ±, bin), and the view is shared by both tabs", async () => {
    localStorage.removeItem('diagram-evolver:scoredb');
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    const barsRow = (): HTMLElement => q<HTMLElement>(root, `.dbtable tr[data-id="${dbTwins().get('bars') ?? 'bars'}"]`);
    const cell = (n: number): string => barsRow().querySelector(`td:nth-child(${n})`)!.textContent!;
    const dbLine = (): string => `baseline ${cell(4)} · score ${cell(5)} ${cell(6)} · bin ${cell(1)} of `;
    const card = (): string => q<HTMLElement>(root, '.syscard[data-id="bars"] .systotal').textContent!;
    const fromDb = dbLine();
    open(root);
    expect(card().startsWith(fromDb)).toBe(true);
    // the view's controls are one object: change the data family here, the Database tab follows
    const fam = q<HTMLSelectElement>(root, '#systemstab .dbfamily');
    fam.value = 'spaced';
    fam.dispatchEvent(new Event('change'));
    expect(card().startsWith(fromDb)).toBe(false);
    dbOpen(root);
    expect(q<HTMLSelectElement>(root, '#databasetab .dbfamily').value).toBe('spaced');
    const spaced = dbLine();
    open(root);
    expect(card().startsWith(spaced)).toBe(true);
    // penalties at 2 switched off on the Database tab is off here too
    dbOpen(root);
    const pen = q<HTMLInputElement>(root, '#databasetab .dbview');
    const tableBefore = q<HTMLElement>(root, '.dbtable').textContent;
    pen.checked = false;
    pen.dispatchEvent(new Event('change'));
    const unpen = dbLine();
    // the switch re-scores the table (bars themselves pay no penalty under the 2026-12-20 rule, so
    // their own line may not move)
    expect(q<HTMLElement>(root, '.dbtable').textContent).not.toBe(tableBefore);
    open(root);
    expect(q<HTMLInputElement>(root, '#systemstab .dbview').checked).toBe(false);
    expect(card().startsWith(unpen)).toBe(true);
    root.remove();
  }, 60000);

  it('Compare reports from the database: the cards\' means, win rates over its datasets, then the reading gaps', async () => {
    localStorage.removeItem('diagram-evolver:scoredb');
    const { root } = mount();
    open(root);
    // two systems keep the reading pass short
    for (const box of root.querySelectorAll<HTMLInputElement>('.syspick')) {
      box.checked = box.dataset.id === 'bars' || box.dataset.id === 'dot-plot';
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    q<HTMLButtonElement>(root, '.sysrun').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.sysresult').textContent).toMatch(/Ranking/), { timeout: 30000, interval: 50 });
    const rows = [...root.querySelectorAll<HTMLElement>('.sysresult table')[0]!.querySelectorAll<HTMLElement>('tbody tr')];
    expect(rows.length).toBe(2);
    const wins = rows.map((r) => Number(r.lastElementChild!.textContent!.replace('%', '')));
    expect(wins.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(99);
    expect(wins.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(101);
    // the ranking's means and bins are the cards' scores
    for (const r of rows) {
      const name = r.querySelector('td:nth-child(2)')!.textContent!;
      const card = [...root.querySelectorAll<HTMLElement>('.syscard')].find((c) => c.querySelector('b')!.textContent === name)!;
      const line = card.querySelector('.systotal')!.textContent!;
      expect(line).toContain(`score ${r.querySelector('td:nth-child(3)')!.textContent}`);
      expect(line).toContain(`bin ${r.querySelector('td:nth-child(1)')!.textContent} of`);
    }
    expect(q<HTMLElement>(root, '.sysprogress').textContent).toMatch(new RegExp(`^${config.systems.database.datasets} datasets of the database`));
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.sysprogress').textContent).toMatch(/Bar chart\.$/), { timeout: 60000, interval: 100 });
    expect(q<HTMLElement>(root, '.sysresult').textContent).not.toMatch(/reading…/);
    root.remove();
  }, 90000);

  it('refuses a comparison whose baseline is unticked (no silent wrong report)', () => {
    const { root } = mount();
    open(root);
    const box = q<HTMLInputElement>(root, '.syspick[data-id="bars"]');
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    q<HTMLButtonElement>(root, '.sysrun').click();
    expect(q<HTMLElement>(root, '.sysprogress').textContent).toMatch(/Tick the system/);
    expect(q<HTMLElement>(root, '.sysresult').textContent).toBe('');
    root.remove();
  });

  it('"Open in Sandbox" carries the system figure over and switches tab', () => {
    const { root } = mount();
    open(root);
    q<HTMLButtonElement>(root, '.sysopen[data-id="dot-plot"]').click();
    expect(q<HTMLElement>(root, 'main[data-tab="sandbox"]').hidden).toBe(false);
    expect(q<HTMLElement>(root, '.sbxsummary').textContent).toMatch(/below the bar chart/);
    root.remove();
  });
});

describe('app: the Competition tab', () => {
  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:competition');
    localStorage.removeItem('diagram-evolver:systems');
  });
  const open = (root: HTMLElement): void => q<HTMLButtonElement>(root, '[data-tab-btn="competition"]').click();
  const setv = (root: HTMLElement, sel: string, v: string): void => {
    q<HTMLInputElement>(root, sel).value = v;
  };

  it('runs competitors, keeps only the top N sorted by score, and survives a reload', async () => {
    const { root } = mount();
    open(root);
    setv(root, '.cmpruns', '3');
    setv(root, '.cmpkeep', '2');
    setv(root, '.cmpsteps', '10');
    setv(root, '.cmppar', '2');
    q<HTMLButtonElement>(root, '.cmpstart').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.cmpstatus').textContent).toMatch(/Finished/), { timeout: 60000, interval: 100 });
    const scores = [...root.querySelectorAll<HTMLElement>('.cmptile:not(.running) .cmpscore')].map((el) => Number(el.textContent));
    expect(scores.length).toBe(2);
    expect(scores[0]!).toBeGreaterThanOrEqual(scores[1]!);
    expect(q<HTMLElement>(root, '.cmpstatus').textContent).toMatch(/3 finished/);
    root.remove();
    const again = mount();
    open(again.root);
    expect(again.root.querySelectorAll('.cmptile').length).toBe(2);
    again.root.remove();
  }, 90000);

  it('a changed scoring setup starts a NEW competition instead of ranking across objectives', async () => {
    const { root } = mount();
    open(root);
    setv(root, '.cmpruns', '1');
    setv(root, '.cmpsteps', '10');
    q<HTMLButtonElement>(root, '.cmpstart').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.cmpstatus').textContent).toMatch(/Finished/), { timeout: 60000, interval: 100 });
    q<HTMLButtonElement>(root, '[data-tab-btn="evolve"]').click();
    q<HTMLButtonElement>(root, '[data-preset="neutral"]').click();
    open(root);
    expect(q<HTMLElement>(root, '.cmpstatus').textContent).toMatch(/scoring setup has changed/);
    q<HTMLButtonElement>(root, '.cmpstart').click();
    expect(q<HTMLElement>(root, '.cmpstatus').textContent).toMatch(/new competition/);
    q<HTMLButtonElement>(root, '.cmpstop').click();
    root.remove();
  }, 90000);
});

describe('app: systems from figures (read, idealize, relax, save)', () => {
  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:systems');
    localStorage.removeItem('diagram-evolver:competition');
  });
  const tab = (root: HTMLElement, id: string): void => q<HTMLButtonElement>(root, `[data-tab-btn="${id}"]`).click();
  const loadStart = (root: HTMLElement, value: string): void => {
    q<HTMLSelectElement>(root, '.sbxstart').value = value;
    q<HTMLButtonElement>(root, '.sbxload').click();
  };
  const total = (root: HTMLElement): number =>
    Number(q<HTMLElement>(root, '.sbxterms tr[data-key="total"] td.num').textContent!.replace('−', '-'));

  it("the Sandbox states the figure's system live (bars: values → length, tilt held vertical)", () => {
    const { root } = mount();
    tab(root, 'sandbox');
    loadStart(root, 'recipe:bars');
    const txt = q<HTMLElement>(root, '.sbxsyslist').textContent!;
    expect(txt).toMatch(/values → length/);
    expect(txt).toMatch(/held vertical/);
    root.remove();
  });

  it('Idealize cleans a jittered figure (score goes up) and Undo brings the jitter back', () => {
    const { root } = mount();
    tab(root, 'sandbox');
    loadStart(root, 'recipe:bars');
    // jitter every coordinate through the coordinate table (the user's own control)
    const inputs = [...root.querySelectorAll<HTMLInputElement>('input.sbxcoord')];
    inputs.forEach((inp, i) => {
      inp.value = String(Number(inp.value) + ((i * 7919) % 11) - 5);
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const noisy = total(root);
    q<HTMLButtonElement>(root, '.sbxideal').click();
    expect(q<HTMLElement>(root, '.sbxsysmsg').textContent).toMatch(/Idealized: score/);
    expect(total(root)).toBeGreaterThan(noisy);
    q<HTMLButtonElement>(root, '.sbxundo').click();
    expect(total(root)).toBeCloseTo(noisy, 6);
    root.remove();
  });

  it('Idealize refuses a figure with no system instead of collapsing it', () => {
    const { root } = mount();
    tab(root, 'sandbox');
    for (const inp of root.querySelectorAll<HTMLInputElement>('input.sbxcoord')) {
      inp.value = '0';
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }
    q<HTMLButtonElement>(root, '.sbxideal').click();
    expect(q<HTMLElement>(root, '.sbxsysmsg').textContent).toMatch(/Nothing to idealize/);
    root.remove();
  });

  it('Relax evolves from the figure and reports the new score', async () => {
    const { root } = mount();
    tab(root, 'sandbox');
    loadStart(root, 'recipe:spokes');
    q<HTMLInputElement>(root, '.sbxrelaxn').value = '20';
    q<HTMLButtonElement>(root, '.sbxrelax').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.sbxsysmsg').textContent).toMatch(/Relaxed for \d+ steps/), { timeout: 60000, interval: 50 });
    expect(q<HTMLButtonElement>(root, '.sbxrelax').textContent).toBe('Relax');
    root.remove();
  }, 90000);

  it('Add to Systems puts a card on the Systems tab, it survives a reload, and Remove deletes it', () => {
    const { root } = mount();
    tab(root, 'sandbox');
    loadStart(root, 'recipe:dot-plot');
    q<HTMLInputElement>(root, '.sbxsysname').value = 'my dots';
    q<HTMLButtonElement>(root, '.sbxaddsys').click();
    expect(q<HTMLElement>(root, '.sbxsysmsg').textContent).toMatch(/Added “my dots”/);
    tab(root, 'systems');
    const card = [...root.querySelectorAll<HTMLElement>('.syscard')].find((c) => c.textContent!.includes('my dots'))!;
    expect(card).toBeDefined();
    expect(card.textContent).toMatch(/yours/);
    expect(card.textContent).toMatch(/values → /);
    expect(root.querySelectorAll('.syscard').length).toBe(BUILTIN_SYSTEMS.length + 1);
    // it can be the comparison baseline
    expect([...q<HTMLSelectElement>(root, '.sysbase').options].some((o) => o.textContent === 'my dots')).toBe(true);
    root.remove();
    const again = mount();
    tab(again.root, 'systems');
    expect(again.root.querySelectorAll('.syscard').length).toBe(BUILTIN_SYSTEMS.length + 1);
    q<HTMLButtonElement>(again.root, '.sysremove').click();
    expect(again.root.querySelectorAll('.syscard').length).toBe(BUILTIN_SYSTEMS.length);
    again.root.remove();
  });

  it('a saved system is judged as on the Database tab; a library system joins the comparison', async () => {
    localStorage.removeItem('diagram-evolver:scoredb');
    const { root } = mount();
    tab(root, 'sandbox');
    loadStart(root, 'recipe:bars');
    q<HTMLInputElement>(root, '.sbxsysname').value = 'bars again';
    q<HTMLButtonElement>(root, '.sbxaddsys').click();
    dbOpen(root);
    await dbReady(root);
    const id = loadUserSystems()[0]!.id;
    // the solver's redraws of this one reach below the axis on some dataset: the Database tab
    // leaves it out, and the Systems tab says so instead of scoring it its own way
    tab(root, 'systems');
    const inDb = !/not ranked/.test(q<HTMLElement>(root, `.syscard[data-id="${id}"] .systotal`).textContent!);
    expect(inDb).toBe(false);
    const pick = (ids: string[]): void => {
      for (const box of root.querySelectorAll<HTMLInputElement>('.syspick')) {
        box.checked = ids.includes(box.dataset.id!);
        box.dispatchEvent(new Event('change', { bubbles: true }));
      }
    };
    pick(['bars', id]);
    q<HTMLButtonElement>(root, '.sysrun').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.sysprogress').textContent).toMatch(/Not ranked in the database.*bars again/));
    expect(q<HTMLElement>(root, '.sysresult').textContent).toBe('');
    // a bundled system added from the Database tab is compared at once, from its stored scores
    dbOpen(root);
    const add = q<HTMLButtonElement>(root, '.dbadd');
    const added = add.dataset.id!;
    add.click();
    tab(root, 'systems');
    pick(['bars', added]);
    q<HTMLButtonElement>(root, '.sysrun').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.sysresult').textContent).toMatch(/Ranking/), { timeout: 30000, interval: 50 });
    const ids = [...root.querySelectorAll<HTMLElement>('.sysresult table')[0]!.querySelectorAll('tbody tr td:nth-child(2)')].map((td) => td.textContent);
    expect(ids).toContain('Bar chart');
    expect(ids.length).toBe(2);
    root.remove();
  }, 90000);

  it('Competition: winners carry a system label, group by system, add to Systems, and compare across datasets', async () => {
    const { root } = mount();
    tab(root, 'competition');
    q<HTMLInputElement>(root, '.cmpruns').value = '3';
    q<HTMLInputElement>(root, '.cmpkeep').value = '3';
    q<HTMLInputElement>(root, '.cmpsteps').value = '10';
    q<HTMLButtonElement>(root, '.cmpstart').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.cmpstatus').textContent).toMatch(/Finished/), { timeout: 60000, interval: 100 });
    const labels = [...root.querySelectorAll<HTMLElement>('.cmptile .cmpsys')].map((e) => e.textContent!);
    expect(labels.length).toBe(3);
    for (const l of labels) expect(l.length).toBeGreaterThan(0);
    const box = q<HTMLInputElement>(root, '.cmpgroupby');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    const groups = root.querySelectorAll('.cmpgroup');
    expect(groups.length).toBeGreaterThanOrEqual(1);
    expect(groups.length).toBeLessThanOrEqual(3);
    // every group header counts its own tiles: the counts add up to the kept figures
    const counted = [...groups].reduce((a, g) => a + Number(/(\d+) figure/.exec(g.textContent!)![1]), 0);
    expect(counted).toBe(3);
    expect(root.querySelectorAll('.cmptile').length).toBe(3); // grouping hides nothing
    const add = q<HTMLButtonElement>(root, '.cmpaddsys');
    add.click();
    expect(add.disabled).toBe(true);
    q<HTMLInputElement>(root, '.cmpcensusn').value = '2';
    q<HTMLButtonElement>(root, '.cmpcompare').click();
    await vi.waitFor(() => expect(q<HTMLElement>(root, '.cmpreport').textContent).toMatch(/Ranking/), { timeout: 60000, interval: 100 });
    expect(q<HTMLElement>(root, '.cmpreport').textContent).toMatch(/Bar chart/);
    tab(root, 'systems');
    expect(root.querySelectorAll('.syscard').length).toBe(BUILTIN_SYSTEMS.length + 1);
    root.remove();
  }, 120000);

  it('Evolve → "Open in Sandbox" carries the shown figure over', () => {
    const { root } = mount();
    q<HTMLButtonElement>(root, '#tosandbox').click();
    expect(q<HTMLElement>(root, 'main[data-tab="sandbox"]').hidden).toBe(false);
    root.remove();
  });
});

// The Database tab ranks the BUNDLED system database (core/systems/database.json). Helpers shared by
// the blocks below.
const dbOpen = (root: HTMLElement): void => q<HTMLButtonElement>(root, '[data-tab-btn="database"]').click();
const dbInfo = (root: HTMLElement): string => q<HTMLElement>(root, '#databasetab .sysrankinfo').textContent!;
const dbNames = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('.dbtable tbody tr td:nth-child(3)')].map((t) => t.textContent!);
const dbMeans = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('.dbtable tbody tr td:nth-child(5)')].map((t) => t.textContent!);
/** Built-ins the Database tab ranks as their own rows: those drawing inside the figure space (no
 *  negative coordinates) that are not a bundle system already (bundleTwins: ranked as that row). */
const dbBuiltins = (): number => {
  const cfg = databaseCfg(config);
  const b = bundledDb as unknown as DatabaseBundle;
  const twins = dbTwins();
  return BUILTIN_SYSTEMS.filter((s) => !twins.has(s.id) && drawsInFigureSpace(s, b.seeds, cfg)).length;
};
/** Built-in id → the bundle system it is: that row is a built-in too (always scored). */
const dbTwins = (): Map<string, string> => {
  const cfg = databaseCfg(config);
  const b = bundledDb as unknown as DatabaseBundle;
  return bundleTwins(BUILTIN_SYSTEMS, b, bundleSystems(b, cfg), cfg);
};
/** Bundle systems the default view hides: loose (a held-still reading drifts), not a built-in's row. */
const dbLoose = (): number => {
  const b = bundledDb as unknown as DatabaseBundle;
  const ids = bundleSystems(b, databaseCfg(config)).map((s) => s.id);
  const rows = new Set(dbTwins().values());
  return b.systems.filter((x, i) => !((x.loose ?? Infinity) <= config.systems.solver.exactTol) && !rows.has(ids[i]!)).length;
};
const dbTotal = (): number => dbBuiltins() + (bundledDb as unknown as DatabaseBundle).systems.length - (config.systems.database.exactOnly ? dbLoose() : 0);
const dbFull = (n: number): RegExp => new RegExp(`^${n.toLocaleString()} of ${n.toLocaleString()} systems scored on all ${config.systems.database.datasets} datasets`);
const dbSetNum = (root: HTMLElement, id: string, x: number): void => {
  const input = q<HTMLInputElement>(root, `#scoringpanel .scnum[data-opt="${id}"]`);
  input.value = String(x);
  input.dispatchEvent(new Event('change', { bubbles: true }));
};
const dbReady = async (root: HTMLElement): Promise<void> => {
  await vi.waitFor(() => expect(q<HTMLElement>(root, '.dbinfo').textContent).toMatch(/complete systems over \d+ readings/), { timeout: 30000, interval: 50 });
};

describe('app: the Database tab (every complete system, ranked)', () => {
  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:systems');
    localStorage.removeItem('diagram-evolver:scoredb');
  });

  it('ranks every bundled system at once (nothing to score); the Scoring panel sits beside it', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    expect(dbInfo(root)).toMatch(dbFull(dbTotal()));
    expect(root.querySelector('#databasetab .dbscoreall')!.hasAttribute('hidden')).toBe(true);
    // grouped (the default): one row per family, as many families as there are, up to a page
    const fams = new Set([...root.querySelectorAll('.dbtable tbody tr .dbfam b')].map((b) => b.textContent));
    expect(dbNames(root).length).toBe(fams.size);
    expect(fams.size).toBeGreaterThan(10);
    expect(q<HTMLElement>(root, '.dbbars').textContent).toMatch(/^Bar chart is in bin \d+ of /);
    expect(q<HTMLElement>(root, '#databasetab .sidepane').contains(q<HTMLElement>(root, '#scoringpanel'))).toBe(true);
    // the baseline rule (on by default): every ranked row carries every relation at least once,
    // and the tab says how many systems it left out
    const base = [...root.querySelectorAll<HTMLElement>('.dbtable tbody tr td:nth-child(4)')].map((t) => Number(t.textContent));
    for (const b of base) expect(b).toBeGreaterThanOrEqual(config.systems.database.baseline.min * 2 - 0.005);
    expect(dbInfo(root)).toMatch(/ [\d,]+ below the baseline \(some relation not carried at least once\) left out\./);
    // the means are sorted best first
    const m = dbMeans(root).map(Number);
    for (let i = 1; i < m.length; i++) expect(m[i]!).toBeLessThanOrEqual(m[i - 1]!);
    root.remove();
  }, 60000);

  it('ranks over the DATABASE readings, whatever readings the app has switched on', async () => {
    const { root } = mount();
    q<HTMLButtonElement>(root, '.chip[data-cid="frame.midpoint.projPar"]').click(); // mid x is not a database reading anyway
    q<HTMLButtonElement>(root, '.chip[data-cid="page.displacement.magnitude"]').click(); // length is
    dbOpen(root);
    await dbReady(root);
    expect(dbInfo(root)).toMatch(dbFull(dbTotal())); // still the bundled Default table
    root.remove();
  }, 60000);

  it('a weight toggle re-ranks AT ONCE; the filter finds systems; Show more pages', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    const before = dbMeans(root);
    q<HTMLButtonElement>(root, '#databasetab .sctoggle[data-opt="agreement"]').click();
    expect(dbInfo(root)).toMatch(dbFull(dbTotal())); // a weight: nothing to rescore
    expect(dbMeans(root)).not.toEqual(before);
    const f = q<HTMLInputElement>(root, '.dbfilter');
    f.value = 'tilt';
    f.dispatchEvent(new Event('input'));
    expect(dbNames(root).length).toBeGreaterThan(0);
    for (const n of dbNames(root)) expect(n.toLowerCase()).toContain('tilt'); // in the name or the defining readings (both in the cell)
    f.value = '';
    f.dispatchEvent(new Event('input'));
    // the flat list pages by systems (the grouped one by families)
    const group = q<HTMLInputElement>(root, '.dbgroup');
    group.checked = false;
    group.dispatchEvent(new Event('change'));
    q<HTMLButtonElement>(root, '.dbmore').click();
    expect(dbNames(root).length).toBe(2 * config.systems.database.show);
    root.remove();
  }, 60000);

  it('grouped by family: one row per family, best first; "+n more" opens the rest, x↔y twins tagged', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    expect(q<HTMLInputElement>(root, '.dbgroup').checked).toBe(true); // the default view
    const rows = (): HTMLTableRowElement[] => [...root.querySelectorAll<HTMLTableRowElement>('.dbtable tbody tr')];
    const leaders = rows();
    expect(leaders.every((r) => r.querySelector('.dbfam'))).toBe(true); // closed: leaders only
    const labels = leaders.map((r) => r.querySelector('.dbfam b')!.textContent);
    expect(new Set(labels).size).toBe(labels.length); // one row per family
    // a family's leader is its best member: means descend down the leaders
    const means = leaders.map((r) => Number(r.querySelector('td:nth-child(5)')!.textContent));
    for (let i = 1; i < means.length; i++) expect(means[i]!).toBeLessThanOrEqual(means[i - 1]!);
    // the bars family: open it — its members follow, no better than the leader, one of them a twin
    const bars = leaders.find((r) => r.querySelector('.dbfam b')!.textContent === 'bars')!;
    const tog = bars.querySelector<HTMLButtonElement>('.dbfamtoggle')!;
    const extra = Number(tog.textContent!.match(/\d+/)![0]);
    tog.click();
    const after = rows();
    const at = after.findIndex((r) => r.dataset.id === bars.dataset.id);
    const members = after.slice(at + 1, at + 1 + extra);
    expect(members.every((r) => r.classList.contains('dbmember'))).toBe(true);
    expect(members.some((r) => r.textContent!.includes('x↔y twin'))).toBe(true);
    // close again
    after[at]!.querySelector<HTMLButtonElement>('.dbfamtoggle')!.click();
    expect(rows().some((r) => r.classList.contains('dbmember'))).toBe(false);
    root.remove();
  }, 60000);

  it('clicking a thumbnail opens just the graph; ×, Esc and a click outside close it', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    const pop = q<HTMLElement>(root, '#databasetab .dbpop');
    expect(pop.hidden).toBe(true);
    // the flat list (a grouped row starts with its family's label)
    const group = q<HTMLInputElement>(root, '.dbgroup');
    group.checked = false;
    group.dispatchEvent(new Event('change'));
    const rows = [...root.querySelectorAll<HTMLTableRowElement>('.dbtable tbody tr')];
    const row = rows.find((r) => r.dataset.id!.startsWith('enum-') && !r.querySelector('.systag'))!; // not a built-in's twin (named and tagged as the built-in)
    row.querySelector<HTMLCanvasElement>('canvas.dbthumb')!.click();
    expect(pop.hidden).toBe(false);
    // titled by the system, with its defining readings under it
    expect(q<HTMLElement>(root, '.dbpoptitle').textContent).toBe(row.querySelector('td:nth-child(3)')!.firstChild!.textContent);
    expect(q<HTMLElement>(root, '.dbpopspec').textContent).toBe(row.querySelector('.dbstill')!.textContent);
    q<HTMLButtonElement>(root, '.dbpopclose').click();
    expect(pop.hidden).toBe(true);
    // Esc
    rows[0]!.querySelector<HTMLCanvasElement>('canvas.dbthumb')!.click();
    expect(pop.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(pop.hidden).toBe(true);
    // a click on the backdrop closes it; a click inside the box does not
    rows[0]!.querySelector<HTMLCanvasElement>('canvas.dbthumb')!.click();
    q<HTMLElement>(root, '.dbpopbox').click();
    expect(pop.hidden).toBe(false);
    pop.click();
    expect(pop.hidden).toBe(true);
    // Esc after closing does nothing harmful, and the Sandbox button still works as before
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(pop.hidden).toBe(true);
    root.remove();
  }, 60000);

  it('exact systems only (default): loose systems are hidden and counted; unticking shows them', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    const box = q<HTMLInputElement>(root, '.dbexact');
    expect(box.checked).toBe(true);
    const loose = dbLoose();
    expect(loose).toBeGreaterThan(0);
    const total = (): number => Number(/ of ([\d,]+) systems/.exec(dbInfo(root))![1]!.replace(/,/g, ''));
    expect(total()).toBe(dbTotal());
    expect(dbInfo(root)).toContain(`${loose.toLocaleString()} loose systems hidden.`);
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(total()).toBe(dbTotal() + loose);
    expect(dbInfo(root)).not.toContain('loose systems hidden');
    root.remove();
  }, 60000);

  it('Add puts a bundled system in the library (Systems tab) once', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    const cards = () => root.querySelectorAll('#systemstab .syscard').length;
    q<HTMLButtonElement>(root, '[data-tab-btn="systems"]').click();
    const before = cards();
    dbOpen(root);
    const add = q<HTMLButtonElement>(root, '.dbadd');
    const id = add.dataset.id!;
    add.click();
    expect(loadUserSystems().map((d) => d.id)).toEqual([id]);
    expect(q<HTMLElement>(root, `.dbtable tr[data-id="${id}"]`).textContent).toContain('yours');
    expect(root.querySelector(`.dbadd[data-id="${id}"]`)).toBeNull();
    q<HTMLButtonElement>(root, '[data-tab-btn="systems"]').click();
    expect(cards()).toBe(before + 1);
    root.remove();
  }, 60000);

  it('a setup the bundle lacks (a changed number) is scored in the background (yours, built-ins, the top few), kept across a reload', async () => {
    const keep = config.systems.database.fillTop;
    config.systems.database.fillTop = 2;
    try {
      const { root } = mount();
      dbOpen(root);
      await dbReady(root);
      dbSetNum(root, 'bestDominance', 4); // a number, not a switch: not in the bundle
      const want = new RegExp(`^${(dbBuiltins() + dbTwins().size + 2).toLocaleString()} of ${dbTotal().toLocaleString()} systems scored on all`);
      await vi.waitFor(() => expect(dbInfo(root)).toMatch(new RegExp(`${want.source}.* under this scoring setup\\.( [\\d,]+ below the baseline[^.]*\\.)? The database holds ${((bundledDb as unknown as { scores: { tables: unknown[] } }).scores.tables.length + 1)} scoring setups`)), { timeout: 400_000, interval: 200 });
      expect(root.querySelector('#databasetab .dbscoreall')!.hasAttribute('hidden')).toBe(false);
      root.remove();
      const again = mount();
      dbOpen(again.root);
      await dbReady(again.root);
      expect(dbInfo(again.root)).toMatch(want); // your scores, straight from storage
      again.root.remove();
    } finally {
      config.systems.database.fillTop = keep;
    }
  }, 480_000); // 100 datasets per system: the background fill takes minutes here
});

describe('app: weight sets (save, select globally, rank under each)', () => {
  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:weightsets');
    localStorage.removeItem('diagram-evolver:scoredb');
    localStorage.removeItem('diagram-evolver:systems');
  });
  const save = (root: HTMLElement, name: string): void => {
    q<HTMLButtonElement>(root, '#scoringpanel .scsave').click();
    q<HTMLInputElement>(root, '#scoringpanel .scsavename').value = name;
    q<HTMLButtonElement>(root, '#scoringpanel .scsaveok').click();
  };

  it('saves the current setup as a named chip that is selected, survives a reload, re-applies, and deletes', () => {
    const { root } = mount();
    q<HTMLButtonElement>(root, '#scoringpanel .sctoggle[data-opt="agreement"]').click(); // now "custom"
    expect(q<HTMLElement>(root, '#scoringpanel [data-sc="custom"]').hidden).toBe(false);
    save(root, 'no agreement');
    const chip = [...root.querySelectorAll<HTMLElement>('#scoringpanel .scuser')].find((c) => c.textContent!.includes('no agreement'))!;
    expect(chip.classList.contains('sel')).toBe(true);
    expect(q<HTMLElement>(root, '#scoringpanel [data-sc="custom"]').hidden).toBe(true);
    // switch to Default, then re-apply the saved set by clicking its chip
    q<HTMLButtonElement>(root, '#scoringpanel [data-preset="default"]').click();
    expect(q<HTMLElement>(root, '#scoringpanel .sctoggle[data-opt="agreement"]').textContent).toBe('on');
    root.remove();
    const again = mount();
    const chip2 = [...again.root.querySelectorAll<HTMLElement>('#scoringpanel .scuser')].find((c) => c.textContent!.includes('no agreement'))!;
    expect(chip2).toBeDefined();
    chip2.click();
    expect(q<HTMLElement>(again.root, '#scoringpanel .sctoggle[data-opt="agreement"]').textContent).toBe('off');
    q<HTMLButtonElement>(again.root, '#scoringpanel .scdel').click();
    expect(again.root.querySelectorAll('#scoringpanel .scuser').length).toBe(0);
    again.root.remove();
  });

  it('the Database ranking shows a column per weight set, from the bundle', async () => {
    const { root } = mount();
    q<HTMLButtonElement>(root, '#scoringpanel [data-preset="neutral"]').click();
    save(root, 'my neutral');
    q<HTMLButtonElement>(root, '#scoringpanel [data-preset="default"]').click();
    dbOpen(root);
    await dbReady(root);
    const group = q<HTMLInputElement>(root, '.dbgroup'); // the flat list: one row per system
    group.checked = false;
    group.dispatchEvent(new Event('change'));
    const heads = [...root.querySelectorAll<HTMLElement>('.syssettable thead th')].map((t) => t.textContent);
    expect(heads).toEqual(['', 'Default', 'Neutral', 'my neutral']);
    const cells = [...root.querySelectorAll<HTMLElement>('.syssettable tbody td.num')];
    expect(cells.length).toBe(config.systems.database.show * 3);
    expect(cells.every((c) => /^\d+$/.test(c.textContent!))).toBe(true);
    // the saved copy of Neutral ranks exactly like Neutral (same setup, same table)
    for (const r of root.querySelectorAll<HTMLElement>('.syssettable tbody tr')) expect(r.children[2]!.textContent).toBe(r.children[3]!.textContent);
    root.remove();
  }, 60000);
});

describe('app: learn a weight set (Database tab)', () => {
  beforeEach(() => {
    history.replaceState(null, '', '#');
    localStorage.removeItem('diagram-evolver:systems');
    localStorage.removeItem('diagram-evolver:scoredb');
    localStorage.removeItem('diagram-evolver:weightsets');
  });
  const learn = (root: HTMLElement, target: string): string => {
    const sel = q<HTMLSelectElement>(root, '.syslearntarget');
    sel.value = target;
    q<HTMLButtonElement>(root, '.syslearnrun').click();
    return q<HTMLElement>(root, '.syslearnhead').textContent!;
  };

  it('learns against every system in the database and saves a learned set that applies globally', async () => {
    const { root } = mount();
    dbOpen(root);
    await dbReady(root);
    const top = q<HTMLElement>(root, '.dbtable tbody tr').dataset.id!;
    const second = root.querySelectorAll<HTMLElement>('.dbtable tbody tr')[1]!.dataset.id!;
    const name = q<HTMLElement>(root, `.dbtable tr[data-id="${second}"] td:nth-child(3)`).firstChild!.textContent!.trim();
    const head = learn(root, second);
    expect(head).toMatch(/wins on \d+ of 10 datasets|No weights in range/);
    expect(root.querySelectorAll('.syslearntable tbody tr').length).toBe(5);
    if (/wins on 10 of 10 datasets with these weights/.test(head)) {
      q<HTMLButtonElement>(root, '.syslearnsave').click();
      const chip = q<HTMLElement>(root, '#scoringpanel .sclearned');
      expect(chip.textContent).toContain(name.slice(0, 10));
      chip.click(); // apply it globally: the learned winner now tops the ranking
      await vi.waitFor(() => expect(q<HTMLElement>(root, '.dbtable tbody tr').dataset.id).toBe(second), { timeout: 30000, interval: 50 });
    } else expect(top).not.toBe(second);
    root.remove();
  }, 60000);

  it('waits for the database before learning', async () => {
    const keep = config.systems.database.fillTop;
    config.systems.database.fillTop = 50;
    try {
      const { root } = mount();
      dbOpen(root);
      await dbReady(root);
      dbSetNum(root, 'bestDominance', 4); // a setup the bundle lacks
      q<HTMLButtonElement>(root, '.syslearnrun').click();
      expect(q<HTMLElement>(root, '.syslearnout').textContent).toMatch(/still scoring/);
      root.remove();
    } finally {
      config.systems.database.fillTop = keep;
    }
  }, 60000);
});

describe('app: every control lives in the tab that uses it (Gabriel, 2026-12-17)', () => {
  const tabBtn = (root: HTMLElement, id: string): HTMLButtonElement =>
    q<HTMLButtonElement>(root, `[data-tab-btn="${id}"]`);
  const section = (root: HTMLElement, id: string): HTMLElement => q<HTMLElement>(root, `main[data-tab="${id}"]`);
  const setSeed = (input: HTMLInputElement, v: string): void => {
    input.value = v;
    input.dispatchEvent(new Event('change'));
  };
  const sandboxSeed = (root: HTMLElement): HTMLInputElement => q<HTMLInputElement>(section(root, 'sandbox'), '.dsinput');

  beforeEach(() => history.replaceState(null, '', '#'));

  it('the run controls sit inside the Evolve tab, and nothing outside the tabs holds a control', () => {
    const { root } = mount();
    for (const a of ['runpause', 'step', 'reset', 'figseed', 'dataseed', 'maxsteps', 'plateaueps', 'star', 'loadfile']) {
      expect(section(root, 'evolve').contains(q(root, `[data-a="${a}"]`))).toBe(true);
    }
    const header = q<HTMLElement>(root, 'header');
    expect(header.querySelectorAll('input, button, select').length).toBe(0);
    // switching away hides them with the tab
    tabBtn(root, 'database').click();
    expect(section(root, 'evolve').hidden).toBe(true);
    root.remove();
  });

  it('Sandbox, Systems and Competition each own a data seed; the Database and Gallery have none', () => {
    const { root } = mount();
    for (const id of ['sandbox', 'systems', 'competition']) {
      const inputs = section(root, id).querySelectorAll<HTMLInputElement>('.dsinput');
      expect(inputs.length, id).toBe(1);
      expect(inputs[0]!.value, id).toBe(String(config.seeds.data));
    }
    for (const id of ['database', 'gallery', 'library', 'reference']) {
      expect(section(root, id).querySelectorAll('.dsinput').length, id).toBe(0);
    }
    root.remove();
  });

  it("changing a tab's data seed touches only that tab: no new evolve run, other tabs unchanged", () => {
    const { root, sessions } = mount();
    tabBtn(root, 'sandbox').click();
    const levelBefore = q<HTMLElement>(root, '.sbxsummary').textContent;
    setSeed(sandboxSeed(root), '7');
    expect(sessions.length).toBe(1); // the evolution was NOT restarted
    expect(q<HTMLInputElement>(root, '[data-a="dataseed"]').value).toBe(String(config.seeds.data));
    expect(q<HTMLInputElement>(section(root, 'systems'), '.dsinput').value).toBe(String(config.seeds.data));
    expect(q<HTMLInputElement>(section(root, 'competition'), '.dsinput').value).toBe(String(config.seeds.data));
    // the sandbox re-scored on seed 7: its bar figure is now off-data, so it no longer reads level
    expect(levelBefore).toBe('Level with the bar chart.');
    expect(q<HTMLElement>(root, '.sbxsummary').textContent).not.toBe(levelBefore);
    // and the Evolve data seed does not reach the sandbox either
    tabBtn(root, 'evolve').click();
    setSeed(q<HTMLInputElement>(root, '[data-a="dataseed"]'), '3');
    expect(sessions.length).toBe(2);
    expect(sandboxSeed(root).value).toBe('7');
    root.remove();
  });

  it('a figure handed to the Sandbox brings its own dataset along', () => {
    const { root } = mount();
    setSeed(q<HTMLInputElement>(root, '[data-a="dataseed"]'), '5');
    q<HTMLButtonElement>(root, '#tosandbox').click();
    expect(section(root, 'sandbox').hidden).toBe(false);
    expect(sandboxSeed(root).value).toBe('5');
    // from Systems: the card's figure on the Systems tab's own seed
    tabBtn(root, 'systems').click();
    setSeed(q<HTMLInputElement>(section(root, 'systems'), '.dsinput'), '9');
    q<HTMLButtonElement>(section(root, 'systems'), '.sysopen').click();
    expect(sandboxSeed(root).value).toBe('9');
    root.remove();
  });

  it('junk typed into a data seed falls back to the current seed instead of a bogus dataset', () => {
    const { root } = mount();
    for (const junk of ['', 'abc', '-4', '0', '1e400']) {
      setSeed(sandboxSeed(root), junk);
      expect(sandboxSeed(root).value, junk).toBe(String(config.seeds.data));
    }
    setSeed(sandboxSeed(root), '12.9');
    expect(sandboxSeed(root).value).toBe('12');
    root.remove();
  });

  it('the pending marks show on Evolve only; other tabs score under the panel at once', () => {
    const { root } = mount();
    const hint = q<HTMLElement>(root, '#scoringpanel [data-sc="pending"]');
    q<HTMLButtonElement>(root, '[data-preset="neutral"]').click(); // differs from the running cfg
    expect(hint.hidden).toBe(false);
    expect(q<HTMLElement>(root, '#scoringpanel').querySelectorAll('.scopt.pending').length).toBeGreaterThan(0);
    const when = q<HTMLElement>(root, '#scoringpanel [data-sc="when"]');
    expect(when.textContent).toBe('they apply to the next run');
    for (const id of ['sandbox', 'systems', 'database']) {
      tabBtn(root, id).click();
      expect(hint.hidden, id).toBe(true);
      expect(when.textContent, id).toBe('changes apply here at once');
      expect(q<HTMLElement>(root, '#scoringpanel').querySelectorAll('.scopt.pending').length, id).toBe(0);
    }
    tabBtn(root, 'evolve').click();
    expect(hint.hidden).toBe(false); // still pending for the evolution: Reset has not happened
    root.remove();
  });

  it("Competition's step budget does not follow the Evolve tab's max steps", () => {
    const { root } = mount();
    const el = q<HTMLInputElement>(root, '[data-a="maxsteps"]');
    el.value = '777';
    el.dispatchEvent(new Event('change'));
    root.remove();
    const again = mount(); // reload with 777 stored for Evolve
    expect(q<HTMLInputElement>(again.root, '.cmpsteps').value).toBe(String(Math.min(config.converge.maxSteps, 2000)));
    again.root.remove();
  });
});
