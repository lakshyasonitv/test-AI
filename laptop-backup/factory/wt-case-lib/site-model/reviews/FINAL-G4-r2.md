# G4 (Architect) final cross-slice review, round 2 (quick re-check)

Scope: only items 1-5 of FINAL-G4-r1.md, checked in `git diff b55d50c 17dba36` (wt-sm-b, branch discovery/site-model-fix, one commit), plus whether the fix adds new interface drift. No unrelated items raised.

## Items 1-5

1. **Visitor "Explore again" starts exploring: fixed.** `web/src/pages/agentic/AgenticPage.tsx:87` is now `start(false, true, { seed: "visitor" })`, the same flags as the normal Explore button. The reload guard (`again1` ref + `replaceState`) is unchanged.
2. **"From explore run" link: fixed.** `web/src/pages/case/CasePage.tsx:510` now links to `#/run/${encodeURIComponent(detail.sourceRunId)}`. The developer also fixed the same typo in `ExploreCases.tsx:47` (`#/run/${res.runId}`), which is fine. New `tests/webRunLinks.test.ts` guards both files and the router (3/3 pass).
3. **Site map tab styles: fixed.** `SiteMapTab.tsx:9` imports `../../agentic/agentic.css`. Both return paths (empty map and full map) are wrapped in `<div className="rx-ag">`.
4. **Start-work buttons gated: fixed.** `ProjectPage.tsx:216` passes `canStart={recorder && canAuthor}`. `SiteMapTab` takes `canStart: boolean` (required prop; ProjectPage is the only caller) and gates "Explore this site", "Explore again", "Suggest cases" and the `ExploreCases save` card on it. The login switch, history and `ExploreView` stay visible to viewers, as asked.
5. **Signed-in "Explore again" opens the login panel: fixed.** `open={!!p.seed || undefined}` moved from the success-checks `<details>` (`AgentStartForm.tsx:105`) to the "Explore options" `<details>` (`:138`), which holds the test-login inputs. It also opens for a `visitor` seed, but that path auto-starts (item 1), so it has no visible effect.

## New interface drift

None that needs a change. The same commit also carries two server changes outside items 1-5. I checked them only for drift:
- `src/server/suiteZip.ts` drops its own `crc32` / `zipStored` and calls the existing `zipFiles` from `src/stages/xlsxReport.ts` (`crc32` is now exported there for the test). This removes a duplicate helper (reuse before write). Zip entries are now deflated (method 8) rather than stored. The test still round-trips the exact files and checks each CRC32, so it is not weakened. Architect note: architecture.md:106 and slices/7-suite-zip.md:23 (`zipStored`) are superseded by `zipFiles`. No Developer action.
- `src/server/siteCases.ts` adds a private `projectInOrg` check (projects row filtered by `organisation_id`) before `saveSuggestions` writes and before `staleCaseIds` reads `test_cases`. No exported signature changes. This closes the r1 "not blocking" note on organisation scope. New tests cover it in siteCases (12/12) and staleCases (6/6).

## Checks run (wt-sm-b at 17dba36)

- `npm run typecheck` and `npm run web:typecheck`: clean.
- vitest, one file at a time: webRunLinks 3/3, suiteZip 5/5, siteCases 12/12, staleCases 6/6, xlsxReport 3/3.
- `git diff --stat b55d50c 17dba36 -- skills src/agent src/bench` is empty, so the agent fingerprint is untouched.
- Not run: web:build, the full suite and the bench (the full suite is running in wt-case-lib and belongs to final G1).

APPROVE
