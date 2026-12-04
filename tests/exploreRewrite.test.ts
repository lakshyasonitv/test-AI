import { expect, it } from "vitest";
import { rewrite } from "../src/explore/run.js";
import type { Ref } from "../src/explore/page.js";

const refs = new Map<string, Ref>([["e8", { role: "checkbox", name: "Gift" } as Ref], ["e2", { role: "textbox", name: "Full name" } as Ref]]);
const env = { carry: "" };

it("turns a tool-name key into an action", () => {
  expect(rewrite({ fill: { role: "textbox", name: "Full name", value: "x" } }, refs, env)).toMatchObject({ action: "fill", role: "textbox", name: "Full name" });
  expect(rewrite({ check: { ref: "e8" } }, refs, env)).toEqual({ action: "check", role: "checkbox", name: "Gift" });
  expect(rewrite({ fill: [{ ref: "e2" }] }, refs, env)).toEqual({ action: "plan", fields: [{ purpose: "", role: "textbox", name: "Full name" }] });
});

it("turns a batch fill into a plan without typed values", () => {
  const out = rewrite({ action: "fill", fields: [{ ref: "e2", value: "Zed" }] }, refs, env) as { action: string; fields: Record<string, unknown>[] };
  expect(out.action).toBe("plan");
  expect(out.fields).toEqual([{ purpose: "", role: "textbox", name: "Full name" }]);
});

it("leaves other replies unchanged", () => {
  expect(rewrite({ action: "done" }, refs, env)).toEqual({ action: "done" });
  expect(rewrite({ action: "click", role: "button", name: "Next" }, refs, env)).toEqual({ action: "click", role: "button", name: "Next" });
  expect(rewrite({ foo: 1 }, refs, env)).toEqual({ foo: 1 });
});

it("takes the first tool key when a reply holds several", () => {
  const e = { carry: "" };
  expect(rewrite({ check: { ref: "e8" }, submit: { role: "button", name: "Place order" } }, refs, e)).toEqual({ action: "check", role: "checkbox", name: "Gift" });
  expect(e.carry).toBe("One action per reply: did check only; send the next action now.");
});
