# Does the score care how bars are spaced?

_Generated 2026-12-18 from commit 0186936 by `npm run cases`. Scores are from the theory as it stood then._

Three bar charts with the same bars: evenly spaced, a bit randomly spaced, and logarithmically compressed. Even spacing is what a reader expects of an ordered axis; does the score prefer it, under Neutral and when only the meaningless-variation penalty is added?

## The figures

**Bar chart, even spacing.** The reference bar chart: grounded bars, label order left to right, equal gaps.

![Bar chart, even spacing](bar-spacing-even.svg)

**Bar chart, random spacing.** The same bars; each inner bar shifted sideways by up to ± a fixed fraction of a step (config cases.barSpacing.jitter), so gaps are uneven but the order is kept.

![Bar chart, random spacing](bar-spacing-random.svg)

**Bar chart, log-compressed spacing.** The same bars at positions ∝ log(1 + c·i) (config cases.barSpacing.logCompression): gaps shrink steadily from left to right.

![Bar chart, log-compressed spacing](bar-spacing-log.svg)

Drawn on dataset 1. Every figure is a recipe, so it is redrawn the same way on every dataset.

## Scores

| Figure | Neutral: dataset 1 | Neutral + meaningless variation: dataset 1 | Neutral: mean of 100 | Neutral + meaningless variation: mean of 100 |
|---|---:|---:|---:|---:|
| Bar chart, even spacing | 1.981 | 1.726 | 1.964 ± 0.002 | 1.718 ± 0.006 |
| Bar chart, random spacing | 1.980 | 1.727 | 1.964 ± 0.002 | 1.717 ± 0.005 |
| Bar chart, log-compressed spacing | 1.981 | 1.731 | 1.965 ± 0.002 | 1.732 ± 0.006 |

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
| Meaningless-variation penalty | −0.254 | −0.253 | −0.250 |
| **Total** | **1.726** | **1.727** | **1.731** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart, even spacing: fr·far dist −0.070, fr·mid angle −0.060, left end y −0.015, right end y −0.015
- Bar chart, random spacing: fr·far dist −0.070, fr·mid angle −0.059, left end y −0.015, right end y −0.015
- Bar chart, log-compressed spacing: fr·far dist −0.072, fr·mid angle −0.053, left end y −0.015, right end y −0.015
