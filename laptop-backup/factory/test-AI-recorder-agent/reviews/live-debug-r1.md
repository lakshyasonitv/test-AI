# Live debug r1: Sprint 3a live-check bugs

HEAD 22868b4 (prototype/recorder-browser-worker). Diagnosis only: no product code changed, nothing committed.

---

## Bug 2: the saved test types Omar / Verma / 94105, not the goal's Test / User / 12345

### Verdict
The **live agent run typed those values**. The save and replay path did not substitute them. The cause is `fieldValue` in fillForm.ts: it only takes a goal value that is **in quotes**. The goal said `first name Test, last name User and postal code 12345`, with no quotes. So every field fell through to the generator `formFieldValue` (testData.ts).

### Root cause
- `src/agent/skills/fillForm.ts:120`, in `fieldValue`:
  ```ts
  const quoted = valuesNamed(goal, f.label).after.map(a => /^["“”`]([^"“”`]+)["“”`]/.exec(a)?.[1].trim()).find(Boolean);
  ```
  `valuesNamed` already finds the unquoted text after the label:
  - `First Name` gives `after = ["Test"]`.
  - `Last Name` gives `after = ["User and postal code 12345"]`.

  `fieldValue` then throws that text away unless it starts with a quote. With no answer and no numeric placeholder, the value comes from `formFieldValue`.
- `src/stages/testData.ts:69` (`const first = pick(FIRST, "first"), last = pick(LAST, "last")`) and `:80` (`/zip|postal/ → "94105"`).
  - The pick is seeded by the constant strings "first" and "last", not by the field or the run.
  - So **every** run types First = Omar, Last = Verma and Zip = 94105.
  - Run 2's goal "Asha Rao 560001" would have typed the same three values.
- There is a second, independent miss for the zip box. The label regex is built from the whole label `Zip/Postal Code`, and that text never appears in the goal. So even `postal code "12345"` with quotes would not match. The label's `/` parts (and `purpose`) are never tried.
- **AC14** (.factory/prd.md:36) literally says "the value **quoted** in the goal after the field's label (e.g. `PIN code "302017"`)".
  - The code meets the letter of AC14 and misses its intent ("values come from the goal first").
  - Recommendation: amend AC14 together with the fix, so it covers unquoted values right after the label.

### Evidence
1. **Deterministic repro of the live call.** I ran `fieldValue` with run 1's goal, with no answers, as the live run had none for these fields (scratch script, `npx tsx`):
   ```
   First Name => Omar
   Last Name => Verma
   Zip/Postal Code => 94105
   ```
2. **What is saved is what was typed.** The fill handler types `planned.token` and emits that same token as the step value (`fillForm.ts:421` fill, `:426` `ctx.emit({ kind: "fill", ..., value: planned.token })`). The token was set at plan time from `pageFieldValue → fieldValue` (`:362`).
3. **The save path does not touch agent values.**
   - `recordingIr → withCredentialRefs` (src/stages/recorder.ts:106-118) rewrites only the fill straight before the password. On an agent run it rewrites only fills the person typed (`personFillsOf`).
   - `applyTestData` (the test-data generator for saved IR) runs only in the generation pipeline (src/stages/ir.ts:3062). It is also off (`# TEST_DATA_ENABLED=false` in .env).
   - No `{{uid}}` rewrite applies to these values.
4. **Stored case.** `GET /api/cases/aa466d7e-…` (read-only) returns steps with the literal values `"Omar"`, `"Verma"` and `"94105"`. The replay IR in runs/2026-12-03T07-22-01-302Z-fdc78b37/cases/case-0/04-ir.json has the same values as s9-s11, so the replay replayed exactly what was saved.

### Smallest fix
In `fieldValue` (fillForm.ts:120), for non-secret fields:
- Accept the unquoted leading words of `after`, cut at the first `,`, `;`, `.`, ` and ` or a stop word (the existing `stopWords`).
- Keep quoted text first.
- Try the full label, then each `/`-separated part of the label (`Zip`, `Postal Code`).

Roughly:
```ts
const parts = [f.label, ...f.label.split("/").map(p => p.trim())].filter(p => p.length >= 2);
const named = parts.flatMap(l => valuesNamed(goal, l).after)
  .map(a => /^["“”`]([^"“”`]+)["“”`]/.exec(a)?.[1].trim() ?? a.split(/\s*(?:,|;|\band\b|\bthen\b|\bwith\b)\s*/i)[0].trim())
  .find(Boolean);
if (named) return named;
```
- The digit-format check should still apply to the goal's value for a digit field. If it does not fit, ask the person; never type junk.
- `valuesNamed` already uses `\b<label>\b`, so a bare `Name` label also matches inside "first name Test". Guard this case: skip a match whose preceding word is `first`, `last`, `middle` or `user`, or require that no longer planned label covers the same span.
- Also update AC14's wording.

### Test that catches it
Unit test (tests/ next to the existing fillForm value tests):
```ts
const goal = "Log in as standard_user with password secret_sauce, add the Sauce Labs Backpack to the cart, check out with first name Test, last name User and postal code 12345, and finish the order.";
expect(fieldValue(goal, [], { label: "First Name", purpose: "first name", type: "text" })).toBe("Test");
expect(fieldValue(goal, [], { label: "Last Name", purpose: "last name", type: "text" })).toBe("User");
expect(fieldValue(goal, [], { label: "Zip/Postal Code", purpose: "postal code", type: "text" })).toBe("12345");
// negative: a bare "Name" box must not take "Test" out of "first name Test"
expect(fieldValue(goal, [], { label: "Name", purpose: "name", type: "text" })).not.toBe("Test");
```
- Plus one end-to-end check on the SHOP fixture in tests/generalAgent.test.ts, with goal "... first name Test, last name User, zip code 12345".
- `finalSteps` must hold fills of `Test`, `User` and `12345`. Today they would be `Omar`, `Verma` and `94105`.

### Why "Sort products" was planned and filled
- The cause is the playbook plus `next()`, not the model wandering.
- `skills/general/SKILL.md:17` tells the model, on any screen with fields not yet planned, to "list **every** visible input (textbox, **combobox**, checkbox, radio)". The saucedemo inventory page has one combobox, `Sort products`, so the model planned it.
- Once planned, `next()` (fillForm.ts:259-262) lists it under "Still to fill: Sort products. Use fill, select or check for the next one". Rule 18 (SKILL.md:18) then makes the model select it.
- The goal names no value for it, so `chooseOption` (fillForm.ts:102, `usable[0]`) takes the first real option, "Name (A to Z)". That is the page default, a no-op saved as step s5.
- Repro: `chooseOption([...A to Z, Z to A], goal, [], "Sort products")` returns `Name (A to Z)`.

**Smallest fix (code side, not wording only).**
- Do not put a field on the to-do list, and do not let it block (`next()` and the submit `unfilled` list), when all three hold:
  - it is not required;
  - the goal names no value for it (`valuesNamed(goal, label)` gives nothing quoted and nothing after);
  - it is not inside a `<form>`.
- The plan handler already reads `describeField`, so `inForm` can be read there.
- Optionally narrow SKILL.md:17 to "every input of the form the goal fills".

**Test.**
- Add a `<label for=s>Sort products</label><select id=s><option>Name (A to Z)</option><option>Name (Z to A)</option></select>` outside any form to the SHOP fixture's /inventory screen.
- The scripted model plans it on that screen.
- Assert that `finalSteps(s)` has no `select` step for "Sort products", and that the run still reaches the cart.

---

## Bug 1: ticks on the result offer are lost; the offer comes back after Confirm

### Verdict
**Not reproduced, and the server path is cleared for this page shape.**
- The evidence says the server **never recorded an answer** on recording e3ce0517….
- So `resolveConfirm` never ran with the person's ticks, and the offer was not re-asked after an answer.
- The most likely cause is on the browser side: React never registered the ticks, so the Confirm that was sent was not the one the server needed.
- The exact request cannot be read back now:
  - the session is closed;
  - nothing was written to disk;
  - the live run's transcript is in the calling session, which I cannot search.

### What I checked
1. **Live state is gone.**
   - `AUTH_ENABLED=false` (`.claude/start-testbench.cmd`), so curl and the browser both act as `LOCAL_USER_ID`. The `{"error":"no such recording"}` reply is therefore not an auth mismatch.
   - `getRecording` (recorderSessions.ts:184-189) throws 404 only when the session is missing or closed. The session was closed: by Close or leaving the page (`stopRecording`), or by the idle sweep at 10 min (recorderSessions.ts:200-205).
   - No `runs/` folder exists for a live agent run; it only gets one when saved. The LLM cache has no entries after the 12:46 restart. No evidence JSON was found in Downloads.
2. **Server path, by code.**
   - `answerTrial` (recorderSessions.ts:998-1032) pushes `{question, answer, ticked}` to `t.answers` and the line `"Answered: Confirm"` to `t.actions`, then restarts the loop.
   - On the next turn, `afterSnapshot` (general.ts:244-246) calls `resolveConfirm` first, before any model call.
   - `resolveConfirm` (general.ts:187-208) reads `answers.slice(c.from).at(-1)`. `from` is the answer count at offer time (general.ts:175), so the new answer is always found. The run then ends Passed, Failed or Inconclusive.
   - There are only two ways back to the **same** offer, and both leave a trace:
     - a) the `!answer` branch (general.ts:190): impossible once `answerTrial` has pushed;
     - b) `run.confirm` cleared, then the model says done again, then `finishDone` makes a new offer: this adds an `Answered:` action **and** a model turn.
3. **Repro (saucedemo-shaped page, real loop, scripted model).**
   - I used a temporary test, now deleted; a copy is in the scratchpad as `offerRepro.test.ts`.
   - The run goes: inventory with a Sort select, cart, checkout form, Finish (pushState to `/checkout-complete.html`, h2 "Thank you for your order!"), then done or stop.
   - Then `answerTrial("Confirm", [url, heading])` runs while `recordingState` is polled every 150 ms.
   - Result: **2/2 passed** (done and stop). No second offer.
4. **The counts in .factory/live/sprint3a-live.md say no answer was recorded.**
   - Run 1 (Passed) has 13 actions: 11 agent actions + `Answered: Confirm` (answerTrial) + `Checked the result.` (`pass()`).
   - Run 2 has **11 actions and 12 model turns**. That is exactly the run up to the first offer, with no `Answered:` line and no extra model turn.
   - If run 2 had gone through path (b), it would show ≥12 actions and ≥13 turns.
   - So either the counts were taken before Confirm, or `answerTrial` never accepted an answer on this session. In the second case the "200" was another request, for example a 1 s `GET` poll.
5. **Web bundle.** `web/dist` was built at 12:46:24, the same restart as the server. It sends `ticked` in the answer body (`record-*.js`: `{answer, remember, ticked}`).
6. **The suspects in the brief:**
   - `offerKey` reset (AgentRunView.tsx:44-45): ids are `c1..c4` by position (checks.ts:269) and stay the same across polls. It resets only on a new offer. Not the cause.
   - Polling remount: `recordingState` returns the live `s.trial` object, serialized when the response is sent. A poll cannot bring back an older state. The card remounts only when the server's status leaves `needs_input` (AgentRunView.tsx:254). Not the cause unless the server state really changed.
   - `ticked` handling in the answer route (index.ts:2825-2832): correct; it is validated and forwarded.
   - `confirm.from` / `slice(from)`: correct (see 2).
   - Re-ask after an answer: not possible without the traces in 2b.

### Most likely cause (to confirm, not a verdict)
- The checkboxes are React-controlled (`checked={ticked.includes(id)}`, AgentRunView.tsx:54-55). React updates `ticked` only from the `click` event.
- A driver that sets `.checked = true` and fires `change` or `input` (browser `form_input`, a JS click substitute) changes only the DOM.
  - The box looks ticked.
  - React's `ticked` stays `[]`.
  - The next re-render from the 1 s poll puts the box back unticked. That is the "ticks vanished before Confirm".
- Confirm is disabled while `ticked` has no heading or address. A mix of real and programmatic ticks sends only the real ones.
- Run 1 working and run 2 not fits **how the boxes were ticked**, not timing.
- If the live driver used real mouse clicks throughout, this hypothesis is wrong and Bug 1 stays open.
- **Next live attempt:**
  - Tick with real clicks only.
  - After Confirm, read the Actions count and the Conversation thread. `You: Confirm` should appear.
  - Before closing, click "Download evidence" (it holds `answers[].ticked`, `actions` and `modelTurns`).
  - In devtools, record the POST `/answer` request body and its status.

### Smallest fix
- No product logic fix is shown to be needed.
- Hardening (not the root cause) in AgentRunView.tsx:55: use the functional update `setTicked(prev => e.target.checked ? [...new Set([...prev, c.id])] : prev.filter(t => t !== c.id))`. Two quick clicks within one render can then never drop a tick.
- Optional hardening on the server: a `/answer` for a confirm offer with ticked ids that do not prove anything already returns 400. Keep it that way. A response that includes `trial.answers.at(-1)` lets the UI show "Sent: Address, Heading" so a lost tick is visible.

### Test that would catch a real regression here
Add the repro to tests/generalAgent.test.ts (copy in the scratchpad: `offerRepro.test.ts`):
- a saucedemo-shaped page;
- the offer, then `answerTrial("Confirm", [non-text ids])` while `recordingState` is polled;
- expect `passed`, `answers.at(-1).ticked` equal to the ids sent, `actions` ending with `Answered: Confirm` and `Checked the result.`, and **zero** model calls after the answer.

A UI unit test (React Testing Library), if web tests exist:
- render `QuestionCard` with a confirm offer;
- `userEvent.click` c1, then c2;
- re-render with a fresh but equal `question` object, as a poll would;
- both boxes are still checked, and Confirm sends `ticked: ["c1","c2"]`.
