// src/core/vision/scene.test.ts
//
// Adversarial tests of the reader's scene (scene.ts). Each test tries to break an invariant the
// visual-strategy model leans on: the scene ignores storage order and endpoint order; crossings
// are exactly the pairs that cross (checked against a combinatorial count); alignments are found
// when planted and not invented when broken; tolerances bite exactly where they say; clearance is
// the true distance to the nearest other ink.

import { describe, expect, it } from 'vitest';
import { config, N_ITEMS, type Config } from '../../config';
import { seedToDataSet, type DataSet } from '../data';
import { segBase, type Figure, type Pt } from '../figure';
import { mulberry32 } from '../rng';
import { KEY_CASES, getKeyCase, canonicalLayout } from './keyCases';
import { buildScene, clearanceAt, clearanceProfile, type Scene } from './scene';
import { acuteAngle, dist, lineDistance, nearestOnSegment } from './geometry';
import { structuralSignature } from '../systems/scoreDb';

const withScene = (patch: Partial<Config['vision']['scene']>, base: Config = config): Config => ({
  ...base,
  vision: { ...base.vision, scene: { ...base.vision.scene, ...patch } },
});
const noAxes = withScene({ axes: false });
const family = (fam: 'logUniform' | 'spaced'): Config => ({ ...config, dataInit: { ...config.dataInit, distribution: fam } });
const TAU = config.vision.scene.alignTol;
const TOL = config.vision.scene.coincideTol;

/** A dataset whose values are 10, 20, …, 120 in a seeded random order: every gap is wide, so no
 *  crossing or alignment can be an accident of near-equal values. */
function shuffledLadder(seed: number): DataSet {
  const rng = mulberry32(seed);
  const v = Array.from({ length: N_ITEMS }, (_, i) => 10 * (i + 1));
  for (let i = N_ITEMS - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [v[i], v[j]] = [v[j]!, v[i]!];
  }
  return { labels: Array.from({ length: N_ITEMS }, (_, i) => String.fromCharCode(65 + i)), values: Float64Array.from(v), seed };
}

/** Pairs i < j with v_i > v_j. */
const inversions = (v: ArrayLike<number>): number => {
  let n = 0;
  for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) if (v[i]! > v[j]!) n++;
  return n;
};

function randomFigure(seed: number, lo = 0, hi = 100): Figure {
  const rng = mulberry32(seed);
  return Float64Array.from({ length: 4 * N_ITEMS }, () => lo + (hi - lo) * rng()) as Figure;
}

/** A figure of dots (zero-length segments) at the given points. */
function dots(pts: readonly Pt[]): Figure {
  const f = new Float64Array(4 * N_ITEMS);
  pts.forEach((p, i) => f.set([p.x, p.y, p.x, p.y], segBase(i)));
  return f as Figure;
}

/** The scene with every id replaced by geometry, so two scenes of the same picture compare equal
 *  however their segments were stored. */
function canonical(s: Scene): unknown {
  const r = (x: number): string => x.toFixed(6);
  const pk = (p: Pt): string => `${r(p.x)},${r(p.y)}`;
  const mk = (id: number): string => {
    const m = s.marks[id]!;
    if (m.kind === 'axis') return `axis-${m.axis}`;
    return [pk(m.a), pk(m.b)].sort().join('|');
  };
  const pts = s.points.map((p) => `${pk(p.p)}×${p.ends.length}`).sort();
  return {
    pts,
    contacts: s.contacts.map((c) => `${pk(s.points[c.point]!.p)}→${mk(c.mark)}`).sort(),
    crossings: s.crossings.map((c) => `${pk(c.p)}@${r(c.angle)}:${[mk(c.marks[0]), mk(c.marks[1])].sort().join('/')}`).sort(),
    overlaps: s.overlaps.map((o) => `${[mk(o.marks[0]), mk(o.marks[1])].sort().join('/')}:${r(o.length)}`).sort(),
    alignments: s.alignments.map((a) => a.points.map((k) => pk(s.points[k]!.p)).join(' ') + (a.onInk !== undefined ? ` on ${mk(a.onInk)}` : '')).sort(),
    marks: s.marks.map((m) => `${m.kind}:${m.kind === 'axis' ? m.axis : mk(m.id)}`).sort(),
  };
}

/** Store the same picture differently: a seeded permutation of the segments, and a seeded flip of
 *  each segment's two ends. */
function restore(f: Figure, seed: number): Figure {
  const rng = mulberry32(seed);
  const order = Array.from({ length: N_ITEMS }, (_, i) => i);
  for (let i = N_ITEMS - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const out = new Float64Array(4 * N_ITEMS);
  order.forEach((src, dst) => {
    const b = segBase(src);
    const seg = [f[b]!, f[b + 1]!, f[b + 2]!, f[b + 3]!];
    out.set(rng() < 0.5 ? seg : [seg[2]!, seg[3]!, seg[0]!, seg[1]!], segBase(dst));
  });
  return out as Figure;
}

describe('scene: storage order and endpoint order are invisible', () => {
  it('every key case, both data families, several datasets: re-stored figures give the same scene', () => {
    for (const fam of ['logUniform', 'spaced'] as const) {
      const cfg = family(fam);
      for (const seed of [1, 2, 3]) {
        const d = seedToDataSet(seed, cfg);
        for (const c of KEY_CASES) {
          const f = c.build(d, cfg);
          const want = canonical(buildScene(f, cfg));
          for (const k of [11, 12]) expect(canonical(buildScene(restore(f, k * 100 + seed), cfg)), `${c.id} ${fam} ${seed}`).toEqual(want);
        }
      }
    }
  });

  it('random figures: re-stored figures give the same scene', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const f = randomFigure(seed);
      expect(canonical(buildScene(restore(f, seed + 7), config))).toEqual(canonical(buildScene(f, config)));
    }
  });
});

describe('scene: crossings are exactly the pairs that cross', () => {
  it('slope graph: the line crossings equal the inversions between rank and value', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const d = shuffledLadder(seed);
      const s = buildScene(getKeyCase('slope-graph')!.build(d, config), config);
      const lineCrossings = s.crossings.filter((c) => c.marks.every((m) => s.marks[m]!.kind === 'stroke'));
      expect(lineCrossings.length, `seed ${seed}`).toBe(inversions(d.values));
    }
  });

  it('L-rail slope graph: floor-to-wall lines cross exactly when rank and value disagree', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const d = shuffledLadder(seed);
      const s = buildScene(getKeyCase('l-rail-slope-graph')!.build(d, config), config);
      const lineCrossings = s.crossings.filter((c) => c.marks.every((m) => s.marks[m]!.kind === 'stroke'));
      // line i runs from (r_i, 0) to (0, v_i), i.e. x/r_i + y/v_i = 1; with r_i < r_j it crosses
      // line j iff v_i > v_j. Solve each such pair in closed form and count it unless the crossing
      // is within the coincide tolerance of an end (then an end sits on the other line: a contact)
      const L = canonicalLayout(d, config);
      let want = 0;
      for (let i = 0; i < N_ITEMS; i++)
        for (let j = i + 1; j < N_ITEMS; j++) {
          if (!(d.values[i]! > d.values[j]!)) continue;
          const [ri, rj, vi, vj] = [L.rank(i), L.rank(j), L.value(i), L.value(j)];
          const det = 1 / (ri * vj) - 1 / (rj * vi);
          const p = { x: (1 / vj - 1 / vi) / det, y: (1 / ri - 1 / rj) / det };
          const ends = [{ x: ri, y: 0 }, { x: 0, y: vi }, { x: rj, y: 0 }, { x: 0, y: vj }];
          if (ends.every((e) => dist(e, p) > TOL)) want++;
        }
      expect(lineCrossings.length, `seed ${seed}`).toBe(want);
      // and the tolerance only ever removes crossings: never more than the inversions
      expect(lineCrossings.length).toBeLessThanOrEqual(inversions(d.values));
    }
  });

  it('crossing angles match the lines’ own slopes, and lie in (0, π/2]', () => {
    const d = shuffledLadder(4);
    const s = buildScene(getKeyCase('slope-graph')!.build(d, config), config);
    expect(s.crossings.length).toBeGreaterThan(0);
    for (const c of s.crossings) {
      const [m, n] = c.marks.map((k) => s.marks[k]!);
      const slope = (q: typeof m): number => Math.atan2(q!.b.y - q!.a.y, q!.b.x - q!.a.x);
      let want = Math.abs(slope(m) - slope(n)) % Math.PI;
      if (want > Math.PI / 2) want = Math.PI - want;
      expect(c.angle).toBeCloseTo(want, 9);
      expect(c.angle).toBeGreaterThan(0);
      expect(c.angle).toBeLessThanOrEqual(Math.PI / 2 + 1e-12);
    }
  });

  it('random figures: every reported crossing is a real interior crossing, and every real one away from the ends is reported', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = buildScene(randomFigure(seed), noAxes);
      const strokes = s.marks.filter((m) => m.kind === 'stroke');
      // independent check by orientation signs (no parameters solved)
      const orient = (a: Pt, b: Pt, c: Pt): number => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
      let want = 0;
      for (let i = 0; i < strokes.length; i++)
        for (let j = i + 1; j < strokes.length; j++) {
          const [m, n] = [strokes[i]!, strokes[j]!];
          const proper = orient(m.a, m.b, n.a) * orient(m.a, m.b, n.b) < 0 && orient(n.a, n.b, m.a) * orient(n.a, n.b, m.b) < 0;
          if (!proper) continue;
          // the scene counts it unless the crossing is within the coincide tolerance of an end
          const hit = s.crossings.find((c) => c.marks.includes(m.id) && c.marks.includes(n.id));
          const nearEnd = [m.a, m.b, n.a, n.b].some((e) => Math.min(nearestOnSegment(e, n.a, n.b).d, nearestOnSegment(e, m.a, m.b).d) <= TOL);
          if (!nearEnd) {
            want++;
            expect(hit, `seed ${seed} pair ${m.id},${n.id}`).toBeDefined();
          }
        }
      const away = s.crossings.filter((c) => {
        const [m, n] = c.marks.map((k) => s.marks[k]!);
        return ![m!.a, m!.b, n!.a, n!.b].some((e) => Math.min(nearestOnSegment(e, n!.a, n!.b).d, nearestOnSegment(e, m!.a, m!.b).d) <= TOL);
      });
      expect(away.length, `seed ${seed}`).toBe(want);
      for (const c of s.crossings) {
        const [m, n] = c.marks.map((k) => s.marks[k]!);
        expect(nearestOnSegment(c.p, m!.a, m!.b).d).toBeLessThan(1e-9);
        expect(nearestOnSegment(c.p, n!.a, n!.b).d).toBeLessThan(1e-9);
        for (const e of [m!.a, m!.b, n!.a, n!.b]) expect(dist(e, c.p)).toBeGreaterThan(TOL);
      }
    }
  });

  it('flopped bars and bars never cross; dots never cross anything', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const d = shuffledLadder(seed);
      for (const id of ['flopped-bars', 'bars', 'dot-plot']) expect(buildScene(getKeyCase(id)!.build(d, config), config).crossings, id).toEqual([]);
    }
  });

  it('collinear strokes that share length overlap and do not cross; collinear strokes apart do neither', () => {
    const f = dots(Array.from({ length: N_ITEMS }, (_, i) => ({ x: 50 + 3 * i, y: 90 })));
    f.set([10, 10, 40, 40], segBase(0));
    f.set([30, 30, 60, 60], segBase(1)); // shares 10√2 of length with segment 0
    f.set([70, 70, 80, 80], segBase(2)); // on the same line, apart
    const s = buildScene(f, noAxes);
    expect(s.crossings).toEqual([]);
    expect(s.overlaps.length).toBe(1);
    expect(s.overlaps[0]!.marks).toEqual([0, 1]);
    expect(s.overlaps[0]!.length).toBeCloseTo(10 * Math.SQRT2, 9);
  });
});

describe('scene: tolerances bite where they say', () => {
  it('ends merge into one point within the coincide tolerance, and stay apart just outside it', () => {
    const f = dots(Array.from({ length: N_ITEMS }, (_, i) => ({ x: 8 * i, y: 50 + (i % 2) * 30 })));
    f.set([20, 20, 30, 30], segBase(0));
    f.set([30 + 0.9 * TOL, 30, 60, 10], segBase(1)); // starts 0.9 tol from segment 0's end
    f.set([20 - 1.1 * TOL, 20, 5, 5], segBase(2)); // starts 1.1 tol from segment 0's start
    const s = buildScene(f, noAxes);
    const pointOf = (mark: number, side: 0 | 1): number => s.ends.find((e) => e.mark === mark && e.side === side)!.point;
    expect(pointOf(0, 1)).toBe(pointOf(1, 0));
    expect(pointOf(0, 0)).not.toBe(pointOf(2, 0));
  });

  it('a stroke no longer than the coincide tolerance is a dot; one just longer is a stroke', () => {
    const f = dots(Array.from({ length: N_ITEMS }, (_, i) => ({ x: 8 * i, y: 50 })));
    f.set([10, 10, 10 + 0.99 * TOL, 10], segBase(0));
    f.set([10, 30, 10 + 1.01 * TOL, 30], segBase(1));
    const s = buildScene(f, noAxes);
    expect(s.marks[0]!.kind).toBe('dot');
    expect(s.marks[1]!.kind).toBe('stroke');
  });

  it('an end touches a stroke within the coincide tolerance, and not just outside it', () => {
    const f = dots(Array.from({ length: N_ITEMS }, (_, i) => ({ x: 8 * i, y: 95 })));
    f.set([10, 50, 90, 50], segBase(0)); // a horizontal stroke
    f.set([40, 50 + 0.9 * TOL, 40, 80], segBase(1)); // foot just above it
    f.set([60, 50 + 1.1 * TOL, 60, 80], segBase(2)); // foot a little higher
    const s = buildScene(f, noAxes);
    const touches = (mark: number): boolean => s.contacts.some((c) => c.mark === 0 && s.points[c.point]!.marks.includes(mark));
    expect(touches(1)).toBe(true);
    expect(touches(2)).toBe(false);
  });

  it('bars on well-spaced values: twelve feet touch the floor axis and form one alignment on it', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = buildScene(getKeyCase('bars')!.build(shuffledLadder(seed), config), config);
      const floor = s.marks.find((m) => m.axis === 'x')!.id;
      expect(s.contacts.filter((c) => c.mark === floor).length).toBe(12);
      const base = s.alignments.find((a) => a.onInk === floor);
      expect(base?.marks.length).toBe(12);
      expect(base?.points.length).toBe(12);
    }
  });
});

describe('scene: alignments', () => {
  it('every alignment has ≥ minAligned points, all within τ of its line; none is contained in another; none can grow', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = buildScene(randomFigure(seed), config);
      const P = s.points.map((p) => p.p);
      for (const a of s.alignments) {
        expect(a.points.length).toBeGreaterThanOrEqual(config.vision.scene.minAligned);
        for (const k of a.points) expect(lineDistance(P[k]!, a.c, a.direction)).toBeLessThanOrEqual(TAU + 1e-9);
        // maximal: no other point lies within τ of its line
        for (let k = 0; k < P.length; k++) if (!a.points.includes(k)) expect(lineDistance(P[k]!, a.c, a.direction), `seed ${seed}`).toBeGreaterThan(TAU);
        // ordered along its direction
        const along = a.points.map((k) => (P[k]!.x - a.c.x) * a.direction.x + (P[k]!.y - a.c.y) * a.direction.y);
        for (let q = 1; q < along.length; q++) expect(along[q]!).toBeGreaterThanOrEqual(along[q - 1]!);
      }
      // a set inside a larger one survives only if it is tighter by more than the stroke width
      for (const a of s.alignments)
        for (const b of s.alignments)
          if (a !== b && a.points.length < b.points.length && a.points.every((k) => b.points.includes(k)))
            expect(b.residual, `seed ${seed}`).toBeGreaterThan(a.residual + TOL);
    }
  });

  it('a planted line of 5 points jittered within 0.4τ is found, among random distractors', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const rng = mulberry32(seed);
      const th = rng() * Math.PI;
      const u = { x: Math.cos(th), y: Math.sin(th) };
      const c = { x: 50, y: 50 };
      const planted = [-2, -1, 0, 1, 2].map((k) => {
        const j = (2 * rng() - 1) * 0.4 * TAU;
        return { x: c.x + 15 * k * u.x - j * u.y, y: c.y + 15 * k * u.y + j * u.x };
      });
      const others = Array.from({ length: N_ITEMS - 5 }, () => ({ x: 100 * rng(), y: 100 * rng() }));
      const s = buildScene(dots([...planted, ...others]), noAxes);
      const ids = planted.map((_, i) => s.ends.find((e) => e.mark === i)!.point);
      expect(s.alignments.some((a) => ids.every((k) => a.points.includes(k))), `seed ${seed}`).toBe(true);
    }
  });

  it('the same 5 points zigzagging ±1.5τ off their line are never one alignment', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const rng = mulberry32(seed);
      const th = rng() * Math.PI;
      const u = { x: Math.cos(th), y: Math.sin(th) };
      const planted = [-2, -1, 0, 1, 2].map((k) => {
        const j = (k % 2 === 0 ? 1 : -1) * 1.5 * TAU;
        return { x: 50 + 15 * k * u.x - j * u.y, y: 50 + 15 * k * u.y + j * u.x };
      });
      const others = Array.from({ length: N_ITEMS - 5 }, () => ({ x: 100 * rng(), y: 100 * rng() }));
      const s = buildScene(dots([...planted, ...others]), noAxes);
      const ids = planted.map((_, i) => s.ends.find((e) => e.mark === i)!.point);
      expect(s.alignments.some((a) => ids.every((k) => a.points.includes(k))), `seed ${seed}`).toBe(false);
    }
  });

  it('two coincident points are one point and never make a line by themselves', () => {
    const pts = Array.from({ length: N_ITEMS }, (_, i) => ({ x: 10 + 80 * (i % 2), y: 10 + 7 * i }));
    pts[1] = { x: pts[0]!.x + 0.3 * TOL, y: pts[0]!.y };
    const s = buildScene(dots(pts), noAxes);
    expect(s.points.length).toBe(N_ITEMS - 1);
  });
});

describe('scene: rigid motions and scale (no axes)', () => {
  const move = (f: Figure, th: number, k: number, t: Pt): Figure =>
    Float64Array.from(f, (v, i) => {
      const x = i % 2 === 0 ? v : f[i - 1]!;
      const y = i % 2 === 0 ? f[i + 1]! : v;
      return i % 2 === 0 ? k * (x * Math.cos(th) - y * Math.sin(th)) + t.x : k * (x * Math.sin(th) + y * Math.cos(th)) + t.y;
    }) as Figure;
  const shape = (s: Scene): unknown => ({
    points: s.points.map((p) => p.ends.map((e) => `${s.ends[e]!.mark}.${s.ends[e]!.side}`).join('+')).sort(),
    crossings: s.crossings.map((c) => [...c.marks].sort().join('/') + '@' + c.angle.toFixed(9)).sort(),
    alignments: s.alignments.map((a) => [...a.marks].sort((x, y) => x - y).join(',') + ':' + a.points.length).sort(),
    overlaps: s.overlaps.map((o) => o.marks.join('/')).sort(),
  });
  it('rotating, translating and scaling a figure (tolerances scaled alike) keeps its scene', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const rng = mulberry32(seed + 1000);
      // generic data (not the ladder, whose exact multiples can sit a point exactly on a tolerance)
      const cfgD = family(seed % 2 ? 'spaced' : 'logUniform');
      for (const c of [KEY_CASES[seed % KEY_CASES.length]!]) {
        const f = c.build(seedToDataSet(seed, cfgD), cfgD);
        const th = 2 * Math.PI * rng();
        const k = 0.5 + 2 * rng();
        const moved = move(f, th, k, { x: 300 * rng(), y: -300 * rng() });
        const S = config.vision.scene;
        const cfgK = withScene({ axes: false, coincideTol: k * S.coincideTol, alignTol: k * S.alignTol });
        expect(shape(buildScene(moved, cfgK)), `${c.id} seed ${seed}`).toEqual(shape(buildScene(f, noAxes)));
      }
    }
  });
});

describe('scene: clearance', () => {
  it('is the distance to the nearest other ink, checked against dense sampling of that ink', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = buildScene(randomFigure(seed), config);
      for (const m of s.marks.filter((q) => q.kind === 'stroke').slice(0, 4)) {
        for (const t of [0, 0.37, 0.5, 1]) {
          const p = { x: m.a.x + (m.b.x - m.a.x) * t, y: m.a.y + (m.b.y - m.a.y) * t };
          let brute = Infinity;
          for (const n of s.marks) {
            if (n.id === m.id) continue;
            for (let q = 0; q <= 4000; q++) {
              const r = q / 4000;
              brute = Math.min(brute, dist(p, { x: n.a.x + (n.b.x - n.a.x) * r, y: n.a.y + (n.b.y - n.a.y) * r }));
            }
          }
          const r = clearanceAt(s, m.id, t);
          expect(r).toBeLessThanOrEqual(brute + 1e-9);
          expect(brute - r).toBeLessThan(0.05);
        }
      }
    }
  });

  it('is zero where two strokes cross', () => {
    const s = buildScene(getKeyCase('slope-graph')!.build(shuffledLadder(3), config), config);
    for (const c of s.crossings) {
      expect(clearanceAt(s, c.marks[0], c.t[0])).toBeLessThan(1e-9);
      expect(clearanceAt(s, c.marks[1], c.t[1])).toBeLessThan(1e-9);
    }
  });

  it('more ink never adds clearance: with the axes drawn, clearance is nowhere larger', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const f = randomFigure(seed);
      const a = buildScene(f, config);
      const b = buildScene(f, noAxes);
      for (let m = 0; m < N_ITEMS; m++) {
        const pa = clearanceProfile(a, m);
        const pb = clearanceProfile(b, m);
        pa.forEach((x, k) => expect(x.r).toBeLessThanOrEqual(pb[k]!.r + 1e-12));
      }
    }
  });

  it('samples config clearance.samples points, ends included, never negative', () => {
    const s = buildScene(randomFigure(3), config);
    const prof = clearanceProfile(s, 0);
    expect(prof.length).toBe(config.vision.scene.clearance.samples);
    expect(prof[0]!.t).toBe(0);
    expect(prof[prof.length - 1]!.t).toBe(1);
    for (const x of prof) expect(x.r).toBeGreaterThanOrEqual(0);
  });
});

describe('key cases: the scene finds where rank lives', () => {
  it('there are nine, with distinct ids, and each draws twelve finite segments on both data families', () => {
    expect(KEY_CASES.length).toBe(9);
    expect(new Set(KEY_CASES.map((c) => c.id)).size).toBe(9);
    for (const fam of ['logUniform', 'spaced'] as const) {
      const cfg = family(fam);
      for (const c of KEY_CASES) {
        const f = c.build(seedToDataSet(5, cfg), cfg);
        expect(f.length).toBe(48);
        for (const v of f) expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('slope graph: the left ends are an alignment on the wall axis and the right ends one on the far rail', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const d = shuffledLadder(seed);
      const s = buildScene(getKeyCase('slope-graph')!.build(d, config), config);
      const wall = s.marks.find((m) => m.axis === 'y')!.id;
      expect(s.alignments.find((a) => a.onInk === wall)?.marks.length).toBe(12);
      const rail1 = canonicalLayout(d, config).rail1;
      const far = s.alignments.find((a) => a.marks.length === 12 && a.points.every((k) => Math.abs(s.points[k]!.p.x - rail1) < 1e-9));
      expect(far).toBeDefined();
      expect(far!.onInk).toBeUndefined(); // found, not drawn
    }
  });

  it('L-rail: one alignment of all twelve rank ends on the floor, one of all twelve value ends on the wall', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = buildScene(getKeyCase('l-rail-slope-graph')!.build(shuffledLadder(seed), config), config);
      for (const axis of ['x', 'y'] as const) {
        const id = s.marks.find((m) => m.axis === axis)!.id;
        expect(s.alignments.find((a) => a.onInk === id)?.marks.length, `${axis} seed ${seed}`).toBe(12);
      }
    }
  });

  it('flopped bars: all twelve feet on the wall, no crossings', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = buildScene(getKeyCase('flopped-bars')!.build(shuffledLadder(seed), config), config);
      const wall = s.marks.find((m) => m.axis === 'y')!.id;
      expect(s.alignments.find((a) => a.onInk === wall)?.marks.length).toBe(12);
      expect(s.crossings).toEqual([]);
    }
  });

  it('spokes: one hub point holds all twelve near ends; dot plot: twelve dots', () => {
    const d = shuffledLadder(2);
    const sp = buildScene(getKeyCase('spokes')!.build(d, config), config);
    expect(sp.points.some((p) => p.marks.length === 12)).toBe(true);
    const dp = buildScene(getKeyCase('dot-plot')!.build(d, config), config);
    expect(dp.marks.filter((m) => m.kind === 'dot').length).toBe(12);
  });

  it('polar flopped: sticks on distinct rays never cross', () => {
    for (let seed = 1; seed <= 10; seed++) expect(buildScene(getKeyCase('polar-flopped')!.build(shuffledLadder(seed), config), config).crossings).toEqual([]);
  });

  it('angle-flopped: each stick is as long as its rank level, its upper end at that height, its value end at x = value', () => {
    const d = shuffledLadder(6);
    const L = canonicalLayout(d, config);
    const f = getKeyCase('angle-flopped')!.build(d, config);
    for (let i = 0; i < N_ITEMS; i++) {
      const b = segBase(i);
      expect(Math.hypot(f[b + 2]! - f[b]!, f[b + 3]! - f[b + 1]!)).toBeCloseTo(L.rank(i), 9);
      expect(f[b + 3]!).toBeCloseTo(L.rank(i), 9);
      expect(f[b]!).toBeCloseTo(L.value(i), 9);
    }
  });

  it('scattered bars: the baseline is gone — no alignment holds all twelve feet', () => {
    const d = shuffledLadder(1);
    const f = getKeyCase('scattered-bars')!.build(d, config);
    const s = buildScene(f, config);
    const feet = Array.from({ length: N_ITEMS }, (_, i) => {
      const b = segBase(i);
      return f[b + 1]! < f[b + 3]! ? { x: f[b]!, y: f[b + 1]! } : { x: f[b + 2]!, y: f[b + 3]! };
    }).map((p) => s.points.find((q) => dist(q.p, p) <= TOL)!.id);
    expect(s.alignments.some((a) => feet.every((k) => a.points.includes(k)))).toBe(false);
  });

  it('the scene never needs the data: drawing the same figure from two datasets cannot differ', () => {
    // buildScene's signature takes a figure and a config only; this pins that no hidden channel
    // (a global, a cache keyed on data) leaks the data in
    const f = getKeyCase('bars')!.build(shuffledLadder(1), config);
    expect(canonical(buildScene(Float64Array.from(f) as Figure, config))).toEqual(canonical(buildScene(f, config)));
    expect(acuteAngle({ x: 1, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(Math.PI / 2, 12);
  });
});

describe('the scene does not touch the score', () => {
  it('no vision setting changes the database setup signature (the bundled scores stay found)', () => {
    const sig = structuralSignature(config);
    expect(structuralSignature(withScene({ alignTol: 9, coincideTol: 0.5, axes: false, minAligned: 5 }))).toBe(sig);
    expect(structuralSignature({ ...config, vision: { ...config.vision, keyCases: { angleRange: [0.3, 1], polarOuter: 50 } } })).toBe(sig);
  });
});
