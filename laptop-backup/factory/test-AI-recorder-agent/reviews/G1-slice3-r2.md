# G1 review, slice 3, round 2 (bccafac)

- agentValues 8/8 pass. agentValuesEdge 9/9 pass (both round-1 items fixed). `npx tsc --noEmit` clean.
- Break-the-code: (a) reverting the fit check (`return v`) fails 4 tests (PIN/postcode cases); (b) disabling price-free names in controlIdentity fails the AC15 replay test. Both restored with git checkout.
- Added tests/agentValuesFit.test.ts. US zip (maxlength 5, with and without pattern) gets 94105; tel and text phone fields with maxlength 10 or a [0-9]{10} pattern get {{phone}}. Pass.

## Failure
1. src/agent/skills/fillForm.ts:120,131 (digits flag + `fits`): a phone field with type=text and inputmode=numeric and no maxlength
   (label "Mobile", purpose phone) now returns undefined, so the run asks "What should I type in ..." where it used to type "+1{{phone}}".
   Cause: inputMode numeric makes it a digit field, and "+1{{phone}}" is not digits-only. Spec: phone fields keep today's values.
   Change: a field whose label/purpose is phone/mobile/telephone keeps formFieldValue's value, or accept "+1" plus a token as digits when there is no maxlength.
   Test: tests/agentValuesFit.test.ts "a text phone field with inputmode numeric...".

REVISE
