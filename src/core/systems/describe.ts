// src/core/systems/describe.ts
//
// Plain-language statements of a system's parts, in the app's reading vocabulary (carrier labels:
// "length", "upper y", "fr·near dist", …). Used by the Systems tab cards and the census report.

import { config, type Config } from '../../config';
import { allCarriers } from '../measurements/registry';
import type { ConstantReading, Correspondence } from './system';
import type { Constraint } from './constraints';

const RELATION_NAME: Record<string, string> = { sales: 'values', order: 'label order' };
const STRENGTH_NAME: Record<string, string> = {
  ratio: 'proportional',
  int: 'evenly spaced',
  ord: 'in order',
};

function labelMap(cfg: Config): Map<string, string> {
  return new Map(allCarriers(cfg).map((c) => [c.id, c.label]));
}

/** An IDENTITY group: readings returning the same numbers ("length = upper y = |rise|"). */
export function readingNames(ids: readonly string[], cfg: Config = config): string {
  const labels = labelMap(cfg);
  return ids.map((id) => labels.get(id) ?? id).join(' = ');
}

/** A plain LIST of readings ("mid y, tilt, fr·far dist") — no identity implied. */
export function readingList(ids: readonly string[], cfg: Config = config): string {
  const labels = labelMap(cfg);
  return ids.map((id) => labels.get(id) ?? id).join(', ');
}

/** "values → length = upper y = |rise| (proportional)" / "label order → left x (in order, reversed)". */
export function describeCorrespondence(c: Correspondence, cfg: Config = config): string {
  const how = [STRENGTH_NAME[c.strength] ?? c.strength, c.direction < 0 ? 'reversed' : ''].filter(Boolean).join(', ');
  return `${RELATION_NAME[c.relation] ?? c.relation} → ${readingNames(c.readings, cfg)} (${how})`;
}

/** The constant's value in words: angles as physical directions, lengths in whole page units. */
function constantValue(c: ConstantReading, cfg: Config): string {
  if (c.value === undefined) return 'still';
  const car = allCarriers(cfg).find((x) => x.id === c.readings[0]);
  if (car?.unitClass === 'angle') {
    // axial (tilt) readings live on the doubled circle: physical slant = value / 2
    const rad = car.measurement.angleKind === 'axial' ? c.value / 2 : c.value;
    let deg = (rad * 180) / Math.PI;
    if (car.measurement.angleKind === 'axial') deg = ((deg % 180) + 180) % 180;
    if (car.measurement.angleKind === 'axial' && Math.abs(deg - 90) < 3) return 'vertical';
    if (car.measurement.angleKind === 'axial' && (deg < 3 || deg > 177)) return 'horizontal';
    return `${deg.toFixed(0)}°`;
  }
  // whole page units: the smooth selectors put a grounded baseline at ≈ −0.1, which is 0 to a reader
  const r = Math.round(c.value);
  return String(r === 0 ? 0 : r);
}

/** "lower y = |run| held at 0" / "tilt held vertical". */
export function describeConstant(c: ConstantReading, cfg: Config = config): string {
  const v = constantValue(c, cfg);
  const at = v === 'vertical' || v === 'horizontal' || v === 'still' ? v : `at ${v}`;
  return `${readingNames(c.readings, cfg)} held ${at}`;
}

const ROLE_PHRASE: Record<Constraint['role'], string> = {
  values: 'carries the values',
  'values-reversed': 'carries the values, reversed',
  order: 'carries label order',
  still: 'held still',
};

/** "length carries the values (scale free)" / "lower y held at 0" / "tilt held still". */
export function describeConstraint(k: Constraint, cfg: Config = config): string {
  if (k.role === 'still') return describeConstant(k.level === undefined ? { readings: [k.reading] } : { readings: [k.reading], value: k.level }, cfg);
  const name = readingNames([k.reading], cfg);
  if (k.role === 'order') return `${name} ${ROLE_PHRASE.order}`;
  return `${name} ${ROLE_PHRASE[k.role]} (${k.scale === undefined ? 'scale free' : `scale ${k.scale}`})`;
}
