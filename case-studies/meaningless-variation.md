# What counts as meaningless variation?

_Generated 2026-12-22 from commit 72cfca7 by `npm run cases`. Scores are from the theory as it stood then._

A bank of figures, each the bar chart, the spokes or the slope graph with one change. Variation the data fix (equal steps for an order, proportion for values, or held still) must cost nothing, also where another reading follows from it; visible variation the data do not fix must cost; variation below the reader’s threshold must not. Does the meaningless-variation penalty sort them correctly?

## The figures

**Bar chart.** The reference: nothing meaningless. Its bar tops’ distance and bearing from the origin vary, but only because x and height do.

![Bar chart](meaningless-variation-bars.svg)

**Spokes.** Needles from the origin: bearing in label order, length ∝ value. The polar twin of the bars; its x and y vary only because bearing and length do.

![Spokes](meaningless-variation-spokes.svg)

**Slope graph.** Left end at the label’s rank, right end at the value. Each line’s tilt and length vary only because its two ends do.

![Slope graph](meaningless-variation-slope.svg)

**Bars, random spacing.** Gaps uneven (inner bars moved up to ± a third of a step), order kept: spacing the label order does not fix.

![Bars, random spacing](meaningless-variation-random-spacing.svg)

**Bars, log spacing.** Gaps shrinking left to right, order kept.

![Bars, log spacing](meaningless-variation-log-spacing.svg)

**Spokes, uneven bearings.** Angular steps uneven (inner spokes turned up to ± a third of a step), order kept.

![Spokes, uneven bearings](meaningless-variation-uneven-spokes.svg)

**Bars, slight baseline wobble.** Bottoms off by up to ± 5% of the tallest bar: below the reader’s threshold for a still reading.

![Bars, slight baseline wobble](meaningless-variation-baseline-small.svg)

**Bars, large baseline wobble.** Bottoms off by up to ± 30% of the tallest bar.

![Bars, large baseline wobble](meaningless-variation-baseline-large.svg)

**Bars, slight lean.** Bars leaning up to ± 9°: below the reader’s threshold for tilt (0.7 rad on the doubled angle).

![Bars, slight lean](meaningless-variation-tilt-small.svg)

**Bars, strong lean.** Bars leaning up to ± 40°.

![Bars, strong lean](meaningless-variation-tilt-large.svg)

**Bars, all lifted.** Every bar raised by the same amount: a constant, so nothing new varies.

![Bars, all lifted](meaningless-variation-lift.svg)

**Bars, heights off by ± 5%.** Each height off by up to ± 5%: right at the reader’s threshold for proportions.

![Bars, heights off by ± 5%](meaningless-variation-height-noise.svg)

**Bars, height ∝ √value.** Heights in value order but neither proportional to the values nor equally stepped.

![Bars, height ∝ √value](meaningless-variation-height-sqrt.svg)

**Bars, height = value rank.** Heights equally stepped by value rank: licensed as the order of the values (the ladder docks the missed proportions).

![Bars, height = value rank](meaningless-variation-height-rank.svg)

**Bars, gaps = values.** The gap before each bar is its value (as in a stacked layout). No reading reads gaps, so the spacing is not fixed by any licensed image.

![Bars, gaps = values](meaningless-variation-value-spaced.svg)

**Bars, x shuffled.** Bars at even positions in a scrambled order: x varies and follows nothing.

![Bars, x shuffled](meaningless-variation-shuffled.svg)

Drawn on dataset 1. Every figure is a recipe, so it is redrawn the same way on every dataset.

## Scores

| Figure | Neutral + meaningless variation: dataset 1 | Neutral + meaningless variation: mean of 100 |
|---|---:|---:|
| Bar chart | 1.981 | 1.964 ± 0.002 |
| Spokes | 0.436 | 0.471 ± 0.037 |
| Slope graph | 1.922 | 1.930 ± 0.004 |
| Bars, random spacing | 1.481 | 1.467 ± 0.005 |
| Bars, log spacing | 1.481 | 1.467 ± 0.004 |
| Spokes, uneven bearings | 0.335 | 0.381 ± 0.028 |
| Bars, slight baseline wobble | 1.923 | 1.923 ± 0.002 |
| Bars, large baseline wobble | 1.498 | 1.559 ± 0.008 |
| Bars, slight lean | 1.955 | 1.960 ± 0.001 |
| Bars, strong lean | 1.605 | 1.606 ± 0.019 |
| Bars, all lifted | 1.920 | 1.920 ± 0.002 |
| Bars, heights off by ± 5% | 1.671 | 1.900 ± 0.017 |
| Bars, height ∝ √value | 1.438 | 1.428 ± 0.013 |
| Bars, height = value rank | 1.737 | 1.743 ± 0.016 |
| Bars, gaps = values | 1.040 | 0.943 ± 0.041 |
| Bars, x shuffled | 0.559 | 0.626 ± 0.021 |

± is the 95% interval of the mean over the datasets.

## Where each score comes from

### Neutral + meaningless variation

Neutral, plus only the penalty for meaningless variation: any reading that varies visibly without tracking the data costs.

| Term | Bar chart | Spokes | Slope graph | Bars, random spacing | Bars, log spacing | Spokes, uneven bearings | Bars, slight baseline wobble | Bars, large baseline wobble | Bars, slight lean | Bars, strong lean | Bars, all lifted | Bars, heights off by ± 5% | Bars, height ∝ √value | Bars, height = value rank | Bars, gaps = values | Bars, x shuffled |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Values read | +0.985 | +0.328 | +0.950 | +0.985 | +0.985 | +0.334 | +0.928 | +0.935 | +0.975 | +0.973 | +0.927 | +0.983 | +0.832 | +0.740 | +0.696 | +0.985 |
| Label order read | +0.996 | +0.108 | +0.972 | +0.996 | +0.996 | +0.108 | +0.995 | +0.985 | +0.979 | +0.951 | +0.995 | +0.996 | +0.995 | +0.997 | +0.702 | +0.074 |
| Meaningless-variation penalty | 0.000 | 0.000 | 0.000 | −0.500 | −0.500 | −0.107 | 0.000 | −0.317 | 0.000 | −0.315 | 0.000 | −0.307 | −0.389 | 0.000 | −0.358 | −0.500 |
| Off-page penalty | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 | −0.106 | 0.000 | −0.005 | −0.001 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 |
| **Total** | **1.981** | **0.436** | **1.922** | **1.481** | **1.481** | **0.335** | **1.923** | **1.498** | **1.955** | **1.605** | **1.920** | **1.671** | **1.438** | **1.737** | **1.040** | **0.559** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart: lower y 0.000, left x 0.000
- Spokes: fr·near dist 0.000, tilt 0.000, fr·mid angle 0.000
- Slope graph: left end y 0.000, right end y 0.000
- Bars, random spacing: left x −0.500, lower y 0.000
- Bars, log spacing: left x −0.500, lower y 0.000
- Spokes, uneven bearings: tilt −0.107, lower y 0.000, left x 0.000
- Bars, slight baseline wobble: lower y 0.000, length 0.000, left x 0.000
- Bars, large baseline wobble: lower y −0.317, length 0.000, left x 0.000
- Bars, slight lean: tilt 0.000, lower end x 0.000, lower y 0.000
- Bars, strong lean: tilt −0.315, lower end x 0.000, lower y 0.000, length 0.000
- Bars, all lifted: lower y 0.000, left x 0.000
- Bars, heights off by ± 5%: length −0.307, lower y 0.000, left x 0.000
- Bars, height ∝ √value: fr·mid angle −0.389, fr·near dist 0.000, lower y 0.000
- Bars, height = value rank: lower y 0.000, length 0.000, left x 0.000
- Bars, gaps = values: left x −0.358, lower y 0.000
- Bars, x shuffled: left x −0.500, lower y 0.000
