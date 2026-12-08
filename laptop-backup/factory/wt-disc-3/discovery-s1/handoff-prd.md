# Handoff PRD: agentic website discovery (from the user, 2026-12-04)

## Product goal
A tester enters the starting URL of an ordinary website and watches Testbench explore it. The Agentic panel builds a detailed map of the site's pages, forms and paths. The tester reviews suggested cases backed by that map, picks the ones worth running, and leaves them running in the background. Each result carries its steps, verdict, screenshots and video. Salesforce-specific discovery is a later phase.

What the tester sees: a checkout can move through Cart → Delivery → Payment → Confirmation at the same URL. Clicking Delivery in the map shows:
- how the agent got there;
- the fields it observed;
- which choice revealed another field;
- evidence from that screen.

If a sandbox payment method is missing, the map shows "Payment reached · Confirmation unexplored · Test payment method needed". Once the user supplies it, exploration resumes from that branch.

## Requirements
- **Start and scope.** Start from the URL with the current user's access. Explore the reachable pages and interactive branches within the agreed site. Show the active scope, the role and the exploration budget. One worker first.
- **Explore.**
  - Follow links into nested pages, and open menus, tabs and dialogs.
  - Inspect forms: labels, required fields, options, conditional fields, visible validation.
  - Use approved test data to exercise a flow.
  - Enforce the existing test-site and purchase controls for actions with side effects.
- **Remember.**
  - Record each distinct screen, its route, its meaningful controls and the action that reached it.
  - Track unexplored actions separately.
  - Recognize same-URL screen changes, and avoid repeated loops through calendars, pagination and equivalent records.
  - Keep a path back to each branch so the run can resume there.
- **Show evidence.** Update the map while the browser runs. For a selected map entry, the tester can inspect the current goal, the model prompt, the action, the observed result and the evidence. Existing secret-redaction and project access rules apply.
- **Explain coverage.**
  - Report what was explored, what remains, why exploration stopped and what would unlock each blocked branch.
  - A completed pass means every known, in-scope branch was resolved or accounted for.
  - On unfamiliar sites, show counts and gaps. Only fixtures with known ground truth can support a percentage of the whole site.
- **Suggest cases.**
  - Tie each suggestion to observed screens, actions and an expected outcome.
  - Include normal, validation and edge cases where the evidence supports them. A coupon field gets a valid-discount case and an invalid-code case.
  - Name any missing code, expected discount or requirement, so the tester can supply it before execution.
- **Run and replay.**
  - The tester selects and saves cases for background execution through the existing runner.
  - Persist reusable steps, assertions and fixture references.
  - Handle sign-in or expired credentials explicitly.
  - Saved regression runs support replay with AI disabled.
- **Report.**
  - Show the expected and observed results, the decisive step, screenshots and video.
  - A pass requires evidence for the agreed outcome.
  - Report an application failure when observed behavior contradicts it.
  - Report blocked or inconclusive when Testbench lacks access, input or evidence.

## What to build on
Trace one existing run from discovery to its report first. The starting points are:
- hybridDiscovery, appModel, screenMap and its tests;
- the agent loop, the skill registry, checks and the purchase guard.

The model needs tools to:
- search the rendered page;
- inspect a region;
- act on a reference;
- read what changed.

The human-visible stream stays attached to the same browser session. Store durable locators for replay, because element references expire when a page changes. Selected cases connect to suiteRunner and replay. See docs/guides/LIVE_RECORDER_HANDOFF.md.

## Sprints
**1 · Map an unfamiliar site.**
- Demo: give only a starting URL and watch the map grow through:
  - a nested page;
  - a menu-only destination;
  - a same-URL wizard.

  Click a map entry to see its evidence.
- Score: define the expected screens and transitions before running, and compare old and new discovery on the same build. Report:
  - screens found / expected;
  - transitions found / expected;
  - duplicate entries;
  - unsupported entries.

  The target is all three difficult paths and 0 unsupported entries.

**2 · Explore forms and resume.**
- Demo:
  - reveal a conditional field;
  - trigger validation with test data;
  - pause at a missing prerequisite and resume;
  - show map-linked case suggestions, coupons included.
- Score:
  - expected branches discovered;
  - suggestions that have evidence and an independently checkable outcome;
  - resuming must not repeat a submission;
  - before/after screenshots of the conditional field.

**3 · Execute and report.**
- Demo: select 2 generated cases and run them in the background, with screenshots and video. Then replay the saved cases with AI disabled.
- Score:
  - a working fixture and a broken copy each get the correct verdict;
  - 0 false passes;
  - 0 model calls during strict replay;
  - a blocked-input run is shown separately.

For each sprint:
- Repeat the demo on a held-out website, with no site-specific selectors or prompts.
- Record the model deployment, calls, tokens and time alongside correctness.
- Label fixture scores and held-out observations separately.

## User choices (2026-12-04)
- **Fixture:** Greenleaf Grocer, local, realistic, with sign-in.
- **Held-out:** Northwind Library, local, built once and never tuned.
- **Map UI:** the Agentic panel.
- **Model:** azure:main only, with the comparison later.
- **Build order:** all 3 sprints back to back, with minimal targeted tests; regression testing after.
- **Harness:** a new explorer skill on the agent loop, keeping all its guards. The old crawler stays as a fallback.
- **Storage:** run files on disk under runs/; no Supabase now.
