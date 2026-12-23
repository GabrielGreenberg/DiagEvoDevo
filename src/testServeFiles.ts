// src/testServeFiles.ts — vitest setup (vite.config.ts test.setupFiles).
//
// Under the jsdom environment Vite rewrites `new URL('./file', import.meta.url)` to a path on the
// page's origin (http://localhost:3000/src/…), as it would for the dev server — but a test has no
// server. Serve those requests from the project's files on disk, so code that fetches its own
// assets (persistence/databaseBundle.ts: the bundled database's scores) runs under test as in the
// browser. Other requests go to the real fetch untouched.

declare const process: { cwd(): string };

if (typeof window !== 'undefined' && typeof location !== 'undefined') {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
    if (url.origin !== location.origin) return realFetch(input, init);
    const fs = 'node:fs/promises';
    const { readFile } = (await import(/* @vite-ignore */ fs)) as { readFile(p: string): Promise<Uint8Array> };
    try {
      return new Response(new Uint8Array(await readFile(process.cwd() + decodeURIComponent(url.pathname))) as Uint8Array<ArrayBuffer>);
    } catch {
      return new Response(null, { status: 404, statusText: 'Not Found' });
    }
  };
}
