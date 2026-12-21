import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { agentAction, fieldRoleMisuse } from "../src/agent/actions.js";
import { searchControlRefusal, SEARCH_STRUCTURE, isDisabled } from "../src/agent/guards.js";
import { purchaseGuard } from "../src/agent/purchaseGuard.js";
import { GENERIC_LIMITS } from "../src/agent/genericLimits.js";
import { generateSpec } from "../src/stages/generator.js";
import { deepDom } from "../src/explore/page.js";

/**
 * Structure-first guards in a goal run, each against a real browser page with neutral content: a search box is known by type, role or an
 * enclosing search landmark (through shadow roots), not by a word in its name; a role-less clickable is saved only with an address a replay
 * can find again, and held by the same destructive, send and purchase guards as a button; a disabled control is reported at once;
 * a long question clips on code points; a click that names a field role gets a short instruction. A scripted chooser stands in for the model.
 */

const PTR = 'style="cursor:pointer;display:inline-block;padding:6px"';
const PAGES: Record<string, string> = {
  "/products": `<main><h1>Catalogue</h1><input type="search" aria-label="Products"></main>`,
  "/shadow": `<main><h1>Catalogue</h1><div id="host"></div></main><script>
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = '<div role="search"><input aria-label="Lookup"></div>';
  </script>`,
  "/track": `<main><h1>Tracking</h1><form action="/track" onsubmit="return false"><label for="o">Order number</label><input id="o"><button type="submit">Track</button></form></main>`,
  "/lookup": `<main><h1>Tracking</h1><label for="o">Order number</label><input id="o"></main>`,
  "/gen": `<main><h1>Sorting</h1>
    <div ${PTR} onclick="document.body.dataset.nested='1'"><span>Order</span><span> -- First to Last</span></div>
    <div ${PTR} aria-label="Sort by rating" onclick="document.body.dataset.aria='1'"><svg width="10" height="10"></svg></div>
    <h2>Ranking</h2><div ${PTR} onclick="document.body.dataset.dup='1'">Ranking</div>
    <div style="display:none"><span>Newest</span></div><div ${PTR} onclick="document.body.dataset.hidden='1'">Newest</div>
    <div ${PTR} onclick="document.body.dataset.row='1'"><span>Blue Mug</span><span>Remove</span></div>
    <div ${PTR} onclick="document.body.dataset.alone='1'">Recent</div>
  </main>`,
  "/disabled": `<main><h1>Form</h1><button type="button" disabled>Continue</button><button type="button" onclick="document.body.dataset.ok='1'">Other</button></main>`,
};

let server: Server;
let base = "";
let browser: Browser;
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html lang="en"><body>${PAGES[(req.url ?? "").split("?")[0]] ?? ""}</body></html>`);
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>(r => server.close(() => r()));
});

const settle = async (s: ReturnType<typeof getRecording>) => { for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100)); };
async function run(path: string, goal: string, steps: (prompt: string, n: number) => unknown) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal, record: "", kind: "general", checks: [] } });
  const s = getRecording(id, "u1", "o1");
  let n = 0;
  await resumePdfTrial(s, async (prompt: string) => (prompt.includes("Write the success checks") ? { checks: [] } : steps(prompt, n++)));
  await settle(s);
  return s;
}
const plan = (name: string, purpose: string, role = "textbox") => ({ action: "plan", fields: [{ role, name, purpose }] });

describe("a search box is known by structure", () => {
  it("SEARCH_STRUCTURE: type, role, a search landmark, through a shadow root; not a lone field of a GET form", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<input id="a" type="search"><input id="b" role="searchbox"><div role="search"><input id="c"></div>
        <form action="/x"><input id="d"></form><input id="e"><div id="h"></div>
        <script>document.getElementById("h").attachShadow({ mode: "open" }).innerHTML = '<div role="search"><input id="f"></div><input id="g">';</script>`);
      const got: Record<string, boolean> = {};
      for (const id of ["a", "b", "c", "d", "e"]) got[id] = await page.locator("#" + id).evaluate(SEARCH_STRUCTURE);
      got.f = await page.locator("#h").locator("div[role=search] input").evaluate(SEARCH_STRUCTURE);
      got.g = await page.locator("#h").locator("> input").evaluate(SEARCH_STRUCTURE).catch(() => false);
      expect(got).toEqual({ a: true, b: true, c: true, d: false, e: false, f: true, g: false });
    } finally { await page.close(); }
  });

  it("searchControlRefusal: a structural box passes without a search word; otherwise the word is the fallback", () => {
    expect(searchControlRefusal("textbox", "Products", true)).toBe("");
    expect(searchControlRefusal("textbox", "Products")).toContain("not a search box");
    expect(searchControlRefusal("textbox", "Find items")).toBe("");
    expect(searchControlRefusal("button", "Search", true)).not.toBe("");
  });

  for (const [path, name, role] of [["/products", "Products", "searchbox"], ["/shadow", "Lookup", "textbox"]] as const) {
    it(`${path}: the plan names the search action and the model's own query is typed (no search word in the name)`, async () => {
      const prompts: string[] = [];
      const s = await run(path, "Look for megaphones", (prompt, n) => {
        prompts.push(prompt);
        return n === 0 ? plan(name, "the query", role) : n === 1 ? { action: "search", role, name, query: "megaphones", submit: false } : { action: "stop" };
      });
      try {
        expect(prompts[1]).toContain(`"${name}" is a search box: use search`);
        expect(s.trial!.report?.observed ?? "").not.toContain("not a labeled search control");
        expect(await s.page.getByRole(role, { name, exact: true }).inputValue()).toBe("megaphones");
      } finally { await closeRecording(s); }
    }, 90_000);
  }

  it("a lone field of a GET form is NOT a search box: the goal's own value takes the plan and fill path", async () => {
    process.env.AGENT_GOAL_LITERALS = "true";
    const prompts: string[] = [];
    const s = await run("/track", 'Type "A-1234" in Order number', (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? plan("Order number", "the order") : n === 1 ? { action: "fill", role: "textbox", name: "Order number" } : { action: "stop" };
    });
    try {
      expect(prompts[1]).not.toContain("is a search box");
      for (let i = 0; i < 50 && !await s.page.getByRole("textbox", { name: "Order number", exact: true }).inputValue(); i++) await new Promise(r => setTimeout(r, 100));
      expect(await s.page.getByRole("textbox", { name: "Order number", exact: true }).inputValue()).toBe("A-1234");
    } finally { delete process.env.AGENT_GOAL_LITERALS; await closeRecording(s); }
  }, 90_000);

  it("a search on a field that is no search box is refused with a note; the run goes on and asks the model again", async () => {
    const prompts: string[] = [];
    const s = await run("/lookup", "Look something up", (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? { action: "search", role: "textbox", name: "Order number", query: "x", submit: false } : { action: "stop" };
    });
    try {
      expect(prompts.length).toBeGreaterThan(1);
      expect(prompts[1]).toContain('is not a search box');
      expect(s.trial!.report?.observed ?? "").not.toContain("not a labeled search control");
      expect(await s.page.getByRole("textbox", { name: "Order number", exact: true }).inputValue()).toBe("");
    } finally { await closeRecording(s); }
  }, 90_000);
});

/** The click line the generated spec runs for the first click step, run against `page` with the real emitted expression (D-19). */
function replayClick(steps: Awaited<ReturnType<typeof finalSteps>>, page: import("playwright").Page): Promise<void> {
  const click = steps.find(st => st.action === "click")!;
  const spec = generateSpec({ meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: base }, steps: [{ ...click, id: "s1" }] } as never);
  const line = spec.split("\n").find(l => /\.click\(\{ timeout/.test(l) && !/^\s*await expect/.test(l));
  if (!line) throw new Error("no click line in the spec");
  const AsyncFn = Object.getPrototypeOf(async () => {}).constructor as new (...a: string[]) => (p: unknown) => Promise<void>;
  return new AsyncFn("page", line.replace(/^\s*(\{[^}]*\})?/, "")).call(null, page) as unknown as Promise<void>;
}

describe("a role-less clickable in a goal run is saved only when a replay can find it", () => {
  const clickOnce = async (name: string, goal = "Sort the list") => {
    const prompts: string[] = [];
    const s = await run("/gen", goal, (prompt, n) => { prompts.push(prompt); return n === 0 ? { action: "click", role: "button", name } : { action: "stop" }; });
    return { s, prompts };
  };
  const hit = (s: ReturnType<typeof getRecording>, key: string) => s.page.locator("body").getAttribute("data-" + key);

  it("text split over two spans: matched by its whole text; the saved step carries an address; the generated spec's click finds it again", async () => {
    const { s } = await clickOnce("Order -- First to Last");
    try {
      expect(await hit(s, "nested")).toBe("1");
      const steps = await finalSteps(s);
      const step = steps.find(st => st.action === "click")!;
      expect(step.target?.css).toBeTruthy();
      expect(JSON.stringify(step)).not.toContain("data-tb-generic");
      const fresh = await browser.newPage();
      try { await fresh.goto(base + "/gen"); await replayClick(steps, fresh); expect(await fresh.locator("body").getAttribute("data-nested")).toBe("1"); } finally { await fresh.close(); }
    } finally { await closeRecording(s); }
  }, 90_000);

  it("a unique plain text is saved with an address and replays", async () => {
    const { s } = await clickOnce("Recent");
    try {
      expect(await hit(s, "alone")).toBe("1");
      const steps = await finalSteps(s);
      const fresh = await browser.newPage();
      try { await fresh.goto(base + "/gen"); await replayClick(steps, fresh); expect(await fresh.locator("body").getAttribute("data-alone")).toBe("1"); } finally { await fresh.close(); }
    } finally { await closeRecording(s); }
  }, 90_000);

  it("a hidden element with the same text does not make it unreplayable", async () => {
    const { s } = await clickOnce("Newest");
    try {
      expect(await hit(s, "hidden")).toBe("1");
      const steps = await finalSteps(s);
      const fresh = await browser.newPage();
      try { await fresh.goto(base + "/gen"); await replayClick(steps, fresh); expect(await fresh.locator("body").getAttribute("data-hidden")).toBe("1"); } finally { await fresh.close(); }
    } finally { await closeRecording(s); }
  }, 90_000);

  it("an aria-label-only element is refused at record time: no click, no step, a clear note", async () => {
    const { s, prompts } = await clickOnce("Sort by rating");
    try {
      expect(await hit(s, "aria")).toBeNull();
      expect(prompts[1]).toContain("could not find it again");
      expect((await finalSteps(s)).filter(st => st.action === "click")).toEqual([]);
    } finally { await closeRecording(s); }
  }, 90_000);

  it("text the page also shows in a heading: either an address that resolves to this one element, or a refusal (never an unreplayable step)", async () => {
    const { s, prompts } = await clickOnce("Ranking");
    try {
      const clicked = await hit(s, "dup");
      const steps = await finalSteps(s);
      if (clicked) {
        expect(steps.find(st => st.action === "click")?.target?.css).toBeTruthy();
        const fresh = await browser.newPage();
        try { await fresh.goto(base + "/gen"); await replayClick(steps, fresh); expect(await fresh.locator("body").getAttribute("data-dup")).toBe("1"); } finally { await fresh.close(); }
      } else {
        expect(prompts[1]).toContain("could not find it again");
        expect(steps.filter(st => st.action === "click")).toEqual([]);
      }
    } finally { await closeRecording(s); }
  }, 90_000);

  it("an element whose whole text names a destructive action is refused though the model's name is only its first word", async () => {
    const { s, prompts } = await clickOnce("Blue Mug");
    try {
      expect(await hit(s, "row")).toBeNull();
      expect(prompts[1]).toContain("outside the");
    } finally { await closeRecording(s); }
  }, 90_000);

  it("the name and box limits are one shared source", () => {
    expect(GENERIC_LIMITS).toEqual({ name: 40, width: 500, height: 200 });
  });
});

describe("a role-less click is held where a real button would be", () => {
  const url = "https://shop.example.com/cart";
  it("a page with a card field: a pointer-cursor element is held, a harmless one on a page without card or total is not", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<main><input autocomplete="cc-number"><div id="go" ${PTR}>Continue</div></main>`);
      expect(await purchaseGuard(url, page.locator("#go"), "Continue", false, undefined, null, true)).toMatchObject({ kind: "button" });
      expect(await purchaseGuard(url, page.locator("#go"), "Continue", false, undefined, null, false)).toBeNull();
      await page.setContent(`<main><div id="go" ${PTR}>Continue</div></main>`);
      expect(await purchaseGuard(url, page.locator("#go"), "Continue", false, undefined, null, true)).toBeNull();
    } finally { await page.close(); }
  });
  it("a page with an order total: held for a role-less click", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<main><p>Order total: $48.00</p><div id="go" ${PTR}>Continue</div></main>`);
      expect(await purchaseGuard(url, page.locator("#go"), "Continue", false, undefined, null, true)).toMatchObject({ kind: "button" });
    } finally { await page.close(); }
  });
});

describe("a disabled control is reported at once", () => {
  it("isDisabled sees the disabled attribute and aria-disabled", async () => {
    const page = await browser.newPage();
    try {
      await page.setContent(`<button id="a" disabled>A</button><button id="b" aria-disabled="true">B</button><button id="c">C</button>`);
      expect([await isDisabled(page.locator("#a")), await isDisabled(page.locator("#b")), await isDisabled(page.locator("#c"))]).toEqual([true, true, false]);
    } finally { await page.close(); }
  });
  it("a click on a disabled button gets a 'disabled' note, not a timeout", async () => {
    const prompts: string[] = [];
    const s = await run("/disabled", "Go on", (prompt, n) => { prompts.push(prompt); return n === 0 ? { action: "click", role: "button", name: "Continue" } : { action: "stop" }; });
    try {
      expect(prompts[1]).toContain("is disabled");
      expect(prompts[1]).not.toContain("timeout");
    } finally { await closeRecording(s); }
  }, 90_000);
});

describe("a click that names a field role", () => {
  it("fieldRoleMisuse gives a short instruction; a button role or a non-click gets none", () => {
    expect(fieldRoleMisuse({ action: "click", role: "spinbutton", name: "Min price" })).toBe("role: spinbutton is a field, not a button. Use fill (or select, check, uncheck) with its name; click is for buttons, links and the like.");
    expect(fieldRoleMisuse({ action: "click", role: "checkbox", name: "x" })).toContain("checkbox is a field");
    expect(fieldRoleMisuse({ action: "click", role: "button", name: "x" })).toBeUndefined();
    expect(fieldRoleMisuse({ action: "fill", role: "spinbutton", name: "x" })).toBeUndefined();
    expect(fieldRoleMisuse("click")).toBeUndefined();
  });
  it("the schema still refuses it (the loop swaps in the short message)", () => {
    expect(agentAction.safeParse({ action: "click", role: "spinbutton", name: "Min price" }).success).toBe(false);
  });
  it("the loop shows the model the short message, not a zod enum error", async () => {
    const prompts: string[] = [];
    const s = await run("/lookup", "Set a price", (prompt, n) => { prompts.push(prompt); return n === 0 ? { action: "click", role: "spinbutton", name: "Order number" } : { action: "stop" }; });
    try {
      expect(prompts[1]).toContain("is a field, not a button");
      expect(prompts[1]).not.toContain("Invalid enum value");
    } finally { await closeRecording(s); }
  }, 90_000);
});

describe("a question and its options are clipped on code points", () => {
  it("never leaves a lone surrogate", () => {
    const question = "a".repeat(298) + "\u{1F600}\u{1F600}";
    const r = agentAction.parse({ action: "ask", question });
    if (r.action !== "ask") throw new Error("not an ask");
    expect(Array.from(r.question).length).toBeLessThanOrEqual(300);
    expect(r.question).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    const emoji = agentAction.parse({ action: "ask", question: "\u{1F600}".repeat(400) });
    if (emoji.action !== "ask") throw new Error("not an ask");
    expect(emoji.question.isWellFormed()).toBe(true);
    expect(Array.from(emoji.question).length).toBe(300);
  });
  it("two options that clip to the same text stay distinct within the cap; an option repeated word for word is dropped", () => {
    const a = "Option A " + "y".repeat(90), b = "Option A " + "y".repeat(91);
    const r = agentAction.parse({ action: "ask", question: "Which?", options: [a, b, a, "Other"] });
    if (r.action !== "ask") throw new Error("not an ask");
    expect(r.options.length).toBe(3);
    expect(new Set(r.options).size).toBe(3);
    expect(r.options.every(o => Array.from(o).length <= 80)).toBe(true);
    expect(r.options[1]).toMatch(/ \(2\)$/);
    expect(r.options[2]).toBe("Other");
  });
});

describe("EXPLORE_DEEP_DOM", () => {
  it("is on unless set to a false word", () => {
    const was = process.env.EXPLORE_DEEP_DOM;
    try {
      delete process.env.EXPLORE_DEEP_DOM; expect(deepDom()).toBe(true);
      process.env.EXPLORE_DEEP_DOM = "false"; expect(deepDom()).toBe(false);
      process.env.EXPLORE_DEEP_DOM = "true"; expect(deepDom()).toBe(true);
    } finally { if (was === undefined) delete process.env.EXPLORE_DEEP_DOM; else process.env.EXPLORE_DEEP_DOM = was; }
  });
});
