import { afterEach, describe, expect, it } from "vitest";
import { AppModel } from "../src/schema/appModel.js";
import { excludedKinds, filterToFocus, focusGuidance, focusPages, requestTestsLogin, requestTestsSecurity, requestTestsSignup } from "../src/stages/caseFocus.js";
import { finalizeCaseSelection, type TestCase } from "../src/stages/testCases.js";

/**
 * FOCUSED_CASES_ENABLED: extra cases test the request's own feature. Fixtures mirror real runs
 * (2026-11-17/18 on the LMS): "test the Admin area" got "Login with invalid password"; "test
 * Assignments…" got empty and XSS searches on the dashboard.
 */
const base = "https://lms.test";
const page = (p: string) => ({ url: `${base}${p}`, title: "LearnVibes", concepts: [], elements: [] });
const model = AppModel.parse({
  baseUrl: base,
  auth: { status: "authenticated", loginUrl: `${base}/login` },
  pages: [page("/login"), page("/signup"), page("/dashboard"), page("/admin"), page("/assignments"), page("/learning")],
});
const tc = (title: string, targetUrl: string, extra: Partial<TestCase> = {}): TestCase =>
  ({ title, targetUrl: `${base}${targetUrl}`, category: "valid", priority: "high", feature: "x", steps: ["s"], expected: "e", ...extra } as TestCase);

afterEach(() => { delete process.env.FOCUSED_CASES_ENABLED; });

describe("focused cases", () => {
  it("reads the request's pages from page paths, not titles (every title holds the site name)", () => {
    const f = focusPages(model, "Test the Assignments page of LearnVibes")!;
    expect(f.size).toBe(1);
    expect([...f][0]).toMatch(/\/assignments$/);
    expect(focusPages(model, "check this website")).toBeNull();
  });

  it("tells testing login apart from signing in first", () => {
    expect(requestTestsLogin("Test signing in and out of LearnVibes")).toBe(true);
    expect(requestTestsLogin("Test the LearnVibes login page")).toBe(true);
    expect(requestTestsLogin("Log in with the given Admin account and test the ADMIN area")).toBe(false);
  });

  it("drops a login case the Admin request did not ask for, keeps the Admin cases", () => {
    const req = "Log in with the given Admin account and test the ADMIN area";
    const cases = [tc("Admin opens the Admin panel", "/login", { fromPrompt: true }), tc("Open each Admin section", "/admin"),
      tc("Login with invalid password", "/login", { category: "invalid-input" })];
    const r = filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model);
    expect(r.kept.map((c) => c.title)).toEqual(["Admin opens the Admin panel", "Open each Admin section"]);
    expect(r.dropped[0].reason).toMatch(/login page/);
  });

  it("drops search fillers on another page, keeps a case whose title names a requested page", () => {
    const req = "Test the Learning paths and Assignments";
    const cases = [tc("Learner opens a path", "/dashboard", { fromPrompt: true }), tc("Submit search with empty input", "/dashboard", { category: "empty-boundary" }),
      tc("Navigate to Learning via top nav", "/dashboard"), tc("Filter assignments by Lessons", "/assignments")];
    const r = filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model);
    expect(r.kept.map((c) => c.title)).toEqual(["Learner opens a path", "Navigate to Learning via top nav", "Filter assignments by Lessons"]);
  });

  it("keeps login cases when the request is about login", () => {
    const req = "Test signing in and out of LearnVibes";
    const cases = [tc("Sign in and out", "/login", { fromPrompt: true }), tc("Wrong password is rejected", "/login", { category: "invalid-input" })];
    expect(filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model).kept).toHaveLength(2);
  });

  it("selection is unchanged with the flag off, and focused with it on", () => {
    const req = "Test the Assignments page";
    const cases = [tc("Assignments list shows filters", "/assignments", { fromPrompt: true }), tc("Search with gibberish", "/dashboard", { category: "invalid-input" })];
    expect(finalizeCaseSelection(cases, ["functional", "security"] as never, "standard", false, `${base}/login`, { model, request: req })).toHaveLength(2);
    process.env.FOCUSED_CASES_ENABLED = "true";
    expect(finalizeCaseSelection(cases, ["functional", "security"] as never, "standard", false, `${base}/login`, { model, request: req }).map((c) => c.title))
      .toEqual(["Assignments list shows filters"]);
    // A person's own pick through the gate is never second-guessed.
    expect(finalizeCaseSelection(cases, ["functional", "security"] as never, "standard", true, `${base}/login`, { model, request: req })).toHaveLength(2);
  });

  it("the prompt names the request's pages", () => {
    expect(focusGuidance(model, focusPages(model, "Test the Admin area"))).toMatch(/\/admin/);
  });

  it("drops sign-up and injection extras unless the request asks for them", () => {
    const req = "Test the Admin area";
    const cases = [tc("Admin opens the panel", "/admin", { fromPrompt: true }), tc("Sign up with a new email", "/signup"),
      tc("XSS in the user search", "/admin", { category: "security-xss" }), tc("Add a user with an empty name", "/admin", { category: "empty-boundary" })];
    const r = filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model);
    expect(r.kept.map((c) => c.title)).toEqual(["Admin opens the panel", "Add a user with an empty name"]);
    const asked = "Test the Admin area, including security of its search, and the sign up page";
    expect(filterToFocus(cases, focusPages(model, asked), `${base}/login`, asked, model).kept).toHaveLength(4);
    expect(requestTestsSignup("test registration")).toBe(true);
    expect(requestTestsSecurity("check SQL injection on search")).toBe(true);
    expect(requestTestsSecurity("Test the Admin area")).toBe(false);
  });

  it("a request naming no page keeps extras on the main case's own page", () => {
    const req = "check this website";
    const cases = [tc("Home page smoke", "/dashboard", { fromPrompt: true }), tc("Home filter with no results", "/dashboard", { category: "invalid-input" }),
      tc("Admin list loads", "/admin")];
    expect(filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model).kept.map((c) => c.title))
      .toEqual(["Home page smoke", "Home filter with no results"]);
  });

  it("but not the login page, when the main case only signs in there first", () => {
    const req = "log in and check the site";
    const cases = [tc("Sign in and look around", "/login", { fromPrompt: true }), tc("Admin list loads", "/admin")];
    expect(filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model).kept).toHaveLength(2);
  });

  it("honours exclusions the user wrote: 'do not write login, sign-up, password or search test cases'", () => {
    const req = "Test the Assignments page. Do not write login, sign-up, password or search test cases. Do not submit any assignment.";
    expect([...excludedKinds(req)].sort()).toEqual(["login", "search", "signup"]);
    const cases = [tc("Assignments list shows filters", "/assignments", { fromPrompt: true }),
      tc("Submit search with empty input", "/assignments", { category: "empty-boundary" }),
      tc("Sign up from the header", "/signup"), tc("Lessons filter shows only lessons", "/assignments")];
    expect(filterToFocus(cases, focusPages(model, req), `${base}/login`, req, model).kept.map((c) => c.title))
      .toEqual(["Assignments list shows filters", "Lessons filter shows only lessons"]);
  });
});
