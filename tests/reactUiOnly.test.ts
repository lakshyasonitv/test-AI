import { describe, it, expect, afterEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import request from "supertest";
import { app } from "../src/server/index.js";

/**
 * React is served at the root. REACT_UI_ONLY controls links to the classic UI.
 */
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
afterEach(() => { delete process.env.REACT_UI_ONLY; });

describe("REACT_UI_ONLY off (default)", () => {
  it("omits the health flag and redirects /dashboard to the root hash route", async () => {
    const health = await request(app).get("/api/health");
    expect("reactUiOnly" in health.body).toBe(false);
    expect((await request(app).get("/dashboard")).headers.location).toBe("/#/dashboard");
  });
});

describe("React routing without a flag", () => {
  it("serves the React entry at the root without redirecting", async () => {
    const built = existsSync("web/dist/index.html");
    for (const path of ["/", "/index.html", "/?a=1"]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(built ? 200 : 404);
      expect(res.headers.location).toBeUndefined();
      expect(res.text).toContain(built ? '<div id="root"></div>' : "Run: npm run web:build");
    }
  });

  it("redirects old app entry URLs to the root, keeping the query string", async () => {
    for (const [from, to] of [["/app", "/"], ["/app/", "/"], ["/app/index.html?a=1", "/?a=1"]]) {
      const res = await request(app).get(from);
      expect(res.status, from).toBe(302);
      expect(res.headers.location, from).toBe(to);
    }
    expect((await request(app).get("/dashboard")).headers.location).toBe("/#/dashboard");
  });

  it("says so in /api/health", async () => {
    process.env.REACT_UI_ONLY = "true";
    expect((await request(app).get("/api/health")).body.reactUiOnly).toBe(true);
  });

  it("still serves the classic assets the /classic/ page loads", async () => {
    process.env.REACT_UI_ONLY = "true";
    expect((await request(app).get("/app.js")).status).toBe(200);
    expect((await request(app).get("/style.css")).status).toBe(200);
  });
});

describe("/classic/ is the classic page, flag on or off", () => {
  it.each([undefined, "true"])("REACT_UI_ONLY=%s", async (flag) => {
    if (flag) process.env.REACT_UI_ONLY = flag;
    for (const path of ["/classic", "/classic/"]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(200);
      expect(res.text, path).toContain('<script src="/app.js"></script>');
    }
  });

  it("is where the React app's classic links point", () => {
    expect(read("web/src/lib/api.ts")).toContain("export const classic = (hash: string): string => `/classic/${");
  });
});
