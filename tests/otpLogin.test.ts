import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractCrawlResponse } from "../src/stages/domExtract.js";
import { crawlResponseToAppModel } from "../src/stages/domDiscovery.js";
import { detectOtpLogin, withOtpLogin, caseNeedsOtpSignIn, OTP_BLOCKED_MESSAGE } from "../src/stages/otpLogin.js";

const model = (file: string) =>
  crawlResponseToAppModel(extractCrawlResponse(readFileSync(`tests/fixtures/otpLogin/${file}`, "utf8"), "https://shop.example/", 200));
const tc = (...steps: string[]) => ({ steps }) as any;

describe("SMS-code sign-in detection (structure, from the discovered model)", () => {
  it("finds the Hindi phone-number + OTP login, and marks auth.otpLogin", () => {
    const m = model("hindi.html");
    expect(detectOtpLogin(m)).toBe(true);
    expect(withOtpLogin(m).auth).toEqual({ status: "no-gate", otpLogin: true });
  });
  it("finds the English phone-number + one-time-code login", () => {
    expect(detectOtpLogin(model("english.html"))).toBe(true);
  });
  it("a password box anywhere means it is an ordinary login, not an SMS-code one", () => {
    const m = model("password.html");
    expect(detectOtpLogin(m)).toBe(false);
    expect(withOtpLogin(m)).toBe(m);
  });
  it("a form that asks for more than the phone number (call-back, registration) is not a sign-in", () => {
    expect(detectOtpLogin(model("b2b.html"))).toBe(false);
  });
});

describe("cases that need the SMS-code sign-in", () => {
  const m = withOtpLogin(model("hindi.html"));
  it("blocks a case that names something only a signed-in person sees (the cart, the code box)", () => {
    expect(caseNeedsOtpSignIn(tc("Click the 'Add to cart' button.", "Click 'Proceed to checkout'."), m)).toBe(true);
    expect(caseNeedsOtpSignIn(tc("Type the code into the 'Enter OTP' field."), m)).toBe(true);
  });
  it("blocks a case that sends the code and then goes on to use the site (this run's primary case)", () => {
    expect(caseNeedsOtpSignIn(tc(
      "Click the 'लॉगिन' link to open the login form.",
      "Click the 'OTP भेजें और लॉगिन करें' button to receive the OTP.",
      "Add a product, then click the 'होम' link to review the items."), m)).toBe(true);
  });
  it("still lets a case about the login page itself run", () => {
    expect(caseNeedsOtpSignIn(tc("Look at the 'मोबाइल नंबर' field.", "Check the 'OTP भेजें और लॉगिन करें' button is shown."), m)).toBe(false);
    expect(caseNeedsOtpSignIn(tc("Click the 'लॉगिन' link.", "Click the 'OTP भेजें और लॉगिन करें' button.", "Observe a validation message."), m)).toBe(false);
  });
  it("never blocks on a site that is not an SMS-code login", () => {
    expect(caseNeedsOtpSignIn(tc("Click 'Add to cart'."), model("password.html"))).toBe(false);
  });
  it("the message points at the Agentic testing tab", () => {
    expect(OTP_BLOCKED_MESSAGE).toMatch(/one-time code sent by SMS.*Agentic testing tab/);
  });
});
