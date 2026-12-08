# Finding the right control: snapshots and refs

Research for the discovery spec row: "How should a small model find a control on a large page?" Date: 2026-12-05. This is a report only. No product code was changed and nothing was switched.

## Short answer

- **The logged runs show no wrong-control clicks by the model.** Across 111 model turns, the replies name 133 refs. Every ref exists in the tree the model was given. 37 of those refs came with a role or name, and none of the 37 contradicts its target. The other 96 were bare refs, which cannot be checked this way. The failures were reply shapes, one schema bug, and feedback loops. A new snapshot format fixes none of them.
- **The `inspect` tool has never worked.** Its schema is `/^ed{1,4}$/`, with the backslash missing (`src/agent/actions.ts:51`). That pattern rejects `"e6"`. Both `inspect` calls in the runs failed with "ref: Invalid".
- **`find` hands out wrong refs, though it did no harm in these runs.** The model never called `find` in the 111 turns. For duplicate names it gives every hit the first ref. For example, it returned 10 "Add to cart" hits that all said `[e12]`. It never returns a ref for a radio or checkbox. It also cannot give a ref to anything past the 16,000-character cut. On a 220-card page, 135 of 451 controls (30%) had no ref. This matters for large pages, not for the fixtures.
- **Today's refs are positional.** After a small change on the page, 36% of the earlier refs point at a different control. For example, opening the Account menu turns the old "Plain yogurt" ref into "Sign out". The never-click guard would refuse that click. Element-bound refs, as used by Playwright MCP and agent-browser, cannot point at a different control: a stale one stays right or fails. That is by design, and my emulation confirms it. This does no harm today, because the loop rebuilds refs every turn and runs only the first action. It matters once you want diffs or several actions per reply.
- **The size of the tree matters less than it looks.** The tree is 15–22% of each prompt. An MCP-style tree is 58% larger. An agent-browser `-i` tree is 39% smaller, which saves about 100–160 tokens per turn.
- **What to do, in order:**
  1. Fix the regex.
  2. Make `find` grep the annotated tree over the whole page, so it returns correct refs.
  3. Adopt element-bound refs only together with snapshot diffs.
  4. Do not adopt a full MCP-style snapshot.

## How the two projects work

| | This app today | Playwright MCP | Vercel agent-browser |
|---|---|---|---|
| **Snapshot** | Playwright 1.49 `body.ariaSnapshot()` YAML. Code cuts it at 16,000 chars (`src/agent/loop.ts:323`), then `annotate()` puts `[eN]` in front of each control (`src/explore/page.ts:139`). | Playwright's `ariaSnapshot({ mode: "ai" })` YAML ([tab.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/tab.ts)). It includes `generic` nodes, `[ref=eN]` on every visible element that takes pointer events, `[cursor=pointer]`, `[active]` and `/url`. A distiller unwraps nameless single-child wrappers ([ariaSnapshotDistiller.ts](https://github.com/microsoft/playwright/blob/main/packages/injected/src/ariaSnapshotDistiller.ts)). | Built from Chrome's own accessibility tree over CDP, in Rust ([snapshot.rs](https://github.com/vercel-labs/agent-browser/blob/main/cli/src/native/snapshot.rs)). `-i` keeps only ref'd nodes: controls, cells, named headings and regions. A control whose name is empty or shared gets a `hint="in:<row text>"` ([snapshots.mdx](https://github.com/vercel-labs/agent-browser/blob/main/docs/content/docs/snapshots.mdx)). |
| **Ref lifetime** | Rebuilt every turn by counting lines, so a ref is a position. The skill says so: "Refs are rebuilt every turn". | Stamped on the element as `{role, name, ref}`. It is reused while the role and name stay the same, and the counter only grows (`computeAriaRef` in [ariaSnapshot.ts](https://github.com/microsoft/playwright/blob/main/packages/injected/src/ariaSnapshot.ts)). | Bound to the DOM node (backend node id) for the life of the document and never recycled. A replaced document fails with "Ref @eN is from a document that is no longer loaded" ([snapshot-refs.md](https://github.com/vercel-labs/agent-browser/blob/main/skill-data/core/references/snapshot-refs.md)). |
| **Search** | `find` does a DOM text search: 10 hits, each with role, name and nearest heading. It looks up a ref by role and name (`src/explore/page.ts:188`). | `browser_find` greps the AI snapshot text. Each match comes with ±3 lines and its ancestor path. There is no cap unless `maxResults` is set ([find.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/find.ts)). After an action, the snapshot goes to a file and the reply carries only a link. The model then searches it or asks for it. This is from reading [response.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/response.ts) (`snapshotToFile`); I did not run it. | There is no grep. `find role/text/label …` acts directly. `snapshot -s <selector>` and `snapshot @eN` scope the tree ([commands.mdx](https://github.com/vercel-labs/agent-browser/blob/main/docs/content/docs/commands.mdx)). |
| **Diff between turns** | Code writes a "Changed after your last action: + link X; - link Y" line from page facts. | None. | `diff snapshot` is a line diff against the last snapshot ([diffing.mdx](https://github.com/vercel-labs/agent-browser/blob/main/docs/content/docs/diffing.mdx)). `snapshot --delta` returns only the changed lines. |
| **How a click finds the element** | `rewrite()` turns the ref into role, name and nth (`src/explore/run.ts`). The loop then calls `getByRole(role, {name, exact})`, takes the nth among visible matches, and requires exactly one (`src/agent/loop.ts:460`). | `page.getByRef(ref)` uses the `aria-ref` engine. It takes the element from the last snapshot only if it is still attached; otherwise it fails with "Ref eN not found in the current page snapshot" ([injectedScript.ts](https://github.com/microsoft/playwright/blob/main/packages/injected/src/injectedScript.ts)). `locator.normalize()` then writes a lasting locator for the "Ran Playwright code" output. | First the cached backend node. If that node was replaced, it falls back to role and name, but only when the ref was unique. With duplicates it refuses ([element.rs](https://github.com/vercel-labs/agent-browser/blob/main/cli/src/native/element.rs), `find_node_id_by_role_name`). |

Versions: Playwright MCP 0.0.86 pins Playwright `1.66.0-alpha-2026-11-18`. agent-browser `main` was last pushed 2026-12-04 and is written in Rust. This repo runs Playwright **1.49.0**, which has no `mode: "ai"`, no `getByRef` and no `aria-ref` engine. I checked `node_modules/playwright-core/lib/generated/injectedScriptSource.js`.

## Measurements on the same Chromium

**Method.** The script is `research/discovery-research/snap-compare.ts`. It uses the repo's Playwright 1.49.0 Chromium and the local fixtures only. It signs in with the fixture test logins, imported from the fixture server modules and never printed. It drives the cart and the checkout Continue clicks. It never presses Place order, Reserve room or Confirm renewal.

- **app**: the explore loop's own pipeline: `tickState`, the 16k cut, then `annotate`.
- **pw**: raw `ariaSnapshot()`, with no refs.
- **MCP\*** and **AB\***: *emulations*. I rebuilt each scheme in the page from Chrome's accessibility tree, with refs stamped on elements by each project's rules. Sizes are approximate, about ±20%.
- **Tokens**: characters ÷ 4.

Raw snapshots and `results.json` are in `research/discovery-research/snap-out/`.

### 1. Size, and whether every control has a usable ref

"Controls" means the visible interactive elements in Chrome's accessibility tree. For **app**, "usable ref" means the ref resolves, the way the loop does it, to exactly that element.

| Page | Controls | app chars (≈tok) | pw raw | MCP\* | AB\* `-i` | app refs usable | MCP\* / AB\* refs |
|---|---|---|---|---|---|---|---|
| Greenleaf home | 10 | 830 (208) | 779 | 1,426 | 418 | 10/10 | 10/10, 10/10 |
| Greenleaf product | 16 | 1,095 (274) | 1,008 | 1,746 | 630 | 16/16 | 16/16 |
| Greenleaf checkout · Cart | 10 | 1,197 (299) | 1,146 | 1,793 | 649 | 10/10 | 10/10 |
| Greenleaf checkout · Delivery (calendar) | 47 | 2,152 (538) | 1,869 | 3,467 | 1,548 | 47/47 | 47/47 |
| Greenleaf checkout · Payment | 11 | 1,011 (253) | 926 | 1,500 | 528 | 11/11 | 11/11 |
| Northwind physics | 8 | 663 (166) | 623 | 1,292 | 360 | 8/8 | 8/8 |
| Northwind my loans | 7 | 971 (243) | 936 | 1,491 | 733 | 7/7 | 7/7 |
| Northwind reserve · room | 9 | 895 (224) | 808 | 1,351 | 522 | 9/9 | 9/9 |
| Northwind reserve · time slot | 11 | 1,038 (260) | 929 | 1,522 | 627 | 11/11 | 11/11 |
| Northwind reserve · confirm | 8 | 814 (204) | 774 | 1,309 | 476 | 8/8 | 8/8 |
| **10 real pages, total** | 137 | **10,666** | 9,798 | **16,897 (+58%)** | **6,491 (−39%)** | **137/137** | 137/137 |
| SYNTHETIC: loans with 60 rows | 65 | 10,119 | 9,738 | 12,905 | 10,383 | 65/65 | 65/65 |
| SYNTHETIC: home + 220 cards | 451 | 18,141 (cut; whole 22,923) | 22,923 | 43,645 | 25,236 | **316/451** | 451/451 |

The two synthetic pages are fixture pages with rows or cards added in the browser, so I could test scale. They are labelled as such.

What this shows:
- On real pages, today's refs are complete and correct: 0 unresolved and 0 nth mismatches.
- The only coverage gap is the 16k cut. `afterSnapshot` gets the cut text (`src/agent/loop.ts:332`), so `annotate` makes no refs past it.
- Prompt share, from the run turn files: the tree averages 1.0k, 1.6k and 1.2k chars in prompts that average 6.7k, 7.3k and 6.4k. That is **15%, 22% and 19%** of the prompt. A 39% smaller tree therefore saves only about 6–9% of a prompt.

### 2. Ref stability after a small change, and diff size

For each change I took refs from the snapshot *before* the change and used them *after* it. Each ref either still hits the same control, hits a different control ("misdirected"), or no longer exists ("gone"). Diff lines count the added plus removed lines between the two snapshots. For comparison, "pw" is the raw snapshot without refs.

| Change | app: same / misdirected / gone | MCP\* | AB\* | Diff lines app / MCP\* / AB\* (pw) |
|---|---|---|---|---|
| Greenleaf home: open Account menu | 7 / **3** / 0 (old "Plain yogurt" ref → "Sign out"; the never-click guard would refuse it) | 10/0/0 | 10/0/0 | 12 / 7 / 5 (6) |
| Product: click Delivery tab | 16/0/0 | 16/0/0 | 16/0/0 | 9 / 9 / 5 (9) |
| Delivery: tick "Deliver to a different person?" | 12 / **35** / 0 | 47/0/0 | 47/0/0 | **79** / 11 / 4 (9) |
| Payment: tick "Test card" | 9 / **2** / 0 (old "Place order" → "Back") | 11/0/0 | 11/0/0 | 9 / 8 / 3 (5) |
| Payment: back to "Cash on delivery" | 9 / **2** / 1 | 11/0/1 | 11/0/1 | 11 / 8 / 5 (7) |
| Physics: open Profile menu | 5 / **3** / 0 | 8/0/0 | 8/0/0 | 12 / 7 / 5 (6) |
| Loans: click Renew (dialog opens) | 7/0/0 | 7/0/0 | 7/0/0 | 8 / 9 / 6 (8) |
| Reserve room: tick "Study room A" | 9/0/0 | 9/0/0 | 9/0/0 | 2 / 2 / 2 (2) |
| Reserve slot: tick "Accessibility needs" | 9 / **2** / 0 (old "Next" → "Back") | 11/0/0 | 11/0/0 | 10 / 8 / 3 (6) |
| **Real-page total** | **47 of 131 misdirected (36%)** | **0** (by design) | **0** (by design) | |
| SYNTHETIC 220 cards: open Account menu | 7 / **309** / 0 | 451/0/0 | 451/0/0 | **626** / 7 / 5 (6) |

The 0 for MCP\* and AB\* follows from the design, which the emulation copies. A ref stamped on an element can only stay on that element or fail. It is not a measured property of the real tools.

Two conclusions:
- **Any control inserted above others shifts every positional ref below it.** A menu in the header shifts the whole page.
- **Positional refs make a snapshot diff useless.** On the 220-card page, the diff is 626 of 642 lines. With element-bound refs it is the same 5–7 lines the content change itself produces. So stable refs are a *prerequisite for diffs*, not a fix for wrong clicks. No stale ref reaches the page today.

### 3. Search: `find` today vs. an MCP-style `browser_find` over the snapshot

The `browser_find` logic is ported from [find.ts](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/tools/backend/find.ts) and run over the emulated snapshot.

| Page, query | app `find`: hits / with ref / distinct refs / chars | MCP-style find: matches / with ref / chars |
|---|---|---|
| Delivery, "Continue" | 1 / 1 / 1 / 60 | 1 / 1 / 521 |
| Payment, "Cash on delivery" (a radio) | 1 / **0** / 0 / 54 (returns the label as `text`) | 2 / 1 / 382 |
| Reserve slot, "Accessibility" (a checkbox) | 1 / **0** / 0 / 66 | 2 / 1 / 434 |
| Loans, "Renew" (2 buttons) | 2 / 2 / **1** / 94 (both say `[e6]`) | 4 / 4 / 604 |
| SYNTHETIC loans ×60, "Renew" | 10 / 10 / **1** / 438 | 120 / 120 / 12,018 |
| SYNTHETIC 220 cards, "Add to cart" | 10 / 10 / **1** / 688 | 220 / 220 / **42,426** |
| SYNTHETIC 220 cards, "Load more" (past the 16k cut) | 1 / **0** / 0 / 77 | 1 / 1 / 508 |

There are three causes in `src/explore/page.ts`:
- **Duplicate hits share one ref.** `findText` picks the *first* ref with the same role and name (line 191). Every duplicate hit therefore points at the first control, so 9 of 10 hits carry the wrong ref.
- **Radios and checkboxes get no ref.** `FIND` maps every `<input>` to `textbox` (line 171). It also matches the label text, not the input.
- **Controls past the cut get no ref.** The refs come from the cut tree.

An MCP-style grep over the tree fixes all three, because the ref sits on the matching line. It needs a default cap, though: uncapped, it returned 42k chars for "Add to cart".

The model made **0 `find` calls** in the 111 logged turns. These defects therefore caused no harm in the runs. They will matter once pages are large enough that the model needs `find`.

A model can still click by role and name without a ref, because the schema accepts it. So a missing ref slows the model; it does not block it.

### 4. Duplicate names ("Renew", "Add to cart")

| Group | Count | What the model sees today | AB\* hints | Address the app saves for replay |
|---|---|---|---|---|
| Loans "Renew" | 2 | The row line above each button (`row "Six Easy Pieces … Renew"`); the ref resolves by nth | 2 unique `in:` hints | 2/2 row-scoped |
| SYNTHETIC loans "Renew" | 60 | Same | 60 unique | 8/8 sampled row-scoped |
| SYNTHETIC "Add to cart" | 220 | The list item above each button; only 153 have refs (16k cut) | 220 unique | 8/8 sampled card-scoped |

The "Renew clicked with nth" in the Northwind run was a **code** click (turn 9, `code: true`), not a model choice. The saved step does not keep the nth. `runs/…13618727/explore/map.json` transition `t10` stores `tr:has(:text-is("Six Easy Pieces")) >> internal:role=button[name="Renew"s] >> visible=true`, made by `controlIdentity()` in `src/agent/identity.ts`.

So the replay address is already free of nth. agent-browser's hint would only repeat row text the tree already shows.

## Replay of the logged turns

The script is `research/discovery-research/replay-turns.ts`. For each model turn it:
- rebuilds the refs from the recorded tree with today's `annotate()`;
- checks every ref in the reply, and any role or name sent with it;
- runs the reply through today's `rewrite()` and the action schema.

**Totals (3 runs):**
- 111 model turns and 133 refs named.
- **0 refs missing from the tree.**
- 37 refs came with a role or name. **None of the 37 contradicts its target.** The other 96 were bare refs. Each resolved to a control that fits the goal; the radio refs in the ping-pong, for example, always hit the radio named.
- So, **0 wrong-control clicks**.
- 0 `find` calls and 2 `inspect` calls.
- 15 replies were rejected at the time. With today's code, 10 pass and 5 still fail.
- 11 replies packed several actions.

The early run (`…b141bf05`) had no invalid-ref clicks either. Its rejected replies were shape errors.

| Turn(s) | What happened | Class | Would a searchable snapshot have prevented it? | Would element-bound refs? |
|---|---|---|---|---|
| Northwind #9 (code) | "Renew" clicked with nth 1 | Code click on a duplicate | No | No. The saved step is already row-scoped (above). |
| Northwind #16, #23, #27; early #62, #74, #75 | `{"check":[…],"click":…}`, or a tool name used as the key | Reply shape | No | No. **Handled by today's `rewrite()`.** |
| Northwind #21, #25 | `"sequence"` of 5 steps; `plan` with step objects | Reply shape | No | No for the rejection. If the steps had been run, see the row below. |
| Northwind #21, #23, #25, #27; Greenleaf #26 | Multi-action replies whose *later* ref was taken before a tick revealed a field | **Latent misdirection.** After the tick, `e11` is "Back", not "Next" (×4), and `e47` is the calendar day "31", not "Continue" (×1). | No | **Yes**, if the loop ever ran several actions per reply. Today it runs only the first, so nothing went wrong. |
| Northwind #37, Greenleaf #36 | `inspect e6` / `inspect e8`, rejected with "ref: Invalid" | Schema bug `/^ed{1,4}$/` | No | No. Fix the regex. **Still open.** |
| Greenleaf #33–#38 (Payment step) | `e8` → "Cash on delivery", `e9` → "Test card", `e8` again, `inspect e8` (rejected), `e9`, then `e11` → "Place order" | Every ref hit the control it named. Place order followed the code's own feedback ("press the form's continue or final button"). The Test site rule let it through, as the skill intends, and the map records the item as done. The two "changed nothing" notes in these runs (Greenleaf #32, Northwind #36) followed correct Continue/Next clicks that did advance the step. | No | No. The only failure here was the `inspect` regex. |
| Early #34–#102 | Payment radio ping-pong, 58 × "Ticked. Try the group's other options once each" | Feedback loop. The refs were right every time (`e8` and `e9` never moved). | No | No. Later runs fixed the feedback ("Every option has now been tried"). |
| Early #71 | `{"action":"check","refs":["e8","e9"]}` | Reply shape | No | No. **Still open.** |
| Early #52, #103 | `{"skip":"<text>"}`; `why` over 200 chars | Reply shape | No | No. **Still open.** |
| Northwind i20 (time slot) | 15 turns on one form | Mix of the shapes above (7 rejected replies) and re-ticking | No | No |

## Recommendation

1. **Fix the `inspect` regex.** In `src/agent/actions.ts:51`, change `/^ed{1,4}$/` to `/^e\d{1,4}$/`.
   - Effect: `inspect` starts working (2 of 2 calls failed). Each failure also counted toward the three-invalid-replies limit that ends an item.
   - Tokens: none.
   - Effort: one line plus one test.

2. **A `find` that returns correct refs.** This is not search-first, because the tree is still shown every turn. It is a fix for large pages; the model never called `find` in the logged runs. Make `find` grep the annotated tree, MCP `browser_find` style:
   - each match line comes with its ancestor path and ±2–3 lines of context;
   - results are capped at about 10, with "N more";
   - build refs over the *whole* snapshot, and cut only what the prompt shows.

   Expected effect, measured above:
   - every duplicate hit gets its own correct ref (today 1 distinct ref for 10 hits);
   - radios and checkboxes become findable with a ref (today 0 of 2);
   - controls past 16k get refs (today 316 of 451 on the 220-card page).
   - Wrong clicks: from "possible on any duplicate-heavy page" to none by construction. Wrong clicks in the logged runs: still 0.
   - Tokens: no change per turn; a `find` reply grows from 50–700 to about 400–600 chars.

   Files:
   - `src/explore/page.ts` (`findText`, `FIND`, `annotate`)
   - `src/agent/loop.ts` (hand the whole snapshot to `afterSnapshot`, keep the 16k cut for the prompt)
   - `src/agent/skills/explore.ts` (`afterSnapshot`, `find`, `inspect`)
   - `skills/explore/SKILL.md` (Locate rule)

   Effort: about one day.

3. **Element-bound refs, but only together with diffs** (or if the loop is to run several actions per reply). Stamp each control with its ref in the page, MCP style: keep it while the role and name stay the same. Resolve a ref to its element first. Keep role, name, nth and `controlIdentity` for the recorded step.
   - Effect: stale refs fail or stay right instead of being misdirected (36% → 0% in the fixture changes; the 0 holds by design). A "changed since last turn" diff shrinks from 79 to 4–11 lines (Delivery) and from 626 to 5–7 lines (220 cards). That makes a diff-only turn possible on large pages.
   - Wrong clicks today: about 0, since none reached the page.
   - Files: `src/explore/page.ts`, `src/explore/run.ts` (`rewrite`), `src/agent/loop.ts` (resolve by ref), `src/agent/skills/explore.ts` (`env.changed`).
   - Effort: 2–3 days.
   - The alternative is to upgrade Playwright to a version with `ariaSnapshot({mode:"ai"})`, `getByRef` and `normalize()`. That is a much larger change; this repo is on 1.49, MCP on 1.66-alpha. Not now.

4. **Do not adopt the MCP full snapshot as the per-turn view.** It is 58% more characters on the fixture pages and fixes none of the logged failures. An agent-browser-style `-i` view is −39%, about 100–160 tokens per turn. It is optional and low priority:
   - it drops paragraphs and labels the model reads;
   - its hints make it larger than today's tree on duplicate-heavy pages (+3% on 60 loans);
   - the app already sends validation messages separately.

The larger sources of wasted turns are not about snapshots. They are the 5 reply shapes that are still rejected, and form feedback loops. They are listed above for whoever owns `rewrite()`.

## Minimal experiment to prove it

- **Offline, no model, minutes.** After each change, rerun:
  - `node --import tsx ../research/discovery-research/snap-compare.ts`
  - `node --import tsx ../research/discovery-research/replay-turns.ts <runIds>` (both from `wt-disc-s1`)

  Pass when:
  - `find` gives 10 distinct correct refs for 10 duplicate hits;
  - radios and checkboxes come back with refs;
  - 451 of 451 controls on the 220-card page have refs;
  - stale-ref misdirection is 0 (step 3 only);
  - the 5 still-rejected replies are unchanged or fewer.

- **Online A/B on the fixtures only.** Run Greenleaf and Northwind explore 5 times each with gpt-4.1-mini and with gpt-5-mini.
  - Arm A: today. Arm B: steps 1 and 2.
  - Add one large-page item: the 220-card list with "Load more products" past the cut. Without it the model has no reason to call `find`, and the arms will not differ.
  - Measure per item:
    - wrong-control clicks (the ref's target ≠ the role or name in the reply, or a stale ref);
    - invalid replies;
    - turns to done (Northwind i20 baseline: 15);
    - items done or stuck;
    - model calls;
    - prompt tokens.
  - Arm B wins if wrong clicks stay 0, the large-page item succeeds ≥ 9/10 via `find`, and turns and tokens rise by no more than 5%.
  - Try step 3 (Arm C: element-bound refs plus a diff block) only after Arm B passes.

## Limits

- The MCP\* and AB\* columns are emulations on Playwright 1.49 and Chrome's accessibility tree, not the real tools. Installing them was out of scope. The real MCP distiller removes more repeated names, so treat its sizes as ±20%.
- The fixture pages are small: 7–47 controls. The two large pages are synthetic additions made in the browser.
- No model was run. The wrong-click figures come from 111 logged model turns and from offline stale-ref replay.
- The first loan's due date on the Northwind fixture had already been renewed by earlier runs. This research confirmed no renewal and placed no order.

## Files

- Report: `research/discovery-research/snapshots.md` (this file)
- Measurement script: `research/discovery-research/snap-compare.ts`
- Raw output: `research/discovery-research/snap-out/` (per-page `*.app.txt`, `*.pw.txt`, `*.mcp.txt`, `*.ab.txt`, `results.json`, `run-log.txt`)
- Replay script: `research/discovery-research/replay-turns.ts`
