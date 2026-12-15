# Online monitoring benchmark

Traffic 1000 answers/hour, normal failure rate 4%, false-alarm budget about 1 per 30 days per monitor, 1000 runs per row, seed 20261215. Delays are from the moment quality changes. "Extra bad answers" = answers served between the change and the median alert, times the excess failure rate.

| Scenario | Monitor | Sample | Evals/day | False alarms / 30 d | Median delay (h) | p90 delay (h) | Missed in 14 d | Extra bad answers (median) |
|---|---|---|---|---|---|---|---|---|
| A: all answers 4% -> 8% | Hourly rate > 8% (uncalibrated) | 5% | 1200 | 35.52 | 2 | 6 | 0% | 80 |
| A: all answers 4% -> 8% | Hourly rate, calibrated (> 7 of 50) | 5% | 1200 | 0.57 | 15 | 50 | 0% | 600 |
| A: all answers 4% -> 8% | Rolling 500 evals, calibrated | 5% | 1200 | 0.63 | 6.9 | 10.4 | 0% | 276 |
| A: all answers 4% -> 8% | Bernoulli CUSUM, calibrated | 5% | 1200 | 0.95 | 5.2 | 10.3 | 0% | 208 |
| B: 1 of 10 segments 4% -> 30% | Global CUSUM only | 5% | 1200 | 1 | 9.6 | 22.6 | 0% | 249 |
| B: 1 of 10 segments 4% -> 30% | Global + 10 per-segment CUSUMs | 5% | 1200 | 1.03 | 6 | 9.7 | 0% | 156 |
| C: sample-rate sweep, all answers 4% -> 8% | Bernoulli CUSUM, calibrated | 1% | 240 | 1.02 | 17.5 | 38.9 | 0% | 700 |
| C: sample-rate sweep, all answers 4% -> 8% | Bernoulli CUSUM, calibrated | 2% | 480 | 0.9 | 10.5 | 21.8 | 0% | 418 |
| C: sample-rate sweep, all answers 4% -> 8% | Bernoulli CUSUM, calibrated | 5% | 1200 | 1.23 | 4.9 | 10.6 | 0% | 197 |
| C: sample-rate sweep, all answers 4% -> 8% | Bernoulli CUSUM, calibrated | 10% | 2400 | 1.08 | 2.9 | 6.1 | 0% | 116 |
| C: sample-rate sweep, all answers 4% -> 8% | Bernoulli CUSUM, calibrated | 20% | 4800 | 0.82 | 1.7 | 3.2 | 0% | 67 |

Calibrated thresholds: hourlyCalibratedMaxFailures=7, cusumH=5.947, rollingWindowMaxFailures=34, hourlyMaxFailures=4, cusumHGlobalInSegmentedMonitor=8.367, cusumHPerSegment=5.989, cusumH@0.01=4.354, cusumH@0.02=5.023, cusumH@0.05=5.741, cusumH@0.1=6.555, cusumH@0.2=7.401
