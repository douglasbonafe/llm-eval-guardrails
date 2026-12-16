# Flaky by nature: experiments

Two kinds of numbers live here, kept apart on purpose.

## Simulation (no model)

`npm run flaky:simulate` regenerates [`results/simulation.md`](results/simulation.md): how common CI policies (one run, retry on red, best 4 of 5, fixed N with a Wilson bound, SPRT) behave against cases with a known true pass rate. It is seeded, and CI fails if the committed table stops matching, so any number quoted from it can be reproduced.

## A real model

```bash
# Any OpenAI-compatible server, e.g. Ollama on this machine:
npm run flaky:record -- --provider openai --base-url http://localhost:11434/v1 --model qwen2.5:3b --runs 30
# Anthropic (current Claude models reject temperature and have no seed, so one config only):
ANTHROPIC_API_KEY=... npm run flaky:record -- --provider anthropic --model claude-haiku-5-5 --runs 30

npm run flaky:analyze -- experiments/flakiness/results/<label>.json --out experiments/flakiness/results/<label>.md
```

`run-live.ts` only records: 8 cases from `datasets/` with deterministic assertions, every combination of `--temps` (default `0,0.7,1`) and `--seeds` (default `none,fixed`), `--runs` calls each. `analyze.ts` grades the recording with each case's own assertions and reports, per cell, the distinct outputs, the share identical to run 1 (what a snapshot test sees), the pass rate with a 95% Wilson interval, the three-way verdict, and which assertion failed.

Recordings are committed as raw JSON so the analysis can be re-run and checked. No recording in this folder is hand-written.
