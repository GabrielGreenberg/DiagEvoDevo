# Look-based scoring — design + handoff (2026-07-20)

**Status:** concept-session decisions (user-ratified vision + explicit rulings), ready for an
implementation session. Read `CLAUDE.md` · `PROGRESS.md` · this file, then continue from
**Next action** (§9). CONCEPT.md and ARCHITECTURE.md are the reference; consult, don't
re-derive.

**Relationship to the pending sorted-census spec**
(`handoffs/2026-07-16-orientation-neutral-census-design.md`): that spec is a separate,
already-approved change to the measurement census. Both changes touch the carrier set and
the measurement-path catalogue. Sequencing recommendation in §7.

**Mandate boundary (user, 2026-07-20):** a *complete* implementation of the look-based
score is beyond the current mandate. What IS in scope: begin installing the pieces, and
every piece that lands must be **explicit, modifiable, and toggleable** (§5). Nothing in
this memo flips a certified default.

---

## 1. The vision (user-ratified, 2026-07-20)

One sentence: **reward a figure for what a single look delivers, not for how many
different ways it repeats itself.**

- **Duplication — many looks, one content** (e.g. x-position AND y-position both encoding
  order): the reader performs two separate readings; the second teaches nothing new.
  Reward: essentially the best single encoding plus a **tiny residue**.
  - **User ruling 1: tiny residue, not zero.** Rationale: redundancy is insurance —
    different readers habitually decode different cues (Cleveland–McGill), so a second
    channel isn't worthless; and the residue is part of the pressure that crystallizes
    conventional diagram kinds.
  - **User ruling 2: never punished.** Not-rewarded ≠ fined. A redundant channel must
    never *lower* the score (else the evolver actively scrambles second channels).
- **Fusion — one look, many contents** (the grounded vertical bar: one glance at the tip
  delivers the tip's position, the bar's extent, AND exhibits the zero at the foot):
  the **big prize**. The reward is precisely for the *arrangement* (foot on axis) that
  merges several reading procedures into one act.

**This is a revision, not a bug-fix.** The current LSE multiplicity implements the earlier
user directive "more matches wins" (v2). The arc is coherent: v1 summed everything → v2
smooth-max → look-based. Per the optionality mandate (§5) the v2 behavior is NOT removed —
it remains a selectable mode, which is itself the academic point (the variants stay
comparable inside one instrument).

## 2. The definition of a look

**A look is the path the eye must travel to perform a reading** — formally, the reading's
**measurement path**, already defined per carrier in `measurements/paths.ts` (built for
strong coincidence; survives M8 because paths derive from (anchor, part, reading) against
the configured frame).

**Rule: two readings are one look iff their measurement paths coincide.** Path coincidence
is an *achieved* (figure-dependent) property, so in the score it must be **graded and
smooth**, never a discrete merge — and the graded form already exists: `strongOverlap(m₁,m₂)
∈ [0,1]` (orientation-symmetric endpoint kernel × ink gate).

Worked cases (these are the calibration targets for any implementation):

| case | verdict | why |
|---|---|---|
| order by x AND order by y | two looks → residue only | horizontal vs vertical routes, always distinct |
| grounded bar: tip-y, rise, length | ONE look → fusion prize | the tip-height plumb lies exactly on the bar's ink |
| floating bar: tip-y vs length | two looks | the plumb runs from the axis through empty page; the reader constructs the gap (or consults an axis elsewhere) — grounding is exactly the event that merges the looks |
| dot collapse (zero-extent marks) | no looks delivered | a glance at no ink reads nothing — the ink gate already rules this way |
| mid-anchor trap (mid-y = length, floating) | two looks — numerical pun, no fusion | paths differ; already path-killed in strong mode |
| spoke with hub at frame origin: fr·end-dist vs length | ONE look | the radial ruler IS the spoke's ink |
| vertical bar: start-x vs end-x | two looks (boundary case, registered) | two rulers at different heights; verticality's virtue is *crispness* (whichever route, same answer — the x-look becomes unambiguous), a different and smaller virtue than fusion. Open question §8. |

## 3. Diagnosis — what's wrong today (evidence base)

1. **The latent double-count.** Carriers equal *by arrangement* (golden's grounded triple
   end-y ≡ rise ≡ length) are paid twice: counted as ~3 independent matches in the
   relation LSE **and** paid the coincidence bonus for their equality. By the look
   analysis they are one act with three names — one slot of multiplicity, with the
   equality rewarded once, by the fusion term. (Already registered as out-of-scope item 1
   in the 2026-07-16 memo; now in scope.)
2. **The fusion prize is a garnish with contact range.** Weight 0.2; kernels σ_eq = σ_path
   = 5 pu on a [−100,100]² page — gradient reach ~2–3σ (≈10–15 pu, verified in the v2.2
   adversarial pass: the grounding pull restores a lifted bar only within ~2σ_eq).
   **Two-force picture:** the fidelity rungs are long-range (a common baseline / common
   hub is felt from anywhere: e.g. baseline variance degrades end-y's interval rung), while
   the pull to the frame's special loci (axis, origin) is a short-range contact force.
   Predicted equilibrium = **lined-up but floating; hubs off-origin** — exactly the
   population Gabriel observes in the GUI. The optimizer isn't declining the axis; it
   never feels it.
3. **Ledger for lined-up floating vertical bars** (why grounding barely pays today):
   length carries value at full ladder; end-y at ord+int (~(1+2.5)/7.5 of its cell, no
   shared zero); constant baseline is quiet ⇒ data-ink charges nothing. Grounding gains:
   end-y's ratio rung (mostly absorbed by the smooth-max — length already sits at the
   top) + the 0.2-weight bonus. Static margin ≈ a tenth, visible only inside the contact
   zone.
4. **Definitional gaps in strong coincidence** (the user suspected the definition; partly
   right):
   - **Angle charts are ineligible for strong credit** — a bearing's ink is an *arc*;
     arc paths were deferred ("awaits arcs"). So the single most origin-exploiting move
     an angle chart can make (hub at origin: the dial identity tilt ≡ fr·angle) earns
     only the weak formula. Hub-off-origin spoke charts are triply explained: small
     prize, short range, AND the strong prize doesn't exist for them.
   - **The pair form hides a simpler idea:** "traces from the axis" can be defined for a
     *single* reading as the fraction of its measurement path that is inked — the figure
     **demonstrates its own measurement** (grounded bar's tip-height path: 100% ink;
     floating: partly empty; spoke-from-origin inks its own radial ruler). Graded and
     long-range by construction (grows continuously as the gap closes) — it doubles as
     the missing long-range guidance toward the axis.

## 4. The design — three workstreams

**L1 — the values inversion (statics).** Restructure within-relation aggregation so that
multiplicity counts **looks, not carriers**:
- Same-look clusters (high `strongOverlap`, graded) collapse toward ONE slot in the
  relation aggregation; the equality earns once, via the fusion term.
- Cross-look duplication earns the **tiny residue** (configurable; the current LSE
  increment ≈ +0.09 for a second perfect carrier at β=8 is the reference point to shrink
  from).
- The fusion term (coincidence, strong mode) is promoted from garnish toward first-class;
  its weight stays a config knob and its increase goes through the certification gate
  (the weight is a proven basin-selection dial — the w=0.3 trap history).
- **Hard constraints on any collapse formula:** (i) smooth (overlap is achieved, not
  structural); (ii) **strictly monotone in every cell q** — the residue mode must NOT
  reintroduce the matchBonus-off dilution defect (documented in `config.ts`: best-carrier
  softmax lets a mediocre carrier dilute); (iii) never-punished: adding any carrier can
  only raise the relation.

**L2 — the definitional repairs.**
- **Arcs:** define measurement paths for angle-class readings (the swept arc) so dials
  can earn strong credit; form is open (§8).
- **Inked-fraction (self-demonstration):** implement the single-reading form as a
  **registered, toggleable term** (weight-0-by-default, the frozenDof/economy precedent) —
  either a standalone reward or a component/generalization of strong coincidence
  (decision in §8; start standalone-toggleable so the variants can be compared).

**L3 — search (only after L1/L2 values are settled).**
- Certify + consider enabling GNC continuation (`config.anneal.gnc`, built 2026-07-13,
  default off) — start the kernels wide (axis attracts from across the page), sharpen to
  the certified finals.
- Add a structured basin-hopping move: **translate the whole figure so its common
  baseline lands on the frame axis / its hub on the origin** (`optim/moves.ts` — moves
  along near-invariant directions; the Metropolis chain tests the proposal, the score
  judges it).
- Rationale for ordering: fixing search first just finds the wrong optimum faster.

## 5. The optionality mandate (user directive 2026-07-20 — governs everything above)

Gabriel: *"for academic purposes, i'd rather preserve my options, as far as the score
goes. so i'd like to start to make the different aspects of the score explicit and
modifiable in the UI. a complete implementation is beyond the current mandate, but for
the parts that are put in (look-based, vs. not, e.g.) i'd like to be able to toggle."*

Implementation contract:
- **Every aspect installed ships as a selectable variant, not a replacement.** Concretely
  (naming is the implementer's call; shape is not):
  - `aggregation.unit: 'carriers' | 'looks'` — the L1 inversion behind a mode switch;
    **default 'carriers'** (the certified objective) until a future certification.
  - The duplication-residue strength: a config knob under the 'looks' mode.
  - Inked-fraction term: registered with a weight, **default 0**, UI-toggleable.
  - Arcs: extend strong coincidence behind a flag (e.g. `bonuses.coincidence.arcs`),
    default off — flipping it changes the certified strong mode, so it waits for the
    protocol.
  - GNC and the translate-move: already/naturally config-gated.
- **UI surfacing follows the established reinforcement-panel pattern** (the matchBonus
  chip + off/weak/strong selector precedent): chips/selectors with the standard
  persist-immediately / pending / bite-at-Reset honesty semantics; the score panel names
  the live mode (it must never lie about which objective produced a number). Numeric
  weights stay config-edited per the constitution ("the user edits the math in config");
  modes and term on/offs get UI toggles.
- **Bit-exact off-switches are the acceptance bar** (house precedent: coincidence
  weight-0, matchBonus): with every new toggle in its default position, the scorer
  reproduces the current certified objective **byte-identically** — totals, breakdown
  leaves, gradients, tape size.
- This mandate is the reason L1 does not simply *change* the LSE: the v2 'carriers'
  behavior remains selectable so the score variants stay academically comparable inside
  one instrument (registered GUI-reproducibility principle).

## 6. Adversarial verification targets (write these as tests before tuning anything)

1. **Off-switch bit-exactness** (above) — the non-negotiable gate.
2. **Residue bounds:** under 'looks', adding a second path-distinct perfect carrier to a
   relation raises it by ≤ the configured residue and ≥ 0; golden's grounded triple
   contributes ≈ one multiplicity slot (measure the collapse against the flat count).
3. **Monotonicity / no dilution:** the 'looks' aggregation is strictly increasing in
   every q — a mediocre extra carrier never lowers a relation (the matchBonus-off defect
   must not return through the new door).
4. **Never-punished:** adding a redundant channel (the x-and-y-order figure) never lowers
   total score vs. the single-channel figure with identical remaining geometry.
5. **Fusion calibration table (§2)** — each row asserted numerically: grounded triple =
   one look + fusion; floating pair = two looks, no fusion; traps stay dead (ink gate);
   spokes-at-origin fuse; boundary case (verticality) documented, not rewarded as fusion.
6. **Inked-fraction gradient reach:** the term's pull toward the axis is felt at long
   range (measure the profile vs. baseline height b; contrast with the ~2–3σ_eq reach of
   the eq kernel) and is zero-cost for grounded figures.
7. **Arcs (when built):** dial with hub at origin earns strong-class fusion; hub 20 pu
   off earns ≈ none; no new branch-cut cliffs (wrap-invariance — the fIntCirc precedent).
8. All existing gates: `npm run check`, `npm run gradcheck`; full `npm run accept` before
   ANY default flip (one default change per certification — house rule).

## 7. Sequencing vs. the sorted census (2026-07-16 spec)

Both changes rewrite the measurement-path catalogue and change the carrier set. The
sorted census sits at a deeper layer (the census itself) and is already fully specced.
**Recommendation: implement the sorted census first**, then build look-machinery on the
new carrier/path set (the census spec §4.4 already defines soft-selected endpoint paths).
If the user prefers look-first, the path catalogue and the look-equivalence tests must be
regenerated after the census lands — budget for the redo. Either way: separate
certifications, never bundled.

## 8. Open questions (carried; do not silently resolve)

1. **Exact collapse formula for 'looks'** — graded via strongOverlap; must satisfy §4-L1's
   three constraints. Candidate shapes: per-look-cluster LSE (max-ish within cluster) then
   cross-cluster aggregation with residue-controlled sharpness; or overlap-normalized
   carrier weights. Probe both against §6.2–6.4.
2. **Residue size** — what magnitude does the insurance rationale actually justify?
   (Relation to β; the current +0.09 second-carrier increment is the shrink-from anchor.)
3. **Presupposition-diversity premium** — should fusion scale with how *different* the
   fused readings' presuppositions are (frame-bound tip-position + frame-free length = an
   axis; two same-class readings = mere calibration)? Gabriel's leaning last discussed:
   the diversity is the real prize. Concept-stage.
4. **Verticality/crispness** — is "the x-look becomes unambiguous" worth a small term of
   its own, or nothing? (Registered boundary case; also interacts with the sorted census,
   whose univocal channel reads "the mark's x" directly when ends agree.)
5. **Arc geometry** — what IS the arc a bearing-reading traces (radius? centered where?),
   and its overlap kernel. Blocked on nothing; needs a concept decision.
6. **Inked-fraction: standalone term vs. component of strong coincidence** — start
   standalone (toggleable, comparable), decide after measurement.
7. (Inherited) sorted-census open items; Option C demonstratives; witnessed-equality
   refinement — see the 2026-07-16 memo §7.

## 9. Next action

**Step 0 — diagnose before code** (Principle II; registered method preference: probe
first, record numbers in PROGRESS.md). `scratch/probe_look_baseline.ts`:
- Quantify the double-count: golden's value relation with the flat carrier count vs. a
  hand-collapsed look count (reuse `strongOverlap`).
- Grounded-vs-floating static margin under live defaults + the pull profile vs. baseline
  height b (confirm the ~10–15 pu reach).
- Census the saved evolved endpoints (memos, `scratch/headline_champion.json`, recent GUI
  sessions): fraction floating / hub-off-origin — the measured size of the phenomenon
  Gabriel observed.
- Hub-at-origin vs. hub-off-origin dial: what each earns today (weak-only), as the arcs
  before/after baseline.

Then Step 1 docs-first (CONCEPT: add the look definition + §7 revised to present
aggregation variants as a family with named toggles), then L1/L2 implementation under §5's
contract, with §6 as the test plan. The gate that closes the mandate: `npm run check`
green with every new toggle default-off/bit-exact, and the §2 calibration table pinned.

---
## Standing principles — reproduced verbatim, every handoff (do not paraphrase, do not drop)

### I. Depth over patches
Add every feature at the deepest correct layer. If a change belongs in the architecture,
change the architecture — refactor rather than bolt on. A surgical patch that avoids a
warranted structural change is a defect, not a shortcut. When unsure whether a change is
deep or shallow, choose deep, even at the cost of a larger refactor now.

### II. Workflows over re-derivation
Build and verify through repeatable workflows — scripts, task runners, test suites — not by
re-reading files or re-deriving results inside the context window. Prefer invoking a
workflow to reconstructing knowledge. This holds for construction as much as verification.
If you find yourself doing the same multi-step thing twice, make it a workflow first.

### Working mode
Autonomous build–verify–iterate: design into the architecture → implement → write
adversarial tests that try to break it → run the test workflow → iterate to green → record
in PROGRESS.md. Verification is the approval; don't wait for sign-off on self-checkable steps.
