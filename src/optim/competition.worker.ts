// src/optim/competition.worker.ts
//
// One Web Worker of the Competition pool: runs ONE competitor at a time through the shared
// generator (./competition.ts), posting progress updates, and yields to its message queue between
// slices so a "stop" arrives promptly. The main thread owns scheduling and the TopN keeper.

import { competitorSteps, type CompetitorJob, type CompetitorUpdate } from './competition';

type InMsg = { type: 'run'; job: CompetitorJob; every: number } | { type: 'stop' };
export type OutMsg = { type: 'update'; update: CompetitorUpdate } | { type: 'done'; update: CompetitorUpdate };

let stopped = false;

const post = (m: OutMsg): void => (self as unknown as { postMessage(m: OutMsg): void }).postMessage(m);

self.onmessage = (ev: MessageEvent<InMsg>): void => {
  const msg = ev.data;
  if (msg.type === 'stop') {
    stopped = true;
    return;
  }
  stopped = false;
  const it = competitorSteps(msg.job, msg.every);
  const slice = (): void => {
    if (stopped) return;
    const t0 = Date.now();
    for (;;) {
      const r = it.next();
      if (r.done) {
        post({ type: 'done', update: r.value });
        return;
      }
      post({ type: 'update', update: r.value });
      if (Date.now() - t0 > 200) break;
    }
    setTimeout(slice, 0);
  };
  slice();
};
