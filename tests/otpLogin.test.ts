import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCrawlResponse } from "../src/stages/domExtract.js";
import { crawlResponseToAppModel } from "../src/stages/domDiscovery.js";
import { detectOtpLogin, withOtpLogin, otpWallOutcome, OTP_BLOCKED_MESSAGE } from "../src/stages/otpLogin.js";

const model = (file: string) =>
  crawlResponseToAppModel(extractCrawlResponse(readFileSync(`tests/fixtures/otpLogin/${file}`, "utf8"), "https://shop.example/", 200));
const ir = (meta: object = {}) => ({ meta: { ...meta }, steps: [] }) as any;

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

describe("what blocks a case on an SMS-code site is the outcome, not the case's words", () => {
  const otp = withOtpLogin(model("hindi.html"));
  it("a case cut short because a control never grounded is blocked", () => {
    expect(otpWallOutcome(otp, { ir: ir({ truncated: true, truncationKind: "role-name" }) })).toBe(true);
    expect(otpWallOutcome(otp, { ir: ir({ truncated: true }) })).toBe(true);
  });
  it("a case that ran and failed on a missing control is blocked; other failures are not", () => {
    expect(otpWallOutcome(otp, { failed: true, category: "element_missing" })).toBe(true);
    expect(otpWallOutcome(otp, { failed: true, category: "assertion_failed" })).toBe(false);
  });
  it("a truncation about a check (not about reaching a control) is not the wall", () => {
    expect(otpWallOutcome(otp, { ir: ir({ truncated: true, truncationKind: "vacuous-assertion" }) })).toBe(false);
    expect(otpWallOutcome(otp, { ir: ir({ truncated: true, truncationKind: "error-assertion" }) })).toBe(false);
  });
  it("a clean case is untouched, and a site without the flag is never affected", () => {
    expect(otpWallOutcome(otp, { ir: ir() })).toBe(false);
    expect(otpWallOutcome(model("password.html"), { ir: ir({ truncated: true }), failed: true, category: "element_missing" })).toBe(false);
  });
  it("the message points at the Agentic testing tab", () => {
    expect(OTP_BLOCKED_MESSAGE).toMatch(/one-time code sent by SMS.*Agentic testing tab/);
  });
});
