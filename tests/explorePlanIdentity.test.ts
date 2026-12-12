import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chromium, type Browser, type Page } from "playwright";

// TD-223 F5: the explorer's plan fill loop acts on a field with no target of its own, so the loop's controlIdentity never ran for it. The
// fill-form base is replaced by a recorder, so this checks only what the explorer hands to base.act: the address in ctx.identity.
const seen: { name: string; identity: unknown }[] = [];
vi.mock("../src/agent/skills/fillForm.js", async (orig) => {
  const real = await orig<typeof import("../src/agent/skills/fillForm.js")>();
  return {
    ...real,
    fillFormHandler: (_page: unknown, run: { form?: { filled: string[] } }) => ({
      begin() {},
      async act(ctx: { identity?: unknown }, action: { action: string; role?: string; name?: string }) {
        if (action.action === "fill") { seen.push({ name: action.name!, identity: ctx.identity }); run.form!.filled.push(real.keyOf(action.role!, action.name!)); }
        return "continue";
      },
    }),
  };
});

const { exploreHandler } = await import("../src/agent/skills/explore.js");
const { keyOf, newFormState } = await import("../src/agent/skills/fillForm.js");
const { newMap } = await import("../src/explore/map.js");

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });

const ORDER = `<main><h1>Cart</h1><form><label for="name">Total: 720</label><div><label for="name">Name:</label><input id="name" type="text"></div></form></main>`;

describe("the plan's fill loop gives each planned field its own address", () => {
  it("a field two labels name is filled with ctx.identity set to a strict address, not the joined name", async () => {
    await page.setContent(ORDER);
    const name = "Total: 720 Name:";
    const map = newMap("r", "http://x/", { scope: { origin: "http://x", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    const item = { id: "i1", key: "F|s1|Name", entry: "s1", kind: "form", via: [], status: "active", code: false, tries: 0, turns: 0, fields: [name] };
    const run = { task: { goal: "x" }, form: newFormState() } as never as { form: ReturnType<typeof newFormState> };
    run.form.plan = [{ role: "textbox", name, token: "Omar", facts: {} } as never];
    const env = { map, active: item, prev: { fields: [] }, testHost: "" } as never;
    const h = exploreHandler(page, run as never, "http://x/", env);
    const ctx = { state: { answers: [], actions: [] }, note() {}, feedback: "", identity: undefined } as never as { identity?: { css: string | null } };
    seen.length = 0;
    await h.act(ctx as never, { action: "plan", fields: [{ role: "textbox", name, purpose: "" }] } as never, undefined as never, undefined as never);
    expect(seen).toHaveLength(1);
    expect(seen[0].identity).toMatchObject({ role: "textbox", name, css: '[id="name"] >> visible=true' });
    expect(run.form.filled).toEqual([keyOf("textbox", name)]); // the loop filled it through base.act
  });
});
