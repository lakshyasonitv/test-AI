import { describe, expect, it } from "vitest";
import { listenHost, liveAgentEnabled } from "../src/server/liveAgentGate.js";
import { SECRET_QUESTION } from "../src/agent/secrets.js";

const on = { RECORDER_ENABLED: "true", LIVE_PDF_TRIAL: "true" };

describe("agent runs with sign-in on (AGENT_RUNS_WITH_SIGN_IN)", () => {
  it("sign-in off: on, and the server listens on 127.0.0.1 only (unchanged)", () => {
    expect(liveAgentEnabled({ ...on })).toBe(true);
    expect(listenHost({ ...on, AUTH_ENABLED: "false" })).toBe("127.0.0.1");
  });

  it("sign-in on without the flag: off, every address, as before", () => {
    expect(liveAgentEnabled({ ...on, AUTH_ENABLED: "true" })).toBe(false);
    expect(listenHost({ ...on, AUTH_ENABLED: "true" })).toBeUndefined();
  });

  it("sign-in on with the flag: on, and every address so a cloud ingress can reach it", () => {
    const env = { ...on, AUTH_ENABLED: "true", AGENT_RUNS_WITH_SIGN_IN: "true" };
    expect(liveAgentEnabled(env)).toBe(true);
    expect(listenHost(env)).toBeUndefined();
  });

  it("refused on a shared server that lets the browser reach private addresses", () => {
    expect(liveAgentEnabled({ ...on, AUTH_ENABLED: "true", AGENT_RUNS_WITH_SIGN_IN: "true", RECORDER_ALLOW_PRIVATE_NETWORK: "true" })).toBe(false);
  });

  it("still needs the recorder and the trial flag", () => {
    expect(liveAgentEnabled({ LIVE_PDF_TRIAL: "true", AUTH_ENABLED: "true", AGENT_RUNS_WITH_SIGN_IN: "true" })).toBe(false);
    expect(liveAgentEnabled({ RECORDER_ENABLED: "true", AUTH_ENABLED: "true", AGENT_RUNS_WITH_SIGN_IN: "true" })).toBe(false);
    expect(listenHost({})).toBeUndefined();
  });
});

describe("SECRET_QUESTION (TD-217)", () => {
  it("matches questions asking for a secret", () => {
    for (const q of ["What is the OTP?", "Enter the 6-digit verification code", "Which PIN should I use?", "What is the card number?", "Password for the test user?", "Type the one-time code"]) {
      expect(SECRET_QUESTION.test(q), q).toBe(true);
    }
  });
  it("leaves ordinary questions alone", () => {
    for (const q of ["Which shipping option?", "Which email domain should I use?", "Which spinner colour?", "Which postcode?", "What is the delivery PIN code?", "Enter the pincode", "Which card should I use, Visa or Mastercard?"]) {
      expect(SECRET_QUESTION.test(q), q).toBe(false);
    }
  });
});
