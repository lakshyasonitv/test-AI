# Agentic IR: the model looks things up before it writes a case's steps (AGENTIC_IR_ENABLED, D-89)

*2026-12-08 · branch `vaibhav/intelligent-edison-l6061z` · **not merged**: the test plan below must pass first.
Off by default; with the flag off nothing changes.*

## In one paragraph

Today the step-writing stage (`toIR`) shows the model one page and asks for every step at once. If it names a
button that is not there, grounding rejects the answer and the model starts again, blind, up to 4 times. With
`AGENTIC_IR_ENABLED=true`, a case's **first attempt** becomes a short conversation: the model may list the
pages discovery found, list a page's controls, search every page for a control, and pre-check a draft, then
submit. What it submits goes through exactly the same checks as today. Five hard limits stop the
conversation, and any stop falls back to today's single call, so it can never end up worse than today.

## In plain words, with the trade-offs

| Better | Worse |
|---|---|
| Fewer invented buttons, so fewer rejected attempts | More AI calls per case: each question is one call |
| Can see other pages, not only the entry page | More tokens for the step-writing stage, likely 1.5–3× |
| Fixes a mistake inside the conversation, from the exact reason | A new path to test before it is trusted |
| Same strict checks on the final answer | Slower per case (a few extra calls) |

Whether it is worth it is a measurement, not an opinion; that is what the test plan is for.

## How one case runs

```
attempt 1, flag on:
  turn 1  model: {"action":"find_element","query":"Sign In"}     code: 'button "Sign In" on /login'
  turn 2  model: {"action":"list_elements","page":"/checkout"}  code: the page's controls
  turn 3  model: {"action":"check_ir","ir":{…}}                 code: "step 4: no button named Pay"
  turn 4  model: {"action":"submit","ir":{…}}                   → the normal checks run on it, as today
  (any limit hit, unreadable replies, or an error → attempt 1 makes the normal single call instead)
attempts 2–4: unchanged (single calls with the rejection reason), as today
```

| Tool | What it returns | Reads |
|---|---|---|
| `list_pages` | Every discovered page: URL, title, number of controls | AppModel |
| `list_elements` | One page's controls (role, name, hidden/disabled, section), optional word filter, max 60 | AppModel |
| `find_element` | The 10 closest controls across all pages for some words, optional role | AppModel |
| `check_ir` | Problems a draft would be rejected for: schema, grounding, missing actions | Existing checks |
| `submit` | Ends the conversation; the IR enters the normal attempt loop | — |

No tool opens a browser or the network, and none returns a field value or a hidden input.

## The limits: why it cannot loop forever

| Stop | Setting | Default | Hard range |
|---|---|---|---|
| Turns per case (the last turn must submit) | `AGENTIC_IR_MAX_TURNS` | 6 | 1–12 |
| Tokens per case | `AGENTIC_IR_MAX_TOKENS` | 60,000 | 5,000–300,000 |
| Time per case | `AGENTIC_IR_TIMEOUT_MS` | 90,000 ms | 10 s–10 min |
| Same question asked a 3rd time | fixed | — | — |
| 2 unreadable replies in a row | fixed | — | — |
| Run-wide call ceiling, checked before every turn | `MAX_LLM_CALLS_PER_RUN` | 60 | existing |
| One tool result shown back | fixed | 4,000 characters | — |

The time limit is checked before each turn; a single call already under way is bounded by the existing
per-call timeout (`LLM_TIMEOUT_MS`), so the worst overrun is one call. Each stop is enough on its own, and each has its own test. Values outside the hard range are clamped, so a
typo cannot lift a ceiling. The flag itself is in the boot guard: `AGENTIC_IR_ENABLED=True` refuses to start
instead of silently reading as off.

## What changed

| File | Change |
|---|---|
| `src/stages/agenticIr.ts` | New: the flag, limits, action parser, three read-only tools, `AgentGuard` (every stop), `runIrAgent` |
| `src/stages/ir.ts` | Attempt 1 asks the agent first when the flag is on; `agentic-ir:1` in the cache key when on |
| `src/server/index.ts` | `AGENTIC_IR_ENABLED` registered in `BOOLEAN_ENV_FLAGS` |
| `tests/agenticIr.test.ts` | 22 tests: limits, parser, tools, each guard stop, each loop outcome |
| `tests/agenticIrToIR.test.ts` | 5 tests through the real `toIR`: submit used, turn cap, garbage replies, rejected IR retried, flag off |
| `DECISIONS.md` D-89, `TECH_DEBT.md` TD-205, `README.md`, `.env.example`, `ARCHITECTURE.md` | Docs |

## Why it was built this way

- **First attempt only.** Retries already carry the exact rejection reason; a conversation on every retry
  multiplies cost before we know it helps. Measure, then widen.
- **JSON actions, not native tool calling.** One protocol through the one `llm()` entry point works on all
  three providers (Gemini, Azure, Claude) and is pinned by pure tests; native tools would need three
  formats and three sets of tests.
- **The model proposes, the code decides.** `check_ir` is advice; the submitted IR still goes through every
  check in the attempt loop (D-27).
- **Separate cache entries.** Otherwise a flag-on run could be served a flag-off IR, and an A/B would
  measure the cache.
- **Separate accounting.** Turns are recorded under stage `ir_agent`, once. While building this we found
  that the existing `ir` stage is counted twice (TD-205); the agent does not copy that.

## Verification so far (free, no AI spend)

- `npx tsc --noEmit`: clean.
- New tests: 27 of 27 pass; the flag test (`booleanEnvFlags`) passes with the new flag.
- Full suite on this branch (main `17685a9` + this change): **3,388 passed, 1 failed, 23 skipped, 256 files**.
  The one failure, `safeClickBrowser`, needs the internet and passes in CI.
- No real model has been called yet. Everything below that costs money is the test plan.

## Test plan before this moves forward

Work on this branch. Do not merge until every step's pass criteria hold. Steps 1–2 are free; 3–5 spend AI money.

### Step 1 — Offline checks (free, about 10 minutes)

```bash
git checkout vaibhav/intelligent-edison-l6061z && npm ci --ignore-scripts
npx tsc --noEmit
npx vitest run tests/agenticIr.test.ts tests/agenticIrToIR.test.ts tests/booleanEnvFlags.test.ts
npx vitest run
```

Pass: tsc clean; the 3 files green; the full suite shows no failure beyond the known `safeClickBrowser`.

### Step 2 — Flag off is unchanged (free)

1. Run the server with the flag unset: `npm run serve`.
2. Run any saved case twice with `EXTENDED_LOGGING=true`.
3. Confirm the logs contain no `[ir-agent]` line, and `runs/<id>/08-llm-usage.json` has no `ir_agent` stage.

Pass: no `ir_agent` anywhere, and the same number of `ir` calls as on `main` for the same case.

### Step 3 — Live A/B on five NEW sites (costs AI; budget about $3–8)

The comparison is scripted, so every run is fair and every number comes from the run's own files:

```bash
# needs an AI provider in .env (production uses LLM_PROVIDER=azure + AZURE_OPENAI_*), and network access to the sites
node --env-file-if-exists=.env --import tsx scripts/agenticAb.ts --yes --repeats 2
# subset:  --sites practicetestautomation,orangehrm      output: ab-results/<stamp>/REPORT.md + results.json
```

Sites: public practice sites built for automation, none of them a sample this project was tuned on (SauceDemo,
Demoblaze and the Salesforce site are deliberately excluded):

| Site | Page | What the prompt asks for |
|---|---|---|
| practicetestautomation | `practicetestautomation.com/practice-test-login/` | Valid login, wrong username, wrong password |
| the-internet | `the-internet.herokuapp.com/login` | Valid login, invalid password, log out |
| automationexercise | `automationexercise.com/login` | Unknown-email login, signup with no name, signup start |
| orangehrm | `opensource-demo.orangehrmlive.com/…/auth/login` | Demo login, invalid password, empty fields (a single-page app) |
| parabank | `parabank.parasoft.com/parabank/register.htm` | Required fields, password mismatch, unique registration |

What the script holds equal, so only `AGENTIC_IR_ENABLED` differs: same prompt, URL and coverage; the case gate off;
its own `LLM_CACHE_VERSION` per run (no run is served another's cached plan, cases or IR); modes interleaved per site
(off, on, then on, off) so drift over time lands on both sides. It refuses to start without `--yes` and without a
configured provider.

What it records per run, from `08-llm-usage.json`, `07-suite-summary.json`, `05-result.json` and the run's log:
cases passed/failed/truncated, grounding rejections by kind, IR attempts, `ir` tokens (raw and halved for TD-205;
`--td205-fixed` once that is fixed), `ir_agent` calls and tokens, all tokens and calls in the run, agent
submissions, stops and their reasons, the most turns any case used, and run time. `REPORT.md` holds the verdict
against the criteria below, a table per site and every run.

**Pass criteria (all), checked by the script:**
1. Pass rate, agentic ≥ traditional, on every site.
2. Grounding rejections at least 30% lower, all sites together.
3. IR-stage tokens (`ir` corrected + `ir_agent`) at most 2× traditional.
4. The agent submits in at least 80% of cases; the rest stop on a limit and fall back.
5. No case used more turns than `AGENTIC_IR_MAX_TURNS`.

**Status 2026-12-08:** not run yet. The cloud session has no AI key (the user chose not to store one there), so this
step runs wherever the key already is: the team's machine with its `.env`, one command as above. The runner's own
arithmetic is covered by `tests/agenticAb.test.ts` (9 tests on synthetic runs).

### Step 4 — Misbehaviour drills (cheap: one case each)

| Drill | Settings | Expected |
|---|---|---|
| Tiny turn budget | `AGENTIC_IR_MAX_TURNS=1` | The only turn demands a submit; a non-submit falls back; the case still completes |
| Tiny token budget | `AGENTIC_IR_MAX_TOKENS=5000` | Stops with "token limit"; falls back; the case completes |
| Run budget exhausted | `MAX_LLM_CALLS_PER_RUN=6` with 4 cases | The agent does not start once the budget is spent; the run ends with the budget message, as today |
| Typo in the flag | `AGENTIC_IR_ENABLED=True` | The server refuses to start, naming the flag |
| Each provider | `LLM_PROVIDER=azure`, then `gemini`, then `claude` | Agent replies parse on each (the protocol is plain JSON) |

### Step 5 — Decide and roll out

- All pass → open a PR into `main` with the flag **off**, then turn it on in Azure for a week
  (`az containerapp update -n testbench -g testbench-rg --set-env-vars AGENTIC_IR_ENABLED=true`) and compare
  pass rates and cost per run with the week before.
- Criteria 1 or 2 fail → keep it off; record the numbers in this report and TD; the code costs nothing while off.
- Criterion 3 fails but 1–2 pass → try `AGENTIC_IR_MAX_TURNS=4` and re-run step 3 once.

## Deliberately not done

- **Live browsing tools** (open a page, click, read the screen): that is exploration, a later step with its
  own browser and page limits. Here the world is what discovery already found.
- **The agent on retries:** first attempt only, until step 3 shows it helps.
- **Native tool calling:** see "Why it was built this way".
- **The screen scope in `check_ir`:** it exists only while an attempt is validated, so the pre-check can miss
  a screen-mode rejection; the real checks still catch it.
- **TD-205** (the double count of `ir` calls) is filed, not fixed: fixing it changes every usage figure and the
  effective call ceiling, so it gets its own PR.

## How to roll back

Unset `AGENTIC_IR_ENABLED` (or set `false`) and restart. Nothing persists between runs except cache entries
under the `agentic-ir:1` key, which a flag-off run never reads.
