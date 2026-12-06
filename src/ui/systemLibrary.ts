// src/ui/systemLibrary.ts
//
// The app's ONE system library: the built-in systems plus the user's saved definitions, shared by
// the Systems tab (cards, census), the Sandbox and the Competition tab (Add to Systems). Changes
// persist and notify subscribers, so a system added anywhere appears everywhere at once.

import { BUILTIN_SYSTEMS } from '../core/systems/builtins';
import { systemFromDefinition, type SystemDefinition } from '../core/systems/define';
import type { RepSystem } from '../core/systems/system';
import { loadUserSystems, saveUserSystems } from '../persistence/systems';

export interface SystemLibrary {
  /** Built-ins first, then the user's systems in the order they were added. */
  all(): readonly RepSystem[];
  isUser(id: string): boolean;
  add(def: SystemDefinition): void;
  remove(id: string): void;
  subscribe(fn: () => void): () => void;
}

export function createSystemLibrary(): SystemLibrary {
  let defs = loadUserSystems();
  let live: RepSystem[] = defs.map(systemFromDefinition);
  const subs = new Set<() => void>();
  const changed = (): void => {
    live = defs.map(systemFromDefinition);
    saveUserSystems(defs);
    for (const f of subs) f();
  };
  return {
    all: () => [...BUILTIN_SYSTEMS, ...live],
    isUser: (id) => defs.some((d) => d.id === id),
    add(def) {
      defs = [...defs.filter((d) => d.id !== def.id), def];
      changed();
    },
    remove(id) {
      defs = defs.filter((d) => d.id !== id);
      changed();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
