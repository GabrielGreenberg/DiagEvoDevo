// src/core/systems/builtins.ts
//
// The BUILT-IN systems: one per figure recipe (core/recipes.ts). Each realizes EXACTLY through its
// recipe; its correspondences/constants are READ OFF the recipe's figure on the reference dataset
// by the same extractor that will read evolved figures — so a built-in is described in exactly the
// vocabulary an extracted system will be, and the description can never disagree with the score.
// Descriptions are computed lazily under the base config and cached.

import { config } from '../../config';
import { seedToDataSet } from '../data';
import { RECIPES, type Recipe } from '../recipes';
import { extractParts } from './extract';
import type { RepSystem } from './system';

function fromRecipe(r: Recipe): RepSystem {
  let parts: ReturnType<typeof extractParts> | null = null;
  const get = (): ReturnType<typeof extractParts> =>
    (parts ??= extractParts(r.build(seedToDataSet(config.seeds.data), config), seedToDataSet(config.seeds.data), config));
  return {
    id: r.id,
    name: r.label,
    note: r.note,
    source: { kind: 'builtin', recipe: r.id },
    get correspondences() {
      return get().correspondences;
    },
    get constants() {
      return get().constants;
    },
    get free() {
      return get().free;
    },
    realize: (data, cfg) => r.build(data, cfg),
  };
}

export const BUILTIN_SYSTEMS: readonly RepSystem[] = RECIPES.map(fromRecipe);

export function getSystem(id: string): RepSystem | undefined {
  return BUILTIN_SYSTEMS.find((s) => s.id === id);
}
