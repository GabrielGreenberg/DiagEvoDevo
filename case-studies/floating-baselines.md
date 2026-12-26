# Bars with floating baselines

_Generated 2026-12-22 from commit 72cfca7 by `npm run cases`. Scores are from the theory as it stood then._

Evenly spaced bars whose bottoms float up and down: each bar keeps its height, but the whole bar is lifted by a different amount. Do meaningless variation and extra-matches credit each count against the float, and do the two add up?

## The figures

**Bar chart.** The reference: every bar stands on the axis.

![Bar chart](floating-baselines-bars.svg)

**Floating baselines.** Each bar (bottom and top together) lifted by between 0 and 60% of the tallest bar: ± 30% around a 30% lift, a fixed pattern (config cases.mvBank.baselineJitter.large).

![Floating baselines](floating-baselines-floating.svg)

Drawn on dataset 1. Every figure is a recipe, so it is redrawn the same way on every dataset.

## Scores

| Figure | Neutral: dataset 1 | Neutral + meaningless variation: dataset 1 | Neutral + extra matches: dataset 1 | Both: dataset 1 | Neutral: mean of 100 | Neutral + meaningless variation: mean of 100 | Neutral + extra matches: mean of 100 | Both: mean of 100 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Bar chart | 1.981 | 1.981 | 1.729 | 1.729 | 1.964 ± 0.002 | 1.964 ± 0.002 | 1.712 ± 0.003 | 1.712 ± 0.003 |
| Floating baselines | 1.815 | 1.498 | 1.464 | 1.148 | 1.875 ± 0.007 | 1.559 ± 0.008 | 1.528 ± 0.005 | 1.212 ± 0.005 |

± is the 95% interval of the mean over the datasets.

## Where each score comes from

### Neutral

Faithfulness only: the best reading per relation, graded on order, differences and proportions. No bonuses, no style penalties; ink must stay on the page.

| Term | Bar chart | Floating baselines |
|---|---:|---:|
| Values read | +0.985 | +0.935 |
| Label order read | +0.996 | +0.985 |
| Off-page penalty | 0.000 | −0.106 |
| **Total** | **1.981** | **1.815** |

### Neutral + meaningless variation

Neutral, plus only the penalty for meaningless variation: any reading that varies visibly without tracking the data costs.

| Term | Bar chart | Floating baselines |
|---|---:|---:|
| Values read | +0.985 | +0.935 |
| Label order read | +0.996 | +0.985 |
| Meaningless-variation penalty | 0.000 | −0.317 |
| Off-page penalty | 0.000 | −0.106 |
| **Total** | **1.981** | **1.498** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart: lower y 0.000, left x 0.000
- Floating baselines: lower y −0.317, length 0.000, left x 0.000

### Neutral + extra matches

Neutral, plus only redundancy credit: each relation averages over every reading, the best counting most, so each further reading that also carries it adds. Full marks would need every reading to carry it, so scores sit lower; compare them only within this row.

| Term | Bar chart | Floating baselines |
|---|---:|---:|
| Values read | +0.847 | +0.703 |
| Label order read | +0.881 | +0.868 |
| Off-page penalty | 0.000 | −0.106 |
| **Total** | **1.729** | **1.464** |

### Both

Neutral with both the meaningless-variation penalty and extra-matches credit.

| Term | Bar chart | Floating baselines |
|---|---:|---:|
| Values read | +0.847 | +0.703 |
| Label order read | +0.881 | +0.868 |
| Meaningless-variation penalty | 0.000 | −0.317 |
| Off-page penalty | 0.000 | −0.106 |
| **Total** | **1.729** | **1.148** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart: lower y 0.000, left x 0.000
- Floating baselines: lower y −0.317, length 0.000, left x 0.000

## Analysis

_Written 2026-12-22, about the numbers as they were then._

### The trend

Bars beat floating bars under every setup, and each switch widens the gap: 0.09 under Neutral, 0.41 with meaningless variation, 0.18 with extra matches, and 0.50 with both — the two effects add up.

### Why

Even under Neutral the floating bars lose about 0.09: about half is ink lifted off the page, the rest is the values read a little less well (the tops no longer sit at the values).

Meaningless variation charges the lift: where each bar sits is not fixed by the data, so the bottoms’ visible variation is a free degree of freedom (a raw charge of 0.16, 0.32 at strength 2).

Extra-matches credit is lost: on grounded bars the top height and the lower ends also carry the values or sit still, so several readings double up; on floating bars they don’t, so the relation’s average over readings drops.

Scores with extra matches on sit lower for every figure (full marks would need every reading to carry the relation), so compare scores only within a row.
