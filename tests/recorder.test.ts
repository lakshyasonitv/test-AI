import { describe, expect, it } from "vitest";
import { IR, type Step } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import {
  appendAction, defaultRecordingTitle, isAllowedScheme, isBlockedAddress, normaliseStartUrl,
  PASSWORD_REF, recordingIr, stepsAsText, USERNAME_REF, withCredentialRefs, type RecordedAction,
} from "../src/stages/recorder.js";
import { parseIrSteps } from "../src/stages/stepText.js";

const run = (actions: RecordedAction[]): Step[] => actions.reduce<Step[]>((s, a) => appendAction(s, a), []);
const email = { role: "textbox", name: "Email" };
const pass = { role: "textbox", name: "Password" };

describe("recorder: actions -> steps", () => {
  it("records a login as the step editor's sentences", () => {
    const steps = run([
      { kind: "navigate", url: "https://shop.test/login" },
      { kind: "click", target: email },
      { kind: "fill", target: email, value: "a@", secret: false },
      { kind: "fill", target: email, value: "a@b.com", secret: false },
      { kind: "click", target: pass },
      { kind: "fill", target: pass, value: "", secret: true },
      { kind: "click", target: { role: "button", name: "Sign In" } },
      { kind: "assert_visible", target: { role: "heading", name: "Welcome back" } },
    ]);
    expect(stepsAsText(steps).map((s) => s.text)).toEqual([
      "Go to https://shop.test/login",
      'Type "a@b.com" into textbox "Email"',
      `Type "${PASSWORD_REF}" into textbox "Password"`,
      'Click on button "Sign In"',
      'Check that heading "Welcome back" appears on the page',
    ]);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
  });

  it("never stores a typed password: the secret flag wins over any value", () => {
    const steps = run([{ kind: "fill", target: pass, value: "hunter2", secret: true }]);
    expect(JSON.stringify(steps)).not.toContain("hunter2");
  });

  it("keeps clicks on a box that is NOT then typed into", () => {
    const steps = run([{ kind: "click", target: email }, { kind: "click", target: pass }]);
    expect(steps.map((s) => s.action)).toEqual(["click", "click"]);
  });

  it("records turning a checked checkbox off as an uncheck", () => {
    const steps = run([{ kind: "check", target: { role: "checkbox", name: "Newsletter" }, checked: false }]);
    expect(stepsAsText(steps).map((s) => s.text)).toEqual(['Uncheck checkbox "Newsletter"']);
    expect(steps[0].value).toBe("false");
    expect(generateSpec(recordingIr(steps, "https://shop.test/"))).toContain(".uncheck(");
  });

  it("does not repeat a navigate to the address it is already on", () => {
    const steps = run([{ kind: "navigate", url: "https://a.test/" }, { kind: "navigate", url: "https://a.test/" }]);
    expect(steps).toHaveLength(1);
  });

  it("merges repeated choices in one dropdown, and records press / text / url checks", () => {
    const country = { role: "combobox", name: "Country" };
    const steps = run([
      { kind: "select", target: country, value: "India" },
      { kind: "select", target: country, value: "United States" },
      { kind: "press", key: "Enter" },
      { kind: "assert_text", text: "Order placed" },
      { kind: "assert_url", value: "/orders" },
    ]);
    expect(stepsAsText(steps).map((s) => s.text)).toEqual([
      'Choose "United States" from combobox "Country"',
      "Press the Enter key",
      'Check that the text "Order placed" is displayed',
      'Check the page address contains "/orders"',
    ]);
  });

  it("records an opaque file asset and generates setInputFiles without a local user path", () => {
    const asset = {
      ref: "a".repeat(32), fileName: "quote.pdf", mimeType: "application/pdf", size: 42, sha256: "b".repeat(64),
    };
    const steps = run([{ kind: "upload", target: { role: "button", name: "Upload Files", css: "input[type=file]" }, assets: [asset] }]);
    expect(stepsAsText(steps)[0].text).toBe('Upload "quote.pdf" to button "Upload Files"');
    const ir = IR.parse(recordingIr(steps, "https://shop.test/"));
    const spec = generateSpec(ir);
    expect(spec).toContain("setInputFiles([resolveTestAsset(");
    expect(spec).toContain(asset.ref);
    expect(spec).not.toContain("C:\\\\");
    expect(JSON.stringify(ir)).not.toContain("base64");
  });

  // A live trial saves its upload under a run-token name (recorderSessions.ts recordTrialEvent). The
  // page shows these sentences and Save sends them back through parseIrSteps, so they must read back
  // onto the recorded steps unchanged, and the asset must keep its stored reference.
  it("round-trips an upload named with a run token through the step editor's parser", () => {
    const asset = {
      ref: "a".repeat(32), fileName: "QA-proof-{{uid}}.pdf", mimeType: "application/pdf", size: 14, sha256: "b".repeat(64),
    };
    const steps = run([
      { kind: "navigate", url: "https://shop.test/invoices" },
      { kind: "click", target: { role: "link", name: "Invoice QA-172" } },
      { kind: "upload", target: { css: "#doc" }, assets: [asset] },
      { kind: "assert_text", text: "QA-proof-{{uid}}" },
    ]);
    const texts = stepsAsText(steps).map((s) => s.text);
    expect(texts[2]).toBe('Upload "QA-proof-{{uid}}.pdf" to #doc');
    expect(texts[3]).toBe('Check that the text "QA-proof-{{uid}}" is displayed');
    const parsed = parseIrSteps(texts, steps);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.result.steps).toEqual(steps);
    // Renaming the file in the sentence is refused: the name is part of what the replay checks.
    const renamed = parseIrSteps(texts.map((t, i) => i === 2 ? t.replace("{{uid}}", "fixed") : t), steps);
    expect(renamed.ok).toBe(false);
  });

  it("records multiple files as one drag-and-drop step", () => {
    const files = [
      { ref: "a".repeat(32), fileName: "quote.pdf", mimeType: "application/pdf", size: 42, sha256: "b".repeat(64) },
      { ref: "c".repeat(32), fileName: "terms.txt", mimeType: "text/plain", size: 9, sha256: "d".repeat(64) },
    ];
    const steps = run([{ kind: "upload", target: { testId: "drop-zone" }, assets: files, mode: "drop" }]);
    expect(stepsAsText(steps)[0].text).toBe('Upload "quote.pdf, terms.txt" to element by drag and drop');
    const spec = generateSpec(IR.parse(recordingIr(steps, "https://shop.test/")));
    expect(spec).toContain("await dropFiles(");
    expect(spec).toContain("dragenter");
    expect(spec).toContain("terms.txt");
  });

  it("turns the box typed into just before a password into the username reference", () => {
    const steps = withCredentialRefs(run([
      { kind: "fill", target: email, value: "me@corp.com", secret: false },
      { kind: "click", target: pass },
      { kind: "fill", target: pass, value: "", secret: true },
    ]));
    expect(steps.map((s) => s.value)).toEqual([USERNAME_REF, PASSWORD_REF]);
  });

  it("leaves other typed values alone", () => {
    const steps = withCredentialRefs(run([{ kind: "fill", target: { role: "searchbox", name: "Search" }, value: "shoes", secret: false }]));
    expect(steps[0].value).toBe("shoes");
  });

  it("names a recording after its first page", () => {
    expect(defaultRecordingTitle(run([{ kind: "navigate", url: "https://learn.example.com/x" }]))).toBe("Recorded flow on learn.example.com");
    expect(defaultRecordingTitle([])).toBe("Recorded flow");
  });
});

describe("recorder: the script it previews", () => {
  it("builds a valid IR and a Playwright spec with the login only as env references", () => {
    const steps = run([
      { kind: "navigate", url: "https://shop.test/login" },
      { kind: "fill", target: email, value: "me@corp.com", secret: false },
      { kind: "fill", target: pass, value: "hunter2", secret: true },
      { kind: "click", target: { role: "button", name: "Sign In" } },
    ]);
    const ir = IR.parse(recordingIr(steps, "https://shop.test/login", "Login works"));
    expect(ir.meta.baseUrl).toBe("https://shop.test");
    expect(ir.meta.title).toBe("Login works");
    const spec = generateSpec(ir, "artifacts");
    expect(spec).toContain("process.env");
    expect(spec).toContain("Sign In");
    expect(spec).not.toContain("me@corp.com");
    expect(spec).not.toContain("hunter2");
  });
});

describe("recorder: network guard", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "[::1]",
  ])("blocks %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"])("allows %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));

  it("allows only web schemes", () => {
    expect(isAllowedScheme("https://a.test/")).toBe(true);
    expect(isAllowedScheme("data:text/html,hi")).toBe(true);
    expect(isAllowedScheme("file:///etc/passwd")).toBe(false);
    expect(isAllowedScheme("chrome://settings")).toBe(false);
  });

  it("normalises a typed start address", () => {
    expect(normaliseStartUrl("example.com/login")).toBe("https://example.com/login");
    expect(normaliseStartUrl("http://localhost:3000")).toBe("http://localhost:3000/");
    expect(normaliseStartUrl("file:///etc/passwd")).toBeNull();
    expect(normaliseStartUrl("")).toBeNull();
    expect(normaliseStartUrl(42)).toBeNull();
  });
});
