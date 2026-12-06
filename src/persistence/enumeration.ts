// src/persistence/enumeration.ts
//
// The last enumeration run in the browser ("Every complete system" on the Systems tab), persisted to
// localStorage so it survives a reload, plus the guard that also validates the BUNDLED full run
// (src/core/systems/enumerated.json, made by `npm run enumerate`). One report is kept: a run for a
// different set of readings replaces it. Malformed data loads as nothing.

import { N_PARAMS } from '../config';
import type { EnumerationReport, FoundSystem, Role } from '../core/systems/enumerate';
import { storage } from './storage';

const KEY = 'diagram-evolver:enumeration';
const ROLES: readonly Role[] = ['still', 'order', 'values', 'values-reversed'];

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const strs = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

function isFound(x: unknown): x is FoundSystem {
  const f = x as FoundSystem;
  return (
    !!f &&
    typeof f.key === 'string' &&
    typeof f.label === 'string' &&
    !!f.spec &&
    strs(f.spec.readings) &&
    Array.isArray(f.spec.roles) &&
    f.spec.roles.length === f.spec.readings.length &&
    f.spec.roles.every((r) => ROLES.includes(r)) &&
    finite(f.template) &&
    Array.isArray(f.figure) &&
    f.figure.length === N_PARAMS &&
    f.figure.every(finite) &&
    finite(f.total) &&
    finite(f.specs)
  );
}

export function isEnumerationReport(x: unknown): x is EnumerationReport {
  const r = x as EnumerationReport;
  return (
    !!r &&
    finite(r.dataSeed) &&
    strs(r.readings) &&
    finite(r.specCount) &&
    finite(r.specsTried) &&
    finite(r.feasible) &&
    Array.isArray(r.systems) &&
    r.systems.every(isFound)
  );
}

export function loadEnumeration(): EnumerationReport | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = JSON.parse(s.getItem(KEY) ?? 'null') as unknown;
    return isEnumerationReport(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveEnumeration(rep: EnumerationReport): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify(rep));
  } catch {
    /* quota or privacy mode: the run just isn't persisted */
  }
}
