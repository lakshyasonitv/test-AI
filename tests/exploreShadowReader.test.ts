import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { readFacts } from "../src/explore/page.js";

// Made-up content only. A shadow root whose getElementById throws (as an LWC synthetic ShadowRoot does), an input with an explicit
// role, a button with role=combobox, and adjacent block elements inside one control.
const PAGE = `<main><h1>Example page</h1><x-host></x-host>
<button type="button" id="sort" role="combobox" aria-haspopup="listbox" aria-label="Order items">Newest</button>
<input type="text" role="spinbutton" aria-label="Amount">
<a href="#frag">Jump</a><div id="frag">Target</div>
<button type="button"><div>Q</div><div>Example Items</div></button></main>
<script>
  var host = document.querySelector("x-host"), root = host.attachShadow({ mode: "open" });
  root.getElementById = function () { throw new Error("Disallowed method getElementById on ShadowRoot"); };
  root.innerHTML = '<span id="lbl">Inner label</span><input aria-labelledby="lbl"><a href="#inner">Inner jump</a><p id="inner">Here</p>';
<\/script>`;

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
afterEach(() => { delete process.env.EXPLORE_DEEP_DOM; });

async function load(deep: boolean) {
  process.env.EXPLORE_DEEP_DOM = deep ? "true" : "false"; // explicit both ways: the default is on, so "off" must be asked for
  await page.goto("about:blank");
  await page.setContent(PAGE);
  return readFacts(page);
}

describe("explore page reader on a shadow root that refuses getElementById", () => {
  it("deep reading survives the throwing lookup and still reads the page", async () => {
    const f = await load(true);
    expect(f.heads).toContain("Example page");
    expect(f.fields.map((x) => x.name)).toContain("Inner label");
    expect(f.controls.map((c) => c.name)).toContain("Inner jump");
  });

  it("an explicit role attribute on an input wins over its type", async () => {
    const f = await load(false);
    expect(f.fields.find((x) => x.name === "Amount")?.role).toBe("spinbutton");
    expect(await page.getByRole("spinbutton", { name: "Amount", exact: true }).count()).toBe(1);
  });

  it("a button with role=combobox is a control with role combobox, and the role resolves", async () => {
    const f = await load(false);
    const c = f.controls.find((x) => x.name === "Order items");
    expect(c?.role).toBe("combobox");
    expect(c?.expands).toBe(true);
    expect(await page.getByRole("combobox", { name: "Order items", exact: true }).count()).toBe(1);
  });

  it("a combobox control is named by its label (aria-labelledby, aria-label), not by its current value, and one with no label is skipped", async () => {
    const f = await load(false);
    await page.setContent('<main><h1>Example page</h1><span id="lab">Arrange by</span>'
      + '<div role="combobox" aria-labelledby="lab" aria-haspopup="listbox" tabindex="0">Newest first</div>'
      + '<div role="combobox" aria-haspopup="listbox" tabindex="0">Unlabelled value</div></main>');
    const g = await readFacts(page);
    expect(g.controls.filter((x) => x.role === "combobox").map((x) => x.name)).toEqual(["Arrange by"]);
    expect(f.controls.find((x) => x.name === "Order items")?.role).toBe("combobox");
  });

  it("a name built from adjacent blocks is spaced like the accessible name", async () => {
    const f = await load(false);
    const c = f.controls.find((x) => x.role === "button" && /Example Items/.test(x.name));
    expect(c?.name).toBe("Q Example Items");
    expect(await page.getByRole("button", { name: c!.name, exact: true }).count()).toBe(1);
  });
});
