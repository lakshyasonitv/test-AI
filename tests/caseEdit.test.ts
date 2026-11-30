import { describe, it, expect, beforeEach, vi } from "vitest";
import type { AppModel } from "../src/schema/appModel.js";
import type { IR } from "../src/schema/ir.js";

/**
 * Re-grounding an edited case.
 *
 * The browser walk is mocked — `refreshPageModel` is the single seam between this module and
 * Chromium, so replacing it is what makes these tests run in milliseconds. **`groundingError` is
 * NOT mocked**: it is the real grounder, and the assertions below are about what it actually does
 * to a target (re-attaching `css`, correcting a name, refusing an element that is not there).
 * Mocking it would leave nothing worth testing.
 */

const refreshPageModel = vi.fn<(m: AppModel, prefix: any[], creds?: any) => Promise<AppModel>>();

// `caseEdit` calls `refreshPageModelAt`, which returns the reached URL alongside the model so the
// grounder can prefer the page the walk actually landed on (TD-86). The seam is still one
// function and the mock still resolves an AppModel — this only adapts the shape, so every
// assertion below (`mock.calls[0][1]`, `[0][2]`, the rejection cases) is unchanged.
//
// `reachedUrl` is the LAST page of the returned model: that is the page `refreshPageModelAt`
// itself appends for the URL it reached, so this matches the real function's own contract.
vi.mock("../src/stages/liveExtend.js", async (orig) => ({
  ...(await orig<any>()),
  refreshPageModel: (...a: any[]) => (refreshPageModel as any)(...a),
  refreshPageModelAt: async (...a: any[]) => {
    const model = await (refreshPageModel as any)(...a);
    return { model, reachedUrl: model?.pages?.[model.pages.length - 1]?.url ?? "" };
  },
}));

const { regroundEditedIr } = await import("../src/stages/caseEdit.js");

/** A page the walk "discovers", carrying the deterministic identity grounding copies onto a
 *  target. `css` is the field that proves grounding actually happened. */
const pageWith = (url: string, elements: any[]): AppModel => ({
  baseUrl: "https://app.example.com",
  pages: [{ url, title: "t", concepts: [], elements }],
});

const LOGIN_PAGE = pageWith("https://app.example.com/login", [
  { role: "textbox", name: "Email", css: "#email", visible: true },
  { role: "button", name: "Log In", css: "#login-btn", visible: true },
]);

/** An edited IR: step 3's target was retyped, so it arrives with no css — exactly the shape
 *  `stepText.parseIrStep` produces for a changed row. */
const editedIr = (targetName = "Log In"): IR => ({
  meta: {
    feature: "auth", title: "Sign in", priority: "medium",
    sourcePrompt: "p", baseUrl: "https://app.example.com",
  },
  steps: [
    { id: "s1", action: "navigate", target: { url: "/login" } },
    { id: "s2", action: "fill", target: { role: "textbox", name: "Email", css: "#email" }, value: "${env:TEST_USERNAME}" },
    { id: "s3", action: "click", target: { role: "button", name: targetName } },
  ],
});

beforeEach(() => {
  refreshPageModel.mockReset();
  refreshPageModel.mockResolvedValue(LOGIN_PAGE);
});

describe("the fast path — an edit that needs no verification must not open a browser", () => {
  it("does nothing at all when no target changed", async () => {
    const ir = editedIr();
    const res = await regroundEditedIr(ir, [], {});
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(refreshPageModel).not.toHaveBeenCalled();
    expect(res.snapshots).toBe(0);
    expect(res.usage.calls).toBe(0);
    // Returned untouched — not re-derived, so the credential reference survives verbatim.
    expect(res.ir).toBe(ir);
    expect(res.ir.steps[1].value).toBe("${env:TEST_USERNAME}");
  });
});

describe("re-grounding — the browser walk and what it puts back", () => {
  it("walks to the page the edited step acts on", async () => {
    await regroundEditedIr(editedIr(), [2], {});
    expect(refreshPageModel).toHaveBeenCalledTimes(1);
    // The prefix is the steps BEFORE the edited one — you cannot check step 3 without running 1-2.
    const prefix = refreshPageModel.mock.calls[0][1];
    expect(prefix.map((s: any) => s.id)).toEqual(["s1", "s2"]);
  });

  it("re-attaches the grounding the edit stripped", async () => {
    const res = await regroundEditedIr(editedIr("Log In"), [2], {});
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // css came from the discovered element — this is the whole point of re-grounding.
    expect(res.ir.steps[2].target?.css).toBe("#login-btn");
  });

  it("leaves an untouched step's grounding and credential reference exactly as they were", async () => {
    const res = await regroundEditedIr(editedIr(), [2], {});
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ir.steps[1].target?.css).toBe("#email");
    expect(res.ir.steps[1].value).toBe("${env:TEST_USERNAME}");
  });

  it("blames the right step when the element is not on the page", async () => {
    const res = await regroundEditedIr(editedIr("Nonexistent Button"), [2], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.stepIndex).toBe(2);
    expect(res.stepId).toBe("s3");
    expect(res.message).toBeTruthy();
  });

  it("blames the step it could not reach when the walk itself fails", async () => {
    refreshPageModel.mockRejectedValue(new Error("login rejected"));
    const res = await regroundEditedIr(editedIr(), [2], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.stepId).toBe("s3");
    // Which earlier step broke is unknown here (the mock error carries no failedStepIndex), so it
    // stays on the edited step and says so plainly.
    expect(res.message).toBe("Step 3 could not be checked: the steps before it did not run through (login rejected).");
    expect(res.reason).toBe("unreachable");
  });

  it("shares one walk between two edits that land on the same page", async () => {
    const ir = editedIr();
    ir.steps.push({ id: "s4", action: "click", target: { role: "button", name: "Log In" } });
    await regroundEditedIr(ir, [2, 2], {});
    expect(refreshPageModel).toHaveBeenCalledTimes(1);
  });

  it("respects the walk budget rather than launching a browser per step", async () => {
    process.env.MAX_LIVE_EXTENSIONS = "2";
    const ir = editedIr();
    for (let i = 4; i <= 9; i++) {
      ir.steps.push({ id: `s${i}`, action: "click", target: { role: "button", name: "Log In" } });
    }
    await regroundEditedIr(ir, [2, 3, 4, 5, 6], {});
    expect(refreshPageModel.mock.calls.length).toBeLessThanOrEqual(2);
    delete process.env.MAX_LIVE_EXTENSIONS;
  });
});

describe("progress — the UI has to be able to say which step is being verified", () => {
  it("reports each step as it is walked, with a total to count against", async () => {
    const seen: any[] = [];
    await regroundEditedIr(editedIr(), [2], { onProgress: (p) => seen.push(p) });
    const walking = seen.filter((p) => p.phase === "walking");
    expect(walking.length).toBe(1);
    expect(walking[0]).toMatchObject({ stepIndex: 2, stepId: "s3", total: 1 });
    // and a final grounding phase, so the UI can distinguish "walking" from "checking"
    expect(seen.some((p) => p.phase === "grounding")).toBe(true);
  });
});

describe("cancellation — stopping must write nothing and leak nothing", () => {
  it("stops before the first browser launch when cancelled up front", async () => {
    const res = await regroundEditedIr(editedIr(), [2], { shouldCancel: () => true });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.cancelled).toBe(true);
    expect(refreshPageModel).not.toHaveBeenCalled();
    expect(res.snapshots).toBe(0);
  });

  it("stops mid-walk, and does not start another browser after the signal", async () => {
    const ir = editedIr();
    for (let i = 4; i <= 6; i++) {
      ir.steps.push({ id: `s${i}`, action: "click", target: { role: "button", name: "Log In" } });
    }
    let calls = 0;
    refreshPageModel.mockImplementation(async () => { calls++; return LOGIN_PAGE; });
    // Cancel once the first snapshot has been taken.
    const res = await regroundEditedIr(ir, [2, 3, 4, 5], { shouldCancel: () => calls >= 1 });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.cancelled).toBe(true);
    // The in-flight one finished (and closed its own browser); no further one was started.
    expect(calls).toBe(1);
  });

  it("reports cancellation as cancellation, not as a failure the user caused", async () => {
    const res = await regroundEditedIr(editedIr(), [2], { shouldCancel: () => true });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).toContain("cancelled");
    expect(res.message).toContain("nothing was written");
  });

  it("a cancelled re-ground returns no IR at all, so there is nothing a caller could save", async () => {
    const res = await regroundEditedIr(editedIr(), [2], { shouldCancel: () => true });
    expect(res.ok).toBe(false);
    expect((res as any).ir).toBeUndefined();
  });
});

/**
 * Credentials on the walk.
 *
 * A saved login step's value is the `${env:...}` sentinel, not a literal. Without credentials the
 * walk types that sentinel string into the email box, the login fails, and the NEXT step times out
 * — which is why editing anything behind a login was impossible before this was wired.
 */
describe("credentials — reaching a step that is behind a login", () => {
  const CREDS = { username: "real-user@example.com", password: "s3cr3t-pa55word", secret: true };

  it("hands the credentials to the walk, so the login can actually be completed", async () => {
    await regroundEditedIr(editedIr(), [2], { creds: CREDS });
    // Third argument is what runStepLive consults instead of the step's sentinel value.
    expect(refreshPageModel.mock.calls[0][2]).toEqual(CREDS);
  });

  it("passes nothing when there are none, leaving today's behaviour untouched", async () => {
    await regroundEditedIr(editedIr(), [2], {});
    expect(refreshPageModel.mock.calls[0][2]).toBeUndefined();
  });

  it("never lets a credential out in a walk failure message", async () => {
    // Playwright quotes what it was filling when a fill fails, so this is the realistic shape of
    // a leak: the password arrives inside the error text on its way to the client.
    refreshPageModel.mockRejectedValue(
      new Error(`locator.fill: failed typing "${CREDS.password}" into #password`));
    const res = await regroundEditedIr(editedIr(), [2], { creds: CREDS });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).not.toContain(CREDS.password);
    expect(res.message).toContain("[redacted]");
    // Still says which step and still says a fill failed — redaction must not gut the diagnosis.
    expect(res.message).toContain("Step 3 could not be checked");
    expect(res.message).toContain("locator.fill");
  });

  it("redacts the identifier too, not just the password", async () => {
    refreshPageModel.mockRejectedValue(new Error(`signed in as ${CREDS.username}`));
    const res = await regroundEditedIr(editedIr(), [2], { creds: CREDS });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).not.toContain(CREDS.username);
  });
});


/**
 * The editor's message: one sentence, on the row that actually broke. TD-205.
 */
describe("clear messages — the step that broke, and what is wrong with it", () => {
  it("names the missing element and the closest one on the page", async () => {
    const res = await regroundEditedIr(editedIr("Log In now"), [2], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.stepIndex).toBe(2);
    expect(res.reason).toBe("not_found");
    expect(res.message).toBe('Step 3: button "Log In now" was not found on this page. Did you mean button "Log In"?');
  });

  it("offers no guess when nothing on the page is close", async () => {
    const res = await regroundEditedIr(editedIr("Checkout"), [2], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).toBe('Step 3: button "Checkout" was not found on this page.');
  });

  it("puts a failed earlier step's message on THAT step, not on the edited one", async () => {
    const err = Object.assign(new Error("locator.fill: Timeout 10000ms exceeded.\nCall log:\n  - waiting for #email"),
      { name: "TimeoutError", failedStepIndex: 1 });
    refreshPageModel.mockRejectedValue(err);
    const res = await regroundEditedIr(editedIr(), [2], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.stepIndex).toBe(1);
    expect(res.stepId).toBe("s2");
    expect(res.reason).toBe("step_failed");
    expect(res.message).toBe(
      'Step 2: could not type into textbox "Email" — it did not appear on the page in time. ' +
      "Fix this step first; the steps after it were not checked.");
  });

  it("keeps only the first line of a non-timeout Playwright error", async () => {
    const err = Object.assign(new Error("net::ERR_NAME_NOT_RESOLVED at https://app.example.com/login\nCall log: ..."),
      { failedStepIndex: 0 });
    refreshPageModel.mockRejectedValue(err);
    const res = await regroundEditedIr(editedIr(), [2], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.stepIndex).toBe(0);
    expect(res.message).toBe(
      "Step 1: could not open page /login — net::ERR_NAME_NOT_RESOLVED at https://app.example.com/login. " +
      "Fix this step first; the steps after it were not checked.");
  });

  it("reports a real failed sign-in on the step that submitted it", async () => {
    const err = Object.assign(new Error("sign-in did not succeed during verification"),
      { failedStepIndex: 2, signInFailed: true });
    refreshPageModel.mockRejectedValue(err);
    const ir = editedIr();
    ir.steps.push({ id: "s4", action: "click", target: { role: "button", name: "Log In" } });
    const res = await regroundEditedIr(ir, [3], {});
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.stepIndex).toBe(2);
    expect(res.reason).toBe("sign_in_failed");
    expect(res.message).toBe(
      "Step 3: sign-in failed — the login page is still showing after this step. " +
      "Check the saved username and password for this site.");
  });

  it("never puts a typed value (a real password on the walk) in the message", async () => {
    const CREDS = { username: "u@example.com", password: "s3cr3t-pa55word", secret: true };
    const err = Object.assign(new Error(`locator.fill: failed typing "${CREDS.password}"`), { failedStepIndex: 1 });
    refreshPageModel.mockRejectedValue(err);
    const res = await regroundEditedIr(editedIr(), [2], { creds: CREDS });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.message).not.toContain(CREDS.password);
    expect(res.message).toContain('Step 2: could not type into textbox "Email"');
  });
});
