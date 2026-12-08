# Slice 4: specific error text and one worked example per action kind (I4)

- Batch 2. First Batch 2 slice, after slice 3 (the Batch 1 tip) is committed. Runs alone.
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions`.
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` sections 1, 3 and 8 (R2, R3). PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC15, AC16.
- One commit. No Co-Authored-By or Claude lines.
- **From this slice on the agent fingerprint changes. `npm run bench` (offline) will report all 27 tasks stale and exit 3. That is expected. Do not re-record and do not run a live bench.** Unit and fixture tests are the only checks.

- **Expected red until T4, and only this:** `tests/bench.test.ts` "the offline runner, end to end on recorded answers" (line ~161) replays the real committed cassettes, so it fails once the fingerprint changes. Do not edit or skip it; T4's re-record turns it green. Every other test must pass. The slice report lists every failing test by name; any failing test other than that one case blocks the slice.
- **Smoke test while replay is red:** run `npm run bench -- --null` (no cassette, no key) and diff its per-task outcomes against the slice 3 gate's null results file (its path is in the slice 3 report):
  `node -e 'const f=(p)=>JSON.parse(require("fs").readFileSync(p,"utf8")).tasks.filter(t=>t.ran).map(t=>t.id+" "+t.repeats.map(r=>r.outcome).join(",")).join("\n"); console.log(f(process.argv[1])===f(process.argv[2])?"same":"DIFFERENT\n"+f(process.argv[1])+"\n--\n"+f(process.argv[2]))' <slice-3-null-file> <this-null-file>`
  Any change in a task's outcome is explained in the slice report. `pairs` must stay 0/18 with 0 false passes.

## Goal

When the model's reply is invalid or its target cannot be resolved, the next prompt says exactly what was wrong and what is allowed. The prompt shows exactly one generic worked example for each action kind the active skill lists. This slice also creates the example table that slices 5 and 6 extend.

## Acceptance criteria owned

AC15 (a) to (d), AC16.

## Files you may touch

- `src/agent/actions.ts` (fingerprinted): add `export const actionExample: Record<ActionKind, AgentAction>`, one generic example per kind, next to `actionHelp`. Update the "To add a kind" comment to name it.
- `src/agent/loop.ts` (fingerprinted):
  - After the "Return one JSON object with action ..." line (loop.ts:345), add one line `"Examples: " + <one JSON per kind in [...skill.tools, "ask"], in actionKinds order>`. Skip this line when `handler.explores` (the explore skill keeps its own ref-style examples; see R3).
  - The invalid-reply feedback (loop.ts:393-397), see below.
  - The not-found feedback (loop.ts:471), see below.
- `src/agent/guards.ts` (fingerprinted): `noUniqueTarget` only, if you change its text there.
- `skills/general/SKILL.md`, `skills/fill-form/SKILL.md`, `skills/upload-file/SKILL.md` (fingerprinted): remove the inline `{"action": ...}` examples so the generated line is the only example per kind. Conditions (accepted deviation 5):
  - Each rule keeps its meaning and its `(Backed by: ...)` / `(No deterministic check.)` label.
  - "Never put a value in fill" stays, in both general and fill-form.
  - Guidance that lived only inside an example stays in words. The upload-file scroll rule (SKILL.md:25) still says to scroll with the heading's exact name, for example "scroll to it with scroll and the heading's exact name".
  - The general skill's pick rule uses "Select State" (a fixture name): drop that example; keep "use pick with the exact text of its label or placeholder".
- New tests `tests/agentErrorText.test.ts`, `tests/agentExamples.test.ts`.

## Feedback text (AC15)

- (a) Unlisted kind, or a kind that is not an action at all (zod "Invalid discriminator value" on `action`, when `action` is a string): `action: <kind> is not available for this task. Allowed: <tools + ask, comma separated>.`
- (b) Schema error on a listed kind: name each failing field path (as today) and add `Expected: <actionHelp[kind]>, for example <JSON of actionExample[kind]>.` Same source as the prompt's action list. Keep the 240-char cap on the issue part only, not on the expected shape.
- (c) Not found (`total === 0`): keep the existing prefix `No unique visible <role> named "<name>".` (tests/formFillTrial.test.ts:329 reads it) and add `No control on this screen has role <role> and name "<name>". Use a role and name written in the tree.` A control that exists but is not unique-visible keeps today's text.
- (d) Ambiguous: today's `N controls are named "X". Repeat the action with nth ...` already meets it. Add the test; do not reword it.
- Keep the sentence `The model returned three invalid actions.` in `InvalidReplies` unchanged: the bench's error classifier (slice 1) matches it.

## Example rules (AC16)

- Generic behaviour only. No value or name that appears in any fixture page or fixture task goal: not "Canada", "backpack", "Texas", "302017", "Greenleaf", "Select State", "Full name" if a fixture page has it, and so on.
- `fill`, `select`, `check`, `uncheck` never carry a value (code makes values).
- Every example parses with `agentAction`.

## Tests

`tests/agentExamples.test.ts`:
1. Every `actionExample[k]` parses with `agentAction` and has `action === k`, for every `k` in `actionKinds`.
2. Free-text values only (`name`, `label`, `shows`, `text`, `query`, `question`, `url`, `purpose`, `why`, `input`, `steps`, `options`; never `action`, `role`, `nth`, which are enum words like "button" that also occur in HTML): none matches, as a whole word or phrase and case-insensitive, the visible text or control names of any `pages[...]` page from `src/bench/pages.ts` (strip tags and scripts first), any fixture task `goal` from `src/bench/tasks.ts` (read-only imports), or the PRD list (Canada, backpack, Texas, 302017, Greenleaf).
3. Build the general skill's prompt (capture it with a stub chooser on a simple `page.setContent` form, as `tests/formFillTrial.test.ts` and `tests/generalAgent.test.ts` do): for each kind in `skillFor("general").tools` plus `ask`, `"action":"<kind>"` occurs exactly once in the prompt; for a kind not listed (for example `find`) it occurs zero times. Same check for the fill-form skill and the upload-file skill (AC16 covers every loop skill except explore).
4. The three files `skills/general/SKILL.md`, `skills/fill-form/SKILL.md`, `skills/upload-file/SKILL.md` contain no `{"action"`; general and fill-form still contain "Never put a value in fill".

`tests/agentErrorText.test.ts` (fixture page via `setContent`, stub chooser returning a scripted sequence; read the next prompt's "Result of the last proposed action:" line):
1. (a) reply `{"action":"find","text":"x"}` under general -> names `find` and lists the allowed kinds.
2. (a') reply `{"action":"teleport"}` -> same shape of message.
3. (b) reply `{"action":"click","role":"button"}` -> names `name` and contains `click (role, name)` and an example.
4. (c) reply click on a role+name not on the page -> contains the role, the name and "No control on this screen".
5. (d) two buttons with the same name -> contains "2 controls are named" and "nth".

Also run, one at a time: `tests/agentSkills.test.ts`, `tests/agentGuards.test.ts`, `tests/formFillTrial.test.ts`, `tests/formFillReview.test.ts`, `tests/generalAgent.test.ts`, `tests/agentReplay.test.ts`, `tests/livePdfTrial.test.ts`, and any test `grep -rl` finds for a sentence you changed. Explore shares `fillFormHandler` and the loop, so also run, one at a time: `tests/exploreCases.test.ts`, `tests/exploreRevealed.test.ts`, `tests/exploreRewrite.test.ts`, `tests/agentWander.test.ts`, `tests/agentWanderG1.test.ts`. `npm run typecheck`.

## Must NOT

- Change the explore skill's files (`skills/explore/SKILL.md`, `src/agent/skills/explore.ts`) or `src/explore/**`, or give explore the generated example line. Note: the new loop feedback text (AC15) does reach explore, because explore runs in the same loop; that is intended, and the explore tests above guard it.
- Add or remove an action kind (slices 5 and 6 add kinds; the audit decides removals).
- Touch `src/bench/**` (except read-only imports in tests), the fixtures, twins, checks or cassettes.
- Re-record, run a live bench, or weaken any existing test.
- Add site-specific or fixture-specific words anywhere in `src/agent/**` or `skills/**`.
