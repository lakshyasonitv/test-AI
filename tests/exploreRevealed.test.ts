import { expect, it } from "vitest";
import { revealedSecret } from "../src/agent/skills/explore.js";
import type { FieldFact } from "../src/explore/map.js";

const f = (role: string, name: string, extra: Partial<FieldFact> = {}): FieldFact => ({ role, name, required: false, filled: false, ...extra });
const radios = [f("radio", "Pay by card", { filled: true }), f("radio", "Pay in cash")];

it("returns the secret box a tick just revealed", () => {
  expect(revealedSecret(radios, [...radios, f("textbox", "Card number")], [])?.name).toBe("Card number");
  expect(revealedSecret(radios, [...radios, f("textbox", "Token", { secret: true })], [])?.name).toBe("Token");
});
it("returns nothing when an answer names it, it was already shown, it is filled, or it is only a choice", () => {
  const now = [...radios, f("textbox", "Card number")];
  expect(revealedSecret(radios, now, [{ question: "card number" }])).toBeUndefined();
  expect(revealedSecret(now, now, [])).toBeUndefined();
  expect(revealedSecret(radios, [...radios, f("textbox", "Card number", { filled: true })], [])).toBeUndefined();
  expect(revealedSecret([], [f("radio", "Test card")], [])).toBeUndefined();
  expect(revealedSecret(radios, [...radios, f("textbox", "Street")], [])).toBeUndefined();
});

it("gives a resumed blocked branch a goal that names its choice and input", async () => {
  const { branchGoal } = await import("../src/agent/skills/explore.js");
  expect(branchGoal({ unlock: "Card number", choices: ["Test card"] }, "Checkout · Payment"))
    .toBe('Finish the branch that waited for "Card number" on "Checkout · Payment": choose Test card, fill "Card number" with fill and its ref (code uses the supplied test input), fill only what messages name, then press the form\'s final or continue button once.');
  expect(branchGoal({ unlock: "Card number" }, "Pay")).not.toContain("choose");
});
