// src/core/vision/reader.ts
//
// THE READER (visual-strategy model, stage 2; formal draft "Visual strategy model", §The reader).
// A strategy is a program over a few PRIMITIVE operations. The Reader executes them on a scene and
// keeps the reader's state:
//
//   • fixation — the attended location, and the mark under it;
//   • visual memory (VM) — marks placed on scene locations; locations only, no values; at most
//     config.vision.reader.markCap at once;
//   • working memory (WM) — a few named symbols (a count, a measured value, the query's k or Y);
//     at most config.vision.reader.wmCap at once.
//
// Every operation appends one STEP to the reader's log: what was done, where the eye is, the path
// or constructed line in use, the distractors inspected, the cost, and the VM and WM contents after
// it. The log is the single record of a run: the cost of a strategy is the sum of its steps' costs
// (nothing is charged anywhere else), and the Strategies tab replays the same log step by step. So
// what the visualizer shows is exactly what is charged.
//
// A step's cost is its operation's unit (config.vision.cost) plus cost.hold for each item held in
// WM while it runs (formal draft: "Hold — keep one item in WM across a step").
//
// Optional operations (config.vision.reader.ops; SWEEP is off by default, Gabriel 2026-12-28) are
// refused here, at the lowest layer, so no strategy can use one while it is switched off.

import { config, type Config } from '../../config';
import type { Pt } from '../figure';

export type Op = 'given' | 'inspect' | 'measure' | 'mark' | 'release' | 'compute' | 'construct' | 'count' | 'subitize' | 'sweep';

/** What the eye is moving along at a step. */
export type PathRef =
  | { readonly kind: 'alignment'; readonly id: number }
  | { readonly kind: 'ink'; readonly mark: number }
  /** A constructed line: through p along unit direction u (perpendicular to an axis, or a ray
   *  through the origin; formal draft §Allowed paths). */
  | { readonly kind: 'line'; readonly p: Pt; readonly u: Pt };

export type Phase = 'locate' | 'shift' | 'read';

export interface VMEntry {
  readonly id: string;
  readonly label: string;
  readonly p: Pt;
  readonly mark?: number;
}

export interface WMEntry {
  readonly name: string;
  readonly value: number | string;
}

export interface StepCost {
  /** The operation's own unit cost (for a count or sweep stop, including its distractors). */
  readonly op: number;
  /** cost.hold × the WM items held during the step. */
  readonly hold: number;
  readonly total: number;
}

export interface Step {
  readonly i: number;
  readonly op: Op;
  readonly phase: Phase;
  /** Plain words: what the reader does at this step. */
  readonly text: string;
  readonly fixation: Pt | null;
  readonly mark?: number;
  readonly path?: PathRef;
  /** Other marks inspected and rejected at this step (a sweep stop's crossing marks, …). */
  readonly distractors?: readonly number[];
  /** Items this step takes in at once (a subitized group). */
  readonly group?: readonly Pt[];
  readonly cost: StepCost;
  readonly vm: readonly VMEntry[];
  readonly wm: readonly WMEntry[];
}

/** A strategy broke a rule of the reader (an operation switched off, a memory over its cap). Such a
 *  program is not a strategy; the error says why. */
export class ReaderError extends Error {}

export interface StepOptions {
  readonly phase: Phase;
  readonly text: string;
  readonly at?: Pt | null;
  readonly mark?: number;
  readonly path?: PathRef;
  readonly distractors?: readonly number[];
  readonly group?: readonly Pt[];
  /** WM writes made by the step (applied after the hold charge: a value is held from the next
   *  step on). */
  readonly set?: Readonly<Record<string, number | string>>;
  /** WM items released by the step. */
  readonly drop?: readonly string[];
}

export type ReaderConfig = Config['vision']['reader'];
export type CostConfig = Config['vision']['cost'];

export class Reader {
  readonly steps: Step[] = [];
  private fix: Pt | null = null;
  private fixMark: number | undefined;
  private readonly vm = new Map<string, VMEntry>();
  private readonly wm = new Map<string, number | string>();
  readonly rc: ReaderConfig;
  readonly cc: CostConfig;

  constructor(cfg: Config = config) {
    this.rc = cfg.vision.reader;
    this.cc = cfg.vision.cost;
  }

  get fixation(): Pt | null {
    return this.fix;
  }
  get fixationMark(): number | undefined {
    return this.fixMark;
  }
  /** A WM item (undefined when not held). */
  held(name: string): number | string | undefined {
    return this.wm.get(name);
  }
  /** A VM mark (undefined when not placed). */
  vmMark(id: string): VMEntry | undefined {
    return this.vm.get(id);
  }
  allows(op: keyof ReaderConfig['ops']): boolean {
    return this.rc.ops[op];
  }

  /** The total cost: the sum of the steps' costs, and nothing else. */
  total(): number {
    let s = 0;
    for (const st of this.steps) s += st.cost.total;
    return s;
  }

  /** The cost split by operation (hold charges kept apart). */
  byOp(): Record<Op | 'hold', number> {
    const out = { given: 0, inspect: 0, measure: 0, mark: 0, release: 0, compute: 0, construct: 0, count: 0, subitize: 0, sweep: 0, hold: 0 };
    for (const st of this.steps) {
      out[st.op] += st.cost.op;
      out.hold += st.cost.hold;
    }
    return out;
  }

  /** The largest number of VM marks and WM items held at any step. */
  peaks(): { vm: number; wm: number } {
    let vm = 0;
    let wm = 0;
    for (const st of this.steps) {
      vm = Math.max(vm, st.vm.length);
      wm = Math.max(wm, st.wm.length);
    }
    return { vm, wm };
  }

  // ── the primitive operations ──

  /** The query is posed: its given (k or Y) enters working memory. Free: it starts the run. */
  given(o: StepOptions): void {
    this.emit('given', 0, o);
  }

  /** Attend to one candidate and test a predicate on it. */
  inspect(o: StepOptions): void {
    this.emit('inspect', this.cc.inspect, o);
  }

  /** Read one feature against the two-label scale (the value goes into WM via o.set). */
  measure(o: StepOptions): void {
    this.emit('measure', this.cc.measure, o);
  }

  /** Compare held quantities. */
  compute(o: StepOptions): void {
    this.emit('compute', this.cc.compute, o);
  }

  /** Imagine a constructed line (o.path must be a 'line'). */
  construct(o: StepOptions): void {
    if (o.path?.kind !== 'line') throw new ReaderError('a constructed line needs its line');
    this.emit('construct', this.cc.construct, o);
  }

  /** Place (or move) VM mark `id` at p. */
  mark(id: string, label: string, p: Pt, o: StepOptions & { readonly onMark?: number }): void {
    if (!this.vm.has(id) && this.vm.size >= this.rc.markCap)
      throw new ReaderError(`visual memory holds at most ${this.rc.markCap} marks`);
    const entry: VMEntry = o.onMark === undefined ? { id, label, p } : { id, label, p, mark: o.onMark };
    this.emit('mark', this.cc.mark, o, () => this.vm.set(id, entry));
  }

  /** Release VM mark `id` (free: letting go costs nothing). */
  release(id: string, o: StepOptions): void {
    this.emit('release', 0, o, () => this.vm.delete(id));
  }

  /** One step of a count along a path: move to the next item and add one. `distractors` are other
   *  marks that had to be inspected and passed over to reach it (each costs one inspection). */
  countStep(o: StepOptions): void {
    this.emit('count', this.cc.countStep + this.cc.inspect * (o.distractors?.length ?? 0), o);
  }

  /** Take in a small group of items standing alone at a glance. */
  subitize(count: number, o: StepOptions): void {
    const S = this.cc.subitize;
    if (count > S.limit) throw new ReaderError(`only ${S.limit} items can be taken in at a glance`);
    if (o.distractors?.length) throw new ReaderError('a subitized group must stand alone');
    this.emit('subitize', S.base + S.perItem * count, o);
  }

  /** One stop of a sweep: slide the constructed line to the next item and count it; the marks the
   *  line crosses there are distractors (formal draft §Sweeps: 1 + the marks crossing the line). */
  sweepStop(o: StepOptions): void {
    if (!this.rc.ops.sweep) throw new ReaderError('sweeps are switched off (config vision.reader.ops.sweep)');
    if (o.path?.kind !== 'line') throw new ReaderError('a sweep stop needs its sweep line');
    this.emit('sweep', this.cc.countStep + this.cc.inspect * (o.distractors?.length ?? 0), o);
  }

  private emit(op: Op, unit: number, o: StepOptions, vmChange?: () => void): void {
    const hold = this.cc.hold * this.wm.size;
    vmChange?.();
    for (const n of o.drop ?? []) {
      if (!this.wm.has(n)) throw new ReaderError(`working memory does not hold “${n}”`);
      this.wm.delete(n);
    }
    for (const [n, v] of Object.entries(o.set ?? {})) this.wm.set(n, v);
    if (this.wm.size > this.rc.wmCap) throw new ReaderError(`working memory holds at most ${this.rc.wmCap} items`);
    if (o.at !== undefined) {
      this.fix = o.at;
      this.fixMark = o.mark;
    }
    const step: Step = {
      i: this.steps.length,
      op,
      phase: o.phase,
      text: o.text,
      fixation: this.fix,
      ...(o.mark !== undefined ? { mark: o.mark } : {}),
      ...(o.path ? { path: o.path } : {}),
      ...(o.distractors?.length ? { distractors: [...o.distractors] } : {}),
      ...(o.group?.length ? { group: [...o.group] } : {}),
      cost: { op: unit, hold, total: unit + hold },
      vm: [...this.vm.values()],
      wm: [...this.wm.entries()].map(([name, value]) => ({ name, value })),
    };
    this.steps.push(step);
  }
}
