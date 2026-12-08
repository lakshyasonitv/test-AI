# G3 Security review: Sprint 3a slice 3 "Values and saved names" (round 1)

Worktree: `tb-s3a-values-names`, diff `63f0fda..b55523b`. Source changes are in `src/agent/skills/fillForm.ts`, `src/agent/identity.ts` and `src/agent/loop.ts` (the identity line and its import only, which stays inside the slice's scope).
Tests: `tests/agentValues*.test.ts` pass (3 files, 21 tests, run locally).

## Findings

### F1: HIGH. ReDoS in the Node server from a site-supplied `pattern` (focus c)
`fillForm.ts:128` runs `new RegExp("^(?:" + f.pattern + ")$", "u").test(typed)`. Both `pattern` and the tested value come from the site:
- `typed` can be the placeholder's digits (`fillForm.ts:132`), and their length has no limit.
- The length checks run only when the site sets `maxlength`/`minlength` (`fillForm.ts:126-127`).
- A pattern that starts with `\d` turns on the digit format by itself (`fillForm.ts:120`).

So `<input pattern="\d(\d|\d)*x" placeholder="111…1">` (40 digits, no maxlength) runs a catastrophic backtracking regex synchronously at plan time (`fillForm.ts:340`) inside the server process. Measured locally with V8 and the same flags: 25 digits took 98-160 ms and 27 digits took 400-630 ms. The time doubles with each extra digit, so 40 digits blocks the event loop for hours, and that freezes every session on the server, not just this run.

The invalid-pattern case is fine. `catch { return true }` matches the browser, which ignores an invalid `pattern`.

### F2: MEDIUM. A person's answer to a secret, card-PIN or one-time-code box is saved as a plain literal (focus a and d)
fillForm's only secret check is `info.type === "password"` (`fillForm.ts:336`). `describeField` (`fillForm.ts:204-215`) reads neither `autocomplete` nor the `__tbSecret` mark. So the plan includes these boxes:
- boxes that `secrets.ts` `IS_SECRET_JS` treats as secret: `autocomplete=current-password/new-password`, or a show-password toggle that set `__tbSecret`;
- `autocomplete=one-time-code` boxes;
- the common masked `type=tel`/`text` + `inputmode=numeric` "ATM/Card/UPI PIN" box.

Before this slice such a box got test data. Now a digit-format box (`\bpin\b` or `inputmode=numeric`) whose test data does not fit makes the run ask 'What should I type in "<label>"?' (`fillForm.ts:392-397`). The person's real PIN or OTP is then:
1. Typed and emitted with `value: planned.token` (`fillForm.ts:400`). This happens before the next `markSecrets`, so `secretValuesOf` does not hold it yet and `redactDeep` cannot hide it.
2. Recorded as `{ kind: "fill", value, secret: false }` (`recorderSessions.ts:850-851`), so it becomes a literal in the saved test where `secrets.ts` and the recorder expect `${env:...}` or a gap. The person's own typing path gaps OTP (`recorderSessions.ts:610`) and saves secrets as `secret: true`. The agent path now does neither.
3. Also shown as "Answered: …" in the run's actions, and stored as a proposed fact if the person ticks remember (`recorderSessions.ts:1015-1022`).

The same applies to a value quoted in the goal, though there the person wrote it themselves (low on its own).

### F3: LOW (spec-level, route to Architect). The price-free name can match a different product and still pass (focus b)
`identity.ts:146` turns every digit run into a wildcard, not only currency amounts. `controlIdentity` (`identity.ts:166`) applies this even when the exact name was unique (`total === 1`). Previously that case had no css, and replay matched the exact name.

Example: record "Add iPhone 15 · ₹79,900". On replay a page that shows only "Add iPhone 14 · ₹69,900" matches the bare leaf (`identity.ts:157`) and the click passes. The same happens with sizes, seat numbers and order ids ("Delete order #1234" against #5678).

At record time `resolvesToOnly` guarantees uniqueness, and a replay with two matches fails under strict mode. So the false pass needs one look-alike at replay. Later asserts would often catch it. The spec text asks for "each currency amount and digit run", so this is spec-mandated. Recommend the Architect narrow it to currency-adjacent amounts (and perhaps a bracketed count) and keep other digit runs exact.

Selector injection through the name is contained. `regexEscape` escapes `/`, `]` and `$`. A name containing `>>` or an unbalanced quote yields an unparsable selector, and `resolvesToOnly` fails closed on it (null, today's gap).

### F4: LOW. Answer lookup by substring (`fillForm.ts:118`)
`a.question.toLowerCase().includes(label)`: the label "PIN" matches any question containing "shipping", "opinion" and so on. Model-asked questions from the general skill (`loop.ts:316`) count too. An unrelated answer, possibly one given to a credential question, can then be typed into this field. Answers also skip `fits()`. Suggest matching the quoted label exactly (`'"' + label + '"'`) or on word boundaries.

### F5: LOW notes
- `fillForm.ts:128` uses the `u` flag. Current browsers compile `pattern` with `v`, so a few patterns can judge a value differently from the browser. This affects correctness only.
- The site label is echoed into the question text (`fillForm.ts:393`). This follows the existing pattern in `askWhichOption`. I did not re-audit the UI rendering.

## REVISE
1. **`src/agent/skills/fillForm.ts:122-129` (F1).** Bound the regex work. Either:
   - return "does not fit" before `new RegExp` when `typed.length` exceeds a small cap (for example 20), and also reject a placeholder value longer than that cap at `:132`; or
   - judge the fit in the page with the browser's own validation (`el.validity.patternMismatch` on a scratch input), so no site regex runs in Node.

   Add a test: a field with a nested-quantifier pattern and a 40-digit placeholder must finish quickly.
2. **`src/agent/skills/fillForm.ts:204-215` and `:336` (F2).** Have `describeField` report whether the box is secret-like. Use the same rule as `secrets.ts` `IS_SECRET_JS` (`__tbSecret`, `autocomplete` current-password/new-password) plus `autocomplete=one-time-code`, and treat such a box like a password box: add it to `missing` and never plan, ask or type into it. Also, at `fillForm.ts:392`, do not ask 'What should I type…' for a box whose label or purpose names a card, ATM, UPI or security PIN, CVV or passcode. Add it to `missing` instead, so a real credential is never captured as a literal. Add a test: an `inputmode=numeric` "Card PIN" box with `autocomplete=current-password` is never asked about and never filled, and no saved step holds its value.

## Note for the Foreman
- What I did: read the slice spec and the full source diff, and traced the fill event through `loop.ts` `emit` and `redactDeep` into `recorderSessions.ts` `onTrialEvent`. I checked `secrets.ts` against the new path, read `identity.ts` for selector injection and false matches, measured ReDoS timing locally in Node, and ran the slice's three test files (all pass).
- What I assumed: the server is shared across sessions and orgs (`orgId` is in sessions), so blocking the event loop is server-wide. "Hostile site" means any site a user points a run at.
- What I skipped: `/security-review`, static-analysis and insecure-defaults were not run. A manual pass over the three changed source files covered the same diff. I did not run `tsc` or the wider regression suites. I did not bind port 3001 or edit any code.

REVISE
