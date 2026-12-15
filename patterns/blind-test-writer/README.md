# Blind test writer

A reference for one pattern: **an agent writes the acceptance tests from the spec, before or apart from the code, and the implementer cannot edit them.** Seeded bugs measure whether those tests catch anything.

This is the pattern only. It is the open part of a larger delivery pipeline at [SPERO Engineering](https://speroeng.com.br). The pipeline (orchestration, diff review, ephemeral environments, tuned prompts, per-domain calibration) is not here.

## The pattern in four parts

1. **The spec is the oracle.** Rules and examples written as acceptance criteria (`modules/*/spec.md`), plus the public types. Whoever owns the risk, usually QA, owns this file.
2. **A context boundary.** The test-writing agent receives a pack built by `scripts/pack-context.ts`: spec and types, nothing else. The script fails if any line of the implementation leaks into a blind pack.
3. **A lock.** Accepted tests are hashed into `acceptance.lock.json`. CI fails if a test changes without a lock update, and `CODEOWNERS.example` routes lock changes to the spec owner. The implementer, human or agent, makes the tests pass. It does not rewrite them.
4. **Proof that the tests bite.** Each module ships with seeded bugs (`mutants.json`). `scripts/evaluate.ts` runs every suite against the correct code and against each bug. A suite that does not go red on a seeded bug is not done.

## Run it

```bash
npm ci
npm run calibrate      # human reference suite: 21/21 bugs caught, 0 failures on correct code
npm test               # calibration + locked acceptance suite + lock check
npm run pilot          # reprint the pilot results from the committed agent suites
npm run pack:blind     # build what a blind agent gets, with the leak check
```

To try your own agent: build the packs, send `prompts/test-writer.md` with a pack in place of `{{CONTEXT}}` to any model, save the result as `suites/<name>/<module>.test.ts` and run `npx tsx scripts/evaluate.ts --suite <name>`.

## Pilot result

18 agent runs, Claude Sonnet 5.5, 3 modules, 21 seeded bugs. Full numbers, method and limits in [results/pilot.md](results/pilot.md).

| What the agent saw | Bugs caught | Tests asserting a bug as correct |
|---|---|---|
| Spec + types (blind) | 42/42 | 0 |
| Spec + types + the buggy code | 42/42 | 0 |
| Types + the buggy code, no spec | 10/42 | 50 |

The finding we did not expect: hiding the code changed nothing here. The spec did. Without it, the agent wrote tests that lock the bugs in.

## Layout

```
modules/<name>/spec.md       acceptance criteria (the oracle)
modules/<name>/types.ts      public interface the test writer may see
modules/<name>/impl.ts       correct implementation (never in a blind pack)
modules/<name>/mutants.json  seeded bugs, applied one at a time
prompts/                     plain test-writer prompts used in the pilot
packs/                       exactly what each agent saw
suites/reference             human calibration suite
suites/<condition>-r<n>      agent-written suites from the pilot, unedited
suites/accepted              the suite adopted and locked
scripts/                     pack, evaluate, lock
results/                     pilot write-up and raw JSON
```

Lives in [llm-eval-guardrails](https://github.com/douglasbonafe/llm-eval-guardrails) as a self-contained package: run the commands above from `patterns/blind-test-writer/`. CI: `.github/workflows/blind-test-writer.yml` at the repo root. MIT licence.
