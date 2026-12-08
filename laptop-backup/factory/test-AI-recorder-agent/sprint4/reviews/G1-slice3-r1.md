# G1 review: Sprint 4 slice 3 (action cache), round 1

Branch sprint4/slice3, head cf6eb29 plus one tester commit (tests only). tsc --noEmit clean.

## What passed
- `actOn` extraction: `git diff -w` shows the block moved with every check in the same order; `continue`/`return` mapped to "continue"/"return", fall-through is "next". Behaviour-identical (only an odd indent on `return "next"`).
- Code fills go through `actOn` -> `handler.act`: purchase hold on a select (test), keepOpen/guards unchanged. Disabled-after-plan stops the fills and the model hears why. Checkbox, radio, custom list and file are never code-filled (codeFill maps only select and typeable kinds; `secret` fields skipped).
- Memory holds no value, is not in trialState, dies with the run. Kind change drops memory (3 runs, 0 passes). Refill with no plan call passes.
- Early-submit guard still covered in agentCache.
- Test files run (17 files, all that import loop/fillForm plus purchaseGuard/agentWander/agentValues/customDropdown/replay): 249 passed. One generalAgent failure and a worker crash were in the batch; the generalAgent failure ("nobody approves the checks in time") passed when rerun alone (load timing, not this slice); the worker crash did not recur.

## Findings

### REVISE
1. src/agent/loop.ts:398-405 (`codeFills`), and :450-455 (the `reuse` branch): the OTP/SMS wall is not re-checked between code fills. On the model path the wall is checked at the start of every turn (`signedOut()`, :416) and again after the model call (`smsWall()`, :548) because "the screen may have turned into an SMS sign-in" after a fill. Code fills run several fills in one turn with neither check, so a page that shows OTP wording after fill 1 (very common: typing a name or number reveals "Enter the OTP sent by SMS") gets its phone box filled by code. Reproduced: tests/agentCache.test.ts "a phone box that turns into an OTP screen mid-fills is not filled by code" FAILS (events show `Full name` and `Phone number` both filled). Fix: inside `codeFills`, before each `handler.codeFill`/`actOn`, stop (and call `waitForPerson()` and return true, as :548 does) when `await signInWall()` or `await smsWall()` is true; do the same before the first fill on the `reuse` path (the screen can change during `settlePage`, after the :416 check). Also consider `signedOut()` so a page that left the origin stops fills. A wall check belongs in the shared path so it cannot be missed again.

## Added by the tester (committed on the branch, tests only)
- "a phone box that turns into an OTP screen mid-fills is not filled by code" (fails now, must pass after fix 1).
- "a pause asked during the plan call stops the code fills" (passes: status paused, zero fills).

## Not covered / assumed
- "Ask stops the fills" (a field with no value): my fixture generated a value, so no ask fired; not asserted. The code path (`act` returns "return" on ask) is visibly correct by reading.
- Pause between fills mid-run was only tested at the first fill (the 50 ms wait and `pausedNow` run before every fill, by reading).

Verdict
REVISE
