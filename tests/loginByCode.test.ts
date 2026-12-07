import { describe, expect, it } from "vitest";
import type { Step } from "../src/schema/ir.js";
import { AppModel } from "../src/schema/appModel.js";
import { enforceLoginByCode } from "../src/stages/loginByCode.js";
import { buildLoginPrefix } from "../src/stages/ir.js";
import { credentialFieldMap } from "../src/stages/credentials.js";

/**
 * LOGIN_BY_CODE_ENABLED: sign-in decided by code. Fixtures mirror the failed runs the rules came
 * from (a46d1785, 24c61a3d, 868afc2b c0/c4, ae2574d9), as the model wrote them — before grounding.
 */
const base = "https://lms.test";
const model = AppModel.parse({
  baseUrl: base,
  auth: {
    status: "authenticated", url: `${base}/dashboard`, loginUrl: `${base}/login`,
    loginSteps: [
      { action: "fill", css: "#email", credential: "username" },
      { action: "fill", css: "#password", credential: "password" },
      { action: "click", css: "#signin" },
    ],
  },
  pages: [
    { url: `${base}/login`, title: "Log in", concepts: [], elements: [
      { role: "textbox", name: "you@thinkvibes.com", placeholder: "you@thinkvibes.com", css: "#email", inputType: "email" },
      { role: "textbox", name: "*********", placeholder: "*********", css: "#password", inputType: "password" },
      { role: "button", name: "Sign In", css: "#signin" },
    ], forms: [{ fields: [
      { tag: "input", name: "email", id: "email", placeholder: "you@thinkvibes.com", inputType: "email" },
      { tag: "input", name: "password", id: "password", placeholder: "*********", inputType: "password" },
    ] }] },
    { url: `${base}/settings`, title: "Settings", concepts: [], elements: [
      { role: "textbox", name: "Current password", css: "#cur", inputType: "password" },
    ], forms: [{ fields: [{ tag: "input", name: "current", id: "cur", label: "Current password", inputType: "password" }] }] },
  ],
});
const recorded = buildLoginPrefix(model.auth);
const fieldMap = credentialFieldMap(model);
const run = (steps: Step[], isLoginCase: boolean, credPolicy: "full" | "none", auth = model.auth) =>
  enforceLoginByCode({ steps, isLoginCase, credPolicy, auth, fieldMap, baseUrl: base, recordedLogin: buildLoginPrefix(auth) });

const modelLogin = (email: string, pw: string): Step[] => [
  { id: "s1", action: "navigate", target: { url: "/login" } },
  { id: "s2", action: "fill", target: { role: "textbox", name: "you@thinkvibes.com" }, value: email },
  { id: "s3", action: "fill", target: { role: "textbox", name: "*********" }, value: pw },
  { id: "s4", action: "click", target: { role: "button", name: "Sign In" } },
];

describe("login by code", () => {
  it("records a login to build from", () => { expect(recorded.length).toBeGreaterThan(2); });

  it("1. a precondition login the model wrote with an invented account is replaced by the recorded login", () => {
    const fix = run([...modelLogin("learner@example.com", "CorrectHorseBatteryStaple1!"),
      { id: "s5", action: "click", target: { role: "button", name: "Sign out" } }], false, "none");
    expect(fix && "steps" in fix).toBe(true);
    const steps = (fix as { steps: Step[] }).steps;
    expect(steps.slice(0, recorded.length)).toEqual(recorded);
    expect(JSON.stringify(steps)).not.toContain("learner@example.com");
    expect(steps.slice(recorded.length).map((s) => s.id)).toEqual(["s5"]);
  });

  it("1. a model that clicks around before signing in gets the recorded login first", () => {
    const fix = run([{ id: "s0", action: "navigate", target: { url: "/" } },
      { id: "sA", action: "click", target: { role: "button", name: "Admin" } },
      ...modelLogin("${env:TEST_USERNAME}", "${env:TEST_PASSWORD}").slice(1)], false, "none") as { steps: Step[] };
    expect(fix.steps.slice(0, recorded.length)).toEqual(recorded);
    expect(fix.steps.slice(recorded.length).map((s) => s.id)).toEqual(["s0", "sA"]);
  });

  it("2. a valid login case that started on /dashboard signs in with the recorded login", () => {
    const fix = run([{ id: "s1", action: "navigate", target: { url: "/dashboard" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "you@thinkvibes.com" }, value: "you@thinkvibes.com" },
      { id: "s3", action: "fill", target: { role: "textbox", name: "*********" }, value: "x" },
      { id: "s4", action: "click", target: { role: "button", name: "Sign In" } },
      { id: "s5", action: "assert", assertion: "visible", target: { role: "link", name: "Admin" } }], true, "full") as { steps: Step[] };
    expect(fix.steps.slice(0, recorded.length)).toEqual(recorded);
    expect(fix.steps.slice(recorded.length).map((s) => s.id)).toEqual(["s5"]);
  });

  it("3. a wrong-password case that starts on /dashboard is refused with the reason", () => {
    const fix = run([{ id: "s1", action: "navigate", target: { url: "/dashboard" } },
      { id: "s2", action: "click", target: { role: "button", name: "Sign out" } }], true, "none");
    expect(fix && "reject" in fix && fix.reject).toMatch(/must navigate to https:\/\/lms\.test\/login/);
  });

  it("3. a wrong-password case on the login page keeps its own wrong values", () => {
    expect(run(modelLogin("you@thinkvibes.com", "incorrect-password"), true, "none")).toBeNull();
  });

  it("4. with no account, an invented login becomes ${env:} references", () => {
    const fix = run(modelLogin("organizer@example.com", "Secret1!"), true, "full", { status: "no-credentials" } as never) as { steps: Step[] };
    expect(fix.steps.map((s) => s.value).filter(Boolean)).toEqual(["${env:TEST_USERNAME}", "${env:TEST_PASSWORD}"]);
  });

  it("4. a CRM form's 'Account Name' / 'Password hint' fills are not rewritten into the login", () => {
    const steps: Step[] = [{ id: "s1", action: "navigate", target: { url: "/crm/accounts/new" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Account Name" }, value: "Acme" },
      { id: "s3", action: "fill", target: { role: "textbox", name: "Password hint" }, value: "dog" }];
    expect(run(steps, false, "full")).toBeNull();
  });

  it("4. change-password and newsletter-email fills on /settings/security are not rewritten", () => {
    const m = AppModel.parse({ baseUrl: base, auth: model.auth, pages: [
      { url: `${base}/settings/security`, title: "Security", concepts: [], elements: [
        { role: "textbox", name: "Current password", css: "#cur", inputType: "password" },
        { role: "textbox", name: "New password", css: "#new", inputType: "password" },
        { role: "textbox", name: "Newsletter email", css: "#nl", inputType: "email" },
      ], forms: [{ fields: [
        { tag: "input", name: "cur", id: "cur", label: "Current password", inputType: "password" },
        { tag: "input", name: "new", id: "new", label: "New password", inputType: "password" },
        { tag: "input", name: "nl", id: "nl", label: "Newsletter email", inputType: "email" },
      ] }] }] });
    const steps: Step[] = [{ id: "s1", action: "navigate", target: { url: "/settings/security" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Current password" }, value: "old" },
      { id: "s3", action: "fill", target: { role: "textbox", name: "New password" }, value: "new1" },
      { id: "s4", action: "fill", target: { role: "textbox", name: "Newsletter email" }, value: "n@x.com" }];
    expect(enforceLoginByCode({ steps, isLoginCase: false, credPolicy: "full", auth: model.auth,
      fieldMap: credentialFieldMap(m), baseUrl: base, recordedLogin: recorded })).toBeNull();
  });

  it("4. a literal sign-in on the login page is rewritten under policy full", () => {
    const fix = run(modelLogin("someone@example.com", "Secret1!"), true, "full", { status: "no-credentials" } as never) as { steps: Step[] };
    expect(fix.steps.map((s) => s.value).filter(Boolean)).toEqual(["${env:TEST_USERNAME}", "${env:TEST_PASSWORD}"]);
  });

  it("a change-password field on a settings page is not mistaken for a login", () => {
    const steps: Step[] = [{ id: "s1", action: "navigate", target: { url: "/settings" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Current password" }, value: "old" }];
    const fix = run(steps, false, "none");
    expect(fix).toBeNull();
  });
});
