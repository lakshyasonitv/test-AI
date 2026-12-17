import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { clearCover, readFacts } from "../src/explore/page.js";
import { newMap, observe, type ExploreMap } from "../src/explore/map.js";
import { backtrack } from "../src/explore/run.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
afterAll(async () => { await browser.close(); });
// setContent keeps the window: a flag one test set (window.cancelled) would leak into the next.
beforeEach(async () => { vi.stubEnv("EXPLORE_RECOVERY_ENABLED", "true"); await page.goto("about:blank"); });
afterEach(() => { vi.unstubAllEnvs(); });

// A dialog with no dialog markup: a fixed full-screen div over the page, closed only by its Cancel button.
const ADMIN = (overlay: string) => `<main><h1>Admin Panel</h1><h2>Modules</h2>
<button onclick="window.last='lp'">Learning Paths</button><button onclick="window.last='mod'">Modules</button>
<button onclick="document.getElementById('ov').style.display='flex'">Import CSV</button></main>${overlay}`;
const PLAIN = (open: boolean, extra = "") => `<div id="ov" style="position:fixed;inset:0;background:rgba(0,0,0,.5);display:${open ? "flex" : "none"};align-items:center;justify-content:center">
<div style="background:#fff;padding:20px"><h2>Import CSV</h2><input type="file" aria-label="CSV file">
<button>Create new module</button><button onclick="document.getElementById('ov').style.display='none';window.cancelled=true">Cancel</button>${extra}</div></div>`;

describe("a dialog with no dialog markup", () => {
  it("is read as a dialog: the screen keeps its headings and fields; the dialog's own field is reported apart, its controls are dialog controls", async () => {
    await page.setContent(ADMIN(PLAIN(false)));
    const closed = await readFacts(page);
    await page.setContent(ADMIN(PLAIN(true)));
    const open = await readFacts(page);
    expect(closed.dialog).toBe("");
    expect(open.dialog).toBe("Import CSV");
    expect(open.heads).toEqual(closed.heads);
    expect(open.fields).toEqual(closed.fields);
    expect(open.dialogFields!.map((x) => x.name)).toEqual(["CSV file"]); // the overlay holds a field: reported as dialogFields only
    expect(closed.dialogFields).toBeUndefined();
    expect(open.shape).toBe(closed.shape);
    expect(open.controls.find((c) => c.name === "Cancel")?.region).toBe("dialog");
    expect(open.controls.find((c) => c.name === "Create new module")?.region).toBe("dialog");
    expect(open.controls.find((c) => c.name === "Learning Paths")?.region).toBe("main");
  });

  it("is found when the backdrop and the dialog box are siblings", async () => {
    await page.setContent(`<main><h1>Shop</h1><button>Buy</button></main>
<div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div>
<div style="position:fixed;top:30%;left:30%;width:40%;background:#fff;padding:10px"><h3>Join our list</h3><button>Close</button></div>`);
    const f = await readFacts(page);
    expect(f.dialog).toBe("Join our list");
    expect(f.controls.find((c) => c.name === "Close")?.region).toBe("dialog");
    expect(f.heads).toEqual(["Shop"]);
  });

  it("is not a fixed app shell, an open header menu or a toast beside the content", async () => {
    await page.setContent(`<div style="position:fixed;inset:0;overflow:auto"><main><h1>App</h1><button>One</button><button>Two</button></main></div>`);
    expect((await readFacts(page)).dialog).toBe("");
    await page.setContent(`<header style="position:fixed;top:0;left:0;right:0;height:100vh;background:#eee"><nav><button>Menu</button><a href="/x">Products</a></nav></header>
<main style="padding-top:20px"><h1>Home</h1><button>Start</button></main>`);
    expect((await readFacts(page)).dialog).toBe("");
    await page.setContent(`<main><h1>Home</h1><button>Start</button></main><div style="position:fixed;bottom:8px;right:8px"><button>Chat</button></div>`);
    expect((await readFacts(page)).dialog).toBe("");
  });

  it("a real dialog element is read as before", async () => {
    await page.setContent(`<main><h1>Home</h1><button>Start</button></main><dialog id="d"><h2>Confirm</h2><button>OK</button></dialog><script>document.getElementById("d").showModal()</script>`);
    const f = await readFacts(page);
    expect(f.dialog).toBe("Confirm");
    expect(f.controls.find((c) => c.name === "OK")?.region).toBe("dialog");
  });
});

describe("clearing a dialog that covers the next control", () => {
  const lp = { role: "button", name: "Learning Paths" };

  it("clicks the dialog's own Cancel when Escape does not close it, then the covered control works", async () => {
    await page.setContent(ADMIN(PLAIN(true)));
    expect(await clearCover(page, lp)).toBe("close");
    expect(await page.evaluate(() => (window as unknown as { cancelled?: boolean }).cancelled)).toBe(true);
    await page.getByRole("button", { name: "Learning Paths", exact: true }).click({ timeout: 2000 });
    expect(await page.evaluate(() => (window as unknown as { last?: string }).last)).toBe("lp");
  });

  it("uses Escape first, and then clicks nothing in the dialog", async () => {
    await page.setContent(ADMIN(PLAIN(true)) + `<script>addEventListener("keydown", (e) => { if (e.key === "Escape") document.getElementById("ov").style.display = "none"; })</script>`);
    expect(await clearCover(page, lp)).toBe("escape");
    expect(await page.evaluate(() => (window as unknown as { cancelled?: boolean }).cancelled)).toBeUndefined();
  });

  it("does nothing when the control is not covered", async () => {
    await page.setContent(ADMIN(PLAIN(false)));
    expect(await clearCover(page, lp)).toBe("clear");
  });

  it("never clicks a button that only starts with Cancel, and says the dialog is still there", async () => {
    await page.setContent(ADMIN(`<div id="ov" style="position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center">
<div style="background:#fff;padding:20px"><h2>Your order</h2><button onclick="window.orderCancelled=true">Cancel order</button><button>Confirm</button></div></div>`));
    expect(await clearCover(page, lp)).toBe("still");
    expect(await page.evaluate(() => (window as unknown as { orderCancelled?: boolean }).orderCancelled)).toBeUndefined();
  });
});

describe("fields inside an open modal are a separate fact", () => {
  const PAGE_FORM = `<h1>Cart</h1><form id="pf"><input aria-label="Coupon"><button>Apply</button></form>`;
  const MODAL = (open: boolean, body: string, attrs = `aria-modal="true"`) => `<div id="m" role="dialog" ${attrs} style="display:${open ? "block" : "none"};position:fixed;top:20%;left:20%;width:60%;background:#fff"><h2>Place order</h2>${body}<button type="button">Close</button></div>`;
  const ORDER = `<form><input aria-label="Name"><input aria-label="Card"><button>Purchase</button></form>`;
  const read = async (html: string) => { await page.setContent(html); return readFacts(page); };
  const names = (fs?: { name: string }[]) => (fs ?? []).map((x) => x.name);
  const grp = (f: { controls: { name: string; group?: string }[] }, n: string) => f.controls.find((c) => c.name === n)?.group ?? "";
  it("a hidden modal is ignored", async () => {
    const f = await read(PAGE_FORM + MODAL(false, ORDER));
    expect(names(f.fields)).toEqual(["Coupon"]);
    expect(f.dialogFields).toBeUndefined();
    expect(grp(f, "Apply")).toBe("pf");
  });
  it("an open aria-modal that holds fields: the page's fields stay, the modal's are dialogFields, the page form's own button keeps its group", async () => {
    const f = await read(PAGE_FORM + MODAL(true, ORDER));
    expect(names(f.fields)).toEqual(["Coupon"]);
    expect(names(f.dialogFields)).toEqual(["Name", "Card"]);
    expect(grp(f, "Purchase")).toBe("m");
    expect(grp(f, "Close")).toBe("m");
    expect(grp(f, "Apply")).toBe("pf");
    expect(f.dialog).toBe("Place order");
  });
  it("a real dialog element opened with showModal counts as a modal", async () => {
    const f = await read(`${PAGE_FORM}<dialog id="d"><h2>Order</h2><input aria-label="Name"><button>Send</button></dialog><script>document.getElementById("d").showModal()</script>`);
    expect(names(f.dialogFields)).toEqual(["Name"]);
    expect(names(f.fields)).toEqual(["Coupon"]);
    expect(grp(f, "Send")).toBe("d");
  });
  it("a non-modal role=dialog with a field is not a modal: no dialogFields, its controls stay ungrouped", async () => {
    const f = await read(PAGE_FORM + MODAL(true, `<input aria-label="Name"><button>Send</button>`, ""));
    expect(f.dialogFields).toBeUndefined();
    expect(names(f.fields)).toEqual(["Coupon"]);
    expect(grp(f, "Send")).toBe("");
    expect(grp(f, "Apply")).toBe("pf");
  });
  it("an open modal with no fields reports none", async () => {
    const f = await read(PAGE_FORM + MODAL(true, "<p>Thanks</p>"));
    expect(f.dialogFields).toBeUndefined();
    expect(grp(f, "Close")).toBe("");
    expect(grp(f, "Apply")).toBe("pf");
  });
  it("a plain-div overlay with inputs reports them as dialogFields", async () => {
    const f = await read(`<h1>Cart</h1><input aria-label="Coupon"><button>Apply</button><div id="ov" style="position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center"><div style="background:#fff;padding:20px"><input aria-label="Name"><button>Send</button></div></div>`);
    expect(names(f.fields)).toEqual(["Coupon"]);
    expect(names(f.dialogFields)).toEqual(["Name"]);
    expect(grp(f, "Send")).toBe("ov");
    expect(grp(f, "Apply")).toBe("");
  });
});

describe("page headings and their source", () => {
  const src = async (html: string) => { await page.setContent(html); const f = await readFacts(page); return [f.heads, f.headSource] as const; };
  it("h1/h2 and h3 are real headings; a legend, a step indicator and the title are the fallback chain", async () => {
    expect(await src(`<main><h1>Orders</h1></main>`)).toEqual([["Orders"], "heading"]);
    expect(await src(`<main><h3>Small</h3></main>`)).toEqual([["Small"], "heading"]);
    expect(await src(`<main><form><fieldset><legend>Delivery</legend><input aria-label="x"></fieldset></form></main>`)).toEqual([["Delivery"], "other"]);
    expect(await src(`<title>Just a title</title><main><p>hi</p></main>`)).toEqual([["Just a title"], "title"]);
  });
});

describe("backtracking to a known screen", () => {
  const origin = "https://site.test";
  let admin = "<main><h1>Admin</h1><button>Users</button></main>";
  let down = false;
  const build = async (): Promise<ExploreMap> => {
    const map = newMap("test-backtrack", origin + "/", { scope: { origin, pathPrefix: "/" }, budget: { turns: 10, minutes: 1, calls: 1 }, model: "" });
    const last = { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "" };
    await page.goto(origin + "/");
    observe(map, { ...(await readFacts(page)), dialog: "", menu: "", tab: "", errors: [] }, last);
    await page.goto(origin + "/admin");
    observe(map, { ...(await readFacts(page)), dialog: "", menu: "", tab: "", errors: [] }, last);
    return map;
  };
  beforeAll(async () => {
    await page.route(origin + "/**", (r) => down ? r.abort() : r.fulfill({ contentType: "text/html",
      body: new URL(r.request().url()).pathname === "/admin" ? admin : `<main><h1>Home</h1><a href="/admin">Admin</a></main>` }));
  });

  it("goes back to the stuck item's own screen by its path, leaving the broken page behind", async () => {
    admin = "<main><h1>Admin</h1><button>Users</button></main>";
    const map = await build();
    const adminId = map.entries.find((e) => e.heads[0] === "Admin")!.id;
    await page.evaluate(() => { document.body.innerHTML = "<p>broken</p>"; });
    map.current = undefined;
    expect(await backtrack(page, map, adminId)).toBe(true);
    expect(map.current).toBe(adminId);
    expect((await readFacts(page)).heads).toEqual(["Admin"]);
  });

  it("falls back to the start page when the screen cannot be reached any more", async () => {
    admin = "<main><h1>Admin</h1><button>Users</button></main>";
    const map = await build();
    const adminId = map.entries.find((e) => e.heads[0] === "Admin")!.id;
    admin = "<main><h1>Gone</h1></main>";
    expect(await backtrack(page, map, adminId)).toBe(true);
    expect(map.current).toBe(map.entries.find((e) => e.heads[0] === "Home")!.id);
  });

  it("says so when no known screen loads at all", async () => {
    admin = "<main><h1>Admin</h1><button>Users</button></main>";
    const map = await build();
    down = true;
    try { expect(await backtrack(page, map, map.entries[1].id)).toBe(false); } finally { down = false; }
  });
});
