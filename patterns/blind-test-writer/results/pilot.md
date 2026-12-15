# Pilot, 2026-12-15

Three modules from a fictional outdoor-gear store (refund, shipping quote, coupon), each with a written spec, a correct implementation and 7 hand-seeded bugs (21 in total). Every bug violates a rule the spec states. A human-written calibration suite (`suites/reference`) proves it: it passes on the correct code and catches all 21.

An agent wrote one Vitest file per module under three conditions. Two runs per condition and module, 18 runs total. Model: Claude Sonnet 5.5, run as Claude Code subagents with the prompts in `prompts/` and the context in `packs/`.

| Condition | What the agent saw | Tests written | Tests failing on correct code | Seeded bugs caught | Gate red on the shipped build |
|---|---|---|---|---|---|
| Blind | spec + public types | 296 | 0 | 42/42 (100%) | 6/6 module runs |
| Sighted | spec + public types + the buggy implementation | 313 | 0 | 42/42 (100%) | 6/6 |
| Code only | public types + the buggy implementation, no spec | 291 | 50 | 10/42 (24%) | 2/6 |

Counts add both runs. "Caught" means at least one test that passes on the correct implementation fails when that one bug is injected. "Shipped build" is the implementation with all 7 bugs of a module at once, which is what the sighted and code-only agents were shown.

Per run, by module (`npm run pilot` reprints this from the committed suites):

| Condition | refund | shipping | coupon |
|---|---|---|---|
| Blind r1 / r2 | 7/7, 7/7 | 7/7, 7/7 | 7/7, 7/7 |
| Sighted r1 / r2 | 7/7, 7/7 | 7/7, 7/7 | 7/7, 7/7 |
| Code only r1 / r2 | 0/7, 0/7 | 0/7, 0/7 | 5/7, 5/7 |

## What it shows

- **The spec did the work, not the blindfold.** With the spec in hand, the agent that also read the buggy code caught every bug, same as the blind one. One sighted run wrote back, unprompted, a list of 6 places where the code disagreed with the spec. In this pilot, hiding the code cost nothing and bought nothing measurable.
- **Without a spec, tests defend the bugs.** The code-only suites had 25 tests per run asserting buggy behaviour as correct. On refund and shipping they were green on the shipped build and would turn red on the day someone fixes the bug.
- **Coupon is the exception, and it is instructive.** The coupon types carry part of the spec: a field named `maxDiscountCents`, a rejection reason called `not_stackable`, a comment saying the expiry date is inclusive. The code-only agent caught the 5 bugs those names describe and missed the 2 they don't (sale items counting toward the minimum, case-insensitive codes). Intent written into the interface is a partial spec.

## Time and cost

- Agent wall-clock per run: blind 44.6 s average (max 54.7 s), sighted 43.9 s, code only 45.0 s. 18 runs, 13.4 minutes of agent time in total, run 6 at a time.
- Evaluating all suites against the correct code and the 24 variants: about 15 s on a cloud container.
- Tokens: the harness reported about 136k tokens per run. Most of that is the subagent's own scaffolding (system prompt and tool definitions), not the task, and the split between fresh and cached input was not reported. Priced at Sonnet 5.5 list ($2 input, $10 output per million) as if all of it were fresh input, that is at most $0.31 per run, $5.50 for the whole pilot.
- A direct API call would send only the prompt (3.0 to 5.3 KB) and get back the test file (13.3 KB average). Estimated at 4 bytes per token, that is about $0.035 per run before thinking tokens. This one is an estimate, not a measurement.

## Isolation

During the blind runs, the implementations, the seeded bugs, the calibration suite and the sighted prompts were encrypted on disk, so a blind agent could not read code even by mistake. Each agent was told to read only its prompt file and write only its test file. 14 runs used exactly those two tool calls. 4 used a third (one blind, three code only), and the tool log does not say which. In the blind run the code was encrypted at that point, so it could not leak. The spec files were not encrypted during the code-only runs; the results suggest none was read, since those suites missed exactly the rules the spec states. One sighted run reported writing its file with a shell heredoc instead of the file tool.

## Limits

- 21 bugs, all of them explicit spec violations written by the same person who wrote the specs. That favours any suite that has the spec. Real bugs also hide in what the spec forgot.
- Two runs per condition, one model, one day. Treat the percentages as a demonstration, not a benchmark.
- Small, pure functions. No I/O, no UI, no concurrency.
