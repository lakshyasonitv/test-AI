import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import request from "supertest";
import { app } from "../src/server/index.js";

/**
 * REACT_UI_ONLY: "/" opens the React app, the classic UI stays at /classic/. Off: "/" is the classic UI and
 * /api/health has no new field.
 */
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
afterEach(() => { delete process.env.REACT_UI_ONLY; });

describe("REACT_UI_ONLY off (default)", () => {
  it("serves the classic page at / and leaves /api/health and /dashboard as they were", async () => {
    const root = await request(app).get("/");
    expect(root.status).toBe(200);
    expect(root.text).toContain('<script src="/app.js"></script>');
    const health = await request(app).get("/api/health");
    expect("reactUiOnly" in health.body).toBe(false);
    expect((await request(app).get("/dashboard")).headers.location).toBe("/#/dashboard");
  });
});

describe("REACT_UI_ONLY on", () => {
  it("sends / and /index.html to /app/, keeping a query string", async () => {
    process.env.REACT_UI_ONLY = "true";
    for (const [from, to] of [["/", "/app/"], ["/index.html", "/app/"], ["/?a=1", "/app/?a=1"]]) {
      const res = await request(app).get(from);
      expect(res.status, from).toBe(302);
      expect(res.headers.location, from).toBe(to);
    }
    expect((await request(app).get("/dashboard")).headers.location).toBe("/app/#/dashboard");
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
