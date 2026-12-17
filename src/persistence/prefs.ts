// src/persistence/prefs.ts
//
// User PREFERENCES persisted to localStorage — the per-trajectory step cap (maxSteps), the
// convergence strictness (plateauRelEps), the disabled-readings set (carrier toggles), the
// scoring options (one JSON key, see below), and the optimizer layer. Spec (UI feedback
// passes): all controls must stick through Reset, new seeds, AND page reloads; precedence is
// stored value > config default. Values are written on every edit and read once at app start.

import { storage } from './storage';
import {
  completeValues,
  overridesOf,
  sanitizeValues,
  type OptionValue,
  type ScoringValues,
} from '../scoringOptions';

const MAX_STEPS_KEY = 'diagram-evolver:prefs:maxSteps';
const PLATEAU_REL_EPS_KEY = 'diagram-evolver:prefs:plateauRelEps';
const DISABLED_CARRIERS_KEY = 'diagram-evolver:prefs:disabledCarriers';
// the readings that existed when the disabled set was saved (so a reading added later starts as
// the config says, not silently on)
const KNOWN_CARRIERS_KEY = 'diagram-evolver:prefs:knownCarriers';
const MATCH_BONUS_KEY = 'diagram-evolver:prefs:matchBonus';
const COINCIDENCE_KEY = 'diagram-evolver:prefs:coincidence';
const AGGREGATION_UNIT_KEY = 'diagram-evolver:prefs:aggregationUnit';
const INKED_FRACTION_KEY = 'diagram-evolver:prefs:inkedFraction';
const OPTIMIZER_KEY = 'diagram-evolver:prefs:optimizer';
const SCORING_KEY = 'diagram-evolver:prefs:scoring';
const FOLDED_KEY = 'diagram-evolver:prefs:foldedPanels';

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

export function saveDisabledCarriers(ids: readonly string[], known?: readonly string[]): void {
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) return; // never persist garbage
  storage()?.setItem(DISABLED_CARRIERS_KEY, JSON.stringify([...new Set(ids)]));
  if (known) storage()?.setItem(KNOWN_CARRIERS_KEY, JSON.stringify([...new Set(known)]));
}

/** The readings that existed when the disabled set was saved; null for a set saved before this
 *  was recorded (2026-12-17). */
export function loadKnownCarriers(): string[] | null {
  const raw = storage()?.getItem(KNOWN_CARRIERS_KEY) ?? null;
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((x) => typeof x === 'string') ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The disabled set to start from: the stored one, plus every reading the config switches off by
 * default that did not exist when it was stored — a reading added to the census later starts as
 * the config says (the cross-selected ends: off), not silently on in someone's saved setup. A set
 * saved before the known list was recorded knew none of today's default-off readings. Nothing
 * stored: the config default.
 */
export function startingDisabled(stored: readonly string[] | null, known: readonly string[] | null, defaults: readonly string[]): string[] {
  if (stored === null) return [...defaults];
  const k = new Set(known ?? []);
  return [...new Set([...stored, ...defaults.filter((id) => !k.has(id))])];
}

/** Remove the stored set (tests / explicit "back to default": everything on). */
export function clearDisabledCarriers(): void {
  storage()?.removeItem(DISABLED_CARRIERS_KEY);
  storage()?.removeItem(KNOWN_CARRIERS_KEY);
}

// ── Scoring options (src/scoringOptions.ts) — ONE key for every scoring choice ─────────────────
// The scoring panel's values persist as a JSON object of OVERRIDES relative to the config
// defaults (so a later change to a certified default reaches users who never touched that
// option). Like the carrier toggles they persist immediately but bite at the NEXT session.
//
// MIGRATION: through 2026-08 four controls had their own keys (matchBonus 'true'/'false';
// coincidence 'off'|'weak'|'strong', earlier a boolean; aggregationUnit 'carriers'|'looks';
// inkedFraction 'off'|'on'). When the scoring key is absent they are read once into values; the
// next save writes the scoring key and removes them.

/** The archive's facet vocabulary for the coincidence bonus (configReaders.coinSettingOf). */
export type CoincidenceSetting = 'off' | 'weak' | 'strong';
/** The archive's facet vocabulary for the aggregation unit (configReaders.unitSettingOf). */
export type AggregationUnitSetting = 'carriers' | 'looks';
/** The archive's facet vocabulary for the inked-fraction bonus. */
export type InkedFractionSetting = 'off' | 'on';

const LEGACY_SCORING_KEYS = [MATCH_BONUS_KEY, COINCIDENCE_KEY, AGGREGATION_UNIT_KEY, INKED_FRACTION_KEY];

/** Legacy per-control keys read as scoring values (only the ones that parse). */
function loadLegacyScoring(): Record<string, OptionValue> | null {
  const s = storage();
  if (!s) return null;
  const out: Record<string, OptionValue> = {};
  const mb = s.getItem(MATCH_BONUS_KEY);
  if (mb === 'true' || mb === 'false') out.extraMatches = mb === 'true';
  const co = s.getItem(COINCIDENCE_KEY);
  if (co === 'off' || co === 'false') out.agreement = false;
  else if (co === 'weak' || co === 'true') Object.assign(out, { agreement: true, agreementKind: 'weak' });
  else if (co === 'strong') Object.assign(out, { agreement: true, agreementKind: 'strong' });
  const au = s.getItem(AGGREGATION_UNIT_KEY);
  if (au === 'carriers' || au === 'looks') out.countLooks = au === 'looks';
  // inkedFraction 'on' applied the config weight verbatim (registered 0 ⇒ no term), so only an
  // explicit 'off' is a real choice; 'on' carries no information beyond the config default.
  if (s.getItem(INKED_FRACTION_KEY) === 'off') out.visibleRuler = false;
  return Object.keys(out).length > 0 ? out : null;
}

/** The persisted scoring values (complete + sanitized), or null when nothing is stored. */
export function loadScoringValues(): ScoringValues | null {
  const s = storage();
  if (!s) return null;
  const raw = s.getItem(SCORING_KEY);
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return completeValues(parsed as Record<string, unknown>);
      }
    } catch {
      /* garbage ⇒ fall through to legacy / null */
    }
  }
  const legacy = loadLegacyScoring();
  return legacy ? completeValues(legacy) : null;
}

export function saveScoringValues(values: ScoringValues): void {
  const s = storage();
  if (!s) return;
  s.setItem(SCORING_KEY, JSON.stringify(overridesOf(sanitizeValues(values))));
  for (const k of LEGACY_SCORING_KEYS) s.removeItem(k); // migrated: the scoring key supersedes them
}

/** Remove the stored values AND any legacy keys (tests / "back to default"). */
export function clearScoringValues(): void {
  const s = storage();
  if (!s) return;
  s.removeItem(SCORING_KEY);
  for (const k of LEGACY_SCORING_KEYS) s.removeItem(k);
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

/** The panels the user has FOLDED UP (ui/fold.ts keys, e.g. 'data', 'score'), or [] if
 *  absent/garbage/unavailable. Garbage = anything but a JSON array of strings. */
export function loadFoldedPanels(): string[] {
  const raw = storage()?.getItem(FOLDED_KEY);
  if (raw === null || raw === undefined) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...new Set(v)] : [];
  } catch {
    return [];
  }
}

/** Record one panel's fold state (folded ⇒ in the set). */
export function saveFoldedPanel(key: string, folded: boolean): void {
  const set = new Set(loadFoldedPanels());
  if (folded) set.add(key);
  else set.delete(key);
  storage()?.setItem(FOLDED_KEY, JSON.stringify([...set]));
}
