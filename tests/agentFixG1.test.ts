import { describe, expect, it } from "vitest";
import { actionJsonSchema, actionKinds, agentAction, fromReply } from "../src/agent/actions.js";
import { compactView } from "../src/agent/view.js";
import { withAllFlags } from "./sprint4Flags.js";

withAllFlags(); // Sprint 4 as built: the four AGENT_* flags are on for this file

/** G1 for the regression fix: one strict variant per kind, nulls stripped, state text kept, long prose dropped. */
const samples: Record<string, Record<string, unknown>> = {
  plan: { fields: [{ role: "textbox", name: "A", purpose: "x", nth: null }] },
  fill: { role: "textbox", name: "A" }, select: { role: "combobox", name: "A" }, check: { role: "checkbox", name: "A" },
  uncheck: { role: "checkbox", name: "A" }, submit: { role: "button", name: "A" }, click: { role: "button", name: "A" },
  search: { role: "searchbox", name: "A", query: "q" }, scroll: {}, upload: { role: "button", name: "A" },
  upload_input: { id: "file-1" }, reopen: {}, pick: { label: "State" }, navigate: { url: "/x" }, done: {},
  ask: { question: "Which?" }, stop: {},
  find: { text: "Save" }, inspect: { ref: "e12" }, need: { input: "Card number" }, skip: { why: "unsafe" },
};

describe("strict schema, every kind with all optional keys null", () => {
  const anyOf = (actionJsonSchema(actionKinds).schema as any).properties.a.anyOf as any[];
  it("is small and has one variant per distinct property set", () => {
    expect(JSON.stringify(actionJsonSchema(actionKinds)).length).toBeLessThanOrEqual(3100); // the explore kinds (find, inspect, need, skip) and the plan's need object added about 650 characters to the all-kinds schema
    for (const v of anyOf) expect(v.required).toEqual(Object.keys(v.properties));
  });
  for (const kind of actionKinds) {
    it(`${kind}: a reply that nulls every optional key parses to the plain reply`, () => {
      const variant = anyOf.find(v => v.properties.action.enum.includes(kind));
      expect(variant, kind).toBeTruthy();
      const reply: Record<string, unknown> = { action: kind };
      for (const [k, p] of Object.entries<any>(variant.properties)) {
        if (k === "action") continue;
        const nullable = Array.isArray(p.type) && p.type.includes("null");
        reply[k] = k in samples[kind] ? samples[kind][k] : nullable ? null : p.type === "array" ? [] : p.type === "boolean" ? false : "";
      }
      const strict = agentAction.parse(fromReply({ a: reply }));
      const plain = agentAction.parse(fromReply({ action: kind, ...samples[kind] }));
      // defaults (search submit, ask options) may be sent as false / [] in a strict reply: same result as the defaulted plain one
      expect(strict).toEqual(plain);
    });
  }
  it("strips nulls at depth and keeps false, 0 and empty strings", () => {
    expect(fromReply({ a: { action: "search", role: "searchbox", name: "A", query: "q", submit: false, nth: null } })).toEqual({ action: "search", role: "searchbox", name: "A", query: "q", submit: false });
    expect(fromReply({ a: { action: "plan", fields: [{ nth: null, purpose: "" }], steps: null, expect: null } })).toEqual({ action: "plan", fields: [{ purpose: "" }] });
  });
  it("a plan's goal step over 60 characters is cut, not refused; a malformed steps list is dropped (TD-223 F8)", () => {
    const long = "Open the cart and check that every product we added is listed with its price and the total is right";
    const r = agentAction.parse({ action: "plan", fields: [], steps: [long, "Pay"] }) as { steps?: string[] };
    expect(r.steps).toEqual(["Open the cart and check that every product we added is…", "Pay"]);
    expect((agentAction.parse({ action: "plan", fields: [], steps: ["", " a "] }) as { steps?: string[] }).steps).toEqual(["a"]);
    expect((agentAction.parse({ action: "plan", fields: [], steps: Array.from({ length: 12 }, (_, i) => "s" + i) }) as { steps?: string[] }).steps).toHaveLength(8);
    expect((agentAction.parse({ action: "plan", fields: [], steps: "nope" }) as { steps?: string[] }).steps).toBeUndefined();
  });
  it("still rejects a bad reply after stripping (a null required key)", () => {
    expect(agentAction.safeParse(fromReply({ a: { action: "pick", label: null } })).success).toBe(false);
    expect(agentAction.safeParse(fromReply({ a: { action: "upload_input", id: "nope" } })).success).toBe(false);
  });
});

describe("compactView keeps state text, drops only long prose and urls", () => {
  const body = (n: number) => "x".repeat(n);
  it("keeps a 120-char prose line and drops a 121+ one at the boundary", () => {
    const at = (n: number) => `  - paragraph: ${body(n - 13)}`; // trimmed length = n (the cut is 122)
    const kept = at(122), dropped = at(123);
    expect(compactView(`- main:\n${kept}`)).toContain(kept);
    expect(compactView(`- main:\n${dropped}`)).not.toContain(dropped);
  });
  it("keeps basket, roleless and booking state lines and drops /url lines", () => {
    const aria = ['- main:', '  - text: 0 items', '  - button "+"', '  - text: Select a state', '  - group "Plan":', '    - text: Plan', '    - radio "Basic"', '  - link "Home":', '    - /url: /'].join("\n");
    const out = compactView(aria);
    for (const s of ["0 items", "Select a state", 'group "Plan":', "- text: Plan"]) expect(out).toContain(s);
    expect(out).not.toContain("/url");
  });
  it("shrinks a long-prose page substantially but keeps its controls", () => {
    const prose = Array.from({ length: 80 }, (_, i) => `  - paragraph: ${"lorem ipsum ".repeat(30)}${i}`);
    const aria = ["- main:", '  - heading "Article" [level=1]', ...prose, '  - button "Subscribe"'].join("\n");
    const out = compactView(aria);
    expect(out.length).toBeLessThan(aria.length / 10);
    expect(out).toContain('button "Subscribe"');
  });
  it("a long prose line stays when it is the nearest text before a shared control", () => {
    const long = "  - paragraph: " + "word ".repeat(60);
    const aria = ["- main:", long, '  - button "Add"', '  - button "Add"'].join("\n");
    expect(compactView(aria)).toContain(long);
  });
});
