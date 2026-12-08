# G2 (Tech Lead, lite): live-fix regression, round 3 (post-merge)

Diff 8605174..9016d8d in tb-s3a-live-fix. Reported test results: values 36, wander 23, forms 26, generalAgent 47, tsc clean. I did not re-run them.

## The code fix (fillForm.ts) is correct

- **Why the run no longer stops.** `NoProgress.proposed` stops the run when the same proposal is made twice on the same screen state, and that state includes the Progress line.
  - The first refused Sort plan now adds `skipped: ["Sort products"]` to the Progress line, so the screen state changes. The model gets one more turn with the new note.
  - A third identical plan still stops the run. That is correct: a model that keeps ignoring the note should not loop.
- **No growth or noise.**
  - `skipped` is de-duplicated.
  - It is omitted from Progress when empty, so the prompts of runs that never skip are unchanged.
  - It is reset by `newFormState`.
- **The new test** replays the live order of events: start signed in, plan Sort twice, then six same-named Add to cart buttons, then the fills. It asserts Passed, the fills Test, User and 12345, and no Sort step. The test from r2 changed only its expected note text.

## REVISE

1. **skills/general/SKILL.md:17: the new wording goes beyond the regression and adds a risk the tests cannot see.**
   - The new rule is "list the visible inputs ... that the goal names a value for or that are required".
   - Many sites check fields in JavaScript only, with no `required` or `aria-required`. saucedemo's checkout form is one: it shows "Error: First Name is required" only after Continue.
   - So for a goal that names no values ("check out and finish the order"), a model that follows this rule lists nothing. It clicks Continue, gets the error, and spends turns finding its way back. Before this change it planned and filled every field with test data.
   - Every test uses a scripted model that never reads SKILL.md, so the 47 generalAgent passes say nothing about this line.
   - The regression is already fixed in code by the Progress entry and the note, so the playbook change is not needed for it.
   - Change: describe what the code enforces instead:

     > Then list every visible input of the form the goal fills (textbox, combobox, checkbox, radio) with its role, exact name and purpose, never a button. Leave out a list outside any form that the goal does not name, such as a sort order. A screen with no such input needs no plan: click the control for the next goal step.

   - Why: this keeps form filling as it was for goals with no named values, and still steers the model away from the Sort list.

## Non-blocking

- **fillForm.ts:406.** The note says "there is nothing to fill on this screen" whenever this plan action contained only refused lists.
  - If an earlier plan on the same screen still has fields to fill, the note sends the model to "click the control for the next goal step" instead of the next fill.
  - The submit guard's `unfilled` check would catch a premature submit, so this costs turns, not correctness.
  - A cheap fix: when `f.plan` has fields not yet filled, end the note with `next()` instead of the click hint.

REVISE
