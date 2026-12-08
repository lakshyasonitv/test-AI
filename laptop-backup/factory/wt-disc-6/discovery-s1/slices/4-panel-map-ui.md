# Slice 4: panel-map-ui (Sprint 1 UI; wave B, parallel with 2 and 3)

**Goal:** the Agentic panel can start an exploration and shows the map growing live. Clicking an entry shows:
- the path;
- the action;
- the fields;
- the model prompt and reply;
- the screenshot.

**Covers:** the PRD's "Show evidence", "Explain coverage" (display) and "Start and scope" (display of scope, role and budget), plus Sprint 1's "click a map entry to see its evidence".

## Files (web only)
- `web/src/pages/record/recorderApi.ts`:
  - `RecState.trial.explore?: ExploreSummary` (type-only import from `src/explore/map.ts`);
  - `pdfTask.kind` adds `"explore"` and the `explore` options;
  - `fetchExploreFile(runId, rel)` via `acctFetch("/runs/<runId>/explore/<rel>")`.
- `web/src/pages/agentic/components/AgentStartForm.tsx`:
  - an "Explore this site" button next to Start, using the goal "Explore the site";
  - optional budget minutes.
  - The test login fields depend on the user decision. Until it is made, no login fields: hand-off only.
- `web/src/pages/agentic/AgenticPage.tsx`: `start` sends kind explore.
- `web/src/pages/agentic/components/AgentRunView.tsx`: when `trial.explore` is set, the left column shows `<ExploreCoverage>` and the right column shows `<ExploreView>` instead of the Result and Save panels. The chip reads "Explored" for an explore run that passed.
- `web/src/pages/agentic/components/ExploreView.tsx`: new.
  - The map list comes from `summary.entries`, updated by the 1-second poll and grouped by route. It shows instance counts and a blocked marker.
  - Clicking an entry loads `map.json` (refetched when `entries.length` changes) and shows:
    - Path: the `reach` and `from` transitions as `stepText`;
    - Action: the transition's `actions`;
    - Fields: required, options and "revealed by …";
    - States, with before and after images;
    - Evidence: `<img src="/runs/<runId>/explore/<shot>">`;
    - Model turn: `turns/<n>.json` prompt and reply, marked "code, no model call" when `code`.
- `web/src/pages/agentic/components/ExploreCoverage.tsx`: new. It shows:
  - scope, role, budget vs used (turns, calls, tokens, time), and the current goal;
  - counts by status and the stop reason;
  - the blocked list with its unlocks (read-only here);
  - the refused list.
- `web/src/pages/agentic/agentic.css`: the few rules needed.

## Interfaces it must honour
`ExploreSummary`, `ExploreMap` and the §6.4 file names. It reads files only through the guarded `/runs/:runId/*` route; it adds no new server route.

## The one check
A demo step.
1. Run the dev server with `RECORDER_ALLOW_PRIVATE_NETWORK=true`, then `node --import tsx src/bench/sites/serve.ts greenleaf`.
2. In the Agentic panel, enter the Greenleaf URL and press "Explore this site".
3. Entries appear while the browser runs.
4. Click "Checkout · Delivery". It shows the path (Cart → Continue), the address fields, "Recipient name revealed by Deliver to a different person?" (once slice 5 lands; before that, the fields), the screenshot and the prompt and reply.

If slice 3 has not landed, use a hand-written `map.json` placed in `runs/<id>/explore/` and a stubbed summary.

## Demo outcome
The tester watches the map grow, and inspects one entry's path, action, fields, prompt, reply and screenshot.

## Must NOT build
Server code, inputs or Resume (slice 5), suggestions (slice 6), case runs (slice 7), or a new polling or SSE transport.
