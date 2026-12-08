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
- Never click a control that deletes, removes, publishes, signs out or sends a message or invite. Code refuses it and lists it as refused. (Backed by: clickRefused)
- When the goal is done, or the click showed what it does, choose done. Code then moves to the next item. (No deterministic check.)

## Act

- A form is explored in this order. Code records every change it causes, with a screenshot before and after. A form gets at most 16 turns. (No deterministic check.)
- First toggle each choice once: tick each checkbox, choose each radio option and each select option one at a time, to see which fields appear. A checkbox or radio option is ticked with check and its ref directly (no plan; a click on its ref does the same), and uncheck with its ref clears a checkbox, and you may switch to another option of the same group; do the option that needs a secret or an extra value last. Never untick and retick. (No deterministic check.)
- Then click the step's own continue or next button once with nothing else filled, but only when it is a plain button; the page then shows messages. A real submit button with empty required fields is refused, so skip this for it. (Backed by: submitRefusal)
- For a coupon, promo or other code-like field, enter one made-up value and press its own apply or check button once, to see its message. Do not look for a valid code. (No deterministic check.)
- When messages name fields, send plan with exactly the fields they name (and any fields a choice revealed), each with its ref, then fill, select or check them one at a time and click continue again. Code makes every value from approved test data; never type a value yourself. Optional fields stay empty. (Backed by: unsafeNamed)
- Continue with the form's own next or continue button using click. Use submit only for a real form submit button. (Backed by: submitRefusal)
- A secret box (a card number, a password, a code) is never planned: send fill with its ref and code uses the supplied test input, or marks the item blocked when none was supplied. Use need only for a secret box or a value that code cannot make (a card number, a coupon or one-time code with no approved test data), with the field's label and why; the input is recorded and only that branch waits for it. When another option lets the form go on (a different radio choice), choose it and finish the form; the whole item waits only when nothing else is left. Never skip it. Code fills ordinary fields (name, street, city, PIN or postal code, phone, email) from approved test data: plan and fill them, and code refuses a need for them. An optional field is never a need. (No deterministic check.)
- Use skip, never need, when something else blocks the goal, for example an empty cart or a missing earlier step, and say why. (No deterministic check.)
- A form's final button (place order, pay, confirm, submit) is not in the never-click list. Once the required fields are filled, press it with submit (or click when it is a plain button). Only code decides, through the purchase guard and the Test site rule: it lets it through, or holds it and asks the person. Never skip, refuse or call need for that reason. (Backed by: destructiveNamed)

## Evidence

- Every screen, the action that reached it, a screenshot and what changed are recorded by code from the page, never from your words. (No deterministic check.)
- Repeated screens of one template (pagination, records) are grouped into one entry by code. (Backed by: targetKey)
- An item you leave with need or skip is listed in the coverage with its reason. (No deterministic check.)
- The same action failing twice on an unchanged screen, or three invalid replies, ends that item. (Backed by: FailureTracker, InvalidReplies)
