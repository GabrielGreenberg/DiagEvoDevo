# Orientation-neutral scoring — the sorted census (design note, 2026-07-16)

**Status:** concept-session decision (user-approved direction), ready for an implementation
session. This is a *design spec*, not a handoff; the implementing session still starts from
`CLAUDE.md` / `PROGRESS.md` as usual. Per Principle I this change lands in the measurement
census (the deepest correct layer), not as a patch on aggregation or the optimizer. Per
Principle II and the registered user method preference: **diagnose first** — run the Step-0
probe and record the artifact's measured size before changing any scoring code.

---

## 1. The defect

Every segment is stored as an ordered pair — a start point and an end point. But the drawn
mark is an **unoriented stroke of ink**: a segment drawn from A to B is pixel-identical to
one drawn from B to A (uniform stroke, no arrowhead). The orientation exists in the
parameter vector and the JSON, not on the page.

The score, however, reads the labels. `start x`, `end y`, signed `rise`/`run`, `fr·start
dist`, the endpoint bearings — all are functions of *which point is stored first*.

**Thought experiment (the scrambled golden).** Take the golden bar chart and re-store half
the bars backwards (start at the tip, end on the baseline). The ink is identical. The score
moves substantially: the `end y` carrier becomes a scramble of values and zeros, `rise`
gets mixed signs and fails `F_ratio`'s sign-coherence test, `start x`/`end x` order
carriers degrade, data-ink charges shift. Two figures **no reader could distinguish**
receive different scores.

By the project's own reader-model lights this is a defect of the same species the v2 arc
has been eliminating one by one (salience, legibility floor, finite page, radius gate):
a score-visible but reader-invisible distinction. Slogan: **the score must not distinguish
ink-indiscernibles** — no information without a visible difference.

The theory already contains this principle's sibling: v2 direction symmetry ("the sign of
an axis is a reading convention, not information" — invariance under flipping a whole
carrier). This is the **per-mark** version: *which end of a stroke is its 'start' is a
storage convention, not information.* Note the score is already ≈ invariant under swapping
start/end of ALL segments at once (the census contains both members of each start/end pair
and the rungs are direction-symmetric); the whole artifact lives in **per-mark
inconsistency** of the labels.

Secondary consequences of the defect (all confirmed conceptually, to be quantified by the
Step-0 probe):
- The landscape contains up to 2¹² relabeled copies of every ink-configuration with
  different scores; gradient flow inside a "badly labeled" copy is pulled toward making the
  wrong end behave like a tip.
- Cross-figure comparisons (golden benchmarks, imported figures via "Load file…", the
  acceptance gates) are polluted by whatever labeling each figure happens to carry.
- Part of the observed carrier-multiplicity counts (e.g. order tracked by `start x`,
  `end x`, `mid x`, …) is label bookkeeping, not independent evidence.

## 2. The principle

**Unoriented-ink principle (exchange symmetry).** The visible mark is the *unordered pair*
of its endpoints. The score must be invariant under swapping the stored endpoints of any
subset of segments. Meaning may attach only to exchange-invariant quantities of each mark
(or, in some future extension, to symmetry-breakings the reader can visibly recover — see
§3 Option C, deferred).

Legitimate channels that survive the symmetry:
1. **Univocal** — what the two ends share: the midpoint; "the mark's x" when the ends agree.
2. **Differential** — how they differ, unsigned: length, |run|, |rise|, axial tilt.
3. **Sorted** — the pair's canonical label-free coordinates per channel: the *smaller* and
   the *larger* of the two ends' readings (lower/upper y, left/right x, near/far dist).

## 3. Options considered and rejected (decision record)

- **Option A — max over the two global labelings** (score all-starts vs all-ends, take the
  higher). Too weak: the artifact is per-mark; both global readings are wrong for a mixed
  scramble. Rejected.
- **Option B — max over all 2¹² per-mark labelings.** Achieves ink-invariance but is too
  charitable: the maximizing labeling can be one no uniform reading procedure could
  recover (mark A read at its upper end, mark B at its lower, chosen to fit the data) —
  paying for meaning recoverable only by an oracle. Rejected.
- **Option B′ — relabel moves in the optimizer** (swap start/end as a basin-hopping move;
  lazy Option B). Fixes search stuckness across the label fiber but leaves the score
  irrational: reported scores stay label-contaminated for non-evolved figures, gradients
  still lie between hops, and the optimizer becomes an *active* farmer of invisible
  labelings. Rejected **as the fix**; retained as the Step-0 probe and post-fix invariance
  monitor (§6).
- **Option C — a catalogue of visible orientation rules** ("the lower end", "the end on
  the axis", …) with per-item confidence gates. Principled but imports a layer of informal
  visual concepts with arbitrary definitional choices. **User decision 2026-07-16:
  rejected for now; may become necessary later** (it is the only route to *cross-channel*
  demonstrative readings like "the x of the upper end"). Deferred until an encoding that
  needs it appears.
- **Adopted — the sorted census (§4):** no rules, no choices; score only symmetric
  functions of the unordered pair. Unlike Option B, the selection (min/max per channel) is
  fixed, uniform, **data-blind** algebra — a scramble cannot shop for a labeling because
  there is no labeling.

## 4. The proposal — sorted census

Replace the name-parts {start, end} in the measurement stock (CONCEPT §3: Anchor × Part ×
Reading) with the symmetric coordinates of the unordered endpoint pair. Storage keeps
start/end forever (production coordinates, like stroke order); **scoring never consults
them**.

### 4.1 Part-vocabulary substitution

| current carrier(s) | replacement | notes |
|---|---|---|
| `start x`, `end x` | `left x` = smin(x₁,x₂), `right x` = smax(x₁,x₂) | per anchor, stamps unchanged (§4.3) |
| `start y`, `end y` | `lower y` = smin(y₁,y₂), `upper y` = smax(y₁,y₂) | ditto |
| `fr·start dist`, `fr·end dist` | `near dist` = smin(d₁,d₂), `far dist` = smax(d₁,d₂) | ditto |
| `run` (signed) | `|run|` = smooth abs √(Δx²+ε) | ratio stamp preserved (difference → true zero) |
| `rise` (signed) | `|rise|` = smooth abs √(Δy²+ε) | ditto |
| `tilt` (mod 2π) | axial tilt: represent via angle doubling, θ_ax = 2·tilt mod 2π | standard axial-data treatment (Mardia); exchange sends tilt ↦ tilt+π ⇒ 2·tilt invariant |
| `fr·start angle`, `fr·end angle` | **defer** (recommended): drop endpoint bearings from the census this iteration | no linear order on the circle ⇒ no canonical min/max; candidate future treatment: circular mean direction of the pair + angular separation. Keep `fr·mid angle`. Document as an explicit census reduction. |
| `mid x`, `mid y`, `fr·mid dist`, `fr·mid angle`, `length` | unchanged | already exchange-invariant |

Bar chart under the new census: order = the mark's x (`mid x`/`left x`/`right x`,
univocal), value = `upper y`, `length`, `|rise|`. Spokes: value = `far dist`. Mirrored
(downward) bars: `lower y` tracks −v and every rung is direction-symmetric — mirrors stay
legible. The scrambled golden becomes *bit-identical* in score to the golden.

### 4.2 Smooth forms (no new cliffs)

House pattern (the branch-cut and origin-parking precedents): hard selection is
discontinuous at ties; use smooth selection.

```
sabs(t)   = √(t² + ε_sort²)                       (smooth |t|)
smin(a,b) = (a+b)/2 − sabs(a−b)/2
smax(a,b) = (a+b)/2 + sabs(a−b)/2
```

- **Tie behavior is the point:** as the two ends approach a tie in a channel, smin/smax
  blend smoothly toward the midpoint reading — and a tie is exactly when the mark is
  unorientable in that channel, so the ambiguous case degrades by itself into the honest
  univocal reading. No confidence gate is needed for continuity.
- Built entirely from existing autograd primitives (the √(·²+ε) smooth-abs pattern already
  used by `F_ratio`); no engine change expected.
- `ε_sort` is a config knob with a modeling meaning, never inlined. **Recommended
  default:** route it per unit class off the existing reader-resolution scales (θ_len page
  units; below visible separation the reader cannot tell which end is upper and reads the
  mark as a point ⇒ midpoint). A plain small numerical ε is the fallback; the implementer
  should pick one, comment the rationale in `config.ts`, and note the choice in PROGRESS.

### 4.3 Stamps, dedup, direction symmetry

- **Scale-type stamps carry over per channel** (the anchor/origin story is untouched):
  sorting happens *after* projection, and min/max commute with the affine shifts that
  distinguish page from frame (min(a−o, b−o) = min(a,b) − o). Hence the structural-dedup
  rules (CONCEPT §5) apply to sorted parts verbatim; under the v1 geometry, page and frame
  copies of `left x` etc. merge exactly as the point projections did. The distinct-carrier
  count changes (endpoint bearings deferred, signed→unsigned merges) — **re-derive the
  census table and distinct-carrier set as the first implementation task** and update
  CONCEPT §§3–5 (counts 26/16 etc. are baked into docs, tests, and the glossary).
- **Direction symmetry holds at the set level:** under a global mirror c ↦ −c, smax ↦
  −smin, i.e. `upper y` ↦ −`lower y` — the carrier *set* is closed under negation-swap and
  every rung is direction-symmetric. Note this in the dedup/tests rather than assuming
  per-carrier symmetry.
- **Positivity caution:** min/max commute with *positive* scaling only; this is consistent
  with the stamps (ratio invariance is k > 0) and with direction symmetry handling k < 0
  at the set level.

### 4.4 Coincidence / measurement paths

Strong-coincidence ink paths extend naturally: the path of `upper y` is the plumb from the
frame axis to the *soft-upper point* P_up = the smax-weighted blend of the two endpoints
(a smooth page point; coincides with the actual upper endpoint away from ties). Same
construction for left/right/near/far. The weak formula, eq kernel, q-gates, pair-LSE are
untouched in form. The path catalogue in `measurements/paths.ts` and the readings-diagram
catalogue derive from the carrier set and must be regenerated, not hand-patched.

### 4.5 What is lost, explicitly

- **Cross-channel demonstratives** ("the x of the upper end") are not expressible without
  Option C. Accepted; deferred until needed. For near-vertical marks `mid x` ≈ that
  reading anyway (univocal channel).
- **Per-mark signed extent** (which end a bar "grows" toward) is invisible without an
  orientation convention and is now correctly unreadable. Global mirror legibility is
  preserved by direction symmetry.
- **Endpoint bearings** deferred (§4.1). The radius-gate work already showed endpoint
  bearings are the census's most delicate members; the reduction is documented, not
  silent.

## 5. The acceptance criterion (the whole point, as one test)

> **Exchange-invariance invariant:** for any figure and ANY subset of segments, swapping
> the stored endpoints of that subset changes the total score — and every Breakdown leaf —
> by **exactly zero (bit-exact)**.

Bit-exactness is achievable: smin/smax as specified are algebraically symmetric in (a,b)
and IEEE addition/multiplication are commutative; demand it, and if any fp non-associativity
intrudes somewhere in the pipeline, document the measured bound instead of weakening the
test silently. Companion gates:
- scrambled golden ≡ golden (score and full breakdown), for random scrambles;
- gradient consistency: the gradient at a figure and at its relabeled twin agree up to the
  relabeling permutation (AD=FD spot check);
- adversarial: the old exploit is dead — no figure changes score under any relabeling
  (subsumes the invariant, state it anyway);
- all existing gates re-run: `npm run check`, `npm run gradcheck`, full `npm run accept`.

## 6. Workflow (in order)

**Step 0 — probe before code (Principle II; user method preference).**
`scratch/probe_orientation_artifact.ts`: for the goldens (page/saturated), a few evolved
endpoints (saved memos / `scratch/headline_champion.json`), and N random figures, sample K
random label-subsets each and report the score spread (min/max/stored) across ink-identical
relabelings, plus which carriers move. **Record the measured artifact size in PROGRESS.md**
— it is the size of the bug and the before/after evidence for the fix.

**Step 1 — census re-derivation (docs-first).** New census table, stamps, distinct-carrier
set under v1 geometry; update CONCEPT §§3–5 (and §7's carrier counts). The math is the
product; code follows the doc.

**Step 2 — implementation sweep.**
- `measurements/registry.ts` / `types.ts`: new parts (smin/smax/sabs forms), stamps.
- dedup / `carriers(cfg)`: same structural rules; new set.
- `measurements/paths.ts`: soft-selected endpoint paths (§4.4).
- rungs/salience/data-ink/penalties: unchanged in form (they consume 12-vectors), but the
  carrier set they range over changes.
- angle family: axial tilt via double-angle; endpoint bearings removed (deferred), with
  the radius-gate weighting reviewed for the surviving angle carriers.
- `config.ts`: `ε_sort` (or θ-routed blend scale) with rationale comment.
- GUI (registered user principle — results must be recreatable in the app): carrier chip
  labels ("upper end y", "left end x", …), glossary Readings group (test-enforced to equal
  the carrier set exactly), readings diagram catalogue + meaning lines, reference cell.
- Fixtures/tests: pins WILL move; repin honestly via probe scripts (house rule: recomputed,
  never guessed). Tests that deliberately exercise the old artifact get retired with a note.

**Step 3 — certification (promotion protocol).** This changes the certified objective:
full `npm run accept` re-certification before it becomes the default, exactly like the
strong-coincidence and offPageInk promotions. Expect the acceptance fixtures to be
unaffected geometrically (goldens are stored consistently) — the probe's golden row
quantifies the expected delta (≈ 0 for consistently-stored figures).

**Optional — relabel move as monitor.** A start/end-swap move in `optim/moves.ts` is now a
*diagnostic*, not a fix: pre-fix it measures the artifact from inside the optimizer;
post-fix every relabel move must be a Δ=0 no-op — a live invariance monitor and a cheap
adversarial test (assert the optimizer never gains by relabeling).

## 7. Out of scope (registered, deliberately deferred)

These came out of the same concept session (2026-07-16) and are recorded so they aren't
re-derived, but they are NOT part of this change:
1. **Effective multiplicity / the double-count**: carriers equal *by arrangement* (e.g.
   the grounded triple end-y ≡ rise ≡ length) are paid both as LSE multiplicity and as
   coincidence; proposed criterion — independent confirmations must be distinct acts of
   looking (distinct ink paths); same-ink clusters count once in the relation LSE while
   coincidence owns the equality reward. Concept-stage.
2. **Option C (visible orientation rules / cross-channel demonstratives)** — revisit only
   if an encoding that needs "x of the upper end" emerges as a real optimum.
3. **Witnessed-equality refinement of strong coincidence** (is "same ink" the right
   witness criterion, or "visibly checkable" more broadly — the verticality question).
   Concept-stage; no change to the certified strong mode.
