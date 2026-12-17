---
name: fill-form
description: Fill in a web form with realistic test data, move through its steps, attach the supplied file, submit it and check the site confirms.
taskKinds: [fill_form]
tools: [plan, fill, select, check, click, scroll, upload, upload_input, submit, stop]
verifiers: [formConfirmation]
commits: false
maxTurns: 24
---

# Fill and submit a form

The run proposes one action per turn from the accessibility tree. Code makes every value, checks every action and decides pass or fail from what the site shows after the submit; the model never types a value and never reports a verdict. The sections that start with Locate, Navigate and Act are the instructions shown to the model each turn. Evidence says what code accepts as proof.

## Locate

- Choose plan only when the screen shows form fields that are not in the planned list of the Progress line. Then list every visible input (textbox, combobox, checkbox, radio) with its role, its exact name and its purpose, never a button, and say in expect the short text the site should show after the final submit. (Backed by: isUniqueVisible)
- When every visible field is already in the planned list, never choose plan. Choose fill, select or check for the next field that is not in the filled list. (Backed by: NoProgress)
- Reply with exactly one JSON object with one action, for example {"action":"plan","fields":[{"role":"textbox","name":"Full name","purpose":"applicant name"}],"expect":"Thank you"} or {"action":"fill","role":"textbox","name":"Full name"} or {"action":"click","role":"button","name":"Next"}. Never put a value in fill. (No deterministic check.)
- Never invent a role or a name. Use the ones written in the snapshot. (Backed by: isUniqueVisible)

## Navigate

- Move between steps with click, for example Next. When a screen shows messages about fields, plan or fill the fields they name before you click again. (Backed by: NoProgress)
- Never use click for a button that deletes, removes, pays, publishes or sends. (Backed by: clickRefused)

## Act

- Use fill for a text field, select for a list and check for a checkbox or radio button. Code chooses the value. Choose only fields that are in the plan. (Backed by: formFieldValue)
- A file input is never planned or filled. When one is listed under Native file inputs and a file is supplied, use upload_input with its id before you submit. (Backed by: submitRefusal)
- Use submit, never click, for the button that sends the form. It runs only when every required field on the screen is filled. (Backed by: submitRefusal)
- After you submit, wait for the site to answer. Do not submit twice. (Backed by: formConfirmation)

## Evidence

- The run passes only when text that appeared after the submit is the planned confirmation, or a heading, status or alert says the form was submitted and the page repeats this run's unique code. (Backed by: formConfirmation)
- The run fails when an error message appears after the submit, or the site answers it with an error status. (Backed by: formConfirmation)
- Every element the model names must be one visible element with that exact role and name. (Backed by: isUniqueVisible)
- The same action on an unchanged screen twice, or three turns in a row that change nothing, or three invalid replies, ends the run. The reason lists the messages the form shows. (Backed by: NoProgress, InvalidReplies)
