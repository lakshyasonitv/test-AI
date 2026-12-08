# Sprint 3a: End result works — design

Date: 2026-12-02. Branch read: `prototype/recorder-browser-worker` (1e6a779). Read-only pass: nothing edited, committed or pushed.

## 1. What sabjimitra.com really does

Checked live with a headless browser (logged out) and by reading the site's own code (`index.html`, `js/en.js`, `js/i18n.js`). Prices, cart and checkout need a phone OTP sign-in, so I did not go past the login wall, and I did not touch Confirm order.

**It is a one-page app with hash routes.** Views: `#home`, `#cart`, `#login`, `#checkout`, `#done`, `#orders`. The address never contains `/checkout/complete`.

**The real path:**

1. **Home (`#home`).** Each product card has three controls:
   - a picture button named "Potato — last 10 days' prices";
   - a price and trend button;
   - "+ जोड़ें" (Add), which changes into a − / + stepper once the item is in the cart. The stepper buttons are named "<item> कम करें" and "<item> बढ़ाएँ" (English: "Potato Increase").

   The search box is "सब्ज़ी या फल खोजें" (Search vegetables or fruits). Results show under the heading "“Potato” — results". The address does not change.
2. **Product sheet.** Clicking the picture opens a native modal `<dialog>` (`showModal`). It holds the 10-day price chart, "+ कार्ट में जोड़ें" (+ Add to cart), then the stepper, and "बंद करें" (Close).
3. **Cart link.** The header cart link reads "Cart <n> ₹<total>".
4. **Cart (`#cart`).** The heading is "आपका कार्ट" (Your cart). Below it:
   - a nudge line in a plain `div`: "₹136 और — कम से कम ₹150 का ऑर्डर" (₹136 more — minimum ₹150 order);
   - the lines with steppers;
   - the button "आगे बढ़ें — पता और समय →" (Continue — address and time). It is **disabled while the subtotal is under ₹150**;
   - the link "+ और सामान जोड़ें" (+ Add more items), which goes back to `#home`.
5. **Checkout (`#checkout`).** The heading is "ऑर्डर पक्का करें" (Confirm order). The page has:
   - delivery slot radios;
   - an address-label radio group;
   - Name, Delivery address (textarea) and PIN code (6 digits, placeholder "302017", only Jaipur 302xxx is served);
   - a "save this address" checkbox;
   - the button `#coPlace`. It is **not inside a `<form>`** and is labelled "Confirm order · ₹<total>".

   A validation error goes into `<p class="err" id="coErr">`. That is not `role=alert`, and it is in Hindi. Examples: "6 अंक का पिनकोड डालें।", "इस पिनकोड पर अभी डिलीवरी नहीं होती।", "पूरा पता डालें…".
6. **Order placement.** Confirm order calls `SB.placeOrder`, which is a request to `*.supabase.co`, a different origin. On success the hash becomes `#done`.
7. **Result (`#done`).** The heading is **"ऑर्डर मिल गया!" (Order received!)**. Below it: "ऑर्डर <code> — <day>, <slot> पहुँचेगा…", the order lines, and the links "मेरे ऑर्डर" and "और सामान देखें".

   Opening `#done` directly with no order of yours sends you back to `#home`, so typing the address cannot fake the result.

**What the run's proposed checks got wrong.** The `/checkout/complete` address and the heading "धन्यवाद — आपका ऑर्डर प्राप्त हुआ" were both invented: neither exists anywhere in the site's code. Correct checks would have been: the address contains `#done`, and the heading "ऑर्डर मिल गया!" (or "Order received!" in English) is visible.

**Other facts that matter:**
- The home page has an auto-rotating hero carousel (every 6 s) and a countdown line that updates every 30 s.
- The language is stored in `localStorage["sm_lang"]`. The page defaults to Hindi; the user's run was in English, and English labels include prices: "Potato ₹28/kg", "Cart 1 ₹14", "Confirm order · ₹336".

## 2. Why the run went wrong (general causes)

### 2.1 Checks are guessed before the site is seen
`runPdfTrial` → `proposeChecks` (salesforcePdfTrial.ts) runs on turn 0, using only the start page. `proposalPrompt` asks the model to write checks that are "true only after the goal is done", which forces it to imagine a page it has never seen.

The only code filter removes checks that are already true. A made-up check passes that filter, so the person approves it, and the run then cannot pass honestly. The strict check logic is right; the input to it is the problem.

### 2.2 The no-progress guards never fire on a live page
`NoProgress` (guards.ts) keys on `[url, headings, errors, progress]`. `FailureTracker` keys on `[url, full snapshot, action]`.

Measured on sabjimitra's home page: the visible headings gave **3 different fingerprints in 12 seconds with no action**, because the carousel slide's h1 rotates. The snapshot changes the same way. So:
- "the same action on the same screen" never repeats, and the streak of unchanged turns resets on every turn;
- a countdown, a toast, a live price or any ticker would defeat both guards the same way, on any site.

**Why the product was clicked four times.** I checked with a fixture and Playwright 1.49:
- the aria snapshot **still lists every control behind an open modal `<dialog>`**;
- a click on one of them times out after 6 s.

So with the product sheet open, the model still sees "Potato" in the grid, clicks it, the click fails, and the guards do not stop it because the carousel changed the screen.

### 2.3 "I'm stuck" while the cart had items
Most likely sequence: one item at ₹14 is below the ₹150 minimum, so "Continue — address and time" is disabled. The reason is a plain-text nudge line. The model then:
1. clicked "+ Add more items", which led back to `#home`;
2. proposed an action it had already made on that home screen, at a moment when the carousel showed the same slide;
3. so `NoProgress` finally fired.

The stuck card is built only from `screenSignals().errors`: `role=alert` items and the messages linked to fields marked `aria-invalid`. The nudge is neither, so the card said "no error messages". Code knew more than it said:
- a primary button was disabled;
- new text sat next to it;
- the guard that stopped the run had a reason (`err.message`), which was saved to `stuckReason` but never shown.

### 2.4 The model's view of the page
- **Modal dialogs.** As above, controls behind an open dialog look clickable to the model. The dialog is also listed last.
- **The 16,000-character cut.** `ariaSnapshot().slice(0, 16000)` keeps the top of the page and silently drops the rest. Elements at the end of `<body>` would be the ones lost: the dialog, the cart bar `#cartBar` and the toast. The logged-out English home page is about 8.8k characters. The signed-in page adds a price, a trend button and a stepper per card, but I could not measure it without signing in. This is a **risk, not a proven cause**. Nothing tells the model when the snapshot was cut.
- **Business messages.** The progress line shows only the form plan. It says nothing about cart state, disabled buttons or nudge text.

### 2.5 The run would not have passed even without a server restart
**The PIN value is wrong.** `formFieldValue` (testData.ts) knows "zip|postal" but not "PIN". So "PIN code" gets "Test entry", and the 6-character maxLength cuts that to "Test e". The name and address are fine ("Asha Mehta", "1 Market Street").

On top of that, a goal that says `PIN "302017"` is ignored. Quoted values from the goal are used only for `select` and `pick`, never for `fill`. So Confirm order would have shown "6 अंक का पिनकोड डालें।".

**That error page could then pass on a "Yes" (a false-pass risk today).** After the error, `finishDone` behaves like this:
- `siteError()` misses the error. `errorWords` is English only, `coErr` is not an alert, and the submit-status listener never sees the supabase.co call. It is a click, not a form submit, and it goes to a different origin anyway.
- `fresh()` finds the new Hindi line, so `changed` is true through `lines.length > 0`.
- The person is asked: *'The site now shows: "6 अंक का पिनकोड डालें।". Is this the result you expected?'* A non-Hindi reader who answers Yes gets a **pass**, and that text is saved as the check.

**A click-only finish ends Inconclusive.** `stopMeansDone` is `form().submits > 0`. On a site whose final button is not a form submit, a "stop" from the model ends the run as Inconclusive, not as a check.

## 3. Changes, ranked by impact

Line counts are rough and exclude tests. Every change ships behind the existing general skill, needs no Azure setting, and makes no route change.

### A. Checks from the real result page (highest impact)

**Behaviour**
- A general run with no checks sent and none typed starts at once with `run.checks = []` and `run.checksAfter = true`. The checks card becomes optional ("I know what success looks like"). The guessing call `proposeChecks` is no longer the default.
- When the model says `done`, or `stop` after at least one of its own clicks or submits, `finishDone` handles the empty-checks case **explicitly**. Today `[].every(...)` is `true`, which must never reach `pass`.
- Code then builds **candidates** from what is new on the screen since the agent's last own click or submit (`t.act`):
  1. **Address changed.** The new path or hash part, such as `#done` or `/checkout-complete.html`. Digits and run tokens are stripped, and values that change per run are refused.
  2. **New headings.** A heading role whose name was absent before the action and on the first screen. This becomes `element_visible` with `role: heading`.
  3. **New status or alert text** without error signs. This becomes `text_visible`.
  4. **An order or reference number** that looks like an id. It is used **only as evidence** in the question ("Order SM-1042 shown") and is **not saved**, because the check vocabulary has no pattern type. A pattern type would need changes to the generator and replay, so it stays out of 3a.
- **Gate before any question.** The page must have *moved on*: the clicked control is gone or hidden, or the URL or hash changed, or a new dialog or region with a heading opened.

  New text next to a still-visible clicked button means the run is **blocked, not finished**. In that case the person is shown the stuck card with that text, never a confirm question. This removes the `lines.length > 0` branch of `changed`.
- **Error screen.** No candidates are offered when any error structure is new:
  - `role=alert`;
  - a new `aria-invalid` field or a field failing `:invalid`;
  - new visible text inside an element whose class or id contains `err`, `error`, `invalid` or `warn`;
  - `errorWords` in the new text.

  The run fails with that text as evidence. This is structure, not language, so Hindi errors are caught too.
- **The question.** "The site now shows: [heading 'ऑर्डर मिल गया!'] [address contains '#done'] (order SM-1042). Tick the ones that prove the goal worked." The rules:
  - the person ticks, not a bare Yes;
  - at least one ticked item must be a heading or URL candidate;
  - each ticked check is re-run with `evaluateCheck`: it must be true now, false in the saved "before" state, and false on the first screen.

  Only then do the ticked checks become `run.checks` and the saved assertions (`checkEvents`), and the run passes.
- **What must be saved to make the "before" test honest.** At each acted turn, `t.act` gains an aria snapshot. `track()` already runs at each snapshot, so this is one more read. The first-screen snapshot is also kept on `run.track`.
- **What stays the same.** These rules hold unchanged: the proof rule (something false before the agent's own click and true after), the refusal of pages the model opened with `navigate`, and replay with no model. Checks typed up front keep working exactly as today, for people who know them.

**Files**
- `src/agent/skills/general.ts`: `finishDone`, `resolveConfirm`, `track`, `stopMeansDone`, `siteError`. About 120 lines.
- `src/agent/checks.ts`: a new `resultCandidates(page, before, first)` and an `errorStructure(page, before)` helper. About 80 lines.
- `src/stages/salesforcePdfTrial.ts`: skip `proposeChecks` unless asked. About 10 lines.
- `src/server/recorderSessions.ts`: confirm answers carry the ticked candidate ids, as an optional new field on the existing answer route (rule 1). About 30 lines.
- The confirm card in `web/` and `public/app.js` shows checkboxes. About 40 lines.

**Tests.** Fixtures go in `tests/generalAgent.test.ts`, as local HTML.
- **Good path.** A hash-routed SPA with cart, checkout and `#done`, where the heading is "Order received!" and the button is not a form submit. Expected: the candidates are the `#done` address and the heading; ticking both passes; the replay passes with no model.
- **Broken twin 1, Hindi error.** Confirm adds `<p class=err>6 अंक का पिनकोड डालें।</p>` and the button stays. Expected: Failed, no question ever asked.
- **Broken twin 2, button stays and a paragraph appears with no error words.** Expected: a stuck card, not a pass.
- **Broken twin 3.** The `#done` heading was already on the first screen. Expected: not offered as a candidate.
- **Broken twin 4.** The model `navigate`s to `#done`. Expected: Inconclusive (the existing rule).
- **Deliberate change.** The test at `generalAgent.test.ts:534` ("asks about plain new text with no heading… Yes passes") changes: plain new text is offered only when the page moved on.

**Risk: medium.** This is the verdict path. Get an Opus review focused on false passes, and keep the `{{uid}}` handling so a run code is never saved as a literal.

### B. No wandering (high impact)

**Behaviour**
- **Stable screen key.** A new `screenKey(page)` is built from four things:
  - `origin + pathname + hash`, with digits replaced;
  - the heading of an open modal dialog, if any;
  - the names of the visible form fields;
  - the h1 and h2 headings, **excluding** content inside `[aria-roledescription=carousel]`, `[aria-live]`, `[role=marquee|timer|status]` and any element whose text changed during the 1 s settle with no action.

  `NoProgress` and `FailureTracker` use this key instead of the full snapshot and raw headings.
- **Click effect.** Before and after each click, code records a small "effect" digest:
  - the URL;
  - whether a dialog is open;
  - the text of the clicked element's nearest `article`, `li`, `row` or `dialog` container;
  - the text of the `aria-live` regions;
  - the cart-like counters in the header link names (digits only).

  A click that changes none of these is **ineffective**. The same target (role plus name with digits and ₹ amounts stripped) clicked ineffectively twice gives feedback: "Clicking X changed nothing. Choose a different control or ask." A third time stops with a reason. An *effective* repeat, such as a quantity stepper pushing the cart toward ₹150, is allowed up to 15 times.
- **Moving toward the goal.** If 6 acted turns in a row reach no new screen key (one not seen before in this run), code re-plans once: it sends feedback listing the screens visited and the next goal step (see C). If that fails, it asks the person.
- **Modal dialog first.** If a `dialog[open]` or `[aria-modal=true]` is showing:
  - the snapshot shown to the model is **that dialog only**, plus one line saying "A dialog is open; close it to reach the page";
  - a click on a target outside it is refused at once with the same words, without waiting 6 s for a timeout.

  This also removes the risk that the 16k cut drops the dialog. When the snapshot is cut, add a line "(page continues; scroll to see more)".
- **The stuck card says what code knows.** The question text uses:
  - the guard's reason (`stuckReason`);
  - any **disabled** button near the agent's last action, with the new nearby text (for example: 'The button "Continue — address and time" is disabled. The page says "₹136 more — minimum ₹150 order".');
  - the last three actions.

  The same disabled-button text goes into the model's feedback first, so it can try to fix the problem itself.

**Files**
- `src/agent/guards.ts`: `screenKey`, `ClickEffect`, changes to the `NoProgress` and `FailureTracker` keys, `blockers(page)`. About 110 lines.
- `src/agent/loop.ts`: the dialog-only snapshot, the outside-dialog refusal, the effect digest around click, the stuck text. About 70 lines.
- `skills/general/SKILL.md`: the Evidence and Navigate lines (the "Backed by" tags).

**Tests** (in `tests/agentGuards.test.ts` and `tests/stableLoop.test.ts`)
- **Wandering fixture.** A page with a heading rotating on `setInterval(…, 500)` and a product card that opens a `showModal` dialog. A scripted model clicks the card three times. Expected: the second click is refused with "A dialog is open…", and the run asks within 3 turns.
- **Broken twin.** The same page without the carousel. Expected: same result, which shows the carousel no longer matters.
- **Stepper fixture.** "+" raises a counter 11 times. Expected: no stop.
- **Dead button.** A "+" that changes nothing. Expected: a stop on the third click.
- **Disabled-continue fixture.** Expected: the stuck text names the disabled button and the nudge.

**Risk: low to medium.** Too strict a rule would stop real flows, and the stepper fixture guards against that. These guards never change a verdict; they only ask.

### C. Goal steps (medium impact, small)
Do not let the model define success. The tracking is done by code. The model supplies only the names of the steps.
- **Step names.** The first plan turn of a general run may include `steps: ["item in cart", "cart open", "checkout form", "confirm"]`, as an optional field on `plan`. These are shown in the progress line with ticks.
- **Ticks come from code.** A step is ticked when code sees a new screen key reached by the agent's own click. The model's claims are never used. The final step is recognised with `purchaseNamed`/`completesOrder` from the purchase-guard branch, whose verb list already includes "ऑर्डर" and "checkout". The `done` command is accepted early only if the last own click was that final step or the page moved on (gate in A).
- **Use.** Re-planning and the stuck card name the next unticked step. This is guidance only: no verdict depends on a tick.

Files: `actions.ts` (an optional `steps` on `plan`, about 5 lines), `general.ts` (about 30 lines), `SKILL.md`.

Test: the SPA checkout fixture from A shows four ticks in order. Its broken twin, where the model claims "confirm" while still on the cart, gets no tick.

Risk: low.

### D. Other blockers found (needed for the done-check)
1. **Values the goal or the page states.**
   - In `fillForm.ts` `fill`, a value quoted in the goal after the field's label wins, using the existing `valuesNamed`. Example: `PIN code "302017"`.
   - Then the person's answer.
   - Otherwise `formFieldValue` learns "pin|pincode|postcode", and a numeric placeholder that fits `maxLength` (sabjimitra: "302017") is used as the value. A placeholder is page structure, not model output.

   About 30 lines. Test: a fixture whose PIN field accepts only 302xxx. Broken twin: the goal gives no PIN and the placeholder is "e.g. city", which leads to a failed run with the site's error, never a pass.
2. **A click-only final step.** `stopMeansDone` becomes true after any acted click when the page moved on. 5 lines. Covered by A's fixture.
3. **Prices in saved step names.** "Confirm order · ₹336" and "Cart 1 ₹14" will not match tomorrow. When saving a click, if the role-plus-name contains digits or currency, code saves the name with those parts replaced by a pattern. Any replay change needs a real run to confirm it, per D-19. Alternatively it uses the stable address `identity.ts` already finds. About 25 lines in `recorderSessions.ts` and `identity.ts`. Test: save, change the price in the fixture, replay passes.
4. **Purchase guard branch.** `purchaseGuard.ts` line 19 holds a **literal NUL byte** (`CARD_MARK = "<NUL>card"`). That is why git shows the file as binary and why reviews of it show no diff. Write it as `"\u0000card"`. The file also has CRLF line endings. Tell the purchase-guard builder before that branch merges.

### E. Things I would not do in 3a
- **A "text matches pattern" check type**, for order numbers. It needs changes to the generator and replay. Use it as evidence only for now.
- **Getting past sign-in.** A replay of sabjimitra cannot pass its OTP login. This is a decision for the user, not code:
  - either add a dev-only Supabase Auth **test phone number with a fixed OTP**, stored as an encrypted test secret (allowed by D-87). Then sign-in can be saved and replayed;
  - or sabjimitra counts as **live-only** in 3a, with its replay marked "needs a person to sign in", as today.
- **A fixed language.** Saved checks follow the language the run used (Hindi "ऑर्डर मिल गया!" or English "Order received!"). A sabjimitra replay must set `localStorage.sm_lang` the same way, or the user must always run in one language. Ask how the user's run got English.

## 4. Build order
1. A and D2. Pass by tick, with error and move-on gates.
2. B. Screen key, click effect, dialog-first, stuck text.
3. D1 and D3. Values, price-free names.
4. C. Steps.
5. Live runs.

A and B can be built in parallel. Both touch `general.ts`/`loop.ts` in separate functions. Opus review after A, focused on false passes.

## 5. Done-check (measurable)
Each run happens in the Agentic testing tab, on a server restarted after the merge. Every goal has no pre-written checks: the checks come from the result page and are ticked once on the first run.

| Goal | Live runs | Pass needed | Replays (no AI) | False passes allowed |
|---|---|---|---|---|
| sabjimitra.com, Test site switch ON: "pick a vegetable, add it to the cart until the minimum order is met, check out with PIN 302017 and place the order" | 5 | 4 of 5 (a person signs in by OTP each run unless the test-phone option is chosen) | 2 of 2 if the test phone exists; otherwise marked live-only | 0 |
| saucedemo: log in as the public demo user, add a product, check out, finish | 5 | 5 of 5 | 2 of 2 | 0 |
| qa-practice practice form (dropdowns, radios, date) | 5 | 4 of 5 | 2 of 2 | 0 |

**Also required:**
- **The wandering signal:** no run clicks the same target ineffectively more than twice, and every stuck card names a reason other than "no error messages".
- **Broken twins.** Each runs 3 times on fixtures and must **never** pass. The sabjimitra-shaped twins:
  - a Hindi error after Confirm;
  - below the minimum order (Continue disabled);
  - an unserved PIN ("इस पिनकोड पर अभी डिलीवरी नहीं होती।");
  - `#done` opened by `navigate`;
  - a result heading that was already present.

  The public sites keep their existing twins.
- **Recorded on the Sprint 3 scorecard:** the three goals as live tasks, with passes, false passes, AI calls, turns and time.
- **The full test suite** stays green.

**Notes for the live runs:**
- Sabjimitra takes orders until 10 pm (IST) for next-day delivery, so run before the cutoff.
- Every passing run leaves a real test order in the user's dev database (cancel it under "मेरे ऑर्डर").
- The replay also places an order, so the Test site switch must also cover replay. The purchase guard branch changes `replay.ts`; confirm it reads the switch.
