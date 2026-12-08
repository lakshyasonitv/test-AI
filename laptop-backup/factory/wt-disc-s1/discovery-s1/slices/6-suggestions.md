# Slice 6: suggestions (Sprint 2; wave C, parallel with 5)

**Goal:** case suggestions, each tied to map evidence (normal, validation and edge; a valid and an invalid coupon), with missing inputs named. The tester can review them and select some in the panel.

**Covers:** PRD "Suggest cases", Sprint 2 demo item 4, and the Sprint 2 score "suggestions with evidence and an independently checkable outcome".

## Files
- `src/explore/suggest.ts`: new and pure. It holds `Suggestion` and `suggest(map)` as in architecture §8.
  - It imports only types from `map.ts`.
  - Ids are deterministic, and the result is never stored.
- `tests/exploreSuggest.test.ts`: new. One test.
- `tests/fixtures/explore-greenleaf-map.json`: new. A small hand-written `ExploreMap` with:
  - the coupon field, an "Invalid code" validation state, a Delivery reveal, a required-fields validation, a blocked Payment → Confirmation (card), and a Confirmation reached through a commit.

  - `map.signIn` recorded on the Account → Orders branch, **not** on checkout. Checkout entries carry `requiresSignIn: true`, so slice 7's test proves the sign-in is prepended.
  - One setup chain (Add to cart).

  It is replaced by a real slice 5 map during the regression pass.
- `web/src/pages/agentic/components/ExploreCases.tsx`: new.
  - It loads `map.json`, imports `suggest` and lists the suggestions grouped by kind.
  - Each shows the evidence chips (they link to the entry detail in `ExploreView`), the expected outcome, and input boxes for its `needs`.
  - Checkboxes select suggestions. The "Run selected" button is disabled until slice 7.
- `web/src/pages/agentic/components/ExploreView.tsx`: one mount line, `<ExploreCases …/>`, under the map.

## Interfaces it must honour
- architecture §8. Every suggestion's `evidence` ids exist in the map. A suggestion with no `expect` must have a `needs` entry naming the expected result.
- No model call, and no site words: the coupon pattern is a domain word list, not a Greenleaf string.

## The one check
`tests/exploreSuggest.test.ts` on the fixture map asserts:
- there are exactly two coupon suggestions:
  - "invalid" has `expect` = text "Invalid code" (the observed message) and no needs;
  - "valid" has needs ["valid coupon code", "expected discount text"];
- there is one required-fields validation case, whose `expect` is the observed message;
- there is one conditional-field case;
- the blocked branch case needs "card number";
- every evidence id resolves in the map.

## Demo outcome
After an exploration, the panel lists the suggestions with their evidence. The coupon pair is there, and the valid one asks for the code and the expected discount.

## Must NOT build
IR building, running cases, server routes, or saving suggestions to disk.
