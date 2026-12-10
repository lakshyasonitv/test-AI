import { expect, it } from "vitest";
import { annotate } from "../src/explore/page.js";
import { takesActionPath } from "../src/agent/skills/explore.js";

it("annotate gives refs to YAML-quoted lines and leaves quoted non-interactive lines alone", () => {
  const snap = [
    `- 'textbox "Total: Name:"'`,
    `- 'link "Step 1: Cart"':`,
    `- button "Buy"`,
    `- 'text: "Total: Name:"'`,
  ].join("\n");
  const { tree, refs } = annotate(snap);
  expect(refs.get("e1")).toEqual({ role: "textbox", name: "Total: Name:" });
  expect(refs.get("e2")).toEqual({ role: "link", name: "Step 1: Cart" });
  expect(refs.get("e3")).toEqual({ role: "button", name: "Buy" });
  expect(refs.size).toBe(3);
  const lines = tree.split("\n");
  expect(lines[0]).toBe(`- [e1] textbox "Total: Name:"`);
  expect(lines[1]).toBe(`- [e2] link "Step 1: Cart":`);
  expect(lines[3]).toBe(`- 'text: "Total: Name:"'`);
});

it("takesActionPath: behind an open dialog only dialog items take the opening action", () => {
  const link = { kind: "link", control: { region: "main" } } as never;
  const inDialog = { kind: "link", control: { region: "dialog" } } as never;
  expect(takesActionPath(link, true)).toBe(false);
  expect(takesActionPath(inDialog, true)).toBe(true);
  expect(takesActionPath(link, false)).toBe(true);
});

it("annotate keeps a value tail after a quoted line and unescapes doubled quotes", () => {
  const { tree, refs } = annotate([`- 'textbox "Total: 360 Name:"': Omar Verma`, `- 'button "Bob''s: shop"'`].join("\n"));
  expect(refs.get("e1")).toEqual({ role: "textbox", name: "Total: 360 Name:" });
  expect(tree.split("\n")[0].endsWith(": Omar Verma")).toBe(true);
  expect(tree.split("\n")[0]).toBe(`- [e1] textbox "Total: 360 Name:": Omar Verma`);
  expect(refs.get("e2")).toEqual({ role: "button", name: "Bob's: shop" });
});
