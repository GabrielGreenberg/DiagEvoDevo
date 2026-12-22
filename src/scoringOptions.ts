// src/scoringOptions.ts
//
// THE SCORING OPTIONS REGISTRY — the single, declarative description of every user-facing choice
// built into the objective (2026-12-04, "score controls" redesign).
//
// Before this module each GUI knob was threaded by hand through five places (a prefs key, a store
// field, an app.ts sessionCfg branch, a bespoke chip panel, a defensive reader), and the
// dependencies between knobs ("count looks only matters while extra matches earn credit",
// "the agreement kind only matters while the agreement bonus is on") lived only in code
// comments. Principle I: the dependency structure is part of the theory, so it is now DATA here,
// and every consumer derives from it:
//   • the Scoring panel (ui/scoringPanel.ts) renders one control per option, CORE options in the
//     main section and ADVANCED ones folded away, and HIDES an option whose `requires` fails;
//   • the score explainer (ui/scoreExplainer.ts) narrates the objective a set of values implies;
//   • persistence (prefs.loadScoringValues) stores only the user's overrides, sanitized here;
//   • app.ts composes the next session's cfg with applyScoringValues (one call, no branches).
//
// VALUES vs CONFIG. A ScoringValues map is the user's vocabulary ("agreement bonus on, strength
// 0.2"); the Config is the math's vocabulary (bonuses.coincidence.weight = 0.2). Each option
// knows how to READ itself out of a Config and WRITE itself into one. Several options are
// on/off switches over a weight (a weight of 0 removes a term from the objective entirely — the
// house weight-0-skip convention): the switch and the strength are separate values, so turning a
// term off and on again restores the strength the user chose, and a term whose config default
// weight is 0 (registered-but-off) switches on at config.ui.scoring.armWeights.
//
// INVARIANTS (pinned by scoringOptions.test.ts):
//   • applyScoringValues(config, defaultScoringValues()) reproduces the config's scoring fields
//     exactly — the defaults ARE the certified objective;
//   • readScoringValues(applyScoringValues(config, v)) agrees with v on every ACTIVE option;
//   • an INACTIVE option (its `requires` fails) has no effect on the composed cfg;
//   • every `requires` names only options declared before it (no cycles; gating is a tree).

import { config, type Config } from './config';

export type OptionValue = boolean | number | string;
export type ScoringValues = Readonly<Record<string, OptionValue>>;

export type OptionSection = 'core' | 'advanced';

export type OptionKind =
  | { readonly type: 'toggle' }
  | {
      readonly type: 'choice';
      readonly choices: readonly { readonly value: string; readonly label: string; readonly help: string }[];
    }
  | { readonly type: 'number'; readonly min: number; readonly max: number; readonly step: number };

export interface ScoringOption {
  /** Stable id (persistence key + DOM key). Never rename without a prefs migration. */
  readonly id: string;
  /** Plain-English name shown in the panel. */
  readonly label: string;
  /** One or two plain sentences: what turning it up / on does to the figures that win. */
  readonly help: string;
  readonly section: OptionSection;
  /** Sub-heading the option is listed under within its section. */
  readonly group: string;
  readonly kind: OptionKind;
  /** The config path(s) this option writes — shown in the panel for people editing config.ts. */
  readonly configPath: string;
  /** Marks options whose non-default values have not been through `npm run accept`. */
  readonly experimental?: boolean | undefined;
  /** The option is shown, and takes effect, only while this holds. Omitted ⇒ always. */
  readonly requires?: ((v: ScoringValues) => boolean) | undefined;
  /** This option's value as implied by a cfg (defensive: stale snapshots may lack fields). */
  read(cfg: Config): OptionValue;
  /** Write this option into a deep-cloned cfg. Called for EVERY option in registry order, active
   *  or not; an option whose effect depends on a switch reads the switch from `v`. */
  write(cfg: Config, value: OptionValue, v: ScoringValues): void;
}

// ── helpers ────────────────────────────────────────────────────────────────────────────────

const num = (x: unknown, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) ? x : fallback;
const on = (v: ScoringValues, id: string): boolean => v[id] === true;
const arm = config.ui.scoring.armWeights;

/** An on/off switch + a strength over one weight. weight 0 ⇔ off. When the weight is 0 the
 *  strength reads as the arm weight (config default if nonzero, else ui.scoring.armWeights). */
function weightedTerm(o: {
  id: string;
  label: string;
  help: string;
  strengthLabel: string;
  strengthHelp: string;
  section: OptionSection;
  group: string;
  configPath: string;
  get: (cfg: Config) => number | undefined;
  set: (cfg: Config, w: number) => void;
  armWeight: number;
  max: number;
  experimental?: boolean;
  requires?: (v: ScoringValues) => boolean;
}): [ScoringOption, ScoringOption] {
  const strengthId = `${o.id}Strength`;
  const parent = o.requires;
  return [
    {
      id: o.id,
      label: o.label,
      help: o.help,
      section: o.section,
      group: o.group,
      kind: { type: 'toggle' },
      configPath: o.configPath,
      experimental: o.experimental,
      requires: parent,
      read: (cfg) => num(o.get(cfg), 0) > 0,
      write: () => {}, // the strength option owns the weight (it knows both values)
    },
    {
      id: strengthId,
      label: o.strengthLabel,
      help: o.strengthHelp,
      section: o.section,
      group: o.group,
      // min > 0: a switched-on term at strength 0 would silently read back as switched off
      kind: { type: 'number', min: 0.05, max: o.max, step: 0.05 },
      configPath: o.configPath,
      experimental: o.experimental,
      requires: (v) => (parent ? parent(v) : true) && on(v, o.id),
      read: (cfg) => {
        const w = num(o.get(cfg), 0);
        return w > 0 ? w : o.armWeight;
      },
      write: (cfg, value, v) => {
        const active = (parent ? parent(v) : true) && on(v, o.id);
        o.set(cfg, active ? (value as number) : 0);
      },
    },
  ];
}

function numberOption(o: {
  id: string;
  label: string;
  help: string;
  section?: OptionSection;
  group: string;
  configPath: string;
  min: number;
  max: number;
  step: number;
  get: (cfg: Config) => number | undefined;
  fallback: number;
  set: (cfg: Config, x: number) => void;
  requires?: (v: ScoringValues) => boolean;
  experimental?: boolean;
}): ScoringOption {
  return {
    id: o.id,
    label: o.label,
    help: o.help,
    section: o.section ?? 'advanced',
    group: o.group,
    kind: { type: 'number', min: o.min, max: o.max, step: o.step },
    configPath: o.configPath,
    requires: o.requires,
    experimental: o.experimental,
    read: (cfg) => num(o.get(cfg), o.fallback),
    write: (cfg, value) => o.set(cfg, value as number),
  };
}

const C = config; // defaults for defensive reads

// ── the registry ───────────────────────────────────────────────────────────────────────────
// ORDER MATTERS: display order within a group, and `requires` may only name earlier options.

const CREDIT = 'What earns credit';
const BONUSES = 'Bonuses';
const PENALTIES = 'Penalties';
const LADDER = 'How faithfulness is graded';
const VISIBILITY = 'What counts as visible';
const COMBINE = 'Combining several readings';
const AGREE = 'Agreement bonus details';
const RULER = 'Visible-ruler details';
const SCHEDULE = 'Search schedule (changes the search, not the final score)';

const extraMatchesOn = (v: ScoringValues): boolean => on(v, 'extraMatches');
const agreementOn = (v: ScoringValues): boolean => on(v, 'agreement');
const rulerOn = (v: ScoringValues): boolean => on(v, 'visibleRuler');

export const SCORING_OPTIONS: readonly ScoringOption[] = [
  // ── CORE: what earns credit ──
  {
    id: 'extraMatches',
    label: 'Extra matching readings add credit',
    help: 'On: a data relation scores higher when several different readings show it (the best one still counts most). Off: only the single best reading counts.',
    section: 'core',
    group: CREDIT,
    kind: { type: 'toggle' },
    configPath: 'aggregation.matchBonus',
    read: (cfg) => cfg.aggregation?.matchBonus ?? true,
    write: (cfg, value) => {
      cfg.aggregation.matchBonus = value as boolean;
    },
  },
  {
    id: 'countLooks',
    label: 'Readings on the same ink count once',
    help: 'Two readings taken along the same drawn line (say a bar’s top height and its length, when the bar stands on the axis) are one act of looking, so they share one slot of credit instead of two.',
    section: 'core',
    group: CREDIT,
    kind: { type: 'toggle' },
    configPath: 'aggregation.unit',
    experimental: true,
    requires: extraMatchesOn,
    read: (cfg) => cfg.aggregation?.unit === 'looks',
    // core scope rule: 'looks' is defined only on the matchBonus LSE branch; write it only there
    write: (cfg, value, v) => {
      cfg.aggregation.unit = extraMatchesOn(v) && value === true ? 'looks' : 'carriers';
    },
  },

  // ── CORE: bonuses ──
  ...weightedTerm({
    id: 'agreement',
    label: 'Agreement bonus',
    help: 'Extra credit when two readings return the same number in the same units. Grounded vertical bars earn it: top height = vertical extent = length.',
    strengthLabel: 'Agreement bonus strength',
    strengthHelp: 'How much the agreement bonus adds. Above about 0.3 it starts to favour collapsed dot plots and floating bars.',
    section: 'core',
    group: BONUSES,
    configPath: 'bonuses.coincidence.weight',
    get: (cfg) => cfg.bonuses?.coincidence?.weight,
    set: (cfg, w) => {
      cfg.bonuses.coincidence.weight = w;
    },
    armWeight: C.bonuses.coincidence.weight || arm.coincidence,
    max: 1,
  }),
  {
    id: 'agreementKind',
    label: 'What counts as agreeing',
    help: 'Whether two readings that give the same number must also be measured along the same drawn ink.',
    section: 'core',
    group: BONUSES,
    kind: {
      type: 'choice',
      choices: [
        {
          value: 'strong',
          label: 'same number, same ink',
          help: 'The two measurements must run along the same drawn line, and the segment must be long enough to see. Rules out the collapse trick.',
        },
        {
          value: 'weak',
          label: 'same number',
          help: 'Equal numbers are enough. Can be gamed by shrinking segments to dots, where every reading agrees for free.',
        },
      ],
    },
    configPath: 'bonuses.coincidence.mode',
    requires: agreementOn,
    read: (cfg) => cfg.bonuses?.coincidence?.mode ?? 'weak',
    write: (cfg, value) => {
      cfg.bonuses.coincidence.mode = value as 'weak' | 'strong';
    },
  },
  ...weightedTerm({
    id: 'visibleRuler',
    label: 'Visible-ruler bonus',
    help: 'Extra credit when the line a reader would measure along is actually drawn. A bar standing on the axis draws its own height ruler; a floating bar does not.',
    strengthLabel: 'Visible-ruler bonus strength',
    strengthHelp: 'How much the visible-ruler bonus adds.',
    section: 'core',
    group: BONUSES,
    configPath: 'bonuses.inkedFraction.weight',
    get: (cfg) => cfg.bonuses?.inkedFraction?.weight,
    set: (cfg, w) => {
      cfg.bonuses.inkedFraction.weight = w;
    },
    armWeight: C.bonuses.inkedFraction.weight || arm.inkedFraction,
    max: 1,
    experimental: true,
  }),

  // ── CORE: penalties ──
  ...weightedTerm({
    id: 'meaninglessVariation',
    label: 'Penalty for meaningless variation',
    help: 'Charges for visible variation the data do not fix. The data fix an order shown in equal steps, values shown in proportion (or evenly scaled), and readings held still; anything else costs, such as unevenly spaced bars, ragged baselines or random tilts. A reading that only follows from others (a bar top’s distance from the origin, a slope line’s tilt) is never charged: each segment has four degrees of freedom, and the figure is charged in the four readings that describe it best.',
    strengthLabel: 'Meaningless-variation penalty strength',
    strengthHelp: 'How much visible variation the data do not fix costs.',
    section: 'core',
    group: PENALTIES,
    configPath: 'penalties.spuriousness',
    get: (cfg) => cfg.penalties?.spuriousness,
    set: (cfg, w) => {
      cfg.penalties.spuriousness = w;
    },
    armWeight: C.penalties.spuriousness || arm.spuriousness,
    max: 2,
  }),
  ...weightedTerm({
    id: 'onPage',
    label: 'Keep ink on the page',
    help: 'Charges for ink outside the page. Without it nothing stops a figure from growing forever, since every faithfulness test ignores scale.',
    strengthLabel: 'Off-page penalty strength',
    strengthHelp: 'How much off-page ink costs.',
    section: 'core',
    group: PENALTIES,
    configPath: 'penalties.offPageInk',
    get: (cfg) => cfg.penalties?.offPageInk,
    set: (cfg, w) => {
      cfg.penalties.offPageInk = w;
    },
    armWeight: C.penalties.offPageInk || arm.offPageInk,
    max: 2,
  }),

  // ── CORE: what counts as visible ──
  {
    id: 'itemVisibility',
    label: 'Hidden items count as missing',
    help: 'On: a segment mostly covered by other ink (less than half of it showing and under 5 units exposed) is not found by a reader, and every reading loses that share. Catches collapsed figures and bars stacked on top of each other. Off: overlapping ink costs nothing.',
    section: 'core',
    group: VISIBILITY,
    kind: { type: 'toggle' },
    configPath: 'salience.occlusion.on',
    read: (cfg) => cfg.salience?.occlusion?.on ?? C.salience.occlusion.on,
    write: (cfg, value) => {
      cfg.salience.occlusion.on = value === true;
    },
  },

  // ── ADVANCED: the fidelity ladder ──
  numberOption({
    id: 'pointsOrder',
    label: 'Points for matching order',
    help: 'Credit when a reading puts the items in the same order as the data.',
    group: LADDER,
    configPath: 'weights.w_ord',
    min: 0, max: 10, step: 0.5,
    get: (cfg) => cfg.weights?.w_ord, fallback: C.weights.w_ord,
    set: (cfg, x) => { cfg.weights.w_ord = x; },
  }),
  numberOption({
    id: 'pointsDifferences',
    label: 'Points for matching differences',
    help: 'Credit when equal steps in the data become equal steps in the reading (a straight-line fit, offset allowed).',
    group: LADDER,
    configPath: 'weights.w_int',
    min: 0, max: 10, step: 0.5,
    get: (cfg) => cfg.weights?.w_int, fallback: C.weights.w_int,
    set: (cfg, x) => { cfg.weights.w_int = x; },
  }),
  numberOption({
    id: 'pointsProportions',
    label: 'Points for matching proportions',
    help: 'Credit when twice the value gives twice the reading, measured from zero. This is what bar charts do.',
    group: LADDER,
    configPath: 'weights.w_ratio',
    min: 0, max: 10, step: 0.5,
    get: (cfg) => cfg.weights?.w_ratio, fallback: C.weights.w_ratio,
    set: (cfg, x) => { cfg.weights.w_ratio = x; },
  }),
  numberOption({
    id: 'proportionTolerance',
    label: 'Proportion tolerance',
    help: 'How loosely “roughly proportional” is judged. Larger forgives more scatter.',
    group: LADDER,
    configPath: 'sigma0Sq',
    min: 0.25, max: 8, step: 0.25,
    get: (cfg) => cfg.sigma0Sq, fallback: C.sigma0Sq,
    set: (cfg, x) => { cfg.sigma0Sq = x; },
  }),

  // ── ADVANCED: visibility ──
  numberOption({
    id: 'visibleLength',
    label: 'Smallest visible length spread',
    help: 'Readings whose values spread less than about this many page units read as constant and earn almost nothing.',
    group: VISIBILITY,
    configPath: 'salience.thetaLen',
    min: 1, max: 50, step: 1,
    get: (cfg) => cfg.salience?.thetaLen, fallback: C.salience.thetaLen,
    set: (cfg, x) => { cfg.salience.thetaLen = x; },
  }),
  numberOption({
    id: 'visibleAngle',
    label: 'Smallest visible angle spread (radians)',
    help: 'The same threshold for angle readings. Tilt thresholds follow at the configured ratio.',
    group: VISIBILITY,
    configPath: 'salience.thetaAngle (+ thetaAngleAxial)',
    min: 0.05, max: 1.5, step: 0.05,
    get: (cfg) => cfg.salience?.thetaAngle, fallback: C.salience.thetaAngle,
    set: (cfg, x) => {
      if (x === cfg.salience.thetaAngle) return; // untouched ⇒ keep the cfg's own axial value
      cfg.salience.thetaAngle = x;
      cfg.salience.thetaAngleAxial = x * (C.salience.thetaAngleAxial / C.salience.thetaAngle);
    },
  }),
  numberOption({
    id: 'visibilitySharpness',
    label: 'How sharp the visibility cut is',
    help: 'At the threshold above a reading counts half. Higher: a reading counts fully once clearly visible, so how much of the page a layout uses stops mattering. 1 keeps rewarding extra spread far past visibility.',
    group: VISIBILITY,
    configPath: 'salience.sharpness',
    min: 1, max: 8, step: 1,
    get: (cfg) => cfg.salience?.sharpness, fallback: C.salience.sharpness,
    set: (cfg, x) => { cfg.salience.sharpness = x; },
  }),

  // ── ADVANCED: combining readings ──
  numberOption({
    id: 'bestDominance',
    label: 'How strongly the best reading dominates',
    help: 'Higher: the best reading for a relation counts almost alone. Lower: readings are averaged more evenly. Below 8 a crowd of mediocre readings can beat one perfect one.',
    group: COMBINE,
    configPath: 'aggregation.beta',
    min: 1, max: 32, step: 1,
    get: (cfg) => cfg.aggregation?.beta, fallback: C.aggregation.beta,
    set: (cfg, x) => { cfg.aggregation.beta = x; },
  }),
  numberOption({
    id: 'looksResidue',
    label: 'Credit for repeating on different ink',
    help: '1 pays a second reading on different ink in full. Values near 0 pay almost nothing beyond the best look. Below about 0.55 the ranking of known traps changes.',
    group: COMBINE,
    configPath: 'aggregation.looks.residue',
    min: 0.05, max: 1, step: 0.05,
    get: (cfg) => cfg.aggregation?.looks?.residue, fallback: C.aggregation.looks.residue,
    set: (cfg, x) => { cfg.aggregation.looks.residue = x; },
    requires: (v) => extraMatchesOn(v) && on(v, 'countLooks'),
    experimental: true,
  }),

  // ── ADVANCED: agreement details ──
  numberOption({
    id: 'agreeLengthTol',
    label: 'Length tolerance for “same number”',
    help: 'Two length readings within about this many page units per item count as equal.',
    group: AGREE,
    configPath: 'bonuses.coincidence.sigmaEqLen',
    min: 0.5, max: 30, step: 0.5,
    get: (cfg) => cfg.bonuses?.coincidence?.sigmaEqLen, fallback: C.bonuses.coincidence.sigmaEqLen,
    set: (cfg, x) => { cfg.bonuses.coincidence.sigmaEqLen = x; },
    requires: agreementOn,
  }),
  numberOption({
    id: 'agreeAngleTol',
    label: 'Angle tolerance for “same number” (radians)',
    help: 'The same tolerance for angle readings. Tilt tolerances follow at the configured ratio.',
    group: AGREE,
    configPath: 'bonuses.coincidence.sigmaEqAngle (+ sigmaEqAngleAxial)',
    min: 0.01, max: 1, step: 0.01,
    get: (cfg) => cfg.bonuses?.coincidence?.sigmaEqAngle, fallback: C.bonuses.coincidence.sigmaEqAngle,
    set: (cfg, x) => {
      const co = cfg.bonuses.coincidence;
      if (x === co.sigmaEqAngle) return; // untouched ⇒ keep the cfg's own axial value
      co.sigmaEqAngle = x;
      co.sigmaEqAngleAxial =
        x * (C.bonuses.coincidence.sigmaEqAngleAxial / C.bonuses.coincidence.sigmaEqAngle);
    },
    requires: agreementOn,
  }),
  numberOption({
    id: 'agreeFaithfulGate',
    label: 'How faithful both readings must already be',
    help: 'Agreement only pays when both readings already track the data. Higher is stricter. Keep it at 1 or above.',
    group: AGREE,
    configPath: 'bonuses.coincidence.fidelityGateP',
    min: 1, max: 6, step: 0.5,
    get: (cfg) => cfg.bonuses?.coincidence?.fidelityGateP, fallback: C.bonuses.coincidence.fidelityGateP,
    set: (cfg, x) => { cfg.bonuses.coincidence.fidelityGateP = x; },
    requires: agreementOn,
  }),
  numberOption({
    id: 'agreeInkTol',
    label: 'Ink alignment tolerance',
    help: 'How close (page units) two measurement lines must lie to count as the same ink.',
    group: AGREE,
    configPath: 'bonuses.coincidence.sigmaPath',
    min: 0.5, max: 30, step: 0.5,
    get: (cfg) => cfg.bonuses?.coincidence?.sigmaPath, fallback: C.bonuses.coincidence.sigmaPath,
    set: (cfg, x) => { cfg.bonuses.coincidence.sigmaPath = x; },
    requires: (v) => agreementOn(v) && v.agreementKind === 'strong',
  }),
  numberOption({
    id: 'minInkLength',
    label: 'Shortest segment that counts as ink',
    help: 'Segments shorter than about this many page units count as dots, not lines, for the ink-based bonuses. With "judge ink across the whole figure" on, it is the typical segment that must be this long, not each one.',
    group: AGREE,
    configPath: 'bonuses.coincidence.thetaInk (shared with the visible-ruler bonus)',
    min: 0.5, max: 30, step: 0.5,
    get: (cfg) => cfg.bonuses?.coincidence?.thetaInk, fallback: C.bonuses.coincidence.thetaInk,
    set: (cfg, x) => { cfg.bonuses.coincidence.thetaInk = x; },
    requires: (v) => (agreementOn(v) && v.agreementKind === 'strong') || rulerOn(v),
  }),
  {
    id: 'inkWholeFigure',
    label: 'Judge ink across the whole figure',
    help: 'On: once the figure as a whole has real lines, every segment counts as ink, however short, so small values are not docked. Off: each segment is judged alone, so short bars count less.',
    section: 'advanced',
    group: AGREE,
    kind: { type: 'toggle' },
    configPath: 'bonuses.coincidence.inkScope',
    requires: (v) => (agreementOn(v) && v.agreementKind === 'strong') || rulerOn(v),
    read: (cfg) => (cfg.bonuses?.coincidence?.inkScope ?? C.bonuses.coincidence.inkScope) === 'figure',
    write: (cfg, value) => {
      cfg.bonuses.coincidence.inkScope = value ? 'figure' : 'item';
    },
  },

  // ── ADVANCED: visible-ruler details ──
  numberOption({
    id: 'rulerInkWidth',
    label: 'How close ink must be to the ruler',
    help: 'Ink within about this many page units of the measurement line counts as drawing it.',
    group: RULER,
    configPath: 'bonuses.inkedFraction.inkWidth',
    min: 0.5, max: 10, step: 0.5,
    get: (cfg) => cfg.bonuses?.inkedFraction?.inkWidth, fallback: C.bonuses.inkedFraction.inkWidth,
    set: (cfg, x) => { cfg.bonuses.inkedFraction.inkWidth = x; },
    requires: rulerOn,
    experimental: true,
  }),
  numberOption({
    id: 'rulerFaithfulGate',
    label: 'How faithful a reading must be to earn it',
    help: 'A drawn ruler only pays for a reading that already tracks the data. Higher is stricter. Keep it at 1 or above.',
    group: RULER,
    configPath: 'bonuses.inkedFraction.gateP',
    min: 1, max: 6, step: 0.5,
    get: (cfg) => cfg.bonuses?.inkedFraction?.gateP, fallback: C.bonuses.inkedFraction.gateP,
    set: (cfg, x) => { cfg.bonuses.inkedFraction.gateP = x; },
    requires: rulerOn,
    experimental: true,
  }),

  // ── ADVANCED: experimental penalty ──
  ...weightedTerm({
    id: 'constantBaseline',
    label: 'Penalty for uneven baselines and tilts',
    help: 'Directly charges for variation in each segment’s lower end and in its tilt. Pushes toward a shared baseline and a common direction. Untested at nonzero strength.',
    strengthLabel: 'Baseline/tilt penalty strength',
    strengthHelp: 'How much uneven baselines and tilts cost.',
    section: 'advanced',
    group: PENALTIES,
    configPath: 'penalties.frozenDof',
    get: (cfg) => cfg.penalties?.frozenDof,
    set: (cfg, w) => {
      cfg.penalties.frozenDof = w;
    },
    armWeight: C.penalties.frozenDof || arm.frozenDof,
    max: 2,
    experimental: true,
  }),

  // ── ADVANCED: search schedule ──
  {
    id: 'orderAnneal',
    label: 'Start with a loose order test and tighten it',
    help: 'Early in each run the order test is soft, so segments can swap places freely; it sharpens over time.',
    section: 'advanced',
    group: SCHEDULE,
    kind: { type: 'toggle' },
    configPath: 'anneal.enabled',
    read: (cfg) => cfg.anneal?.enabled ?? C.anneal.enabled,
    write: (cfg, value) => { cfg.anneal.enabled = value as boolean; },
  },
  numberOption({
    id: 'orderAnnealTau',
    label: 'Steps to tighten the order test',
    help: 'Roughly how many steps the order test takes to sharpen.',
    group: SCHEDULE,
    configPath: 'anneal.tau',
    min: 10, max: 2000, step: 10,
    get: (cfg) => cfg.anneal?.tau, fallback: C.anneal.tau,
    set: (cfg, x) => { cfg.anneal.tau = x; },
    requires: (v) => on(v, 'orderAnneal'),
  }),
  {
    id: 'toleranceAnneal',
    label: 'Also start with wide tolerances and tighten them',
    help: 'Early in each run the agreement and ink tolerances are wide and the best reading dominates less, so distant improvements are felt; everything tightens on the same schedule.',
    section: 'advanced',
    group: SCHEDULE,
    kind: { type: 'toggle' },
    configPath: 'anneal.gnc.enabled',
    experimental: true,
    requires: (v) => on(v, 'orderAnneal'),
    read: (cfg) => cfg.anneal?.gnc?.enabled ?? C.anneal.gnc.enabled,
    write: (cfg, value, v) => { cfg.anneal.gnc.enabled = on(v, 'orderAnneal') && value === true; },
  },
];

const BY_ID = new Map(SCORING_OPTIONS.map((o) => [o.id, o]));

export function optionById(id: string): ScoringOption | undefined {
  return BY_ID.get(id);
}

// ── core operations ────────────────────────────────────────────────────────────────────────

/** The values a cfg implies (live readback of a running session, or of a stored snapshot). */
export function readScoringValues(cfg: Config): ScoringValues {
  const out: Record<string, OptionValue> = {};
  for (const o of SCORING_OPTIONS) out[o.id] = o.read(cfg);
  return out;
}

let defaultsCache: ScoringValues | null = null;
/** The certified defaults: exactly what config.ts says. */
export function defaultScoringValues(): ScoringValues {
  return (defaultsCache ??= readScoringValues(config));
}

/** Is the option shown / in effect under these values? (Requires chains are evaluated as
 *  written; every `requires` that depends on a switch also checks that switch's parents.) */
export function isActive(o: ScoringOption, v: ScoringValues): boolean {
  return o.requires ? o.requires(v) : true;
}

/** Compose a cfg: a deep clone of `base` with every option written in. */
export function applyScoringValues(base: Config, values: ScoringValues): Config {
  const cfg = structuredClone(base) as Config;
  const v = completeValues(values);
  // An INACTIVE option writes the base cfg's own value (a no-op for plain numbers; gating-aware
  // writers — switched-off strengths, count-looks — still apply their off-branch), so a hidden
  // option's remembered value never leaks into the objective or a stored snapshot.
  for (const o of SCORING_OPTIONS) o.write(cfg, isActive(o, v) ? v[o.id]! : o.read(base), v);
  return cfg;
}

/** Fill missing ids with the defaults (and drop unknown ids). */
export function completeValues(values: Readonly<Record<string, unknown>>): ScoringValues {
  return sanitizeValues({ ...defaultScoringValues(), ...values });
}

/** Coerce arbitrary (e.g. persisted) input into valid values: wrong types fall back to the
 *  default, numbers clamp into range, unknown choices fall back, unknown ids are dropped. */
export function sanitizeValues(raw: Readonly<Record<string, unknown>>): ScoringValues {
  const d = defaultScoringValues();
  const out: Record<string, OptionValue> = {};
  for (const o of SCORING_OPTIONS) {
    const x = raw[o.id];
    const k = o.kind;
    if (k.type === 'toggle') out[o.id] = typeof x === 'boolean' ? x : d[o.id]!;
    else if (k.type === 'choice')
      out[o.id] = k.choices.some((c) => c.value === x) ? (x as string) : d[o.id]!;
    else
      out[o.id] =
        typeof x === 'number' && Number.isFinite(x) ? Math.min(k.max, Math.max(k.min, x)) : d[o.id]!;
  }
  return out;
}

/** The overrides relative to the defaults (what persistence stores). */
export function overridesOf(values: ScoringValues): Record<string, OptionValue> {
  const d = defaultScoringValues();
  const out: Record<string, OptionValue> = {};
  for (const o of SCORING_OPTIONS) if (values[o.id] !== d[o.id]) out[o.id] = values[o.id]!;
  return out;
}

/** Ids of ACTIVE options whose values differ between two maps — the "pending" set when `a` is
 *  the next session's values and `b` the live session's. An inactive option is never pending:
 *  it has no effect on the cfg either way. */
export function differingActive(a: ScoringValues, b: ScoringValues): string[] {
  const ids: string[] = [];
  for (const o of SCORING_OPTIONS) {
    if (a[o.id] === b[o.id]) continue;
    if (isActive(o, a) || isActive(o, b)) ids.push(o.id);
  }
  return ids;
}

/** Warnings about combinations the theory says are unsafe (shown in the panel, never blocking). */
export function scoringWarnings(v: ScoringValues): string[] {
  const w: string[] = [];
  const o = v.pointsOrder as number;
  const i = v.pointsDifferences as number;
  const r = v.pointsProportions as number;
  if (!(o < i && i < r))
    w.push('Ladder points should rise: order < differences < proportions. Otherwise capturing more structure can score lower.');
  if ((v.bestDominance as number) < 8)
    w.push('Best-reading dominance below 8: several mediocre readings can now outscore one perfect reading.');
  if (on(v, 'agreement') && (v.agreementStrength as number) > 0.3)
    w.push('Agreement strength above 0.3 was measured to favour dot-plot and floating-bar traps.');
  return w;
}

// ── presets ────────────────────────────────────────────────────────────────────────────────

export interface ScoringPreset {
  readonly id: string;
  readonly label: string;
  readonly help: string;
  readonly values: ScoringValues;
}

/** NEUTRAL: faithfulness only. No credit for redundancy, no bonuses, no stylistic penalties —
 *  just the order/differences/proportions ladder on the best reading per relation, gated by
 *  visibility. The page term stays on: it is a reader-model constraint (ink off the page cannot
 *  be read), and without it every faithful figure can grow without bound. */
const NEUTRAL_PATCH: Record<string, OptionValue> = {
  extraMatches: false,
  countLooks: false,
  agreement: false,
  visibleRuler: false,
  meaninglessVariation: false,
  constantBaseline: false,
  toleranceAnneal: false,
};

export const SCORING_PRESETS: readonly ScoringPreset[] = [
  {
    id: 'default',
    label: 'Default',
    help: 'The tested objective in config.ts: extra matches add credit, same-ink agreement bonus, meaningless-variation and off-page penalties.',
    values: defaultScoringValues(),
  },
  {
    id: 'neutral',
    label: 'Neutral',
    help: 'Faithfulness only: the best reading per relation graded on order, differences and proportions. No redundancy credit, no bonuses, no style penalties. Ink must stay on the page.',
    values: completeValues(NEUTRAL_PATCH),
  },
];

/** The preset these values match on every ACTIVE option, or null (custom). */
export function presetOf(v: ScoringValues): ScoringPreset | null {
  return SCORING_PRESETS.find((p) => differingActive(v, p.values).length === 0) ?? null;
}
