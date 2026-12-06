// src/persistence/gallery.ts
//
// Counterexamples you saved from the Sandbox ("Save to gallery"), persisted to localStorage. The
// repo's own gallery (core/gallery/entries.json) is read-only here: export yours from the Gallery
// tab and merge the file into the repo to make a claim part of `npm run check`.

import { N_PARAMS } from '../config';
import { isGalleryEntry, type GalleryEntry } from '../core/gallery/gallery';
import { storage } from './storage';

const KEY = 'diagram-evolver:gallery';

export function loadUserGallery(): GalleryEntry[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((e): e is GalleryEntry => isGalleryEntry(e, N_PARAMS)) : [];
  } catch {
    return [];
  }
}

export function saveUserGallery(entries: readonly GalleryEntry[]): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* quota or privacy mode: the gallery just isn't persisted */
  }
}
