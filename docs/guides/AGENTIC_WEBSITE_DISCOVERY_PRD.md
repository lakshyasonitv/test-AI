# Claude handoff and PRD — Agentic website discovery

**4 December 2026 · Ready for team review.** Code references were checked in the local `prototype/recorder-browser-worker` checkout at `ef478e4`. This document describes requested work and proposed acceptance tests. Reconcile it with the active sprint board before picking up a ticket.

## Product goal

A tester enters the starting URL of an ordinary website and watches Testbench explore it. The Agentic panel builds a detailed map of pages, forms and paths through the site. The tester reviews suggested cases backed by that map, selects the ones worth running, and leaves them running in the background. Each result includes the steps, verdict, screenshots and video. Salesforce-specific discovery is a later phase.

**What the tester should see:** A checkout can move through Cart → Delivery → Payment → Confirmation at the same URL. Clicking **Delivery** in the map should show how the agent got there, the fields it observed, which choice revealed another field, and evidence from that screen. If a sandbox payment method is missing, show **Payment reached · Confirmation unexplored · Test payment method needed**. After the user supplies it, resume from that branch.

## Requirements

| Area | Required behavior |
|---|---|
| Start and scope | Start with the URL and the current user's access. Explore reachable pages and interactive branches within the agreed site. Show the active scope, role and exploration budget. Use one worker first. |
| Explore | Follow links into nested pages. Open menus, tabs and dialogs. Inspect forms for labels, required fields, options, conditional fields and visible validation. Use approved test data to exercise a flow. Enforce the existing test-site and purchase controls for actions with side effects. |
| Remember | Record each distinct screen, its route, its meaningful controls and the action that reached it. Track unexplored actions separately. Recognize same-URL screen changes and avoid repeated loops through calendars, pagination and equivalent records. Preserve a path back to a branch for resumption. |
| Show evidence | Update the map while the browser runs. Let the tester inspect the current goal, model prompt, action, observed result and evidence for a selected map entry. Follow existing secret-redaction and project access rules. |
| Explain coverage | Report what was explored, what remains, why exploration stopped and what would unlock each blocked branch. A completed pass means all **known, in-scope** branches were resolved or accounted for. On unfamiliar sites, show counts and gaps. Only fixtures with known ground truth can support a percentage of the whole site. |
| Suggest cases | Tie each suggestion to observed screens, actions and an expected outcome. Include normal, validation and edge cases where evidence supports them. For a coupon field, suggest a valid-discount case and an invalid-code case. Identify any missing code, expected discount or requirement so the tester can supply it before execution. |
| Run and replay | Let the tester select and save cases for background execution through the existing runner. Persist reusable steps, assertions and fixture references. Handle sign-in or expired credentials explicitly. Saved regression runs should support replay with AI disabled. |
| Report | Show expected and observed results, the decisive step, screenshots and video. A pass requires evidence for the agreed outcome. Report an application failure when observed behavior contradicts it. Report blocked or inconclusive when Testbench lacks access, input or evidence. |

## What to build on

Start by tracing one existing run from discovery to its report. Inspect [hybrid discovery](../../src/stages/hybridDiscovery.ts), the [application model](../../src/schema/appModel.ts), the [screen map](../../src/stages/screenMap.ts) and its [tests](../../tests/screenMap.test.ts). Establish which data already survives a run before adding storage or a second map format.

The [agent loop](../../src/agent/loop.ts), [skill registry](../../src/agent/skills.ts), [checks](../../src/agent/checks.ts) and [purchase guard](../../src/agent/purchaseGuard.ts) are the starting points for the harness. Give the model tools to search the rendered page, inspect a region, act on a reference and read what changed. Keep the human-visible stream attached to that same browser session. Store durable locators for replay because element references expire when a page changes. Connect selected cases to the [suite runner](../../src/stages/suiteRunner.ts) and [replay](../../src/stages/replay.ts). See the [earlier recorder handoff](LIVE_RECORDER_HANDOFF.md) for trial evidence and limitations.

## Proposed short sprints

| Sprint | Visible demo | Score and proof |
|---|---|---|
| 1 · Map an unfamiliar site | Give only a starting URL. Watch the map grow through a nested page, a menu-only destination and a same-URL wizard. Click a map entry to see its evidence. | Define the fixture's expected screens and transitions before running. Compare old and new discovery on the same build. Report screens found / expected, transitions found / expected, duplicate entries and unsupported entries. Target all three difficult paths and zero unsupported entries. Keep the trace and map. |
| 2 · Explore forms and resume | Reveal a conditional field, trigger validation with test data, pause at a missing prerequisite and resume. Review map-linked case suggestions, including coupons. | Count expected branches discovered and suggestions with evidence and an independently checkable outcome. Verify that resuming avoids a duplicate submission. Show before/after screenshots for the conditional field. |
| 3 · Execute and report | Select two generated cases. Run them in the background, open their screenshots and videos, then replay the saved cases with AI disabled. | Use a working fixture and a deliberately broken copy. Require the correct verdict on each, zero false passes, and zero model calls during strict replay. Show a blocked-input run separately. |

For each sprint, repeat the demo on a held-out website without adding site-specific selectors or prompts. Record model deployment, calls, tokens and elapsed time alongside correctness. Compare GPT-5-mini and GPT-4.1-mini with the same tasks and budgets. Label fixture scores and held-out observations separately.

## Where to research when stuck

| Question | First place to look | What settles the decision |
|---|---|---|
| Why did discovery miss a screen? | Compare the old crawler, screen map and agent trace. Inspect the actual page immediately before and after the missing interaction. | A fixture reproduces the miss. The new map reaches it and keeps a valid path. |
| How should a small model find a control on a large page? | Read the [Vercel agent-browser reference workflow](https://github.com/vercel-labs/agent-browser) and [Playwright MCP snapshot tools](https://github.com/microsoft/playwright-mcp). | On the same Chromium session, compare current observations with searchable snapshots and temporary references. Measure wrong-control clicks and correct outcomes. |
| Would Obscura help? | Read the [engine documentation](https://github.com/h4ckf0r0day/obscura) and [benchmark methodology](https://github.com/h4ckf0r0day/obscura-benchmark). | First establish the Chromium baseline. Then use identical tools, model and cases to compare outcomes, live viewing, takeover, time and memory. |
| What counts as success or a complete map? | Consult the approved case expectation, observed application evidence and the [existing sprint scorecard](../../project-brain/sprints.md). | If an expected business rule, login role or allowed action is unknown, ask the tester one specific question. Keep the branch or case open until evidence resolves it. |

**First task for Claude:** Run the current discovery against the Sprint 1 fixture and save its baseline map. Pick one missing interaction and take it end to end, from the visible browser action to a clickable map entry with evidence. That gives the team a concrete result to review before expanding the explorer.
