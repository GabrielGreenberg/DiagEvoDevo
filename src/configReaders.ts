// src/configReaders.ts
//
// DEFENSIVE CONFIG-SNAPSHOT READERS — the single vocabulary for asking "what objective did this
// cfg actually run?" of any Config, live or persisted. Moved verbatim from src/ui/app.ts
// (2026-08-05, run-library pass) because the archive's capture/migration needs the same answers
// as the score panel: facets extracted here can never drift from what the panels display.
// Each reader documents the stale-snapshot population it repairs (or deliberately refuses to).

import { config, type Config } from './config';
import type {
  AggregationUnitSetting,
  CoincidenceSetting,
  InkedFractionSetting,
  OptimizerSetting,
} from './persistence/prefs';

/** The optimizer a cfg names. Defensive: snapshots persisted before sessionCfg stamped the live
 *  optimizer choice (run-library pass, 2026-08-05) carry the config DEFAULT — for those this
 *  reader reports what the snapshot says, which is the best available record; anything
 *  unrecognized reads as 'multistart', the certified default. */
export function optimizerOf(cfg: Config | undefined): OptimizerSetting {
  return cfg?.optimizer === 'basinhop' ? 'basinhop' : 'multistart';
}

/** The coincidence weight a breakdown was scored under (display: the bonus row's "w"). Defensive:
 *  stale persisted configSnapshots predate the bonuses block. */
export function coinWeightOf(cfg: Config | undefined): number {
  return cfg?.bonuses?.coincidence?.weight ?? 0;
}

/** The coincidence mode a breakdown was scored under (display: the bonus row's "(weak/strong)").
 *  Defensive: snapshots persisted before the mode knob read as 'weak' — the only formula then. */
export function coinModeOf(cfg: Config | undefined): 'weak' | 'strong' {
  return cfg?.bonuses?.coincidence?.mode ?? 'weak';
}

/** The LIVE session cfg read back as a selector setting (the panel never lies about the running
 *  objective): weight 0 ⇒ 'off' — whatever the mode says — else the snapshotted mode. */
export function coinSettingOf(cfg: Config | undefined): CoincidenceSetting {
  return coinWeightOf(cfg) === 0 ? 'off' : coinModeOf(cfg);
}

/** The aggregation unit a cfg CARRIES, as a selector setting (the selector's live readback).
 *  Defensive: stale persisted configSnapshots predate the unit knob and read as 'carriers' — the
 *  certified objective they actually ran. */
export function unitSettingOf(cfg: Config | undefined): AggregationUnitSetting {
  return cfg?.aggregation?.unit === 'looks' ? 'looks' : 'carriers';
}

/** The aggregation unit a breakdown was EFFECTIVELY scored under (display: the score panel's
 *  "(looks)" naming). STRICT MIRROR of the core's branch read (score.ts:
 *  `cfg.aggregation.unit === 'looks' && cfg.aggregation.matchBonus` — a MISSING matchBonus is
 *  falsy there, i.e. the documented no-op branch ⇒ carriers), deliberately NOT a `?? true`
 *  repaired default: the panel names what the CORE computes from this cfg, never a guess. A
 *  defaulted-true read rendered "(looks)" around certified-carriers numbers for a hand-edited/
 *  partial snapshot {aggregation:{unit:'looks'}} with no matchBonus key, reachable via the
 *  "Load file…" import (lie-seam, verification pass 2026-07-21, scratch/verify_look_ui.test.ts
 *  spec (9)). Mirroring is honest for EVERY population: app-generated saves always write
 *  matchBonus, and genuinely stale (pre-look) snapshots lack `unit` and read 'carriers' either
 *  way (the unitSettingOf defense). */
export function unitOf(cfg: Config | undefined): AggregationUnitSetting {
  return unitSettingOf(cfg) === 'looks' && cfg?.aggregation?.matchBonus ? 'looks' : 'carriers';
}

/** The matchBonus a breakdown was scored under (display: the carriers-branch aggregate tooltip
 *  names the running FORM — mean-form LSE vs the best-only softmax mean; the default rendering is
 *  byte-identical). Defensive: snapshots persisted before the matchBonus knob read as true — the
 *  mean-form LSE was the ONLY aggregation then (the coinModeOf 'weak' precedent). NOTE this is a
 *  different question from unitOf's strict core-mirror above: unitOf decides whether the LOOKS
 *  branch ran (where a missing key must read as the core's falsy no-op), while this reader names
 *  the carriers-branch formula a HISTORICAL breakdown was produced by. */
export function matchBonusOf(cfg: Config | undefined): boolean {
  return cfg?.aggregation?.matchBonus ?? true;
}

/** The looks residue a breakdown was scored under (display: the looks-mode aggregate tooltip).
 *  Defensive: stale snapshots predate aggregation.looks and read as 1 — the identity residue of
 *  the certified default (r = 1 keeps the plain mean-form LSE). */
export function looksResidueOf(cfg: Config | undefined): number {
  return cfg?.aggregation?.looks?.residue ?? 1;
}

/** The inked-fraction weight a breakdown was scored under (display: the bonus row's "w").
 *  Defensive: stale snapshots predate bonuses.inkedFraction and read as 0 — no term. */
export function inkWeightOf(cfg: Config | undefined): number {
  return cfg?.bonuses?.inkedFraction?.weight ?? 0;
}

/** The weight the inked-fraction setting composes into a session cfg: 'on' applies the config
 *  weight VERBATIM ('the user edits the math in config' — 0 while the term is registered-off),
 *  'off' forces 0 (the coincidence off-chip precedent; the core skips the term entirely). */
export const inkWeightFor = (s: InkedFractionSetting): number =>
  s === 'off' ? 0 : config.bonuses.inkedFraction.weight;

/** The LIVE session cfg read back as an inked-fraction selector setting (the panel never lies
 *  about the running objective). The live setting is whichever selector position produces the
 *  session's actual weight — while the term is registered at config weight 0 BOTH positions do
 *  ('on' applies the 0 verbatim), so the pending setting reads as live and no vacuous "pending —
 *  applies on Reset" mark can show (nothing would apply). */
export function inkSettingOf(cfg: Config | undefined, pending: InkedFractionSetting): InkedFractionSetting {
  const w = inkWeightOf(cfg);
  if (inkWeightFor(pending) === w) return pending;
  return w === 0 ? 'off' : 'on';
}
