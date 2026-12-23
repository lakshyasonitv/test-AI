import { describe, expect, it } from "vitest";
import { newMap, type ExploreMap, type MapEntry, type Transition } from "../src/explore/map.js";
import { mergeRun, type SiteModel } from "../src/explore/siteModel.js";
import { screensOf } from "../src/agent/siteHints.js";
import type { Step } from "../src/schema/ir.js";
import { checkSeen, mapDigest, maskSecrets, planStory, storyLines, validateStoryReply, StoryPlanError } from "../src/story/storyPlan.js";

// A small shop map: Home -> Cart -> Place order (a move that sends a form), Home -> Phones.
const O = "https://shop.example.com";
const ent = (id: string, path: string, heads: string[], o: Partial<MapEntry> = {}): MapEntry => ({
  id, label: heads.join(" · "), route: O + path, heads, kind: "page", instances: [], fields: [], controls: [], states: [],
  reach: { url: O + path, steps: [] }, from: null, requiresSignIn: false, shot: `shots/${id}.jpg`, depth: 0, ...o });
const click = (name: string): Step => ({ id: "x", action: "click", target: { role: "link", name } } as Step);
const tr = (id: string, from: string, to: string, steps: Step[], o: Partial<Transition> = {}): Transition =>
  ({ id, from, to, item: "", actions: ["Clicked"], steps, stepText: [], observed: [], turns: [], commits: false, ...o });
const ctrl = (name: string) => ({ role: "button", name, region: "main" as const });
const run = (): ExploreMap => ({
  ...newMap("2026-12-01T00-00-00-000Z-aaaaaaaa", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" }),
  stop: "complete",
  entries: [
    ent("s1", "/", ["Welcome to the shop"], { controls: [ctrl("Cart"), ctrl("Phones")] }),
    ent("s2", "/cart", ["Your cart"], { from: "t1", controls: [ctrl("Delete"), ctrl("Place Order")] }),
    ent("s3", "/phones", ["Phones"], { from: "t2", controls: [ctrl("Add to cart")] }),
    ent("s4", "/order", ["Order details"], { from: "t3" }),
  ],
  transitions: [
    tr("t1", "s1", "s2", [click("Cart")]),
    tr("t2", "s1", "s3", [click("Phones")]),
    tr("t3", "s2", "s4", [click("Place Order")], { commits: true }),
  ],
});
const model = (): SiteModel => {
  const out = mergeRun(null, run(), { orgId: "o", projectId: "p", at: "2026-12-01T00:00:00Z" });
  if (!("model" in out)) throw new Error(out.skipped);
  return out.model;
};
const idOf = (m: SiteModel, path: string) => screensOf(m).find((s) => s.route === path)!.id;

const STORY = [
  "As a shopper I can add a phone to my cart.",
  "",
  "The cart shows the phone I added.",
  "A shopper can place an order from the cart.",
  "Placing an order with an empty cart shows an error.",
  "Refunds are handled by email.",
].join("\n");
const reply = (cases: unknown[], questions: string[] = []) => ({ cases, questions }) as any;

describe("storyLines", () => {
  it("numbers non-empty lines, squashes spaces and clips long lines", () => {
    expect(storyLines(STORY)).toHaveLength(5);
    expect(storyLines("  a   b \r\n\r\n c ")).toEqual(["a b", "c"]);
    expect(storyLines("x".repeat(1000))[0].length).toBe(400);
  });
});

describe("validateStoryReply: a model proposes, code decides", () => {
  const lines = storyLines(STORY);

  it("keeps a good case, takes the way there from the map and marks what the map has seen", () => {
    const m = model();
    const p = validateStoryReply(reply([{
      title: "Add a phone to the cart", goal: "Open Phones, add a phone to the cart, open the cart.", lines: [1, 2],
      screen: idOf(m, "/cart"), checks: [{ type: "element_visible", role: "button", name: "Place Order" }, { type: "text_visible", text: "Galaxy S24 Ultra" }],
    }]), lines, m);
    expect(p.cases).toHaveLength(1);
    const c = p.cases[0];
    expect(c.status).toBe("ready");
    expect(c.lines).toEqual([1, 2]);
    expect(c.screen && "route" in c.screen && c.screen.route).toEqual(["Open /", 'Click "Cart"']);
    expect(c.checks.map((x) => x.seen)).toEqual(["seen", "not_seen"]);
    expect(c.notes.join(" ")).toMatch(/1 of 2 checks name something the map has not seen/);
    expect(p.uncovered).toEqual([3, 4, 5]);
  });

  it("drops a case that names no real story line, an over-long goal and a repeated goal", () => {
    const p = validateStoryReply(reply([
      { title: "Invented", goal: "Do something the story never says.", lines: [99], checks: [{ type: "text_visible", text: "x" }] },
      { title: "Long", goal: "g".repeat(601), lines: [1], checks: [{ type: "text_visible", text: "x" }] },
      { title: "A", goal: "Open the cart.", lines: [2], checks: [{ type: "text_visible", text: "x" }] },
      { title: "B", goal: "open   the CART.", lines: [2], checks: [{ type: "text_visible", text: "y" }] },
    ]), lines, null);
    expect(p.cases.map((c) => c.title)).toEqual(["A"]);
    expect(p.dropped.map((d) => d.reason)).toEqual(["it names no line of the story", "the goal is longer than 600 characters", "the same goal as an earlier case"]);
  });

  it("drops checks outside the agent's vocabulary; a case left without one needs a check and is not ready", () => {
    const p = validateStoryReply(reply([{ title: "T", goal: "G.", lines: [1], checks: [{ type: "looks_nice" }, { type: "element_visible", role: "banana", name: "x" }] }]), lines, null);
    expect(p.cases[0].status).toBe("needs_check");
    expect(p.cases[0].checks).toEqual([]);
  });

  it("marks a case that expects an error as not supported yet, and keeps at most 4 unique checks", () => {
    const c = { type: "text_visible", text: "Your cart is empty" };
    const p = validateStoryReply(reply([{ title: "Empty cart", goal: "Place an order with an empty cart.", lines: [4], expectsError: true,
      checks: [c, c, { type: "text_visible", text: "a" }, { type: "text_visible", text: "b" }, { type: "text_visible", text: "c" }, { type: "text_visible", text: "d" }] }]), lines, null);
    expect(p.cases[0].status).toBe("not_supported");
    expect(p.cases[0].checks).toHaveLength(4);
  });

  it("an unknown screen id is a note, never a route; a screen behind a form-sending move says why there is no way", () => {
    const m = model();
    const p = validateStoryReply(reply([
      { title: "Ghost", goal: "Go to the ghost page.", lines: [1], screen: "no-such-screen", checks: [{ type: "text_visible", text: "x" }] },
      { title: "Order", goal: "Place an order.", lines: [3], screen: idOf(m, "/order"), checks: [{ type: "text_visible", text: "Thank you" }] },
    ]), lines, m);
    expect(p.cases[0].screen).toBeUndefined();
    expect(p.cases[0].notes.join(" ")).toMatch(/not on the map/);
    expect(p.cases[1].screen && "blocked" in p.cases[1].screen).toBe(true);
  });

  it("caps the plan at 10 cases and trims questions to 5", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ title: `C${i}`, goal: `Goal ${i}.`, lines: [1], checks: [{ type: "text_visible", text: "x" }] }));
    const p = validateStoryReply(reply(many, ["q1", "q2", "q3", "q4", "q5", "q6"]), lines, null);
    expect(p.cases).toHaveLength(10);
    expect(p.dropped).toHaveLength(2);
    expect(p.questions).toHaveLength(5);
  });

  it("warns when a check holds a number that may change between runs, but not for {{uid}}", () => {
    const p = validateStoryReply(reply([
      { title: "Progress", goal: "Open progress.", lines: [1], checks: [{ type: "element_visible", role: "button", name: "70%" }] },
      { title: "New", goal: "Add one.", lines: [2], checks: [{ type: "text_visible", text: "Test {{uid}}" }] },
    ]), lines, null);
    expect(p.cases[0].notes.join(" ")).toMatch(/1 check contains a number/);
    expect(p.cases[1].notes.join(" ")).not.toMatch(/number/);
  });

  it("a text with {{uid}} is made by the run, so it is never 'seen'", () => {
    expect(checkSeen({ type: "text_visible", text: "Test {{uid}}" }, new Set(["test {{uid}}"]))).toBe("not_seen");
  });
});

describe("planStory", () => {
  it("sends numbered lines and the map digest, never a typed password, and returns the checked plan", async () => {
    const m = model();
    let sent = "";
    const fake = async (prompt: string) => {
      sent = prompt;
      return { content: JSON.stringify({ cases: [{ title: "Cart", goal: "Open the cart.", lines: [2], checks: [{ type: "element_visible", role: "button", name: "Delete" }] }], questions: ["Which phone?"] }) } as any;
    };
    const plan = await planStory("Log in as user shopper with password Sup3r$ecret!\n" + STORY, m, "p", { llm: fake as any, cache: false });
    expect(sent).toContain("1. Log in as user");
    expect(sent).not.toContain("Sup3r$ecret!");
    expect(sent).toContain("SITE MAP (screens):");
    expect(plan.cases[0].status).toBe("ready");
    expect(plan.questions).toEqual(["Which phone?"]);
    expect(plan.map).toMatchObject({ screens: 4 });
    expect(plan.cached).toBe(false);
  });

  it("retries once on an unreadable reply, then says so", async () => {
    let calls = 0;
    const bad = async () => { calls++; return { content: "not json" } as any; };
    await expect(planStory(STORY, null, "p", { llm: bad as any, cache: false })).rejects.toBeInstanceOf(StoryPlanError);
    expect(calls).toBe(2);
  });

  it("refuses an empty or over-long story before any model call", async () => {
    const never = async () => { throw new Error("should not be called"); };
    await expect(planStory("   \n  ", null, "p", { llm: never as any, cache: false })).rejects.toMatchObject({ status: 400 });
    await expect(planStory("x".repeat(20_001), null, "p", { llm: never as any, cache: false })).rejects.toMatchObject({ status: 400 });
  });

  it("works with no site map at all", async () => {
    const fake = async () => ({ content: JSON.stringify({ cases: [{ title: "T", goal: "G.", lines: [1], checks: [{ type: "text_visible", text: "x" }] }] }) }) as any;
    const plan = await planStory(STORY, null, "p", { llm: fake as any, cache: false });
    expect(plan.map).toBeNull();
    expect(plan.cases[0].notes.join(" ")).toMatch(/no site map/);
  });
});

describe("maskSecrets", () => {
  it("masks the value after a secret word in story-style sentences", () => {
    expect(maskSecrets("Log in with password Sup3r$ecret! then open")).toBe("Log in with password [redacted] then open");
    expect(maskSecrets("api key: sk-123456, token=abc.def")).toBe("api key: [redacted], token=[redacted]");
    expect(maskSecrets('the OTP is "448812"')).toBe('the OTP is "[redacted]"');
    expect(maskSecrets("Add a phone to the cart")).toBe("Add a phone to the cart");
  });
});

describe("mapDigest", () => {
  it("lists screens with names and controls only", () => {
    const d = mapDigest(screensOf(model()));
    expect(d).toContain('"Cart"');
    expect(d).toContain("controls:");
    expect(mapDigest([])).toMatch(/none yet/);
  });
});
