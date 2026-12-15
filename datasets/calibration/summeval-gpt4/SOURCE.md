# SummEval human ratings vs GPT-4 judge verdicts

Real labels and real judge outputs, used by `npm run eval:judge`, the `calibrate` command tests and `docs/judge-calibration-summeval.md`.

## What each line is

One summary of a CNN/DailyMail news article, graded on one dimension:

```json
{"id":"<doc_id>#<system_id>","group":"<doc_id>","human":4.3333,"judge":[4,4,3,null,...],"length":63}
```

- `human`: mean of the three expert ratings from SummEval, 1-5.
- `judge`: the 20 GPT-4 replies the G-Eval authors sampled for that summary, parsed to an integer 1-5. `null` is a reply that did not start with a 1-5 integer (for example `"2.5"` or `"Possible score: ..."`).
- `group`: the source article. 100 articles x 16 summarization systems = 1,600 lines per file.
- `length`: words in the summary.

Files: `coherence.jsonl`, `consistency.jsonl` (factual consistency with the article), `relevance.jsonl`. Fluency is not included: G-Eval asked GPT-4 for a 1-3 fluency score, humans rated it 1-5, so the two cannot be compared directly.

No article or summary text is copied here.

## Where it comes from

- Human ratings: SummEval. Fabbri, Kryściński, McCann, Xiong, Socher, Radev. "SummEval: Re-evaluating Summarization Evaluation." TACL 9 (2021). https://github.com/Yale-LILY/SummEval (MIT).
- Judge verdicts: G-Eval. Liu, Iter, Xu, Wang, Xu, Zhu. "G-Eval: NLG Evaluation using GPT-4 with Better Human Alignment." EMNLP 2023. https://github.com/nlpyang/geval (MIT), commit `6f84404ce4503d2ba0cde0293c5d402ecf2976a8`, files `results/gpt4_{coh,con,rel}_detailed.json`.

G-Eval sampled GPT-4 with `n=20`, `temperature=2`, `top_p=1`, `max_tokens=5`, so the single-sample noise measured here is higher than a judge called at temperature 0 would show. The averaged rows in the report (3, 5, 20 samples) show what that noise costs.

sha256 of the upstream files used:

```
bec62a6a8408b7f0c7a55a665d8c9a44b97eecf671bf0b4319284b192d218508  results/gpt4_coh_detailed.json
e09609ab249fc6aa2e4f11b7c16d7531b7036b163c8251e54a04ce4c3efa76ed  results/gpt4_con_detailed.json
c222933ff5ba552bb9ec3d2b495022a89b8019cf246710988a4e49804d47585a  results/gpt4_rel_detailed.json
```

## Rebuild

```bash
git clone https://github.com/nlpyang/geval /tmp/geval
git -C /tmp/geval checkout 6f84404ce4503d2ba0cde0293c5d402ecf2976a8
npx tsx scripts/build-summeval-calibration.ts /tmp/geval
git diff --stat datasets/calibration   # expect no change
```
