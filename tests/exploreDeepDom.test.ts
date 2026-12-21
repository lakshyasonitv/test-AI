import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { DEEP_PRELUDE, deepTwins, deepDom, readFacts } from "../src/explore/page.js";
import { newMap, observe } from "../src/explore/map.js";

// One page: a shadow-root form (labelled field, button, heading), a shadow root nested in it, and a same-origin iframe.
const PAGE = `<main><x-card></x-card><iframe name="pay" srcdoc="<h2>Pay</h2><label for=c>Card</label><input id=c><button>Frame go</button>"></iframe></main>
<script>
  var host = document.querySelector("x-card"), root = host.attachShadow({ mode: "open" });
  root.innerHTML = '<h1>Card title</h1><form><label for="n">Your name</label><input id="n"><button type="button" id="save">Save</button></form><x-inner></x-inner>';
  var inner = root.querySelector("x-inner").attachShadow({ mode: "open" });
  inner.innerHTML = '<span id="lbl">Nested note</span><input aria-labelledby="lbl"><button type="button">Deep go</button>';
  root.getElementById("save").addEventListener("click", function () { window.saved = true; });
<\/script>`;

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { await page.goto("about:blank"); await page.setContent(PAGE); await page.waitForFunction(() => window.frames.length === 1 && !!document.querySelector("iframe")?.contentDocument?.querySelector("button")); });
afterEach(() => { delete process.env.EXPLORE_DEEP_DOM; });

describe("EXPLORE_DEEP_DOM", () => {
  it("flag off (EXPLORE_DEEP_DOM=false; it is on by default): shadow content and frames are invisible, exactly as before", async () => {
    process.env.EXPLORE_DEEP_DOM = "false";
    expect(deepDom()).toBe(false);
    const f = await readFacts(page);
    expect(f.fields).toEqual([]);
    expect(f.controls).toEqual([]);
    expect(f).not.toHaveProperty("frames");
  });

  it("flag on: fields, controls and headings inside nested open shadow roots are read; the frame is noted, not listed", async () => {
    process.env.EXPLORE_DEEP_DOM = "true";
    const f = await readFacts(page);
    expect(f.heads).toContain("Card title");
    expect(f.fields.map((x) => x.name)).toEqual(["Your name", "Nested note"]);
    expect(f.controls.map((c) => c.name)).toEqual(["Save", "Deep go"]);
    expect(f.frames).toEqual([{ label: "pay", sameOrigin: true, fields: 1, controls: 1 }]);
    expect(f.controls.some((c) => c.name === "Frame go")).toBe(false);
  });

  it("flag on: the role+name a control is stored under clicks it inside the shadow root", async () => {
    process.env.EXPLORE_DEEP_DOM = "true";
    const c = (await readFacts(page)).controls.find((x) => x.name === "Save")!;
    await page.getByRole(c.role as "button", { name: c.name, exact: true }).click();
    expect(await page.evaluate(() => (window as unknown as { saved?: boolean }).saved)).toBe(true);
  });

  it("flag on: a plain page reads the same as flag off, and the map records the frame as blocked", async () => {
    await page.setContent(`<main><h1>Plain</h1><label for=a>Name</label><input id=a><button>Go</button></main>`);
    const off = await readFacts(page);
    process.env.EXPLORE_DEEP_DOM = "true";
    expect(await readFacts(page)).toEqual(off);
    await page.setContent(PAGE); await page.waitForFunction(() => window.frames.length === 1);
    const facts = await readFacts(page);
    const map = newMap("r", "http://x/", { scope: { origin: "http://x", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    observe(map, { ...facts, url: "http://x/", route: "http://x/" }, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "s.jpg" });
    const item = map.frontier.find((i) => i.key.includes("|frame|"));
    expect(item).toMatchObject({ status: "blocked", label: 'frame "pay"' });
    expect(item!.why).toContain("not reachable yet: inside a frame");
    expect(item!.control).toBeUndefined();
  });

  it("no deepened source keeps a native document-only query, closest, contains, parentElement, id or point lookup", () => {
    for (const [name, fn] of Object.entries(deepTwins())) {
      const text = String(fn);
      expect(text, name).toContain(DEEP_PRELUDE.trim().slice(0, 40));
      const body = text.slice(text.indexOf(DEEP_PRELUDE) + DEEP_PRELUDE.length);
      expect(body, name).not.toMatch(/\.querySelectorAll\(|\.querySelector\(|\.closest\(|\.contains\(|getElementById\(|elementFromPoint\(|\.parentElement\b/);
    }
  });
});
