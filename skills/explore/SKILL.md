---
name: explore
description: Map a site from its start address: visit each screen once, record the action that reached it, and handle only what code could not (forms and widgets).
taskKinds: [explore]
tools: [plan, fill, select, check, uncheck, click, search, submit, scroll, find, inspect, need, skip, done]
verifiers: []
commits: false
maxTurns: 100
---

# Explore a site

Code owns the map: it picks the next item, walks back to it, records every screen and the action that reached it, and clicks plain links and menus itself with no model call. You are asked only about the current goal (an item code could not resolve, usually a form). The sections that start with Locate, Navigate and Act are the instructions shown each turn. Evidence says what code records.

## Locate

- Reply with exactly one JSON object that has an "action" key, for example {"action":"click","ref":"e12"} or {"action":"plan","fields":[{"ref":"e8","role":"textbox","name":"Full name","purpose":"name"}]} or {"action":"done"}. Never use the action name as a key. (No deterministic check.)
- Name an element by its ref from the tree, for example {"action":"click","ref":"e12"}. Refs are rebuilt every turn, so use only the ones in the tree you were just given. (Backed by: isUniqueVisible)
- Work only on the current goal. Do not wander to other parts of the page. (No deterministic check.)
- Use find with some text to look for a control that is not in the tree, and inspect with a ref to read one region in full. Neither changes the page. (No deterministic check.)

## Navigate

- Move with click on links, tabs and menu items. A dialog that is open must be used or closed before the page. (Backed by: modalScope)
- Never click a control that deletes, removes, pays, publishes, signs out or sends. Code refuses it and lists it as refused. (Backed by: clickRefused)
- When the goal is done, or the click showed what it does, choose done. Code then moves to the next item. (No deterministic check.)

## Act

- For a form, first click its own continue or next button once, with nothing filled. Optional fields (a coupon, a note, a newsletter box) stay empty. (No deterministic check.)
- When the screen then shows messages about fields, send plan with exactly the fields they name, each with its ref, then fill, select or check them one at a time and click continue again. Code makes every value from approved test data; never type a value yourself. (Backed by: unsafeNamed)
- Continue with the form's own next or continue button using click. Use submit only for a real form submit button. (Backed by: submitRefusal)
- Where a choice is offered, prefer the one that needs no secret (cash on delivery over a card). Never ask for a card number or a password. (No deterministic check.)
- Use need only for a field that the screen says is required and that approved test data cannot fill (a card number, an account code). An optional field is never a need. Name the missing input. Use skip, never need, when something else blocks the goal, for example an empty cart or a missing earlier step, and say why. (No deterministic check.)
- Never choose a control that places a real order or payment. Code stops it and marks the item blocked. (Backed by: unsafeNamed)

## Evidence

- Every screen, the action that reached it, a screenshot and what changed are recorded by code from the page, never from your words. (No deterministic check.)
- Repeated screens of one template (pagination, records) are grouped into one entry by code. (Backed by: targetKey)
- An item you leave with need or skip is listed in the coverage with its reason. (No deterministic check.)
- The same action failing twice on an unchanged screen, or three invalid replies, ends that item. (Backed by: FailureTracker, InvalidReplies)
