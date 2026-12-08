# G2 Tech Lead review: Sprint 4 slice 3 (action cache), round 1

Branch `sprint4/slice3` at ae1f4a1, diff `d814afc..sprint4/slice3` (read with `-w --color-moved`). `npx tsc --noEmit` is clean. `general.ts` has zero diff.

## What is fine
- **`actOn`** is a true move. Every check is in the same order, and the only new things are the `"return"`/`"continue"`/`"next"` results and the `observed` parameter, which `handler.act` needs. Code fills call it, so there is no reduced copy of any check.
- **The `let pending = null as … | null` cast (loop.ts:253):** this is needed. TypeScript narrows `let x: T | null = null` to `null` and does not see the assignment inside the `actOn` closure, so `pending.container` at :428 would not compile. The comment says why. Accept.
- **`void replanNext;` (loop.ts:436):** `noUnusedLocals` is on, and `replanNext` is slice 2's seam (written, read in a later commit). `here` is now read, so it was rightly dropped from the line. Accept.
- **`task.turns++` on a pause in `codeFills` (loop.ts:402):** this is needed. `needPlan` keys on `task.turns === 0`, so without the increment, a pause right after the turn-0 plan would force a second plan on resume. It matches `ctx.purchase` and `ask`. Accept, but see item 3: nothing tests it yet.
- **The sign-in/SMS wall check before each code fill (loop.ts:403):** kept, and covered by the G1 test.
- **The reuse path:** the uniqueness checks in `reuse` step 3, in `codeFill` and in `actOn` are all spec-mandated, and each one does something different (drop the memory, skip to the next field, refuse with feedback). `count() === 1` before `evaluate` in `reuse` (fillForm.ts:380) avoids a full locator timeout on a missing field. Nothing in the reuse path is redundant.
- **The `formFillTrial.test.ts` early-submit assertion** was moved, not dropped. The same string is asserted in `agentCache.test.ts:99`, on a fixture where the early submit can still happen. Accept.
- **Never a value in memory:** `{ role, name, purpose, kind }` only, on `run.form`, not in `trialState()`.

## Items

1. **loop.ts:589: delete `if (res === "continue") continue;`.** It is the last statement in the loop body. After the extraction, `"next"`'s work (the step line, the `identity` reset) runs inside `actOn`, so `"continue"` and `"next"` both just reach the end of the iteration. Collapse lines 587-589 to `if (await actOn(next as Extract<AgentAction, { role: string }>, observed) === "return") return;`. Behavior does not change.

2. **fillForm.ts:362: use the existing `done(p)` helper (fillForm.ts:296).** Replace `if (f.filled.includes(keyOf(p.role, p.name)) || f.skipped.includes(p.name)) continue;` with `if (done(p)) continue;`. For every kind that is not a radio, `done(p)` is exactly `filled.includes(key) || skipped.includes(name)`, and radios are dropped by the kind filter on the next line anyway. That gives one definition of "nothing left to do for this field" instead of two.

3. **agentCache.test.ts:185-198: the pause test does not reach `codeFills`.** The chooser sets `state.pauseRequested = true` before it returns the plan, so `loop.ts:487` (`if (pausedNow()) return;` right after `choose`) returns before the plan is acted on. That means `pausedNow()`, the 50 ms wait and `task.turns++` in `codeFills` (loop.ts:401-402) are never reached, and the test passes with them removed. Make the pause land between fills:
   - Set it from the event sink on the first fill: `e => { events.push(e); if (e.kind === "fill") state.pauseRequested = true; }`. Keep the plan-call pause test as is if you like, since it covers :487.
   - Assert exactly 1 `fill` event, `status === "paused"` and `run.turns === 1`. That last one is the reason for the `turns++`.
   - This adds coverage. No assertion is weakened.

4. **loop.ts:401: remove `await page.waitForTimeout(50);`.** A pause request is a server-side flag set by an HTTP handler. Each `actOn` fill already yields to the event loop many times (several Playwright round trips plus `ctx.emit`), so a request that has arrived is processed before the next `pausedNow()`. The fixed 50 ms is a guess, adds a delay before every code fill, and nothing tests it. Keep the `pausedNow()` check. If the item 3 test fails without the wait, keep the wait and cite that test in the comment instead.

5. **fillForm.ts:365 and :376: one locator helper.** `codeFill` builds `page.getByRole(p.role as "textbox", { name: p.name, exact: true })` inline, and `reuse` builds the same thing as the local `here`. Move `here` to handler scope next to `form`/`done` (for example `const live = (r: { role: string; name: string }) => page.getByRole(r.role as "textbox", { name: r.name, exact: true });`) and use it in both places.

## Notes, no change asked
- **`p.facts.secret` in `codeFill` (fillForm.ts:365)** looks unreachable. The plan branch (:441) is the only producer of `f.plan` entries, and it already refuses `info.secret` boxes. It is a cheap safety check, so leave it in.
- **The `purpose` field in `f.screens`** is written but never read. The architecture (3.7) sets the shape, so this is the Architect's call, not the author's.
- **On the wall branch in `codeFills` (loop.ts:403),** there is no `task.turns++`. A wall right after a turn-0 plan therefore asks for a fresh plan on resume. A re-plan after a sign-in is defensible; if that is not intended, add `task.turns++` there as well.

REVISE
