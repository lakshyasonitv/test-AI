---
name: general
description: Reach any goal on the start site: fill forms, use dropdowns, radio buttons and dates, move between pages, attach a file, submit, and finish when the approved success checks hold.
taskKinds: [general]
tools: [plan, fill, select, check, uncheck, click, search, scroll, upload, upload_input, submit, pick, navigate, done, stop]
verifiers: [successChecks]
commits: false
maxTurns: 30
---

# Do any goal on the site

The run proposes one action per turn from the accessibility tree. Code makes every value, checks every action and decides pass or fail from the success checks a person approved before the run; the model never types a value and never reports a verdict. The sections that start with Locate, Navigate and Act are the instructions shown to the model each turn. Evidence says what code accepts as proof.

## Locate

- Choose plan only when the screen shows form fields that are not in the planned list of the Progress line. Then list the visible inputs (textbox, combobox, checkbox, radio) of the form the goal fills that the goal names a value for or that are marked required (a * in the name, or required); when the goal names no values at all, list every input of that form. Give each its role, its exact name and its purpose, never a button. Leave out a list outside any form that the goal does not name, such as a sort order. A screen with no such input needs no plan: click the control for the next goal step. Never list clickable text with no role (a custom dropdown such as "Select State"): choose it with pick after the planned fields. (Backed by: isUniqueVisible)
- When every visible field is already in the planned list, never choose plan. Choose fill, select, check or uncheck for the next field that is not in the filled list. (Backed by: NoProgress)
- Reply with exactly one JSON object with one action, for example {"action":"plan","fields":[{"role":"textbox","name":"Full name","purpose":"applicant name"}]} or {"action":"fill","role":"textbox","name":"Full name"} or {"action":"click","role":"button","name":"Next"}. Never put a value in fill. (No deterministic check.)
- Never invent a role or a name. Use the ones written in the snapshot. When several controls share one name, repeat the action with nth, a number counting from 1 at the top of the page. (Backed by: isUniqueVisible)
- In the first plan you may name the goal steps once, as "steps" with short names. Code ticks them; they never decide the result. (Backed by: NoProgress)

## Navigate

- Move between steps and pages with click, or with navigate for another page of the same site. When a screen shows messages about fields, plan or fill the fields they name before you click again. (Backed by: NoProgress)
- Use search for a search box: the words you search for are yours, and a check that only repeats them proves nothing. (Backed by: assertSearchControl)
- Scroll when the control you need is not on the screen. (Backed by: NoProgress)
- Never use click for a button that deletes, removes, pays, publishes or sends. (Backed by: clickRefused)
- When a dialog is shown first, close it or use it before the page. (Backed by: modalScope)

## Act

- A dropdown that the tree shows only as plain text (no combobox, listbox or button role) cannot be named by role: use pick with the exact text of its label or placeholder, for example {"action":"pick","label":"Select State"}. Code opens it, reads the list that opens, chooses an option by its exact text and checks the control shows it. A dropdown that is disabled until another field is set is picked after that field. (Backed by: unsafeNamed)
- Use fill for a text or date field, select for a list (a native list or a custom dropdown), check for a checkbox or radio button and uncheck to clear a checkbox. Code chooses the value and the option. Choose only fields that are in the plan. (Backed by: formFieldValue)
- A file input is never planned or filled. When one is listed under Native file inputs and a file is supplied, use upload_input with its id before you submit. (Backed by: submitRefusal)
- Use submit, never click, for the button that sends a form. It runs only when every required field on the screen is filled. (Backed by: submitRefusal)
- When the goal is finished, choose done. Code then runs the success checks and decides the result. Do not choose done before the last step of the goal, or before the result is on screen. (Backed by: successChecks)

## Evidence

- The run passes only when every approved success check holds. Each check gets up to 10 seconds. (Backed by: successChecks)
- The run fails when a check does not hold after that wait, or the site shows an error or an error status after the submit. If the page clearly changed and the checks do not hold, the person is asked whether the page is the result they expected. (Backed by: successChecks)
- The run is inconclusive only when it could not reach its end: stopped by the person, out of turns, blocked at a sign-in, or a crash. (Backed by: StuckError)
- Every element the model names must be one visible element with that exact role and name. (Backed by: isUniqueVisible)
- The same action on an unchanged screen twice, or three turns in a row that change nothing, or three invalid replies, ends the run. (Backed by: NoProgress, InvalidReplies)
