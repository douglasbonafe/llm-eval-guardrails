# Flakiness simulation

20000 simulated builds per cell, PRNG seed 2026. Each run passes with the true rate in the column header.
"Green" = the policy lets the build through. Healthy cases are the 99% and 95% columns; 80% and 70% are regressions the gate should stop.

## Share of builds that go green

| Policy | true 99.0% | true 95.0% | true 90.0% | true 80.0% | true 70.0% | mean runs at 95% | mean runs at 70% |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 run | 99.0% | 94.9% | 89.9% | 80.3% | 70.3% | 1.0 | 1.0 |
| 1 run + 2 retries on red | 100.0% | 100.0% | 99.9% | 99.2% | 97.4% | 1.1 | 1.4 |
| best 4 of 5 | 99.8% | 97.8% | 92.0% | 73.3% | 52.6% | 5.0 | 5.0 |
| 30 runs, Wilson lower bound >= 80% | 96.4% | 55.1% | 18.5% | 1.1% | 0.1% | 30.0 | 30.0 |
| 100 runs, Wilson lower bound >= 85% | 100.0% | 94.2% | 31.8% | 0.1% | 0.0% | 100.0 | 100.0 |
| SPRT 95% vs 80%, alpha=beta=5%, cap 150 | 100.0% | 96.8% | 62.4% | 4.2% | 0.3% | 30.5 | 11.9 |

## A suite of single-run cases (closed form, no simulation)

Chance a build with N independent cases is fully green when every case passes with the same rate.

| Per-case pass rate | 10 cases | 20 cases | 50 cases |
|---|---:|---:|---:|
| 99.9% | 99.0% | 98.0% | 95.1% |
| 99.0% | 90.4% | 81.8% | 60.5% |
| 98.0% | 81.7% | 66.8% | 36.4% |
| 95.0% | 59.9% | 35.8% | 7.7% |
