# PROGRESS.md — Living State

Single source of truth for *where we are*. Read this first every session; append to it in
the same session that work happens. Never reconstruct state that belongs here.

---

## Status: ✅ v2 — audit-driven redesign of the objective, optimizer, and UI (2026-07-01). Gates: `npm run check` + `npm run accept`.

CONCEPT.md §§5–8 and ARCHITECTURE.md are canonical for the v2 math; the build spec
(`handoffs/2026-07-01-scoring-v2-design.md`) is now a historical record.

### 🔄 VISUAL STRATEGIES stage 2: the Reader, hand-written strategies, the step-through player (2026-12-28)

Gabriel (2026-12-28, viewing stage 1): make SWEEP optional (or drop it), and give a dynamic
display to step through a routine and watch the moves and memories. Built:
- core/vision/reader.ts: the Reader (fixation, VM ≤ markCap, WM ≤ wmCap) and primitives; every
  op appends a Step (op, phase, words, fixation, mark, path/constructed line, distractors, cost,
  VM/WM after). Cost = Σ steps (unit + hold × WM held). Sweep refused unless
  config vision.reader.ops.sweep (default false). Config: vision.reader, vision.cost, vision.check.
- core/vision/routines.ts: count (nearer end, subitize ≤ 4 standing alone), trace (1 + crossings),
  line scan, sweep. alignmentItems places a mark at its end ON the line (the drawn ink when there
  is one): fixed L-rail lines of small value lying almost along the floor.
- core/vision/strategies.ts: bars Q1/Q2; slope graph and L-rail Q1/Q2 (one two-rail factory);
  flopped bars Q1 (sweep | rounds up the wall) and Q2 (sweep | one pass counting shorter bars).
  KeyCase.scale gives the value scale (affine, so angle cases fit later).
- core/vision/run.ts: run + check against the data; summaries over datasets.
- Strategies tab: query, strategy, "Sweeps allowed" (tab-local), player (⏮ ◀ play ▶ ⏭, scrubber,
  ←/→, step list), step panel, WM/VM slots, comparison table (right n/12, mean, worst), overlay.
- Tests: core/vision/strategies.test.ts (14): every strategy right on every query of 30 datasets of
  each family; cost recomputed from config units; each unit's marginal effect = its uses; sweeps off
  → no sweep step and sweeping strategies unavailable; caps enforced (tighter caps break the rounds
  and Q2 marking); storage order invisible; nearer-end symmetry; subitizing; trace = 2 + crossings;
  flopped sweep passes over exactly the n − ρ longer bars; flopped > bars on average (not per query:
  Q2 at the smallest value is cheaper on flopped bars, which find Y directly on the wall).
  app.test: the player steps, totals and verdict match runStrategy; sweeps are the tab's own switch.
- Mean costs (spaced data, default units, over all 12 months): bars Q1 19.1, Q2 27.2; slope graph
  30.3 / 30.6; L-rail 29.4 / 29.8; flopped bars without sweeps 266 (Q1 rounds) / 104 (Q2 pass),
  with sweeps 47.4 / 51.8. Without sweeps flopped Q2 is one pass (~n), not k·n, because Measure
  reads lengths directly.
- NOT YET: dot plot, spokes, angle and polar flopped, scattered bars. The dot plot without sweeps
  needs 2D search, which marks every visited dot: over the cap of 4 (question for Gabriel).
- NEXT: Gabriel's review of the player; then the remaining cases; then stage 3 (finder).

### 🔄 VISUAL STRATEGIES stage 1: the reader's scene + the Strategies tab (2026-12-26)
Gabriel: "id like to work on the visual analysis bit"; agreed the pre-build choices (scene
representation, average over k + worst case, Q1–Q3 separately + equal-weight total, visual marks
capped at ~4 with VM < WM from regeneration cost; clearance trace, mark cap, pop-out, count step
as config) and asked for a visualizer early, "so I can see the strategy at work, and visually
verify that it works". CONCEPT §11 has the theory pointers, decisions and the six stages.
- core/vision/scene.ts — buildScene(figure, cfg): marks (strokes, dots ≤ coincideTol, frame axes
  as ink when vision.scene.axes), points (ends within coincideTol), contacts, crossings (interior,
  away from ends, acute angle), overlaps (longer mark is the reference), alignments, and
  clearanceAt / clearanceProfile. config.vision.scene: coincideTol 2, alignTol τ 4 (2% of the page
  width), minAligned 3, clearance {floor 2, samples 33}.
- Alignments are DECLARATIVE (closed under their own least-squares fit); the pair-line search only
  proposes candidates. The first, path-dependent version failed the rotation test (a valid
  13-point floor alignment found in one orientation, not in a rotated copy).
- core/vision/keyCases.ts — the nine key cases as production rules: bars, dot plot, spokes
  (recipes); slope graph (cases.slopeGraph); scattered bars (the MV bank's ±30% baseline);
  flopped bars, L-rail slope graph, angle-flopped cousins, polar flopped chart (canonical layout;
  config vision.keyCases {angleRange, polarOuter}).
- ui/strategiesTab.ts — the Strategies tab: case, data family, seed, τ (the tab's own), smallest
  alignment drawn (default 6), layers; summary table and alignment list (click a row to draw it
  alone); data table.
- Tests: core/vision/scene.test.ts (31): storage/endpoint-order invariance on every key case and
  random figures; slope graph and L-rail crossings = the rank/value inversions (closed-form check);
  random-figure crossings against an orientation-sign predicate; tolerance edges (merge, dot,
  contact); alignments bounded, maximal, ordered, planted ones found, zigzags refused; rotation +
  translation + scale invariance with scaled tolerances; clearance against dense sampling, zero at
  crossings, never larger with more ink; key-case structure (feet on the floor, both rails, hub,
  scattered bars have no baseline). app.test: the tab's counts equal buildScene; τ is local.
- The full suite caught a real regression: the new `vision` config block changed the database's
  structural signature, so the bundled scores were no longer found (Database/Systems tabs showed
  "0 of 826 scored"). `vision` joined scoreDb's NON_SCORING list (it must leave that list for
  whatever the stage-6 scoring term reads); a test pins that no vision setting moves the signature.
  After the fix all 101 app tests and database.test pass (run in smaller parts; the cloud box runs
  out of memory on the parallel suite). Still failing, unrelated to vision: lookAggregation §6.1
  bit-exact (pre-existing on Linux) and the long hopSession/session runs (timeouts here).
- Finding for Gabriel: at τ = 4 the scene finds many ACCIDENTAL alignments (3–9 points) in every
  figure (e.g. 54 on the polar flopped chart, whose outer ends on one arc are cut into chords).
  They cannot support a strategy that must be correct on every dataset, but τ (open question) and
  whether found alignments should include circles/arcs are his to settle.
- NEXT: stage 2, the cost model (primitives + composites as config units) and hand-written
  strategies for the key cases, played step by step in this tab.

### ✅ The bundled database as two files: JSON + compressed binary scores (2026-12-20)
Gabriel: "why has the upload gotten so big? is there needless duplication?" Audit: no needless
duplication — identical columns were already stored once (960 term slots → 125 columns), all 96
tables are reachable setups. PR #16 doubled the file (39.1 → 77.4 MB) because every setup is now
stored under both the Evolver and the System score (strict mode changes the fidelity terms, so
the columns differ). The waste was the format: base64 text (+33%) of float32 that gzip can't
squeeze. Gabriel chose "Compressed binary, exact".
- persistence/scoreDb.ts: the column form is now v3 — `packColumns` → { meta (JSON-safe),
  data (every column's float32, byte-plane shuffled) }; `unpack` reads meta + data. Dedup is by
  exact bits (hash buckets + bit compare). The v2 base64 form is gone.
- persistence/databaseBundle.ts: the bundle on disk is `database.json` (no score values) +
  `database.scores.bin` (gzip of the column bytes, CompressionStream — same code in browser and
  node). `loadBundledDatabase` (Database tab, tests, scripts/variants.ts); `bundleFiles` +
  `scoresFileOf` (scripts/database.ts --merge writes both files).
- src/testServeFiles.ts (vitest setupFiles): under jsdom, Vite points the asset URL at the page's
  origin; the setup serves those requests from disk so the app tests load the real bundle.
- Size: 77.4 MB → 2.6 MB + 34.0 MB. Rebuilt 2026-12-23 from PR 23's rescored bundle (75.0 MB,
  121 columns): 2.6 MB + 31.4 MB, again bit-identical by the same check. The built app's database chunk also drops from 77 MB to
  2.6 MB JS + a 34 MB binary asset.
- Migration of the current bundle was a straight column copy (no rescoring); an independent
  Python check confirmed all 125 columns bit-identical and every other field unchanged; the
  Database tab's rows match main's exactly in the browser (dev and production build).
- Tests: persistence/databaseBundle.test.ts — bit-exact round trip on −0, subnormals, float32
  extremes, NaN = no cell, one-ulp neighbours kept apart; truncated/padded bytes refused; the
  bundled columns are all used and pairwise distinct; each file < 80 MB. Mutation-checked (a
  shifted unshuffle and a loosened length check both fail the suite).
- Headroom: each new structural switch still doubles the setups (~+34 MB of scores), so one more
  fits; beyond that, the 16-bit or out-of-git options from the audit come back.

### 🔄 WORKBENCH step 23: agreement counts each visible fact once (2026-12-22)
Gabriel liked dropping "one point read twice" agreement if it follows from a principle. Derived
readings (Measurement.derived) form no agreement pairs: config bonuses.coincidence.derived =
'exempt' (default) | 'paired'; coincidence.ts `pairable`. CONCEPT §7 "Agreement counts each visible
fact once" has the measurements (tilted bars now lose agreement: 15° right 0.217 → 0.145; slope
graph 0.093 → 0.007, an open point). fixtures.gradedObjective keeps 'paired' for the pins. Tests:
bonuses/derivedAgreement.test.ts (6). NEEDS: the database rescore (held until this is settled,
then run once with PR 19's).

### 🔄 WORKBENCH step 22: meaningless variation redefined — surplus over what the data fix (2026-12-20)
Gabriel: "variation that's fixed by the data is never penalized; variation that occurs, not fixed
by the data, is penalized; variation that comes from being fixed by the data derivatively is not
penalized" — general, at every measurement level, not fitted to cases. He agreed all five
recommendations of the audit (Claude Doc "Meaningless variation: audit and proposed definition";
literature notes in project files meaningless-variation/). CONCEPT §8 "redefined".
- penalties/surplus.ts: licensed images (order → equal steps; values → affine; or held still);
  a reading's charge = s · min over images of the surplus gate at Weber fraction w₀ =
  dataInk.weber (0.05) — order surplus read step to step (Gabriel's choice 4).
- penalties/descriptions.ts: descriptions = 4-reading sets that fix a segment, found mechanically
  (generic Jacobian rank, detTol). At the figure each gets a graded FIT (smootherstep on the
  row-normalized |det|, ½ at conditionTol 0.1 over the band ±conditionBand 0.5, mean over items:
  exactly 1 when well separated, so the misfit — a constant on the tape — hides no gradient;
  an odds gate's tiny nonzero misfit broke the gradchecks). spuriousness.ts: penalty = min over
  descriptions of [mean charge of its 4 readings + (1 − fit)], searched lazily (sorted, early
  stop). Hard mins; graded fit keeps it continuous (pass/fail made L-BFGS worse). Parts = the best
  description's 4 readings plus 'description misfit' (parts now SUM to the value; caseCell
  updated). 'perReading' kept (dataInk.definition), and fixtures.gradedObjective (the pins'
  objective) uses it.
- Case study 2 'meaningless-variation' (16 figures; its slope graph is built by the production
  rule directly, pinned equal to the solver's canonical drawing — the solver cost 0.6 s a figure). Raw penalty, 10 datasets: bars, spokes, slope
  graph, lifted bars, height = rank, sub-threshold wobble/lean: 0; random/log spacing, shuffled x:
  0.25 (one free degree of freedom of 4); large wobble 0.16; strong lean 0.07–0.19; √value 0.2;
  gaps = values 0.13–0.2; uneven spokes 0.01–0.08 (spokes' item visibility ≈ 0.4).
- Systems: extract.fitScale's ordinal levels are the least-squares EQUAL-STEP fit to the sorted
  readings (uneven levels are now surplus), and idealize phase 2b keeps the levels at priority
  weight. Floating / mid-anchored bars redraw with a −0.2 bound: near-end distance also claims
  order at equal steps, so x can't be even too (follow-up: solve both claims together).
- Tests: penalties/surplus.test.ts (36): licensed images, descriptions (generic and at-figure),
  bank verdicts, no dilution, exchange symmetry, exact = differentiable, finite gradients, parts
  sum, continuity (400-step paths, jumps < 0.02), perReading still charges bars. salienceGate:
  under surplus both page goldens outrank the trap. Pre-existing on main (unchanged): lookAggregation
  gradScore leaf 3; hopSession SEEDED DETERMINISM and session.test time out on this machine.
- Evolver: seed-2 short run still reaches division of labor (ord 1.000, ratio 0.958; old 0.968);
  per-eval cost value+grad 40 vs 39 ms.
- NEEDS: database bundle rescore (every setup's signature changes) — on Gabriel's Mac.

### ✅ WORKBENCH step 21: end readings are charged once (2026-12-18)
Gabriel: the slope graph's end-x charge is an artifact — "fix the artifact. In a principled way";
the meaningless variation in tilt is real. Chose "Count each visible fact once".
- Finding: under penalties at 2 the slope graph paid ≈ 0.12 for lower-end x / upper-end x (each
  ink ≈ 0.39: they jump between the rails whenever a line's tilt flips / ↔ \\). Bars paid ≈ 0.02
  for the same kind of artifact (a vertical bar's ends tie on x, so left/right-end y are muddled).
- The four cross-selected ends are functions of left/right x, lower/upper y and the tilt's sense
  (test: read exactly, they equal the matching base reading on 30 random figures). They are now
  DERIVED (`Measurement.derived`, `Carrier.derived`); the data-ink penalty leaves them out of its
  mean entirely (`config.dataInk.derived = 'exempt'`; 'charged' = the old rule). They still carry.
- Tests: `core/penalties/derivedInk.test.ts` — switching the derived readings on moves the
  penalty by exactly 0 (exact + differentiable paths, random figures, slope graphs); under
  'charged' the same switch moves it on 12/12 figures; slope graph reward unchanged.
- Database bundle rescored here (every setup's signature changes; 4 cloud shards, ~45 min, via
  an enum report rebuilt from the old bundle). Penalties at 2, exact systems, families:
  log-spread — slope graphs #19 → #15 (1.232 → 1.304); bars #1 either way (db vertical bars 1.672,
  built-in Bar chart 1.667 — the built-in's 0.03 lead over its db twin is gone). Spaced — slope
  graphs #29 → #26 (1.151 → 1.230); Bar chart #1.
### 🔄 WORKBENCH step 20: two scores — Evolver and System; the baseline (2026-12-18)
Gabriel: "two different scoring systems … for scoring the systems … ignore all systems that don't
give perfect answers"; a baseline "carried at least once" a system must reach to be considered;
the smooth step on "every single thing you could be carrying". CONCEPT §6 "Two scores".
- config.strict {on, pass 0.98, sharpness 1000}: rungs.ts rungCredit/rungCreditValue step every
  rung under the System score (Evolver = strict off, the old objective bit-exactly).
- Breakdown.relations[].carried + Breakdown.baseline (exact path); RawTerms.carried, stored in
  both packed forms; recombine ignores it. rank(…, opts {by, minBaseline}); RankRow.baseline.
- structuralSetups stores both scores (96 setups); the view gains System/Evolver, "only systems
  that reach the baseline" (default on) and "rank by baseline only". Database: baseline column;
  Systems cards: baseline or "below the baseline"; score panel: baseline n/2.
- scripts/database.ts --from-bundle: rescore the bundle's own systems without enumerating.
- Measured (10 datasets, penalties at 2, exact systems): 310 of 821 reach the baseline; System
  score top: built-in bars 1.514, vertical bars 1.495, horizontal bars 1.495, leaning sticks 1.452.
- Tests: core/systemScore.test.ts (16); app tests updated for the baseline column and cut.
- Bundle rescored on Gabriel's Mac (`--from-bundle`, 11 shards, ~15 min): 1,113 systems × 100
  datasets × 96 setups, 77 MB (GitHub warns over 50 MB; 100 MB is the hard limit — another
  doubling of setups will not fit). Default view: 251 of 826 shown systems reach the baseline.
  The merge step needs a larger Node heap (shard files ~1.9 GB).

### ✅ Case studies (2026-12-17, Gabriel: "a sequence of examples with different scoring analyses … for a presentation")
- `core/cases/cases.ts`: a CASE = fixed figures (recipes, so not only database systems) × named
  scoring SETUPS (a patch on a built-in preset, written through scoringOptions; a penalty a setup
  switches on is at `config.cases.penaltyStrength` = 2). Scores always come from the current
  theory: the display dataset (seeds.data) term by term, plus mean ± 95% over `config.cases.datasets`
  (100). Readings: the database's (databaseCfg).
- Case 1 `bar-spacing`: even / random (± `cases.barSpacing.jitter` of a step, fixed seed) /
  log-compressed (∝ log(1 + c·i), c = `cases.barSpacing.logCompression`) bar charts, under Neutral
  and Neutral + meaningless variation. FINDING: the score is blind to spacing. Neutral 1.964 for all
  three (means of 100); + meaningless variation: even 1.718, random 1.717, log 1.732 (log slightly
  BETTER: fr·mid angle varies less). Label order is ordinal, so any order-preserving x reads
  perfectly (q = 1), and the penalty only charges readings that carry nothing.
- The data-ink penalty now reports its per-reading PARTS (penalties/registry `partsExact`,
  `PenaltyTermExact.parts`; valueExact = mean of the parts, so the explanation cannot drift).
- Case studies tab (ui/casesTab.ts) and `npm run cases` (case-studies/<id>.md, a self-contained
  <id>.html page for viewing and printing, SVGs, and a dated record in case-studies/records/), from
  the same evaluation. A case may carry a dated `analysis` (prose) that both write-ups print.

### ✅ WORKBENCH step 19: the Systems tab scores from the database (2026-12-17)
User: "the systems tab should get all its scoring options, and the score data, from the database,
so they can be freely compared". Before, it scored on its own: the app's switched-on readings,
seeds 1..n of the app's data family, the Scoring panel without the view, no bins.
- ui/systemScores.ts: ONE object for both tabs — the view (data family, penalties at 2, bins α),
  the setup it stands for (databaseCfg + family + view strengths), the bundle under your own
  scores, the background fill, which systems are ranked (twins, figure-space ban) and the ranking.
  The Database tab is now a view of it; mountScoreView draws the same three controls on both tabs,
  bound to the one view (a change on one tab shows on the other).
- Systems tab: cards are described under that setup (database readings, whatever the app has on);
  a card's score is its database row (mean, ±95%, bin; a built-in that is a bundled system is that
  row). Compare reports from the stored scores (census.censusFromDb: ranking, wins and term gaps
  recombined from raw terms, terms.termsOfRaw); the per-reading gaps, not stored, are then scored
  by the census on the same setup, datasets and drawings. The dataset-count box is gone (the
  datasets are the database's). A system the database bans (draws below/left of the axes) is
  marked "not ranked" and refused by Compare.
- census.censusSteps now reads datasets in the cfg's data family (seedToDataSet(seed, cfg)).
- Tests: termsOfRaw = termsOf under every preset and random weights; censusFromDb = runCensus on
  ranking and term gaps in both families; app tests pin card score = Database row, the shared view,
  and Compare's means = the cards'.

### ✅ UI: every control in the tab that uses it (2026-12-17, Gabriel: "all controls within each appropriate tab")
- The run controls (Run/Pause/Step/Reset, figure + data seed, max steps, plateau eps, Star, Load
  file) moved from the app header into a strip at the top of the Evolve tab; the header holds only
  the title.
- Sandbox, Systems and Competition each OWN a dataset (`ui/dataSeedControl.ts`): a data seed field
  + 🎲 in the tab. Changing one never restarts the evolution or moves another tab. Hand-offs carry
  their data: "Open in Sandbox" from Evolve, Systems, Competition, Database and Gallery passes the
  figure's data seed and the Sandbox switches to it (replaces the old "set the data seed" note).
  Competition starts on its stored competition's seed and reads each kept figure on the seed it
  competed on. Database and Gallery have no data seed (their datasets are fixed per row/claim).
- Competition's "steps each" defaults from config, no longer from the Evolve tab's max steps.
- The Scoring panel's pending marks + "applies on Reset" hint show on Evolve only
  (`ScoringPanelState.showPending`): every other tab scores under the panel's values at once.
- Tests: app.test.ts "every control lives in the tab that uses it" (7).

### 🔄 WORKBENCH step 18: system families; endpoint readings and the slope graph (2026-12-17)

- **Families** (Gabriel: "a rigorous way of sorting these into families"): `core/systems/families.ts`.
  A system's family is what the data controls in its drawings, read in the figure's own geometry
  (names.ts shapeOf): parallel segments → position across · length · placement along; angled →
  angle · length · anchoring; strung between two axes → what each end follows. A quantity counts
  as following the values / order / held still only if it does in EVERY drawing on the first
  `systems.database.familySeeds` (5) datasets. Style left out: orientation, where still parts sit.
  Within a family, x/y twins = drawings equal under x ↔ y on every family dataset. Stored per
  bundle system (`npm run database -- --families <bundle>`; the merge does it too). 451 systems →
  52 families, 424 twin classes (old bundle). Database tab: "group by family" (default on), one
  row per family (its best system), "+n more" opens the rest, x↔y twins tagged.
- **Vertical vs horizontal bars (gap 0.007)**: the bars ARE exact x/y twins; the score is not
  swap-symmetric only through fr·mid angle — bearings are counter-clockwise, so the swap reverses
  how the mid angle accidentally tracks rank, and meaningless variation charges it differently.
- **Endpoint readings** (Gabriel: slope graph, "we'd want the symmetric version"): four
  cross-selected parts (types.ts CrossPart) — left-end y, right-end y, lower-end x, upper-end x:
  the endpoint picked by one projection, read in the other, through the paths.ts soft-selection
  blend (bit-exact under endpoint exchange; a tie reads the midpoint). Census: 32 live of 64.
  Off by default in the app (config carriers.disabled; a saved readings set gets readings added
  after it was saved switched off — prefs knownCarriers), ON in the database (13 readings).
- **Slope graph**: exactly drawable over left x, right x held still + left-end y = rank, right-end
  y = value (score 1.45 on dataset 1); NOT drawable over lower/upper y (test). Named "slope graph".
- BestAssignment now draws only from the active census (it used to throw on a disabled reading).
- Re-enumerated over 13 readings on Gabriel's Mac (34,250 specs, 8,082 feasible → 1,113 systems,
  62 families; 35 min on 15 shards). Penalties at 2, log-spread: #1 is a LOOSE system (leaning
  sticks, still tilt not held exactly; 293/1,113 are loose), bars next (1.645); slope graphs in
  family #18. Exact systems only: bars #1; on spaced data flopped bars #1 (1.625 vs 1.613).
- Database tab background fill: it re-ranked the whole database (~0.3 s per ranking, twice) on
  every 30 ms tick, so a new setup took many minutes. Now each ranking is memoized per setup's
  write count (filling a new setup leaves the Default bins alone) and redraws are throttled to
  `systems.database.fillRenderMs` (1 s). Test's 11 systems: ~35 s alone.
- "Exact systems only" switch (Gabriel chose "a switch in the tab"; config systems.database.exactOnly,
  default on): hides bundle systems whose representative drawing lets a held-still reading drift
  (FoundSystem.loose > systems.solver.exactTol; 293 of 1,113). Built-ins' rows and yours always show.
- `npm run check`: 8 failures as on main (lookAggregation grad pin, 6 hopSession timeouts,
  session division of labor), the rest green.
### ✅ WORKBENCH step 17: 100 datasets, two data families, visibility switch, rank bins, plain names (2026-12-16)
User: visibility "as something we can turn off and on"; "a choice of datasets" (today's and
well-spaced: "pick a minimum difference … so they can be randomly chosen" and the flopped chart
is not penalized); penalties (meaningless variation, ink on page) at 2 as "the default view for
the score sheet"; "increase the dataset to 100"; "bin the results using statistical reasoning …
then rank by bin"; α adjustable in the viewer, no margin; "intuitive names" for the systems.
- Scoring option itemVisibility (core toggle, salience.occlusion.on): a structural switch, so the
  bundle stores both settings.
- Data families: dataInit.distribution 'spaced' = uniform values no two closer than
  dataInit.minGap (0.05) of the range (≥ 4 page units drawn: the flopped chart's V = 1 on 30/30).
  config systems.database.families ['logUniform', 'spaced']; database.familyCfg/familyOf; a family
  is part of the setup signature (dataInit is), structuralSetups crosses switches × families (48
  setups); scoreSystemsSteps draws once per (family, seed). Database tab: "data" chooser.
- View: systems.database.view = { meaninglessVariationStrength: 2, onPageStrength: 2 }, applied by
  the Database tab while "penalties at 2" is ticked (default); the Evolve page is unchanged.
- Bins (core/systems/bins.ts, core/stats.ts): leader binning — bin 1 = best mean + every system not
  shown worse by a one-sided paired t-test (H0: leader − X ≤ margin = 0), Holm-corrected at α
  (systems.database.bins, 0.05); repeat on the rest. RankRow.bin; the tab's first column is the bin,
  the Default column the bin under Default; α on a log slider 0.001–0.2 (re-bins instantly).
- Names (core/systems/names.ts): read off the reference drawing's geometry (parallel or not, along/
  across tracks of start, end, length, position vs values/order): "vertical bars", "raised …",
  "hanging …", "horizontal flopped bars", "staircase bars", "dot plot", "spokes", "fan",
  "leaning sticks on a baseline (angle = value)", …; foundDefinition names bundle systems so.
- Storage: bundle scores in a column form (persistence/scoreDb packColumns, version 2): each term of
  each setup table is a column over (system × seed), identical columns stored once, float32 base64
  (the 10-dataset bundle: 4.6 MB → 0.44 MB; 96 columns → 17 distinct).
- datasets 10 → 100.

### ✅ WORKBENCH step 16: the flopped bar chart; one row per system (2026-12-16)
User: "I'm still not seeing the flopped version--- bar lengths (along the X axis)= ordinal rank, bar
starting height (along the Y axis) = value", and "a bunch of reduplications, e.g. of a bar graph,
where one starts at X=0, one starts at x=1".
- The flopped chart (left x still at 0, length = label order, height = values read as near
  distance / upper y) was in the step-15 bundle but drawn with its order lengths from 45 (bars
  52.5…135, off the page). Three causes, each fixed where it arises:
  1. canonicalize: the spec's own free drawing fell left of the axis, so the at-axis exact drawing
     was its banned mirror. Now its reflection (|·|) is tried as a start too, and a screen that lands
     outside the figure space (by more than systems.enumerate.screenSpaceTol = 1) tries the next
     start instead of being polished and banned.
  2. betterRepresentative: among exact drawings of one system key, order starting on the axis now
     beats a higher score elsewhere (the start-45 spec had scored higher).
  3. idealize construct: near distance is blind to sign, so on 2 of 10 datasets the per-segment
     construction landed the bars at y = −value (system banned). A segment that holds but leaves the
     figure space is no longer accepted while another start remains; it stays the fallback. Drawings
     already inside are unchanged bit for bit. define.realizeInSpace also re-solves from the
     reflected drawing when a solver drawing leaves the space.
  Result: outOfSpace specs 535 → 35; bundle 471 systems (was 440); the flopped chart ranks #304 of
  480 under Default (0.895). Against db bars (1.850): agreement bonus 0.05 vs 1.15, sales 0.52 vs
  0.81, order 0.49 vs 0.87, item visibility V = 0.66 (bars at nearly equal heights cover each other).
- Duplicates: the built-in Bar chart, Dot plot and Spokes ARE bundle systems (same system key read
  off their drawing of the reference dataset); the built-in recipe draws the first bar on the axis,
  the canonical drawing one order step off it. database.bundleTwins finds them; the Database tab
  ranks each once, under the canonical drawing, named and tagged as the built-in ("Bar chart ranks
  #…" points at it).
- Tests: the enumeration shard test now takes ≈ 240 s alone (timeout 420 s); bundle tests check
  "on the axis" to the solver's exact tolerance rather than to 1e-6.

### ✅ WORKBENCH step 15: no negative coordinates; a reader must find each item (2026-12-16)
User: "we're getting a lot of noisy variation from allowing negative x/y values … i propose we just
don't allow negative x,y values", and a collapsed figure (every segment on one horizontal line, the
short ones inside the long ones) that "should be caught by the threshold".
- Diagnosis: the threshold judges each READING's spread; a collapsed figure's readings all spread
  widely, so it passes. Not caused by dropping the rescale: under k = 1 (PR #9 bundle) collapsed
  systems already sat ≈ 0.20 below bars; before this step the worst (#17, 1.700) sat 0.15 below.
- Item visibility (core/occlusion.ts, config salience.occlusion, CONCEPT "A reader must find each
  item"): per item, the exposed fraction e_i of its own ink (cover ½ at one stroke width w = 2,
  k = 4); found if half exposed OR ≥ 5 units exposed (pass/fail, either-or); every salience × V =
  mean found. V = 1 to float precision for bars, floating bars, dots, short bars. One Value node over
  the 48 leaves, differentiated on the canonically oriented figure: exchange-bit-exact (value and
  gradient). The system READER (extract.readCfg) reads roles with it OFF — reading through it made
  partly hidden systems vanish from the enumeration instead of ranking low.
- Figure space (config figureSpace.nonNegative, tol 1e-3; figure.inFigureSpace): enumeration
  canonical drawings must be non-negative (535 of 1,055 uncanonical specs had exact drawings only
  with negative coordinates — report field outOfSpace); the database bans any system whose drawing
  on some dataset goes negative (72 enumerated systems; built-ins mirrored-bars and dial), and the
  Database tab leaves banned built-ins/library systems out. The score, page and evolver are
  unchanged. Test data are strictly positive (10–1000).
- Off-switch: occlusion.on = false is the old objective bit for bit; fixtures.gradedObjective and
  noOcclusion carry it; pin files and angle/solver tests on fans, dials and pile-ups run with it off.
- Rebuilt bundle: 440 systems + 9 built-ins, 10 datasets. Default: db vertical bars 1.850, db
  horizontal bars 1.848, built-in Bar chart #3 1.843; then mid-anchored bars 1.687. Swapped bars
  fell #5 → #37 (1.551; bunched small values overlap). Collapsed systems now at the very bottom
  (≤ 0.12). Penalties at 2: db vertical bars #1 in 36/36 variants, the built-in #2 or #3.
- Known: spokes (quarter-turn fan, small values) V ≈ 0.39 — short spokes lost in the hub; the
  hopSession contract tests time out at 30 s here, as on main.

### ✅ WORKBENCH step 14: the agreement bonus stops docking short bars (2026-12-15)
After step 13, swapped-bar systems led bars by +0.03, entirely through the agreement bonus: its
per-item ink gate ‖disp‖²/(‖disp‖²+θ_ink²), θ_ink = 5, docked a bar chart's SHORT bars (small
values) while swapped bars' lengths are evenly spaced order levels. User: "It seems weird to
penalize shortness … a data set with a bunch of low values would lead to a low score?"
- Tried and dropped: a single 1-unit gate (re-opened the whisker-dot trick: 0.011 → 0.198) and a
  point/extent split (worked, but still docked short bars in same-kind pairs).
- Shipped (config `bonuses.coincidence.inkScope` = 'figure', `inkSharpness` = 4, `eps.inkWeight`;
  `paths.inkGateOf` / `inkWeights`; CONCEPT "Ink is judged across the whole figure"): the figure
  gate G = ρ⁴/(1+ρ⁴), ρ = mean‖disp‖²/θ_ink², and the ink-WEIGHTED overlap G·Σ ov_i·w_i/(Σ w_i+ε),
  w_i the item's graded extent. Short bars weigh little as evidence but never lower the score.
  The inked fraction uses G. Scoring option "Judge ink across the whole figure" (advanced).
- Off-switch: `fixtures.gradedObjective` (salience k = 1, inkScope 'item', inkSharpness 1) is the
  pre-threshold objective; the pin files run on it and reproduce their pins bit for bit.
  inkMark.test.ts: a low-value data set earns the same agreement as an even one (0.241 vs 0.238;
  0.032 bar by bar; totals 1.874 vs 1.882), the shortest bar counts in full, whisker dots ≈ 0 (0.0003), long ticks added
  to open the gate stay ≥ 0.28 below the golden, floating bars cannot buy upper y ≡ length, dots
  exactly 0.
- Re-derived: golden sales triple ≈ 1 (was the 0.773 mean gate), inked-fraction pins (0.792 → 1),
  spoke |run| chord 0.22 → 0.29, mid-anchor relation coincidence (its honest |rise| ≡ length is
  paid in full: 0.446 vs golden 0.585), L-BFGS bound at 600 iterations (n0/11.7), mid-anchor
  margin +0.025.
- Rebuilt bundle (942 systems + built-ins, 10 datasets). Default: the four bar charts lead — the
  database's grounded vertical bars 1.850, two horizontal bar charts 1.848, the built-in Bar chart
  1.843 (#4, 0.007 behind: layout); swapped bars fell to #5 (1.791, 0.06 behind). With the last two
  penalties at 2 the #1 system is the database's vertical bar chart in 34/36 variants (the other 2:
  a 45° figure, with uneven baselines off); the built-in is #2 wherever uneven baselines is on,
  0.016–0.049 behind elsewhere (meaningless variation from its layout — the user's stated exception).
- Side effect, not fixed: idealize-solver redraws of floating / mid-anchored bars lose 0.06–0.08 to
  their recipes (residual tilt breaks the verticality cluster on long bars; test bound −0.1). The
  database draws exactly (construct) and is unaffected.

### ✅ WORKBENCH step 13: visibility as a pass/fail threshold; ± and near-ties (2026-12-13)
User: the database's generated bar chart (#7) and the built-in one (#1) should score the same — "a
red flag the score isn't designed correctly". Cause: the graded salience gate V/(V+θ²) kept paying for
spread far past legibility, so layout constants (bars to 95 vs 80 units) moved the score by 0.074. User
chose "Threshold, drop the rescale" (the fit-to-page branch claude/vector-scale-1797227300 is shelved).
- `score.ts` gateValue/gateExact: s = ρᵏ/(1+ρᵏ), ρ = V/θ², config `salience.sharpness` = 4 (θ stays the
  half point; k = 1 is the old expression bit for bit; `sharpnessOf` defaults a config lacking the
  field). Scoring option "How sharp the visibility cut is" (Visibility group). salienceGate.test.ts.
- The system READER stays on the graded gate (`systems.readSharpness` = 1, extract.ts): at k = 4 one-
  dataset accidental agreements (a fan's horizontal run, a bar's midpoint distance) crossed carryQ and
  over-constrained redraws. Pin files that certify other machinery run at k = 1 (lookAggregation,
  weak-mode pins, the unwrapAtGap off-switch) — that they still pass is the threshold's off-switch.
- Re-derived: random-figure quality bound (ratio to golden), dial salience formula, ink pull at b=60,
  axis tail bound (≤ its ink overlap), floating-bars redraw gap (−0.05), gallery tuning test (k = 1).
  Gallery: "Centered horizontal bars" now holds; "Bars spread across the page" now fails the other
  way (−0.09: off-origin bars lose the distance-from-origin order readings).
- Database tab: the ± column is the 95% interval of the mean (Student t), and ≈ marks a rank whose
  PAIRED per-dataset difference to the system above is within noise (`RankRow.pm`, `tiesNext`).
  User chose to keep 10 datasets for now; per-system SD across datasets ≈ 0.03–0.05. FLAGGED by user:
  expand the database later; don't read much off fine order.
- Rebuilt bundle (943 systems). Default: built-in Bar chart 1.735 vs the database's bar chart 1.732
  (a tie — the original complaint is fixed). But swapped-bar systems (values → x and near distance,
  order → length) now lead: 1.776 / 1.776 / 1.762; bars #4. With the last two penalties at 2, bars
  are #1 in 0/36 variants (was 33/36).
- FINDING (told to user): the swapped lead is entirely the agreement bonus (+0.06). It weights a pair
  by shared ink, and a bar chart's short bars (small values) carry little ink, while swapped bars'
  lengths are the evenly spaced order levels. And the mid-anchor trap (bottom, middle, top and length
  all ∝ value) now nearly ties the page golden and beats the mirrored one (pinned as a hazard in
  salienceGate.test.ts). Next: how the agreement bonus / repeat credit pays redundancy.

### ✅ WORKBENCH step 12: angles read on their circle; exact representatives (2026-12-13)
User asked why the swapped bar chart scored so low with the last two penalties at 2, then "ok fix!".
- Diagnosis: the axial tilt θ_ax of a VERTICAL mark is π, on the atan2 cut. Constructed vertical bars
  carry ~1e-13 of x noise, so tilt read ±π alternately: salience 0.905 and 0.71 of the meaningless-
  variation ink for a reading the eye sees as perfectly still (built-in bars have dx exactly 0).
- Fix at the salience gate (`fidelity/circular.ts`, config `angles.unwrapAtGap`): an angle carrier's
  variance is read from its widest empty arc. Identity for sets that do not straddle ±π (bit-exact).
  The ordinal rung stays raw: a gap-chosen start reordered spokes (jittered spokes then outscored
  their idealized system). Off-switch reproduces the old objective bit for bit (circular.test.ts).
  Re-pinned: dial + random figures (lookAggregation §6.1, strongCoincidence weak pins), the axial-cut
  whole-figure step (now a derived bound: the salience no longer jumps and cancels the rung steps),
  the L-BFGS margin (the plateau near vertical is gone: gain 0.085 vs 0.036 in 300 iterations).
- Side effect found and fixed: with tilt still, the swapped bar chart's class picked a rule that leaves
  the baseline free (lower y within ±0.13). `extract.constantSpread` + `enumerate.betterRepresentative`:
  a system is represented by a spec whose drawing holds every constant EXACTLY, then by score
  (FoundSystem.loose). 822 of 932 systems have such a rule.
- Rebuilt bundle: 932 systems. Swapped bar chart #11 of 943 under Default (1.344; was #22, 1.306), #14
  with the last two penalties at 2 (1.029; was #63, 0.872). Bars #1 in 33/36 variants. The rest of the
  gap to the built-in bar chart (1.421) is LAYOUT, not the swap: the database's own bar chart (order on
  x, values as length, same canonical levels) scores 1.347.

### ✅ WORKBENCH step 11: every database system is a PRODUCTION RULE (2026-12-13)
User: "turn each system into a production rule … guaranteeing that the production rule basically
takes you from the data to an accurate drawing"; the score then judges what lies beyond adequacy.
- `idealize.ts` `construct`: when every term names a value per item (`determinate`: a canonical
  system), the 12 segments decouple. Each is solved alone (Levenberg on its 4 coordinates) from a
  FIXED list of starts — the previous item's construction, then `solver.constructSeeds`, the template
  last — through narrowing tie widths (`solver.constructEps` → the ink's own), first start to hold to
  exactTol wins. The drawing is a function of data + system, not of any starting figure (tested from
  three unrelated templates: identical to 1e-9). Bars and the swapped bar chart are exact to ~1e-13.
- Systems still without a drawing only have degenerate near-solutions (segments shrinking toward
  zero, e.g. left x = right x = value with tilt carrying order): reported, not faked.
- Rebuilt bundle: 6,200 specs → 1,964 drawable → 520 with no exact drawing (was 973 with the joint
  solver) → 910 distinct systems. Enumeration ~25 min on 4 cloud cores. Bars #1 in 33/36 variants;
  the swapped bar chart (x = values, length = label order) #22 of 921 under Default, #63 with the last
  two penalties at 2.

### ✅ WORKBENCH step 10: no reversed values, order off the zero, enlarge a graph (2026-12-13)
- User: "a bar graph, with bar lengths = order, and bar order = value" was missing. It was there
  (#19) but its order started at 0 → a zero-length bar can't be drawn exactly → fell back to a start
  of 45 → off the page. Order levels now sit ONE STEP above their start (k+1)·span/n: that system
  draws upright on the axis, exactly (#18 of 714 under Default; #55 with the last two penalties at 2).
- User chose "drop all reversed": config `systems.enumerate.reversed` ('none' | 'angles' | 'all',
  default 'none'); `EnumerationPlan.roles`. 6,200 specs → 1,964 drawable → 703 distinct exact systems.
  Enumeration ~45 min on 4 cloud cores, scoring ~2 min. Variants: bars #1 in 33/36.
- Database tab: click a thumbnail → a pop-up with just the graph (whole page, axes) and its defining
  readings; closes with ×, Esc or a click outside.
- Next (approved): every system as a guaranteed PRODUCTION RULE — per-segment construction (with
  exact levels the segments decouple: 4 equations, 4 unknowns each, many starts).

### ✅ WORKBENCH step 9: canonical, EXACT system drawings + all scoring setups + variants (2026-12-12)
User: "the point of moving to systems … is so that we can fix expressive adequacy — any reading that
is supposed to carry an order/value must do so perfectly" (the step-8 drawings showed evolved quirks:
lumpy spacing, common leans, bars wobbling off the baseline).
- Root causes: (1) "drawable" meant within σ_eq (5 page units); (2) ordinal targets enforced order
  only and level-free constants took the random template's level; (3) the solver held the READER's
  readings, which sort endpoints with smin/smax (census.epsSort = 2), so "lower y = 0" floated each
  bar ≈ 1/h above the axis.
- Canonical drawing (enumerate.ts `canonicalize`, `standardLevels`, `Spec.canonical {still, start}`,
  config `systems.enumerate.canonical`): order at EXACTLY evenly spaced levels from the axis
  (`Correspondence.exact`), held-still readings at standard levels (positions 0/½/1 of the order span;
  tilts 0/45/90/135° — the axial reading is the doubled angle; bearings 0/45/90°), the score picking
  the combination; other order starts only if none holds. Angle value scales keep a margin off both ends.
- Exact (idealize phase 3, config `solver.exactTol` 1e-4 σ_eq, `polishFrom`, `polishRounds`,
  `drawEpsSort` 0): proximal re-anchored polish on the ink's own readings (`Measurement.extract(…,
  epsSort)` override; the score path is untouched). Canonical drawings must hold to exactTol.
- Rebuilt bundle (version 2): 14,133 specs → 3,791 drawable within σ_eq → 1,959 with no exact
  canonical drawing (sampled: most only ever held approximately) → 1,226 distinct systems; scored on
  10 datasets under ALL 6 distinct structural setups (`structuralSetups`). Enumeration ~2 h on 4
  cloud cores (was 10 min), scoring ~4 min.
- `npm run variants` (scripts/variants.ts): 36 switch combinations, meaningless variation + off-page
  at 2. Bars #1 in 28/36 (tied with Mirrored bars in the all-off one); every loss has uneven baselines OFF and agreement ≠ "same number"; the
  rival is the centered horizontal (butterfly) chart. With uneven baselines on, bars win 100% of
  datasets in every variant; runners-up there include a degenerate all-overlapping figure (left x
  values reversed, lower/upper y held at 90, length order) — a gallery candidate.
- Finding (not changed, user's call): with census.epsSort = 2 a perfectly grounded bar reads lower y
  ≈ −ε²/(4h), so the score sees a slightly uneven baseline that the ink does not have.

### ✅ WORKBENCH step 8: the Database tab — every complete system over 9 readings (2026-12-12)
User ask: "a database of all possible systems … a database tab … we don't need all possible
readings, just these": left x, right x, lower y, upper y, fr·near dist, fr·far dist, length, tilt,
fr·mid angle (config `systems.database.readings`; off: mid x, mid y, fr·mid dist, |run|, |rise|).
- `core/systems/database.ts`: `databaseCfg` (exactly those readings on), `databaseSeeds`
  (`systems.database.datasets` = 10), the bundle type, `bundleDefinitions`/`bundleSystems`
  (library definitions, ids `enum-<hash>`), `scoreSystemsSteps` (draw once per dataset, score
  under every setup). The database knobs are outside the score signature.
- Bundle `core/systems/database.json` (`npm run enumerate -- --database` ×4 shards, merge with
  `--keep 1000000`, then `npm run database -- --enum … --shard k/4`, `--merge`): 14,133 specs,
  3,706 drawn exactly, 2,437 distinct systems; raw terms on 10 datasets under Default and Neutral
  (6 significant digits). ~10 min + ~8 min on 4 cloud cores.
- Database tab: ranking of built-ins + your library + every bundled system over the database
  readings under the current scoring options (weights re-rank instantly; a structural setup the
  bundle lacks is scored in the background for yours, the built-ins and the top
  `systems.database.fillTop` under Default, "Score all" for the rest; your cells live in
  localStorage apart from the bundle), filter, Show more, thumbnails, Sandbox / Add, a column per
  weight set, Learn a weight set (rivals = every fully scored system; `learnWeights` now drops rows
  that hold everywhere in the box — exact), export/import of your cells.
- Moved off the Systems tab: Rankings, weight-set matrix, Learn, and the "Every complete system"
  panel (deleted with persistence/enumeration.ts and the 14-reading enumerated.json; the report
  guards moved to core/systems/enumerate.ts). `npm run census -- --enumerated K` reads the bundle.

### ✅ WORKBENCH step 7: Sandbox constraints + counterexample gallery (2026-12-06)
User asks: "fix certain constraints if i want (e.g. length=sales). these can be part of the process";
a counterexample = "similar ranked to the bar chart, but intuitively worse — some additional parameter
has to be considered".
- `core/systems/constraints.ts`: a Constraint ties a reading to a role — values (scale free or a
  fixed k), values reversed (only readings that can go negative), label order, or held still (level
  free or fixed; degrees for angles). `constraintSpec` turns a set into an idealize spec (free scales
  fitted from the figure when they point the right way, else the canonical scale);
  `holdConstraints` = idealize with `freeze:false` (LM; ~13 ms near a feasible figure). Holding is
  to within σ_eq (the agreement tolerance), not exact. Constraints never change scoring.
- Projected Relax: `Session(..., opts.project)` projects the initial, restart and every post-Adam
  figure; `CompetitorJob.constraints` wires it. 400 constrained steps ≈ unconstrained speed.
- Sandbox: Constraints panel (add / "Use this figure's system" / clear / hold toggle; one per reading);
  held after every drag, typed edit, Load and add, in the same undo step. Relax keeps them.
- `core/gallery/gallery.ts`: entries = figure + data seed + claim (below / atLeast / same vs a
  reference system, default bars) + note + status (holds / known-violation under Default).
  `evaluateEntry` recombines raw terms under the current weights; a failed claim is diagnosed by
  `learnWeights` on its margin rows: feasible in the weight ranges ⇒ TUNING (with the smallest
  change), else MISSING TERM. Ties within `systems.gallery.noise` (1e-6; saved coordinates are
  rounded to 1e-4, ~1e-7 in score) fail 'below' and pass 'atLeast'.
- `core/gallery/entries.json` (repo claims, gated by gallery.test.ts on `npm run check`: a "holds"
  claim that breaks fails the build; known violations are logged). 3 starter claims proposed by
  Claude: spread bars ≈ bars (fails, missing term), centered horizontal bars below bars (fails,
  tuning: frozenDof → 4e-5), fan converging on the right below bars (holds under Default; fails
  under Neutral).
- Gallery tab (before Library): cards with thumbnail, verdict, diagnosis, note; Open in Sandbox;
  Remove (your own); Export your claims (JSON to merge into entries.json). Sandbox "Save to gallery".
- `npm run gallery [-- --preset neutral | --file claims.json]` prints the verdicts.

### ✅ WORKBENCH step 6: every complete system + learned weight sets (2026-12-05)
User asks: enumerate every complete system over the readings switched on ("I rarely use all
readings, so the whole thing can be refined. Then they can be scored across datasets cleanly");
weight sets "learned for various ends".
- `core/systems/enumerate.ts`: a COMPLETE system fixes 4 functionally independent readings per
  segment (per-segment Jacobian rank 4 at three generic figures), each held still (level free),
  carrying label order, or carrying values (same way or reversed); both relations must be carried.
  Lossless reductions: order one way only; no reversed values on a reading that can't be negative.
  Canonical scales (config `systems.enumerate`). Each spec is drawn by the LM solver from generic
  random templates, kept if every constraint holds within tolerance, read back by the extractor,
  deduped by system key. Level-free constants: `ConstantReading.value` is now optional.
- `npm run enumerate -- --shard k/N --out f` / `--merge … --out f` (scripts/enumerate.ts); the full
  run over the 14 default readings is bundled as `core/systems/enumerated.json` (best 400 systems).
  `npm run census -- --enumerated K` adds the best K to the census.
- Full run: 800 independent 4-sets, 81,636 specs, 23,987 drawable exactly, 15,241 distinct systems
  (4 shards ≈ 70 min here).
- Systems tab "Every complete system" panel (`ui/enumeratePanel.ts`): live counts for the readings
  on, the bundled run when it matches, otherwise an even sample run here (persisted,
  `persistence/enumeration.ts`); tiles ordered by score under the CURRENT setup; Add to Systems
  makes an ordinary library definition (`foundDefinition`: stable id, every other reading entailed).
- `core/systems/sweep.ts`: margins of a target system over every rival are AFFINE in the linear
  weights, so from the score database: `summarize` (wins), `weightRanges` (exact interval per
  weight that keeps every current win) and `learnWeights` (the SMALLEST change to the current
  weights under which the target beats every rival on every dataset, convex penalty continuation).
  Maximizing the margin instead was tried and rejected: it is degenerate (every term to its max).
  Systems tab "Learn a weight set" → "Save as weight set" (origin 'learned'). `weightSets.ts`
  maps linear keys to their panel options (economy has none, so it is never learned).
- FINDINGS (20 datasets, best 30 found systems + 11 built-ins):
  • the top of the enumeration is all bar-like: bars in every orientation and anchoring
    (vertical, horizontal, centered/symmetric, fanned);
  • under Default, 14 found systems outscore the built-in Bar chart on the mean (best 1.489 vs
    1.417; Bar chart ranks 15/41). They carry each relation in more readings at once (centered
    horizontal bars put values in left x, right x, length and |run|) and their values read better
    (q ≈ 0.96 vs 0.89); why the latter is not yet pinned down;
  • under Neutral, a "fan" (order also read from |run| of slanted segments converging on a common
    right x) wins on all 20 datasets; Bar chart ranks 18/41;
  • the learner: switching on the uneven-baselines penalty at 0.1 (+ off-page 0.5 → 0.95) makes
    Bar chart win on 20/20 against all 40. That penalty's raw value is ~800 for centered bars vs
    ~0.01 for bars: it is the term that encodes "a common baseline", and it is uncalibrated.
- Tests: enumerate.test.ts (13), sweep.test.ts (12), app tests for both panels (6).

### ✅ WORKBENCH step 5: system score database + weight sets (2026-12-05)
User ask: a broad database of system average scores on the Systems tab, so toggling factors
re-ranks the systems, in principle per weight too, with globally selectable weight sets "learned
for various ends".
- `core/systems/scoreDb.ts`: the score splits EXACTLY into linear weights (each bonus/penalty =
  weight × raw) and structural settings. The database stores RAW terms (scored with every linear
  weight on) per (structural signature, system, data seed); `recombine` gives the total under any
  linear weights, and `rank` the ranking. The structural signature excludes only blocks the static
  score never reads (optimizer, anneal, seeds, UI) and the census size. A test pins recombined =
  scoreExact to 1e-9 for every built-in × preset × random weights.
- `persistence/scoreDb.ts`: a compact localStorage form (term keys once, cells as arrays). On quota
  it drops the OLDEST setups; export/import merges without overwriting.
- Systems tab Rankings panel: background fill for the current setup and every weight set; a weight
  toggle re-ranks instantly; a "Default" rank column; "Ranks under each weight set" matrix; the
  Scoring panel now also lives on the Systems tab.
- `src/weightSets.ts`: a weight set IS a scoring preset (built-ins = Default, Neutral) plus saved /
  learned ones (`persistence/weightSets.ts`). Scoring panel: "＋ save as…" (inline name), user
  chips with ×, and a dashed chip for learned sets. Selecting a set applies it globally.
- Finding: with the agreement bonus off (otherwise Default), mirrored bars outrank bars on the mean
  over 50 datasets. The bars' lead rests on the agreement bonus.

### ✅ WORKBENCH step 4: extract, idealize, redraw; systems in every tab (2026-12-05)
User framing: extract the clean system from an instance by zeroing out weak contributions, then
evolve from there; a system = correspondences (with strength and SCALE) + constants (+ identities).
- `core/systems/idealize.ts`: the general solver. Levenberg–Marquardt over the 48 coordinates, with
  a central-difference Jacobian on the plain readings. (One-sided differences mis-model a dot's
  zero-length |·| kink and stall. Gradient descent was 100× slower and did not converge.) Residuals
  are measured in σ_eq units, so "holds" means what the extractor's identities mean.
  Phase 1 enforces the correspondences and constants. Phase 2a freezes the free readings under the
  whole system at priority, and whatever still varies is ENTAILED. Phase 2b freezes only the
  genuinely free readings; ordinal levels go soft and the order stays hard.
- Scales (`ReadingScale` on each Correspondence): ratio keeps the reading at the max value; interval
  keeps both ends; ordinal keeps ONLY the order (the template's levels, permuted by the new ranks).
  Idealizing ordinal as "evenly spaced by rank" was tried and rejected: it invents interval structure
  (it cost value-sorted bars 0.095).
- Extractor: a relation's LEAD reading carries down to `systems.leadQ` (0.3), so jitter never zeroes
  out the encoding itself. Tilt tolerance uses `sigmaEqAngleAxial`.
- `core/systems/define.ts`: `SystemDefinition` (persistable; parts frozen when made), `refineParts`
  (free vs entailed), `systemKey` (exchange-invariant), `systemLabel`. Built-ins carry `entailed` too.
- `Session(…, start?)`: evolve from a given figure (the Sandbox's Relax; CompetitorJob.start).
- UI: Sandbox panel "This figure's system" (live) with Idealize / Relax / Add to Systems; the
  Systems tab reads the shared library (`ui/systemLibrary.ts`, persisted in
  `persistence/systems.ts`), splits entailed from free on its cards, and offers Remove. Competition
  tiles carry a system label, can be grouped by system and added to Systems, and "Compare the
  winners' systems across datasets" defines the best figure of each system (up to 8) and runs the
  census against bars. Evolve gets "Open in Sandbox".
- Verified: all 11 built-ins redraw on 12 new datasets with every hard constraint < 0.51 σ_eq and a
  mean score gap to the exact recipe ≤ 0.022 (spokes lose order credit their system never claimed).
  Idealizing jittered bars, dots and spokes raises the score in all 9 cases.
- Known: the extractor's role read is threshold-sensitive (incidental readings near q ≈ 0.8 flip
  with the data), so per-reading role equality across datasets is not an invariant.
- Next (user, 2026-12-05): a system score DATABASE on the Systems tab. Store raw per-term scores per
  (system, dataset, scoring setup) so toggling factors, or picking a saved weight set, re-ranks the
  systems instantly.

### ✅ WORKBENCH step 3: Competition tab (2026-12-05)
User ask: run evolutions en masse, shown as a grid ordered by score, keeping only the top N (default 25).
- `optim/competition.ts`: `competitorCfg` (population 1, no restarts: one trajectory per competitor),
  the `competitorSteps` generator (deterministic per figure seed), and `TopN` (refuses non-finite
  totals; ties keep the earlier arrival).
- `optim/competition.worker.ts`: a module Web Worker that runs one competitor in ~200 ms slices. The
  UI falls back to an inline runner where workers are unavailable (e.g. jsdom).
- `persistence/competition.ts`: localStorage record {dataSeed, cfg signature, keep, nextSeed,
  finished, entries}; it is validated on load, and garbage loads as null.
- `ui/competitionTab.ts`: competitors / keep top / steps each / in parallel; Start / Stop / Clear.
  Kept tiles sort best first; running tiles are dashed; each tile can be opened in the Sandbox. A
  changed dataset or scoring signature starts a NEW competition, so it never ranks across objectives.
  The end-of-run status ("Finished." / "Stopped.") persists until the next Start, and pending renders
  are cancelled on finish.
- Tests: TopN, determinism, reported total = exact score, persistence round-trip and garbage cases;
  the app runs, keeps the top N sorted, survives a reload, and a scoring change starts a new competition.
- Next: group the winners by extracted system and score each system across datasets (needs step 4,
  extract and idealize).

### ✅ WORKBENCH step 2: representational systems + Systems tab + census (2026-12-04)
User framing: a system = correspondences (relation ↔ reading, strength, direction) + constants
(readings held still) + identities (readings returning the same numbers).
- `core/systems/`: `system.ts` (RepSystem type), `extract.ts` (read a figure's system off its
  breakdown: q ≥ systems.carryQ carries; strength = strongest rung with f ≥ strengthF; quiet
  salience ≤ quietSalience = constant; identity groups by the agreement bonus's σ_eq), `builtins.ts`
  (one system per recipe, described by the SAME extractor), `describe.ts`, `census.ts` (generator
  over datasets: ranking, per-rival term gaps that sum to the total gap, reading-level q gaps).
- `core/terms.ts`: the score as a signed term list summing exactly to total (Sandbox + census).
- Recipes now use the reference bars' own x layout (A on origin, L at right pad) — a centered
  layout made every radial reading V-shaped for the rivals only (layout artifact).
- Systems tab: cards (described under the PENDING setup and readings — a reading switched off
  disappears from every card), Compare across datasets (sliced, progress), Open in Sandbox.
- `npm run census [-- --datasets N --baseline ID]`: 50 datasets in 0.4 s.
- First census (defaults, 50 datasets): bars 1.420 win 100%; mirrored 1.407; mid-anchored 1.305;
  dot plot 1.276; floating 1.254; spokes 0.775; …; dial 0.489. Gabriel's "odd winners" are not in
  this set yet — Competition + extraction will bring them.

### ✅ WORKBENCH step 1: tabs + Sandbox (2026-12-04, user request: "tabs for the different app functions… a sandbox where I can construct diagrams and see their score dynamically")
Design doc (Claude Doc, project thread "Test scoring with sandbox and census"): tabs → sandbox →
constraints/Relax → census → gallery, one PR per step. This step:
- **Tabs** (`ui/tabs.ts` registry): Evolve · Sandbox · Library · Reference; active tab in the URL
  hash. The Scoring panel is ONE element moved between Evolve and Sandbox (never cloned).
  Library and Reference (explainer + glossary) moved off the Evolve side pane.
- **Recipes** (`core/recipes.ts`): the named rival figures (bars, mirrored, floating, value-sorted,
  mid-anchored, dot plot, spokes, dial, pile-up, nested rays, spiral) as FUNCTIONS of the data,
  re-laid onto the finite page — the census candidate set. Fixtures untouched.
- **Sandbox** (`ui/sandbox.ts` + pure `ui/sandboxModel.ts`): presets / random / "figure shown on
  Evolve"; drag endpoints or bodies (`canvas.viewTransform` = exact inverse of the drawing);
  coordinate table; undo/redo; page box drawn. Scores under the PENDING scoring setup (applies
  immediately) with a term-by-term table vs the reference bars whose rows sum exactly to totals.
- Adversarial: rows-sum-to-totals under every preset + everything-on; empty/garbage coordinate
  input (caught a real bug: Number('') = 0 dragged the endpoint to the axis); hit-test priority;
  transform round-trip; rivals stay on page for 30 datasets.
- **Reference bars fixed (user decision 2026-12-04, "squeeze to fit, A at origin")**: the
  origin-anchored reference used to be a pure x-translation spanning x 0…184 and paid
  offPageInk ≈ 0.207 (total 1.402 at the default seed). Now A stands on the origin and the
  spacing squeezes so L sits at the right page pad: total **1.454**, no off-page charge. Still
  below the page-centered layout (1.481): halving the x-spread drops the order readings'
  salience 0.97 → 0.89 (−0.039) and the agreement bonus (−0.029), partly offset by less
  data-ink (+0.039). Candidate counterexample for the gallery: a reader would not find
  half-width bars harder to order — the θ_len visibility gate may be over-rewarding spread.

### ✅ SCORING PANEL + BONUS REGISTRY (2026-12-04, user request: "the scoring has become obscure")
User asked for intuitive control over the choices built into the score: core vs advanced
sections, gated options (turn one off and its dependents disappear), decodable names, a
step-by-step plain description of the scoring, and a neutral version. Also asked for an
assessment of whether the scoring code needs refactoring.

**Assessment given:** the math layer (fidelity/ladder, penalty registry) is clean. Two defects:
(1) bonuses were inline blocks in score.ts written twice (Value + exact) instead of registered
terms like penalties; (2) the dependencies between knobs lived only in comments. Unifying the
Value/exact paths was NOT recommended (bit-exact pins make it high-risk, low-gain). User approved
fixing (1) in the same PR.

**What shipped:**
- `src/scoringOptions.ts` — the options registry (Principle I: gating is data). 31 options (11 core),
  core/advanced, `requires` gating, read/write against Config, Default + Neutral presets,
  `config.ui.scoring.armWeights` for switching on registered-off terms.
- `ui/scoringPanel.ts` replaces the Reinforcement chips; `ui/scoreExplainer.ts` adds "How the
  score works" (numbers and on/off follow the LIVE session cfg). Glossary's scoring group is
  generated from the registry.
- prefs: one key `diagram-evolver:prefs:scoring` (overrides only); legacy matchBonus /
  coincidence / aggregationUnit / inkedFraction keys migrate.
- `core/bonuses/{registry,coincidence,inkedFraction}.ts` + `core/pathCache.ts`: bonuses are
  registered terms; score.ts loops BONUSES. Verified byte-identical outputs + gradients vs main.

**Decisions / open questions for the user:**
- NEUTRAL keeps the off-page penalty on (reader-model constraint; without it figures can grow
  forever). CONFIRMED by the user 2026-12-04.
- `armWeights.inkedFraction = 0.2` and `frozenDof = 0.1` are uncertified placeholders.
- Pre-existing in the Linux cloud container (also on main 79e871b): lookAggregation §6.1's
  hard-coded pre-build gradient vector fails at leaf 3 (platform float), and several heavy
  session tests time out under parallel load.

### ✅ RUN LIBRARY SHIPPED — auto-archive of every completed run + browsable/filterable library panel (2026-08-05)
User feature request: "store all of my old runs, organized by the settings that were used, so I
can freely peruse it — all runs automatically update the library." User-approved scope from the
Q&A: capture every COMPLETED run; the old Save button becomes a run-scoped ☆ Star; records hold
ALL trajectory endpoints; filterable list + settings facets; IndexedDB + JSON export/import;
identical reruns dedup. Full check green (`npm run check` 634/634 across 44 files; was 563).

**What shipped** (new: `src/configReaders.ts`, `src/persistence/idb.ts`, `src/persistence/
archive.ts`, `src/ui/libraryPanel.ts`, + 3 test files; modified: app/store/controls/config/
index.html/persistence-store):
- **Auto-capture at the done-EDGE** (a dedicated store subscriber in app.ts): one edge detector
  covers all three routes to 'done' (rAF loop, manual Step, live cap edits). Captured: every
  endpoint (figure + exactTotal + status/kind/steps), the best endpoint's full Breakdown, the
  config snapshot, seeds, and the LIVE maxSteps/plateauRelEps (setters — never in the
  snapshot). Endpoint breakdowns deliberately NOT stored (basin-hop = 183 endpoints × ~10KB);
  pinned recomputable BIT-exactly via scoreExact under the stored snapshot.
- **Dedup = readable content key as record id** (`lib1|f:…|d:…|o:…|ms:…|…|bt:<full-precision>`):
  IDB `add` + ConstraintError → 'existing'; first record's archivedAt/starred survive. Content
  guards (endpointCount, steps, bestTotal) catch mid-run live-setter edits that settings
  identity alone would miss. Pinned end-to-end with real sessions (identical rerun → identical
  key; one-ulp bestTotal difference → distinct record).
- **Deep fix (Principle I): `sessionCfg` now STAMPS the actual optimizer** into the composed
  cfg — configSnapshots (archive AND memo files) previously always carried the config default.
  Verified score-inert: nothing in core/optim reads cfg.optimizer. The defensive snapshot
  readers moved from app.ts to `src/configReaders.ts` (+ new `optimizerOf`) so archive facets
  can never disagree with the score panel's display vocabulary.
- **Storage**: `runs`/`runBodies` object stores, summary/body split, ONE atomic tx per record;
  Float64Array stored natively; `navigator.storage.persist()` requested once after the first
  write. No IndexedDB (jsdom/lockdown) ⇒ silent in-memory fallback; `memoryArchive()` is both
  the fallback and the app-test fake, held to the SAME exported conformance suite as the real
  path (tested against devDep `fake-indexeddb` — runtime deps still zero).
- **Migration**: legacy `diagram-evolver:results` saves → STARRED single-endpoint records in
  save order, exactly once, delete-after-commit (a failing archive retains localStorage).
  `loadLatest`/the Load button are gone; "Load file…" import is unchanged.
- **Library panel** (sidepane, `.readings` fold + chip conventions): rows with best-figure
  thumbnails (static snapped viewport), facet filters (optimizer/unit/matches/coincidence/
  inked/outcome/★-only — pure `applyFilter`, exported), date/score sort, Export/Import (JSON
  round-trip bit-identical; import revalidates everything, recomputes keys, ORs stars).
  Row click = the loaded review mode under the run's OWN snapshot (GUI-reproducibility).
  One config tunable: `ui.library.pageSize` (render bound, honest "showing X of Y" note).
- **☆ Star gating pinned adversarially**: disabled while the async capture is in flight;
  run-scoped, so the reference-cell-selected rule is deliberately inverted; Reset clears the
  target; a revived run (cap raised at done) re-archives iff its signature differs, and a
  content-identical re-completion is absorbed.
- ARCHITECTURE.md: GUI spec updated; §Verification gained the "Run library / persistence"
  category; module map rows added.

Adversarial-test note: the signature-gate test caught a real defect during the build (an empty
FILTER result rendered as an empty LIBRARY — the render signature had to include library.length).

### Concept-session finding: the centered reference golden is NOT the optimum of the live objective — the positive-half golden beats it (2026-08-05, probe)
`scratch/probe_positive_half_reference.ts` (npx vite-node), reconstructing the user's live GUI
objective (readings 8/14 — mids/|run|/|rise| off; unit='looks'; strong 0.2; inkedFraction chip ON
but armed at the config weight, which is still the registered 0 ⇒ term inactive). Reference cell
reproduced bit-close (1.4514 = GUI 1.451). Findings, explaining the user's observed evolved
figure (1.468) outranking the reference:
- **The centered pageGolden pays ~0.046 extra weighted data-ink** on its two radial-distance
  readings: with bars spanning x −92…+92, `fr·near dist` = |x| is V-shaped in label order
  (q_max 0.124, salience 0.89 — salient ink carrying nothing) and far dist partial (0.345).
- **The same bars compressed into x ∈ [0,92] with A at the origin score 1.4597 > 1.4514**:
  near dist becomes a third perfect order carrier (q 0.892) + the axis-identity coincidence
  pairs appear (left x ≡ fr·near dist eq 0.99) — bought at half the x-spread (salience 0.971
  → 0.893) and a smaller coincidence bonus; the data-ink relief dominates.
- The user's evolved seed-1 endpoint (grounded, vertical 9–10/12, ordered, all-positive-x, A at
  origin) = that arrangement + extra salience (0.96/0.92, bought with 0.030 offPageInk) − ~0.04
  tilt data-ink from its residual defects (tilted G, horizontal K). NOT a scoring bug: the
  objective correctly prefers frame-exploiting layouts; the reference fixture is a
  centered-page-era benchmark that breaks the origin identities for half its bars. Whether
  enabled-but-untracked radial readings SHOULD charge a centered layout is a census-as-reader-
  model policy question (levers: Readings toggles, dataInk weight — optionality mandate).
- Registered UI-honesty observation: the INKED FRACTION chip reads "on" while contributing 0
  (it arms the config weight verbatim; tooltip says so) — consider surfacing the weight at the
  chip to prevent the natural misreading.

### ✅ Look-based scoring CORE SHIPPED — L1 'looks' unit + L2 inked-fraction, both default-off bit-exact (2026-07-20, worktree `look-based-scoring`)
The memo's §4-L1/L2 workstreams under the §5 optionality mandate: every piece is a registered,
toggleable variant; NO default changed. Full check green (`npm run check` 533/533, EXIT 0;
`npm run gradcheck` 47/47 incl. the two new full-tape gates). Pin workflow:
`scratch/repin_look.ts` (§1 pre-build gate pins captured on 6b8149a BEFORE the code landed,
re-runs bit-identical after; §2 recomputes every look-mode literal — never guess a pin).
- **L1 — `aggregation.unit: 'carriers' | 'looks'` (default 'carriers'):** the probe-decided
  candidate B, rel = r·L(β) + (1−r)·L(β_hi), L(b) = (1/b)·log(Σc·e^{bq}/Σc),
  c_i = 1/(1 + Σ_{j≠i} ov) with ov = the SAME cached strongOverlap the strong bonus reads
  (one overlap per unordered pair per eval — the paths/ovCache machinery is hoisted to one
  lazily-constructed shared instance; at defaults it is built at the historical point inside
  the coincidence block, so the tape is literally unchanged). Knobs `looks.residue: 1`
  (r=1 branch builds ZERO β_hi nodes; r<1 needs the promotion protocol — level shift) and
  `looks.betaHi: 64` (floor log2/64 ≈ 0.011; GNC-anneal interaction registered open).
  'looks' is scoped to the matchBonus=true branch (softmax collapse = open question, no-op
  documented). New forms `lseMeanW`/`looksAggregate` (+N twins) compose from wmean/wmeanN —
  the shared Σw+ε guard by construction (the eqGaussN house rule). Breakdown gains OPTIONAL
  `lookWeight`/`effectiveLooks` (absent at defaults — walked by the exchange gates when on).
- **L2 — `bonuses.inkedFraction` (registered, weight 0):** the self-demonstration term:
  F = fraction of a reading's measurement path covered by ink (presence = 1−Π(1−g·prox),
  prox = w²/(w²+d²), d² by the canonical midpoint±half-difference point-to-segment form with
  an sabs-based bitwise-ODD smooth clamp; sampling = the offPageInk barycentric mirror-pair
  grid, RELOCATED `sampleGrid` to paths.ts — Principle I, two consumers); per relation
  LSE over F·q^gateP of path-bearing candidates; total extends the pinned association
  base+coin+ink with weight-0 skip guards. Ink gate SHARED with the strong bonus (same
  cached vector).
- **§6.1 gate evidence (lookAggregation.test.ts):** at defaults, totals Object.is the
  pre-build pins on 7 figures × both paths (e.g. pageGolden exact 1.4630419862420092),
  tape node count EQUAL (65965), pageGolden's 48 gradients Object.is the pre-build vector,
  Breakdown leaf walk zero diffs vs explicit-default knobs, no new leaves.
- **Measured (repin §2):** pageGolden sales flat agg 0.7250402079275642 = the probe's number
  bit-for-bit; under 'looks' the grounded triple's Σc = 1.048 (ONE slot) and the
  triple-isolated collapse recovers 0.09203 of the probe's +0.09331 double-count (98.6%);
  fusion bonus bit-UNCHANGED across the unit toggle (the equality earns once); verticality
  x-cluster c = 0.336 each (one ruler); floating keeps tip-plumb its own look (c 0.799),
  effectiveLooks 9.65 vs golden 7.59 — grounding IS the look-merging event; dotCollapse
  effectiveLooks exactly 14 + bonus 0 (ink gate); residue increment 0.0625 ≤ log2/β;
  monotonicity FD > 0 on the real golden + 200 adversarial draws at r ∈ {1,.5,.1};
  xyOrderBars ≥ control by +0.176 (never punished; new fixtures + decorrelating perm);
  looks tape ×1.0034 of strong (shared cache). Inked fractions: grounded tip-plumb 0.7916
  (= the k=0.1 gate ceiling; tall golden 0.9803 ≈ 1), floating 0.4080, dot 0 exactly; the
  pull persists at b=20/40/60 (2.8e-4/6.7e-5/2.9e-5, weight 0.5) where the Step 0 probe
  measured the coincidence contact force DEAD — the missing long-range axis guidance exists.
- **Exchange invariance extended:** battery variant unit='looks' r=0.5 zero-diff; the
  inked-fraction battery at weight 0.7 zero-diff (mirror-pair sampling + midpoint-form d²
  proved bitwise). Fixtures dotCollapse/midAnchor/spoke/floating PROMOTED to fixtures.ts.
- **Carried/open:** UI surfacing of the two toggles (owner: UI workstream; core reads cfg
  strictly — stale persisted snapshots lacking the new fields need the defensive-reader
  treatment at the UI layer). Arcs (L2 remainder) and L3 search untouched. r<1 / weight>0
  defaults await `npm run accept` certification.

### ✅ LOOK-BASED SCORING L1+L2 SHIPPED under the optionality mandate (2026-07-20/21, worktree `look-based-scoring`)
The memo's L1 (values inversion) + L2 (inked-fraction) are INSTALLED as selectable variants;
**every default unchanged, certified objective reproduced bit-exactly** — independently
confirmed (below). Gates: `npm run check` **561/561 (41 files), EXIT=0** · `npm run
gradcheck` **47/47, EXIT=0** (three new full-tape gradcheck gates). Arcs (memo §8.5) and L3
search remain open by design; no `accept` run (nothing certified changed).
- **L1 — `aggregation.unit: 'carriers' | 'looks'`** (default 'carriers'): under 'looks',
  relation multiplicity counts looks — effective-multiplicity weights cᵢ = 1/(1+Σ_{j≠i} ov_ij)
  (ov = strongOverlap per unordered pair, **ov_ii = 1 by fiat**; null-path carriers — all
  angle readings — get ov 0, never collapse), aggregated as **rel = r·L(β) + (1−r)·L(β_hi)**,
  L(b) = (1/b)·log(Σc·e^{bq}/(Σc+ε_w)) composed from wmean/wmeanN (shared-guard house rule).
  `aggregation.looks = {residue: 1, betaHi: 64}`; the r===1 branch builds zero β_hi nodes.
  Formula chosen BY MEASUREMENT (scratch/probe_look_formulas.ts): D=n rejected (fails
  never-punished −0.087), one-knob L(β/r) rejected (dilution door reopens numerically).
  Implementation: ONE MeasurementPaths + ovCache per eval shared by looks weights, strong
  bonus, and inked fraction; 'carriers' dispatches to the literal pre-existing lseMean path
  (the STRUCTURAL bit-exactness mechanism — the formula-level reduction is honest at its
  ε_w tail, 1.25e-13). Breakdown gains optional lookWeight/effectiveLooks (absent at defaults).
- **L2 — `bonuses.inkedFraction`** (weight **0**, registered; inkWidth 2, samples 9, gateP 2):
  self-demonstration — per relation, lseMean over candidates of Fᵢ·qᵢ^p where Fᵢ = fraction
  of the reading's measurement path that is inked (mirror-pair barycentric sampling, presence
  = 1−Π(1−gate_j·prox_j), midpoint±half-difference point-to-segment d², exchange-bit-exact
  forward). LONG-RANGE as designed: pull alive at b=20/40/60 (2.8e-4/6.7e-5/2.9e-5 at w 0.5)
  where the coincidence pull is measured dead (0.000000 from b=15); grounded tip-plumb F
  0.79 (gate ceiling; 0.98 tall), floating 0.41, dotCollapse exactly 0. ACTIVE tape is
  ~×10.2 (672,759 nodes) — registered pre-promotion perf item; weight 0 builds ZERO nodes.
- **UI (reinforcement-panel pattern):** COUNTS carriers|looks + INKED FRACTION off|on chip
  groups, persist-immediately/pending/bite-at-Reset; prefs with garbage→default; defensive
  readers for stale snapshots (pre-look configSnapshots load as carriers/weight 0); score
  panel names the live mode ("(looks)" + effective looks; "inked-fraction bonus" row only at
  weight>0) and NEVER claims looks when matchBonus=false makes it a no-op (unitOf strict-
  mirrors the core's read — a verified lie-seam, fixed); matchBonus=false tooltip now names
  the best-only form. Glossary +3 entries. Verified live in the browser (chips → Reset →
  both relations "(looks)", reference cell rescored under the same objective 1.481→1.394).
- **Docs:** CONCEPT §7 gains "The look — the unit of reading", "Aggregation as a variant
  family", "The inked-fraction bonus" (the §2 worked-case table included; v1→v2→looks
  history; all numbers probe-cited); ARCHITECTURE gains the config-key table + verification
  block. Docs audited against code by an independent refuter and corrected (see below).
- **Adversarial verification (6 independent refuters, 2026-07-21, all findings fixed):**
  (1) §6.1 bit-exactness independently CONFIRMED — refuter built its own baseline worktree
  at pre-build 6b8149a, own fingerprint probe: baseline-default vs build-default
  **byte-identical (SHA-1 92ad56b5… both)** over 10 figures × both paths × 480 gradients ×
  tape censuses (65,965 nodes everywhere), explicit-defaults identical, negative control
  proves the probe bites. (2) Formula: monotonicity 109k FD partials 0 violations;
  never-punished exact-0 worst margin over 200k sweep points; smoothness at analytic bound;
  registered structural note: the weights are RELATIVE (uniform ov cancels — a 2-carrier
  same-look relation is bit-flat in ov; safe direction, documented in ladder/config).
  (3) Exchange: forward bit-exact under a harder battery (5544 comparisons, 0 diffs) incl.
  zero-length ink and on-path figures; **gradients with looks/ink ACTIVE drift ≤12 ulp
  (~2.7e-15 rel), confined to the swapped segment's own 4 coords** — new permanent gate
  asserts 1e-14 rel on own coords + Object.is on remote; default config re-verified ZERO
  tolerance 0/261. (4) Ranking sweep (static, NOT an accept run): at the shipped r=1 every
  golden still outranks every trap and never-punished holds in all 4 configs, BUT
  **residue is a proven basin-selection dial: r ≲ 0.55 flips midAnchorTrap above
  saturatedGolden** (+0.0321 → −0.0007 at r=0.5 → −0.0216 at r=0.1) — defect-history in
  config + documentation-by-test pins at r=1/0.5/0.1; margins compress 51–97% under looks
  at r=1 (the collapse taxes exactly the figures that arrange coincident ink; goldens 7.6
  effective looks vs midAnchor 8.65 vs dotCollapse 14/14) and the grounding margin shrinks
  0.1434→0.1354 (restored to 0.1629 by ink 0.25) — the memo's anticipated counterweights
  (fusion-weight promotion, inkedFraction) are future certification decisions. (5) Docs
  audit (θ_ax precedent): carriers-reduction claim corrected to the structural mechanism;
  ov_ii=1 fiat stated; synthetic-vs-real numbers re-attributed; untested verification
  claims reworded to honest status. (6) UI honesty: 8/9 attacks survived; the one lie-seam
  (missing-matchBonus snapshot rendering "(looks)") fixed + gated.
- **Registered open items:** GNC × looks knobs; 'looks' × matchBonus=false collapse form
  (documented no-op); inked-fraction active-tape cost before any promotion; residue
  magnitude + fusion-weight promotion = certification decisions (memo §8.2/§8.3);
  arcs (memo §8.5 — dial identity remains structurally unpayable, probe-confirmed).

### Look-based scoring — Step 0 probes DONE (2026-07-20, implementation session, worktree `look-based-scoring`)
Probe-before-code per the memo §9; probes are repeatable workflows: `scratch/probe_look_baseline.ts`,
`scratch/probe_look_formulas.ts` (run with `npx vite-node`). Baseline = certified defaults
(strong/0.2, offPageInk 0.5), pageGolden(wellSeparatedData) total 1.4630 (reward 1.5073,
penalty 0.1340, bonus 0.0897, 14 distinct carriers).
- **Double-count MEASURED (memo §3.1 confirmed):** the golden's grounded value cluster
  (upper y ≡ |rise| ≡ length; qs 0.908/0.898/0.914; pairwise strongOverlap ≈ 0.765 — the
  path machinery itself detects the cluster) pays TWICE: the two duplicate members add
  **+0.0933** to the sales LSE (drop-n convention; +0.1126 fixed-n) AND the same identity
  is paid again as **+0.0333** weighted coincidence — the 3 cluster pairs ARE the entire
  sales coincidence payment (without them the sales pair-LSE collapses to 5.2e-8). The same
  3 pairs *dilute* the order relation's pair-LSE by −0.0010 (mean-form n-growth).
- **Grounding pull profile (memo §3.2 confirmed, the two-force picture is measured):**
  static margin b=0→40 is 0.143, but the bonus-side pull dies by b≈8–12 (pull.bonus
  0.0053 at b=2 → 0.00009 at b=8 → 0.000005 at b=12 → 0.000000 at b≥15), leaving only a
  ~0.002 long-range reward/penalty residual — the axis is a contact force with ~10–15 pu
  reach, exactly the predicted lined-up-but-floating equilibrium. (One FD-stencil artifact
  at b=15 from an exact-path Kendall-τ step of +0.0002 — documented in the probe.)
- **Champion census:** headline champion is GROUNDED and VERTICAL (mean |start-y| 0.075 pu,
  max 0.42; mean |run| 0.22 pu) — it lives in the value cluster's coincidence basin. Its
  stored exact does not reproduce headlessly (JSON records no dataset/config snapshot);
  geometry census stands. GUI sessions/memos not headlessly accessible.
- **Dial baseline (the arcs before/after anchor):** angle-angle pairs are structurally
  EMPTY (confirmed from full pair enumeration, all hubs: the only candidate pair is
  tilt(axial) × fr·angle(bearing), killed by the angleKind gate) — the dial identity
  cannot earn strong OR weak credit today; dial coincidence ≤ 2e-5 at any hub vs golden's
  0.0897. The radial cluster (fr·mid dist, length) earns exactly 0 on a pure dial hub-on
  AND hub-off (both readings constant ⇒ salience 0 ⇒ q^p annihilates). Hub at origin still
  beats hub-off by +0.21 total (0.418 vs 0.207) — flowing entirely through reward.
- **★ Collapse-formula DECISION (memo §8.1, decided by measurement):** adopt
  **rel = r·L(β) + (1−r)·L(β_hi)**, L(b) = (1/b)·log(Σᵢ cᵢ·e^{b·qᵢ} / Σᵢ cᵢ), with
  effective-multiplicity weights **cᵢ = 1/Σⱼ ov_ij** (ov = strongOverlap per unordered
  pair, q-independent; null-path carriers get ov=0 to all, never collapse). Defaults
  r=1, β_hi=64; unit='carriers' ⇒ ov≡I ⇒ **bit-exact === lseMean on 1000/1000 random
  draws** (c=1.0 multiplications are IEEE no-ops). Evidence: golden-triple increment
  +0.0015 vs +0.114 flat (the collapse works); mixed x-AND-y scenario pays 1.01× one
  residue vs 1.87× flat; graded ov sweep falls smoothly 0.0753→0; never-punished sweep
  margin exactly 0 (200 sweeps). REJECTED with numbers: D=n denominator (fails
  never-punished, −0.087, and punishes the collapsed triple −0.021); one-knob L(β/r)
  (residue exactly r·log2/β but weak-coordinate partials collapse to FD-0 by r=0.1 —
  the dilution door reopens numerically; overflow below r≈0.011). Residue knob spans
  0.0861 (r=1, current increment preserved) → 0.0108 floor (β_hi=64). Carried notes: any
  r<1 shifts absolute relation levels (recertification before a non-1 default); inverse-
  row-sum weights are not exactly idempotent under partial third-party overlap (Δ within
  ±0.07, same order as current dilution — adversarial test target); same-look unequal-q
  pair collapses to β-softmean not max (identical to current n=2 behavior, no regression).

### Concept session: LOOK-BASED SCORING — vision ratified, design memo written (2026-07-20)
No code. Full spec: `handoffs/2026-07-20-look-based-score-design.md` (read it before
implementing; it is the record — this entry is the pointer). Decisions:
- **Vision (user-ratified):** reward what a single LOOK delivers, not how many ways the
  figure repeats itself. Duplication (many looks, one content — x AND y both encoding
  order) earns the best encoding + a TINY RESIDUE (ruling: residue not zero, and never
  punished). Fusion (one look, many contents — the grounded bar's tip ≡ rise ≡ length)
  becomes the big prize. This REVISES the v2 "more matches wins" directive; the v2
  behavior stays selectable (see mandate below), recorded as a revision, not a bug-fix.
- **A look is defined** as a reading's measurement path (paths.ts); two readings are one
  look iff their paths coincide (graded via strongOverlap — achieved, not structural).
  Calibration table of worked cases is in the memo §2; boundary case registered:
  verticality = crispness, not fusion.
- **Diagnoses:** (i) the double-count — arranged-equal clusters are paid as both LSE
  multiplicity AND coincidence; (ii) the fusion prize is a garnish (0.2) with contact
  range (~2–3σ ≈ 10–15 pu) — the two-force picture predicts exactly the observed GUI
  population (lined-up-but-floating bars, hubs off origin); (iii) strong coincidence has
  definitional gaps: no arc paths (angle charts ineligible for strong credit — dials
  can't earn the origin) and the single-reading "inked-fraction" form (the figure
  demonstrates its own measurement — graded, long-range) is hidden inside the pair form.
- **Three workstreams**, in order: L1 values inversion (multiplicity counts looks;
  same-look clusters collapse to ~one slot; fusion promoted), L2 definitional repairs
  (arcs; inked-fraction as a registered toggleable term), L3 search (GNC certification;
  translate-to-axis/origin basin-hop move) — values before search.
- **★ OPTIONALITY MANDATE (user directive, governs the build):** for academic purposes,
  score aspects must be EXPLICIT, MODIFIABLE, and TOGGLEABLE in the UI — every installed
  piece ships as a selectable variant (e.g. `aggregation.unit: 'carriers' | 'looks'`),
  defaults unchanged, bit-exact off-switches, reinforcement-panel UI pattern. A complete
  implementation is beyond the current mandate; whatever lands must toggle.
- Sequencing: sorted census (2026-07-16 spec) recommended FIRST (shared path/carrier
  infrastructure); separate certifications, never bundled. Next action = Step-0 probe
  (`scratch/probe_look_baseline.ts` — measure the double-count, the grounding margin and
  reach, the floating/off-origin population, the dial baseline) per the memo §9.

### ✅ Orientation neutrality SHIPPED & CERTIFIED — the sorted census (2026-07-16/17)
Implemented `handoffs/2026-07-16-orientation-neutral-census-design.md` in worktree
`orientation-neutral-census` (baseline = main checkout state incl. the uncommitted basin-hop
milestone; `npm run check` 470/470 green before any change). **The score can no longer read
stored endpoint order**: swapping the stored endpoints of ANY subset of segments changes the
total and every Breakdown leaf by exactly zero, BIT-EXACT, on both scoring paths — the
permanent gates are `src/core/exchangeInvariance.test.ts` (16 tests incl. a mutation-guarded
deep leaf walk) and `src/optim/relabelMonitor.test.ts` (7 tests; the relabel move is a Δ=0
no-op monitor, weight 0 = load-bearing for seeded reproducibility).

**Certification (promotion protocol, 2026-07-17, exit codes captured):** `npm run check`
**497/497 (39 files), CHECK_EXIT=0** · `npm run gradcheck` 44/44, EXIT=0 · full no-flags
`npm run accept`: **49/49, ACCEPT_EXIT=0** — gate 5 at full depth: division of labor **6/6**,
legible characterization **6/6** (log: scratch/accept_full_sorted_census.log). Probe-after:
**every figure's relabeling spread is exactly 0.000000**, global swap Δ=0 bit-exact (pre-fix:
18.6–27.7% on goldens, 27.3% on the champion — see Step 0 below). GUI verified live from the
worktree (chips regrouped x·y·dist·extent·angles, axial tilt overlay + honest caption,
glossary 24/14 with the deferred-bearings entry, panel "14 distinct carriers (census 24)").

**The census now:** 24 live cells (15 ratio / 6 interval / 3 cyclic; 6 dead + 2 DEFERRED
`frame.{lo,hi}.angle` endpoint bearings — no linear order on the circle), 14 distinct
carriers = 12 ratio {left/right x, lower/upper y, mid x/y, fr·near/mid/far dist, |run|,
|rise|, length} + 2 cyclic {tilt (axial), fr·mid angle}. Parts `lo`/`hi` are POST-PROJECTION
smooth selectors (smin/smax = midpoint ∓ sabs/2); |run|/|rise| = sabs of the signed spans;
tilt = the doubled angle computed as atan2(2ΔxΔy + 0, Δx²−Δy²) — NOT 2·atan2, and the "+ 0"
signed-zero canonicalization is load-bearing (goldens are exactly vertical; caught by the
bit-exact self-check). Dedup rule CHANGE recorded in CONCEPT §5: displacement channels merge
under either-sense parallelism (axial forms erase the anti-parallel negation).

**Config decisions (each with rationale comments in config.ts):** `census.epsSort = 2` pu —
reader tie-resolution width at the legibility spread-floor scale (the fabricated tie split
never exceeds what the reader could resolve); `salience.thetaAngleAxial = 0.7`,
`legibility.spreadFloorAngleAxial = 0.1` (2× bearing scales — doubling maps physical δ to
2δ); new `angleKind: bearing|axial` stamp — eq pairs require equal kind (angle eq-pairs are
structurally EMPTY this census; machinery intact); `fixedCarriers.order` repointed to
`page.midpoint.projPar`; `basinhop.moves.relabel = {weight: 0}`. offPageInk's sampler was
symmetrized barycentrically (mirror-pair accumulation — the old `A + t·(B−A)` form broke
bit-exactness by ~1 ulp/sample); frozenDof repointed to lower y + axial circularVar (its
mirror-asymmetry recorded as accepted for the weight-0 v1 form). Smooth-selection family
relocated to `autograd/ops.ts` (measurements must not import fidelity/); ink paths use
soft-selected endpoints (midpoint ± half-difference blends) and |run|/|rise| midpoint-cross
axis shadows (the start-anchored dogleg is retired — it was label-dependent ink).

**What moved (probe-verified, repins recomputed never guessed — provenance in each pin):**
weak-mode golden total 1.5563 → 1.5788; the golden's grounded stack is now upper y ≡ |rise| ≡
length; order coincidence migrated to the verticality cluster (left/right x ≡ mid x through
ONE ruler — enacted-in-ink, was start-x ≡ fr·start-dist demonstrative); random figures'
floor lifted most (unsigned channels are coherent under any storage); the sub-pixel angle
residue vanished (bearings deferred); a >π/2-span dial is now honestly ambiguous (axial
doubling — pinned as a design consequence); the fRatio ±π cut relocated to physical
verticality with measured whole-figure jump 0.0022 (pinned bounded). Strong evals cost 1.87×
nodes (within the 2.2× budget); optimizer test budgets recalibrated, config untouched.

**Adversarial post-certification review (2026-07-17, 6 dimensions → 2-refuter verification
per finding):** 15 confirmed findings, all fixed, all docs/comments/test-honesty except one
score-neutral code fix; `npm run check` 497/497 and the invariance gates 23/23 after fixes.
Headliners: the canonical θ_ax formula in CONCEPT/ARCHITECTURE was missing the load-bearing
`+ 0` signed-zero canonicalization (docs now state atan2(2·Δx·Δy + 0, Δx² − Δy²) with the
corrected bit-identity argument); `sigmaEqFor` now routes by angleKind to new
`sigmaEqAngleAxial = 0.2` (+ GNC `sigmaEqAngleAxialStart = 1.2`) — score-neutral under the
default axis-parallel frame (angle eq-pairs structurally empty; pinned suites bit-unchanged)
but correct for future rotated-frame censuses; ARCHITECTURE/README now record the 2026-07-17
certificate as the certificate of record (quality range 0.782–0.795 from the gate-5 log) and
the kinds table is re-derived from the new certification. Review also independently
re-executed the Step-0 probe at commit 2021d37 (reproduces every recorded number) and the
probe-after (zero spread confirmed), recomputed 30+ pins bit-exactly, and verified the gate
files byte-identical to their introduction commit.

**eqGauss weighted-guard fork FIXED (2026-07-17, the review's spun-off follow-up task):** the
exact twin `eqGaussN` hand-rolled its weighted mean with `max(Σw, 1e-12)` while the tape's
`wmean` divides by `Σw + 1e-12` — a latent Value/exact fork, unreachable this census (no live
same-angleKind angle pair) but live under a rotated frame. Deep fix, not a guard swap:
`eqGaussN` now COMPOSES from `wmeanN`/`meanN` (statsN.ts — the same exact twins the Value path
mirrors), so the Σw+ε guard is shared by construction; the two `W_EPS` constants (ops.ts /
statsN.ts) now cross-reference each other. Canonical form is the tape's `Σw+ε` (smooth — no
kink at Σw ≈ ε; all-invisible ⇒ mean 0 ⇒ eq 1, priced by the q/salience gates; same "NOT
Math.max — lockstep by design" stance as smoothMaxN). Pinned by 4 new tests in
coincidence.test.ts (ordinary weights ulp-lockstep, Σw ≈ ε fork regime, w ≡ 0 ⇒ eq = 1 both
twins, unweighted branch bit-exact); mutation-checked — reintroducing the max guard fails the
Σw ≈ ε test. `npm run check` 501/501, EXIT=0.

**Deferred, unchanged (registered 2026-07-16, do not re-derive):** (1) effective
multiplicity / the same-ink double-count; (2) Option C visible orientation rules
(cross-channel demonstratives); (3) witnessed-equality refinement of strong coincidence.

---

#### Implementation log (2026-07-16/17 session)

**Step 0 — the artifact, measured (probe BEFORE code; `scripts/probe_orientation_artifact.ts`,
K=64 seeded label-subsets/figure, certified objective strong/0.2 + offPageInk 0.5):**
- Goldens: spread 0.256–0.380 = **18.6–27.7% of stored total** (mean |Δ| 0.24–0.36); headline
  champion: spread 0.427 = **27.3%** (mean |Δ| 0.388). Random figures swing 0.15–0.38 absolute
  and GAIN up to +0.31 from lucky relabelings. Stored labeling is the best of all sampled
  labelings for every golden and the champion — evolved figures already farm the label fiber.
- Worst-scramble attribution = the predicted signature: signed `rise` fails F_ratio
  sign-coherence (1→0), `end y` scrambles tips with zeros, the quiet `start y` wakes as a loud
  carrier in both relations, data-ink shifts, the grounded coincidence stack partially dies.
- **Design-note correction (probe falsified §1's global-swap claim):** the score is NOT ≈
  invariant under swapping ALL segments at once — only the reward is (Δreward = 0 bit-exact on
  the goldens). Two census members have no swapped twin: (a) coincidence eq() compares SIGNED
  values, so the golden's 3-pair grounded stack (end y ≡ rise ≡ length) collapses to 1 pair
  under the global swap (Δ −0.0173/−0.0263/−0.0184/−0.0269 on page+1/saturated/loud/champion);
  (b) `tilt` shifts by π per swap (F_ord/F_ratio are not π-shift invariant; moves reward up to
  ±0.06 on random figures). Both residuals are exactly what |rise|/|run| and axial tilt
  eliminate — the fix subsumes the correction; the invariance gate covers the global swap too.
- fp footnote: pre-existing non-associativity residues ~1e-25…1e-10 observed in global-swap
  deltas (documenting per design §5). Champion's stored total under today's live config is
  1.562907 vs the 1.5605257621835127 recorded in its JSON (config drift since the headline run).

### Concept session — orientation neutrality: the sorted census (2026-07-16, design only)
DEFECT identified: the score reads stored start/end labels, but the drawn mark is an
UNORIENTED stroke — relabeling endpoints changes the score while changing zero ink (the
"scrambled golden" distinguishes ink-indiscernibles). Principle registered: **exchange
symmetry** (the per-mark sibling of v2 direction symmetry). User decisions: rejected
max-over-global-labelings (too weak), max-over-all-2¹²-labelings and optimizer relabel
moves as the fix (too charitable / leaves the score irrational), and the visible-rule
catalogue (informal concepts; deferred). ADOPTED: the **sorted census** — replace name-parts
{start,end} with smooth min/max per channel (left/right x, lower/upper y, near/far dist),
unsigned |run|/|rise|, axial tilt via angle doubling; endpoint bearings deferred. Acceptance
criterion: swapping stored endpoints of ANY subset of segments changes the score by exactly
zero (bit-exact). Full spec, decision record, probe-first workflow, and downstream sweep:
`handoffs/2026-07-16-orientation-neutral-census-design.md`. NOT implemented this session
(concept session by user request); Step 0 for the implementing session is the relabel probe
that measures the artifact's size before any code changes.

### Basin hopping in the GUI — optimizer pod + HopSession (2026-07-13, user request (b))
GUI-reproducibility milestone: the search layer that produced the certified bar-chart discovery
is now watchable and recreatable in the app.
- **Incremental L-BFGS** (`optim/lbfgs.ts`): the closed loop refactored into `LbfgsState` +
  `initLbfgs` + `lbfgsIterate` (one two-loop/weak-Wolfe iteration per call, in place);
  `lbfgsMaximize` is a thin drain — same algorithm, pinned by the analytic suite (28/28
  consumer tests unchanged).
- **Incremental Chain** (`optim/basinhop.ts`): the chain state machine advanced one L-BFGS
  iteration per `stepIteration()`; on quench completion it runs the Metropolis step and starts
  the next proposal, returning a `HopEvent`. Headless `basinHop()` = drain a Chain — ONE
  implementation, two drivers; rng consumption order preserved (seeded runs reproduce).
- **HopSession** (`optim/hopSession.ts`) implements the sessionApi contract: slot = one chain
  (`config.basinhop.chains`, 3); the running trajectory is the chain's current quench (figure
  animates as L-BFGS iterates); EVERY completed quench freezes into the gallery as the basin it
  found ('plateaued' ⇔ certified stationarity, 'capped' ⇔ iteration cap); maxSteps ↦ live
  per-quench cap, plateau-eps ↦ live stationarity tolerance ‖∇S‖∞; slot 0 starts from the
  figure seed. No annealing anywhere (quench-never-remelt).
- **Optimizer pod** (`ui/optimizerPod.ts` + `config.optimizer` + prefs): multi-start | basin hop
  chips with the standard pending/live honesty semantics (persist immediately, bite on Reset /
  new seed; the live label reads the session INSTANCE, never a stored setting). Default stays
  'multistart' (the gate-5-certified layer); basin hop is opt-in until it earns its own
  certification (promotion protocol).
- Tests: `hopSession.test.ts` (9 — contract conformance incl. stable-id/detail-resolution for
  done chains, seeded determinism, live cap effects), `optimizerPod.test.ts` (4), app
  integration (pending-until-Reset factory switch + pref persistence across "reload").
- **Verified live in the browser** (2026-07-14): basin hop selected via the pod → Reset → chains
  quench in-app; at step 160 the live totals were 1.574 / 1.140 / **1.797★ — above the golden
  reference cell (1.746)** and still climbing (multistart needs thousands of Adam steps for
  ~1.5). Perf findings fixed at config level: hop mode steps once per frame
  (`basinhop.stepsPerFrame` — one L-BFGS iteration ≫ one Adam step in evals; 4/frame saturated
  the renderer) and live thumbnails re-score at most every 8 quench iterations. Full
  `npm run check` green (exit 0) on the final code. NOTE for hop mode: the header controls
  remap — "max steps" = per-quench iteration cap, "plateau eps" = stationarity tolerance
  (1e-5 recommended; stored 1e-7 makes quenches polish very long before hopping).
- **Post-ship contract bug caught by the suite (2026-07-15):** Chain's option defaults read the
  GLOBAL config, so HopSession's snapshotted session cfg (hops / quench cap / tHop) never
  reached its chains — session overrides were silently ignored (the shallow-config contract
  tests ran at full depth and timed out, which is exactly why the suite pins cfg-threading).
  Fixed: HopSession threads cfg.basinhop into every Chain explicitly. Definitive gate with the
  npm exit code captured directly: **470/470 (37 files), NPM_EXIT=0**.

### ✅ offPageInk PROMOTED to the certified default (0.5) — the page era is the default era (2026-07-13)
Full-depth `npm run accept` under the re-based page-era gates: **ALL GREEN** — gates 1–4
(rankings incl. mirrored-bars-legible on the centered page, monotonicity, salience, signed-ratio
/NaN) plus gate 5 at full depth: division of labor **6/6**, legible characterization **6/6**
(scratch/accept_full_certification.log). `config.penalties.offPageInk` 0.0 → **0.5**. The GUI
now runs the well-posed objective out of the box (GUI-reproducibility: no config edit needed).
Flip fallout, each fixed at its meaning (never blind repins): the disable-everything census
invariant scopes out the page term explicitly (it is CENSUS-INDEPENDENT by design — the reader
sees ink whether or not they decode it); offPageInk's "without" comparison opts out explicitly;
the weak-mode HEAD pins opt out explicitly (they document the pre-page weak objective); the
dial ranking pin re-based loud→page golden (off-page relic); the fold-rescue regression rebuilt
at PAGE SCALE (the old x→1105 layout put both variants on the term's flat plateau).
`npm run check` **455/455 (35 files)**.

### Readings diagram — an interactive key inside the Readings pod (2026-07-13, user request)
Hovering (or keyboard-focusing) any reading chip now lights up, on a fixed sample line inside
the pod, the exact geometry that reading measures — literally its MEASUREMENT PATH where one
exists (the strong-coincidence catalogue: point x = ruler from the y-axis, point y = plumb to
the frame axis, fr·dist = the radial ruler from the origin, run/rise = dogleg legs, length =
the ink itself) and reference arcs for the two angle families (tilt vs the page direction;
fr·angle = the point's bearing as seen FROM the origin). Caption shows label, the value on the
sample line (pu/rad), and a one-line meaning (fr·dist: "the radial ruler — the value carrier of
polar/radial encodings; for a grounded start it coincides with start x, the axis identity").
- `src/ui/readingsDiagram.ts` (self-contained, glossary pattern: appended into the strip's
  details, one delegated hover/focus listener; catalogue DERIVED from allCarriers so it can
  never drift from the census). CSS in index.html — including the load-bearing
  `.rdiagram [hidden] { display:none }`: the hidden ATTRIBUTE has no UA style for SVG elements
  (caught in live browser verification; jsdom cannot catch it).
- Adversarial tests (6): catalogue covers EXACTLY the distinct-carrier set (drift fails both
  ways); **SEMANTICS LOCKSTEP** — every displayed value equals REGISTRY.extract on a figure
  whose segments are the sample line (the diagram cannot lie); hover shows exactly one overlay;
  mouseout restores the hint; keyboard focus previews. `npm run check` **455/455 (35 files)**.

### "Load file…" — headless champions inspectable in the GUI (2026-07-13; GUI-reproducibility)
User principle registered this session: results must be RECREATABLE IN THE GUI — headless
findings are provisional until surfaced in the app. First installment: a **Load file…** button
(controls.ts) imports a JSON file — either a full saved memo (displays under its own snapshot,
as before) or a BARE 48-number figure (`{figure:[…]}` or a raw array, e.g.
scratch/headline_champion.json), which the app scores under the LIVE session objective and
dataset, exactly like the reference cell — so a basin-hopping champion can be dropped into the
app, inspected in the score panel, and compared against the reference and live trajectories.
`persistence/store.parseImport` does the shape-validation (48 finite numbers; junk → null);
app.ts synthesizes the loaded view (figureSeed −1 ⇒ caption "imported figure, scored under the
live objective"). Tests: parseImport suite (memo/bare/raw/junk) + controls stub. Verified live
in the browser: the headline champion renders as grounded ordered bars on the canvas.
Note: vite dev server needed a restart to pick the changes up (config edit mid-session wedged
HMR) — `npm run check` **449/449 (34 files)**. Remaining GUI-reproducibility work: (b) basin
hopping as a selectable optimizer mode (incremental L-BFGS stepping + HopSession behind
SessionApi + next-session selector); (a) default flips on certification.

### Acceptance suite re-based to the PAGE ERA + centered page (2026-07-13; certification running)
User decisions: mirror gates keep their meaning by CENTERING the page (`pageBounds` now
[−100,100]² — a mirrored RATIO encoding passes through the true zero, so a positive-quadrant
page broke direction symmetry BY GEOMETRY; bars fill the upper half, mirrored bars the lower;
figureInit stays [0,100]² so seeds/reproducibility are untouched; M8 movable frames remain the
deeper answer). `pageGoldenBarChart` grounds at the FRAME AXIS (never the page bottom — the
coincidence stack lives at the true zero) and takes `sign: -1` for the mirrored golden.
`scripts/accept.ts` re-based: gates run under **CFG = defaults + offPageInk 0.5** (certify the
config being promoted) on the page-era goldens; the GUI reference cell (ui/reference.ts) now uses
the same layout (the loud golden is an off-page relic; the W3 reference-cell fix is done).
- Quick smoke (`--quick --seeds=1,2`): gates 1–4 ALL GREEN under the re-base — including
  "mirrored bars LEGIBLE" on the centered page (the point of centering) and every ranking margin;
  gate 5 numbers at 2 seeds/quick cap are by-construction artifacts (documented).
- Repins from the geometry shift: radiusGate probes (mid-row items now sit near the origin —
  honestly gated; probe the row ends), app.test reference expectations recomputed from
  pageGolden. vitest testTimeout 30 s globally (the gated tape runs full-score gradchecks at
  6–12 s; the 5 s default flaked under suite load). `npm run check` **445/445 (34 files)**.
- **Full-depth `npm run accept` certification LAUNCHED** (scratch/accept_full_certification.log)
  — its verdict decides the offPageInk 0.5 default flip. GNC certification remains queued
  separately (one default change per certification).

### ★ HEADLINE (2026-07-13): the evolver DISCOVERS the bar chart as a certified maximum
Phase D of the optimizer plan (scratch/headline.ts + headline.log; champion saved to
scratch/headline_champion.json). From RANDOM starts, under the well-posed objective (finite-page
term at 0.5 + the bearing radius gate) with basin-hopping chains (kick σ15 / swap / flip,
L-BFGS quenches), seed 1's champion IS the bar chart: vertical (⟨|run|⟩ 0.2 pu), grounded
(⟨|start-y|⟩ 0.1 pu), x-monotone 11/11, sales→end-y q 0.99 / order→start-x q 0.92 — smooth
1.496 / exact 1.561 vs the certified golden maximum's 1.496 / 1.562, and classified
**maximum with the IDENTICAL spectrum (0 escape / 1 flat / 47 curved)**: the same basin, found
blind, in 4 chains (~25k quench iters). Seed 4 found the MIRRORED bar chart (grounded, vertical,
x-reversed 11/11, Δ −0.019 — legible per direction symmetry); seeds 2–3 landed in lesser
tilted/floating basins (Δ −0.06…−0.08). The project's v1 "done" criterion (CONCEPT §10) — bars
emerge from random seeds under the score alone — is now met at CERTIFIED-stationarity strength
under the comprehensive objective.
- Remaining before default flips: the acceptance-suite re-base onto page-era fixtures (registered
  certification debt), then `npm run accept` under offPageInk=0.5 (+ the GNC decision).

### W3.2 bearing radius gate — the origin-parking cliff is CLOSED (2026-07-13)
User-approved FULL form: every consumer of an angle carrier weights item i by
w_i = ρ²/(ρ²+θ_b²), ρ = the norm of the SAME part vector the bearing reads (point radius from
the frame origin for fr·angles; segment length for the tilt), θ_b = salience.thetaBearing (5 pu).
A bearing with no visible radial extent smoothly carries no weight — the reader-model fact
(bearings are unreadable without radial distance), the eps.length/θ_ink precedent, and the only
fix that actually removes the discontinuity (gating the CELL by a smooth factor leaves the
item's O(1) value swing inside every statistic).
- Weighted moments (`ops.wmean/wvariance/wcovariance` + statsN twins, Σw ε-guarded: all-invisible
  ⇒ 0, never 0/0); weighted rung forms (τ_sym pairs by wᵢwⱼ; Mardia fIntCirc on weighted moments;
  fRatio's base/ŝ/coherence weighted) routed by an optional param — w ≡ undefined keeps length
  carriers BIT-EXACT; angle salience = meanVis · Var_w/(Var_w+θ²); coincidence angle-pair eq
  weighted by wa·wb; weights live on the Measurement (visWeights/visWeightsValue, angle-only).
- **Certification unlocked:** the page-golden polish, which stalled UNCERTIFIABLE at the cliff
  (‖∇‖∞ 5e2, f discontinuous at 1e-10 steps), now reaches a certified MAXIMUM in 353 iters/8.5 s:
  0 escape / **1 flat** (the translation invariance) / 47 curved — exact 1.417 → 1.563.
- Tests `src/core/radiusGate.test.ts` (11): w≡1 exact reduction; equal-weight cancellation
  (common-radius dial invariant); gate limits; CLIFF CONTINUITY (score moves O(δ) through the
  origin in every departure direction — was −0.016 at δ=1e-10); unit-level gradchecks of every
  weighted rung through values AND weights (relL2 ~1e-10); full-tape gradcheck near the origin;
  differential V/E lockstep (the ~0.05 V/E gap is the PRE-EXISTING ordinal-surrogate slack —
  measured identical on clean and origin-parked figures; naive tight lockstep was a wrong test).
- Honest repins (recomputed, never guessed): dial rung/salience recomputations now pass the
  gate's weights (dial needles share one radius ⇒ equal weights cancel up to the Σw+ε footprint);
  coincidence angle-pair eq recomputed with pair weights; strongCoincidence weak-mode HEAD pins
  re-pinned via scratch/repin_weak.ts (shifts 2e-4…2e-3 — the gate's footprint, both modes).
- Gates green: `npm run check` **445/445 (34 files)**.

### W3.1 finite-page term + TWO objective discoveries (2026-07-13, long session)
**Off-page ink penalty shipped** (`penalties/offPageInk.ts`, user-approved form): ink outside
`config.pageBounds` is unreadable — mean per-segment off-page fraction via smooth membership
σ((p−(x0−m))/τ)·σ(((x1+m)−p)/τ), sampled along the ink. Registered at weight 0 (promotion
protocol); certified target 0.5. The GRACE MARGIN m is load-bearing: with the transition at the
raw edge, a grounded baseline (start-y = 0, the canonical optimum!) paid σ(0) = 50% membership —
the term fought grounding (caught by tests; margin 10/softness 2.5 ⇒ on-edge pays ~2%). New
fixture `pageGoldenBarChart` (fills pageBounds; the fair benchmark of the page era — loud spans
x→1105, saturated bars→281: both are OFF-PAGE relics). Tests: offPageInk.test.ts (9, incl.
GROUNDING-NOT-PUNISHED and a full-tape gradcheck at weight 0.5). `npm run check` 434/434.
- **Asymptote CLOSED (Phase B probe, scratch/polish_page.ts):** polish of the page golden drifts
  34 pu (vs 167,450 without the term) and the in-page golden outranks the off-page saturated one
  (1.459 vs 1.422). Caveat: the term is a WALL, not a retrieval force — a far-off-page figure
  certified as a (local) maximum out on the flat plateau (offFrac 0.836); harmless for in-page
  inits; GNC on softness is the lever if retrieval is ever wanted.
- **DISCOVERY — the ORIGIN-PARKING cliff (pre-existing, not caused by the page term):** the
  polished page golden stalls uncertifiably (‖∇‖∞ 5e2–1.6e4, line search dead at t = 2⁻⁴⁰, and
  f(x + 1e-10·ĝ) − f(x) = **−0.016**: a genuine DISCONTINUITY). Diffing exact breakdowns across
  the jump (scratch/cliff_probe.ts): segment 0's start is parked at exactly (0, −0.0000) — the
  frame origin — where `fr·start angle` = atan2(0,0) is undefined; an infinitesimal move swings
  the bearing O(1), salience/q of the angle carrier jump discontinuously, and the DATA-INK charge
  jumps +0.013. The objective rewards parking marks at the origin (bearing goes quiet-by-
  singularity, dodging ink) and is discontinuous there — optimizer rides the cliff edge; quenches
  end 'non-stationary' through no fault of the optimizer. Fix belongs in the scoring layer
  (reader model: a bearing is unreadable without visible radial distance — a radius gate on
  bearing consumers, the eps.length precedent); form is the user's call (registered W3 decision).
- **Certification debt registered:** the acceptance-gate suite (scripts/accept.ts) is built on
  pre-page-era fixtures (loud golden etc. are off-page) — certifying offPageInk=0.5 as default
  requires re-basing the gates on page-era fixtures first.

### W2.3 graduated non-convexity — the anneal generalized to the score's sharpness knobs (2026-07-13)
`src/optim/anneal.ts`: the session's inline T-anneal extracted into a pure module (session.ts
delegates) and generalized to graduated continuation (Blake–Zisserman GNC) over the constants
whose small final values create the narrow late-stage valleys W1/W2 measured: the coincidence
kernels σ_path/σ_eq (gradient reach ~2–3σ — the fold episode's missing grounding pull) and the
LSE sharpness β (soft early ⇒ near-miss carriers keep gradient share). One law, one clock:
v(k) = final + (start−final)·e^(−k/τ), per-trajectory. Config `anneal.gnc` — **default OFF**:
enabling changes certified session dynamics, so the default flip awaits a full `npm run accept`
certification (the strong-coincidence promotion precedent). Tests (`anneal.test.ts`, 7): v1
T-anneal BIT-EXACT compatibility with the old inline formula, identity (not copy) when disabled,
per-knob direction (σ falls, β rises) and convergence to certified finals, no input mutation,
and a tape-reach check (k=0 vs k=∞ score a real figure differently). Session suite unchanged.

### W2.2 basin hopping + structured move library (2026-07-13)
`src/optim/moves.ts` + `src/optim/basinhop.ts` + `scripts/basinhop.ts` (`npm run basinhop`),
config in `config.basinhop`. Perturb-QUENCH-Metropolis over basins (Li–Scheraga 1987, Wales–Doye
1997) with the three W1-mandated differences from the session's evolve layer: quench-never-remelt
(L-BFGS polish at the final objective, not a re-anneal from tStart), STRUCTURED small moves
instead of the isotropic 48-coordinate σ=20pu near-restart, and a Metropolis chain on quenched
scores instead of greedy mutate-the-best. Moves are the generators of the measured discrete basin
indices: **kick** (a few segments, continuous escape), **swap** (two segments' 4-blocks —
ordering basins), **flip** (end ↦ 2·start − end, displacement negation about the base — sign-
pattern basins). Inflation-asymptote honesty: per-hop quench budgets are EQUAL by construction
(config comment documents why); the real fix stays a W3 scoring decision (finite page).
- The core `basinHop(scoreFn, gradFn, x0, moves, rng, opts)` is generic and testable on analytic
  objectives; `basinHopFigure` binds the real objective + configured moves.
- Adversarial tests `src/optim/basinhop.test.ts` (8): move algebra (involutions, exact block
  exchange, untouched coordinates, seeded determinism); double-well chain semantics (control
  stays in its basin, discrete move crosses, greedy accepts no downhill, hot chain does while
  best-so-far survives); and the pinned real-objective regression **reflections rescue the
  floating fold** — flip-the-down-bars + quench beats quench alone from the fold basin (the
  2026-07-12 episode's inter-basin move, now permanent). Instructive test finding: L-BFGS's
  unit-scale first step is NOT basin-confined on a 1-D toy well (it vaulted the O(1) barrier);
  quench basin-confinement holds when basins are wide relative to the step scale (the 48-d case).
- Gates green: `npm run check` **418/418 (31 files)**.
- **First chains (seeds 1–3, 60 hops, 300-iter quenches, 676 s wall TOTAL —
  scratch/basinhop_demo.log):** best exact 1.582 / 1.685 / 1.716 vs the full-depth session bests
  1.594 / 1.751 / 1.744 (quenched) — slightly below, at a small fraction of the compute
  (5.5k–13k quench iters/chain vs ~10⁵ session evals/seed). Machinery validated, superiority
  NOT yet demonstrated. Per-move acceptance is diagnostic: kick ≈ 95% (σ=8 too gentle — mostly
  re-quenches into the same basin, Δ≈0 auto-accepts), swap ≈ 55%, flip ≈ 5–40% (rare but these
  are the genuine inter-basin transitions). Next: an equal-compute bench (chains vs session) with
  a knob sweep — kick σ up, hops into the hundreds, tHop vs the measured 0.05–0.3 basin margins.

### W2.1 L-BFGS polish phase — the first CERTIFIED maximum of the objective (2026-07-13)
`src/optim/lbfgs.ts`: limited-memory BFGS ASCENT (public face maximizes; internally textbook
minimization of −S, Nocedal–Wright Alg. 7.4) with a WEAK-WOLFE line search (Lewis–Overton
bisection) and stationarity termination (‖∇S‖∞ ≤ diagnose.gradTol). Config in `config.lbfgs`.
Two real defects caught by the adversarial tests during construction (both are now pinned):
(i) the "run the two-loop on ∇S with negated ρ,y" sign shortcut is NOT equivalent to the
minimization recursion (the second-loop s·(α−β) term breaks); (ii) Armijo-only backtracking
stalls permanently on indefinite stretches — steps keep being accepted while every curvature
pair is rejected, so the memory freezes (Rosenbrock, iters 3+: |d| constant 1.8e-3, ys < 0
forever). Weak Wolfe guarantees yᵀs ≥ t(1−c2)·slope > 0 for accepted pairs.
- **Payoff experiment (scratch/polish_golden.ts):** from the saturated golden, L-BFGS reached a
  CERTIFIED stationary point — classify: **maximum** (0 escape / 17 flat / 31 curved),
  ‖∇‖∞ = 9.1e-6 — in **682 iters / 743 evals / 10.9 s**, exact 1.804 → **1.8745**; the Adam
  quench was still climbing after 10⁴ steps. The two-phase design (Adam explore → L-BFGS
  certify) is validated.
- **NEW OBJECTIVE FINDING — the inflation asymptote.** The polish drifted **167,450 pu**
  (~240× scale-up): the objective weakly but monotonically rewards unbounded inflation — every
  fidelity rung is scale-invariant while salience s = Var/(Var+θ²) → 1 from below, so "grow
  forever" is an asymptote whose gradient decays below any tolerance. Consequences: (a) session
  figures inflate indefinitely and the plateau detector reads the decaying climb as convergence
  (the W1 quench drifts of 300–400 pu were this); (b) exact-score comparisons across figures are
  polluted by how far each rode the asymptote (part of the golden's +0.07 polish gain is
  inflation, not structure); (c) certified maxima sit far out the asymptote where many directions
  are numerically flat (the 17). Registered W3 item: the reader model lacks a FINITE PAGE — a
  principled viewport/page-bounds term (ink beyond the page is illegible) would give the score a
  preferred scale; until then, benchmark comparisons should be quoted at matched salience.
- Tests `src/optim/lbfgs.test.ts` (5): ill-conditioned concave quadratic κ=1e4 certified in <100
  iters; −Rosenbrock to (1,1); monotone-ascent + honest eval counts; zero-iteration at optimum;
  real-objective polish beats the Adam quench's gradient norm by ≥10×.
- Gates green: `npm run check` **410/410 (30 files)** (diagnose quench integration test got a
  raised 30 s timeout — same precedent as the gradcheck's — after a parallel-load flake).

### W1 endpoint diagnostics — certify what a frozen endpoint IS (2026-07-12)
First workstream of the optimizer-improvement plan (user-approved order W1 diagnostics → W2
optimizer → W3 scoring). Motivation: evolved endpoints sit below the golden score yet are
hand-improvable, which conflates THREE failure classes the plateau heuristic cannot distinguish —
stopped-not-stuck (termination), saddle (escapable stationarity), and genuine multimodality.
- **Library** `src/optim/diagnose.ts` (pure numerics, generic over GradFn/ScoreFn):
  `fdHessian` (central FD of the exact autograd gradient, 2n grad evals), `jacobiEigenvalues`
  (dense symmetric spectrum — 48×48 is toy scale), `classifyStationarity` in ASCENT semantics
  (non-stationary / saddle with counted escape directions / maximum-up-to-invariances — flat
  eigenvalues are the score's exact invariances and never held against a point), `quench`
  (fresh-Adam polish at the FINAL objective, anneal off, ~300× stricter plateau — the W2
  two-phase optimizer's polish reference), `lineProbe` (Goodfellow-style 1-D interpolation probe:
  monotone ⇒ premature stop; dip ⇒ genuine basin wall). Tunables in `config.diagnose`.
- **Workflow** `scripts/diagnose.ts` (`npm run diagnose -- --seeds … --top … --max-steps …
  --restarts … --quench-steps … [--no-probes]`): golden stability audit (quench-the-golden:
  a benchmark that moves under its own objective is a scoring problem, not a search problem),
  per-seed endpoint classification + quench gains, line probes quenched-endpoint → quenched
  saturated golden, verdict histogram summary.
- **Fixture** `saturatedGoldenBarChart` (fixtures.ts): the loud golden's VALUE carriers sit at
  salience ≈ 0.93 (100-unit span vs θ_len 10) while evolved figures inflate to s → 1 — a ~0.07
  display handicap on the reference cell, confirmed by probe to be able to invert displayed
  rankings. The saturated layout solves s(k·v) = 0.99 exactly; fair benchmarking uses it.
- **Session finding (probe, scratch/census_probe.ts):** the user's floating-fold variant
  (constant mid-range start-y baseline, end-y = k·v exact, mixed up/down bars) at total 1.902
  under the DELIBERATE reduced objective (10 readings disabled incl. length/rise + matchBonus
  off) is (a) nearly optimal for that "position-only reader" — Cleveland's position>length,
  rediscovered; (b) still 0.065 BELOW a salience-matched golden (1.967 vs 1.898) — the margin is
  exactly the data-ink charge on the salient half-tracking angle carrier; (c) displayed as a win
  only because the reference fixture is salience-handicapped (1.899). Scoring lessons registered
  for W3: reward census (decoded) ≠ ink census (visible) — disabling a reading currently exempts
  its ink from data-ink; reference cell should use the saturated golden.
- Adversarial tests `src/optim/diagnose.test.ts` (15): analytic spectra (rotated diagonal),
  FD-Hessian vs known quadratic Hessian, ascent-semantics traps (a MINIMUM of the ascended
  objective must classify as saddle-class, not maximum), flat-direction tolerance, barrier vs
  monotone vs rise-then-fall probes, real-objective quench recovery, saturated-fixture salience.
- Gates green: `npm run check` 405/405 (29 files) · typecheck · lint.
- **Full-depth certification (2026-07-13, seeds 1–3, maxSteps 5000/restarts 20, quench ≤10⁴,
  wall 60 min — scratch/diagnose_fulldepth.log):** verdicts **12/12 non-stationary, 0 saddle,
  0 maximum** — at FULL depth the plateau detector froze every endpoint mid-climb (quench gains
  +0.008…+0.043, all quenches still climbing at cap). Golden audit: the hand-built golden is NOT
  a fixed point — loud quenched 1.642→1.784 (+0.142), saturated 1.804→**1.833** (+0.029, still
  capped; drift 300–400 pu). Honest bar-chart target = the QUENCHED saturated golden (≥1.833).
  Line probes: barriers 0.27–0.49 between every quenched best endpoint and the quenched golden —
  the remaining gap (best endpoint 1.751) is BASIN, not finishing. Two consequences for W2:
  (i) first-order Adam cannot certify stationarity at any reasonable budget (nothing — not even
  the golden — ever reaches a stationary point under the current dynamics; every reported score
  is a snapshot of an unfinished crawl) ⇒ the polish phase must be second-order-ish (L-BFGS);
  (ii) the move library (swaps/reflections) carries most of the remaining gap.

### Glossary panel — read-only newcomer key in the sidebar (2026-07-07)
A fold-open **Glossary** panel now sits between the Reinforcement and Score panels, reusing the
Readings strip's fold mechanism verbatim (`<details class="readings glossary">`, ▸/▾ summary,
`.rhint`/`.rgname` styling). Collapsed by default; static read-only reference — no chips, no
pending/live state, no callbacks, no update in the notify loop; mounts once. Content lives in the
exported `GLOSSARY` structure (`src/ui/glossary.ts`) — 4 titled groups, 37 `{term, def}` entries:
Readings (the 16 distinct-carrier labels, verbatim), Score terms (11), Reinforcement (4), Run
terms (6). Like the Readings strip it invents **no** fold persistence (prefs untouched).
- Files: `src/ui/glossary.ts` (new), `src/ui/glossary.test.ts` (new, 10 adversarial tests),
  `src/ui/app.ts` (+panel div, mount call), `index.html` (glossary-row CSS only).
- Adversarial coverage: iterate `carriers(config)` and assert every live label is a term AND the
  Readings group is EXACTLY the carrier-label set (drift either way fails); fold collapsed-by-default
  + open/close; no `setItem` on mount; siblings (Readings/Reinforcement/Score) still render.
- Gate green: `npm run typecheck`, `npx vitest run src/ui` (80/80), `npm run build`. Verified live
  in the GUI: panel order datapanel→readings→reinforce→**glossary**→score, 37 terms/37 defs, 0
  chips, glossary Readings terms == on-page carrier chips exactly.

### Strong coincidence PROMOTED to the config default (2026-07-03, certification green)
`config.bonuses.coincidence.mode` default flipped 'weak' → 'strong' (weight unchanged at 0.2;
weak stays selectable via the UI 3-state selector or config). **Certification** — full
`npm run accept` under strong/0.2: **49/49 checks, division of labor 6/6, LEGIBLE 6/6**;
full-depth per-seed quality 0.799–0.807 (totals 1.583–1.711), ~19–21 min/seed at the ~2× strong
tape. The acceptance certificate of record now refers to strong/0.2 (ARCHITECTURE §Verification
noted). **Test repin at the right layer** (no invariant weakened; recomputed via
`scripts/probe_promotion_repin.ts`, never guessed): weak-pinned values (v2.2 bit-exact HEAD
totals, weak pair thresholds, all weak arms of weak-vs-strong contrasts) now run under an
EXPLICIT `mode: 'weak'` override — the pins are byte-identical; default-config tests re-pinned
to honest strong values (golden bonus 0.0584, coin sales 0.191, order 0.101 — via the axis
identity start-x ≡ fr·start dist; randomHeightBars order 0.205) with strong-default supplements
ADDED next to the kept weak assertions; the tape-budget test compares explicit weak (31,293
nodes) vs explicit strong (61,053, ×1.95 ≤ 2.2); the full-score gradcheck keeps its exact
invariant with a raised per-test timeout (~7 s at the strong default vs vitest's 5 s cap); UI —
default selector reads 'strong' with no stored pref, the pending/apply tests exercise the
non-default 'weak' direction, legacy boolean pref migration unchanged, and the weak rendering
(mode named, NO ink factor) is kept under a stored 'weak' pref (+1 test). Gates:
`npm run check` 372/372 · `npm run build` · `npm run gradcheck` all green.

### Strong (same-ink-path) coincidence — off/weak/strong selectable (2026-07-03, user directive)
The principled resolution of the weak bonus's verified blind spot (axis-by-construction vs
collapse-by-degeneration — the w=0.3 dot-plot and mid-anchor traps). CONCEPT §7's registered
"strong version" open question is CLOSED; §7 now carries the full theory (path catalogue, dogleg
convention, overlap kernel, ink gate, what it fixes).
- **Core** (`measurements/paths.ts` + `score.ts`): every length-class reading gets a MEASUREMENT
  PATH — the page segment its reading procedure traces, derived structurally from
  (anchor, part, reading) against cfg.frame/cfg.page (survives M8): point x = ruler from the perp
  axis at the point's height; point y = plumb from the frame axis; fr·dist = radial ruler from O;
  length = the ink itself; run/rise = dogleg legs, corner (end_x, start_y) — PARALLEL LEG FIRST
  (the convention). Strong pairScore = eq · strongOverlap · q1^p·q2^p with
  strongOverlap = mean_i(ov_i·g_i): ov = smooth orientation-symmetric endpoint kernel (σ_path),
  g = ink gate ‖disp‖²/(‖disp‖²+θ_ink²) — THE collapse killer (a point's coincident paths prove
  nothing). Strong = weak × alignment × ink. Angle pairs (arcs) and origin-free page point
  projections keep the weak formula (no linear ink-path; documented). Everything else — pair set,
  eq cache, pair-LSE, weight, Breakdown plumbing — identical to weak; overlaps cached once per
  unordered pair across relations; tape ≤ 2.2× weak. Config: `bonuses.coincidence.mode`
  ('weak' DEFAULT — the acceptance-validated behavior), `sigmaPath: 5`, `thetaInk: 5`, commented.
  Breakdown pairs gain an optional `overlap` (ink factor, path pairs in strong mode only).
- **UI**: the reinforcement panel's coincidence toggle became a 3-state SELECTOR off/weak/strong
  (exclusive chips, same persist-first/pending/bite-at-Reset semantics); pref migrates the legacy
  boolean ('true'→'weak', 'false'→'off', garbage→config default); score panel bonus row names the
  scored mode ("coincidence bonus (strong)") and path pairs display "· ink 0.98".
- **Verified consequences** (`core/strongCoincidence.test.ts`, +33 tests; 371 green): golden's
  end-y ≡ rise ≡ length triple overlap = mean ink gate exactly (ov_i = 1; 0.773 at K — the small
  bars pay θ_ink; ≈ 0.98 loud); floating bars kill (end-y,length) < 1e-12 while (rise,length)
  survives bit-for-bit (a vertical bar's rise leg IS its ink); dot collapse ⇒ ink gate 0 EXACTLY
  on every pair; mid-anchor's lone (mid-y,length) path-killed (ink 0.09); spokes earn
  (fr·end dist, length); verticality start-x ≡ end-x ≈ 0 (different rulers ≠ same ink) while the
  axis identity start-x ≡ fr·start-dist carries golden's order coincidence; orientation/mirror
  symmetric; near-collapse (3u whiskers) keeps < 1/3 of weak.

### Strong coincidence — adversarial verification pass (2026-07-03, independent verifier)
All six attack lines executed with numbers (probes: `scratch/verify_strong_trap_regression.ts`,
`verify_strong_loopholes.ts`, `verify_strong_ranking.ts`, `verify_strong_grads.ts`,
`verify_strong_bitexact_fingerprint.ts`, `verify_strong_fulldepth_seed.ts`; outputs in
`scratch/*.out.txt`):
- **TRAP REGRESSION (the point)**: at w=0.3 (where weak trapped), weak-mode bonuses: golden 0.226,
  dot collapse 0.201, mid-anchor 0.201 — the traps earn ≈ golden's bonus (per-pair: trap pairs
  0.72 ≈ golden's 0.72 — the blind spot, reproduced). STRONG at 0.3: dot 0.0008 (÷250),
  mid-anchor 0.031 (trap pair mid-y ≡ length 0.723 → 0.066, ink 0.091; residue = the legitimate
  rise ≡ length) while golden keeps 0.088 and outranks both traps statically (1.493 vs 1.424 /
  1.335). Same shape at w=0.2.
- **LOOPHOLE HUNT**: figures farming REAL strong ink (y-axis pileup: 6-pair eq=1 cluster on the
  axis, ink 0.77–0.98; single origin-ray farming fr·dist ≡ length) surrender the ORDER relation —
  reward 0.80–0.92 vs golden 1.49 buries them (totals 0.78–1.11, margins ≥ 0.43 at w≤0.3). The
  strong bonus is parasitic on already-earned q — no ink-farm outscores golden. Found honest:
  a STACKED-on-axis cumulative chart (start-y ≡ fr·start-dist by construction + order via
  start-y) outscores small-K golden 1.58 vs 1.46 on REWARD (wins even at w=0) — a legitimate
  discovered kind, same family as acceptance's spoke/comet finding, not a bonus artifact.
- **RANKING under strong/0.2** (both gate datasets): golden ≈ mirrored (Δ 0.002) beat every
  degenerate/trap/random; margins: mid-anchor 0.05 (static; its dynamic stabilizer is gone),
  dot 0.13, value-sorted/pileups/rays/dials 0.65–1.04, best-of-50 randoms 1.27/1.30 (median ≈ 0).
- **GRADIENTS**: AD = FD on the full strong total, relL2 2.5e-8 (jittered golden) / 2.1e-8
  (jittered floating b=4, ov/gate kernels mid-slope); grounding pull ∂total/∂Σstart_y strictly
  stronger under strong at b = 2/5/8 (−0.0147 vs −0.0076 at b=2).
- **BIT-EXACTNESS vs HEAD (0984dca)**: twin fingerprint in a fresh HEAD worktree — weak mode at
  w=0.2 AND w=0 BYTE-IDENTICAL on 5 figures (exact totals, Value totals, full 48-leaf gradient
  bit-digests); strong-at-weight-0 = weak-at-weight-0 (same node count, root stays sub) per suite.
- **FULL-DEPTH strong sessions at w=0.3 on the trap seeds** (1 and 5 — where weak mode trapped):
  LAUNCHED via `scratch/verify_strong_fulldepth_seed.ts` (the reusable runner + mode arg);
  results land in `scratch/strong_fulldepth_s{1,5}_w03.out.txt` (~10–15 min/seed at the ~2×
  strong tape). READ THOSE OUTPUTS before treating the dynamic trap closure as verified — the
  static closure above (trap pairs path-killed, traps outranked) is verified; the characterizer
  lines in the outputs are the dynamic confirmation.
- **Gates**: `npm run check` 371/371 · build · gradcheck (40) · `accept --quick --seeds=1,2`
  gates 1–4 all ok, gate-5 rows 2/2 Y (the "≥5/2" tally artifact of --seeds, documented in the
  two prior passes); gate-1 numbers bit-stable vs the HEAD acceptance records (defaults weak/0.2
  untouched). Docs updated: CONCEPT §7 strong section replaces the open question; ARCHITECTURE
  module map (paths.ts) + §Verification strong-coincidence invariant block; this entry.
Registered observation: golden's strong ink factor at the acceptance K is 0.773 (not 1.0) — the
dataset's smallest bars pay θ_ink; loud golden ≈ 0.98. Honest, documented in tests/UI. Full
`npm run accept` (weak defaults) unaffected by construction; recommended before ever making
strong the config DEFAULT (the UI selector is the intended entry point today).

### Scoring v2.2 core — coincidence bonus + matchBonus switch (2026-07-02, user-agreed brief)
Beyond correlational doubling (mean-LSE already credits independent readings tracking a relation),
the score now rewards COINCIDENCE: the figure ARRANGING two reading procedures to return the same
number in the same page units (equality = proportionality + shared zero + shared unit — the rung
above ratio; mutual calibration, free redundancy, "commuting readings"). WEAK version only
(same-magnitude 12-vectors); strong same-ink/path version is future work. Per relation, over
same-unit-class carrier pairs: pairScore = eq·q1^p·q2^p with eq = exp(−mean(Δ²)/(2σ_eq²)) (σ_eq
ABSOLUTE per unit class, like salience's θ), aggregated by the same mean-LSE; total = reward +
weight·Σ_R relationCoin − penalty; quality stays reward/#relations. Definitionally-equal readings
never pair (dedup merged them — a class is ONE carrier); only achieved identity earns. Knobs in
`config.bonuses.coincidence` (weight 0.3 — retuned to 0.2 by the verification pass below / σ_len 5
/ σ_ang 0.1 / p 2; weight 0 removes the term
bit-exactly from both paths and the tape). Also `config.aggregation.matchBonus` (default true):
false switches relations to best-carrier-only softmax-mean aggregation (single perfect ⇒ ≈1,
second perfect adds <0.01; documented non-monotone dilution trade-off). Both code paths in
lockstep; eq cached per carrier pair across relations; pairs skip the tape at weight 0.
Verified: golden earns via the NAMED end-y ≡ rise ≡ length triple (eq = 1, bonus +0.229) AND the
start-x ≡ end-x ≡ mid-x verticality cluster; randoms ≈ 0; equal-but-meaningless q-gated ≈ 0;
equal-but-constant salience-gated 0; baseline-grounding eq-gradient monotone (b→0 ⇒ eq→1);
σ_eq routed per unit class (angle pairs pinned to eqGauss(σ_ang) exactly). 296 tests green
(+24 adversarial in `core/coincidence.test.ts`), typecheck/lint/gradcheck green; eval overhead
+19% (26.5k vs 22.5k tape nodes). Breakdown gains `bonuses: {coincidence, relationCoin, pairs}`
(top 4 pairs/relation, contribution > 0.01) — UI consumption + the two prefs toggles
('matchBonus', 'coincidence') are the companion UI task (shipped below, same day).

### Scoring v2.2 UI — reinforcement toggles + coincidence display (2026-07-02, companion task)
UI/persistence consumption of the v2.2 core contract, done at the established layers:
- **Reinforcement mini-panel** (`src/ui/reinforcement.ts`, sibling panel between Readings and
  Score): two chips — "matches" (→ `aggregation.matchBonus`) and "coincidence"
  (→ `bonuses.coincidence.weight`: off ⇒ 0, on ⇒ the config default). Exactly the readings-strip
  pattern: persisted immediately (`persistence/prefs` boolean prefs, keys
  `diagram-evolver:prefs:{matchBonus,coincidence}`, precedence stored > config default), pending
  in the store, BITE at the next session (`app.sessionCfg` composes them into the snapshot);
  chips + "applies on Reset" hint read the LIVE objective from `session.cfg`, so the panel never
  lies. Both default ON.
- **Score panel**: a "coincidence bonus" row (weighted value + w, mirrors the data-ink row,
  rendered only when the term is active — `bonuses.relationCoin` nonempty) and a per-relation
  "coincident:" line listing that relation's top pairs as "end y ≡ length 1.00"
  (`Breakdown.bonuses.pairs`, key-filtered so pairs never leak across relations).
  `ScorePanelData.coincidenceWeight` carries the scoring cfg's weight (session.cfg /
  loaded configSnapshot); stale pre-bonus persisted breakdowns render defensively (no row).
  The reference-bars cell shows its earned bonus + the end-y ≡ rise ≡ length triple (tested).
- Tests: prefs round-trip/garbage (+5), reinforcement toggles pending/apply-at-reset/reload
  (+5, incl. matchBonus totals differing on the same seed and coincidence removing exactly the
  bonus), panel bonus-row/pair-lines/stale-breakdown (+5), reference triple + toggle-bite (+2).
  313 tests green; typecheck + build green.

### Scoring v2.2 adversarial verification (2026-07-02, third pass): weight 0.3 → 0.2
Attacks run against the shipped v2.2 (probes preserved in `scratch/verify_coincidence_*.ts`):
- **Identity farm** (static): golden beats every audit degenerate ON TOTAL with the bonus active
  by ≥ 0.89 (both datasets); degenerates earn only 0.05–0.11 bonus vs golden's 0.21–0.33 — the
  q-gate holds. Value-sorted bars share golden's geometry but LOSE the order-side coincidences
  (the gate is relation-aware), so the golden-vs-value-sorted gap GROWS (+0.14 Δbonus). Gate-1
  margins are linear in the weight and pass at both w=0 and w=0.3 ⇒ pass at any weight between.
- **No definitional pairs**: scan of all 72 same-unit carrier pairs over random figures — none
  with eq > 0.5 everywhere; the dedup guarantees only ACHIEVED identity can pair.
- **Gradient pull**: lifting one golden bar off its baseline, ∂bonus/∂(start.y) restores it
  throughout the eq kernel's basin (δ ≤ 2σ_eq); AD = FD to 1e-9 on the Value path. Past ~3σ an
  ALTERNATE achieved identity (upside-down bar re-approaching end-y ≡ length) takes over — honest
  far-field multimodality, bounded by σ_eq as designed.
- **Bit-exact off-switch**: with weight 0 the scorer reproduces the pre-feature git HEAD (2b1270b)
  BYTE-IDENTICALLY (exact totals, Value totals, gradients) on randoms + golden + degenerates
  (twin-fingerprint diff in a HEAD worktree). matchBonus=true is bit-exact with the default path.
- **UI truthfulness** (live preview): chips persist first and mark pending while the LIVE session
  still shows the true objective; Reset bites (reference cell 1.911 → 1.584 = exactly −bonus);
  reload persists; stale pre-bonus results render without the row.
- **THE FINDING — full-depth gate 5 regressed at weight 0.3**: sessions on figure seeds 1 and 5
  (data seed 1, full 5000-step caps) left their legible w=0 basins for two coincidence-stabilized
  traps: a DOT PLOT (seed 5 — collapsing every segment makes start≡mid≡end coincide in both axes;
  the weak same-magnitude eq cannot tell axis-collapse from arranged commuting readings) and
  MID-ANCHORED bars (seed 1 — the single pair mid-y ≡ length locks bars floating at half height;
  the pair-LSE's best-pair dominance under-pulls toward the 3-pair grounded stack). Both total
  ≈ 1.74 — above legible combs (≈1.58), far below golden (1.91). Full-depth legibility was 4/6
  (pre-feature 6/6). **Fix at the config layer** (the knob works through basin-selection dynamics,
  exactly like the data-ink 0.25 → 0.5 precedent): `bonuses.coincidence.weight` 0.3 → 0.2. At 0.2
  all six full-depth seeds end LEGIBLE and the earned coincidences are the intended ones (seed 5
  grounds every start on the y-axis to arrange end-x ≡ run and start-y ≡ fr·start-dist, eq = 1).
  313 tests green at the new default; golden bonus 0.219 (still material). The collapse loophole
  is inherent to the WEAK version — first target for the strong same-ink/path version. (Also
  isolated: the --quick 1200-step cap misses legibility even at w=0 — a cap artifact, not a
  regression; final acceptance must run full.)

### Acceptance run (2026-07-02): 49/49 checks green, division of labor 6/6
Full `npm run accept` (default knobs, no tuning needed): golden bars 1.506 vs every audit-winning
degenerate 0.75–0.84, random ×50 median NEGATIVE, label-ordered > value-sorted, characterizer
calibrated (legible fixtures legible, 0/50 randoms legible). Gate-5 sessions (multi-start optimizer,
seeds 1–6 × data 1, ~6.5 min/seed): **6/6 division of labor** (every seed: some salient carrier
τ_sym = 1.00 for order AND some salient carrier ratio ≈ 1.00 for sales), 5/6 characterized LEGIBLE,
quality 0.84–0.85, ink 0.06–0.08. **Distinct diagram KINDS emerged as optima** (nothing hard-coded):
seed 1/3/5 a "spoke/comet" plot (order = start-distance-from-frame-origin, value = end-distance);
seed 2 horizontal ticks (order = end-x, value = end-y); seed 4 grounded near-vertical bars
(order = rise, value = start-distance). Several beat the golden bar chart (0.796) — the mission's
"discover kinds as optima" behavior. Live GUI verified same-day: honest headline (random figure
total ≈ −0.02), trajectory strip with independent played-out runs (no resets), fixed viewport
(frame no longer appears to move), plain-English labels, per-rung mini-bars, live max-steps control.

### Near-miss credit + elastic convergence (2026-07-02, user-directed): 49/49, legibility 6/6
User asked to (a) make convergence strictness hand-editable and (b) stop crushing "almost-perfect"
readings. Cliff diagnosis (scratch/tune_cliff_probe.ts): the crushed case was OFFSET-LINEAR position
readings (τ=1, r²=1, yet 2–6% of a perfect carrier's gradient share) — exactly the reading that must
walk to the baseline to produce doubled-up sales carriers. Knobs (config comments carry the
perceptual rationale): sigma0Sq 1→2 (reader's proportionality tolerance, Weber home), beta 10→8
(β=6 REJECTED — fails gate-2 one-perfect-beats-many; documented floor), w_int 2→2.5 (offset-position
readings are value-decodable per Cleveland–McGill; keeps w_ord<w_int<w_ratio and w_ord+w_int<w_ratio).
Offset readings now get 13–46% gradient share. Acceptance fixtures made LOUD (golden spacing 10→100).
Full `npm run accept` at new knobs: **49/49, division of labor 6/6, legible 6/6** (was 5/6); every
seed now converges to GROUNDED PARALLEL bars/ticks; sales carried by 2–4 salient ≥0.9 readings per
seed (was ~1) via grounding coincidences. Extent readings (length/rise/run) take order duty in these
optima; the specific length+position sales pairing hasn't emerged yet — next lever is M8 (free the
frame), awaiting user green-light. UI: "plateau eps" input (live via session.setPlateauRelEps,
persisted in prefs like max steps; smaller = stricter = runs continue longer).

### Reference bars in the gallery (2026-07-02, user request)
The gallery's first cell is now a permanent REFERENCE: the loud golden bar chart of the current
dataset (`core/fixtures.loudGoldenBarChart` — the same layout the acceptance gates use), scored
under the SESSION's live objective (data seed, knobs, disabled readings all apply), rebuilt each
Reset/new seed. Selectable like any thumbnail (main canvas + full breakdown); excluded from
★/best/result; Save disabled while selected ("reference chart — not an evolved result");
`config.ui.showReferenceBars` to hide. `accept.ts` now imports the shared fixture. 272 tests green.

### v2.2 lattice restore — ratio ≤ cyclic with SOUND circular forms (2026-07-03, user directive)
Dials/gauges are legitimate encodings; from now on NO reading is structurally blocked from any
relation (only the manual Readings toggles exclude). The v1 cyclic-on-top was demoted for RUNG-FORM
defects (raw atan2 in linear stats: ±π cliff 5.56→0.84 from 0.002 rad, mirrored dials ≈ 0) — v2.2
fixes those at the correct layer and restores the full chain **ordinal ≤ interval ≤ ratio ≤ cyclic**
(`scale.ts`). Rung FORMS route by the carrier's unit class (`rungs.ts`, the spread-floor pattern):
- **interval on angles** = `ladder.fIntCirc` — Mardia circular–linear R² =
  (r_vc²+r_vs²−2·r_vc·r_vs·r_cs)/(1−r_cs²), computed sqrt-free as
  (a²Vs+b²Vc−2abc)/((Vv+ε)(VcVs−c²+ε)) from cov/var of (v, cosθ, sinθ). Wrap-invariant (cos/sin
  reads — no cliff), rotation-invariant (dial zero arbitrary = interval's affine anchor),
  direction-symmetric, ∈[0,1] (PSD quadratic form ≤ multiple-R²), degenerate/rank-1 bearings → 0
  smoothly (ε = eps.corrVar). Perfect dial ≈ 1: 0.9948 at 2.5 rad span, 0.953 at 4 rad WHERE THE
  ARC WRAPS and linear r² collapses to 0.05. Exact twin `fIntCircExact` (fIntExact pattern).
  sin/cos were ALREADY gradchecked engine primitives (no engine change); fIntCirc gradchecked.
- **ratio on angles** = v2.1 `fRatio` UNCHANGED (√(θ²+ε) magnitude continuous across the cut;
  side-coherence discontinuity is localized & bounded: one item crossing |θ|=π moves the cell by
  ≤ w_ratio·(2/12)/cohCeil + w_ord·2·11/66 ≈ 1.019 — measured Δcell = 1.000 of max 7.5, whole-
  figure Δtotal = 0.073, vs v1's Δ4.72 relation collapse; pinned in `core/dial.test.ts`).
- **ordinal on angles** unchanged (raw form, documented localized-cut limitation).
Census: sales candidates 12 → **16 distinct** (= order's; 15 → 20 raw). New `fixtures.dialChart`
(12 equal needles from a common center, bearings k·v+φ). Adversarial gates (`core/dial.test.ts` +
ladder/scale/measurements/assignment/score/coincidence updates): perfect dial earns the full sales
ladder through the tilt carrier (ratio = 1, fIntCirc = 0.9948, q = 0.86); mirrored dial identical;
rotated dial keeps fIntCirc (1e-9) while ratio degrades 1.0 → 0.50 → less; wrap-crossing bounded
(anti-cliff regression prints the numbers); value-spiral sales-from-angle still salience-gated
(sal 0.037, q < 0.05); random bearings sit at the 2-regressor chance floor (mean 0.18 ≈ 2/(n−1));
origin-centered dial EARNS sales angle-pair coincidence (tilt ≡ fr·end angle, eq = 1 via σ_eqAngle
— routing verified by test, not assumed); off-center dial gets no free pairs; Value≈exact lockstep;
full-score gradcheck with live angle cells. Salience/coincidence/data-ink needed NO code change
(θ_ang and σ_eqAngle routing pre-existed) — verified by test. Honest consequences pinned: a
sub-pixel golden keeps its scale-free ANGLE residue in sales now (atan2 is size-invariant — the
salience invariant is stated per length-class carrier, exactly as it always was for order; accept
gate 3 restated in that form, not weakened); golden sales LSE dilutes ~0.04 by the 4 low-q angle
cells (N 12→16). Gate-1 margins hold (golden 1.77/1.75 vs best degenerate 0.85; a dial scores
0.44 — it sacrifices order; measured in scratch/probe_circ.ts). 337 tests green (+24 new),
typecheck/lint/gradcheck green. CONCEPT §§3,7 + ARCHITECTURE updated (the demotion's registered
open question is CLOSED).

### v2.2 lattice restore — adversarial verification pass (2026-07-03, independent verifier)
All six attack lines executed with numbers (probes preserved: `scratch/verify_v22_attack.ts`,
`verify_v22_zerocross.ts`, `verify_v22_subpixel.ts`):
- **THE CLIFF, re-executed**: the exact v1 catastrophe scenario (fan at max bearing π−0.001,
  rotated 0.002 rad across the cut, data seed 1) now moves the TOTAL by **0.0227** (v1: Δ4.72 on
  the relation, 5.56 → 0.84 — a ~200× reduction) and the sales aggregate by 0.038; fIntCirc moves
  1e-15 (reads through the cut); the residue attributes EXACTLY to the two documented one-item
  events (Δord = 0.3333 = 2·11/66 rank flip; Δratio = 0.117 ≤ 0.169 side share). A full-2π dial
  rotation sweep (1257 steps of 0.005 rad) found NO event outside the two documented localized
  families: max per-step Δtotal 0.031 at ±π crossings, 0.012 elsewhere. The suite's anti-cliff
  regression prints Δcell = 1.0000 (derived bound 1.0190, cell max 7.5), Δtotal = 0.0733.
- **A third localized event family identified & classified**: fRatio's log-magnitude notch when a
  needle crosses θ = 0 (per-step Δtotal up to 0.068 at h = 0.005). Zoom test: Δ halves with h
  (ratio 0.483 ≈ 0.5) ⇒ CONTINUOUS, steep — a notch, not a cliff; inherent v2.1 fRatio behavior
  for ANY sign-crossing carrier (positions too), unchanged by v2.2. Documented in the probes.
- **Mirror/rotation**: mirrored dial ≡ dial on the tilt cell to 0.0 (whole-figure Δ 0.0018 —
  reflection symmetry of OTHER carriers is not claimed); fIntCirc bit-stable (max dev 1.7e-15)
  over the whole φ sweep while ratio falls smoothly (max quiet step 0.013).
- **Ranking incl. NEW traps**: golden 1.766/1.745 beats everything on both gate datasets; a LOUD
  order-spiral (angle spread 0.69 rad ≫ θ_ang; radii ∝ value) is the best trap at 1.242/1.218 —
  margin ≥ 0.48, no gate threatened (and no legitimate discovered kind outranks golden statically).
  LOUD value-spiral (pinwheel) 0.73/0.76; dials 0.29–0.63; randoms best 0.21. Golden's sales
  dilution from the 4 angle cells: LSE 0.768 → 0.732 (Δ = 0.0356), margins unaffected. Sub-pixel
  golden (the new scale-free angle residue, sales q ≈ 0.31) totals 0.125 — NOT a competitive basin.
- **Census coherence**: 16/16 candidate sets, per-relation LSE, 16-cell ink mean, and BOTH
  relations' 72-pair coincidence LSEs (66 length + 6 angle) all reconstruct from first principles
  to 1e-9; origin-dial angle pair eq = 1.000000. One stale count found & fixed (CONCEPT §4 funnel
  still said "sales → 12"); no other stale 12 in src/scripts/docs.
- **Gates**: `npm run check` 337/337 · build · gradcheck · `accept --quick --seeds=1,2` all green.
- **Docs**: ARCHITECTURE §Verification gained the circular-rung + dial-fixture/anti-cliff
  invariant entries (they were only in the reads-down bullet); CONCEPT §7 restore text and the
  closed open question verified correct.
Registered observation (M10): angle salience gates ANGULAR spread only — a sub-pixel figure keeps
readable-in-theory bearings (q ≈ 0.31 residue). Harmless today (totals 0.13, far under every
basin); the principled fix is a segment-length-aware angle θ at M10 calibration.

### v2.2 lattice restore — SECOND adversarial pass: antipodal cancellation defect FOUND & FIXED
(2026-07-03, independent verifier #2; probes `scratch/verify_v22_circular_attack.ts` +
`verify_v22_antipodal.ts`, full output `verify_v22_circular_attack.out.txt`)
- **CONFIRMED DEFECT (fixed at the ladder layer)**: `fIntCircExact` had NO ε-guard — unlike its
  Value twin — and the sqrt-free Mardia det `Vc·Vs − c²` is a cancellation magnet at rank-1.
  Exactly-antipodal bearings (θ ∈ {0, π} EXACTLY — any mixed-direction horizontal figure, since
  `atan2(±0, ∓dx)` is exact and `sin π = 1.2e-16`) leave det as float noise that can land ±:
  one side pattern returned **R² = 1.476 > 1** (breaking ∈[0,1] AND lockstep — the Value path's
  ε held it at ~0), reproduced END-TO-END through `scoreExact`: tilt int rung 1.476, tilt cell
  q 0.067 → 0.536, total 1.346 → 1.428 on a hand fan of horizontal bars. scoreExact drives every
  gate ranking, endpoint selection, and the characterizer — a real poisoning channel. FIX:
  `fIntCircExact(θ, v, eps)` now uses the SAME ε-guarded denominators as `fIntCirc` (ε threaded
  from `config.eps.corrVar` by INT_RUNG, the `fRatioExact` precedent); clean degenerates still
  return exactly 0; healthy dials shift O(ε/det) ≈ 1e-8. Regression test: 24 antipodal
  side-patterns × both paths pinned ≤ 1e-6 in `ladder.test.ts`. 338 tests green (+1).
- **Cliff re-executed (wellSeparated data)**: one needle crossing ±π: Δtotal 0.0733, Δcell 1.0000
  ≤ derived bound 1.0190, Δint 3.8e-6 (reads through the cut), Δord = 0.3333 (= 2·11/66) and
  Δratio = 0.1667 ≤ 0.1689 — the step attributes EXACTLY to the two documented one-item events.
  Full-2π sweep, 2400 steps: 12 ±π events (max Δtotal/step 0.031), θ≈0 notch events (max 0.055),
  max elsewhere 0.00997 — no undocumented cliff. Zoom: θ=0 notch max Δq/step 0.26@h=2e-3 →
  0.014@h=2e-5 (CONTINUOUS, confirming verifier #1's classification); ±π step persists
  0.0169 → 0.0167 (true bounded discontinuity).
- **Mirror, stated exactly**: k→−k mirrors about the dial center — only the TILT is negated (its
  rungs bit-identical, Δ = 0.0; frame point-angles legitimately differ; Δtotal 1.8e-3). The true
  symmetry, whole-figure y → −y about the frame axis: ALL 32 cells identical (worst 8.3e-17),
  reward Δ 0.0, total Δ 8.5e-9 (cross-cell coincidence eq only). Rotation: fIntCirc dev 1.3e-15
  over φ ∈ [0, 3.2]; ratio falls smoothly (max quiet step 0.005), crossing steps 0.087 ≤ 0.169.
- **Rankings incl. NEW candidate kinds**: golden 1.745/1.766 (wellSep/seed-1) beats everything;
  closest non-bar is now the **tilt chart** (x ∝ rank, equal lengths, bearing ∝ value) at 1.299 —
  a legitimate v2.2-enabled encoding, margin 0.446, no gate threatened; LOUD order-spirals 0.81 to
  0.97, value-radius dial 0.48, dials 0.29–0.63, best random 0.163. Golden sales LSE dilution from
  the 4 angle cells re-measured: 0.759 → 0.724 (Δ 0.0355).
- **Gates after the fix**: `npm run check` 338/338 · `npm run build` · `npm run gradcheck` (36) ·
  `accept --quick --seeds=1,2` gates 1–4 all ok; gate-5 rows 2/2 Y (the "≥5/6" tallies read FAIL
  arithmetically when only 2 seeds run — the script's documented --seeds behavior). The FULL
  `npm run accept` remains the authoritative gate-5 run (pre-existing --quick cap caveat).

### The audit (2026-07-01)
An 87-agent adversarial audit (every finding confirmed by ≥2/3 independent verifiers with numeric
reproductions; ~110 scripts preserved in `scratch/` — reuse as probes, never modify) proved the v1
comprehensive OBJECTIVE preferred illegible figures while the optimizer was sound: hand-built
"everything ∝ value" mush outscored perfect bars 1.40 vs 1.17/2.0 and Adam walked AWAY from perfect
bars; the linear sum had zero division-of-labor pressure (compromise frontiers summed to constants;
sales outbid order on every carrier, marginal 0.041 vs 0.019 → the optimum gave order ZERO
carriers); fidelity was resolution-free (a certified τ=0.97 order carrier spanned 21 units under
109-unit segments); fOrd's 1/spread normalization exploded gradients ~1e8× on flat carriers;
fRatio's positivity clamp paid all-negative carriers a free, gradient-dead ≈0.18 (15/20 sales
carriers signed); r²'s sign-blindness broke rung nesting (anti-plateaus); cyclic-on-top hit
branch-cut cliffs (reward 5.56→0.84 for a 0.002 rad rotation); 10 of 26 measurements were exact
duplicates (16 distinct; 16 projection rows of rank 4); hidden chance floors made random figures
read ~33% quality / order ~50%; all penalties were weight-0 (pick-up-sticks optima); and the evolve
machinery was dead (adoptMargin never fired, mutation branch dead at pop 4, restart knobs inert).

### Scoring v2 (v2.1) — shipped
The redesigned objective per the spec, with the one confirmed review blocker fixed (v2.1):
- **Rungs — chance-corrected, direction-symmetric** (a reversed axis / mirrored encoding is
  legible). Ordinal = τ_sym = smooth |2·F_ord−1| with the surrogate margin floored at the
  legibility scale per unit class (kills the 1e8 explosion AND the sub-pixel loophole — sub-legible
  order reads as ties); interval = r² (chance 1/(n−1)≈0.09 accepted, documented); ratio =
  signed-safe `base·coh`. **v2.1 blocker fix (ladder.ts):** the sign test is normalized per entry
  by the v-implied magnitude κ·ŝ·vᵢ and the derived ceiling tanh(1/(2κ)), so **F_ratio = 1 exactly
  iff c = ±k·v** and proportionality is a stationary point of coh — the spec's spread-relative test
  capped perfect carriers at ~0.68 and made a power-law warp (c ∝ v^0.78) the optimum. Regression:
  golden bars stay bars (r²(len,v)=0.9995 @ step 2000, gate ≥0.999); F ≤ 1 on 20k random signed
  vectors; ordinal corrective-gradient invariants re-added under τ_sym semantics (incl. the fold
  behavior: mostly-descending carriers push toward FULL reversal).
- **Salience gate** s = Var/(Var+θ²) per unit class — the reader model; the principled home of the
  M10 Cleveland–McGill anchor (calibrate θ per reading class, don't hand-tune weights).
- **LSE aggregation** (β=10) within each relation over the deduped carriers; reward = Σ_R LSE;
  quality = reward/#relations, ≈0 for random figures (chance floors removed at the source).
- **Data-ink penalty** (`spuriousness`, ON at 0.25): mean_m s_m·(1−smoothmax_R q_m) over the FULL
  distinct carrier set in BOTH modes — fixed-mode unassigned carriers pay too (adversarial test:
  fixed-mode pick-up-sticks with identical assigned carriers pays strictly more ink).
  `frozenDof`/`economy` stay registered at 0.
- **carriers(cfg) structural dedup:** 26 census cells → **16 distinct** (12 ratio + 4 cyclic) under
  the v1 geometry; sales→12, order→16; merged cells keep the max stamp + alias list; the rules are
  structural, so they survive frame movement (M8+). Plain-English labels everywhere
  (`start x`, `run`, `length`, `fr·mid dist`, …).
- **Cyclic demoted:** reads-down is `ordinal ≤ interval ≤ ratio` and `ordinal ≤ cyclic` ONLY;
  interval/ratio-from-bearings OFF until genuine circular rung forms exist (registered open
  question); the branch cut on ordinal-from-bearings is a documented limitation.
- `fixed` mode kept on the same v2 ladder for comparability. New config: `aggregation.beta`,
  `salience.thetaLen/thetaAngle`, `legibility.spreadFloorLen/Angle`, `ratioSign.kappa`,
  `penalties.spuriousness=0.25`, `converge.windowSize 50→80`.
- **Verified (scoring pass):** `npm run check` fully green (176 tests), gradcheck green,
  `npm run accept` 25/25 (+12/12 numeric with `--sessions`). Also fixed: vitest worker starvation
  (the long synchronous session test now yields every 200 steps — same trajectory, RNG untouched).

### Optimizer v2 — shipped (user directive: "let each evolution play out")
Multi-start, **no adoption, no mid-run culling**: `populationSize` independent trajectories, each
with its own Adam state, anneal clock, and plateau detector; a trajectory that plateaus (or hits
its per-trajectory cap) FREEZES as an endpoint; freed slots start replacements — alternating
fresh-random / mutation-of-best-endpoint (`evolve.mutateFraction`) — until `maxRestarts` is
exhausted; session result = best endpoint by exact score. Replaces (not tunes) the audit's dead
machinery: `adoptMargin` dropped, mutation branch live, restart knobs real. Gate 5 of
`npm run accept -- --sessions` (seeds 1..6: salient τ_sym ≥ 0.9 for order AND salient ratio ≥ 0.9
for sales, legible dumps) is owned by this pass.

### UI v2 — shipped
Plain-English measurement labels; per-carrier rows with per-rung mini-bars (τ signed ↑/↓, r²,
ratio) + a salience chip; distinct-carrier counts; data-ink penalty row; honest headline
(quality ≈ 0 for random figures); **fixed viewport** (page box + margin, no per-frame refit — the
frame stops "moving"); `byCap` shown live; **trajectory strip** (every trajectory watchable as it
plays out; the main canvas follows the best).

### Softened prior user choices (flagged, not silently dropped)
1. **"Sum within a relation" → LSE.** The monotone more-matches bonus is kept; the linear trade is
   removed (confirmed root cause of the mush optimum).
2. **"Order readable from angles / cyclic on top" → ordinal ≤ cyclic only.** The intent (bearings
   carry order) is kept; the unsound ratio-from-raw-bearing edge is removed until circular rung
   forms exist.
Choices (3) *per-relation normalization* and (4) *frame fixed at the page origin* remain in force.

## Milestone plan

Work top-down through conceptual seams, each sewn in at the deepest level (Principle I),
each closed only when its adversarial tests pass (see `ARCHITECTURE.md §Verification`).

- [x] **M0 — Scaffolding + autograd.** Vite + TS + Vitest; `config.ts`; workflows
      (`dev/test/check/bench/gradcheck`); empty module tree matching `ARCHITECTURE.md`; and the
      foundational `core/autograd` reverse-mode engine (ops + `backward`). Everything downstream
      is written against it. Gate: `check` green on stubs; `gradcheck` passes on every primitive.
      **DONE:** 36 tests green; gradcheck covers all 13 primitives + 9 derived ops + composition +
      self-test (bites on wrong grads) + 50k-node deep graph (iterative topo-sort, no overflow).
- [x] **M1 — Data & Figure.** `data.ts`, `figure.ts`, seed generators, scale metadata.
      Gate: seed→dataset/figure deterministic; property tests on ranges. **DONE:** 13 tests;
      byte-identical determinism, strict positivity, endpoints in box, canonical `[sx,sy,ex,ey]×12`
      accessors, frame constructors + `unit`/`perp` geometry helpers.
- [x] **M2 — Scale & measurements.** `scale.ts`, measurement registry, the 4 readings,
      the 2×4×4 stock with the 6 undefined. Gate: census + coincidence invariants. **DONE:** 20 tests
      (scale 8 + measurements 12); census 15/6/5 counted from the product; undefined-6 exact;
      length anchor-free; run/rise/tilt iff frame∥page; differentiable `extractValue` matches plain
      `extract` on all 26. `ScaleType` enum + 4×4 reads-down table (cyclic isolated), commensurability.
- [x] **M3 — Fidelity ladder.** `fOrd/fInt/fRatio` (differentiable forms written against the
      autograd `Value` type), exact forms for display, rungs + weights, data-capped height.
      Gate: all ladder + nesting invariants. **DONE:** 20 tests; ratio/int/ord invariants, nesting,
      surrogate→exact as T→0, r² sign-blindness documented, ∇F_ord landscape, height-cap (sales→3,
      order→1), weight ordering asserted. `ladder.ts` (diff + exact) + `rungs.ts` (reward composition).
- [x] **M4 — Assignment & score.** commensurability, FixedAssignment, `score.ts` with the
      penalty registry (terms wired, zero-weighted). Gate: golden bar chart scores max;
      scale/shift invariance. **DONE:** 19 tests; golden maxed, 4 invariances exact, perturbations
      lower, penalties sane + weight-on effect, BestAssignment pluggable. Adversarial workflow run.
- [x] **M5 — Gradient wiring.** Collect the 48 leaf grads from the score graph into the
      optimizer-facing ∇S; gradient-goes-downhill test. (Engine already built in M0.) **DONE:**
      6 tests; full-score gradcheck ‖∇_ad−∇_fd‖<1e-5, uphill ascent, translation ⟂ (exact),
      scale residual = surrogate (→0 as T→0), all 48 leaves live, NaN-safe on short segments.
- [x] **M6 — Optimizer.** Adam + evolution/restarts + convergence-on-plateau. Gate:
      multi-seed convergence to bars. **DONE:** `gd.ts` (Adam ascent), `evolve.ts` (population +
      restarts + mutation), `converge.ts` (score-plateau), `session.ts` (orchestrator + T-annealing),
      `scripts/bench.ts`. Bench: **24/24 seeds converge, mean quality 0.999, order sorted 22/24, 0
      pathologies**. 15 optim tests: Adam ascent, plateau-fires-on-valley/not-on-slow-climb, evolution
      reproducibility+elitism, session convergence to all-rungs bars, determinism, reset, annealing.
- [x] **M7 — GUI.** canvas + data panel + score panel + controls + persistence. Gate:
      manual — watch a seed evolve to bars, save, new seed. **DONE:** `ui/{store,canvas,dataPanel,
      scorePanel,controls,app}`, `main.ts`, `index.html` (dark theme), `persistence/store.ts`.
      **Preview-verified:** seed 1 evolved 37%→100% quality (sales all 3 rungs=1, order F_ord=1),
      Save enabled on convergence, Save→Load round-trips, new seed resets, zero console errors.
- [x] **v2 — scoring + optimizer + UI redesign (2026-07-01).** Audit → spec → shipped (see
      Status). Gate: the 6 adversarial acceptance gates in `scripts/accept.ts`
      (`npm run accept`; catalogued in ARCHITECTURE §Verification) + `npm run check`.
- [ ] **M8 — Frame movement.** Optimize the posited frame's origin/direction (the carrier
      dedup is already structural, so scoring stays correct as cells un-merge); revisit
      `frozenDof`/`economy` semantics once frames move.
- [ ] **M9 — BestAssignment (invention mode).** argmax over legal assignments; confirm
      radial/dot encodings emerge for suitable configs.
- [ ] **M10 — Calibration.** Measure the salience resolutions θ per reading class against
      Cleveland–McGill decodability (the gate is the anchor's principled home, CONCEPT §6);
      re-examine `w_ord/w_int/w_ratio`.

## Done this project
- **Plain-language pass + scoring diagram + foldable panels (2026-12-04, user-directed).** Built on
  the Scoring panel redesign. (1) `ui/scoringDiagram.ts`: hovering a Scoring option shows a
  side-by-side picture (a toy figure that earns it vs one that doesn't) with a caption; strengths
  and tolerances borrow their term's picture; search-schedule options say why there is none.
  Sticky under the presets. (2) `ui/fold.ts`: Target dataset and Score panels fold up; the fold
  is a shell around a re-rendered body, and its state persists (`prefs` foldedPanels).
  (3) Plain wording: Score panel labels/tooltips (agreement bonus, visible-ruler bonus,
  meaningless-variation penalty, "strength" not "w", "agree:" pairs with "="), reading
  descriptions, glossary score/reading terms, Readings/Optimizer hints, control tooltips.
- **Reference bars anchored at the origin (2026-12-04, user-directed).** The gallery's reference
  bar chart slides right so item A stands on the frame origin: a pure x-translation of the page
  golden (same k, spacing, baseline). `pageGoldenBarChart(..., anchor)` gains `'origin'`
  (default stays `'page'`, so every pinned test/benchmark/accept figure is unchanged);
  `config.ui.referenceAnchor = 'origin'` drives `ui/reference.ts`. Half the bars now extend past
  the page's right edge, so the reference scores lower (seed 1: 1.481 → 1.402, off-page ink).
  Tests: `src/ui/reference.test.ts`.
- **Carrier toggles (2026-07-02, user-directed): readings on/off dashboard — exploration knob.**
  Turn individual distinct carriers (readings) off to explore what optima emerge without them
  (e.g. no mid points, no rise/run). Deepest layer: `config.carriers.disabled` (canonical ids;
  default empty); `registry.carriers(cfg)` applies the filter AFTER dedup (disabling a merged
  carrier removes its aliases with it; lenient: an alias id toggles the same carrier), with
  `registry.allCarriers(cfg)` as the unfiltered set the UI lists. The census shrinks EVERYWHERE at
  once — both relations' candidate sets, the LSE means' N, the data-ink mean's M, and the panel
  counts (nothing hardcodes 16/12). Guards: an EMPTY candidate set contributes 0 reward (lseMean
  over ∅ = 0, no NaN; gradient stays finite), ink over ∅ = 0, quality KEEPS the #relations
  denominator (honest); in 'fixed' mode a disabled configured fixedCarrier is ignored for that
  carrier. UI: "Readings" strip (`ui/carrierStrip.ts`, collapsible panel above the score panel) —
  one chip per distinct carrier, plain labels, grouped start·mid·end·displacement·angles; toggles
  persist in prefs (`loadDisabledCarriers`, same pattern as maxSteps) and APPLY AT THE NEXT SESSION
  (Reset/new seed) since sessions snapshot cfg at construction; a "pending — applies on Reset" hint
  + chip marks show while pending ≠ live, and the panel/chips read the LIVE objective from the
  SESSION's cfg (`SessionApi.cfg` added; `SessionFactory` now takes the composed cfg). Adversarial
  tests: filtered census math (exact LSE-over-N−1 and ink-over-M reconstruction from the
  breakdown), disabled id appears NOWHERE, all-ratio-off ⇒ sales 0 with finite grads, everything-off
  ⇒ 0/0/0 with zero grads, fixed-mode guard identity, prefs round-trip incl. garbage, live-session-
  untouched + applies-on-reset + reload restore in the app. Verified: typecheck + 262 tests +
  build green; live GUI exercised (toggle 4 readings → Reset → 12-carrier census, 74% quality run,
  reload persistence, zero console errors). REVIEW FIX (same day): a stored/config ALIAS id (e.g.
  `frame.displacement.magnitude`) excluded the carrier from the census (lenient filter) while its
  chip — keyed by canonical id — still rendered "on", and clicking could never clear the alias.
  Added `registry.canonicalDisabledIds(ids, cfg)` (alias→canonical, garbage dropped, deduped);
  app.ts canonicalizes at the prefs/config boundary so the strip and the census can never disagree
  (scoring keeps the lenient filter). +2 adversarial tests (registry coherence identity; app-level
  alias+garbage-in-localStorage → chip off, hint honest, one click clears). Gates re-run: check
  264/264, build, gradcheck, accept --quick --seeds=1,2 (defaults unaffected).
- **UI feedback pass (2026-07-02): sticky selection · gallery · persistent results · persistent
  maxSteps.** User requirements, implemented at the session layer + UI: (1) STICKY SELECTION — the
  main canvas/score panel show one trajectory chosen by STABLE id (never reused across slot
  recycling); default = first trajectory; changes only on a thumbnail click, never on overtake/
  finish/restart. `session.best()` removed from the display path (gallery keeps a subtle ★ best
  marker that may move). (2) GALLERY — the strip renders `session.allTrajectories()`: every
  trajectory ever started, endpoints frozen forever, horizontal scroll on overflow; per-trajectory
  viewports keyed by id; frozen endpoints skip repaint. (3) PERSISTENT RESULTS — nothing clears at
  'done'; only Reset/new-seed clears. (4) PERSISTENT maxSteps — `persistence/prefs.ts`
  (localStorage; precedence stored > config default) survives Reset, new seeds, reloads; input
  allows 10000+. (5) Save persists the SELECTED trajectory via `session.result(id)` (headless
  `result()` still = best). Session API additions: `TrajectoryView.id`, `allTrajectories()`,
  `detail(id)`, `result(id?)`; contract fake (`ui/fixtures.ts`) reworked with ids/endpoints/
  restarts + `forceTotal` for adversarial overtake tests. Adversarial tests: no-auto-switch under
  overtake/finish/restart, gallery monotone growth + bit-frozen endpoints, nothing-clears-at-done,
  localStorage round-trip, Save-saves-selected. Verified: `npm run check` (222 tests) + `npm run
  build` green; live GUI exercised (run to done with restarts, selection pinned, reload persistence).
- **M0 (2026-07-01):** Project scaffolding (Vite/TS/Vitest/ESLint), `package.json` with the six
  workflows, strict `tsconfig` (`noUncheckedIndexedAccess`), full 33-file module tree (autograd
  built, rest stubbed), `config.ts` single-source-of-tunables, and `core/rng.ts` (mulberry32).
  Autograd engine (`engine.ts` primitives + iterative `backward`, `ops.ts` reductions,
  `gradcheck.ts`) fully gradchecked. Files: `src/core/autograd/*`, `src/core/rng.ts`, `src/config.ts`.

## Key decisions log
- Stack: TypeScript + Canvas, no backend. Gradients via a small reverse-mode **autograd engine**
  (elegant, and keeps the scoring function freely editable — autodiff differentiates whatever
  score we write, so no gradient is hand-maintained); finite differences retained only as a
  gradient-check test. See `ARCHITECTURE.md`.
- Penalty terms ship wired-but-zero-weighted, never stubbed (Principle I).
- Convergence detected on **score plateau**, not parameter fixity (optimum is a valley).
- **Added `core/rng.ts` (mulberry32)** as a foundational shared PRNG — data/figure/mutation/restarts/
  gradcheck all draw from it, so every result is reproducible from a seed. (Not in the original
  module map; a warranted deepening per Principle I, flagged by the optimizer-design pass.)
- **Finding (M0):** detaching the mean in variance/covariance/r² does **not** corrupt the gradient —
  the through-μ term vanishes because Σ(xᵢ−μ)=0 (μ is the stationary point of the squared-deviation
  sum). We still build reductions from a live `Value` mean for robustness/clarity, but it is not a
  correctness requirement (refines the math-core design note). Verified by a passing gradcheck.
- **Adversarial review (post-M4, 5 skeptics + verify):** found 4 real defects in the score core, all
  fixed at the deepest layer before M6 (they would have silently killed the optimizer):
  1. **Zero-length segment → NaN reward + NaN on ALL 48 grads** (magnitude=0 → fRatio log(0)=−∞ → var NaN,
     poisoning the shared tape). Fix: `config.eps.length` floor; magnitude = √(dx²+dy²+ε) on both paths.
  2. **circularVar < 0 at common orientation** (ε inside √ pushed R>1 → negative frozenDof penalty). Fix:
     normalize by √(n²+ε) so R≤1 exactly; value ∈[0,1], =0 at common orientation. (ops + statsN.)
  3. **atan2-at-origin NaN grads** (0/0 in backward) — bit frozenDof's tilt path when enabled. Fix:
     r²=0 ⇒ 0 gradient in `atan2` backward (engine, numerical guard).
  The scale-nonorthogonality "finding" was correctly REFUTED (expected surrogate behavior, handled in M5).
  Regression tests in `degeneracy.test.ts` (7). Lesson: the log-repulsion holds for length>0 but NOT at
  exactly 0 — the ε-floor makes the invariant true AT zero, localizing degeneracy instead of poisoning all 48.
- **Major improvement (M6): spread-normalized + annealed ordinal surrogate.** The original `fOrd` used
  ABSOLUTE margins (cᵢ−cⱼ)/T. Bench exposed the consequence: the order carrier (x-positions ~[0,100]) at
  T=0.1 saturated every sigmoid (arg ~ hundreds) → dead ordinal gradient → x never sorted (order F_ord
  stuck ~0.72). Fix (deepest layer): (1) normalize the margin by spread(c)=√(Var(c)+ε), making the
  surrogate SCALE-INVARIANT (like exact Kendall — order is scale-free) and T dimensionless; (2) ANNEAL T
  from `anneal.tStart`(3.0) → `T`(0.1) via exp decay (tau=250) in the session — hot T early gives a global
  sorting force on far-apart inversions, cooling sharpens to exact order. Result: order sorts to 1.000 on
  22/24 seeds (was ~0.72), mean quality 0.999. BONUS: normalization also eliminated the M5 scale-orthogonality
  residual (grad·scale now ~1e-13). Ordinal `fOrd` differentiable tests now use small T (sharp) for the
  saturated-limit assertions; exact Kendall unchanged.
- **Finding (M5, superseded by the M6 normalization above):** the surrogate's scale-nonorthogonality came
  from absolute margins; spread-normalization removed it. Translation was always exactly invariant.
- **Finding (M3):** the ordinal surrogate's gradient magnitude depends on each pair's MARGIN
  |cᵢ−cⱼ|/T, not on how wrong it is (sigmoid' is symmetric). It is strong only NEAR the decision
  boundary and saturates to ~0 for large margins either way — so F_ord "vetoes inversions but does
  not pull" once confidently ordered. This is precisely why global ordering needs evolution/restarts
  (M6) while GD polishes the ratio/interval structure. (Refines the design's "∇F_ord≈0 in-order" note.)
- **Baked-in v1 decisions** (from the approved plan): posited frame FIXED (∥ page) in v1;
  FixedAssignment sales→length (#9, no frame), order→x-position (#1); weights w_ord=1<w_int=2<w_ratio=4;
  one differentiable code path (plain-number path only for display; sole value-fork is exact F_ord).
- **Scoring v2.2 (2026-07-02): coincidence ≠ correlation.** Two carriers PROPORTIONAL to the same
  relation are correlational doubling (mean-LSE's job); two carriers EQUAL in page units are an
  arranged calibration (an axis in embryo) and earn a separate bonus. The eq kernel is Gaussian in
  the per-item difference with an ABSOLUTE σ per unit class — deliberately not scale-relative,
  because shared-unit equality IS the phenomenon (same family as salience's absolute θ). The pair
  gate (q1·q2)^p uses the cells, so meaning and salience are inherited, never recomputed. The
  bonus lives OUTSIDE quality (total = reward + bonus − penalty) so legibility comparisons stay
  interpretable. `matchBonus=false` (best-carrier-only softmax mean) is the registered contrast
  form; its non-monotonicity (mediocre dilution) is documented in config, and the accept gates'
  monotonicity checks apply only to the default. Angle-pair eq inherits the atan2 branch-cut
  limitation (registered with the cyclic one).
- **Scoring v2 (2026-07-01, audit-driven; supersedes the linear comprehensive sum):** within-relation
  LSE smooth-max (more-matches as a strict-monotone bonus, never a linear trade); salience gate as
  the reader model; chance-corrected direction-symmetric rungs (τ_sym; signed-safe base·coh ratio
  with the v2.1 per-entry v-implied sign normalization); data-ink penalty ON over the deduped
  carrier set; structural carrier dedup (16 distinct under v1 geometry); cyclic demoted to
  ordinal-only. Legibility enters ONLY through the salience gate and the surrogate's spread floor —
  the fidelities themselves stay scale-invariant. Optimizer: champion adoption replaced by
  independent played-out trajectories (frozen endpoints; best endpoint wins).

## Open questions
- ~~**Circular rung forms.**~~ **CLOSED (v2.2, 2026-07-03):** bearings soundly carry
  interval (fIntCirc, Mardia circular–linear R²) and ratio (fRatio unchanged — wrap-continuous
  magnitude + bounded localized side-flip) again; the full chain ordinal ≤ interval ≤ ratio ≤
  cyclic is restored. Remaining residue: ordinal-from-bearings keeps the raw form's localized
  branch-cut misread (documented limitation, unchanged behavior).
- **Calibration (M10).** Measure salience θ per reading class (Cleveland–McGill); the
  `w_int` (r²) vs `w_ratio` (exp-of-variance) unit mismatch also remains.
- **Frame movement (M8).** Optimize the posited frame's origin/direction; the dedup layer is
  ready, but converge/economy semantics with moving frames are not designed yet.
- BestAssignment cost when argmax runs every step — may need caching (revisit at M9).
- LSE β (10) and data-ink weight (0.25) are chosen, not derived — sensitivity unexplored.

## Next action
**Working state:** v2 shipped end-to-end — scoring v2.1, optimizer v2 (played-out trajectories),
UI v2 (trajectory strip, fixed viewport). See Status (top) for verified numbers. Workflows:
`npm run check` (typecheck+lint+tests) · `npm run accept` (the 6 adversarial gates; add
`-- --sessions` for gate 5) · `npm run gradcheck` · `npm run bench` · `npm run diagnose`
(endpoint certification) · `npm run dev` (GUI at :5173).

**Optimizer-improvement plan (2026-07-12, user-approved order):**
- **W1 diagnostics — SHIPPED** (see Status entry): run `npm run diagnose` at full depth to get
  the verdict histogram that decides W2's emphasis (termination fixes vs move-set work).
- **W2 optimizer:** two-phase optimize (Adam explore → quench/L-BFGS polish at final T with
  stationarity stopping); basin hopping proper (perturb the QUENCHED best, quench — never
  re-melt — Metropolis accept; small tuned step sizes); structured move library matched to the
  discrete basin indices: per-segment kicks, segment PAIR SWAPS (ordering basins), per-segment
  REFLECTIONS about frame axis/start point (sign-pattern basins — the floating-fold episode is
  the existence proof); graduated continuation generalized from T to σ_path/σ_eq/β/θ (GNC).
- **W3 scoring:** split the INK census (what a reader sees) from the REWARD census (what the
  configured reader decodes) so disabled readings still pay data-ink; reference cell → the
  saturated golden; document matchBonus=false as the decoy-pricing control.

Open menu (user's call which):
- ~~**Circular rung forms**~~ — DONE (v2.2, 2026-07-03): dial/radial encodings are re-opened to
  the sales relation with sound forms; see the v2.2 lattice-restore entry above.
- **M8 frame movement** — optimize the posited frame; the structural dedup already supports it.
- **M10 calibration** — measure salience θ per reading class (the Cleveland–McGill anchor's
  principled home, CONCEPT §6).
- **Performance** — the full-matrix objective remains ~10× heavier than fixed mode; reuse
  extractions / cache graph structure / cut the 66-pair fOrd loops if the GUI or bench needs it.
  Gate: bench wall-time ↓ with `npm run check` + `npm run accept` still green.

Fixed-mode note: `config.scoring = 'fixed'` restores the single-carrier bar-chart model
(sales→length, order→x-position), scored on the SAME v2 ladder — kept as a swappable option.
