// src/persistence/prefs.ts
//
// User PREFERENCES persisted to localStorage — the per-trajectory step cap (maxSteps), the
// convergence strictness (plateauRelEps), the disabled-readings set (carrier toggles), the
// reinforcement controls (matchBonus toggle / coincidence 3-state setting), and the look-based
// scoring controls (aggregationUnit 2-state selector / inkedFraction toggle). Spec (UI feedback
// passes): all controls must stick through Reset, new seeds, AND page reloads; precedence is
// stored value > config default. Values are written on every edit and read once at app start.

import { storage } from './storage';

const MAX_STEPS_KEY = 'diagram-evolver:prefs:maxSteps';
const PLATEAU_REL_EPS_KEY = 'diagram-evolver:prefs:plateauRelEps';
const DISABLED_CARRIERS_KEY = 'diagram-evolver:prefs:disabledCarriers';
const MATCH_BONUS_KEY = 'diagram-evolver:prefs:matchBonus';
const COINCIDENCE_KEY = 'diagram-evolver:prefs:coincidence';
const AGGREGATION_UNIT_KEY = 'diagram-evolver:prefs:aggregationUnit';
const INKED_FRACTION_KEY = 'diagram-evolver:prefs:inkedFraction';
const OPTIMIZER_KEY = 'diagram-evolver:prefs:optimizer';

/** The persisted per-trajectory step cap, or null if absent/garbage/unavailable. */
export function loadMaxSteps(): number | null {
  const s = storage();
  if (!s) return null;
  const raw = s.getItem(MAX_STEPS_KEY);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.trunc(n) : null;
}

export function saveMaxSteps(n: number): void {
  if (!Number.isFinite(n) || n < 1) return; // never persist garbage
  storage()?.setItem(MAX_STEPS_KEY, String(Math.trunc(n)));
}

/** Remove the stored cap (tests / explicit "back to default"). */
export function clearMaxSteps(): void {
  storage()?.removeItem(MAX_STEPS_KEY);
}

/** The persisted convergence strictness (plateauRelEps), or null if absent/garbage/unavailable.
 *  Must be a finite POSITIVE number — the relative-spread threshold is meaningless at ≤ 0. */
export function loadPlateauRelEps(): number | null {
  const s = storage();
  if (!s) return null;
  const raw = s.getItem(PLATEAU_REL_EPS_KEY);
  if (raw === null) return null;
  const x = Number(raw);
  return Number.isFinite(x) && x > 0 ? x : null;
}

export function savePlateauRelEps(x: number): void {
  if (!Number.isFinite(x) || x <= 0) return; // never persist garbage
  storage()?.setItem(PLATEAU_REL_EPS_KEY, String(x));
}

/** Remove the stored strictness (tests / explicit "back to default"). */
export function clearPlateauRelEps(): void {
  storage()?.removeItem(PLATEAU_REL_EPS_KEY);
}

/** The persisted disabled-readings set (canonical distinct-carrier ids, deduped), or null if
 *  absent/garbage/unavailable. Garbage = anything but a JSON array of strings. */
export function loadDisabledCarriers(): string[] | null {
  const s = storage();
  if (!s) return null;
  const raw = s.getItem(DISABLED_CARRIERS_KEY);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every((x): x is string => typeof x === 'string')) {
      return null;
    }
    return [...new Set(parsed)];
  } catch {
    return null;
  }
}

export function saveDisabledCarriers(ids: readonly string[]): void {
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return; // never persist garbage
  storage()?.setItem(DISABLED_CARRIERS_KEY, JSON.stringify([...new Set(ids)]));
}

/** Remove the stored set (tests / explicit "back to default": everything on). */
export function clearDisabledCarriers(): void {
  storage()?.removeItem(DISABLED_CARRIERS_KEY);
}

// ── Reinforcement controls (matchBonus / coincidence) — same pattern ──────────────────────────
// Semantics live in src/config.ts: matchBonus → config.aggregation.matchBonus (boolean);
// coincidence → config.bonuses.coincidence {weight, mode}: 'off' ⇒ weight 0 (the term vanishes),
// 'weak'/'strong' ⇒ the config default weight with that mode (CONCEPT §7: weak = same-magnitude
// equality, strong = same-ink-path). Like the carrier toggles they persist immediately but bite
// at the NEXT session (sessions snapshot their cfg).

/** Shared boolean-pref reader: exactly 'true'/'false' round-trip; anything else is garbage → null
 *  (caller falls back to the config default). */
function loadBool(key: string): boolean | null {
  const raw = storage()?.getItem(key) ?? null;
  return raw === 'true' ? true : raw === 'false' ? false : null;
}

/** The persisted matchBonus toggle (independent-doubling credit), or null if absent/garbage. */
export function loadMatchBonus(): boolean | null {
  return loadBool(MATCH_BONUS_KEY);
}

export function saveMatchBonus(on: boolean): void {
  if (typeof on !== 'boolean') return; // never persist garbage
  storage()?.setItem(MATCH_BONUS_KEY, String(on));
}

/** Remove the stored toggle (tests / explicit "back to default"). */
export function clearMatchBonus(): void {
  storage()?.removeItem(MATCH_BONUS_KEY);
}

/** The UI's coincidence setting: the bonus's mode extended with 'off' (weight 0 — no term).
 *  'weak'/'strong' select config.bonuses.coincidence.mode at the config default weight. */
export type CoincidenceSetting = 'off' | 'weak' | 'strong';

const isCoincidenceSetting = (x: unknown): x is CoincidenceSetting =>
  x === 'off' || x === 'weak' || x === 'strong';

/** The persisted coincidence setting (arranged-equality bonus: off / weak / strong), or null if
 *  absent/garbage. MIGRATION: through v2.2 this pref was a BOOLEAN ('true'/'false'), when the weak
 *  formula was the only one — legacy 'true' reads as 'weak' and 'false' as 'off', so a stored
 *  choice survives the upgrade; anything else is garbage → null (config default). */
export function loadCoincidence(): CoincidenceSetting | null {
  const raw = storage()?.getItem(COINCIDENCE_KEY) ?? null;
  if (isCoincidenceSetting(raw)) return raw;
  if (raw === 'true') return 'weak'; // legacy boolean: on meant the (only) weak formula
  if (raw === 'false') return 'off';
  return null;
}

export function saveCoincidence(mode: CoincidenceSetting): void {
  if (!isCoincidenceSetting(mode)) return; // never persist garbage
  storage()?.setItem(COINCIDENCE_KEY, mode);
}

/** Remove the stored toggle (tests / explicit "back to default"). */
export function clearCoincidence(): void {
  storage()?.removeItem(COINCIDENCE_KEY);
}

// ── Look-based scoring controls (aggregationUnit / inkedFraction) — same pattern ──────────────
// Semantics live in src/config.ts: aggregationUnit → config.aggregation.unit ('carriers' = the
// certified v2 objective, 'looks' = the 2026-07-20 look collapse — CONCEPT §7); inkedFraction →
// config.bonuses.inkedFraction.weight: 'on' ⇒ the config weight verbatim (registered default 0),
// 'off' ⇒ weight 0 (the term vanishes — the coincidence off-chip precedent). Like the other
// reinforcement controls they persist immediately but bite at the NEXT session.

/** The UI's aggregation-unit setting: what a relation's multiplicity counts (config.aggregation
 *  .unit). No legacy serialization existed — anything but the two canonical strings is garbage. */
export type AggregationUnitSetting = 'carriers' | 'looks';

const isAggregationUnitSetting = (x: unknown): x is AggregationUnitSetting =>
  x === 'carriers' || x === 'looks';

/** The persisted aggregation unit (carriers / looks), or null if absent/garbage. */
export function loadAggregationUnit(): AggregationUnitSetting | null {
  const raw = storage()?.getItem(AGGREGATION_UNIT_KEY) ?? null;
  return isAggregationUnitSetting(raw) ? raw : null;
}

export function saveAggregationUnit(unit: AggregationUnitSetting): void {
  if (!isAggregationUnitSetting(unit)) return; // never persist garbage
  storage()?.setItem(AGGREGATION_UNIT_KEY, unit);
}

/** Remove the stored setting (tests / explicit "back to default"). */
export function clearAggregationUnit(): void {
  storage()?.removeItem(AGGREGATION_UNIT_KEY);
}

/** The UI's inked-fraction setting: the self-demonstration bonus's on/off pair. 'on' applies the
 *  config weight verbatim — 0 while the term is registered-off, so both settings then produce the
 *  certified objective (the toggle arms when the user raises the weight in config). */
export type InkedFractionSetting = 'off' | 'on';

const isInkedFractionSetting = (x: unknown): x is InkedFractionSetting =>
  x === 'off' || x === 'on';

/** The persisted inked-fraction toggle (off / on), or null if absent/garbage. */
export function loadInkedFraction(): InkedFractionSetting | null {
  const raw = storage()?.getItem(INKED_FRACTION_KEY) ?? null;
  return isInkedFractionSetting(raw) ? raw : null;
}

export function saveInkedFraction(setting: InkedFractionSetting): void {
  if (!isInkedFractionSetting(setting)) return; // never persist garbage
  storage()?.setItem(INKED_FRACTION_KEY, setting);
}

/** Remove the stored toggle (tests / explicit "back to default"). */
export function clearInkedFraction(): void {
  storage()?.removeItem(INKED_FRACTION_KEY);
}

// ── optimizer mode (W2-GUI, 2026-07-13): 'multistart' (certified session layer) | 'basinhop' ──

export type OptimizerSetting = 'multistart' | 'basinhop';

const isOptimizerSetting = (x: unknown): x is OptimizerSetting =>
  x === 'multistart' || x === 'basinhop';

export function loadOptimizer(): OptimizerSetting | null {
  const raw = storage()?.getItem(OPTIMIZER_KEY) ?? null;
  return isOptimizerSetting(raw) ? raw : null;
}

export function saveOptimizer(mode: OptimizerSetting): void {
  if (!isOptimizerSetting(mode)) return; // never persist garbage
  storage()?.setItem(OPTIMIZER_KEY, mode);
}

/** Remove the stored toggle (tests / explicit "back to default"). */
export function clearOptimizer(): void {
  storage()?.removeItem(OPTIMIZER_KEY);
}
