// src/config.ts — THE SINGLE SOURCE OF EVERY TUNABLE.
//
// Principle II (workflows over re-derivation) and the modularity contract in
// ARCHITECTURE.md require that no tunable constant appears anywhere outside this file.
// The user edits the math by editing this file: weights, temperatures, penalty weights,
// optimizer hyperparameters, seeds. Every constant carries a comment tying it to CONCEPT.md.

/** Data-side scale types (CONCEPT.md §2). */
export const N_ITEMS = 12; // labels A..L
export const N_SEG_PARAMS = 4; // [sx, sy, ex, ey] per segment
export const N_PARAMS = N_ITEMS * N_SEG_PARAMS; // 48 — the optimized vector (CONCEPT.md §2)

export const config = {
  // ── Figure / data dimensions (CONCEPT §2) ────────────────────────────────
  N_ITEMS,
  N_SEG_PARAMS,
  N_PARAMS,

  // ── Fidelity ladder weights (CONCEPT §6). Invariant: w_ord < w_int < w_ratio ──
  // "more captured structure always scores higher." Asserted by a test.
  weights: {
    w_ord: 1.0,
    // 2.0 → 2.5 (near-miss softening, 2026-07-02): the interval rung is "value decodable up to an
    // affine anchor" — exactly what an UNGROUNDED position reading of proportional bars provides
    // (c = k·v + b scores r² = 1). Cleveland–McGill puts position on a common scale at the TOP of
    // the perceptual decoding hierarchy, so such readings are genuine value backups for a reader
    // and deserve more of the ladder than v2 gave them. 2.5 preserves BOTH orderings:
    // w_ord < w_int < w_ratio (tested invariant) and w_ord + w_int < w_ratio — the ratio rung
    // still outweighs everything below it combined, so full proportionality stays the dominant
    // target and an affine near-miss earns (1+2.5)/7.5 = 47% of a cell, not parity.
    w_int: 2.5,
    w_ratio: 4.0,
  },

  // ── SYSTEM score vs EVOLVER score (2026-12-17, Gabriel) ────────────────────────────────────
  // Two named scores share every term below. The EVOLVER score (strict.on = false, the default)
  // grades each ladder rung by its fidelity f ∈ [0,1], so the evolver is pulled toward accuracy.
  // The SYSTEM score (strict.on = true; the Database and Systems tabs) is for systems made by a
  // production rule: only near-perfect answers count. Each rung's fidelity is replaced by a steep
  // smooth step BEFORE anything reads it,
  //     credit_r = σ(k·(f_r − pass)),
  // so a reading earns a rung only when it is perfect or nearly so, and every downstream term
  // (relation credit, "extra matching readings", bonuses, the data-ink penalty) sees the stepped
  // cells. Visibility (salience, item visibility) is NOT stepped: it multiplies as before.
  //   pass      — measured on the 13-reading database's exact systems (scratch probe 2026-12-18):
  //               an ordinal rung is either 1 or ≤ 0.97 (one swapped pair of 12), interval/ratio
  //               rungs of carrying readings sit at ≥ 0.999, and affine near-misses at ratio ≈ 0.90.
  //               0.98 separates them.
  //   sharpness — k = 1000: credit 0.007 at f = 0.975, 0.5 at 0.98, 0.99995 at 0.99; f = 0.97 earns
  //               e^-10. The step is smooth only so gradients exist; it is meant as pass/fail.
  // The same step defines a relation's BASELINE (Breakdown.relations[].carried), reported under
  // both scores: "carried at least once" = 1 − Πₘ(1 − salienceₘ·Π_r credit_r), the smooth OR over
  // readings that pass EVERY rung of the relation's data type.
  strict: { on: false, pass: 0.98, sharpness: 1000 },

  // ── Ladder surrogate parameters ──────────────────────────────────────────
  // T: dimensionless logistic temperature for the differentiable F_ord surrogate. The margin is
  // normalized by spread(c) (floored at the legibility scale, see `legibility`), so T is scale-free
  // (→ exact F_ord as T→0). This is the FINAL (annealed-to) temperature; the optimizer anneals T
  // from anneal.tStart down to this value (see below).
  T: 0.1,
  // σ₀² in F_ratio = exp(−Var(log|c| − log v)/σ₀²) · coh(c) (v2 signed-safe form, CONCEPT §6).
  // σ₀ is the reader's PROPORTIONALITY TOLERANCE in log units: how much per-item log-ratio scatter
  // still reads as "roughly proportional" (the Weber-fraction home — ratio estimation is coarse,
  // so moderate log-space mismatch is perceptually a near-miss, not a fail).
  // 1.0 → 2.0 (near-miss softening, 2026-07-02): at 1.0 the grounding-relevant near-miss — an
  // ungrounded position reading of proportional bars, c = k·v + b, which a reader decodes fully
  // once the axis is anchored (τ_sym = 1, r² = 1) — kept only 2–6% of a perfect carrier's LSE
  // gradient share for b = 25–100% of the span (measured, scratch/tune_cliff_probe.ts), so the
  // ratio-base pull that grounds a baseline onto the frame axis (b → 0) never engaged. At 2.0
  // (with β = 8 below) those readings retain ~13–46% — material pressure to finish the job —
  // while true proportionality stays the STRICT optimum (base < 1 whenever Var(d) > 0; the
  // power-law-warp regression still passes). Offline calibration (scratch/tune_grid.ts): all
  // gate-1 ranking margins stay ≥ 0.74 for σ₀² ∈ [1,3] (ranking is insensitive here); 2.0 leaves
  // headroom before random-figure quality drifts against its pinned ceiling (σ₀² ≥ 2.5 does not).
  sigma0Sq: 2.0,

  // ── v2 aggregation: within-relation smooth-max (CONCEPT §6, scoring-v2 design) ──
  aggregation: {
    // β: LSE sharpness in relation(R) = (1/β)·log(mean_m exp(β·q_m)). One excellent carrier
    // dominates the relation; every additional matching carrier still STRICTLY raises it (the
    // "more matches wins" bonus is monotone, no longer a linear trade against perfection).
    // β→∞ = hard max, β→0 = plain mean. Also the data-ink penalty's smoothmax temperature.
    // 10 → 8 (near-miss softening, 2026-07-02): β is how winner-take-all the reading competition
    // is — a carrier's share of the relation's gradient is ≈ e^{β(q − q_max)}, so β sets the
    // perceptual band of "still in contention". At 10, a near-miss q-gap of 0.35 starves to ~3%;
    // at 8 it keeps ~6% and the calibrated near-misses (offset-linear/curved/noisy carriers, see
    // sigma0Sq above) land at 13–46% of a perfect carrier's share. HARD FLOOR: β must keep "one
    // perfect carrier beats many mediocre ones" (accept gate 2's q = 0.6 cohort): β = 8 passes
    // with margin 0.09, β = 6 FAILS — do not go below 8 without revisiting that gate's math.
    beta: 8,
    // matchBonus (default true): HOW a relation aggregates its per-carrier cells q_m.
    //   true  — mean-form LSE (the v2 default above): one excellent carrier dominates AND every
    //           additional matching carrier still STRICTLY raises the relation ("correlational
    //           doubling" is credited — independent readings tracking the same relation are worth
    //           reward). Gate 2's monotonicity invariants (scripts/accept.ts) assume THIS form;
    //           gates run at defaults, so they only apply when matchBonus = true.
    //   false — best-carrier-only smooth aggregation: the softmax-weighted mean
    //           q̄ = Σ_m q_m·e^{β·q_m} / Σ_m e^{β·q_m}  (same β, smooth, ≤ max q).
    //           A single perfect salient carrier ⇒ relation ≈ 1 (its weight e^β dwarfs the rest),
    //           and a second perfect carrier adds < 0.01 (perfect entries already own the weight).
    //           TRADE-OFFS (documented honestly): unlike the LSE this form is NOT monotone in
    //           every cell — ∂q̄/∂q_j < 0 whenever q_j < q̄ − 1/β, so adding or slightly improving
    //           a MEDIOCRE carrier DILUTES the relation (it gains softmax weight faster than it
    //           contributes value). That is the intended semantics ("only the best reading
    //           counts") but it removes the smooth "more matches wins" pressure the LSE supplies.
    //           Only the RELATION aggregation switches; the data-ink penalty's smoothmax_R and the
    //           coincidence bonus's pair aggregation stay mean-form LSE (they are max-flavored
    //           already and their invariants depend on LSE bounds).
    matchBonus: true,
    // unit (look-based scoring L1, 2026-07-20 design memo): WHAT a relation's multiplicity counts.
    //   'carriers' — the certified v2 objective above: every distinct carrier is one slot of the
    //                mean-form LSE ("more matches wins"). THE DEFAULT; with unit='carriers' the
    //                scorer is the literal pre-look code path, bit-exact (tape, totals, gradients —
    //                pinned by lookAggregation.test.ts §6.1).
    //   'looks'   — multiplicity counts LOOKS (the 2026-07-20 values inversion): readings whose
    //                MEASUREMENT PATHS coincide (the eye travels the same ink — strongOverlap,
    //                measurements/paths.ts) collapse toward ONE slot. Formula (candidate B of
    //                scratch/probe_look_formulas.ts, the only probed form passing smooth +
    //                strictly-monotone + never-punished together):
    //                  rel = r·L(β) + (1−r)·L(β_hi),  L(b) = (1/b)·log( Σᵢ cᵢ·e^{b·qᵢ} / Σᵢ cᵢ ),
    //                  cᵢ = 1/(1 + Σ_{j≠i} ov(i,j)) — inverse look-multiplicity weights, ov the
    //                q-INDEPENDENT pairwise strongOverlap shared bit-for-bit with the strong
    //                coincidence bonus (one overlap per unordered pair per eval — "the equality
    //                earns once" made literal in the plumbing). Null-ink-path carriers (angle
    //                readings — arcs await their strong theory) take ov = 0: they never collapse.
    //                NOTE the weights are RELATIVE (they enter L only through the weighted mean):
    //                a UNIFORM ov across ALL of a relation's candidates cancels exactly — a
    //                2-carrier same-look relation is bit-flat in ov at r=1, and the collapse bites
    //                only through weight contrasts, which the census's 14-candidate relations
    //                supply in practice (measured, scratch/verify_look_formula.ts §b; see the
    //                looksAggregate doc block for the safe direction).
    //                Measured on the golden (probe §1): the grounded triple's +0.0933 double-count
    //                collapses to ≈ one slot while the fusion bonus is untouched.
    //   SCOPE: 'looks' is meaningful only on the matchBonus=true LSE branch. With matchBonus=false
    //   the unit is IGNORED (documented no-op): c-weighting the best-only softmax mean does not
    //   repair its documented non-monotonicity, and the collapse form for that branch is an OPEN
    //   design question (probe open issue 1) — we do not silently expose an unprobed combination.
    unit: 'carriers' as 'carriers' | 'looks',
    // Knobs of the 'looks' collapse (inert at unit='carriers'; certified defaults r=1, β_hi=64):
    looks: {
      // residue r ∈ (0,1]: the CROSS-look duplication increment (memo ruling 1 "tiny residue,
      // not zero" — redundancy is insurance, Cleveland–McGill). r=1 keeps the current mean-form
      // LSE increment for a second path-distinct perfect carrier (measured 0.086087 ≈ (1/β)·log 2
      // in the embedded anchor, probe_look_formulas S2); smaller r pays best-look-only down to
      // the (1/β_hi)·log 2 floor (0.0108 at β_hi=64). At r=1 the β_hi term is EXACTLY inert
      // (1·L + 0·L_hi = L, 500-draw bit-check) and the implementation branches at r===1 so the
      // default builds NO β_hi nodes (value-continuous, tape-size steps — the weight-0-skip
      // stance). DEFECT HISTORY: r < 1 shifts absolute relation levels (0.713 → 0.839 at r=0.5,
      // probe LEVEL SHIFT) — accept-gate margins are calibrated at β=8, so a non-1 DEFAULT
      // requires the full `npm run accept` promotion protocol. Moreover the knob is a PROVEN
      // BASIN-SELECTION DIAL (verification pass 2026-07-21, scratch/verify_look_ranking_rsweep.ts):
      // r ≲ 0.55 flips midAnchorTrap ABOVE saturatedGolden in the static ranking (satG−mid margin
      // +0.0321 under carriers → −0.00072 at r=0.5 → −0.0216 at r=0.1, monotone in r; NO inversion
      // at the default r=1, where every golden still outranks every trap) — pinned as a documented
      // hazard by lookAggregation.test.ts. ANY non-1 default goes through the full promotion
      // protocol, exactly like the w=0.3 coincidence-trap history above. Keep r > 0: at r=0
      // exactly the far-behind-coordinate FD partials underflow double precision (probe (ii)
      // caveat) — the monotonicity floor scales linearly in r.
      residue: 1,
      // β_hi ≥ β: sharpness of the best-look component L(β_hi). 64 puts the best-look floor at
      // (1/64)·log 2 ≈ 0.011 (32 would give 0.022 and keeps FD-positive partials at r=0 where 64
      // underflows — moot at r ∈ (0,1]). REPRESENTABILITY: β_hi·max q must stay < 709 (e^x
      // overflow) — the probed range is safe for q ∈ [0,1]. NOTE the GNC anneal
      // (anneal.gnc) does NOT touch the looks knobs — a registered open item: if 'looks' is ever
      // annealed, betaHi needs its own entry on the shared continuation clock.
      betaHi: 64,
    },
  },

  // ── Coincidence bonus (2026-07-02, user-agreed brief): rewarding ARRANGED equality ────────────
  // Extends the CONCEPT §6 ladder with EQUALITY — the rung above ratio — applied at the §7
  // aggregation layer (CONCEPT.md section pending; this comment is the working spec).
  // Beyond correlational doubling (two readings independently tracking a relation — already
  // credited by the mean-LSE), the figure can ARRANGE two reading procedures to return the SAME
  // NUMBER in the SAME page units (grounded vertical bars make end-y ≡ rise ≡ length; verticality
  // makes start-x ≡ end-x ≡ mid-x). Equality = proportionality + shared zero + shared unit — the
  // rung above ratio: mutual calibration (this is what an axis is), free redundancy (no extra
  // ink), perceptually verifiable ("commuting readings"). WEAK version: same-magnitude equality
  // of the 12-vectors; the strong same-ink/path version is future work. Definitionally-equal
  // readings are already MERGED by the carrier dedup (registry.carriers), so only ACHIEVED,
  // figure-dependent identity can ever form a pair — a merged class is one carrier, never a pair.
  // Per relation R, over unordered pairs (m1,m2) of R's commensurable distinct carriers with the
  // SAME unit class:
  //   eq(c1,c2)   = exp( −mean_i (c1ᵢ−c2ᵢ)² / (2·σ_eq²) )       (σ_eq per unit class, ABSOLUTE)
  //   pairScore   = eq(c1,c2) · q1^p · q2^p                       (q already includes salience)
  //   relationCoin(R) = mean-form LSE over pairScores (same aggregation.beta): the best pair
  //                     dominates, extra coincident pairs still add
  //   bonusTotal  = weight · Σ_R relationCoin(R)
  //   total       = reward + bonusTotal − penalty  (quality stays reward/#relations; the bonus is
  //                                                 shown separately in the breakdown)
  bonuses: {
    coincidence: {
      // Overall weight of the bonus. 0 disables the term ENTIRELY on both paths — no pair nodes
      // are built on the tape and the exact breakdown reports empty pair lists.
      // 0.3 → 0.2 (acceptance tuning, 2026-07-02 adversarial verification): like the data-ink
      // weight, this knob works through the DYNAMICS (basin selection), and at 0.3 full-depth
      // sessions on figure seeds 1 and 5 left the legible basins their w=0 controls reach for two
      // coincidence-stabilized traps — a DOT PLOT (seed 5: every segment collapses to a point, so
      // start≡mid≡end coincide in BOTH axes "for free"; the weak same-magnitude eq cannot tell
      // axis-collapse from arranged commuting readings) and MID-ANCHORED bars (seed 1: the single
      // pair mid-y ≡ length locks a bar family floating at half height, and the pair-LSE's
      // best-pair dominance gives too little marginal pull toward the 3-pair grounded stack
      // end-y ≡ rise ≡ length). Both traps score ≈1.74, above the legible combs (≈1.58) though
      // far below true grounded bars (1.91). At 0.2 all six full-depth seeds end LEGIBLE (6/6,
      // the pre-feature level) and the earned coincidences are the intended ones (axis grounding,
      // shared-unit calibration); every static gate-1 margin passes at ANY weight in [0, 0.3]
      // (margins are linear in the weight and pass at both ends — verified). The collapse
      // loophole itself is inherent to the WEAK equality version and is the first thing the
      // strong same-ink/path version should close.
      weight: 0.2,
      // σ_eq for 'length'-class pairs, in PAGE UNITS. Absolute (not relative) on purpose: equality
      // in shared page units is the whole point — consistent with salience's absolute θ_len. Two
      // readings differing by ~σ_eq per item still read as "the same number"; a 2× scale mismatch
      // at page scale reads as different numbers (eq ≈ 0), leaving a smooth convergence gradient.
      sigmaEqLen: 5,
      // σ_eq for 'angle'-class pairs, in RADIANS (bearings/tilts). Compared by plain difference of
      // atan2 values — like ordinal-from-bearings, the ±π branch cut is a documented limitation.
      sigmaEqAngle: 0.1,
      // σ_eq for AXIAL angle pairs, in DOUBLED-CIRCLE RADIANS: a physical tilt difference δ reads
      // as 2δ in θ_ax, so the axial kernel doubles the bearing σ_eq to keep the same physical
      // tolerance — the standard doubling, same rationale as salience.thetaAngleAxial and
      // legibility.spreadFloorAngleAxial. Structurally idle under the default axis-parallel frame
      // (one carrier of each angle kind ⇒ no axial pair), but live the moment
      // config.frame.direction rotates and two distinct axial carriers coexist.
      sigmaEqAngleAxial: 0.2,
      // p: the fidelity gate exponent — pairScore is gated by q1^p·q2^p so only pairs of carriers
      // that BOTH genuinely carry the relation (and are salient: q includes the salience gate) can
      // earn coincidence credit. Equal-but-meaningless (or equal-but-constant) readings earn ~0.
      // Keep p ≥ 1: the pow gradient p·q^(p−1) must stay finite at q = 0.
      fidelityGateP: 2,
      // mode (CONCEPT §7): WHAT counts as a coincidence of two readings.
      //   'weak'   — same-magnitude equality of the 12-vectors (the formula above, unchanged; the
      //              shipped, acceptance-validated v2.2 behavior — hence the default). Its verified
      //              blind spot: it cannot distinguish an AXIS (identity by construction — two
      //              reading procedures arranged to trace the same ink) from a COLLAPSE (identity
      //              by degeneration — a segment shrunk until start ≡ mid ≡ end for free): the
      //              dot-plot and mid-anchor traps in the weight comment above.
      //   'strong' — same-INK-PATH equality: pairScore = eq · strongOverlap · q1^p · q2^p, where
      //              strongOverlap = mean_i( ov_i · g_i ) (ink-weighted under inkScope 'figure'
      //              — CONCEPT §7 'Ink is judged across the whole figure') requires each item's two MEASUREMENT
      //              PATHS (the ruler each reading procedure lays on the page — see
      //              measurements/paths.ts) to coincide as ink (ov_i, σ_path below) AND the item's
      //              segment to have visible extent (g_i, θ_ink below). Everything else — the pair
      //              set, eq, the q-gate, the pair-LSE, the weight — is IDENTICAL to weak: strong
      //              = weak × alignment × ink. Angle-class pairs have no linear ink-path and keep
      //              the weak formula in strong mode (their strong theory awaits arcs; documented
      //              in paths.ts).
      // DEFAULT 'strong' (promoted 2026-07-03): full `npm run accept` certified under strong/0.2
      // — 49/49 checks, division of labor 6/6, LEGIBLE 6/6, full-depth quality 0.799–0.807
      // (~20 min/seed at the ~2× strong tape). 'weak' remains selectable (UI 3-state selector or
      // here); its v2.2 values stay pinned in tests under an explicit mode:'weak' override.
      mode: 'strong' as 'weak' | 'strong',
      // WHICH READINGS MAY PAIR (2026-12-22, Gabriel: agreement must be credited "in a principled
      // way", not as a carve-out). Agreement credits an ARRANGED fact: two readings the figure made
      // return the same number. A DERIVED reading (Measurement.derived — a function of other
      // readings by definition, the cross-selected ends) asserts no fact of its own: any equality
      // it shows is its parts' equality (right-end y = upper y on a bar leaning right is one point
      // read twice), already credited where its parts pair. Same principle as the data-ink rule
      // (dataInk.derived; CONCEPT §8): count each visible fact once.
      //   'exempt' — derived readings form no pairs (they still carry relations)
      //   'paired' — the rule before 2026-12-22: every commensurable pair, derived or not
      derived: 'exempt' as 'exempt' | 'paired',
      // σ_path (page units): the ink-alignment tolerance of the strong overlap kernel
      //   ov_i = exp( −min(‖A₁−A₂‖²+‖B₁−B₂‖², ‖A₁−B₂‖²+‖B₁−A₂‖²) / (2σ_path²) )
      // (smooth min via smoothAbs, orientation-symmetric: a path traced backwards is the same
      // ink). Two paths whose endpoints sit within ~σ_path still read as the same ruler; a
      // baseline floating b units off the axis decays as exp(−b²/2σ_path²) — the smooth
      // axis-seeking gradient. Same absolute-page-units stance as sigmaEqLen.
      sigmaPath: 5,
      // θ_ink (page units): the ink gate g_i = ‖disp_i‖² / (‖disp_i‖² + θ_ink²) — a pair's overlap
      // on item i counts only in proportion to that segment's visible extent. THE collapse killer
      // (CONCEPT §7 caveat ii): a segment shrunk to a point has every point-reading path
      // trivially coincident, and g_i = 0 refuses it all; a bar taller than ~θ_ink keeps g ≈ 1.
      // Deliberately at the σ-scale: ink smaller than the equality tolerance proves nothing.
      // Since 2026-12-15 judged over the WHOLE figure by default (inkScope below).
      thetaInk: 5,
      // INK SCOPE (2026-12-15): 'figure' gives every item the same gate G = ρᵏ/(1+ρᵏ),
      // ρ = mean_i‖disp_i‖² / θ_ink² — the figure as a whole must lay down ink at the σ-scale, and
      // then every item counts fully, however short. A bar chart is not docked for its small
      // values (Gabriel: "a data set with a bunch of low values would lead to a low score?"),
      // while a figure of dots or whisker-dots (every segment shorter than θ_ink) still earns
      // nothing — G = 0 exactly when every segment is a point. 'item' judges each segment alone,
      // g_i = ρ_iᵏ/(1+ρ_iᵏ), ρ_i = ‖disp_i‖²/θ_ink² ('item' with inkSharpness 1 is the
      // pre-2026-12-15 gate, bit for bit). Shared by the strong bonus and the inked fraction.
      inkScope: 'figure' as 'item' | 'figure',
      // k of the ink gate: 4 makes it pass/fail around θ_ink (the salience.sharpness stance);
      // 1 is the graded form.
      inkSharpness: 4,
    },
    // ── Inked-fraction (SELF-DEMONSTRATION) bonus (look-based scoring L2, 2026-07-20 memo §3.4) ──
    // A reading whose measurement path is fully INKED demonstrates its own measurement: the
    // grounded bar's tip-plumb is 100% ink (the figure exhibits the ruler the reader would lay);
    // a floating bar's plumb crosses empty page; a spoke from the origin inks its own radial
    // ruler. Per relation R, over R's candidate carriers m that HAVE a measurement path:
    //   F_m       = mean over path samples p of [ 1 − Π_j (1 − g_j·prox_j(p)) ]   ∈ [0,1]
    //               (g_j the ink gate, coincidence.thetaInk / inkScope / inkSharpness — the
    //               same cached vector as the strong bonus; prox_j = w²/(w²+d²_j), d_j the smooth
    //               point-to-ink-segment distance — measurements/paths.ts inkedFraction)
    //   relInk(R) = mean-form LSE over [ F_m · q_m^gateP ]  (same aggregation.beta)
    //   bonus     = weight · Σ_R relInk(R)
    // GRADED and LONG-RANGE by construction: the Step 0 probe (scratch/probe_look_results.json)
    // measured the contact-force coincidence pull dead by b ≈ 9 pu of baseline lift; this term's
    // pull persists as long as the plumb's un-inked gap keeps closing — it is the missing
    // long-range guidance toward the axis. Never a punishment: F ≥ 0 and the bonus only adds.
    inkedFraction: {
      // REGISTERED, OFF (the frozenDof/economy precedent): enabling a weight is a certified-
      // dynamics change and goes through the full `npm run accept` promotion protocol (the
      // strong-coincidence / offPageInk history). weight 0 builds ZERO tape nodes and leaves the
      // total's float association untouched (the coincidence weight-0-skip pattern, NOT the
      // penalty-registry always-evaluate pattern) — pinned bit-exact by inkedFraction.test.ts.
      weight: 0,
      // Transverse felt half-width of a stroke (page units) for the presence kernel prox =
      // w²/(w²+d²): ink within ~w of the sample point reads as "the path is inked here".
      // Deliberately at the legibility spreadFloorLen = 2 scale — the reader cannot resolve
      // sub-resolution gaps, so ink that close IS on the path perceptually.
      inkWidth: 2,
      // Sample points per path item along the path (endpoints included) — the pageBounds.samples
      // precedent (offPageInk's barycentric mirror-pair grid, reused for exchange bit-exactness).
      samples: 9,
      // The q-gate exponent: contributions are F·q^gateP, parasitic on ALREADY-EARNED fidelity —
      // the bonuses.coincidence.fidelityGateP design (it survived that feature's loophole hunt):
      // a fully-inked path whose reading carries no relation earns ~0 (a scribble demonstrates
      // nothing). Keep ≥ 1: the pow gradient must stay finite at q = 0.
      gateP: 2,
      // ε NOTES (no new knobs): the point-to-segment parameter τ = (p−M)·h/(‖h‖²+ε) reuses
      // eps.length (the documented squared-segment-length floor — zero-length ink still yields a
      // finite τ = 0, closest point = the midpoint); the smooth clamp of τ to [−1,1] uses the
      // sabs-based odd form (|τ+1|−|τ−1|)/2 smoothed by eps.absSmooth (the |·| house guard; odd
      // ANALYTICALLY — bitwise-odd except at signed zero / denormal underflow, with zero score
      // consequence: see the paths.ts inkedFraction doc block for the measured corners).
    },
  },

  // ── v2 salience: the reader-resolution gate (CONCEPT §6; home of the Cleveland–McGill anchor) ──
  salience: {
    // s(c) = Var(c)/(Var(c)+θ²), θ per unit class. A carrier whose spread is below the reader's
    // resolution θ is illegible: its cells earn ~0 reward and salient-but-meaningless variation
    // is what the data-ink penalty charges for. θ_len is in page units, θ_ang in radians.
    thetaLen: 10,
    thetaAngle: 0.35,
    // θ for AXIAL angle carriers (the sorted census's tilt, θ_ax = doubled angle): 2× thetaAngle.
    // Angle doubling maps a physical tilt difference δ to 2δ in θ_ax, so axial carriers need
    // DOUBLED angular resolution scales to keep the same physical meaning — a tilt spread the
    // reader can just resolve (0.35 rad of physical tilt) is 0.7 rad of θ_ax. Routed by the
    // carrier's angleKind (rungs.thetaFor); bearings keep thetaAngle.
    thetaAngleAxial: 0.7,
    // W3.2 RADIUS GATE (2026-07-13, user-approved full form): a bearing is unreadable without
    // visible radial extent. Every consumer of an angle carrier weights item i by
    // w_i = ρ²/(ρ²+θ_b²), ρ = the norm of the SAME part vector the bearing reads (point radius
    // from the frame origin for fr·angles; segment length for the tilt). θ_b in page units.
    // This closes the ORIGIN-PARKING CLIFF (PROGRESS 2026-07-13): atan2 is discontinuous at
    // ρ = 0, and the ungated objective both rewarded parking marks there (bearing goes quiet-by-
    // singularity, dodging data-ink) and was DISCONTINUOUS there — with the gate, an undefined
    // bearing simply carries no weight, smoothly. Angle-carrier salience additionally scales by
    // the mean visibility (all-invisible ⇒ s → 0), the collapse-killer semantics of θ_ink.
    thetaBearing: 5,
    // SHARPNESS k of the gate, s = ρᵏ/(1+ρᵏ), ρ = Var/θ² (2026-12-13, Gabriel chose "make
    // visibility a pass/fail threshold"). θ stays the just-legible point (s = ½), but a larger k
    // saturates: once a reading is clearly visible it counts fully, so how much page a layout
    // happens to use (bars drawn to 95 vs 80) no longer changes the score. k = 1 is the original
    // graded gate V/(V+θ²), which kept rewarding spread far past legibility. Measured on the
    // database: the built-in vs generated bar chart gap is 0.074 at k = 1, 0.035 at 2, 0.003 at 4.
    sharpness: 4,
    // ITEM VISIBILITY (2026-12-16, core/occlusion.ts): a reader must find each item's mark before
    // reading anything off it. The spread threshold above judges each reading's numbers and so
    // passes a COLLAPSED figure (every segment along one line, short ones buried inside long
    // ones): its readings spread widely, yet most items cannot be seen. Per item, e_i = the
    // fraction of its own ink not covered by another item's ink (cover = ½ at one stroke width,
    // sharpened by k); the item is FOUND if at least half its ink is exposed, or at least
    // exposedLength of it (both pass/fail, combined as either-or), and every carrier's salience is
    // scaled by V = the mean over items of found. Marks a few stroke widths apart give V = 1 to float
    // precision. on: false is the pre-2026-12-16 score, bit for bit.
    occlusion: {
      on: true,
      strokeWidth: 2, // page units: the legibility.spreadFloorLen / inkedFraction.inkWidth scale
      sharpness: 4,
      // own-ink samples per item (endpoints included). 5 keeps the evolver's cost at about +40%
      // per evaluation; e_i is resolved in fifths, plenty for a pass/fail at one half.
      samples: 5,
      // θ (page units) of the exposed-LENGTH test: an item is also found when at least about this
      // much of its ink is uncovered, whatever the fraction (a fan's spokes share a covered hub).
      // The θ_ink scale: ink shorter than the equality tolerance proves nothing.
      exposedLength: 5,
    },
  },

  // ── Angle readings live on a circle (2026-12-13, core/fidelity/circular.ts) ──
  angles: {
    // Read an angle carrier's SPREAD (the salience gate's variance) from its WIDEST EMPTY ARC:
    // each item shifts by 0 or 2π so the widest gap sits on the atan2 ±π cut. Identity when the
    // cut is already in the widest gap. (Order is still read raw: see rungs.ts ORD_RUNG.) Fixes the vertical-tilt
    // flicker: θ_ax = π lies ON the cut, so bars vertical to 1e-13 read ±π alternately and looked
    // like the loudest variation in the figure. false = the raw atan2 values (pre-2026-12-13).
    unwrapAtGap: true,
  },

  // ── v2 legibility floor for the ordinal surrogate margin (CONCEPT §6) ─────
  legibility: {
    // fOrd's margin denominator is T·max(spread(c), floor). The floor (per unit class of the
    // carrier) kills the 1/spread gradient explosion on near-constant carriers AND closes the
    // sub-pixel-order loophole: order compressed below the legibility scale reads as ties.
    spreadFloorLen: 2, // page units, for position/length carriers
    spreadFloorAngle: 0.05, // radians, for BEARING angle carriers
    // Legibility floor for AXIAL angle carriers (tilt = doubled angle): 2× spreadFloorAngle,
    // same rationale as salience.thetaAngleAxial — a physical tilt spread δ reads as 2δ in θ_ax,
    // so the floor doubles to keep the same physical legibility threshold. Routed by angleKind.
    spreadFloorAngleAxial: 0.1,
  },

  // ── Sorted census (CONCEPT §§3–5, 2026-07-16): the reader tie-resolution width ──
  census: {
    // ε_sort (page units): the smooth-sort tie width of the lo/hi selectors and the |run|/|rise|
    // folds — sabs(t) = √(t² + ε_sort²), smin/smax = (a+b ∓ sabs(a−b))/2. A MODELING scale, not a
    // numerical guard (hence not in config.eps): it is the reader's tie-resolution width,
    // deliberately at the legibility spread-floor scale (legibility.spreadFloorLen = 2) — below
    // visible separation the reader cannot tell which end is which and reads the mark as a POINT
    // (the midpoint reading, which is exactly what smin/smax blend to at a tie). The fabricated
    // tie-split (smax − smin = ε_sort at an exact tie) therefore never exceeds what the reader
    // could resolve. Consumers square it where the already-squared smoothAbsSq convention applies
    // (sabs takes the width and squares internally — see autograd/ops.ts).
    epsSort: 2,
  },

  // ── v2.1 signed-ratio coherence (CONCEPT §6; scoring-v2 review fix) ───────
  ratioSign: {
    // coh(c) = |2·mean_i σ(cᵢ/(κ·ŝ·vᵢ))−1| / tanh(1/(2κ)), ŝ = exp(mean(log|c|−log v)): magnitude
    // carries proportion, but a COHERENT sign (either sign — mirrored encodings are legible) is
    // required for ratio credit. Each entry's sign test is normalized by its own v-IMPLIED magnitude
    // κ·ŝ·vᵢ, and the ceiling tanh(1/(2κ)) is divided out, so F_ratio = 1 EXACTLY at c = ±k·v and
    // proportionality is a stationary point (the earlier spread-relative test scored small-but-
    // legitimate entries as sign-incoherent, capping perfect carriers at ~0.68 on real data and
    // making a power-law warp the optimum). κ is the fraction of the implied magnitude at which an
    // entry counts as decisively signed — a SHARP sign test, not a magnitude tolerance. Keep
    // κ ≲ 0.32 (n=12): the ceiling derivation needs σ(1/κ) ≥ 1 − 1/(2n) (see ladder.cohCeil).
    kappa: 0.2,
  },

  // ── Ordinal temperature annealing (CONCEPT §9: evolution/GD for global ordering) ──
  // Early in a run a LARGE temperature keeps every pair in the sigmoid's responsive region, giving a
  // global sorting force even on far-apart inversions; annealing T down to `T` sharpens to exact order.
  // A continuation method that lets gradient descent sort the ordinal carrier (which it otherwise can't).
  anneal: {
    enabled: true,
    tStart: 3.0, // initial (large) dimensionless temperature
    tau: 250, // exponential decay time constant in steps: T(k) = T + (tStart−T)·exp(−k/tau)
    // ── W2.3 graduated non-convexity (optim/anneal.ts; Blake–Zisserman continuation) ──
    // Generalizes the T anneal to the OTHER sharpness constants on the same clock/law:
    // v(k) = final + (start−final)·e^(−k/tau). The starts below are the smoothed early landscape;
    // the finals are the certified config values above (β 8, σ_path 5, σ_eq 5/0.1/0.2).
    // DEFAULT OFF: enabling changes the certified session dynamics — promotion requires a full
    // `npm run accept` certification first (the strong-coincidence precedent).
    gnc: {
      enabled: false,
      betaStart: 2, // soft early LSE: near-miss carriers keep gradient share while forming
      sigmaPathStart: 30, // wide early ink-alignment kernel: grounding pull reaches ~60–90 pu
      sigmaEqLenStart: 30, // wide early equality kernel, same rationale
      sigmaEqAngleStart: 0.6, // radians; same factor-6 widening as the length kernels
      // 2× the bearing start, mirroring sigmaEqAngleAxial = 2·sigmaEqAngle: a physical tilt
      // difference δ reads as 2δ in θ_ax, so the axial kernel anneals at the doubled scale and
      // annealed sessions keep the doubling consistent along the whole continuation path.
      sigmaEqAngleAxialStart: 1.2,
    },
  },

  // ── Numerical ε-guards (each carries a modeling meaning; never inline them) ──
  eps: {
    // Added to each variance in the r² denominator so a constant figure vector gives
    // F_int → 0 (correct: a flat figure has no interval structure) with a finite gradient.
    // v2.2: ALSO guards fIntCirc's denominators (Vv+ε and the (cos,sin) covariance determinant
    // Vc·Vs−c²+ε): a near-constant or rank-1 bearing carrier gives R² → 0 smoothly, never NaN.
    corrVar: 1e-9,
    // Floor inside circularVar's resultant length, avoids sqrt' blow-up at antipodal angles.
    circular: 1e-12,
    // Floor on squared segment length: magnitude = sqrt(dx²+dy²+length). Turns the zero-length
    // cusp into a finite value (log stays finite in F_ratio) so a collapsed segment can never make
    // the reward/gradient NaN and poison the whole optimizer. Tiny ⇒ negligible for real segments.
    // ALSO the magnitude floor inside F_ratio v2: |cᵢ| = sqrt(cᵢ²+ε) keeps log|c| finite at c=0.
    length: 1e-9,
    // Smoothing of |x| as sqrt(x²+ε) in τ_sym and coh(c): keeps the direction-symmetric fidelities
    // differentiable at their fold (x=0, i.e. chance level). sqrt(ε)=1e-6 is the value at the fold.
    absSmooth: 1e-12,
    // Additive guard on the coh(c) sign-test denominator κ·spread(c): keeps cᵢ/(κ·spread+ε) finite
    // for an exactly-constant carrier (σ(0)=½ each ⇒ coh≈0: a degenerate carrier earns NO ratio credit).
    sigDenom: 1e-9,
    // Tolerance for the STRUCTURAL geometry tests in the carrier dedup (frame ∥ page? origin at 0?).
    // These are exact identities of the configured geometry, so the tolerance is machine-scale.
    geom: 1e-12,
    // Guard on the ink-weighted overlap's denominator Σ_i w_i + ε (bonuses.coincidence.inkScope
    // 'figure'): a figure of points (every w_i = 0) gives 0/ε = 0 EXACTLY, never NaN.
    inkWeight: 1e-12,
  },

  // ── Penalty weights (CONCEPT §8) ──────────────────────────────────────────
  // Sewn in at the deepest level per Principle I; changing a weight has effect with no code change.
  penalties: {
    // DATA-INK (v2 SEMANTICS — this term was repurposed from "overencoding" by the scoring-v2
    // redesign): salient variation that carries NO data relation is fabricated structure.
    //   penalty = w · mean_m [ s_m · (1 − smoothmax_R q_m(R)) ]
    // over the distinct carriers m, with the same LSE smoothmax temperature as `aggregation.beta`.
    // ON by default: it supplies the grounding / parallelism / quiet-unassigned-DOF pressure the
    // audit found missing, without hard-coding any chart form.
    // 0.25 → 0.5 (acceptance tuning, 2026-07-01): at 0.25 half the session seeds settled in a
    // "double-ray" basin (starts on an origin ray ∝ rank, ends on a ray ∝ value, angles scattered —
    // division of labor perfect but ungrounded/unparallel). The two basins are score-equivalent at
    // their endpoints under every admissible knob, so the ink weight works through the DYNAMICS:
    // from a random init a stronger ink term quiets meaningless variation (angles, stray lengths)
    // before the relations pick carriers, biasing basin selection toward grounded/parallel figures.
    spuriousness: 0.5,
    frozenDof: 0.0, // Var(baseline) + circularVar(tilt): unassigned DOF should not vary (registered, off)
    economy: 0.0, // count of posited frames / active measurements (Occam pressure; registered, off)
    // OFF-PAGE INK (W3.1, 2026-07-13; penalties/offPageInk.ts): ink outside the page bounds is
    // unreadable — the finite-page reader-model term that closes the inflation asymptote
    // (PROGRESS 2026-07-13). PROMOTED to 0.5 (2026-07-13): full-depth `npm run accept`
    // certification under the page-era gates — 49/49 checks, division of labor 6/6, LEGIBLE 6/6
    // (scratch/accept_full_certification.log; the strong-coincidence promotion protocol).
    offPageInk: 0.5,
  },

  // ── Which readings the data-ink (meaningless-variation) penalty charges ──
  // 'exempt' (2026-12-18, Gabriel: fix the slope graph's end-x artifact in a principled way): a
  // DERIVED reading (Measurement.derived — the cross-selected ends, functions of left/right x,
  // lower/upper y and the tilt's sense) may carry relations but is not charged and leaves the
  // penalty's mean: each visible fact is charged once, through the readings it is made of.
  // 'charged' is the rule before 2026-12-18 (every active carrier charged and counted).
  //
  // DEFINITION (2026-12-20, Gabriel: "variation that's fixed by the data is never penalized;
  // variation not fixed by the data is penalized; variation fixed by the data derivatively is not
  // penalized"; CONCEPT §8):
  //   'surplus'    — each reading's charge is its SURPLUS over what the data license (equal steps
  //                  for an order, an affine image for values, or held still; penalties/surplus.ts),
  //                  seen as a Weber fraction; the figure is charged in the 4-reading DESCRIPTION
  //                  that explains it best (penalties/descriptions.ts), so derived readings are
  //                  never charged and adding readings cannot dilute the charge.
  //   'perReading' — the rule before 2026-12-20: s_m · (1 − smoothmax_R q_m(R)), averaged over
  //                  readings (with `derived` choosing whether the end readings are in the mean).
  dataInk: {
    definition: 'surplus' as 'surplus' | 'perReading',
    derived: 'exempt' as 'exempt' | 'charged',
    // The just-noticeable relative surplus w₀ (the surplus gate is ½ there; sharpness =
    // salience.sharpness). Line-length Weber fractions are a few percent in classical
    // psychophysics (Fechner 1860; Solomon, Morgan & Chubb 2011 report ~0.10 for circle size), so
    // 0.05: neighbouring gaps that differ by ~5% on average read as uneven. A reader-model constant
    // like θ — to be measured, not tuned (M10 calibration).
    weber: 0.05,
    // How descriptions are found: `figures` random figures (N_ITEMS segments each, coordinates
    // uniform in ±extent page units, seed), Jacobians by central differences of size `step`; a
    // 4-reading set is a description when its row-normalized |det| > detTol on ≥ share of samples.
    // At a figure, a description must also SEPARATE the 4 degrees of freedom there: its FIT is the
    // mean over items of a smootherstep on the row-normalized |det|, ½ at conditionTol, over the
    // band (1 ± conditionBand)·conditionTol (exactly 1 for orthogonal readings, as the Cartesian
    // reading of a bar chart, so a well-separated description's misfit is exactly 0, with no
    // gradient for the tape to miss), and a description costs
    // 1 − fit on top of its charges. A reading that registers a degree of freedom only at second
    // order — a grounded bar's near-end distance moves with its height by h²/2x — does not show
    // it, and a description leaning on it would hide that degree of freedom's surplus.
    descriptions: { figures: 3, extent: 80, seed: 20261220, step: 1e-4, detTol: 1e-3, conditionTol: 0.1, conditionBand: 0.5, share: 0.9 },
  },

  // ── The page bounds (W3.1: the reader's finite page; consumed by penalties.offPageInk) ──
  // CENTERED on the frame origin (user decision 2026-07-13): a mirrored RATIO encoding must pass
  // through the true zero, so a positive-quadrant page would break direction symmetry BY GEOMETRY
  // — centering keeps the mirror parity gates meaningful (bars in the upper half, mirrored bars
  // in the lower half, both on-page) until M8's movable frames give the deeper answer. The
  // figureInit sampling box ([0,100]², the upper-right quadrant) stays inside the page, so seeds
  // and reproducibility are untouched. The UI viewport is a DISPLAY convenience that expands to
  // follow runaway figures and is deliberately not the scored page. When a second consumer
  // appears (visibility-gated salience), bounds should migrate into the core Page type.
  pageBounds: {
    x0: -100,
    y0: -100,
    x1: 100,
    y1: 100,
    // Grace band (page units) OUTSIDE the bounds before the charge begins. Load-bearing: the
    // membership sigmoid transitions at bounds±margin, so ink ON the page edge — a grounded
    // baseline at y = 0 is the canonical case — pays σ(margin/softness) ≈ 2%, not σ(0) = 50%.
    // Without it the term would actively FIGHT grounding (caught by the adversarial tests).
    margin: 10,
    softness: 2.5, // border sigmoid width, page units — ABSOLUTE, same stance as σ_eq / θ_len
    samples: 9, // ink sample points per segment (endpoints included)
  },

  // ── Optimizer: Adam hyperparameters (CONCEPT §9) ─────────────────────────
  adam: {
    lr: 0.05,
    beta1: 0.9,
    beta2: 0.999,
    eps: 1e-8,
  },

  // ── Evolution / multi-start outer layer (CONCEPT §9; optimizer v2) ────────
  // v2 ("let each evolution play out"): populationSize INDEPENDENT trajectories — no champion
  // adoption, no mid-run culling. Each trajectory runs its own Adam state, its own anneal clock,
  // and its own plateau detector; when it plateaus (or hits the live per-trajectory step cap) it
  // FREEZES as an endpoint and its slot starts a replacement trajectory, until the restart budget
  // is spent. The session result is the best endpoint by exact score.
  evolve: {
    populationSize: 4, // parallel independent trajectory slots (comprehensive score is heavy)
    mutationSigma: 0.2, // mutation-restart perturbation scale, as a fraction of the init-box width
    // Fraction of replacement trajectories seeded by MUTATING the best endpoint so far (exploit);
    // the rest are fresh random restarts (explore). Interleaved deterministically (0.5 alternates
    // fresh, mutant, fresh, …), so both kinds occur at any budget ≥ 2.
    mutateFraction: 0.5,
    maxRestarts: 20, // the restart budget: total replacement trajectories per session
  },

  // ── Convergence detection: SCORE plateau, not param fixity (CONCEPT §9) ───
  // The optimum is a valley (scale/translation invariant) so params drift forever;
  // we watch the score window's spread instead. v2: detection is PER TRAJECTORY.
  converge: {
    windowSize: 80, // v2: longer window — the LSE objective's plateaus are slower/noisier than v1's sums
    plateauEps: 1e-4, // absolute: max(window) − min(window) below this ⇒ plateau (near-zero scores)
    plateauRelEps: 3e-4, // relative: spread / |mean| below this ⇒ plateau (adapts to the score scale)
    minSteps: 100, // never declare convergence before this
    maxSteps: 5000, // per-TRAJECTORY hard step cap; initial value of the live GUI control (session.setMaxSteps)
    maxTotalSteps: 200000, // GLOBAL session cap on step() calls — a safety net that force-finishes everything
    qualityThreshold: 0.9, // normalized score to count a converged run as "success" (bench)
  },

  // ── The figure space: where a system may put ink (2026-12-16) ─────────────
  // Gabriel: "i propose we just don't allow negative x,y values." With the page centered on the
  // frame origin, most systems had mirror-image twins (bars left/right of the axis, above/below
  // it) that only add noisy variation to the database. nonNegative bans them: a system's drawing
  // counts only if every endpoint has x, y ≥ −tol (tol absorbs the solver's exactness, far below
  // anything a reader sees). The test data are strictly positive (dataInit, 10–1000), so nothing
  // the data says needs a negative coordinate. Consumed where systems are DRAWN: the enumeration's
  // canonical drawings (enumerate.ts canonicalize) and the database's per-dataset drawings
  // (database.ts scoreSystemsSteps). The score itself and the evolver are unchanged: the page
  // (pageBounds) stays centered, so mirrored figures still score as before when drawn by hand.
  figureSpace: {
    nonNegative: true,
    tol: 1e-3, // page units
  },

  // ── Figure init (CONCEPT §2: random 48-vector from a seed) ───────────────
  figureInit: {
    min: 0,
    max: 100, // sampling box for initial segment endpoints
  },

  // ── Data generation (CONCEPT §2: 12 positive ratio values from a seed) ───
  dataInit: {
    min: 10,
    max: 1000, // strictly positive; ratio scale
    distribution: 'logUniform' as 'logUniform' | 'uniform' | 'spaced',
    // 'spaced' (WELL SPACED): uniform random values, no two closer than this fraction of max − min
    // (0.05 ≈ 50: drawn, ≥ 4 page units apart against a 2-unit stroke, so no bar hides another)
    minGap: 0.05,
  },

  // ── Default seeds (independent; both editable in the GUI) ─────────────────
  seeds: {
    figure: 1,
    data: 1,
  },

  // ── CASE STUDIES (core/cases; the Case studies tab, `npm run cases`) ──────
  // Fixed comparisons Gabriel presents (2026-12-17): a few hand-chosen figures scored under a few
  // named scoring setups, always under the CURRENT theory, so the numbers move as the score does.
  cases: {
    // the strength any penalty a case setup switches on is set to (Gabriel 2026-12-16: penalties
    // at 2, no intermediate values)
    penaltyStrength: 2,
    // besides the display dataset (seeds.data), each figure is scored on this many datasets
    // (seeds 1..n of the data family) for a mean ± 95%
    datasets: 100,
    // the bar-spacing case: the same bars, only the x positions change (first and last stay put)
    barSpacing: {
      jitter: 0.35, // "a bit random": each inner bar moves up to ± this fraction of one even step
      jitterSeed: 7, // the jitter is fixed (one figure, not a fresh one per dataset)
      // "somewhat logarithmically compressed": position_i ∝ log(1 + c·i), c > 0 (larger c,
      // stronger compression; c → 0 is even spacing)
      logCompression: 0.5,
    },
    // the meaningless-variation test bank (2026-12-20): the reference bar chart, spokes and slope
    // graph, each with one change. Fractions are of the bar chart's tallest bar (`span`) or of one
    // even step; every random change uses a fixed seed (one figure, not a fresh one per dataset).
    mvBank: {
      seed: 11,
      baselineJitter: { small: 0.05, large: 0.3 }, // bar bottoms (and tops) move by up to ± this × span
      tiltJitter: { small: 0.15, large: 0.7 }, // bars lean by up to ± this many radians
      lift: 0.08, // every bar raised by this × span (a constant: adds no variation)
      heightNoise: 0.05, // each height off by up to ± this fraction
      bearingJitter: 0.35, // inner spokes turn by up to ± this fraction of one even angular step
    },
  },

  // ── Gradcheck tolerance (ARCHITECTURE: ‖∇_ad − ∇_fd‖ < ε) ────────────────
  gradcheck: {
    epsFD: 1e-6, // central-difference step h
    tol: 1e-5, // relative-L2 tolerance
  },

  // ── W1 diagnostics (optimizer plan 2026-07-12): endpoint certification ────
  // The live plateau detector is a stopping HEURISTIC; these tools certify what an endpoint IS
  // (src/optim/diagnose.ts): non-stationary (stopped, not stuck) / saddle / maximum-up-to-
  // invariances. Run via `npm run diagnose`.
  diagnose: {
    // Central-difference step (page units) for the FD Hessian of the exact autograd gradient.
    // One differencing of an exact gradient: 1e-3 balances truncation against roundoff at the
    // score's O(1) curvature scale.
    hFD: 1e-3,
    // ‖∇S‖∞ above this ⇒ 'non-stationary' (score units per page unit). The smooth objective is
    // deterministic, so a converged Adam/quench sits orders of magnitude below this.
    gradTol: 1e-5,
    // Eigenvalues with |λ| ≤ tol·max|λ| count as FLAT — the score's exact invariances (overall
    // scale, horizontal translation/spacing: CONCEPT §9) live there and are never held against
    // a point. Positive beyond tol ⇒ an escape direction (ascent semantics) ⇒ 'saddle'.
    eigZeroRelTol: 1e-4,
    // The quench (polish) phase: fresh Adam at the FINAL objective (anneal off), far stricter
    // plateau than the live session's. exactAfter − exactBefore measures premature termination.
    quench: {
      lr: 0.01, // finer than the exploration lr (adam.lr 0.05): polish, don't wander
      windowSize: 200,
      plateauEps: 1e-8, // absolute spread floor (near-zero scores)
      plateauRelEps: 1e-6, // ~300× stricter than converge.plateauRelEps
      minSteps: 200,
      maxSteps: 20000,
    },
    probeSamples: 101, // line-probe (lineProbe) resolution along the A→B interpolation
  },

  // ── W2 polish phase: L-BFGS ascent (optim/lbfgs.ts) ───────────────────────
  // The W1 full-depth certification (PROGRESS 2026-07-13) showed first-order Adam cannot reach
  // stationarity on this objective at any reasonable budget (ill-conditioned valley crawl at
  // ~1e-6 score/step). L-BFGS is the textbook finisher for a deterministic smooth 48-d objective;
  // termination is the stationarity criterion itself (‖∇S‖∞ ≤ diagnose.gradTol).
  lbfgs: {
    memory: 10, // stored correction pairs (Nocedal–Wright: 3–20 is the standard band)
    maxIter: 2000, // outer iteration cap (each = 1 gradient + ≥1 score eval)
    c1: 1e-4, // Armijo slope fraction of the weak-Wolfe line search
    // Weak-Wolfe curvature fraction (c1 < c2 < 1; 0.9 is the BFGS standard). Load-bearing, not
    // cosmetic: Armijo alone can accept steps whose pairs all violate the curvature condition on
    // an indefinite stretch — the memory freezes and the direction goes stale (Rosenbrock test).
    c2: 0.9,
    maxLineSearch: 40, // Lewis–Overton bisection budget before falling back / declaring stationary
  },

  // ── W2 basin hopping (optim/basinhop.ts + moves.ts) ───────────────────────
  // Perturb-QUENCH-Metropolis over basins (Li–Scheraga / Wales–Doye), with moves matched to the
  // measured discrete basin indices: kick (continuous), swap (orderings), flip (sign patterns).
  basinhop: {
    // GUI chains (hopSession.ts): parallel independent chains when optimizer = 'basinhop'.
    // Fewer than evolve.populationSize — one L-BFGS iteration (1 gradient + 1–3 line-search
    // evals) is heavier than one Adam step, and chains reuse compute far better (C2 bench).
    chains: 3,
    hops: 60, // proposals per chain
    // Metropolis temperature on QUENCHED-score differences. Scale: the W1-measured inter-basin
    // margins are 0.05–0.3 score units; 0.02 crosses small ridges while keeping the golden-scale
    // margins effectively one-way. 0 ⇒ greedy (never accept downhill).
    tHop: 0.02,
    // Per-proposal L-BFGS polish budget. EQUAL for every hop by construction: quenched scores
    // carry an inflation-asymptote component (PROGRESS 2026-07-13), so unequal budgets would
    // bias Metropolis toward whichever proposal rode the asymptote longer. The principled fix
    // is W3's finite-page term; until then, equal budgets keep comparisons like-for-like.
    quenchMaxIter: 300,
    // Inner steps per animation frame in HOP mode (the app reads this instead of the global
    // stepsPerFrame when the session is a HopSession): ONE L-BFGS iteration is 1 gradient +
    // 1–3 line-search evals PER CHAIN — at the global 4 steps/frame the strong tape saturates
    // the main thread and the pane goes unresponsive (measured 2026-07-14).
    stepsPerFrame: 1,
    moves: {
      // kick: N(0, σ) on every coordinate of `segments` random segments — a LOCAL escape step
      // (contrast evolve.mutationSigma's all-48-coordinate σ=20pu near-restart).
      kick: { weight: 1, segments: 2, sigma: 8 },
      // swap: exchange two segments' parameter blocks (ordering-basin generator).
      swap: { weight: 1 },
      // flip: point-reflect `segments` segments' ends about their starts (sign-pattern generator).
      flip: { weight: 1, segments: 2 },
      // relabel: swap `segments` segments' STORED endpoints (ink-identical). The design-note §6
      // DIAGNOSTIC MONITOR, not a fix: post-fix (sorted census) every relabel proposal must be a
      // Δ=0 no-op — a live exchange-invariance monitor and a cheap adversarial gate (the optimizer
      // must never gain by relabeling). weight 0 is LOAD-BEARING: chooseMove skips zero-weight
      // entries without consuming rng, so certified seeded runs reproduce bit-exactly; any nonzero
      // weight changes certified dynamics and requires the full `npm run accept` promotion protocol.
      relabel: { weight: 0, segments: 1 },
    },
  },

  // ── Optimizer mode (W2-GUI, 2026-07-13) ──────────────────────────────────
  // 'multistart' — the certified v2 session layer (independent played-out Adam trajectories,
  //   plateau detection, fresh/mutant restarts). The gate-5 acceptance certification ran THIS.
  // 'basinhop'  — the W2 chain layer surfaced in the GUI (hopSession.ts): parallel Chains of
  //   perturb-QUENCH-Metropolis with the structured move library (kick/swap/flip) and per-frame
  //   L-BFGS iterations. Won the equal-compute bench on all seeds and produced the certified
  //   bar-chart discovery; stays opt-in until it earns its own gate-5 certification (the
  //   promotion protocol). Selectable live in the GUI (Optimizer pod, next-session apply).
  optimizer: 'multistart' as 'multistart' | 'basinhop',

  // ── Scoring mode ──────────────────────────────────────────────────────────
  // 'comprehensive' (default): each data relation is scored against ALL commensurable measurements,
  //   summed — the full-matrix homomorphism. Sorted census (2026-07-16): sales → the 18
  //   ratio-or-cyclic raw cells (14 distinct carriers under the v1 geometry), order → all 24 (14
  //   distinct). No reading is structurally blocked from any relation; exclusions only via
  //   carriers.disabled below.
  // 'fixed': collapse each relation to a single configured carrier (the earlier bar-chart-only model).
  scoring: 'comprehensive' as 'comprehensive' | 'fixed',

  // ── Carrier toggles (exploration knob; GUI "readings" strip) ──────────────
  // Canonical distinct-carrier ids (or any of their merged-away aliases) to EXCLUDE from the
  // census. Exploration knob: excluded readings vanish from the census — both relations'
  // candidate sets, the LSE means, the data-ink mean, and the panel all follow (every consumer
  // normalizes by the census it is given, so counts shrink together). `quality` keeps its
  // denominator #relations — honest: if you turn off everything value-readable, value can't
  // encode and quality says so. In 'fixed' scoring mode a disabled id that resolves one of the
  // configured fixedCarriers is IGNORED for that carrier (the fixed objective needs it to exist).
  carriers: {
    // the cross-selected endpoint readings (2026-12-17: left-end y, right-end y, lower-end x,
    // upper-end x — added for the Database's slope graph) start OFF, so a fresh session scores
    // exactly as before they existed; switch them on in the readings strip. Both anchors are
    // listed: a moved frame unmerges the page and frame cells into separate carriers
    disabled: ['loPar.projPerp', 'hiPar.projPerp', 'loPerp.projPar', 'hiPerp.projPar'].flatMap((c) => [`frame.${c}`, `page.${c}`]) as string[],
  },

  // ── Assignment policy default (CONCEPT §7: only used in 'fixed'/invention modes) ─
  assignmentPolicy: 'fixed' as 'fixed' | 'best',

  // ── Fixed assignment carriers (CONCEPT §7). Defaults need no posited frame. ──
  fixedCarriers: {
    // sales (ratio) → length; no frame required, bars emerge from length. Exchange-invariant
    // (survives the sorted census unchanged).
    sales: 'page.displacement.magnitude',
    // order (ordinal) → mid x, the mark's UNIVOCAL x-position (sorted census 2026-07-16: the old
    // 'page.start.projPar' consulted the stored endpoint order and left the census). The page id
    // resolves via carrierFor to its merged distinct carrier (canonical frame.midpoint.projPar
    // under v1), and stays page-anchored so the economy penalty's frame count is unchanged.
    order: 'page.midpoint.projPar',
  },

  // ── Page geometry: the page supplies a direction, no origin (CONCEPT §3). ──
  pageDirection: [1, 0] as [number, number], // x-axis

  // ── Posited frame (fixed in v1; origin + direction). CONCEPT §3. ─────────
  frame: {
    origin: [0, 0] as [number, number],
    direction: [1, 0] as [number, number], // ∥ page in v1 (so run/rise/tilt coincide)
  },

  // ── Representational systems (core/systems; design doc 2026-12-04) ──────────────
  // How a figure's system is READ OFF its breakdown (core/systems/extract.ts). These thresholds
  // are the "simplify" knob: higher carryQ / lower quietSalience keep fewer, cleaner terms.
  systems: {
    carryQ: 0.8, // a reading CARRIES a relation when its cell q ≥ this
    leadQ: 0.3, // …and a relation's BEST reading carries down to this (the encoding is never zeroed with the noise)
    strengthF: 0.9, // a ladder rung counts as passed when its fidelity f ≥ this
    quietSalience: 0.1, // a non-carrying reading is CONSTANT when its salience ≤ this (else free)
    // The visibility-gate sharpness the roles above are READ at (extract.ts). 1 = the graded gate
    // V/(V+θ²) that carryQ and quietSalience were calibrated on; the SCORE's gate is
    // salience.sharpness. Kept apart (2026-12-13) because a saturated gate let accidental,
    // one-dataset agreements (a fan's horizontal run) cross carryQ as false correspondences.
    readSharpness: 1,
    // Identity grouping tolerance (RMS difference) — reuses the agreement bonus's "same number"
    // tolerances (bonuses.coincidence.sigmaEqLen / sigmaEqAngle) so the two notions of
    // "returns the same numbers" can never drift apart.
    // The system CENSUS (core/systems/census.ts; Systems tab "Compare across datasets",
    // `npm run census`): random data seeds per comparison (seeds 1..N).
    censusDatasets: 50,
    // IDEALIZE / REDRAW (core/systems/idealize.ts): the general solver that draws a system for any
    // dataset by moving a template figure (the system's source figure) as little as possible until
    // every correspondence holds exactly (at its fitted scale), every constant holds, and every
    // FREE reading is frozen at its template mean. Residuals are in "same number" units (the
    // agreement bonus's σ_eq), so 1 = one tolerance off.
    solver: {
      iterations: 80, // Levenberg–Marquardt iterations (upper bound; stops early at tol)
      tol: 1e-9, // stop when the relative loss improvement falls below this
      lambda0: 1e-3, // initial LM damping (adapted ×/÷ 10 per rejected/accepted step)
      fdStep: 1e-4, // finite-difference step for the Jacobian, page units
      freezeWeight: 1, // weight of each "free reading held still" term (phase 2)
      ordGap: 2, // an ordinal correspondence's consecutive items must differ by ≥ this × the legibility spread floor
      priority: 1e4, // phase 2: the system's own terms outweigh freezing by this factor (≈ lexicographic)
      anchorWeight: 1e-3, // weight of "stay near the template" per coordinate (resolves leftover freedom)
      // EXACTNESS (Gabriel 2026-12-12, expressive adequacy: "any reading that is supposed to carry an
      // order/value must do so perfectly"). The anchor biases a solve slightly off the system, so the
      // solver re-anchors to its own result and solves again (a proximal step) until every carrying
      // reading and constant holds to `exactTol` (σ_eq units: 1e-4 × 5 = 5e-4 page units), at most
      // `polishRounds` times.
      exactTol: 1e-4,
      polishFrom: 1, // polish only a drawing already within this (σ_eq units): polishing refines, it never rescues
      // The reader's tie width (census.epsSort) used while DRAWING a system: 0 = the true
      // min/max/|·|, so "lower y held still at 0" puts the ink ON the axis. (With the reader's
      // ε_sort = 2, a bar of height h would have to float ≈ 1/h above the axis to read as 0 —
      // short bars visibly off the baseline.) The score still reads with census.epsSort.
      drawEpsSort: 0,
      polishRounds: 8,
      // PRODUCTION RULES (idealize.ts construct): a determinate system is built segment by segment
      // from these generic starting segments (seeds), after the previous item's construction.
      constructSeeds: [1, 2, 3, 4, 5, 6],
      constructEps: [0.2, 0.02, 0.002, 0.0002, 0], // tie widths narrowed through, ending at the ink's own (drawEpsSort)
    },
    // SYSTEM DATABASE (core/systems/database.ts; Database tab, `npm run database`): every complete
    // system over THESE readings (Gabriel, 2026-12-11: "we don't need all possible readings, just
    // these"), each redrawn and scored on `datasets` datasets. It fixes WHICH systems are listed
    // and where they are drawn, not what a score means, so it stays out of the score database's
    // signature. The readings switched on in the app are independent of this list.
    database: {
      readings: [
        'frame.lo.projPar', // left x
        'frame.hi.projPar', // right x
        'frame.lo.projPerp', // lower y
        'frame.hi.projPerp', // upper y
        'frame.lo.magnitude', // fr·near dist
        'frame.hi.magnitude', // fr·far dist
        'page.displacement.magnitude', // length
        'page.displacement.angle', // tilt
        'frame.midpoint.angle', // fr·mid angle
        // the cross-selected ends (2026-12-17, Gabriel: "we'd want the symmetric version" — a
        // slope graph is left x, right x held still, left-end y = rank, right-end y = value)
        'frame.loPar.projPerp', // left-end y
        'frame.hiPar.projPerp', // right-end y
        'frame.loPerp.projPar', // lower-end x
        'frame.hiPerp.projPar', // upper-end x
      ] as string[],
      datasets: 100,
      // DATA FAMILIES the database is scored on (dataInit.distribution): the same seeds, two kinds
      // of data. 'logUniform' (spread out over 10–1000: small values bunch together) and 'spaced'
      // (random values no two closer than dataInit.minGap of the range). Gabriel 2026-12-16: a
      // choice between today's data and well-spaced data the flopped chart is not penalized on
      families: ['logUniform', 'spaced'] as ('logUniform' | 'spaced')[],
      // RANK BINS (core/systems/bins.ts): bin 1 is the leader and every system the data cannot show
      // is worse than it (one-sided paired t-test over the datasets, H0: leader − X ≤ margin), the
      // family of tests corrected by Holm at level alpha; then the same on what is left
      bins: { alpha: 0.05, correction: 'holm' as 'holm' | 'none', margin: 0 },
      // the Database tab's default VIEW: these scoring strengths override the Scoring panel's until
      // you untick it (Gabriel 2026-12-16: meaningless variation and ink on page at 2)
      view: { meaninglessVariationStrength: 2, onPageStrength: 2 } as Record<string, number>,
      show: 100, // rows shown in the Database tab's ranking at once
      // THE SYSTEM SCORE (config.strict; Gabriel 2026-12-17): the Database and Systems tabs score
      // systems with only near-perfect readings counting, and a system must reach the BASELINE —
      // every relation "carried at least once" — to be ranked at all.
      //   systemScore — the tabs open on the System score (untick for the graded Evolver score)
      //   baseline.required — leave out systems that do not reach the baseline (a tab checkbox)
      //   baseline.min — reaching it: the mean over the datasets of Σ_R carried(R), as a fraction
      //                  of the relations (0.99 of 2 = 1.98: a relation may miss on ~1 dataset in 100)
      systemScore: true,
      baseline: { required: true, min: 0.99 },
      // FAMILIES (core/systems/families.ts): a system's family is what the data controls in its
      // drawings on the first `familySeeds` datasets — a quantity counts as following the data only
      // if it does in every one of them (Gabriel 2026-12-17: sort the stylistic duplicates)
      familySeeds: 5,
      // show only EXACT systems (every reading, the held-still ones included, holds to
      // solver.exactTol in the representative drawing); loose ones are hidden. Gabriel 2026-12-17:
      // "a switch in the tab", on by default
      exactOnly: true,
      // a scoring setup the bundle was not scored under: score the built-ins, your systems and this
      // many of the best under Default in the background ("Score all" does the rest)
      fillTop: 100,
      secondsPerCell: 0.06, // measured cost of drawing and scoring one system on one dataset (one core)
      fillRenderMs: 1000, // while filling in the background, re-rank and redraw at most this often
    },
    // ENUMERATION (core/systems/enumerate.ts; Database tab, `npm run
    // enumerate`): every assignment of roles to 4 independent switched-on readings, drawn by the
    // solver. Canonical scales make specs differ only in WHICH reading plays WHICH role. These knobs
    // decide which systems are found, not what a system scores, so they stay out of the score
    // database's signature.
    enumerate: {
      valueFill: 0.8, // carried values (ratio): the largest datum reaches this fraction of the page's half-extent
      orderFill: 0.9, // carried order: the levels span this fraction of the half-extent
      angleMargin: 0.05, // carried values on an angle (interval): keep this fraction of the range off the wrap
      templates: [1, 2], // generic random figures (seeds) the solver starts from; first that fits wins
      // the cheap screen in canonicalize is not yet exact: a screened drawing counts as inside the
      // figure space while no coordinate is below −screenSpaceTol (page units)
      screenSpaceTol: 1,
      keep: 400, // distinct systems stored per run (the best on the reference dataset)
      secondsPerSpec: 0.11, // measured cost of one spec on one core (for the time estimate shown)
      // Which readings may carry values REVERSED (a bigger value → a smaller reading): 'none' (Gabriel
      // 2026-12-13: no negative-for-positive), 'angles' (an angle may grow clockwise), or 'all'
      // (also positions running negative). Lengths and distances never can.
      reversed: 'none' as 'none' | 'angles' | 'all',
      // CANONICAL DRAWING (Gabriel 2026-12-12: fixing the readings' roles should fix the drawing):
      // order is drawn at evenly spaced levels, and each held-still reading at one of a few standard
      // levels; the score picks the best combination. Positions/lengths: these fractions of the
      // order span (0 = on the axis); angles: multiples of this step across the reading's range.
      canonical: {
        lengthLevels: [0, 0.5, 1],
        angleStepDeg: 45,
      },
    },
    // SANDBOX CONSTRAINTS (core/systems/constraints.ts): holding them after a Relax step is a warm
    // solve from a nearly feasible figure, so a few LM iterations suffice (an edit gets the full
    // solver.iterations).
    constraints: {
      iterations: 3,
    },
    // COUNTEREXAMPLE GALLERY (core/gallery/gallery.ts): a 'same' claim holds when the entry and its
    // reference differ by at most this (score units). `noise` is the numerical floor below which a
    // gap is a tie: saved coordinates are rounded to 1e-4, which moves a score by ~1e-7, so 'below'
    // needs the reference ahead by more than this and 'atLeast' tolerates a shortfall up to it.
    // Judging knobs, not scoring ones.
    gallery: {
      sameTolerance: 0.01,
      noise: 1e-6,
    },
    // WEIGHT SWEEP (core/systems/sweep.ts; Systems tab "Learn a weight set"): the linear weights
    // under which a chosen system wins by the widest margin, from the score database. Learning
    // knobs, not scoring ones: kept out of the score database's signature.
    sweep: {
      margin: 0.005, // the chosen system must beat every rival on every dataset by at least this
      stages: [1, 10, 100, 1000, 10000], // penalty continuation (each stage warm-starts the next)
      iterations: 300, // projected-gradient steps per stage (each is cheap: rows × weights)
    },
  },

  // ── GUI / render loop ─────────────────────────────────────────────────────
  // ── Visual analysis: the reader's scene (2026-12-26; CONCEPT §"Visual strategies") ─────────
  // Stage 1 of the visual-strategy build: what a reader can USE in a figure before any strategy
  // runs — marks, their ends, points where ends meet, contacts, crossings, found alignments, and
  // the clearance around each stroke. The scene reads the figure and the frame only, never the
  // data (core/vision/scene.ts). Every tolerance is in page units (the page is 200 wide).
  vision: {
    scene: {
      // The frame's two axes (from the frame origin to the page edge) are ink the reader can follow.
      axes: true,
      // Ends closer than this are one point; an end this close to a stroke touches it; a stroke no
      // longer than this is a dot. Matches the drawn stroke width (salience.strokeWidth).
      coincideTol: 2,
      // τ, the alignment tolerance (Gabriel, 2026-12-26: 2% of the page width): points within τ of
      // one straight line form a found alignment, a path the eye can scan along.
      alignTol: 4,
      // A found alignment needs at least this many distinct points (any two points make a line).
      minAligned: 3,
      // Clearance r(s): the distance from a point on a stroke to the nearest other ink. The
      // literature's trace cost is ∫ ds / max(r, floor) (Jeurissen et al. 2016: a tracing step
      // covers the local free space, down to about 1°). `samples` points per stroke, ends included.
      clearance: { floor: 2, samples: 33 },
    },
    // The key cases (doc "Visual analysis: key cases") are drawn in the database's canonical
    // layout (systems.enumerate: orderFill, valueFill, lengthLevels). Only the cases the database
    // has no rule for take parameters here.
    keyCases: {
      // Angle-flopped cousins: a stick's angle from the floor runs linearly over this range of
      // radians as the value runs from 0 to the largest value.
      angleRange: [0.15, 1.35] as [number, number],
      // Polar flopped chart: every stick runs out along its value's ray from its rank's radius to
      // this radius (page units; just inside the page's 100).
      polarOuter: 97.5,
    },
    // THE READER (stage 2, core/vision/reader.ts): what a strategy may do and hold. Every step a
    // strategy takes is one primitive operation; its cost is the operation's unit below plus
    // `cost.hold` for each item held in working memory during it.
    reader: {
      // Operations a strategy may use. SWEEP (sliding a constructed line along an axis and stopping
      // at each item it meets) is optional and OFF by default (Gabriel, 2026-12-28: "get rid of
      // sweep, or at least make it an optional operation that can be turned off").
      ops: { sweep: false },
      // Visual memory holds locations only, at most this many marks at once (FINST-like; Gabriel
      // approved a cap of 4 on 2026-12-26). Working memory holds symbols (a count, a value), at most
      // this many at once. A strategy that would exceed either is not a strategy.
      markCap: 4,
      wmCap: 4,
      // The reader knows n, so it may count from whichever end of the rank carrier is nearer.
      countFromEitherEnd: true,
      // Measurement precision is set aside (Gabriel, 2026-12-19): a position or length is read
      // exactly, so "the end on the line through Y" means within this (page units; float slack).
      precision: 1e-6,
    },
    // Unit costs of the primitive operations (formal draft, §Primitive operations), in units of
    // one inspection. Search and trace are not primitives: their costs are what they inspect and
    // mark (core/vision/routines.ts).
    cost: {
      // Attend to one candidate and test a predicate on it (one step of a scan, one choice at a
      // crossing, arriving at the end of a trace).
      inspect: 1,
      // Read one feature (a length, a position) against the two-label scale; locating a value Y on
      // the scale is one Measure too. Transfer to the scale is free (formal draft, assumption 2).
      measure: 1,
      // Place a visual-memory mark at a location (or move one).
      mark: 1,
      // Compare two held quantities.
      compute: 1,
      // Each item held in working memory, per step.
      hold: 0.25,
      // Imagine a constructed line (perpendicular to an axis, or a ray through the origin).
      construct: 0,
      // One step of a count: move to the next item and add one (the counting rate is about seven
      // inspections per item; literature doc, 2026-12-20).
      countStep: 7,
      // A count of at most `limit` items standing alone (no distractor among them) is taken in at a
      // glance: base + perItem · count instead of countStep · count. `beyond` says how a longer
      // count goes: 'restart' counts every item at countStep (a jump in cost from limit to limit +
      // 1); 'continue' takes in the first `limit` at a glance and counts on from there (a bend, as
      // in enumeration timing). Gabriel to choose (2026-12-28).
      subitize: { limit: 4, base: 1, perItem: 1.5, beyond: 'restart' as 'restart' | 'continue' },
    },
    // An answer is right when a value is within this fraction of the largest value, and a rank is
    // exactly the month's rank.
    check: { valueTol: 1e-6 },
  },

  stepsPerFrame: 4, // inner optimizer steps per animation frame (comprehensive score is ~10× heavier)

  // ── GUI display knobs ─────────────────────────────────────────────────────
  ui: {
    // The gallery's permanent REFERENCE cell: a hand-built golden bar chart of the session's
    // dataset (core/fixtures.loudGoldenBarChart), scored under the session's snapshotted objective
    // so it can be compared against the evolved trajectories on any run. Display-only benchmark —
    // never steps, never Saved, never the ★ best. Set false to hide the cell entirely.
    showReferenceBars: true,
    // Where the reference chart's first bar (A) stands: 'origin' puts A on the frame origin and
    // squeezes the spacing so every bar stays on the page (user decisions 2026-12-04); 'page' is
    // the original left-pad layout spanning the whole page width.
    referenceAnchor: 'origin' as 'page' | 'origin',
    // The run LIBRARY panel (persistence/archive): rows rendered before the "showing X of Y —
    // refine filters" note. Each visible row paints a thumbnail canvas, so this bounds render
    // cost, never the archive itself (filters/sort always see every record).
    library: { pageSize: 50 },
    // Scoring panel (src/scoringOptions.ts). armWeights: the strength a term switches ON at when
    // its certified weight is 0 (registered-but-off terms: inkedFraction, frozenDof). Terms with
    // a nonzero certified weight arm at that weight instead. NOT certified values: enabling any
    // registered-off term is a dynamics change (the `npm run accept` promotion protocol).
    scoring: {
      armWeights: {
        coincidence: 0.2,
        inkedFraction: 0.2,
        spuriousness: 0.5,
        offPageInk: 0.5,
        frozenDof: 0.1,
      },
    },
  },
};
// NOTE: no `as const` — fields keep plain number/string types so the user (and tests / the optimizer)
// can override weights, penalty weights, and hyperparameters by spreading a modified copy.

export type Config = typeof config;
