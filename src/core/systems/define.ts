// src/core/systems/define.ts
//
// DEFINE A SYSTEM FROM A FIGURE (design doc build step 4; user framing 2026-12-04). Any figure —
// an evolved competitor, a Sandbox construction, the Evolve result — can be turned into a
// representational system: its parts are read off by the shared extractor, refined by the solver
// (which "free" readings are really ENTAILED by the system and so never free variation), and
// frozen into a DEFINITION: a plain, persistable object. The definition realizes for any dataset
// through the general solver with the source figure as its template, so an extracted system enters
// the census on exactly the same footing as a built-in one.
//
// A definition's parts are fixed at the moment it is made (a system is a definition, not a
// re-reading): changing the scoring setup later does not silently change what a saved system says.

import type { Config } from '../../config';
import { N_PARAMS } from '../../config';
import type { DataSet } from '../data';
import { inFigureSpace, type Figure } from '../figure';
import { extractParts } from './extract';
import { idealize } from './idealize';
import type { ConstantReading, Correspondence, RepSystem } from './system';
import { describeCorrespondence } from './describe';

export interface SystemParts {
  correspondences: Correspondence[];
  constants: ConstantReading[];
  /** Genuinely free readings (varying, carrying nothing, NOT forced by the system). */
  free: string[];
  /** Readings that vary only because the system makes them (e.g. a bar's midpoint height). */
  entailed: string[];
}

export interface SystemDefinition {
  id: string;
  name: string;
  note: string;
  /** The template the system is drawn from (its source figure). */
  figure: number[];
  dataSeed: number;
  parts: SystemParts;
  createdAt: number;
}

/** Read and refine a figure's system: extractor parts, with entailed readings split off `free`. */
export function refineParts(figure: Figure, data: DataSet, cfg: Config): SystemParts & { idealized: Figure } {
  const p = extractParts(figure, data, cfg);
  const res = idealize(p, data, cfg, figure);
  const ent = new Set(res.entailed);
  return {
    correspondences: p.correspondences,
    constants: p.constants,
    free: p.free.filter((id) => !ent.has(id)),
    entailed: p.free.filter((id) => ent.has(id)),
    idealized: res.figure,
  };
}

/** A stable key for "the same system": which readings carry which relation, which way round, and
 *  which are held still. Strength and fitted scale are left out — they are how WELL a token holds
 *  its system, not which system it is. */
export function systemKey(parts: Pick<SystemParts, 'correspondences' | 'constants'>): string {
  const corr = parts.correspondences
    .flatMap((k) => k.readings.map((id) => `${k.relation}${k.direction < 0 ? '-' : '+'}${id}`))
    .sort();
  const cons = parts.constants.flatMap((k) => k.readings).sort();
  return `${corr.join(',')}|${cons.join(',')}`;
}

/** Short label: the lead correspondence per relation ("values → length · label order → left x"). */
export function systemLabel(parts: Pick<SystemParts, 'correspondences'>, cfg: Config): string {
  const lead = (['sales', 'order'] as const)
    .map((r) => parts.correspondences.find((k) => k.relation === r))
    .filter((k): k is Correspondence => !!k)
    .map((k) => describeCorrespondence({ ...k, readings: k.readings.slice(0, 1) }, cfg).replace(/ \(.*\)$/, ''));
  return lead.length ? lead.join(' · ') : 'no correspondence';
}

export function defineSystem(
  figure: Figure,
  data: DataSet,
  cfg: Config,
  name: string,
  note = '',
  now = Date.now(),
): SystemDefinition {
  if (figure.length !== N_PARAMS) throw new Error(`defineSystem: figure has ${figure.length} coordinates`);
  const { idealized: _drop, ...parts } = refineParts(figure, data, cfg);
  void _drop;
  return {
    id: `user-${now.toString(36)}-${Math.abs(hash(Array.from(figure).join(','))).toString(36)}`,
    name: name.trim() || systemLabel(parts, cfg),
    note,
    figure: Array.from(figure),
    dataSeed: data.seed,
    parts,
    createdAt: now,
  };
}

function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
}

/** The live system a definition stands for: realizes through the solver from its template. */
export function systemFromDefinition(def: SystemDefinition): RepSystem {
  const template = Float64Array.from(def.figure);
  return {
    id: def.id,
    name: def.name,
    note: def.note,
    source: { kind: 'extracted', figure: def.figure, dataSeed: def.dataSeed, note: def.note },
    correspondences: def.parts.correspondences,
    constants: def.parts.constants,
    free: def.parts.free,
    entailed: def.parts.entailed,
    realize: (data, cfg) => realizeInSpace(def.parts, data, cfg, template),
  };
}

/**
 * Draw `parts` for `data` by the solver from `template`, inside the figure space where it can be.
 * The solver finishes near where it starts, and a reading that is blind to sign (a near distance,
 * a length) lets it land on the mirror side for some data: the flopped bar chart (values → near
 * distance) drew its bars at y = −value on two datasets and was banned from the database
 * (2026-12-16). When the figure space bans negative coordinates and the drawing has some, the
 * solver is run again from that drawing reflected into the allowed quadrant (every coordinate
 * |·|); the reflected drawing is kept if it lies inside. A drawing already inside is unchanged.
 */
export function realizeInSpace(parts: SystemParts, data: DataSet, cfg: Config, template: Figure): Figure {
  const fig = idealize(parts, data, cfg, template).figure;
  if (!cfg.figureSpace?.nonNegative || inFigureSpace(fig, cfg)) return fig;
  const again = idealize(parts, data, cfg, fig.map(Math.abs)).figure;
  return inFigureSpace(again, cfg) ? again : fig;
}
