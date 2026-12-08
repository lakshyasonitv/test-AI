# R3 — GPT-5-mini vs GPT-4.1-mini for explore

Date: 2026-12-05. Code: discovery/sprint1 at 3a76d01, the same for both arms. Harness: the bench `explore-greenleaf` and `explore-northwind` tasks, live, with the default 15-minute budget, 2 runs per model per site. The two arms ran at the same time, so both saw the same machine load. Each model is on its own Azure deployment.

**How the model was switched:** `swap-lite.mjs` is preloaded into the process. It sets `AZURE_OPENAI_DEPLOYMENT` to the lite deployment and `AZURE_OPENAI_REASONING_EFFORT=none` (the opt-in from 28ec56f). No `.env` or Azure setting was changed.

## Results

| Site | Model | Run | Screens | Transitions | Duplicates | Calls | Tokens | Time |
|---|---|---|---|---|---|---|---|---|
| Greenleaf | gpt-5-mini | 1 | 13/13 | 15/18 | 0 | 10 | 23.3k | 219 s |
| Greenleaf | gpt-5-mini | 2 | 13/13 | 15/18 | 0 | 11 | 25.3k | 221 s |
| Greenleaf | gpt-4.1-mini | 1 | 13/13 | 15/18 | 0 | 14 | 25.1k | 197 s |
| Greenleaf | gpt-4.1-mini | 2 | 13/13 | 15/18 | 0 | 17 | 30.9k | 211 s |
| Northwind (held out) | gpt-5-mini | 1 | 13/14 | 13/16 | 1 | 11 | 22.6k | 186 s |
| Northwind (held out) | gpt-5-mini | 2 | 13/14 | 13/16 | 1 | 11 | 21.4k | 173 s |
| Northwind (held out) | gpt-4.1-mini | 1 | 13/14 | 13/16 | 1 | 14 | 22.9k | 162 s |
| Northwind (held out) | gpt-4.1-mini | 2 | 13/14 | 13/16 | 1 | 14 | 23.0k | 160 s |

In every run, the hard paths (nested, menu-only, same-URL) and the traps scored the same for both models.

## Cost per explore run (estimate)

| | gpt-5-mini | gpt-4.1-mini |
|---|---|---|
| Price per 1M tokens (in / out) | $0.25 / $2.00 | $0.40 / $1.60 |
| Greenleaf | ~1.4–1.5¢ | ~1.1–1.3¢ |
| Northwind | ~1.1–1.3¢ | ~0.95¢ |

- **How the cost was estimated:** the logs give only total tokens. Input was estimated as saved prompt characters ÷ 4. For gpt-4.1-mini that estimate is within 1% of the total, so output is tiny. For gpt-5-mini, about 3–5k tokens per run are output, mostly reasoning at "low" effort, billed at $2/M.
- **Price sources:** OpenAI list prices: [OpenAI pricing](https://openai.com/api/pricing/), [GPT-5 mini model page](https://developers.openai.com/api/docs/models/gpt-5-mini). The Azure page rendered no prices; check [Azure OpenAI pricing](https://azure.microsoft.com/en-us/pricing/details/azure-openai/) for your region and agreement.

## Findings

1. **Map quality is identical.** Both models hit the same ceiling on both fixtures. These fixtures can't separate them; a larger or messier site might.
2. **gpt-5-mini needs about 30% fewer model calls:** 10.5 vs 15.5 on Greenleaf, and 11 vs 14 on Northwind. It also uses fewer input tokens. Fewer turns matters on big sites where the turn or call budget runs out first.
3. **gpt-4.1-mini is about 20% cheaper per run and about 10% faster in wall time,** because it has no reasoning step. The saving is about 0.2–0.3¢ per explore run.
4. **gpt-4.1-mini is legacy:** TECH_DEBT TD-93 in this repo, and OpenAI lists it as discontinued for new use. Switching to it would build on a model being retired.

## Recommendation

Stay on gpt-5-mini. The quality is the same, it takes fewer turns, and the cost difference is a fraction of a cent per run.

**Correction (2026-12-05):** an earlier draft suggested trying reasoning effort "minimal". That was already tested and rejected on 2026-12-04 (project-brain/02-decisions.md, "Routine turns use 'low' effort, not 'minimal'"). In the live bisect, "minimal" made the model re-click dead buttons until it got stuck: 11/22 matched against 18/22 with "low". Keep "low".

## Limits

- 2 runs per cell, on two small fixture sites.
- Phase 2 (resume with the test card) was broken in the bench path during R3, a harness bug that affected both arms equally, so finishing a blocked branch was not compared. The cause: a same-URL screen can't be reached once the cart is empty, and the resume never tried setup plus the full path. It's fixed in e6401ac, and the bench now fails a phase 2 that does nothing (106d106).
- Raw logs: r3-gpt5mini-{1,2}.log and r3-gpt41mini-{1,2}.log in this folder.
