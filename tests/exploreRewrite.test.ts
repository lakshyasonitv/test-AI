import { describe, expect, it } from "vitest";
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
  expect(e.carry).toBe("One action per reply: did check e8 only; send the next action now.");
});

describe("multi-step replies", () => {
  const rr = new Map<string, Ref>([["e8", { role: "checkbox", name: "Gift" } as Ref], ["e11", { role: "button", name: "Next" } as Ref], ["e2", { role: "textbox", name: "Full name" } as Ref]]);
  const first = { action: "check", role: "checkbox", name: "Gift" };
  const msg = "One action per reply: did check e8 only; send the next action now.";
  it("takes the first step of a sequence", () => {
    const e = { carry: "" };
    expect(rewrite({ action: "sequence", steps: [{ action: "check", ref: "e8" }, { action: "click", ref: "e11" }] }, rr, e)).toEqual(first);
    expect(e.carry).toBe(msg);
  });
  it("takes the first target of a list under a tool key", () => {
    const e = { carry: "" };
    expect(rewrite({ check: [{ ref: "e8" }, { ref: "e9" }], click: { ref: "e11" }, done: true }, rr, e)).toEqual(first);
    expect(e.carry).toBe(msg);
  });
  it("takes the first action of a plan whose steps are action objects, but keeps string goal steps", () => {
    const e = { carry: "" };
    expect(rewrite({ action: "plan", steps: [{ action: "check", ref: "e8" }], expect: "x" }, rr, e)).toEqual(first);
    expect(rewrite({ action: "plan", steps: ["Pick a day"], fields: [{ ref: "e2" }] }, rr, { carry: "" })).toEqual({ action: "plan", steps: ["Pick a day"], fields: [{ role: "textbox", name: "Full name" }] });
  });
  it("lifts fields out of a nested plan", () => {
    expect(rewrite({ action: "plan", plan: { fields: [{ ref: "e2" }] }, fill: [{ ref: "e2" }] }, rr, { carry: "" }))
      .toMatchObject({ action: "plan", fields: [{ role: "textbox", name: "Full name" }] });
  });
});
