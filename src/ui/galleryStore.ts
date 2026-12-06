// src/ui/galleryStore.ts
//
// The app's ONE counterexample gallery: the repo's entries (core/gallery/entries.json, versioned
// and tested on `npm run check`) followed by the ones you saved (localStorage). The Sandbox adds to
// it; the Gallery tab shows and judges it. Changes persist and notify subscribers.

import { N_PARAMS } from '../config';
import { isGalleryEntry, type GalleryEntry } from '../core/gallery/gallery';
import repoEntries from '../core/gallery/entries.json';
import { loadUserGallery, saveUserGallery } from '../persistence/gallery';

export interface GalleryStore {
  all(): readonly GalleryEntry[];
  isUser(id: string): boolean;
  add(e: GalleryEntry): void;
  remove(id: string): void;
  /** Your entries only (what Export writes). */
  user(): readonly GalleryEntry[];
  subscribe(fn: () => void): () => void;
}

export const REPO_GALLERY: readonly GalleryEntry[] = (repoEntries as unknown[]).filter((e): e is GalleryEntry => isGalleryEntry(e, N_PARAMS));

export function createGalleryStore(): GalleryStore {
  let mine = loadUserGallery().filter((e) => !REPO_GALLERY.some((r) => r.id === e.id));
  const subs = new Set<() => void>();
  const changed = (): void => {
    saveUserGallery(mine);
    for (const f of subs) f();
  };
  return {
    all: () => [...REPO_GALLERY, ...mine],
    isUser: (id) => mine.some((e) => e.id === id),
    add(e) {
      mine = [...mine.filter((x) => x.id !== e.id), e];
      changed();
    },
    remove(id) {
      mine = mine.filter((e) => e.id !== id);
      changed();
    },
    user: () => mine,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
