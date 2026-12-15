import { describe, it, expect } from "vitest";
import { generateSpec } from "../src/stages/generator.js";
import type { IR } from "../src/schema/ir.js";

const spec = (steps: any[], meta: Partial<IR["meta"]> = {}) =>
  generateSpec({
    meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "s",
            baseUrl: "https://www.saucedemo.com", ...meta },
    steps,
  } as unknown as IR);

describe("generateSpec", () => {
  // Regression: the click branch was the only action that bypassed resolveCode(), so a
  // legitimate text-only target became safeClick(page, "", "") and Playwright threw
  // "Role must not be empty".
  it("does not emit an empty-role safeClick for a text-only click target", () => {
    const out = spec([{ id: "s1", action: "click", target: { text: "Sauce Labs Fleece Jacket" } }]);
    expect(out).not.toContain('safeClick(page, "", "")');
    expect(out).toContain('page.getByText("Sauce Labs Fleece Jacket").first().click(');
  });

  it("still uses safeClick for a role+name click", () => {
    const out = spec([{ id: "s1", action: "click", target: { role: "button", name: "Login" } }]);
    expect(out).toContain('safeClick(page, "button", "Login")');
  });

  it("without ACTION_SETTLE_ENABLED a click keeps the plain domcontentloaded wait", () => {
    const out = spec([{ id: "s1", action: "click", target: { role: "button", name: "Continue" } }]);
    expect(out).not.toContain("armActionSettle");
    expect(out).toContain('await page.waitForLoadState("domcontentloaded", { timeout:');
  });

  it("ACTION_SETTLE_ENABLED arms navigation settling before a click and cleans it up afterward", () => {
    process.env.ACTION_SETTLE_ENABLED = "true";
    let out = "";
    try { out = spec([{ id: "s1", action: "click", target: { role: "button", name: "Continue" } }]); }
    finally { delete process.env.ACTION_SETTLE_ENABLED; }
    expect(out).toContain("function armActionSettle(page");
    expect(out).toContain("const settleAfterClick = armActionSettle(page); try {");
    expect(out).toContain("finally { await settleAfterClick(); }");
    expect(out.indexOf("const settleAfterClick = armActionSettle(page); try {")).toBeLessThan(
      out.indexOf('safeClick(page, "button", "Continue")'),
    );
    expect(out).not.toContain('await page.waitForLoadState("networkidle"');
  });

  // Regression: getByText("Amazon") matched a hidden <option> inside a dropdown menu ahead of
  // the real, visible "Amazon" text elsewhere on the page — toBeVisible() then polled a hidden
  // element for the full timeout. `.and(page.locator(':visible'))` is the real fix — verified
  // directly against Playwright's own type declarations AND with a real headless-browser run
  // that `.filter({ visible: true })` does NOT work (it's not a real filter() option in this
  // Playwright version — silently ignored, not an error) while `.and(locator(':visible'))`
  // correctly drops the hidden match. Must come BEFORE any trailing .first()/.nth() that
  // resolveCode() already appends: applying it AFTER narrowing locks onto whichever candidate
  // happened to be first in DOM order, and if THAT one is hidden, intersecting it with :visible
  // afterward just empties the locator instead of finding the visible sibling — also verified
  // directly with a real browser (0 matches with the wrong order, 1 correct match with the
  // right one). Three target shapes, three different trailing modifiers (or none) — all three
  // must put .and() first.
  it("narrows visible assertions to visible-only candidates, before any trailing .first()/.nth()", () => {
    const visibleOf = (t: any) =>
      spec([{ id: "s1", action: "assert", assertion: "visible", target: t }])
        .split("\n").find(l => l.includes("toBeVisible"))!;

    const text = visibleOf({ text: "Amazon" });
    expect(text).toContain("page.getByText(\"Amazon\").and(page.locator(':visible')).first()");
    expect(text).not.toMatch(/\.first\(\)\.and/);
    expect(text).not.toContain("filter({ visible: true })"); // not a real Playwright option

    const css = visibleOf({ css: "#logo" });
    expect(css).toContain("page.locator(\"#logo\").and(page.locator(':visible')).first()");
    expect(css).not.toMatch(/\.first\(\)\.and/);

    const role = visibleOf({ role: "button", name: "All" });
    expect(role).toContain("(await locate(page, \"button\", \"All\")).and(page.locator(':visible'))");

    // hidden/enabled/disabled must NOT gain the narrowing — they need the SAME element the step
    // resolved, not a visibility-narrowed candidate set.
    const hidden = spec([{ id: "s1", action: "assert", assertion: "hidden", target: { text: "Amazon" } }]);
    expect(hidden).not.toContain(":visible");
  });

  // Regression: "verify the page title is X" had no correct compilation target — the IR
  // assertion enum had no title option, so the step degraded to text_equals/text_contains
  // against a { text } target, i.e. a body-text search for a string that (on most sites)
  // exists only inside <title>. Reproduced repeatedly against amazon.in, whose title appears
  // zero times in the rendered body — a guaranteed timeout, by construction.
  it("compiles title assertions against page title metadata, not body text", () => {
    const contains = spec([{ id: "s1", action: "assert", assertion: "title_contains", value: "Amazon.in" }]);
    expect(contains).toContain('await expect(page).toHaveTitle(new RegExp("Amazon\\\\.in")');
    expect(contains).not.toContain("getByText");

    const equals = spec([{ id: "s1", action: "assert", assertion: "title_equals", value: "Amazon.in" }]);
    expect(equals).toContain('await expect(page).toHaveTitle("Amazon.in"');
    expect(equals).not.toContain("getByText");
  });

  it("refuses a title assertion with no comparison value, like every other comparison", () => {
    expect(() => spec([{ id: "s1", action: "assert", assertion: "title_contains" }]))
      .toThrow(/no comparison value/);
  });

  // Regression: safeClick's ladder had two calls with NO explicit timeout
  // (scrollIntoViewIfNeeded, hover), each inheriting Playwright's 30s action default. On a
  // genuinely hidden element none of them ever become actionable, so worst case was
  // 30+5+30+3+30+10+5 ≈ 113s for ONE click step — over the executor's own kill timer, so the
  // process was SIGKILLed before any report could be written and the failure was undiagnosable.
  // Every call in the ladder must carry its own bound.
  it("bounds every call in safeClick's ladder with an explicit timeout", () => {
    const out = spec([{ id: "s1", action: "click", target: { role: "button", name: "Login" } }]);
    const ladder = out.slice(out.indexOf("async function safeClick"));
    // Comments only, stripped — the explanation inside this helper naturally mentions the very
    // bare calls being asserted against, so matching raw source would test the prose, not the code.
    const body = ladder.slice(0, ladder.indexOf("\n}"))
      .split("\n").filter(l => !l.trim().startsWith("//")).join("\n");

    // No bare scrollIntoViewIfNeeded()/hover() — those inherit the 30s default.
    expect(body).not.toMatch(/scrollIntoViewIfNeeded\(\)/);
    expect(body).not.toMatch(/\.hover\(\)/);
    // Every waitFor/click/hover/scroll call carries a timeout.
    const calls = body.match(/\.(scrollIntoViewIfNeeded|waitFor|hover|click)\([^)]*\)/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(c).toMatch(/timeout:\s*\d+/);
  });

  // Regression: getByRole's `name` defaults to a case-insensitive SUBSTRING match, so asserting
  // the real discovered button "All" also matched a video player's hidden "restore all settings
  // to the default" button (picked confidently — count was 1) and, on the click path, a
  // 4-element strict-mode violation including an "Open All Categories Menu" hamburger. The name
  // is never a guess by this point (groundingError rewrites it to a verified element's exact
  // accessible name), so the injected helper must demand an exact match.
  it("injects a locate() helper that matches names exactly, not by substring", () => {
    const out = spec([{ id: "s1", action: "assert", target: { role: "button", name: "All" }, assertion: "visible" }]);
    expect(out).toContain("getByRole(role, { name, exact: true })");
    // :has-text() is a substring match over the whole subtree — the other half of the same bug.
    expect(out).not.toContain(':has-text("');
    expect(out).toContain(":text-is(");
    expect(out).toContain("getByText(name, { exact: true })");
  });

  // Regression: a derived name cannot be matched by getByRole, so a verified selector has
  // to win even when role+name are both present.
  it("prefers a verified css selector over role+name", () => {
    const out = spec([{ id: "s1", action: "click",
      target: { role: "link", name: "shopping cart link", css: '[data-test="shopping-cart-link"]' } }]);
    expect(out).not.toContain("safeClick");
    expect(out).toContain('page.locator("[data-test=\\"shopping-cart-link\\"]")');
  });

  // Regression: resolveCode already returns a full locator expression, so the hover branch
  // was emitting page.locator(<Locator>) — invalid, could never have run.
  it("does not nest a Locator inside page.locator for a hover preAction", () => {
    const out = spec([{ id: "s1", action: "click",
      target: { role: "link", name: "Menu" },
      preAction: { action: "hover", target: { role: "link", name: "Menu" } } }]);
    expect(out).not.toMatch(/page\.locator\(\s*\(await locate/);
    expect(out).toContain("(await locate(page, \"link\", \"Menu\")).hover()");
  });

  // Regression: 30 vacuous toHaveURL(new RegExp("")) across the run history — matches any
  // page, so the step reported a confident pass while verifying nothing.
  it("refuses to emit a comparison assertion with no value", () => {
    expect(() => spec([{ id: "s1", action: "assert",
      target: { role: "heading", name: "x" }, assertion: "text_contains" }]))
      .toThrow(/no comparison value/);
  });

  // Regression: a recorder "check text" step with no nameable element (recorder.ts assert_text, and
  // the live trial's saved check) has no target. emitAssert dereferenced it and threw, so such a
  // recording could be saved but neither previewed nor replayed. Executed for real in
  // tests/assertTextBrowser.test.ts (D-19).
  it("emits a targetless text check as visible page text, narrowed to visible before .first()", () => {
    const line = (step: any) => spec([{ id: "s1", ...step }]).split("\n").find(l => l.includes("toBeVisible"))!;
    expect(line({ action: "assert", assertion: "text_contains", value: "Order placed" }))
      .toContain(`await expect(page.getByText("Order placed").and(page.locator(':visible')).first()).toBeVisible({ timeout: `);
    expect(line({ action: "assert", assertion: "text_equals", value: "Order placed" }))
      .toContain(`page.getByText("Order placed", { exact: true }).and(page.locator(':visible')).first()`);
    // A run token is resolved when the spec runs, from the one RUN_CTX the header declares.
    const tokened = spec([{ id: "s1", action: "assert", assertion: "text_contains", value: "QA-proof-{{uid}}" }]);
    expect(tokened).toContain(`page.getByText(resolveRunTokens("QA-proof-{{uid}}", RUN_CTX)).and(page.locator(':visible')).first()`);
    expect(tokened).toContain("const RUN_CTX = {");
    // Still no vacuous check: an empty value matches every page.
    for (const value of [undefined, "", "   "]) {
      expect(() => spec([{ id: "s1", action: "assert", assertion: "text_contains", value }])).toThrow(/vacuous assertion/);
      expect(() => spec([{ id: "s1", action: "assert", assertion: "text_equals", value }])).toThrow(/vacuous assertion/);
    }
  });

  // An upload whose saved file name carries a run token uploads under a fresh name on every run, so
  // a later check for that name can only be met by this run's own upload.
  it("resolves a run token in an upload's file name when the spec runs", () => {
    const asset = { ref: "a".repeat(32), fileName: "QA-proof-{{uid}}.pdf", mimeType: "application/pdf", size: 9, sha256: "b".repeat(64) };
    const out = spec([{ id: "s1", action: "upload", target: { css: "#doc" }, assets: [asset], uploadMode: "input" }]);
    expect(out).toContain(`resolveTestAsset("${asset.ref}", resolveRunTokens("QA-proof-{{uid}}.pdf", RUN_CTX), "application/pdf")`);
    expect(out).toContain("const RUN_CTX = {");
    // A plain name stays a literal, and needs no run context.
    const plain = spec([{ id: "s1", action: "upload", target: { css: "#doc" }, assets: [{ ...asset, fileName: "quote.pdf" }], uploadMode: "input" }]);
    expect(plain).toContain(`resolveTestAsset("${asset.ref}", "quote.pdf", "application/pdf")`);
    expect(plain).not.toContain("RUN_CTX");
  });

  it("reads a url_contains path from target.url when value is absent", () => {
    const out = spec([{ id: "s1", action: "assert", target: { url: "/inventory.html" }, assertion: "url_contains" }]);
    expect(out).toContain('toHaveURL(new RegExp("/inventory\\\\.html")');
  });

  it("emits one test.step per IR step", () => {
    const out = spec([
      { id: "s1", action: "navigate", target: { url: "/" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Username" }, value: "u" },
      { id: "s3", action: "assert", target: { role: "button", name: "Login" }, assertion: "hidden" },
    ]);
    expect(out.match(/await test\.step\(/g)?.length).toBe(3);
  });

  it("marks a truncated IR in the generated file", () => {
    const out = spec([{ id: "s1", action: "navigate", target: { url: "/" } }],
      { truncated: true, truncationNote: "could not ground step s2" });
    expect(out).toContain("// PARTIAL:");
    expect(out).toContain("could not ground step s2");
  });

  // Regression: a `//` line comment ends at the first newline. sourcePrompt is free-form
  // user text — nothing stops it from containing a literal newline — and an unsanitized
  // `// Source: ${sourcePrompt}` interpolation let the rest of the prompt fall onto a bare,
  // uncommented line, producing "SyntaxError: Missing semicolon" in the generated spec.
  it("never emits a raw newline into the Feature/Source comment lines", () => {
    const out = spec([{ id: "s1", action: "navigate", target: { url: "/" } }], {
      feature: "Auth\nInjected",
      sourcePrompt: "select the product named '\nSauce Labs Fleece Jacket\n' and click it",
    });
    const sourceLine = out.split("\n").find((l) => l.startsWith("// Source:"));
    const featureLine = out.split("\n").find((l) => l.startsWith("// Feature:"));
    expect(sourceLine).toBe("// Source: select the product named ' Sauce Labs Fleece Jacket ' and click it");
    expect(featureLine).toBe("// Feature: Auth Injected");
  });

  it("rewrites networkidle, which hangs on real sites", () => {
    const out = spec([{ id: "s1", action: "navigate", target: { url: "/" } }]);
    expect(out).not.toContain("networkidle");
  });

  // Regression: the screenshot path was hard-coded "artifacts/step-N.png", relative to the
  // Playwright process CWD — so every run and every case overwrote the same nine files at
  // the repo root. With concurrent users that is a cross-user leak.
  it("writes per-step screenshots into the directory it is given", () => {
    const out = generateSpec({
      meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "s", baseUrl: "https://x" },
      steps: [{ id: "s1", action: "navigate", target: { url: "/" } }],
    } as unknown as IR, "runs/abc/cases/case-0/artifacts");
    expect(out).toContain('await shot(page, "runs/abc/cases/case-0/artifacts/step-1.png")');
    expect(out).not.toContain('"artifacts/step-1.png"');
  });

  it("normalises Windows separators in the screenshot directory", () => {
    const out = generateSpec({
      meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "s", baseUrl: "https://x" },
      steps: [{ id: "s1", action: "navigate", target: { url: "/" } }],
    } as unknown as IR, "runs\\abc\\artifacts\\");
    expect(out).toContain('await shot(page, "runs/abc/artifacts/step-1.png")');
  });
});

// ---------------------------------------------------------------------------
// Screenshot capture. Regression: step screenshots came out solid white (4,254-byte
// PNGs) because `page.screenshot()` fired immediately after the action, catching the
// app's JS-driven fade-in at ~0% opacity.
// ---------------------------------------------------------------------------

describe("generateSpec — screenshots", () => {
  const ir = (steps: any[]) => ({
    meta: { feature: "f", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://x.example" },
    steps,
  }) as any;

  const threeSteps = ir([
    { id: "s1", action: "navigate", target: { url: "/" } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Email" }, value: "a@b.c" },
    { id: "s3", action: "assert", target: { role: "button", name: "Sign In" }, assertion: "hidden" },
  ]);

  it("routes every step capture through the settling helper, never a bare screenshot", () => {
    const spec = generateSpec(threeSteps, "runs/demo/artifacts");
    expect(spec).not.toMatch(/await page\.screenshot\(\{ path/);
    expect(spec.match(/await shot\(page, /g) ?? []).toHaveLength(3);
  });

  // Unconditional injection — a `needsShot` gate could compute false and emit a spec that
  // calls a function that isn't there.
  it("always injects the helper, exactly once", () => {
    for (const spec of [generateSpec(threeSteps, "a"), generateSpec(ir([{ id: "s1", action: "navigate", target: { url: "/" } }]), "a")]) {
      expect(spec.match(/async function shot\(/g) ?? []).toHaveLength(1);
      expect(spec).toContain('import { writeFileSync } from "node:fs"');
    }
  });

  // generateSpec rewrites "networkidle" -> "domcontentloaded" on the way out; the helper must
  // not depend on a wait that rewrite would silently change.
  it("does not rely on networkidle", () => {
    expect(generateSpec(threeSteps, "a")).not.toContain("networkidle");
  });
});

describe("{{uid}}: a create flow's names are unique on every run", () => {
  // Run 2026-10-24T14-53-11-800Z-86059d19: the valid Lead case was blocked by the org's duplicate rule
  // ("Similar Records Exist") because earlier runs had created the same name. Made-up values.
  const spec = generateSpec({
    meta: { feature: "Zq", title: "Create a Zq", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" },
    steps: [
      { id: "s1", action: "navigate", target: { url: "/new" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Zq Name", css: "#n" }, value: "Zq Smith {{uid}}" },
    ],
  } as unknown as IR);

  it("declares one run context and resolves the token with it, so no literal {{uid}} is typed", () => {
    const decl = spec.match(/const RUN_CTX = [^;]+;\nconst resolveRunTokens = [\s\S]+?\}\);/)?.[0];
    expect(decl).toBeTruthy();
    const fillArg = spec.match(/\.fill\((.+?), \{ timeout/)?.[1];
    expect(fillArg).toBeTruthy();
    const typed = new Function(`${decl} return ${fillArg};`)() as string;
    expect(typed).toMatch(/^Zq Smith [a-z0-9]{4,}$/);
    expect(typed).not.toContain("{{uid}}");
    // The report reads the values back from results.json (app.js runTokensOf).
    expect(spec).toContain('annotations.push({ type: "run-tokens", description: JSON.stringify(RUN_CTX) })');
  });

  it("resolves phone and date tokens at run time too, in the token's locale", () => {
    const s = generateSpec({
      meta: { feature: "Zq", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" },
      steps: [
        { id: "s1", action: "fill", target: { role: "textbox", name: "Zq Phone", css: "#p" }, value: "{{phone}}" },
        { id: "s2", action: "fill", target: { role: "textbox", name: "Zq Due", css: "#d" }, value: "{{date:+30:en-GB}}" },
      ],
    } as unknown as IR);
    const decl = s.match(/const RUN_CTX = [^;]+;\nconst resolveRunTokens = [\s\S]+?\}\);/)?.[0];
    const args = [...s.matchAll(/\.fill\((.+?), \{ timeout/g)].map((m) => m[1]);
    const [phone, due] = args.map((a) => new Function(`${decl} return ${a};`)() as string);
    expect(phone).toMatch(/^[0-9]{10}$/);
    expect(due).toMatch(/^[0-9]{2}\/[0-9]{2}\/[0-9]{4}$/);   // en-GB: day first
  });

  it("a spec without the token is unchanged", () => {
    const plain = generateSpec({
      meta: { feature: "Zq", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" },
      steps: [{ id: "s1", action: "fill", target: { role: "textbox", name: "Zq Name", css: "#n" }, value: "Zq Smith" }],
    } as unknown as IR);
    expect(plain).not.toContain("RUN_CTX");
  });

  // Run 2026-10-25T06-38-05-178Z-ebdc2303 case-3 asserted getByText('VisibleLast {{uid}}'): the literal
  // token never appears on a page. An assertion names the SAME record the fills created, so it is
  // resolved with the same run context.
  it("resolves run tokens in an assertion's text and value with the fills' context", () => {
    const s = generateSpec({
      meta: { feature: "Zq", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" },
      steps: [
        { id: "s1", action: "fill", target: { role: "textbox", name: "Zq Name", css: "#n" }, value: "Zq Kim {{uid}}" },
        { id: "s2", action: "assert", target: { text: "Zq Kim {{uid}}" }, assertion: "visible" },
        { id: "s3", action: "assert", target: { role: "heading", name: "Zq Title", css: "h1" }, assertion: "text_contains", value: "Zq Kim {{uid}}" },
      ],
    } as unknown as IR);
    expect(s).toContain('getByText(resolveRunTokens("Zq Kim {{uid}}", RUN_CTX))');
    expect(s).toContain('toContainText(resolveRunTokens("Zq Kim {{uid}}", RUN_CTX)');
    expect(s.match(/const RUN_CTX = /g)).toHaveLength(1);
  });

  it("a lookup select emits lookupPick with its helper, never choose", () => {
    const s = generateSpec({
      meta: { feature: "Zq", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" },
      steps: [{ id: "s1", action: "select", target: { role: "combobox", name: "Zq Firm Name", css: "#f", lookup: true }, value: "" }],
    } as unknown as IR);
    expect(s).toContain("await lookupPick(page,");
    expect(s).toContain("async function lookupPick(");
    expect(s).not.toContain("await choose(");
  });
});

describe("a text check after a record's Details tab scrolls its lazy sections in first", () => {
  const meta = { feature: "Zq", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" };
  const spec = generateSpec({ meta, steps: [
    { id: "s1", action: "click", target: { role: "button", name: "Save", css: "#save" } },
    { id: "s2", action: "assert", target: { text: "was created" }, assertion: "visible" },
    { id: "s3", action: "click", target: { role: "tab", name: "Details" } },
    { id: "s4", action: "assert", target: { text: "Zq Expiry" }, assertion: "visible" },
  ] } as unknown as IR);

  it("reveals only after the Details click, never before the toast check", () => {
    expect(spec).toContain('await sfReveal(page, "Zq Expiry");');
    expect(spec).not.toContain('sfReveal(page, "was created")');
    expect(spec).toContain("async function sfReveal(page, text, ready)");
    // Lightning scrolls an inner region: the window never moves, so the reveal must use the wheel.
    expect(spec).toContain("page.mouse.wheel(");
    expect(spec).not.toContain("window.scrollBy");
  });

  it("adds nothing to a spec with no Details tab", () => {
    const plain = generateSpec({ meta, steps: [{ id: "s1", action: "assert", target: { text: "Zq" }, assertion: "visible" }] } as unknown as IR);
    expect(plain).not.toContain("sfReveal");
  });

  // Run 2026-11-03T07-53-37-813Z-73f793bc: getByText("SLA") also matched "SLA Expiration Date".
  it("a field presence check matches the label exactly, after revealing it", () => {
    const s = generateSpec({ meta, steps: [
      { id: "s1", action: "assert", target: { field: "Zq SLA" }, assertion: "visible" },
    ] } as unknown as IR);
    expect(s).toContain('page.getByText("Zq SLA", { exact: true })');
    expect(s).toContain('await sfReveal(page, "Zq SLA");');
  });

  // The click salesforceGuidance inserts (id sf-details) may sit on a page without the tab: it waits
  // briefly for it and skips when absent. A click the model wrote itself stays a plain click.
  it("an inserted Details click is skipped when the page has no Details tab", () => {
    const s = generateSpec({ meta, steps: [
      { id: "sf-details", action: "click", target: { role: "tab", name: "Details" } },
    ] } as unknown as IR);
    expect(s).toContain('page.getByRole("tab", { name: "Details", exact: true }).first()');
    expect(s).toMatch(/waitFor\(\{ state: "visible", timeout: 5000 \}\)\.then\(\(\) => true, \(\) => false\)\) await tab\.click/);
  });

  it("an inserted Related click opens the record's own Related or Activity tab, whichever is not selected", () => {
    const s = generateSpec({ meta, steps: [
      { id: "sf-related-2", action: "click", target: { role: "tab", name: "Related" } },
    ] } as unknown as IR);
    expect(s).toContain('for (const name of ["Related", "Activity"])');
    expect(s).toContain('(await t.getAttribute("aria-selected")) !== "true"');
    expect(s).not.toContain("safeClick");
  });
});

// A Lightning picklist is a <button role="combobox"> showing the chosen value as its text. The
// value branch of assertChoice threw "Not an input element" on it; its visible text is what to
// compare. Executed in a real browser (D-19), extracted from a generated spec.
describe("assertChoice on a button-style combobox", () => {
  it("compares the button's visible text, per mode", async () => {
    const { chromium, expect: pwExpect } = await import("@playwright/test");
    const { extractFn } = await import("./fixtures/specHelpers.js");
    const out = spec([{ id: "s1", action: "assert", target: { role: "combobox", name: "Stage" },
      assertion: "text_equals", value: "Prospecting" }]);
    const assertChoice = new Function("expect", `${extractFn(out, "assertChoice")}\nreturn assertChoice;`)(pwExpect);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(`<button type="button" role="combobox" aria-label="Stage" aria-expanded="false"><span>Prospecting</span><span style="display:none">Qualification</span></button>`);
      const box = page.getByRole("combobox", { name: "Stage" });
      await assertChoice(box, "Prospecting", "equals");
      await assertChoice(box, "Prosp", "contains");
      await expect(assertChoice(box, "Qualification", "equals")).rejects.toThrow(/toHaveText/);
      await expect(assertChoice(box, "Qualification", "contains")).rejects.toThrow(/toContainText/);
    } finally {
      await browser.close();
    }
  }, 60_000);
});

// Run 2026-11-10T08-43-46-389Z-e1f1d89b: a screen flow's "Technology" radio, named from the accessibility
// snapshot and without a selector, was looked for near its text inside a dialog and never found.
describe("a named radio or checkbox with no selector", () => {
  const meta = { feature: "Zq", title: "t", priority: "high", sourcePrompt: "p", baseUrl: "https://zq.example" };
  it("is checked by its role and name, forced past the control drawn over it", () => {
    const s = generateSpec({ meta, steps: [{ id: "s1", action: "check", target: { role: "radio", name: "Zq Tech" } }] } as unknown as IR);
    expect(s).toContain('page.getByRole("radio", { name: "Zq Tech", exact: true }).first().check({ force: true');
  });
  it("a click on a named radio ticks it the same way (its label intercepts a plain click)", () => {
    const s = generateSpec({ meta, steps: [{ id: "s1", action: "click", target: { role: "radio", name: "Zq Tech", css: "#zq > span:nth-of-type(1) > input" } }] } as unknown as IR);
    expect(s).toContain('page.getByRole("radio", { name: "Zq Tech", exact: true }).first().check({ force: true');
    expect(s).not.toContain("safeClick");
  });

  it("one with a selector keeps the usual lookup", () => {
    const s = generateSpec({ meta, steps: [{ id: "s1", action: "check", target: { role: "checkbox", name: "Zq Agree", css: "#zq" } }] } as unknown as IR);
    expect(s).not.toContain('getByRole("checkbox", { name: "Zq Agree", exact: true }).first().check({ force: true');
  });
});

describe("generateSpec — opens_url_contains", () => {
  it("clicks the link and matches every address it asked for, a new tab's included", () => {
    const s = spec([{ id: "a", action: "assert", target: { role: "link", name: "Zq Delivery" }, assertion: "opens_url_contains", value: "http://zq.example/track?n=1" }]);
    expect(s).toContain('page.context().waitForEvent("page"');
    expect(s).toContain("r.isNavigationRequest()");
    // Salesforce's redirect page carries the link's own address in ?url=.
    expect(s).toContain('u.searchParams.get("url")');
    expect(s).toContain(String.raw`new RegExp("http://zq\\.example/track\\?n=1")`);
    expect(() => spec([{ id: "b", action: "assert", target: { role: "link", name: "Zq" }, assertion: "opens_url_contains", value: "" }])).toThrow();
    // A link never looks in the actions menu; a button does, when the header lacks it.
    expect(s).not.toContain("Show more actions");
    const b = spec([{ id: "c", action: "assert", target: { role: "button", name: "Zq Search" }, assertion: "opens_url_contains", value: "https://zq.example/s" }]);
    expect(b).toContain('page.getByRole("menuitem", { name: "Zq Search", exact: true })');
    const m = spec([{ id: "d", action: "assert", target: { role: "menuitem", name: "Zq Search" }, assertion: "opens_url_contains", value: "https://zq.example/s" }]);
    expect(m).toContain('page.getByRole("button", { name: "Zq Search", exact: true })');
  });
});
