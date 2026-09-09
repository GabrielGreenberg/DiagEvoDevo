// src/persistence/idb.ts
//
// The single guarded gateway to IndexedDB plus a thin promise vocabulary over its event-based
// API — the storage.ts sibling for the archive (store.ts/prefs.ts stay on localStorage: small
// scalar prefs don't warrant a database; the run archive outgrows the ~5MB quota and needs
// structured-clone storage of Float64Array figures). Same philosophy as storage(): environments
// without a working IndexedDB (jsdom, private modes, lockdown) degrade to null and the caller
// falls back — persistence must never throw the app down.
//
// No retry, no schema management beyond the upgrade callback, no library: the archive needs
// exactly open / request→promise / transaction-settled, so that is the whole surface.

/** The IDBFactory, or null when IndexedDB is unusable here (missing or a method-less shim). */
export function idbFactory(): IDBFactory | null {
  try {
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function') {
      return indexedDB;
    }
    return null;
  } catch {
    return null;
  }
}

/** Open (creating/upgrading via `upgrade`) a database; resolves null on ANY failure — no
 *  IndexedDB, open() throwing, versionchange blocked by another tab, or an upgrade callback that
 *  throws (the upgrade transaction is aborted so a half-built schema is never committed). */
export function openDb(
  name: string,
  version: number,
  upgrade: (db: IDBDatabase) => void,
): Promise<IDBDatabase | null> {
  const f = idbFactory();
  if (!f) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const r = f.open(name, version);
      r.onupgradeneeded = () => {
        try {
          upgrade(r.result);
        } catch {
          try {
            r.transaction?.abort(); // roll the schema back; onerror then resolves null
          } catch {
            /* already aborting */
          }
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** An IDBRequest as a promise. Rejects with the request's DOMException (e.g. name
 *  'ConstraintError' for an `add` key collision — the archive's dedup signal), so callers can
 *  branch on error.name. NOTE a rejected request aborts its transaction by default (the platform
 *  contract); the archive relies on that to keep multi-store writes atomic. */
export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

/** A transaction's settlement as a promise: resolves on complete, rejects on error OR abort —
 *  an aborted transaction wrote NOTHING (all-or-nothing is the property the archive's
 *  summary+body pair depends on). */
export function txDone(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error ?? new Error('IndexedDB transaction failed'));
    t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
  });
}
