# Bars against the slope graph and the flopped bars

_Generated 2026-12-22 from commit 72cfca7 by `npm run cases`. Scores are from the theory as it stood then._

How do the slope graph and the flopped bars compare with the bar chart, on values that bunch together (log-spread) and on well-spaced values, with and without meaningless variation and extra-matches credit?

## The figures

**Bar chart (Log-spread data).** Log-spread data (small values bunch together).

![Bar chart](rivals-bars-log.svg)

**Slope graph (Log-spread data).** Log-spread data. Left end at the label’s rank, right end at the value.

![Slope graph](rivals-slope-log.svg)

**Flopped bars (Log-spread data).** Log-spread data. Horizontal bars: length = label order, height = value. Close values put bars on top of each other.

![Flopped bars](rivals-flopped-log.svg)

**Bar chart (Well-spaced data).** Well-spaced data (no two values closer than 5% of the range).

![Bar chart](rivals-bars-spaced.svg)

**Slope graph (Well-spaced data).** Well-spaced data.

![Slope graph](rivals-slope-spaced.svg)

**Flopped bars (Well-spaced data).** Well-spaced data: the bars no longer cover each other.

![Flopped bars](rivals-flopped-spaced.svg)

Drawn on dataset 1. Every figure is a recipe, so it is redrawn the same way on every dataset.

## Scores

| Figure | Neutral: dataset 1 | Neutral + meaningless variation: dataset 1 | Neutral + extra matches: dataset 1 | Both: dataset 1 | Neutral: mean of 100 | Neutral + meaningless variation: mean of 100 | Neutral + extra matches: mean of 100 | Both: mean of 100 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Bar chart | 1.981 | 1.981 | 1.729 | 1.729 | 1.964 ± 0.002 | 1.964 ± 0.002 | 1.712 ± 0.003 | 1.712 ± 0.003 |
| Slope graph | 1.922 | 1.922 | 1.497 | 1.497 | 1.930 ± 0.004 | 1.930 ± 0.004 | 1.508 ± 0.007 | 1.508 ± 0.007 |
| Flopped bars | 1.261 | 1.261 | 1.038 | 1.038 | 1.229 ± 0.051 | 1.229 ± 0.051 | 1.025 ± 0.046 | 1.025 ± 0.046 |
| Bar chart | 1.957 | 1.957 | 1.710 | 1.710 | 1.961 ± 0.001 | 1.961 ± 0.001 | 1.713 ± 0.002 | 1.713 ± 0.002 |
| Slope graph | 1.930 | 1.930 | 1.464 | 1.464 | 1.927 ± 0.002 | 1.927 ± 0.002 | 1.470 ± 0.003 | 1.470 ± 0.003 |
| Flopped bars | 1.928 | 1.928 | 1.676 | 1.676 | 1.945 ± 0.001 | 1.945 ± 0.001 | 1.687 ± 0.002 | 1.687 ± 0.002 |

± is the 95% interval of the mean over the datasets.

## Where each score comes from

### Neutral

Faithfulness only: the best reading per relation, graded on order, differences and proportions. No bonuses, no style penalties; ink must stay on the page.

| Term | Bar chart | Slope graph | Flopped bars | Bar chart | Slope graph | Flopped bars |
|---|---:|---:|---:|---:|---:|---:|
| Values read | +0.985 | +0.950 | +0.639 | +0.965 | +0.967 | +0.976 |
| Label order read | +0.996 | +0.972 | +0.622 | +0.992 | +0.963 | +0.952 |
| **Total** | **1.981** | **1.922** | **1.261** | **1.957** | **1.930** | **1.928** |

### Neutral + meaningless variation

Neutral, plus only the penalty for meaningless variation: any reading that varies visibly without tracking the data costs.

| Term | Bar chart | Slope graph | Flopped bars | Bar chart | Slope graph | Flopped bars |
|---|---:|---:|---:|---:|---:|---:|
| Values read | +0.985 | +0.950 | +0.639 | +0.965 | +0.967 | +0.976 |
| Label order read | +0.996 | +0.972 | +0.622 | +0.992 | +0.963 | +0.952 |
| **Total** | **1.981** | **1.922** | **1.261** | **1.957** | **1.930** | **1.928** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart: lower y 0.000, left x 0.000
- Slope graph: left end y 0.000, right end y 0.000
- Flopped bars: left x 0.000, lower y 0.000, length 0.000
- Bar chart: lower y 0.000, length 0.000, left x 0.000
- Slope graph: left end y 0.000, right end y 0.000
- Flopped bars: left x 0.000, length 0.000

### Neutral + extra matches

Neutral, plus only redundancy credit: each relation averages over every reading, the best counting most, so each further reading that also carries it adds. Full marks would need every reading to carry it, so scores sit lower; compare them only within this row.

| Term | Bar chart | Slope graph | Flopped bars | Bar chart | Slope graph | Flopped bars |
|---|---:|---:|---:|---:|---:|---:|
| Values read | +0.847 | +0.722 | +0.542 | +0.828 | +0.686 | +0.863 |
| Label order read | +0.881 | +0.775 | +0.496 | +0.883 | +0.778 | +0.813 |
| **Total** | **1.729** | **1.497** | **1.038** | **1.710** | **1.464** | **1.676** |

### Both

Neutral with both the meaningless-variation penalty and extra-matches credit.

| Term | Bar chart | Slope graph | Flopped bars | Bar chart | Slope graph | Flopped bars |
|---|---:|---:|---:|---:|---:|---:|
| Values read | +0.847 | +0.722 | +0.542 | +0.828 | +0.686 | +0.863 |
| Label order read | +0.881 | +0.775 | +0.496 | +0.883 | +0.778 | +0.813 |
| **Total** | **1.729** | **1.497** | **1.038** | **1.710** | **1.464** | **1.676** |

What the meaningless-variation penalty charges (the four costliest readings):

- Bar chart: lower y 0.000, left x 0.000
- Slope graph: left end y 0.000, right end y 0.000
- Flopped bars: left x 0.000, lower y 0.000, length 0.000
- Bar chart: lower y 0.000, length 0.000, left x 0.000
- Slope graph: left end y 0.000, right end y 0.000
- Flopped bars: left x 0.000, length 0.000

## Analysis

_Written 2026-12-22, about the numbers as they were then._

### The trend

Bars come first everywhere. On log-spread data: bars > slope graph > flopped bars under every setup. On well-spaced data the flopped bars move up to second: bars > flopped bars > slope graph.

Meaningless variation changes nothing here: none of the three charts has visible variation its data don’t fix, so its rows equal the rows without it.

Extra matches widens the slope graph’s gap (0.03 → 0.20 on log-spread data) and leaves the flopped bars’ gap on well-spaced data small (0.02 → 0.03).

### Why

Slope graph: close behind bars when only the best reading counts (0.03, mostly the label order read slightly less well). With extra matches on it trails by about 0.2, because fewer of its other readings also carry the data than a bar chart’s do.

Flopped bars (horizontal bars, length = label order, height = value): on log-spread data the small values bunch together, the bars land on top of each other and hide, so both relations read poorly. On well-spaced data nothing hides and they trail bars by only 0.02–0.03.
