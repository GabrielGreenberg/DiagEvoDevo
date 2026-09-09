// src/persistence/idb.test.ts
//
// ADVERSARIAL tests for the IndexedDB gateway (idb.ts) against fake-indexeddb (a spec-faithful
// in-memory implementation; jsdom ships no IndexedDB). Targets, each trying to break a contract:
//   • idbFactory/openDb degrade to null — absent global, method-less shim, open() that throws;
//   • upgrade runs exactly once per version across reopens (schema stability);
//   • a THROWING upgrade aborts: openDb resolves null and no half-built schema survives;
//   • req rejects an `add` collision with a reachable 'ConstraintError' name (the dedup signal);
//   • txDone rejects on abort, and an aborted multi-store transaction wrote NOTHING (atomicity —
//     the archive's summary+body pairing depends on it).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { idbFactory, openDb, req, txDone } from './idb';

// A fresh factory per test = a fresh private database universe (no cross-test state).
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('idbFactory', () => {
  it('returns the working factory', () => {
    expect(idbFactory()).not.toBeNull();
  });

  it('returns null when indexedDB is absent', () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(idbFactory()).toBeNull();
  });

  it('returns null for a method-less shim (the jsdom-localStorage precedent)', () => {
    vi.stubGlobal('indexedDB', {});
    expect(idbFactory()).toBeNull();
  });
});

describe('openDb', () => {
  it('runs the upgrade exactly once across reopens at the same version', async () => {
    const upgrade = vi.fn((db: IDBDatabase) => {
      db.createObjectStore('a', { keyPath: 'id' });
    });
    const db1 = await openDb('t', 1, upgrade);
    expect(db1).not.toBeNull();
    expect(upgrade).toHaveBeenCalledTimes(1);
    db1!.close();
    const db2 = await openDb('t', 1, upgrade);
    expect(db2).not.toBeNull();
    expect(upgrade).toHaveBeenCalledTimes(1); // NOT re-run
    expect([...db2!.objectStoreNames]).toEqual(['a']);
    db2!.close();
  });

  it('resolves null when indexedDB is absent', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await openDb('t', 1, () => {})).toBeNull();
  });

  it('resolves null when open() throws', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('lockdown');
      },
    });
    expect(await openDb('t', 1, () => {})).toBeNull();
  });

  it('a THROWING upgrade resolves null and commits no half-built schema', async () => {
    const db1 = await openDb('t', 1, (db) => {
      db.createObjectStore('half', { keyPath: 'id' });
      throw new Error('upgrade exploded');
    });
    expect(db1).toBeNull();
    // Reopen at the same version: the aborted upgrade must not have committed, so the
    // upgrade callback runs again and starts from a store-less database.
    const seen: string[][] = [];
    const db2 = await openDb('t', 1, (db) => {
      seen.push([...db.objectStoreNames]);
      db.createObjectStore('whole', { keyPath: 'id' });
    });
    expect(db2).not.toBeNull();
    expect(seen).toEqual([[]]); // no 'half' leftover
    expect([...db2!.objectStoreNames]).toEqual(['whole']);
    db2!.close();
  });
});

describe('req / txDone', () => {
  async function freshDb(): Promise<IDBDatabase> {
    const db = await openDb('t', 1, (d) => {
      d.createObjectStore('a', { keyPath: 'id' });
      d.createObjectStore('b', { keyPath: 'id' });
    });
    expect(db).not.toBeNull();
    return db!;
  }

  it('req resolves a successful request with its result', async () => {
    const db = await freshDb();
    const tx = db.transaction(['a'], 'readwrite');
    await req(tx.objectStore('a').add({ id: 'x', v: 1 }));
    await txDone(tx);
    const tx2 = db.transaction(['a'], 'readonly');
    const got = await req<unknown>(tx2.objectStore('a').get('x'));
    expect(got).toEqual({ id: 'x', v: 1 });
    db.close();
  });

  it('req rejects an add collision with a reachable ConstraintError name', async () => {
    const db = await freshDb();
    const tx1 = db.transaction(['a'], 'readwrite');
    await req(tx1.objectStore('a').add({ id: 'dup' }));
    await txDone(tx1);
    const tx2 = db.transaction(['a'], 'readwrite');
    let name = '';
    try {
      await req(tx2.objectStore('a').add({ id: 'dup' }));
    } catch (e) {
      name = (e as DOMException).name;
    }
    expect(name).toBe('ConstraintError');
    await expect(txDone(tx2)).rejects.toBeTruthy(); // the failed request aborted its tx
    db.close();
  });

  it('an aborted transaction wrote NOTHING — the sibling store write rolls back too', async () => {
    const db = await freshDb();
    // Seed a colliding key in 'a' only.
    const seed = db.transaction(['a'], 'readwrite');
    await req(seed.objectStore('a').add({ id: 'k' }));
    await txDone(seed);
    // One tx: write the sibling 'b' FIRST, then collide in 'a' → whole tx aborts.
    const tx = db.transaction(['a', 'b'], 'readwrite');
    await req(tx.objectStore('b').add({ id: 'k', payload: 'must not survive' }));
    await expect(req(tx.objectStore('a').add({ id: 'k' }))).rejects.toBeTruthy();
    await expect(txDone(tx)).rejects.toBeTruthy();
    // The 'b' write must have rolled back with the abort.
    const check = db.transaction(['b'], 'readonly');
    expect(await req(check.objectStore('b').get('k'))).toBeUndefined();
    db.close();
  });

  it('txDone rejects on an explicit abort', async () => {
    const db = await freshDb();
    const tx = db.transaction(['a'], 'readwrite');
    const settled = txDone(tx);
    tx.abort();
    await expect(settled).rejects.toBeTruthy();
    db.close();
  });
});
