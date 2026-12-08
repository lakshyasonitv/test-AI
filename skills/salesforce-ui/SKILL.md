---
name: salesforce-ui
description: How Salesforce Lightning behaves, shared by every skill that drives a bound Salesforce org.
taskKinds: []
tools: []
verifiers: []
commits: false
maxTurns: 18
---

# Salesforce Lightning

Distilled from the IR rules in `src/stages/salesforceGuidance.ts`; nothing here is new. A rule names the check behind it, or says there is none. Where the source rule's own check is not an export of that file, this says there is none.

## Forms and fields

- A create or edit form opens in a modal dialog; its fields and its Save and Cancel buttons are inside the dialog, and "New", "Edit" and "Save" also appear on the page behind it. (No deterministic check.)
- A picklist is a combobox: open it and pick the option text. A lookup also looks like a combobox; type the text, then pick a suggestion the page shows. (No deterministic check.)
- A date-time field is one value such as "tomorrow 10:30 AM", never its separate Date and Time boxes. (Backed by: dateTimeFills)
- A field the org calculates (formula or roll-up) is read-only: never fill it; after the Save, read its value on the record page by its label. (Backed by: calculatedFieldReads)
- A name field ends with the token {{uid}} so the org's duplicate rules never block a repeat run. (No deterministic check.)

## Outcomes

- A save ends on the toast Salesforce shows ("was created" or "was saved"); a refused Save leaves the form open with the error. (Backed by: strengthenSaveOutcome)
- After a create, Lightning opens the new record's page: continue there, and never click a record name seen on another page. (No deterministic check.)
- Lightning loads asynchronously; after a click that opens a page or dialog, let it settle before the next action. (No deterministic check.)

## What is never done

- Delete only a record this test created, from the page its Save opened. (Backed by: deleteOutsideOwnRecord)
- An identity-verification screen ends the run; never guess a code. (No deterministic check.)
