# G1 review, slice 3 (values and saved names), round 1

Ran: tests/agentValues.test.ts (8) pass. Added tests/agentValuesEdge.test.ts (9): 7 pass, 2 FAIL.
Each slice AC has a test with real assertions (goal/placeholder/answer/broken twin x3/price-free replay at a changed price).
I did not run a mutation pass, so "tests fail when code is broken" is unchecked.

Passing edge checks: no-placeholder plain field keeps "Test entry"; two products differing only by price, a name that is only a price,
a price in a sibling element, "Cart (3)" -> "Cart (12)", "₹1,336.50" -> "₹99": address matches exactly one element or is null.

## Failures
1. src/agent/skills/fillForm.ts:126-128 (fieldValue steps 3-4): a 6-digit Indian PIN field ("Postcode"/"Pincode",
   maxlength 6, pattern \d{6}, no usable placeholder) returns "94105". The US zip is all digits and under maxLength, so `fits` accepts it.
   Real PIN 302xxx is rejected, so this is the "unserved PIN" twin and it types a wrong value instead of asking.
   Change: a pin/pincode/postcode field (digitLabel match) must not take formFieldValue's zip. Ask when the field has maxLength 6 or a
   pattern that is not 5 digits. Keep "Zip code" -> 94105.
   Test: tests/agentValuesEdge.test.ts:9.
2. Same file, label "Postal code" / purpose "postal code", maxlength 6, no pattern: digitLabel (`post ?code`) does not match "postal code",
   so it is not a digit field and gets 94105. Add `postal ?code` to digitLabel, or treat a maxLength-6 numeric zip as not fitting.
   Test: tests/agentValuesEdge.test.ts:14. (The spec's regex list omits "postal", so the Architect should confirm; the PRD AC14 broken twin needs it.)

REVISE
