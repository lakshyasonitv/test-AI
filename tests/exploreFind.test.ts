import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { annotate, findText } from "../src/explore/page.js";
import { rewrite } from "../src/explore/run.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });

const cards = Array.from({ length: 400 }, (_, i) => `<li><button onclick="window.last='filler${i}'">Filler item ${i}</button></li>`).join("");
const HTML = `<main><h1>Shop</h1>
<button onclick="window.last='a'">Add to cart</button><button onclick="window.last='b'">Add to cart</button><button onclick="window.last='c'">Add to cart</button>
<label><input type="radio" name="p" value="x"> Test card</label><label><input type="checkbox"> Gift wrap</label>
<ul>${cards}</ul><button onclick="window.last='tail'">Last resort</button></main>`;

async function refsFor() {
  const snap = await page.locator("body").ariaSnapshot();
  return annotate(snap.slice(0, 16000)).refs; // what the model's tree holds: the cut slice
}
const click = async (refs: Map<string, never>, ref: string) => {
  const a = rewrite({ action: "click", ref }, refs, { carry: "" }) as { role: string; name: string; nth?: number };
  await page.getByRole(a.role as "button", { name: a.name, exact: true }).nth((a.nth ?? 1) - 1).click();
  return page.evaluate(() => (window as unknown as { last: string }).last);
};

it("gives same-name buttons their own references, each clicking its own button", async () => {
  await page.setContent(HTML);
  const refs = await refsFor();
  const out = await findText(page, "Add to cart", refs);
  const ids = out.map((l) => /^\[(e\d+)\]/.exec(l)?.[1]);
  expect(new Set(ids).size).toBe(3);
  const clicked: string[] = [];
  for (const id of ids) clicked.push(await click(refs as never, id!));
  expect(clicked).toEqual(["a", "b", "c"]);
});

it("gives a radio and a checkbox references", async () => {
  await page.setContent(HTML);
  const refs = await refsFor();
  expect((await findText(page, "Test card", refs)).some((l) => /^\[e\d+\] radio "Test card"/.test(l))).toBe(true);
  expect((await findText(page, "Gift wrap", refs)).some((l) => /^\[e\d+\] checkbox "Gift wrap"/.test(l))).toBe(true);
});

it("gives a control past the tree's cut a reference that resolves, and counts the extra matches", async () => {
  await page.setContent(HTML);
  const refs = await refsFor();
  expect([...refs.values()].some((r) => r.name === "Last resort")).toBe(false);
  const out = await findText(page, "Last resort", refs);
  const id = /^\[(e\d+)\]/.exec(out[0])![1];
  expect(await click(refs as never, id)).toBe("tail");
  const many = await findText(page, "Filler item", refs);
  expect(many.length).toBe(11);
  expect(many.at(-1)).toMatch(/^\(390 more matched/);
});

it("reports a button that wraps a span as the button, with a ref that clicks it", async () => {
  await page.setContent(`<main><button onclick="window.last='wrapped'"><span>Add to basket</span></button><a href="#x"><i>Open</i> <b>basket page</b></a></main>`);
  const refs = await refsFor();
  const out = await findText(page, "Add to basket", refs);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatch(/^\[e\d+\] button "Add to basket"/);
  expect(await click(refs as never, /^\[(e\d+)\]/.exec(out[0])![1])).toBe("wrapped");
});

it("drops the references a find handed out after the turn that reads them", async () => {
  const { carryExtra } = await import("../src/agent/skills/explore.js");
  const env = { refs: new Map(), extra: new Map([["e1001", { role: "button", name: "X" }]]), extraLeft: 1 } as never as Parameters<typeof carryExtra>[0];
  carryExtra(env);
  expect(env.refs.has("e1001")).toBe(true);
  env.refs.clear();
  carryExtra(env);
  expect(env.refs.has("e1001")).toBe(false);
  expect(env.extra).toBeUndefined();
});
