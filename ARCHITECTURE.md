# ARCHITECTURE.md — The Build

Realizes `CONCEPT.md`. Read that first. Principle I (depth over patches) governs every
decision here: the module boundaries mirror the *conceptual* seams, so that editing the
math means editing one small pure module, never hunting through glue.

---

## Tech stack (and why)

- **TypeScript, single-page app, no backend.** The whole problem is 48 numbers; it runs
  live in the browser at 60fps with room to spare. A server would add a websocket-streaming
  convenience layer that buys nothing and violates Principle I. Runs in the desktop app via
  a local dev server.
- **Vite** for dev/build. **Canvas 2D** for rendering (the figure is line segments; SVG
  also acceptable, canvas preferred for cheap per-frame redraw).
- **No heavyweight ML framework.** Gradients come from the score itself (below). We are not
  training a network.
- **Vitest** for the test workflows.
- State is plain modules + a tiny store; no framework required. If a UI framework is later
  justified, introduce it at the architecture level, not as a wrapper.

### Gradient strategy (decided)
Gradients come from a small in-house **reverse-mode automatic differentiation** engine
(`core/autograd`, micrograd-style: scalar `Value` nodes carrying local derivatives with a
`backward()` tape; a 12-vector is a `Value[]`). The figure's 48 parameters are the leaf
nodes; the score is built entirely from differentiable primitives (`+ − × ÷`, `log`, `exp`,
`sqrt`, `atan2`, `sigmoid`, and the derived `variance`, `correlation`, circular-mean ops);
one `backward()` fills ∇S exactly.

This is the elegant solution *and* the one that keeps the scoring function freely editable —
which is what "manipulate the math" actually means here. Autodiff differentiates **whatever
score you write**, so changing a fidelity formula, adding a rung, or adding a penalty needs
**no gradient maintenance**: you never hand-derive or re-verify a derivative. The theory can
evolve without touching gradient code. (Hand-written analytic gradients are rejected for
exactly this reason — they would have to be re-derived and re-checked on every change to the
math.)

Detail: prefer `logLength = ½·log(dx² + dy²)` over `log(sqrt(...))` so the gradient tape
stays clean and the zero-length cusp — already repelled by the `log` — never enters as a
`sqrt'` singularity.

Finite differences are **retained only as a test**: the gradient-check workflow verifies the
autograd primitives and the full-score gradient (`‖∇_autograd − ∇_finite‖ < ε`). That is how
we trust the engine, not how we compute gradients.

---

## Module map

Boundaries follow the conceptual seams in `CONCEPT.md`. Every module is pure where it can
be; all tunables live in `config`.

```
src/
  config.ts                  All weights, temperatures, seeds, hyperparameters. Single source.
  scoringOptions.ts          The SCORING OPTIONS registry: every user-facing scoring choice as
                             data (plain label + help, core/advanced, dependency gating via
                             `requires`, read/write against Config), presets (Default, Neutral),
                             sanitize/overrides, safety warnings. The Scoring panel, the score
                             explainer, prefs, and app.ts's session cfg all derive from it.
  configReaders.ts           Defensive readers of (possibly stale) config snapshots: what
                             objective did this cfg run? Shared by the score panel + archive.
  core/
    autograd/
      engine.ts              Reverse-mode AD: Value node, ops, backward(). 48 leaves → exact ∇S.
      ops.ts                 variance, correlation, circularMean, sigmoid, logLength — differentiable.
      gradcheck.ts           Finite-difference check of every primitive + full score (test util).
    scale.ts                 ScaleType {ordinal,interval,ratio,cyclic}; the v2.2 reads-down order
                             (the full chain ordinal ≤ interval ≤ ratio ≤ cyclic — circular edges
                             restored; sound circular rung forms live in fidelity/, routed by
                             unit class); commensurability(dataType, stamp) legality check.
    data.ts                  DataSet = labels A..L (ordinal) + values ℝ⁺ (ratio).
                             seedToDataSet(seed): deterministic positive values.
    figure.ts                Figure = Float64Array(48) (12 segments × [sx,sy,ex,ey]).
                             seedToFigure(seed); accessors for the stored endpoints /
                             midpoint / displacement. Stored endpoint order is a PRODUCTION
                             coordinate — scoring never consults it (CONCEPT §3).
    frame.ts                 Page (direction, no origin) and PositedFrame (origin+direction).
                             A frame's parameters may themselves be fixed or optimized later.
    measurements/
      types.ts               Measurement = { id, label (plain English), anchor, part, reading,
                                             stamp: ScaleType, unitClass: 'length'|'angle',
                                             angleKind: 'bearing'|'axial' (angle cells only —
                                             routes the doubled axial reader scales and gates
                                             coincidence eq-pairs, CONCEPT §6/§7),
                                             extract / extractValue → 12-vector }.
      registry.ts            Builds the 2×4×4 sorted-census stock (parts lo/hi/midpoint/
                             displacement); marks the 6 undefined and the 2 DEFERRED endpoint
                             bearings; exposes the 24 live.
                             v2: carriers(cfg) — the STRUCTURAL dedup into distinct carriers;
                             every score, LSE mean, penalty, and count runs over this set,
                             never the raw census. carrierFor(id) resolves aliases too.
      readings.ts            proj∥, proj⊥, magnitude, angle as pure vector ops; the smooth
                             sort (sabs/smin/smax, ε_sort) applied per channel AFTER
                             projection; the axial tilt from second-moment components.
      paths.ts               v2.2 strong coincidence: each length-class reading's MEASUREMENT
                             PATH (the page segment its reading procedure traces — plumb,
                             radial ruler, ink, axis shadow), derived structurally from
                             (anchor, part, reading) against cfg.frame/cfg.page; sorted parts
                             read at the soft-selected endpoint (CONCEPT §7); the smooth
                             orientation-symmetric overlap kernel + ink gate. Value + exact
                             twins; shared subexpressions cached per eval. ONE per-eval
                             instance + overlap cache serves strong coincidence, the looks
                             weights, and the inked-fraction term alike (CONCEPT §7).
    fidelity/
      ladder.ts              τ_sym (fOrd + smooth fold), fInt = r², signed-safe fRatio (base·coh),
                             plus lseMean/smoothAbs helpers (composed from gradchecked primitives):
                             (c, v) → [0,1]. Exact + differentiable forms.
      rungs.ts               Registered rungs with weights; height-cap by data ScaleType; threads
                             the carrier's unit class AND angleKind to the unit-bearing knobs
                             (legibility spread floor, salience θ) — axial carriers take the
                             doubled θ/floor, since a physical δ reads as 2δ in θ_ax.
    assignment.ts            Assignment policy interface; FixedAssignment; BestAssignment(argmax).
    penalties/
      registry.ts            Registered penalty terms, configurable weights; defines PenaltyContext
                             incl. the scored cells (CellQ) score.ts passes down.
      spuriousness.ts        DATA-INK term (v2 semantics), ON by default (0.25):
                             mean_m s_m·(1 − smoothmax_R q_m). Consumes the cells scored by
                             score.ts — never re-extracts or re-scores.
      frozenDof.ts           Var(lower y) + circularVar(θ_ax) (weight 0, fully wired — and
                             bound by exchange symmetry like every registered term).
      economy.ts             Frame/measurement count (weight 0, fully wired).
    bonuses/
      registry.ts            Registered BONUS terms (the penalty registry's mirror): each owns
                             its Value + exact twins; BonusContext carries the scored cells,
                             candidate lists, and the shared PathCache. Skipped entirely at
                             weight 0; folded into the total in registry order (bit-exact).
      coincidence.ts         Arranged-equality bonus (weak / strong same-ink-path).
      inkedFraction.ts       Self-demonstration bonus (registered, weight 0).
    pathCache.ts             The per-eval shared measurement-path machinery (lazy paths + one
                             overlap per unordered pair) used by looks weights and bonuses.
    score.ts                 v2: q_m(R) = salience·(rung reward)/maxRung per distinct carrier;
                             relation(R) = LSE_m(q) — the `carriers` unit; `aggregation.unit:
                             'looks'` reweights by effective look multiplicity (CONCEPT §7).
                             S = Σ_R relation(R) − Σ penalties + Σ bonuses.
                             Returns {total, Breakdown v2} (interfaces below).
    gradient.ts              Runs the score forward on Value-leaves, calls backward(), collects
                             the 48 leaf grads into ∇S for the optimizer. (Engine: core/autograd.)
    vision/                  The VISUAL-STRATEGY model (CONCEPT §11), built in stages.
      geometry.ts            Plain-number plane geometry (nearest point, intersection, TLS line).
      scene.ts               Stage 1, the reader's scene: marks (+ frame axes as ink), points,
                             contacts, crossings (with angles), overlaps, alignments (declarative:
                             closed under their own fit), clearance. Figure + frame only, no data.
      keyCases.ts            The nine key cases as production rules (dataset → figure), in the
                             database's canonical layout where no recipe draws them; each with the
                             value scale its two frame labels give.
      reader.ts              Stage 2, the Reader: fixation, visual memory (capped marks), working
                             memory (capped slots), and the primitive operations. Every operation
                             appends one Step to the log; cost = Σ step costs (unit + hold), the
                             only place cost is charged. Optional ops (sweep) refused here.
      routines.ts            Composite moves built from primitives: count along an alignment
                             (nearer end; subitize ≤ limit), trace along ink (1 + crossings),
                             scan a constructed line, sweep (optional).
      strategies.ts          Hand-written strategies per key case and query (Q1 value, Q2 rank).
                             They see scene + value scale + n only, never the data.
      run.ts                 Runs a strategy on a query, checks the answer against the data,
                             summarises correctness and cost over datasets.
  optim/
    gd.ts                    Adam / plain GD stepper over the 48-vector.
    evolve.ts                v2 outer layer: the trajectory pool — fresh-random and
                             mutate-best-endpoint replacements for frozen slots
                             (evolve.mutateFraction). No adoption, no mid-run culling.
    session.ts               Orchestrator v2 (multi-start): populationSize INDEPENDENT
                             trajectories, each with its own Adam state, anneal clock, and plateau
                             detector; a plateaued (or per-trajectory-capped) trajectory FREEZES
                             as an endpoint and its slot restarts until maxRestarts is exhausted;
                             result = best endpoint by exact score. Exposes every trajectory
                             (figure, score, live/frozen) for the UI strip.
    converge.ts              Plateau detection on SCORE (not params — optimum is a valley).
  persistence/
    store.ts                 Serialize/deserialize a Result {figureSeed, dataSeed, figure, data,
                             score, config-snapshot} + the "Load file…" import parser. Results
                             are reproducible from seeds.
    idb.ts                   Guarded IndexedDB gateway (the storage.ts sibling): open/req/txDone
                             as promises; degrades to null where IndexedDB is unusable.
    archive.ts               The RUN LIBRARY: auto-captured archive of every completed run
                             (summary/body split over stores 'runs'/'runBodies', one atomic tx;
                             all endpoints as figure+exactTotal, breakdowns recomputable).
                             Content-key dedup, starred flags, legacy-save migration, JSON
                             export/import; in-memory fallback with a shared conformance suite.
  ui/
    strategiesTab.ts         The STRATEGIES tab: a key case's scene drawn over its figure (layers:
                             alignments with their ±τ band and order, crossings, points, contacts,
                             clearance, month ranks), with its own case/data/seed/τ controls;
                             and the step-through player: query, strategy, "sweeps allowed",
                             first/prev/play/next/last + scrubber, replaying the Reader's step log
                             (eye + trail, path or constructed line, passed-over marks, VM rings,
                             WM slots, step cost and running total, verdict vs the data).
    canvas.ts                Renders the evolving figure (12 segments) in a FIXED viewport
                             (page box + margin, no per-frame refit — the frame never appears
                             to move). Draws the posited frame.
    dataPanel.ts             Renders the dataset clearly: labels A..L + values, as a reference
                             view. This is the target, shown beside the figure.
    scorePanel.ts            v2: plain-English labels; per-carrier rows with per-rung mini-bars
                             (τ signed ↑/↓, r², ratio) + salience chip; distinct-carrier counts;
                             data-ink penalty row; honest headline (quality ≈ 0 for random
                             figures); byCap live.
    controls.ts              New Figure Seed · New Data Seed · Run/Pause · Step · Reset ·
                             ☆ Star (the current run's archive record) · Load file…. Seeds
                             shown and editable.
    scoringPanel.ts          The SCORING panel, generated from scoringOptions: preset row,
                             core section, folded Advanced section; options whose parent switch
                             is off are hidden (values kept); pending/live marks per option.
    scoreExplainer.ts        "How the score works": a plain-language step-by-step account
                             generated from the LIVE session's scoring values.
    libraryPanel.ts          The run LIBRARY panel: archived-run rows (thumbnail + meta +
                             star), facet filters over the settings, date/score sort,
                             Export/Import; pure `applyFilter` facet algebra.
    app.ts                   Wires the loop to requestAnimationFrame and the store; the
                             trajectory strip (a thumbnail per played-out trajectory; the main
                             canvas follows the best); the done-EDGE auto-archive capture.
  main.ts
scripts/
  accept.ts                  The scoring-v2 adversarial acceptance gates (npm run accept).
  bench.ts                   Headless convergence/speed report over a batch of seeds.
```

### Score interfaces (v2)

- `carriers(cfg): Carrier[]` — the deduped distinct-carrier set for the configured geometry.
  `Carrier = { id (canonical, max-stamp member), label, stamp (max over members), unitClass,
  aliases[] (merged-away cell ids), measurement }`. The dedup rules are **structural**
  (displacement magnitude is anchor/direction-free; the unsigned/axial displacement readings
  merge iff directions are axis-parallel — either sense; point-class projections merge iff
  frame ∥ page, same sense, at the page origin — the sort commutes with the origin shift), so
  they remain correct when frames move (M8+). 14 distinct under the v1 geometry.
- `Breakdown` (v2): `{ total, reward, penalty, maxReward = #relations, quality = reward/#relations,
  relations: RelationBreakdown[], penalties: PenaltyTermExact[], distinctCarriers, censusSize }`.
  `RelationBreakdown = { key, dataType, aggregated (the LSE ∈ [0,1]), normalized, reward,
  maxReward, carriers: CarrierScore[] (sorted by q, best first) }`.
  `CarrierScore = { id, label, stamp, aliases, salience, q, reward, signedTau (= 2·F_ord − 1,
  the ↑/↓ direction display), rungs: {name, f}[] }`. v1 names (`measurements`, `normalized`)
  are kept as deprecated aliases for consumers.
- `PenaltyContext.cells / .cellsExact` (`CellQValue` / `CellQExact`): each carrier's salience and
  per-relation q, computed ONCE in `score.ts` and passed down — a penalty term must see exactly
  the cells the reward saw and never recompute them.
- Session (v2 multi-start API): the session exposes its trajectory list for the strip and
  `result()` returns the best endpoint (`convergedByCap` distinguishes plateau from step-cap).

### Modularity contract (Principle I in practice)
- A new **measurement** = one entry in `readings.ts` + registry; nothing else changes.
- A new **rung** or a changed fidelity formula = one function in `fidelity/`, written against
  the autograd `Value` type; the ladder, score, and gradient pick it up unchanged — its exact
  gradient follows automatically, with no gradient code to edit.
- A new **penalty** = one file in `penalties/` + registry entry; `score.ts` already sums
  the registry. It ships **wired but zero-weighted**, never commented out or stubbed.
  (Data-ink is the one term whose default weight is nonzero — a v2 design decision, not an
  exception to the wiring rule.)
- No tunable constant appears outside `config.ts`.
- `fidelity/`, `penalties/`, and `score.ts` are written against the autograd `Value` type, so
  differentiation flows end-to-end from the 48 leaves. A plain-number path exists only for
  displaying exact metrics; the optimized path is always the differentiable one.

### Look-based scoring variants — config keys (2026-07-20, docs-first; defaults change nothing)

The look-based build (CONCEPT §7: the look, the aggregation family, the inked-fraction
bonus) installs as selectable variants per the optionality mandate. Every key defaults to
the certified objective; flipping any of them is an objective change and waits for the
promotion protocol.

| key | default | meaning |
|---|---|---|
| `aggregation.unit` | `'carriers'` | `'carriers'` = the certified v2 LSE via the structural dispatch (the literal pre-existing lseMean call path — bit-exact by construction); `'looks'` = effective-multiplicity weights c_i = 1/Σ_j ov_ij with **ov_ii = 1 by fiat** — equivalently c_i = 1/(1 + Σ_{j≠i} ov_ij), off-diagonal ov from pairwise strongOverlap. The fiat is load-bearing: achieved self-overlap is ≈ 0.773, and reading the row without it shifts weights by up to 0.126 |
| `aggregation.looks.residue` | `1` | r ∈ (0, 1], the cross-look duplication residue: relation = r·L(β) + (1−r)·L(β_hi); r = 1 keeps the current increment ≈ 0.087 |
| `aggregation.looks.betaHi` | `64` | sharpness of the best-look component; sets the residue floor log 2/β_hi ≈ 0.011; exactly inert at r = 1 |
| `bonuses.inkedFraction.weight` | `0` | the self-demonstration bonus (CONCEPT §7); registered, UI-toggleable, weight 0 until certified |
| `bonuses.inkedFraction.inkWidth` | *(impl.)* | width of the per-sample ink-presence kernel, read at the legibility resolution scale |
| `bonuses.inkedFraction.samples` | *(impl.)* | sample count along each measurement path (the offPageInk grid precedent) |
| `bonuses.inkedFraction.gateP` | *(impl.)* | fidelity-gate exponent p in F·qᵖ (the coincidence gate precedent) |

*(impl.)* = numeric default set at implementation, in `config.ts` with a rationale
comment — no tunable constant outside `config.ts`, as everywhere.

Shared-plumbing contract: the looks weights, strong coincidence, and the inked-fraction
term consume **one `MeasurementPaths` instance and one overlap cache per eval** (the
per-unordered-pair cache shared across relations, exactly as eq) — a second construction
would break the tape-size pin and the single-computation contract. At defaults none of it
is constructed beyond what strong coincidence already builds: the weight-0/`'carriers'`
path adds zero tape nodes (the coincidence weight-0 precedent, NOT the penalty-registry
always-compute pattern).

---

## GUI specification

A single screen, two panes plus the trajectory strip (UI v2):

- **Figure pane (left):** the twelve line segments on a canvas, redrawn each frame as they
  evolve, in a **fixed viewport** (the page box plus a margin — never refit per frame, so
  the frame never appears to move). Show the posited baseline/frame. Convergence visibly
  settles.
- **Data pane (right):** a clear, static representation of the *dataset* being targeted —
  labels **A, B, C, … L** along the ordinal axis, their ratio (dollar) values shown as a
  reference. This is the ground truth the figure is trying to become; keep it legible and
  separate from the evolving figure.
- **Score readout (v2):** honest headline (`quality = reward/#relations`, ≈ 0 for random
  figures — the chance floors are removed at the source, not massaged in display); the
  data-ink penalty row; per-relation blocks over the **distinct** carriers (counts shown)
  with **plain-English labels** (`left x`, `upper y`, `|run|`, `length`, `fr·mid dist`, … —
  no ∥/⊥/disp glyphs), per-rung mini-bars (τ signed with ↑/↓, r², ratio) and a salience chip
  per carrier row; `byCap` shown live.
- **Trajectory strip:** one thumbnail per trajectory so the user watches each one play out;
  frozen endpoints stay visible; the main canvas follows the best.
- **Scoring panel (2026-12-04):** every built-in scoring choice in plain words, from the
  `scoringOptions` registry. Presets **Default** (the certified config) and **Neutral**
  (faithfulness only: best reading per relation, no bonuses, no style penalties; the page
  term stays). **Core** options always shown; **Advanced** folded. A dependent option is
  hidden while its parent is off. Edits persist (one prefs key of overrides) and apply on
  Reset / new seed, with pending marks against the live session's cfg.
- **How the score works:** a numbered plain-language walkthrough of the live objective;
  switched-off steps are struck through.

**Controls & flow:**
- **New Figure Seed** → fresh random 48-vector; **New Data Seed** → fresh dataset. The two
  seeds are independent and both displayed/editable.
- **Run / Pause / Step / Reset.** Run animates the hybrid optimizer live.
- On **convergence** (score plateau), the run auto-settles and **AUTO-ARCHIVES** into the
  **run library** (`persistence/archive`, IndexedDB): every trajectory endpoint (figure +
  exact total), the full config snapshot, seeds, and the live caps — reproducible and
  self-describing. Identical reruns dedup by content key; **☆ Star** (the old Save button)
  marks the current run's record a favorite.
- The **Library panel** lists every archived run (thumbnail, seeds, settings facets,
  outcome) with facet filters + date/score sort; clicking a row re-opens the run in review
  mode under its **own stored snapshot** (GUI-reproducibility). **Export/Import** round-trips
  the whole library as JSON; legacy localStorage saves migrate in (starred) exactly once.
  "Load file…" (memo / bare-figure import) is unchanged.

---

## Verification (adversarial invariant catalogue)

A feature is done when tests that *try to break* these pass. Run via the test workflow;
never verify by eyeballing. Add to this list as the system grows.

**Fidelity ladder (v2 — chance-corrected, direction-symmetric)**
- `F_ratio(±k·v, v) = 1` for all `k>0` (mirrored/all-negative encodings are legible);
  `F_ratio(v², v) < 1`; mixed-sign carriers ⇒ `F_ratio ≈ 0`; constant/degenerate carriers
  earn NO free reward; `F_ratio ≤ 1` adversarially (random signed vectors); proportionality
  is a stationary point of coh (the optimizer must not warp golden bars).
- `F_int(a·v + b, v) = 1` for all `a≠0, b`; `F_int(v², v) < 1`.
- `τ_sym(monotone↑(v), v) = 1 = τ_sym(monotone↓(v), v)`; `τ_sym ≈ 0` on random and constant
  carriers (no 0.5 chance floor); invariant under monotone transforms of `c` above the
  legibility floor; the surrogate reads sub-legible order as ties (τ_sym → 0) and its
  gradient stays bounded on near-constant carriers (no 1/spread explosion); corrective
  gradients fix inversions and fold mostly-descending carriers toward full reversal.
- **Nesting (symmetric sense):** `c = ±k·v ⇒ F_ratio=1 ⇒ F_int=1 ⇒ τ_sym=1` (never violated).
- Differentiable `F_ord` surrogate → exact `F_ord` as `T → 0` (above the floor).
- **Salience:** `s = Var/(Var+θ²)` gates every cell; a sub-threshold perfect carrier earns ≈ 0.
- **Circular rungs (v2.2, angle carriers — `fidelity/ladder.test.ts`):** `fIntCirc` is
  wrap-invariant (adding 2π to any subset of bearings changes nothing; a 4-rad dial wraps and
  R² stays ≈ 0.95 where linear r² collapses to 0.05), rotation-invariant (θ → θ+φ exact),
  direction-symmetric (mirrored bearings identical), ∈ [0,1] on adversarial draws, degenerate/
  rank-1 bearings → 0 smoothly with finite gradients, chance floor ≈ 2/(n−1); the unit-class
  routing is load-bearing (INT_RUNG picks the circular form iff `unitClass = 'angle'`, both paths).
  BOTH paths share the ε-guard: exactly-antipodal bearings (θ ∈ {0, π}; the Mardia det is
  float-cancellation noise there) score ~0 on the EXACT twin too (pre-fix it returned
  1.476 > 1 through scoreExact; 24-pattern regression pins ≤ 1e-6). (Sorted census: the old
  motivating example — mixed-direction horizontal segments — no longer produces antipodal
  *tilt*, since the axial θ_ax maps θ ∈ {0, π} to one point; the guard's live customer is
  `fr·mid angle`, e.g. midpoints on opposite sides of the origin.)
- **Dial fixtures & ANTI-CLIFF (`core/dial.test.ts`):** a perfect dial earns the full sales
  ladder through its (axial) tilt carrier — θ_ax reads on the doubled circle, so dial
  fixtures keep their physical tilt span within π (a wider dial wraps; spans re-derived at
  the sorted-census repin); a mirrored dial scores identically; rotating the dial keeps
  `fIntCirc` bit-stable while ratio honestly degrades (a gauge's zero matters). One needle
  crossing the ±π cut (of θ_ax — physical verticality, CONCEPT §7) moves the cell by ≤ the
  DERIVED bound `w_ratio·(2/12)/cohCeil + w_ord·(2·11)/66` (measured under the oriented
  census: Δcell 1.000 of max 7.5; whole-figure Δtotal 0.073 — v1's cliff was Δ4.72 from
  0.002 rad); the value spiral's whispered angles stay salience-gated; random bearings sit at
  the fIntCirc chance floor; full-score gradcheck passes with angle cells live in sales.
  (RETIRED 2026-07-16 with the deferred endpoint bearings: the origin dial's sales
  angle-pair coincidence `tilt ≡ fr·end angle` — no endpoint-bearing carrier exists to pair;
  the σ_eqAngle routing invariant itself lives on in the coincidence block.)

**Scale / commensurability**
- `commensurability(dataType, stamp)` accepts iff `dataType ≤ stamp`; rejects month→interval-only
  reads and any cross-type comparison.
- v2.2 reads-down: the full chain `ordinal ≤ interval ≤ ratio ≤ cyclic` (circular edges
  restored — dials/gauges are legitimate; angle carriers score interval via the wrap- and
  rotation-invariant Mardia circular–linear R² `fIntCirc`, ratio via the wrap-continuous
  `fRatio` unchanged; the ±π wrap moves a cell by a bounded ≈ one-item coherence share,
  measured in `core/dial.test.ts`, vs v1's 5.56 → 0.84 relation cliff). No reading is
  structurally blocked from any relation; exclusions only via the Readings toggles.
- Every scored comparison is between two length-12 vectors of compatible type (a
  cross-reading vector cannot be constructed through the public API).

**Measurements & carriers (sorted census, 2026-07-16)**
- Exactly 24 live of 32; the 6 undefined are precisely `page × {lo,hi,midpoint} ×
  {magnitude,angle}`, and the 2 DEFERRED endpoint bearings are precisely
  `frame × {lo,hi} × angle` — an explicit census reduction: no start/end-bearing carrier
  exists anywhere (registry, paths, glossary, readings diagram — all regenerated from the
  carrier set, never hand-patched).
- `length` identical under both anchors; |run|/|rise|/θ_ax identical iff frame axis-∥ page
  (either sense — the unsigned/axial readings erase the flip); point-class sorted/mid
  projections merge iff frame ∥ page (same sense) at the page origin — the sort commutes
  with the origin shift (`smin(a−o, b−o) = smin(a,b) − o`).
- Raw scale census is 15 ratio / 6 interval / 3 cyclic.
- **Dedup:** under the v1 geometry `carriers(cfg)` has exactly 14 distinct carriers
  (12 ratio / 2 cyclic; v2.2: sales → 14 AND order → 14); merged carriers keep the max stamp and
  list their aliases; the rules are structural (moving/rotating the frame un-merges the
  right classes); `carrierFor` resolves aliases.

**Exchange symmetry (unoriented ink — the sorted census, 2026-07-16)**
- **THE invariant:** for any figure and ANY subset of segments, swapping the stored
  endpoints of that subset changes the total score — and every Breakdown leaf — by
  **exactly zero, bit-exact**. Run it with every registered penalty at nonzero weight (a
  zero-weighted term that consulted stored order — frozenDof's old baseline — would hide
  from a default-weights run). If fp non-associativity ever intrudes somewhere in the
  pipeline, document the measured bound; never weaken the test silently.
- Scrambled golden ≡ golden: random relabelings of the golden fixtures leave the score and
  the full breakdown identical. Adversarial closure: NO figure changes score under any of
  the 2¹² relabelings (subsumed by the invariant; stated anyway — the old exploit is dead).
- Gradient consistency: ∇S at a relabeled twin equals ∇S at the original up to the
  relabeling permutation of the 48 leaves (autograd, plus an FD spot check).
- smin/smax/sabs are algebraically symmetric in (a, b) — bit-exact under argument exchange
  (IEEE + and × commute; (a−b) = −(b−a) exactly) — and smooth (gradcheck through the sort);
  as a channel ties, the sorted pair blends continuously to the midpoint reading
  (left x, right x → mid x) — no new cliffs; ε_sort lives in config with its rationale.
- Axial tilt: exchange sends tilt ↦ tilt + π; θ_ax = atan2(2·Δx·Δy + 0, Δx² − Δy²) is
  bit-exactly invariant (second-moment components — NOT 2·atan2, which differs by ±2π
  across relabelings). The `+ 0` is load-bearing: exchange maps an exactly-zero component
  to +0 (not −0), so on exactly-vertical/horizontal marks (the goldens) the numerator's
  zero can flip its SIGN through the other component and atan2(±0, negative) = ±π; the
  `+ 0` (IEEE identity except −0 ↦ +0) canonicalizes the signed zero and pins the
  branch-cut representative to +π.
- Soft-selected measurement paths coincide with the hard endpoint's path away from ties,
  blend to the midpoint's at a tie, and are exchange-invariant bit-exactly (the symmetric
  weight form `(s±t)/(2s)`, CONCEPT §7).
- Set-level direction symmetry: a global mirror c ↦ −c maps smax ↦ −smin (`upper y` ↦
  `−lower y`); the carrier set is closed under the negation-swap and every rung is
  direction-symmetric — mirrored (downward) bars stay legible through `lower y`.
- Optimizer monitor: the relabel move (`optim/moves.ts`) is a Δ=0 no-op post-fix — a live
  invariance monitor; the optimizer never gains by relabeling.

**Score & gradient**
- Score invariant to global scale `k` and horizontal translation (numerically, to `ε`).
- **Golden bar chart (v2 sense):** a hand-built label-ordered bar chart beats the audit's
  winning degenerates and random figures (gate 1 below); perturbations along invariant
  directions leave the score unchanged.
- Fixed-mode data-ink runs over the FULL carrier set: fixed-mode pick-up-sticks with
  identical assigned carriers pays strictly more ink and a lower total.
- **Autograd trusted via finite differences:** for each primitive op and for the full score,
  `‖∇_autograd − ∇_finite‖ < ε` on random inputs (incl. the LSE and smooth-abs compositions).
  This is the only role finite differences play.
- Autograd gradient points downhill: a small step along `−∇S` decreases `S` for random figures
  away from optima.

**Coincidence bonus (v2.2) & aggregation switch**
- `eq(c, c) = 1` exactly; `eq(2·c, c) ≈ 0` at page scale (proportionality alone earns nothing) with
  a strictly monotone convergence gradient as scales converge (`k → 1`) and as an offset zero
  grounds (`baseline b → 0` on golden bars ⇒ eq(|rise|, upper-y) → 1).
- Golden bars earn the bonus through the NAMED `upper-y ≡ |rise| ≡ length` triple (and the
  `left-x ≡ right-x ≡ mid-x` verticality cluster for order); random figures earn ≈ 0.
- The pair gate inherits the cells: equal-but-MEANINGLESS carriers ⇒ ≈ 0 (q inside the gate);
  equal-but-CONSTANT carriers ⇒ 0 (salience inside q); a proportional-but-different-scale carrier
  (mid-y at k/2) never pairs even at q ≈ 1. Merged (definitionally equal) readings cannot pair —
  the dedup made them one carrier; only achieved identity counts.
- σ_eq is routed per unit class: angle pairs score in radians (σ_eqAngle), length pairs in page
  units (σ_eqLen); changing σ_eqAngle never moves a length-only relation (bit-identical).
- `weight = 0` removes the term BIT-EXACTLY from both paths and the tape (total root stays
  `sub(reward, penalty)`; strictly fewer nodes; exact path reports the disabled shape).
- Value ≈ exact at small `T` including the bonus; the full-score gradcheck passes with the bonus
  ACTIVE (jittered golden, eq ≈ 1 region) and under `matchBonus = false`.
- `matchBonus = false` (best-carrier-only softmax mean): one perfect salient carrier ⇒ relation
  ≈ 1; a second perfect carrier adds < 0.01; the mediocre-dilution non-monotonicity is documented
  and pinned. The LSE monotonicity invariants above apply to `matchBonus = true` (the default,
  which the acceptance gates run at).
- The bonus WEIGHT is a basin-selection dial (2026-07-02 verification finding): the weak
  same-magnitude eq cannot distinguish axis-collapse from arranged commuting readings, so too
  high a weight stabilizes collapse traps at FULL session depth — dot plots (segments shrunk to
  points make lo≡mid≡hi coincide in every channel) and mid-anchored bars (a lone mid-y ≡ length
  pair under the best-pair-dominant LSE). At the default (0.2) all six full-depth acceptance
  seeds end legible; 0.3 re-opens the traps (seeds 1, 5) IN WEAK MODE. Statically golden bars
  outrank both traps at every weight in [0, 0.3] — the hazard is dynamical only. The strong
  same-ink-path mode (below) closes the collapse loophole at the formula layer.

**Strong coincidence (same-ink-path, `bonuses.coincidence.mode`, 2026-07-03)**
- Measurement paths match the design table under the v1 geometry EXACTLY (pinned endpoints):
  point x = ruler from the perp axis at the point's height; point y = plumb from the frame
  axis; fr·dist = radial ruler from O — each read at the midpoint or at the SOFT-SELECTED
  endpoint (the symmetric `(s±t)/(2s)` blend, CONCEPT §7), which coincides with the winning
  endpoint away from ties; length = the segment's own ink; |run|/|rise| = the displacement's
  axis shadows through the midpoint (the v1 chords `[(left x, mid y), (right x, mid y)]` and
  `[(mid x, lower y), (mid x, upper y)]`) — the start-anchored dogleg and its
  parallel-leg-first convention are RETIRED (2026-07-16: an explicit stored-order consumer).
  Angle readings and origin-free page point projections return null (no linear ink-path) and
  their pairs keep the WEAK formula bit-exactly, in strong mode.
- Overlap kernel: identical paths ⇒ ov ≈ 1 (ε-rounding ≤ 1e-6); orientation symmetry is
  BIT-exact (either path traced backwards); monotone decay at σ_path scale; smooth in all 8
  endpoint coordinates (gradcheck).
- Ink gate: exactly-collapsed segments ⇒ g = 0 EXACTLY (the dot-plot trap earns 0 strong
  overlap on every path pair); near-collapse pays proportionally (3-unit whiskers keep < 1/3
  of their weak coincidence).
- The promised consequences hold and are pinned (`core/strongCoincidence.test.ts`;
  sorted-census repins recomputed via probe scripts, never guessed): grounded golden's
  upper-y ≡ |rise| ≡ length triple has overlap = mean ink gate (ov_i = 1 up to ε_sort);
  FLOATING bars kill (upper-y, length) while (|rise|, length) survives (a vertical
  segment's |rise| chord IS its ink); the mid-anchor trap's lone (mid-y, length) pair is
  path-killed (ink 0.09 — oriented-census measurement; the pair's carriers are unchanged);
  spoke plots earn (fr·far dist, length) legitimately. Two pins REVERSE under the sorted
  census (2026-07-16; theory in CONCEPT §7): at an exact vertical tie the sorted cluster
  left-x ≡ right-x ≡ mid-x reads through ONE ruler and earns in ink (the oriented
  start-x ≡ end-x earned ~0 — rulers at different heights); and the oriented axis identity
  start-x ≡ fr·start-dist is RETIRED as a cross-channel demonstrative (per-channel
  selection cannot pick the grounded end by height and read its x) — it survives in value,
  not in ink; golden's order coincidence now rides the verticality cluster.
- Trap regression (executed 2026-07-03 under the then-oriented census — carrier names as
  then; sorted-census coverage is via the strongCoincidence.test.ts repins plus accept
  gate 1's degenerate rankings): at the weight
  that trapped weak mode (0.3), the traps' weak bonuses ≈ golden's (dot 0.201 / mid-anchor
  0.201 vs golden 0.226); under strong the traps collapse (dot 0.0008, mid-anchor 0.031 —
  the residue is the LEGITIMATE rise ≡ length) while golden keeps 0.088 and outranks both.
- Loophole hunt (executed 2026-07-03 under the then-oriented census; sorted-census coverage
  is via the strongCoincidence.test.ts repins plus accept gate 1's degenerate rankings):
  figures that farm
  REAL strong overlap (y-axis pileup, single origin ray) buy their eq = 1 / ink ≈ 1 pairs by
  surrendering the order relation entirely — reward 0.80–0.92 vs golden 1.49 buries them at
  any weight in [0, 0.3]; strong pairs are parasitic on already-earned q, so no degenerate
  out-scores golden (ranking probe: both gate datasets, all degenerates + traps, 50 randoms).
- HISTORICAL certification (2026-07-03, oriented census — the sorted census necessarily
  changes the tape, so this pin is retired as a standing invariant): mode 'weak' built a
  BIT-IDENTICAL tape to pre-strong HEAD (byte-identical exact totals, Value totals, and full
  48-leaf gradient digests on 5 figures at weight 0.2 AND 0; twin fingerprint run in a HEAD
  worktree). Still live: weight 0 in strong mode = weight 0 in weak mode (same node count,
  root stays `sub`); strong tape ≤ 2.2× weak nodes (overlaps cached per unordered pair
  across relations, like eq).
- Value ≈ exact lockstep and the full-score gradcheck hold with strong mode ACTIVE (jittered
  golden AND jittered floating baseline — ov/gate kernels mid-slope); the grounding pull on
  the lower endpoint's y (∂total/∂y of whichever stored slot holds it — exchange symmetry
  makes the two statements one) is strictly stronger under strong than weak on floating
  baselines.
- UI (superseded 2026-12-04 by the Scoring panel: agreement on/off + "what counts as
  agreeing" strong/weak; legacy prefs still migrate 'true' → weak, 'false' → off, garbage →
  config default); the score panel's bonus row
  names the mode it was scored under and path-bearing pairs display their ink factor.
- PROMOTED to the config default (2026-07-03): the certificate of record refers to
  **strong/0.2**. The weak v2.2 numbers stay pinned in tests under an explicit `mode: 'weak'`
  override (the bit-exactness invariant is unchanged; only the plumbing names the mode), and
  weak remains selectable via the UI selector or config. The original strong/0.2 certificate
  (2026-07-03) certified the ORIENTED census; the sorted
  census (2026-07-16) changed the certified objective and — per the promotion protocol,
  exactly as with the strong-coincidence and offPageInk promotions — was RE-CERTIFIED in
  full on 2026-07-17: `npm run check` 497/497, gradcheck 44/44, full `npm run accept` 49/49
  with division of labor 6/6 and LEGIBLE 6/6 (full-depth, ~20 min/seed at the ~2× strong
  tape; per-seed quality 0.782–0.795; log `scratch/accept_full_sorted_census.log`). That
  sorted-census run is the acceptance certificate of record.

**Look-based aggregation & inked-fraction (docs-first contract, 2026-07-20 — defaults unchanged)**

Tests land with the implementation (design memo
`handoffs/2026-07-20-look-based-score-design.md` §6; measured anchors from
`scratch/probe_look_baseline.ts` and `scratch/probe_look_formulas.ts`).

- **Off-switch bit-exactness (the non-negotiable gate):** with every new knob at its
  default (`aggregation.unit: 'carriers'`, `looks.residue` 1, `looks.betaHi` inert,
  `bonuses.inkedFraction.weight` 0), the scorer reproduces the certified objective
  BIT-EXACTLY — totals, every Breakdown leaf, all 48 gradients, and the tape node count
  (the coincidence weight-0 precedent). The mechanism is STRUCTURAL, not arithmetic:
  `'carriers'` dispatches to the literal pre-existing lseMean call path (zero new tape
  nodes — `score.ts` aggregateValue/aggregateExact), and that dispatch is what the §6.1
  gate certifies. The formula-level reduction is honest only at its ε tail: ov ≡ I makes
  every c_i = 1.0 exactly and the GUARD-FREE accumulation is bit-identical to lseMean
  (1000/1000 random draws, `scratch/probe_look_formulas.ts`), but the shipped lseMeanW
  carries wmean's shared Σw+ε guard — measured max diff 1.25e-13, 0/1000 bit-exact
  (`scratch/verify_look_formula.ts` §e). r = 1 kills the β_hi term by an explicit
  branch (`looksAggregate` returns lseMeanW at r === 1, building no β_hi nodes); the
  association identity `1·L + 0·L_hi = L` was verified on 500 non-identity ov draws of
  the probe's math — no shipped-code gate asserts branch-vs-association equivalence
  (the branch makes the association moot at r = 1).
- **Residue bounds:** under `'looks'`, adding a second path-distinct perfect carrier to
  a relation raises it by > 0 and ≤ the r = 1 anchor log 2/β ≈ 0.0866 (+1e-12
  tolerance), shrinking
  monotonically as r falls (gated: `lookAggregation.test.ts` §6.2; measured golden
  increment 0.0625 at r = 1). The log 2/β_hi floor (0.0108 at 64) has no dedicated
  gate; it is measured to hold on the real golden's (q, c) vectors at every legal r
  probed — increments 0.0122–0.0625, all ≥ 0.010830 (probe provenance
  `scratch/verify_docs_consistency.ts` P3). Fused-cluster calibration: the
  "+0.0015 vs +0.114 (effective multiplicity 3/2.96)" figures are the SYNTHETIC
  formula-calibration scenario (three q = 1 carriers, ov = 0.98 by construction —
  `scratch/probe_look_formulas.ts` S1); the REAL golden's grounded triple is pinned at
  Σc = 1.048 (≈ one slot) with an isolated collapse saving of 0.0920 vs the measured
  +0.0933 double-count (`lookAggregation.test.ts` §6.2 / `scratch/repin_look.ts`).
- **Monotonicity / no dilution:** the `'looks'` aggregation is strictly increasing in
  every q at every r > 0 (FD-partial floor scales as r × the β = 8 partial; measured min
  +7.7e-5 at r = 0.5) — the matchBonus-off dilution defect must not return through the
  looks door; r = 0 exactly stays outside the config range (FD-flat on far-behind
  coordinates).
- **Never-punished:** adding a redundant channel (the x-AND-y-order figure) never lowers
  the total vs the single-channel figure with identical remaining geometry, and a perfect
  redundant pair never falls below its singleton at any ov (both gated:
  `lookAggregation.test.ts` §6.4, which asserts ≥ only). Full collapse (ov → 1) landing
  bit-exactly on the dropped-member baseline is measured, not gated: diff = 0 exactly at
  r = 1 and r = 0.5 on shipped math, even through the wmean Σw+ε guard (probe provenance
  `scratch/verify_docs_consistency.ts` P4; the guard-free record is
  `scratch/probe_look_formulas.ts`).
- **Calibration table (CONCEPT §7), honest per row:** grounded triple = one look +
  fusion (pinned: triple Σc = 1.048, effectiveLooks 7.59, coincidence bit-equal across
  units); floating tip-y/length = two looks, no fusion (pinned lookWeights); the
  mid-anchor pun stays path-killed (pinned); spokes at the origin fuse (pinned). Dot
  collapse: the ink gate zeroes every OVERLAP, so nothing merges — pinned
  effectiveLooks = 14 with every c = 1 — while the q/salience gates zero what those
  slots EARN ("no looks delivered" is about earnings, not multiplicity). x/y-order is
  gated as never-punished with margin > 0.17 (§6.4); the stronger "two looks, residue
  only" reading (per-channel lookWeights, a residue-only cap on the increment) is a
  documented contract with no dedicated gate yet. The verticality boundary case is
  documented, never asserted as fusion.
- **Inked-fraction reach + exchange:** the term's pull toward the axis is felt at long
  range (profile vs baseline height b, growing continuously as the gap closes — contrast
  the measured contact range of the eq/path kernels: pull at 1.7% of peak by b = 8, dead
  from b ≈ 9 ≈ 1.5–2σ at σ_path = θ_ink = 5), and is zero-cost for grounded figures.
  The exchange battery exercises the term at a LOUD weight (0.7 — the cfgAllPen
  precedent): forward totals and every Breakdown leaf are exchange-invariant bit-exactly
  with the term active. At weight 0 the term builds ZERO tape nodes, so there is
  nothing to be invariant — the weight-0 gate asserts structural absence instead — and
  it vanishes from the tape per the coincidence precedent, NOT the penalty-registry
  always-compute pattern. With looks/ink ACTIVE, forward exchange stays bit-exact but
  reverse-mode gradients drift by ≤ 12 ulp (~2.7e-15 relative), confined to the swapped
  segment's own coordinates — gated at that documented bound (the active-terms gradient
  exchange gate), per the house rule that fp non-associativity is bounded and
  documented, never silently tolerated.
- **Shared plumbing:** looks weights, strong coincidence, and inked-fraction consume ONE
  `MeasurementPaths` instance + overlap cache per eval; overlaps stay computed once per
  unordered pair across relations (the tape-size pin extends; never a second build).
- `matchBonus = false` × `unit: 'looks'` is a documented no-op (the looks weighting
  applies to the LSE branch only; `looksW` is never built) pending its own design — a
  documented contract with no dedicated gate yet (measured bit-exact no-op on three
  figures incl. the full breakdown walk, probe provenance
  `scratch/verify_look_exchange.ts` phase 5).
- **Ranking under the residue knob (gated):** a ranking pin asserts the golden-vs-trap
  ordering at r = 1 and the measured ordering at r = 0.5, so the knob's margin
  compressions and crossovers are pinned rather than discovered (static-sweep
  provenance `scratch/verify_look_ranking.ts` / `_rsweep.ts`; the measured
  consequences are recorded in CONCEPT §7's variant-family section).

**Optimizer (v2 — played-out trajectories)**
- Every trajectory is independent: its own Adam state, anneal clock, plateau detector; no
  mid-run adoption or culling; a plateaued/capped trajectory freezes as an endpoint and its
  slot restarts (alternating fresh-random / mutation-of-best-endpoint) until maxRestarts.
- Session result = best endpoint by exact score; convergence detector fires on score plateau
  even while parameters drift along the invariant valley; `byCap` distinguishes step-cap
  endings from genuine plateaus.

**Penalties**
- Data-ink (on by default): ≈ 0 for golden bars (salient carriers carry relations), high for
  salient random figures; every term ≥ 0 (mean-form smoothmax ≤ max ≤ 1).
- Zero-weighted terms (`frozenDof`, `economy`) still compute sane values on hand-built inputs
  so enabling a weight has the intended effect with no code change.

**Scoring options + bonus registry (2026-12-04 — `scoringOptions`, `ui/scoringPanel`, `core/bonuses`)**
- **Defaults are the certified objective:** applying the default values reproduces every config
  field, and scores a fixed figure bit-identically.
- **read ∘ apply = identity on ACTIVE options** (200 random value maps); **inactive options are
  inert** (re-randomizing hidden options never changes the composed cfg); a switched-on term
  cannot have strength 0 (it would read back as off — found by this test).
- **Gating is a tree:** each `requires` depends only on earlier options (probed by flipping
  later ones); turning a parent off hides its dependents and keeps their values.
- **Neutral preset** composes: best-only aggregation, carriers unit, both bonuses 0, data-ink
  and frozenDof 0, page term and ladder weights unchanged.
- **Prefs:** one JSON key of overrides; garbage never loads; the four legacy per-control keys
  migrate and are removed on the next save.
- **Bonus registry is bit-exact:** totals, bonus breakdowns, and full gradients are
  byte-identical to the pre-refactor scorer across five objective variants (default, weak,
  looks, inked on, coincidence off) × four figures; tape node counts unchanged.

**Run library / persistence (2026-08-05 — `persistence/archive`, `ui/libraryPanel`)**
- **Once per done-EDGE:** auto-archive fires exactly when mode transitions INTO 'done'
  (rAF loop, manual Step, or a live cap edit finishing a session) and never re-fires while
  done; a REVIVED run (cap raised at done → finishes again) re-archives iff its content
  signature differs — a content-identical re-completion is absorbed by dedup.
- **Dedup = content key:** the record id encodes seeds, optimizer, live caps, objective
  facets, endpoint count, session steps, and the best total at FULL precision
  (`Number→string` shortest round-trip); identical deterministic reruns collide on `add`
  (ConstraintError) and the FIRST record's `archivedAt`/`starred` survive. A one-ulp
  `bestTotal` difference is a different run.
- **Records are self-describing:** an archived run re-opens under its OWN stored snapshot
  (never the live objective — the loaded review mode); facets are read through the same
  `configReaders` the score panel displays with, so the library can never disagree with the
  panels. Endpoint breakdowns are NOT stored and are recomputable BIT-exactly as
  `scoreExact(figure, body.data, body.configSnapshot)`.
- **Atomic pairs:** summary (`runs`) + body (`runBodies`) commit in ONE transaction; an
  aborted write leaves neither.
- **Migration exactly once, delete-after-commit:** legacy manual saves become STARRED
  single-endpoint records in save order; localStorage clears only after every record landed
  (a failing archive RETAINS it; replays are absorbed by dedup). Garbage legacy entries are
  skipped, never blocking.
- **Export/import:** the JSON round-trip is bit-identical (figures/values element-wise);
  import ignores the claimed id (key recomputed from the snapshot — tampering cannot smuggle
  a duplicate), rejects malformed entries per-entry without touching existing records, and
  ORs the starred flag on collision (star intent is additive).
- **Star gating:** ☆ Star targets the landed record only (disabled while the async capture
  is in flight); it is RUN-scoped — the reference cell selected does NOT disable it
  (deliberately the inverse of the old Save rule).
- **Degradation:** no usable IndexedDB (jsdom, lockdown) ⇒ a silent in-memory library with
  identical semantics — one conformance suite runs against BOTH implementations so they
  cannot drift. Nothing throws; the UI never stalls on persistence.

### Scoring-v2 acceptance gates (adversarial; `scripts/accept.ts`, workflow `npm run accept`)

1. **Fixture ranking:** label-ordered golden bars BEAT value-sorted bars, nested-ray,
   value-spiral, collinear-pileup, and random figures — the audit's winning degenerates,
   kept forever as regression fixtures.
2. **Monotonicity:** adding a matching carrier never lowers a relation score; one
   perfect+salient carrier beats many mediocre ones.
3. **Salience:** a sub-threshold (sub-pixel) perfect carrier earns ≈ 0; growing its spread
   recovers it monotonically.
4. **Signed ratio:** mirrored bars score full ratio; mixed-sign carriers don't; no NaN
   anywhere (degeneracy suite preserved).
5. **Sessions on seeds 1..6:** some salient carrier reaches τ_sym ≥ 0.9 for order AND some
   salient carrier reaches ratio ≥ 0.9 for sales (division of labor), and segment dumps look
   legible. (Runs the real optimizer; gate 5 always runs in `npm run accept` and hard-fails.)
6. **`npm run check` fully green; gradcheck passes** (LSE & smooth-abs built from existing
   gradchecked primitives).
7. **Exchange invariance (sorted census, 2026-07-16):** swapping the stored endpoints of
   random subsets — on random figures AND the goldens — changes the total and every
   Breakdown leaf by exactly zero, bit-exact; the scrambled golden ≡ golden; ∇S at a
   relabeled twin is the permuted ∇S. A census change re-runs gates 1–6 in full (the
   promotion-protocol re-certification).

---

## Workflows (Principle II)

Define these as scripts/tasks so neither building nor verifying costs context:

- `dev` — run the app live.
- `test` — full adversarial suite (Vitest).
- `test:watch` — during construction.
- `check` — typecheck + lint + test, the pre-"done" gate.
- `bench` — steps/second and convergence-rate report from a batch of seeds (headless).
- `gradcheck` — autograd-vs-finite-difference report over the primitives and the full score;
  verifies the AD engine.
- `accept` — the scoring-v2 adversarial acceptance gates (§Verification above); gates 1–5
  all run unflagged and hard-fail (`--quick`/`--seeds=` exist for debugging only; final
  acceptance runs the full script).

Prefer invoking these over re-deriving. If a construction step repeats, make it a workflow
before doing it twice.
