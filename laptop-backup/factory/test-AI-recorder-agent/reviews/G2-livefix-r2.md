# G2 (Tech Lead, lite): Sprint 3a live fix, round 2

Diff d81cce4..8605174 on fix/s3a-live (worktree tb-s3a-live-fix).
Tests: `npx vitest run tests/agentValues` passes 36/36, which I re-ran myself. The coordinator reports forms 26/26, wander 23/23 and a clean tsc.

## Probe re-run (scratch probe2.ts, calling `fieldValue` and `chooseOption` directly)

| goal | field (siblings) | r1 | r2 |
|---|---|---|---|
| `zip code 12345` | Zip/Postal Code | 94105 | **12345** |
| `postal code 12345` | Code (sibling Postal Code) | 12345 | **generated** (the longer label wins) |
| `email jane@acme.io` / `...io.` | Email (type email) | jane@acme | **jane@acme.io** |
| `email address is jane@acme.io` | Email | "address" | **generated email** (the type check rejects "address") |
| `price 12.50` | Price | 12 | **12.50** |
| `first name Test last name User postal code 12345` | First / Last / Zip (siblings) | whole tail | **Test / User / 12345** |
| same goal with `zip code` | Zip/Postal Code (siblings) | n/a | **12345** |
| `company name Acme` | Name (sibling Company Name) | Acme | **generated** |
| `first-name Test` | Name | Test | **generated** |
| `first name Test` | Name (sibling First Name) | n/a | **generated** |
| `state NCR and submit` | chooseOption State | NCR | NCR (unchanged) |
| `city Delhi now submit` | City | Delhi now submit | Delhi now submit (still open) |

Items 1 to 8 from r1 are all resolved:
- `labelParts` replaces both copies of the label-parts code.
- The Name list is gone. The `(?<![\w-])` lookbehind together with the longer-sibling `taken` span does the job of that list.
- The skip rule is narrowed to an optional select or combobox outside a form. Text boxes keep their earlier behavior.
- The ref is dropped, the updater is pure, and Confirm sends `ticked`.
- The log line prints the id only after `recordingFor` has validated it, and prints the status instead of `err.message`.
- The doc comment states the new order.

Waste check: no dead code.
- `useRef` is still used by `card` and `began`.
- `reEsc` and `labelSrc` are each used more than once.
- `siblings` is optional on `FieldFacts`, so `chooseOption` and the skip rule keep their old calls unchanged. That is right, because neither needs the sibling labels.

## The open item: "city Delhi now submit" gives "Delhi now submit"

It does not block. My reasons:
- Today a plain value stops at `. , ;`, at a newline, at a stop word (and, then, with, to, ...) and at any other field label on the screen. Only a tail with none of these runs on. The goals people write ("city Delhi and submit", "city Delhi, then submit") hit a stop.
- The same over-read on a typed field is already caught:
  - email, number and url fields reject the value (the probe shows `https://a.b/c.html now` falls through to a generated URL);
  - digit fields reject it through `fits`.
  - What is left is a free-text box with a run-on goal. The run types a visibly odd value, and that value appears in the saved steps the person reviews before saving.
- The question about the answer: for a text box the run asks only if the site rejects the value. In that rare case the answer would lose to the goal value. That order is exactly what amended AC14 asks for, and quoted values already behaved this way before this sprint. So this is not new risk created by this diff.
- A generic fix (a word cap, or a verb list such as now, submit, click, finish) would cut legitimate multi-word values such as addresses. That needs a product decision.

Follow-up for the backlog (not this slice): for plain values only, when the person answers a question that names the field, let the answer beat the plain goal value. Quoted values would keep winning. That needs an AC14 wording change, so it is for the Product Lead.

APPROVE
