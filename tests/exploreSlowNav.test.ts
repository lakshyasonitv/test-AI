import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { canonPath, readFacts } from "../src/explore/page.js";
import { openUrl } from "../src/explore/openUrl.js";
import { clickWatchingNavigation, safeCount } from "../src/agent/loop.js";
import { newMap, observe } from "../src/explore/map.js";
import { backtrack } from "../src/explore/run.js";

let browser: Browser, page: Page;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });
beforeEach(async () => { page = await browser.newPage(); });
afterEach(async () => { await page.close(); });

describe("a dialog's name", () => {
  const MODALS = `<main><h1>Store</h1><button>Contact</button><button>Sign up</button></main>
<div id="a" role="dialog" aria-modal="true" aria-labelledby="at" style="display:none"><h5 id="at">New message</h5><button>Send</button></div>
<div id="b" role="dialog" aria-modal="true" aria-labelledby="bt" style="display:none"><h5 id="bt">Sign up</h5><button>Go</button></div>`;
  const show = (id: string) => page.evaluate((i) => { for (const m of ["a", "b"]) document.getElementById(m)!.style.display = m === i ? "block" : "none"; }, id);

  it("comes from aria-labelledby, then aria-label, then any heading level, else a default name", async () => {
    await page.setContent(MODALS);
    await show("a");
    expect((await readFacts(page)).dialog).toBe("New message");
    await page.setContent(`<main><h1>S</h1></main><div role="dialog" aria-modal="true" aria-label="Pick one" style="display:block"><button>OK</button></div>`);
    expect((await readFacts(page)).dialog).toBe("Pick one");
    await page.setContent(`<main><h1>S</h1></main><div aria-modal="true" style="display:block"><h4>Deep heading</h4></div>`);
    expect((await readFacts(page)).dialog).toBe("Deep heading");
    await page.setContent(`<main><h1>S</h1></main><div aria-modal="true" style="display:block"><button>OK</button></div>`);
    expect((await readFacts(page)).dialog).toBe("dialog");
  });

  it("two modals on one screen make two states", async () => {
    await page.setContent(MODALS);
    const map = newMap("r", "http://x/", { scope: { origin: "http://x", pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    const go = async (item?: string) => observe(map, { ...(await readFacts(page)), route: "http://x/", url: "http://x/" }, { item, steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "s.jpg" });
    await go();
    await show("a"); await go(map.frontier.find((i) => i.control?.name === "Contact")?.id);
    await show("b"); await go(map.frontier.find((i) => i.control?.name === "Sign up")?.id);
    const names = map.entries[0].states.filter((s) => s.kind === "dialog").map((s) => s.added[0]);
    expect(names.sort()).toEqual(["New message", "Sign up"]);
  });
});

describe("one address per page", () => {
  const read = async (path: string) => {
    await page.route("http://addr.test/**", (r) => r.fulfill({ contentType: "text/html", body: `<h1>Page</h1><a href="/index.html">Home</a><a href="/x/">X</a><a href="/y/index.php">Y</a>` }));
    await page.goto("http://addr.test" + path);
    const f = await readFacts(page);
    await page.unroute("http://addr.test/**");
    return f;
  };
  it("/index.html is /, a trailing slash is dropped, in the route and in link hrefs", async () => {
    const f = await read("/index.html");
    expect(f.route).toBe("http://addr.test/");
    expect(f.controls.find((c) => c.name === "Home")?.href).toBe("http://addr.test/");
    expect(f.controls.find((c) => c.name === "X")?.href).toBe("http://addr.test/x");
    expect(f.controls.find((c) => c.name === "Y")?.href).toBe("http://addr.test/y");
    expect((await read("/x/")).route).toBe("http://addr.test/x");
    expect(canonPath("/index.html")).toBe("/");
    expect(canonPath("/a/b/")).toBe("/a/b");
    expect(canonPath("/")).toBe("/");
  });
});

describe("a slow page after a click", () => {
  const O = "http://slow.test";
  const serve = (delayMs: number) => page.route(O + "/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/slow") await new Promise((ok) => setTimeout(ok, delayMs));
    r.fulfill({ contentType: "text/html", body: u.pathname === "/slow" ? `<h1>Slow page</h1><button>Go</button>` : `<h1>Home</h1><a href="/slow">Slow</a><button>Other</button>` });
  });
  it("openUrl waits for a slow answer instead of failing at 15 s, and retries once after an interrupted navigation", async () => {
    await serve(1500);
    await openUrl(page, O + "/slow");
    expect((await readFacts(page)).heads).toEqual(["Slow page"]);
    await page.unroute(O + "/**");
  });
  it("clickWatchingNavigation: a link whose page answers after the click timeout is a done click, and the new page is the result", async () => {
    await serve(2500);
    await page.goto(O + "/");
    await clickWatchingNavigation(page, page.getByRole("link", { name: "Slow" }), 500, 10_000).catch((e) => { throw e; });
    expect((await readFacts(page)).heads).toEqual(["Slow page"]);
    await page.unroute(O + "/**");
  });
  it("clickWatchingNavigation does not return before the new page's response (a click timeout must not read the old document)", async () => {
    await serve(3000);
    await page.goto(O + "/");
    const t0 = Date.now();
    await clickWatchingNavigation(page, page.getByRole("link", { name: "Slow" }), 500, 10_000);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2800);
    expect(page.url()).toBe(O + "/slow");
    await page.unroute(O + "/**");
  });
  it("openUrl gives up within its cap on a host that never answers, with a Timeout error", async () => {
    await page.route(O + "/**", () => new Promise(() => {}));
    const t0 = Date.now();
    await expect(openUrl(page, O + "/never", 1500)).rejects.toThrow(/Timeout/);
    expect(Date.now() - t0).toBeLessThan(4000);
    await page.unroute(O + "/**");
  });
  it("backtrack to a slow start page still gets there (30 s allowed, not 15) and finds the screen", async () => {
    await page.route(O + "/**", async (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === "/") await new Promise((ok) => setTimeout(ok, 2000));
      r.fulfill({ contentType: "text/html", body: u.pathname === "/" ? `<h1>Home</h1><button>Other</button>` : `<h1>Elsewhere</h1><button>Back</button>` });
    });
    const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
    await page.goto(O + "/");
    const home = observe(map, await readFacts(page), { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "s.jpg" }).entry;
    await page.goto(O + "/elsewhere");
    expect(await backtrack(page, map, undefined)).toBe(true);
    expect(map.current).toBe(home.id);
    await page.unroute(O + "/**");
  });
  it("a locator count during a navigation does not throw", async () => {
    await serve(1200);
    await page.goto(O + "/");
    page.goto(O + "/slow").catch(() => {});
    expect(typeof await safeCount(page, page.locator('input[type="password"]:visible'))).toBe("number");
    await page.waitForLoadState("load");
    await page.unroute(O + "/**");
  });
});
