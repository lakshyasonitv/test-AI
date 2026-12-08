# CASEFIX G1 r2 (does it work?)

Diff 1258864..7f2fbeb in wt-case-fix.

## Results
- Vitest: tests/explore*.test.ts, siteCases.test.ts, staleCases.test.ts: 11 files, 77 tests, all pass.
- npm run typecheck: clean. npm run web:build: built.
- `git diff --stat 344a396 -- skills src/agent`: empty.
- Working tree clean (manual-check script deleted, nothing committed from it).

## Spec coverage
- a) tests/exploreCaseIr.test.ts: navigate to start, then Search, Add to cart. Covered.
- b) and c) same file: a case ending on a sign-in screen gets the login block and signin-check; a case on non-sign-in screens gets neither. Covered.
- d) tests/siteCases.test.ts: feature "Explored: Orders", source.screen is the end screen's contentKey, source.key equals suggestionKey, re-save leaves one test_cases row. Covered.
- Code matches the three fixes. suggestionKey is untouched. Refusal on empty signIn steps is kept.
- I did not run a break-the-code mutation check.

## Manual check (real model, read-only, no fill values printed)
- Submit Oranges, 1 kg with problems: navigate start, click Search, click Oranges 1 kg. signin-check: no.
- Reach Your orders: navigate /login?next=/checkout, fill Email, fill Password. signin-check: yes.
- Reach Saved addresses: same login start. signin-check: yes.
- Submit Checkout · Delivery with problems: same login start. signin-check: yes.

Oranges starts on the start address before setup (bug 1 fixed). The reach cases now sign in (bug 2 fixed).
Minor note, not blocking: the Oranges case does not sign in, so its checkout path must not need it. The run evidence will show this.

APPROVE
