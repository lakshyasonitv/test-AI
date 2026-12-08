# Slice 5: repeat-click to a target, `click_until` (I5 part 1)

- Batch 2. After slice 4 is committed. Runs alone.
- Repo: `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-8`, branch `discovery/transitions`.
- Read first (these files live in wt-disc-s1, not in your worktree): `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/architecture.md` section 2.9 and risk R4. PRD `C:/Users/Lakshya Soni/Documents/testbench/wt-disc-s1/.factory/harness-r4/prd.md` AC17, AC18.
- One commit. No Co-Authored-By or Claude lines.
- The offline bench is stale from slice 4 on (exit 3). Expected. No re-record, no live run.

- **Expected red until T4, and only this:** `tests/bench.test.ts` "the offline runner, end to end on recorded answers" (line ~161) replays the real committed cassettes, so it fails once the fingerprint changes. Do not edit or skip it; T4's re-record turns it green. Every other test must pass. The slice report lists every failing test by name; any failing test other than that one case blocks the slice.
- **Smoke test while replay is red:** run `npm run bench -- --null` (no cassette, no key) and diff its per-task outcomes against the slice 3 gate's null results file (its path is in the slice 3 report):
  `node -e 'const f=(p)=>JSON.parse(require("fs").readFileSync(p,"utf8")).tasks.filter(t=>t.ran).map(t=>t.id+" "+t.repeats.map(r=>r.outcome).join(",")).join("\n"); console.log(f(process.argv[1])===f(process.argv[2])?"same":"DIFFERENT\n"+f(process.argv[1])+"\n--\n"+f(process.argv[2]))' <slice-3-null-file> <this-null-file>`
  Any change in a task's outcome is explained in the slice report. `pairs` must stay 0/18 with 0 false passes.

## Goal

One action names a control and the text the page should show. Code clicks it, re-reads the page after each click, and stops the moment that text shows (never one click past it), when a click changes nothing, or at a fixed cap. This removes counter overshoot without any page-specific code.

## Acceptance criteria owned

AC17. AC18's code half (the no-site-specific-code check). AC18's outcome half (basket passed 3/3, basket-dead failed 3/3) is proved at T5 by the Tester.

## Files you may touch

- `src/agent/actions.ts` (fingerprinted): schema `click_until` = `{ action, role, name, nth?, shows }` with `shows: z.string().trim().min(1).max(120)`; `actionHelp.click_until`; `actionExample.click_until` (generic, passes slice 4's example tests); add to `targetKinds`.
- `src/agent/loop.ts` (fingerprinted): handle `click_until` as a variant of the existing click branch (loop.ts:506-526) so it runs every click guard first: `purchaseGuard` (add `click_until` to the kinds at loop.ts:491), `clickRefused`, `assertLinkInOrigin`, `keepOpen`, and the `submitsForm` refusal. Constant `const clickUntilCap = 20;` in loop.ts.
- `skills/general/SKILL.md` (fingerprinted): add `click_until` to `tools`; one Act rule, generic, with a valid `(Backed by: ...)` label that `tests/agentSkills.test.ts` accepts. Suggested wording: "To change a count or step a control until the page shows a value, use click_until with that control and the exact text the page should show when done. Code clicks it until the text shows and never past it."
- New test `tests/agentClickUntil.test.ts`.

## Behaviour

1. Resolve the target exactly as click does (role, name, nth). Run the click guards once.
2. Before each click: read `page.locator("body").innerText()`, collapse whitespace, and test `shows` as a whole phrase (escaped, not preceded or followed by a word character, case-insensitive). If it shows: stop.
   - Shows before the first click: no click; `ctx.note('The page already shows "<shows>". Nothing was clicked.')`.
3. Click: `clickEffect(page, target)` before, `target.click`, then poll up to 1500 ms until `effectNow(page, container)` differs or `shows` appears. Emit one `click` event per click.
   - **After a click whose effect was seen, let the screen settle before the next `shows` check** (reuse `settlePage(page, true)` or `waitForScreenSettle` from loop.ts:160-170; no new wait helper). On a counter that updates late, the digest changes (for example to "Updating…") before the number does; checking `shows` straight away would read the old number and click past the target, which AC17 forbids.
4. A click that changed nothing: stop; `ctx.didNotResolve('Clicking "<name>" changed nothing, so it stopped after <n> click(s).')`.
5. At `clickUntilCap` clicks without the text: stop; `ctx.didNotResolve('Clicked "<name>" <cap> times and the page does not show "<shows>".')`.
6. When the text showed: `ctx.feedback = 'Clicked "<name>" <n> time(s); the page shows "<shows>".'`.
7. When at least one click changed the page, the loop's usual `state.actions.push("Clicked " + name)` runs (loop.ts:546), so the general skill counts it as the agent's own action for its proof. Do not set `pending` for `click_until` (it judged its own clicks).
8. `ClickRepeats.before(key)` is called once before the first click, as for click.

## Tests (tests/agentClickUntil.test.ts)

Use your own `page.setContent` pages with generic words (for example a "Tickets: 0" counter and a "+" button). Do not import or copy the bench basket page.
1. Target reached: counter starts at 0, `shows: "Tickets: 4"` -> exactly 4 clicks, the counter reads 4 (not 5), 4 click events.
2. Already showing: counter at 4 -> 0 clicks, note says so.
3. Dead control (no handler) -> 1 click, stops, feedback contains "changed nothing".
4. Cap: `shows` never appears -> exactly 20 clicks, feedback names the cap.
5. A "+"-like control inside a form whose button submits the form -> refused like a click on a submit button (no click).
6. `click_until` is refused as an unlisted kind for a skill that does not list it (for example fill-form).
7. Late counter: each click first shows "Updating…" and then the new number about 300 ms later (`setTimeout`). `shows: "Tickets: 4"` -> still exactly 4 clicks and the counter reads 4.

Also run, one at a time: `tests/agentExamples.test.ts`, `tests/agentErrorText.test.ts`, `tests/agentSkills.test.ts`, `tests/agentGuards.test.ts`, `tests/generalAgent.test.ts`, `tests/formFillTrial.test.ts`, `tests/agentReplay.test.ts`. `npm run typecheck`.

AC18 code check, paste its output (must be empty): `git diff 6401d8e -- src/agent skills | grep '^+' | grep -iE "basket|[0-9] items"`.

## Must NOT

- Name the basket page, its labels, "items" counts or any fixture text in code, prompts, examples or rules.
- Add `click_until` to the explore or fill-form skills.
- Make the cap or poll time configurable.
- Change plain `click` behaviour.
- Touch `src/bench/**`, fixtures, twins, checks or cassettes. Re-record or run live.
