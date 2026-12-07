import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(new URL(`../web/src/${p}`, import.meta.url), "utf8");

describe("run links point at the route the React router knows (#/run/<id>)", () => {
  it.each(["pages/case/CasePage.tsx", "pages/agentic/components/ExploreCases.tsx"])("%s", (file) => {
    const text = src(file);
    expect(text).not.toContain("#/runs/");
    expect(text).toMatch(/href=\{`#\/run\/\$\{/);
  });
  it("the router has a run route and no runs route", () => {
    const router = src("lib/router.ts");
    expect(router).toMatch(/"run"/);
    expect(router).not.toMatch(/"runs"/);
  });
});
