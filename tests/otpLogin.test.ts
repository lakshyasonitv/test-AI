process.env.OTP_WALL_ENABLED = "true";
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCrawlResponse } from "../src/stages/domExtract.js";
import { crawlResponseToAppModel } from "../src/stages/domDiscovery.js";
import { detectOtpLogin, withOtpLogin, otpWallOutcome, otpGateStepIndex, OTP_BLOCKED_MESSAGE } from "../src/stages/otpLogin.js";

const model = (file: string) =>
  crawlResponseToAppModel(extractCrawlResponse(readFileSync(`tests/fixtures/otpLogin/${file}`, "utf8"), "https://shop.example/", 200));

describe("SMS-code sign-in detection (structure: one form, a lone phone box, a code button in it, no password)", () => {
  it("finds the Hindi phone-number + OTP login, and marks auth.otpLogin", () => {
    const m = model("hindi.html");
    expect(detectOtpLogin(m)).toBe(true);
    expect(withOtpLogin(m).auth).toEqual({ status: "no-gate", otpLogin: true });
  });
  it("finds the English phone-number + one-time-code login", () => {
    expect(detectOtpLogin(model("english.html"))).toBe(true);
  });
  it.each([
    ["password.html", "a password box means an ordinary login"],
    ["b2b.html", "a form asking for more than the number is a call-back, not a sign-in"],
    ["newsletter.html", "a lone tel box with an 'SMS alerts' button"],
    ["pincode.html", "a Hindi pincode check (पिन कोड is not an OTP)"],
    ["onetime.html", "'One-time purchase' beside a 'Text me the app' form"],
  ])("%s is not an SMS-code login: %s", (file) => {
    const m = model(file);
    expect(detectOtpLogin(m)).toBe(false);
    expect(withOtpLogin(m)).toBe(m);
  });
  it("the code button must be inside the phone box's form, not elsewhere on the page", () => {
    const m = model("onetime.html");
    m.pages[0].forms![0].buttons = ["Text me the app"];
    m.pages[0].elements.push({ role: "button", name: "Send OTP" } as any);
    expect(detectOtpLogin(m)).toBe(false);
  });
  it("the form's button list never reaches a prompt (toLiteModel strips it)", async () => {
    const { toLiteModel } = await import("../src/schema/appModel.js");
    expect(JSON.stringify(toLiteModel(model("hindi.html")))).not.toContain("buttons\":[\"OTP");
  });
});

describe("what blocks a case on an SMS-code site is the outcome AFTER the sign-in step, not the case's words", () => {
  const otp = withOtpLogin(model("hindi.html"));
  const step = (id: string, action: string, target?: object) => ({ id, action, target, ...(action === "fill" ? { value: "9" } : {}) });
  const PUBLIC = step("s2", "click", { role: "button", name: "Add to cart" });
  const FILL = step("s3", "fill", { role: "textbox", name: "मोबाइल नंबर", css: "#phone" });
  const SEND = step("s4", "click", { role: "button", name: "OTP भेजें और लॉगिन करें" });
  const AFTER = step("s5", "click", { role: "link", name: "कार्ट" });
  const flow = (steps: any[], meta: object = {}) => ({ meta, steps: [step("s1", "navigate", { url: "/" }), ...steps] }) as any;

  it("finds the gate by the step that fills the phone box or clicks the send-code button", () => {
    expect(otpGateStepIndex(otp, flow([PUBLIC, FILL, SEND]))).toBe(2);
    expect(otpGateStepIndex(otp, flow([PUBLIC, SEND]))).toBe(2);
    expect(otpGateStepIndex(otp, flow([PUBLIC]))).toBe(-1);
  });
  it("a grounding truncation AFTER the gate is the wall; before it, it is an ordinary failure", () => {
    expect(otpWallOutcome(otp, { ir: flow([FILL, SEND], { truncated: true, truncationKind: "role-name" }) })).toBe(true);
    expect(otpWallOutcome(otp, { ir: flow([PUBLIC], { truncated: true, truncationKind: "role-name" }) })).toBe(false);
  });
  it("only grounding kinds count: coverage doubts, contradictions and check removals are not the wall", () => {
    for (const kind of ["incomplete-coverage", "error-assertion", "vacuous-assertion", undefined]) {
      expect(otpWallOutcome(otp, { ir: flow([FILL, SEND], { truncated: true, truncationKind: kind }) })).toBe(false);
    }
  });
  it("a run that failed on a missing control is the wall only when that step comes after the gate", () => {
    const ir2 = flow([PUBLIC, FILL, SEND, AFTER]);
    expect(otpWallOutcome(otp, { ir: ir2, failed: true, category: "element_missing", failingStepId: "s5" })).toBe(true);
    expect(otpWallOutcome(otp, { ir: ir2, failed: true, category: "element_missing", failingStepId: "s2" })).toBe(false);
    expect(otpWallOutcome(otp, { ir: ir2, failed: true, category: "element_missing" })).toBe(false);
    expect(otpWallOutcome(otp, { ir: ir2, failed: true, category: "assertion_failed", failingStepId: "s5" })).toBe(false);
  });
  it("a case that never touches the sign-in form, and a site without the flag, are never blocked", () => {
    expect(otpWallOutcome(otp, { ir: flow([PUBLIC, AFTER], { truncated: true, truncationKind: "role-name" }) })).toBe(false);
    expect(otpWallOutcome(model("password.html"), { ir: flow([FILL, SEND], { truncated: true, truncationKind: "role-name" }) })).toBe(false);
  });
  it("the message points at the Agentic testing tab", () => {
    expect(OTP_BLOCKED_MESSAGE).toMatch(/one-time code sent by SMS.*Agentic testing tab/);
  });
  it("form buttons never reach the IR prompt model (toMicroModel strips them)", async () => {
    const { toMicroModel } = await import("../src/schema/appModel.js");
    const micro = toMicroModel(model("hindi.html"));
    expect(micro.pages[0].forms?.length).toBeGreaterThan(0);
    expect(JSON.stringify(micro)).not.toContain('"buttons"');
  });
});
