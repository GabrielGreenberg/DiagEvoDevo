// src/core/systems/builtins.ts
//
// The BUILT-IN systems: one per figure recipe (core/recipes.ts). Each realizes EXACTLY through its
// recipe; its correspondences/constants are READ OFF the recipe's figure on the reference dataset
// by the same extractor (and solver refinement) that reads evolved figures — so a built-in is described in exactly the
// vocabulary an extracted system will be, and the description can never disagree with the score.
// Descriptions are computed lazily under the base config and cached.

import { config } from '../../config';
import { seedToDataSet } from '../data';
import { RECIPES, type Recipe } from '../recipes';
import { refineParts, type SystemParts } from './define';
import type { RepSystem } from './system';

function fromRecipe(r: Recipe): RepSystem {
  let parts: SystemParts | null = null;
  const get = (): SystemParts => {
    if (!parts) {
      const d = seedToDataSet(config.seeds.data);
      const { idealized: _drop, ...p } = refineParts(r.build(d, config), d, config);
      void _drop;
      parts = p;
    }
    return parts;
  };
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
    get entailed() {
      return get().entailed;
    },
    realize: (data, cfg) => r.build(data, cfg),
  };
}

export const BUILTIN_SYSTEMS: readonly RepSystem[] = RECIPES.map(fromRecipe);

export function getSystem(id: string): RepSystem | undefined {
  return BUILTIN_SYSTEMS.find((s) => s.id === id);
}
