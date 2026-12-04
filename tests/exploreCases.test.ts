import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { GREENLEAF_LOGIN, greenleaf } from "../src/bench/sites/greenleaf/server.js";
import { listen } from "../src/bench/sites/kit.js";
import { runExploreCases } from "../src/explore/cases.js";
import type { ExploreMap } from "../src/explore/map.js";
import { findVideo } from "../src/stages/executor.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/explore-greenleaf-map.json", import.meta.url), "utf8")) as ExploreMap;
const filesUnder = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(d, e.name)) : [path.join(d, e.name)]));
const H = "https://greenleaf.test";

/** The fixture map plus the durable steps a real run records: sign-in (env refs), the setup chain, and the way to Checkout. */
function mapWithSteps(): ExploreMap {
  const m: ExploreMap = JSON.parse(JSON.stringify(fixture));
  m.startUrl = `${H}/`;
  m.signIn = { loginUrl: `${H}/login`, steps: [
    { id: "a", action: "fill", target: { role: "textbox", name: "Email" }, value: "${env:TEST_USERNAME}" },
    { id: "b", action: "fill", target: { label: "Password" }, value: "${env:TEST_PASSWORD}" },
    { id: "c", action: "click", target: { role: "button", name: "Sign in" } },
  ] };
  m.setup = [{ at: "s1", steps: [
    { id: "d", action: "navigate", target: { url: `${H}/p/apple-1kg` } },
    { id: "e", action: "click", target: { role: "button", name: "Add to cart" } },
  ] }];
  m.transitions.find((t) => t.id === "t2")!.steps = [{ id: "f", action: "click", target: { role: "link", name: "Cart" } }];
  m.entries.find((e) => e.id === "s3")!.controls[0].name = "Apply coupon"; // the name the page really has
  return m;
}

it("runs coupon cases with 0 model calls: right verdicts on a working and a broken site, blocked case not run", async () => {
  const creds = { username: GREENLEAF_LOGIN.user, password: GREENLEAF_LOGIN.password, secret: true };
  const ids = ["coupon-invalid:s3:Coupon code", "coupon-valid:s3:Coupon code", "blocked:i8"];
  const inputs = { "valid coupon code": "FRESH10", "expected discount text": "10% off" };
  const exploreRunId = `test-explore-${Date.now()}`;
  const dir = path.join("runs", exploreRunId, "explore");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "map.json"), JSON.stringify(mapWithSteps()));
  try {
    for (const broken of [false, true]) {
      const site = await listen(greenleaf(broken ? { broken: "coupon" } : {}));
      try {
        const { runId, blocked, done } = await runExploreCases({ exploreRunId, ids, inputs, creds, baseUrl: site.base, replay: false });
        const out = (await done)!;
        expect(blocked.map((b) => b.id)).toEqual(["blocked:i8"]);
        expect(existsSync(path.join("runs", runId, "cases", "case-2"))).toBe(false);
        expect(out.results.map((r) => r.status)).toEqual(["passed", broken ? "failed" : "passed"]);
        expect(JSON.parse(readFileSync(path.join("runs", runId, "08-llm-usage.json"), "utf8")).calls).toBe(0);
        // The secret input (the valid code) is a reference on disk; no file in the run or the saved cases holds the raw value.
        for (const f of [...filesUnder(path.join("runs", runId)), ...filesUnder(dir)].filter((f) => !/\.(webm|png|jpe?g|zip)$/.test(f))) expect(readFileSync(f, "latin1"), f).not.toContain("FRESH10");
        expect(findVideo(path.join("runs", runId, "cases", "case-0", "artifacts"))).toBeTruthy();
      } finally { await site.close(); }
    }
  } finally { rmSync(path.join("runs", exploreRunId), { recursive: true, force: true }); }
}, 240_000);
