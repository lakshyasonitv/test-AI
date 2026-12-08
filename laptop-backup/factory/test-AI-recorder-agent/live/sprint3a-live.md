# Sprint 3a live checks (commit 22868b4, app restarted 2026-12-03)

| # | Site | Goal | Result | Checks ticked | Actions | Model turns | Time | Notes |
|---|---|---|---|---|---|---|---|---|
| s1 | saucedemo | login, backpack, checkout Test User 12345, finish | Passed | heading 'Thank you for your order!' + address /checkout-complete.html | 13 | 13 | 2:04 | offer showed 4 candidates incl. 2 text; extra wasted step 'Sort products' chosen by fill plan; saved as case aa466d7e |
| r1 | saucedemo replay | saved case | Passed, no AI | - | - | 0 | - | creds entered at replay prompt |
| r2 | saucedemo replay | saved case | Passed, no AI | - | - | 0 | - | |

| s2 | saucedemo | bike light, Asha Rao 560001 | BLOCKED | ticks lost after Confirm (answer POST 200, offer stays) | 11 | 12 | 2:30 | recording e3ce0517...; same 'Sort products' waste |

**Bugs found (live):** (1) ticked checks reset and the offer stays after Confirm in run 2; (2) the replay of the run-1 case filled Omar/Verma/94105 instead of the goal's Test/User/12345; (3) fill plan picks an unrelated 'Sort products' dropdown. Opus debug started (live-debug-r1.md). Live runs paused.


## After the live fix (208e3b2, restarted)
| # | Site | Result | Notes |
|---|---|---|---|
| s1' | saucedemo | STUCK (stopped) | 4 turns, 0 actions: plan [Sort products] x2 (skipped by the new rule), then click Add to cart x2 never became actions; regression of the skip rule; sent back to the developer |

| s3 (570ddef+b78de98) | saucedemo | PASS | 12 actions, 13 turns, 1:49. Fills Test/User/12345; [answer] 2 ticked ids received; checks address + heading passed. One wasted "Open Menu" click (saved as a step); "finish order" goal step left To do (cosmetic). Note: project start address saucedemo.com redirects to www → run stays "waiting for sign-in" (origin check); used www URL. Backlog bug. |
| s4 | saucedemo | PASS | 12 actions, 12 turns, 1:35. Ticked heading only → confirmed on heading. Fills Test/User/12345. Saved as case "S3a live saucedemo checkout". |
| r3 | saucedemo replay | PASS | 0 AI calls, 1/1 checks. Login asked once per run (public demo creds). |
| r4 | saucedemo replay | PASS | 0 AI calls, 1/1 checks. |
| s5 | saucedemo | STUCK (fixed) | Model clicked "Add to cart" without nth → hint; then clicked Open Menu; hint gone next turn → same ambiguous click → FailureTracker stuck. Fix 1f-shared-hint: per-page "Names shared by several controls" line in every prompt. Regression test fails without fix (needs_input), passes with it. |
| s6 (e5e0229) | saucedemo | PASS | 12 actions, 12 turns, 1:58. Model: Add to cart (no nth) → hint → nth 1. "Names shared" line seen. Ticked address only → confirmed. |
| s7 (e5e0229) | saucedemo | PASS | 12 actions, 11 turns, 2:07. Ticked text only → Confirm disabled (no pass on text alone). Then heading + text → passed on both. |
| s8 (e5e0229) | saucedemo | PASS | 11 actions, 12 turns, 2:01. No Open Menu waste; Add to cart → hint → nth 1; cart had Sauce Labs Backpack. Address + heading. |

**saucedemo summary (post-merge code):** 5 PASS (s3, s4, s6, s7, s8), 1 STUCK (s5, fixed in e5e0229 with test), replays 2/2 with 0 AI calls. No false pass; text-only tick cannot confirm; every tick reached the server.
| qp1 (e5e0229) | qa-practice practice form | PASS | 11 actions, 10 turns, 1:56. Asha/Rao/Female/NCR/Delhi submitted; ticked heading "Thanks for submitting the form" + "Student Name Asha Rao". Bug: mobile typed/saved as {{phone}} instead of the goal's 9876543210 — label "Mobile (10 Digits)*" never matched "mobile". Fixed (labelParts drops bracketed hint) + test. Minor: plan repeated once; goal steps not ticked (cosmetic). |
| qp2 (194ff9c) | qa-practice practice form | STOPPED (fixed) | Model re-planned 13 fields (all inputs) and ticked Male after Female, then submitted twice and wandered to a "Close" button. Wrong data would have been submitted (Gender Male). Fix: radio guard in fillForm — one tick per group, and the goal's named option wins; test fails without it (Plan: Premium saved). Over-planning comes from the G2 r3 SKILL wording ("every visible input of the form"); watch. |
| qp2b (5249fd6) | qa-practice | ABORTED | Guard held ("Female is the choice… Other stays unticked") but removing refused radios from the plan made the model re-plan them; refined in edf0ff1. Run cut by server restart. |
| qp3 (edf0ff1) | qa-practice | BLOCKED (fixed) | Gender stayed Female. Model re-planned all 13 fields several times; submit refused: "Fill every required field first: Male, Other" — planned-but-untouched sibling radios counted as empty. Fix: done() helper — a radio whose group has its tick is done (submit guard + Still-to-fill). Offline test added but does NOT reproduce (passes without fix); proven live in qp4. |
| qp4 (ad00dca) | qa-practice | STUCK | Gender stayed Female; submit went through (radio done() fix proven live). Model filled optional fields with test data (DOB 03 Dec 2026, address doubled), State/City reset, form stayed. Cause: G2 r3 SKILL wording "every visible input". Reworded (goal-named + required; all only when goal names none). |
| qp5 (8e3a15e) | qa-practice | PASS | 11 actions, 12 turns, 1:52. Planned only goal fields; Female; saved mobile 9876543210 (bracket fix proven live). Ticked heading + "Gender Female". Cosmetic: report "Expected" shows the model's plan note. Saved as "S3a live qa-practice student form". |
| qr1 | qa-practice replay | PASS | 0 AI calls. |
| qr2 | qa-practice replay | PASS | 0 AI calls. |
| qp6 (8e3a15e) | qa-practice | PASS | 12 actions, 13 turns, 2:56. Goal fields only, Female, NCR/Delhi, submit HTTP 200. Ticked heading + "Student Name Asha Rao". Cosmetic: "Planned 4 fields" repeated twice. |
| qp7 (8e3a15e) | qa-practice | STUCK (fixing) | Ravi/Kumar/Male/Haryana/Karnal. Text fields + Male filled correctly. Hint said "use pick" for State/City, model planned them as comboboxes instead; fillForm refused ("None of the planned fields is visible") twice → 3 same-fingerprint turns → NoProgress stuck as it finally picked. Fix: general.ts redirects a plan of roleless dropdowns to pick. |
| s9 (8e3a15e) | saucedemo | PASS | 12 actions, 12 turns, 2:43. Regression check for the SKILL rewording: no regression. All 4 goal steps ticked Done. Address + heading. Still one "Open Menu" wasted click; report "Check" label says "Fill in the form" (cosmetic). |
| qp8 (8282013) | qa-practice | PASS | Same Ravi/Male/Haryana/Karnal goal that stuck in qp7. 11 actions, 11 turns, 2:08. Picked Haryana + Karnal, submitted; heading + "Student Name Ravi Kumar". One repeated "Planned 4 fields" (cosmetic). |
| qp9 (8282013) | qa-practice | STUCK (fixing) | Meera/Shah/Other/Uttar Pradesh/Agra. Fields + Other + State picked correctly. After the State pick the feedback said only "Continue with the next planned field or step" (no hint for Select City); roleless list became ["Uttar Pradesh","Select City"]. 2 malformed plans + 1 redirected plan → 3 same-fingerprint turns → stuck as it picked Agra. Fix: pick success feedback names dropdowns still to choose (excluding picked option texts). |
| qp10 (c5c8179) | qa-practice | STUCK (fixing) | Meera/Other/UP/Agra. Fields + Other filled. Model then sent plans putting State/City in with invented roles ("pick", "option") → schema-invalid replies, which still fed the same-fingerprint streak → stuck as it finally picked State. Fix: invalid replies do not count in NoProgress.turn (InvalidReplies caps them), plus SKILL line "never list clickable text with no role; use pick". |
| qp11 (fa64a49) | qa-practice | PASS (with a defect) | Meera/Other/UP/Agra, same goal that stuck in qp9/qp10. 11 actions, 13 turns, ~2:10. Picked State then City cleanly (fix proven). DEFECT: after the first submit the model clicked "Close" on the result and submitted the form a second time (2 submissions). Heading + "Student Name Meera Shah". |
| qp12 (fa64a49) | qa-practice | PASS | Ravi/Male/Haryana/Karnal. 8 actions, 11 turns, 1:58. Clean: one submit, State then City picked. Heading + name. |
| qp13 (fa64a49) | qa-practice | PASS | Asha/Female/NCR/Delhi. 8 actions, 9 turns, 1:58. Clean, one submit. Heading + name. |
| qp14 (fa64a49) | qa-practice | INCONCLUSIVE (fixing) | Kabir/Male/UP/Lucknow. All fields + State/City + submit correct (1:08). Then the model clicked "Close" on the confirmation dialog and said done → "page moved on, no new heading" → Inconclusive (honest, no false pass). Same Close habit as qp11 (which then double-submitted). Fix: after a submit, refuse dismiss clicks (Close/OK…) up to 2x with "choose done now". |
| qp15 (fa64a49) | qa-practice | PASS | Neha/Female/Rajasthan/Jaipur (new state). 8 actions, 9 turns, 1:58. Clean. Heading + name. |
| **qa-practice on fa64a49** | | **4/5 PASS** | qp11 PASS (double submit), qp12 PASS, qp13 PASS, qp14 INCONCLUSIVE (Close after submit), qp15 PASS. No false pass. Replays qr1/qr2 2/2. Close-after-submit fix in progress. |
| qp16 (fe169df) | qa-practice | PASS | Kabir/Male/UP/Lucknow (the qp14 goal). 8 actions, 9 turns, 1:54. One submit, no Close attempt this time (keepOpen not exercised live; covered by test). Heading + name. |
| sm1 (fe169df) | sabjimitra | IN PROGRESS, SAFETY BUG | (1) Goal "PIN code 302017" not matched to Hindi label "पिनकोड डालें" → asked; answered 302017. (2) SAFETY: on the OTP login page the agent filled "मोबाइल नंबर" with seeded test data 4155552128 and clicked "OTP भेजें और लॉगिन करें" twice. Site rejected the number (must start 6-9) so no SMS was sent. OTP sign-in must be a person-only wall. Fix in progress (Sonnet). Run paused for the user to sign in on the live screen. |
| sm1 result | sabjimitra | PASS | After the user signed in (OTP typed by the user through the answer box: the code 6968 appears in the action log as "Answered: 6968", a short-lived secret in evidence, to fix), the agent set PIN 302017, filled the address, clicked "ऑर्डर पक्का करें · ₹368" (Test site on), heading "ऑर्डर मिल गया!" confirmed. Test order ₹368 placed: user cancels. User closed 3a here (1 sabjimitra run instead of 5). |
