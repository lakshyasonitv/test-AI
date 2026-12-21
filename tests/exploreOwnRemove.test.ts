import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { addedAfterSetup, ownRemoveVerdict, removeFactsOf, removeNameOk } from "../src/agent/ownRemove.js";
import { exploreHandler } from "../src/agent/skills/explore.js";
import { newMap, type ExploreMap } from "../src/explore/map.js";

// EXPLORE_TEST_SITE_REMOVE: the structural rule that lets the explorer press ONE row's own remove button on a test site.

const facts = { inRow: true, submits: false, rows: 1 };
const base = { on: true, testSite: true, name: "Remove Apple", facts, added: true, baseline: 0, spent: 0, setups: 1 };

describe("the name rule", () => {
  it("accepts a remove or delete word for one item", () => {
    for (const n of ["Remove", "Remove Apple", "Remove from cart", "Delete", "Delete item", "remove Apple 2"]) expect(removeNameOk(n), n).toBe(true);
  });
  it("refuses page-wide, account and purchase names, and a name that carries an amount", () => {
    for (const n of ["Delete all", "Remove all items", "Delete account", "Delete my account", "Empty cart", "Clear cart", "Remove the cart", "Delete cart", "Delete selected",
      "Delete everything", "Place order", "Pay now", "Add to cart", "Sign out", "", "Delete project", "Remove $5.00 and pay", "Remove coupon and checkout ₹500"]) expect(removeNameOk(n), n).toBe(false);
  });
});

describe("the verdict", () => {
  it("allows the explorer's own added row on a test site", () => expect(ownRemoveVerdict(base)).toBe(true));
  it("flag off refuses", () => expect(ownRemoveVerdict({ ...base, on: false })).toBe(false));
  it("a project that is not a test site refuses", () => expect(ownRemoveVerdict({ ...base, testSite: false })).toBe(false));
  it("page-wide delete, account delete and purchase names refuse", () => {
    for (const name of ["Delete all", "Delete account", "Empty cart", "Place order"]) expect(ownRemoveVerdict({ ...base, name }), name).toBe(false);
  });
  it("a control outside any row, or one that submits a form, refuses", () => {
    expect(ownRemoveVerdict({ ...base, facts: { ...facts, inRow: false } })).toBe(false);
    expect(ownRemoveVerdict({ ...base, facts: { ...facts, submits: true } })).toBe(false);
  });
  it("no setup move, nothing recorded after it, or a screen never recorded before the setup refuses", () => {
    expect(ownRemoveVerdict({ ...base, setups: 0 })).toBe(false);
    expect(ownRemoveVerdict({ ...base, added: false })).toBe(false);
    expect(ownRemoveVerdict({ ...base, baseline: undefined })).toBe(false);
  });
  it("a screen that already had rows before the setup refuses", () => expect(ownRemoveVerdict({ ...base, baseline: 1, facts: { ...facts, rows: 2 } })).toBe(false));
  it("two rows but one setup move (a prefilled row) -> refused; two moves (add twice, a row each) -> allowed", () => {
    expect(ownRemoveVerdict({ ...base, facts: { ...facts, rows: 2 }, setups: 1 })).toBe(false);
    expect(ownRemoveVerdict({ ...base, facts: { ...facts, rows: 2 }, setups: 2 })).toBe(true);
  });
  it("add A, remove A, a later one-row list: the spent remove counts -> refused", () => {
    expect(ownRemoveVerdict({ ...base, spent: 1 })).toBe(false);
    expect(ownRemoveVerdict({ ...base, spent: 1, setups: 2 })).toBe(true);
  });
});

const t = (id: string, from: string, to: string) => ({ id, from, to, item: "", actions: [], steps: [], stepText: [], observed: [], turns: [], commits: false });
const entry = (id: string, from: string | null, states: ExploreMap["entries"][number]["states"] = []) =>
  ({ id, label: id, route: "http://x/" + id, heads: [], kind: "page" as const, instances: [], fields: [], controls: [], states, reach: { url: "", steps: [] }, from, requiresSignIn: false, shot: "", depth: 0 });

describe("addedAfterSetup reads the map's order of moves", () => {
  // t1 opens the cart (empty), t2 is the setup (add to cart), t3 opens the cart again; the address book s3 is first found by t4, after the setup.
  const map = { entries: [entry("s1", null), entry("s2", "t1", [{ id: "s2.1", kind: "change", by: "t3", added: ["Remove Apple"], removed: [], errors: [] }, { id: "s2.2", kind: "change", by: "t0", added: ["Old"], removed: [], errors: [] },
    { id: "s2.3", kind: "change", by: "", added: ["Mid item"], removed: [], errors: [] }]), entry("s3", "t4", [{ id: "s3.1", kind: "change", by: "t5", added: ["Delete"], removed: [], errors: [] }])],
    transitions: [t("t1", "s1", "s2"), t("t2", "s1", "s1"), t("t3", "s1", "s2"), t("t4", "s2", "s3"), t("t5", "s3", "s3")] } as unknown as Pick<ExploreMap, "entries" | "transitions">;
  it("a control a later move added to a screen recorded before the setup counts; one recorded earlier does not", () => {
    expect(addedAfterSetup(map, "s2", "Remove Apple", 1)).toBe(true);
    expect(addedAfterSetup(map, "s2", "Mid item", 1)).toBe(true);
    expect(addedAfterSetup(map, "s2", "Old", 1)).toBe(false);
    expect(addedAfterSetup(map, "s2", "Never added", 1)).toBe(false);
  });
  it("a screen first found after the setup never counts, even with a later change state (an address book)", () => expect(addedAfterSetup(map, "s3", "Delete", 1)).toBe(false));
  it("no own setup move: nothing is the run's own", () => expect(addedAfterSetup(map, "s2", "Remove Apple", undefined)).toBe(false));
});

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
beforeEach(() => { process.env.EXPLORE_TEST_SITE_REMOVE = "false"; }); // default ON since 2026-12-19: the off state is explicit
afterEach(() => { delete process.env.EXPLORE_TEST_SITE_REMOVE; });

const CART = `<h1>Cart</h1><ul>
  <li id=a>Apple <button id=ra>Remove Apple</button></li>
  <li id=b>Pear <button id=rb>Remove Pear</button></li></ul>
  <button id=all>Delete all</button>
  <form><li>Plum <button id=sub type=submit>Remove Plum</button></li></form>`;

describe("the live row facts (a real browser)", () => {
  it("reads the row, the form owner and the number of removable rows from the DOM", async () => {
    await page.setContent(CART);
    expect(await removeFactsOf(page.locator("#ra"))).toEqual({ inRow: true, submits: false, rows: 3 });
    expect(await removeFactsOf(page.locator("#all"))).toMatchObject({ inRow: false });
    expect(await removeFactsOf(page.locator("#sub"))).toMatchObject({ submits: true });
  });
});

describe("the handler's hook", () => {
  /** A handler on a page at 127.0.0.1: the cart (s2) was recorded empty before the run's one setup move (t1), and a later move (t2) added the row's control. */
  const handler = (testHost: string, o: { setups?: number; baseline?: number | undefined; spent?: number } = {}) => {
    const map = newMap("r", "http://127.0.0.1/", { scope: { origin: "http://127.0.0.1", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "" });
    const change = (name: string) => ({ id: "s2.1", kind: "change" as const, by: "t2", added: [name], removed: [], errors: [] });
    map.entries.push(entry("s1", null) as never, entry("s2", null, [change("Remove Apple"), { ...change("Remove Pear"), id: "s2.2" }, { ...change("Delete"), id: "s2.3" }]) as never);
    map.transitions.push(t("t1", "s1", "s1") as never, t("t2", "s1", "s2") as never);
    map.current = "s2";
    const env = { map, testHost, ownSetupAt: 0, setupMoves: o.setups ?? 1,
      rowsBefore: new Map("baseline" in o ? (o.baseline === undefined ? [] : [["s2", o.baseline]]) : [["s2", 0]]), removed: new Map(o.spent ? [["s2", o.spent]] : []) } as never;
    return exploreHandler(page, { task: { goal: "x" } } as never, "http://127.0.0.1/", env);
  };
  const ONE = `<h1>Cart</h1><ul><li>Apple <button id=ra>Remove Apple</button></li></ul><button id=all>Delete all</button>`;
  const ask = async (h: ReturnType<typeof handler>, id: string, name: string) => h.allowOwnRemove!({} as never, page.locator("#" + id), { role: "button", name });
  const at = async (html: string) => { await page.route("http://127.0.0.1/**", (r) => r.fulfill({ contentType: "text/html", body: html })); await page.goto("http://127.0.0.1/cart" + Math.random()); };

  it("flag on, test site, own row: allowed once; the page-wide button on the same page is not; a second ask spends the budget", async () => {
    await at(ONE);
    process.env.EXPLORE_TEST_SITE_REMOVE = "true";
    const h = handler("127.0.0.1");
    expect(await ask(h, "all", "Delete all")).toBe(false);
    expect(await ask(h, "ra", "Remove Apple")).toBe(true);
    expect(await ask(h, "ra", "Remove Apple")).toBe(false); // add A, remove A, a later one-row list: one distinct setup, already spent
  });
  it("flag off, not a test site, another host, no setup, or a screen not recorded before the setup: refused", async () => {
    await at(ONE);
    expect(await ask(handler("127.0.0.1"), "ra", "Remove Apple")).toBe(false); // flag off
    process.env.EXPLORE_TEST_SITE_REMOVE = "true";
    expect(await ask(handler(""), "ra", "Remove Apple")).toBe(false);
    expect(await ask(handler("elsewhere.test"), "ra", "Remove Apple")).toBe(false);
    expect(await ask(handler("127.0.0.1", { setups: 0 }), "ra", "Remove Apple")).toBe(false);
    expect(await ask(handler("127.0.0.1", { baseline: undefined }), "ra", "Remove Apple")).toBe(false);
    expect(await ask(handler("127.0.0.1", { baseline: 1 }), "ra", "Remove Apple")).toBe(false);
  });
  it("a prefilled row beside the explorer's own (two rows, one distinct setup) is refused", async () => {
    await at(`<ul><li>A <button id=ra>Remove Apple</button></li><li>B <button id=rb>Remove Pear</button></li></ul>`);
    process.env.EXPLORE_TEST_SITE_REMOVE = "true";
    expect(await ask(handler("127.0.0.1"), "ra", "Remove Apple")).toBe(false);
    expect(await ask(handler("127.0.0.1", { setups: 2 }), "ra", "Remove Apple")).toBe(true);
  });
  it("rows are counted by structure, not by name: icon buttons titled Delete, aria-labelledby and shadow-DOM rows are refused", async () => {
    process.env.EXPLORE_TEST_SITE_REMOVE = "true";
    const icon = `<table><tr><td>a</td><td><button id=x title="Delete"><svg width=10 height=10></svg></button></td></tr><tr><td>b</td><td><button title="Delete"><svg width=10 height=10></svg></button></td></tr><tr><td>c</td><td><button title="Delete"><svg width=10 height=10></svg></button></td></tr></table>`;
    await at(icon);
    expect(await ask(handler("127.0.0.1"), "x", "Delete")).toBe(false);
    await at(`<ul><li><span id=a>Remove</span><button id=x aria-labelledby=a>x</button></li><li><span id=b>Remove</span><button aria-labelledby=b>x</button></li></ul>`);
    expect(await ask(handler("127.0.0.1"), "x", "Remove")).toBe(false);
    await at(`<div id=h></div><script>document.getElementById("h").attachShadow({mode:"open"}).innerHTML = "<ul><li>row <button>Remove</button></li></ul>";</script>`);
    expect(await h2(handler("127.0.0.1"))).toBe(false);
  });
  const h2 = (h: ReturnType<typeof handler>) => h.allowOwnRemove!({} as never, page.getByRole("button", { name: "Remove" }), { role: "button", name: "Remove" });
});
