# Does the score care how bars are spaced?

_Generated 2026-12-22 from commit 72cfca7 by `npm run cases`. Scores are from the theory as it stood then._

Three bar charts with the same bars: evenly spaced, a bit randomly spaced, and logarithmically compressed. Even spacing is what a reader expects of an ordered axis; does the score prefer it, under Neutral, with the meaningless-variation penalty, with extra-matches credit, and with both?

## The figures

**Bar chart, even spacing.** The reference bar chart: grounded bars, label order left to right, equal gaps.

![Bar chart, even spacing](bar-spacing-even.svg)

**Bar chart, random spacing.** The same bars; each inner bar shifted sideways by up to ± a fixed fraction of a step (config cases.barSpacing.jitter), so gaps are uneven but the order is kept.

![Bar chart, random spacing](bar-spacing-random.svg)

**Bar chart, log-compressed spacing.** The same bars at positions ∝ log(1 + c·i) (config cases.barSpacing.logCompression): gaps shrink steadily from left to right.

![Bar chart, log-compressed spacing](bar-spacing-log.svg)

Drawn on dataset 1. Every figure is a recipe, so it is redrawn the same way on every dataset.

## Scores

| Figure | Neutral: dataset 1 | Neutral + meaningless variation: dataset 1 | Neutral + extra matches: dataset 1 | Both: dataset 1 | Neutral: mean of 100 | Neutral + meaningless variation: mean of 100 | Neutral + extra matches: mean of 100 | Both: mean of 100 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Bar chart, even spacing | 1.981 | 1.981 | 1.729 | 1.729 | 1.964 ± 0.002 | 1.964 ± 0.002 | 1.712 ± 0.003 | 1.712 ± 0.003 |
| Bar chart, random spacing | 1.980 | 1.481 | 1.729 | 1.229 | 1.964 ± 0.002 | 1.467 ± 0.005 | 1.712 ± 0.003 | 1.215 ± 0.005 |
| Bar chart, log-compressed spacing | 1.981 | 1.481 | 1.728 | 1.229 | 1.965 ± 0.002 | 1.467 ± 0.004 | 1.712 ± 0.003 | 1.214 ± 0.004 |

± is the 95% interval of the mean over the datasets.

## Where each score comes from

### Neutral

Faithfulness only: the best reading per relation, graded on order, differences and proportions. No bonuses, no style penalties; ink must stay on the page.

| Term | Bar chart, even spacing | Bar chart, random spacing | Bar chart, log-compressed spacing |
|---|---:|---:|---:|
| Values read | +0.985 | +0.985 | +0.985 |
| Label order read | +0.996 | +0.996 | +0.996 |
| **Total** | **1.981** | **1.980** | **1.981** |

### Neutral + meaningless variation

Neutral, plus only the penalty for meaningless variation: any reading that varies visibly without tracking the data costs.

| Term | Bar chart, even spacing | Bar chart, random spacing | Bar chart, log-compressed spacing |
|---|---:|---:|---:|
| Values read | +0.985 | +0.985 | +0.985 |
| Label order read | +0.996 | +0.996 | +0.996 |
| Meaningless-variation penalty | 0.000 | −0.500 | −0.500 |
| **Total** | **1.981** | **1.481** | **1.481** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart, even spacing: lower y 0.000, left x 0.000
- Bar chart, random spacing: left x −0.500, lower y 0.000
- Bar chart, log-compressed spacing: left x −0.500, lower y 0.000

### Neutral + extra matches

Neutral, plus only redundancy credit: each relation averages over every reading, the best counting most, so each further reading that also carries it adds. Full marks would need every reading to carry it, so scores sit lower; compare them only within this row.

| Term | Bar chart, even spacing | Bar chart, random spacing | Bar chart, log-compressed spacing |
|---|---:|---:|---:|
| Values read | +0.847 | +0.847 | +0.848 |
| Label order read | +0.881 | +0.881 | +0.881 |
| **Total** | **1.729** | **1.729** | **1.728** |

### Both

Neutral with both the meaningless-variation penalty and extra-matches credit.

| Term | Bar chart, even spacing | Bar chart, random spacing | Bar chart, log-compressed spacing |
|---|---:|---:|---:|
| Values read | +0.847 | +0.847 | +0.848 |
| Label order read | +0.881 | +0.881 | +0.881 |
| Meaningless-variation penalty | 0.000 | −0.500 | −0.500 |
| **Total** | **1.729** | **1.229** | **1.229** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart, even spacing: lower y 0.000, left x 0.000
- Bar chart, random spacing: left x −0.500, lower y 0.000
- Bar chart, log-compressed spacing: left x −0.500, lower y 0.000

## Analysis

_Written 2026-12-22, about the numbers as they were then._

### The trend

Meaningless variation now separates even spacing from both uneven spacings, and nothing else does. Neutral and extra matches alone score the three charts the same: even ≈ random ≈ log. With the penalty on, even > random ≈ log, by 0.50 (1.964 against 1.467), whether or not extra matches is on.

### Why

Label order is ordinal, so any order-preserving x position reads it perfectly: the faithfulness terms cannot see the spacing, and neither can extra-matches credit.

Under the redefined penalty (2026-12-21), each reading is charged for the visible variation its data do not fix. An order fixes its positions only up to equal steps, so uneven gaps are a free degree of freedom of each bar, and both random and log spacing pay for one fully visible free degree of freedom out of a segment’s four: 0.25 before the strength of 2, 0.50 after. Even spacing pays nothing.

Random and log spacing cost the same: the penalty asks whether the gaps are fixed by the data, not how irregular they look.

### Before the redefinition

Under the old rule (2026-12-17) all three charts tied, and log spacing even came out slightly ahead (1.732 against 1.718), because the old penalty charged only readings that carried no relation at all, and x carried the label order.
