import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { trialState } from "../src/stages/liveStoreTrial.js";
import { uploadRejection } from "../src/stages/nativePdfForm.js";
import { withFlags } from "./sprint4Flags.js";
import { runPdfTrial, type PdfRun, type TrialEvent } from "../src/stages/salesforcePdfTrial.js";

const origin = "https://pdf-trial.invalid";
const record = "Invoice QA-172";
it("attributes a form rejection only when the error names the submitted PDF", () => {
  const name = "QA-proof.pdf";
  const error = "Could not upload QA-proof.pdf: file too large.";
  expect(uploadRejection([error], name).matched).toBe(error);
  for (const other of ["QA-proof.pdf.bak", "other-QA-proof.pdf", "different.pdf"]) {
    expect(uploadRejection([name, "Could not upload " + other], name))
      .toEqual({ matched: undefined, ambiguous: true });
  }
  expect(uploadRejection(["Successfully uploaded", name], name).ambiguous).toBe(false);
});
const recordPage = '<h1>' + record + '</h1><div style="height:2000px"></div><h2>Supporting documents</h2><div id="files"></div>' + [
  "<script>",
  "const panel = document.getElementById('files');",
  "const observer = new IntersectionObserver(([entry]) => {",
  "  if (!entry.isIntersecting) return; observer.disconnect();",
  "  const saved = sessionStorage.getItem('attachment');",
  "  panel.innerHTML = '<button>Attach document</button><input type=file hidden>' + (saved ? '<ul><li>' + saved + '</li></ul>' : '');",
  "  panel.querySelector('button').onclick = () => panel.querySelector('input').click();",
  "  panel.querySelector('input').onchange = e => {",
  "    const filename = e.target.files[0].name;",
  "    const dialog = document.createElement('dialog');",
  "    dialog.innerHTML = '<p>' + filename + '</p><button>Cancel upload</button><button disabled>Done</button>';",
  "    const progress = document.createElement('progress');",
  "    progress.setAttribute('aria-label', filename + ' upload progress is 0%');",
  "    progress.setAttribute('value', '0');",
  "    dialog.append(progress); panel.append(dialog); dialog.showModal();",
  "    const done = dialog.querySelector('button:last-of-type');",
  "    setTimeout(() => { progress.remove(); done.disabled = false; }, 400);",
  "    done.onclick = () => { sessionStorage.setItem('attachment', filename.slice(0, -4)); dialog.close(); };",
  "  };",
  "});",
  "observer.observe(document.querySelector('h2'));",
  "</script>",
].join("\n");

// One body for both modes. `latch` is the Sprint 4 variant: with AGENT_NARROW_VIEW on the model sees only the form it is filling, so the record heading is remembered once seen.
const findsANewRecordLayout = async (latch: boolean) => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/**", route => route.fulfill({
      contentType: "text/html",
      body: new URL(route.request().url()).pathname === "/invoices/172"
        ? recordPage : '<h1>Invoices</h1><a href="/invoices/172">' + record + '</a>',
    }));
    await page.goto(origin);
    const state = trialState();
    const run: PdfRun = { task: { goal: "Attach the supplied PDF to " + record, record }, turns: 0 };
    let invalidSent = false;
    let feedbackSeen = false;
    let cancelProposed = false;
    let onRecord = false;
    const choose = async (prompt: string) => {
      feedbackSeen ||= prompt.includes("Result of the last proposed action:");
      const snapshot = prompt.split("Current accessibility tree:\n").at(-1) ?? "";
      if (latch) { if (snapshot.includes('heading "' + record + '"')) onRecord = true; if (!onRecord) return { action: "click", role: "link", name: record }; }
      else if (!snapshot.includes('heading "' + record + '"')) return { action: "click", role: "link", name: record };
      if (run.uploadedName && snapshot.includes('button "Done"')) {
        expect(snapshot).not.toContain('button "Done" [disabled]');
        if (!cancelProposed) {
          cancelProposed = true;
          return { action: "click", role: "button", name: "Cancel upload" };
        }
        expect(prompt).toContain('Skipped "Cancel upload"');
        return { action: "click", role: "button", name: "Done" };
      }
      if (run.uploadedName && !run.reopened) return { action: "reopen" };
      if (!run.uploadedName && snapshot.includes('button "Attach document"')) return { action: "upload", role: "button", name: "Attach document" };
      if (!invalidSent) {
        invalidSent = true;
        return { action: "unsupported" };
      }
      return { action: "scroll", name: "Supporting documents" };
    };
    const model = process.env.VERIFY_LIVE_PDF_MODEL === "true" ? undefined : choose;
    // What the run reports for saving as a test (recorderSessions.ts recordTrialEvent).
    const events: TrialEvent[] = [];
    const onEvent = (e: TrialEvent) => { events.push(e); };
    await runPdfTrial(page, origin, state, run, model, onEvent);
    expect(state.status, state.detail).toBe("needs_pdf");
    expect(run.uploadedName).toBeUndefined();
    if (model) expect(feedbackSeen).toBe(true);
    run.file = { name: "QA-proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") };
    await runPdfTrial(page, origin, state, run, model, onEvent);
    expect(state.status, state.detail).toBe("passed");
    expect(state.actions.filter(action => action.startsWith("Sent "))).toHaveLength(1);
    expect(state.actions.at(-1)).toMatch(/^Verified QA-proof/);
    expect(state.report?.observed).toContain(run.uploadedName!.slice(0, -4));
    expect(state.report).toMatchObject({
      verdict: "passed", saved: "yes", source: "application", stage: "verify_saved_file", record,
      recordUrl: origin + "/invoices/172",
    });
    expect(run.file).toBeUndefined();

    // The scripted path, as reported: every action that ran, in order; the scroll as something a
    // saved step cannot repeat; never the refused "Cancel upload".
    if (model) {
      const shape = events.map(e => e.kind === "click" ? "click " + e.role + " " + e.name
        : e.kind === "unrecorded" ? "unrecorded" : e.kind);
      // The scripted model may scroll more than once while the lazy section renders; each is reported.
      expect(shape.filter(x => x !== "unrecorded")).toEqual([
        "click link " + record, "upload", "click button Done", "reopen", "verified",
      ]);
      const scrolls = events.filter(e => e.kind === "unrecorded");
      expect(scrolls.length).toBeGreaterThan(0);
      for (const e of scrolls) expect(e).toMatchObject({ what: expect.stringMatching(/scroll/i) });
      expect(shape.indexOf("unrecorded")).toBeLessThan(shape.indexOf("upload"));
      const uploads = events.filter(e => e.kind === "upload");
      expect(uploads).toHaveLength(1);
      expect(uploads[0]).toMatchObject({ fileName: run.uploadedName, replayName: "QA-proof-{{uid}}.pdf" });
      expect(events.find(e => e.kind === "reopen")).toMatchObject({ url: origin + "/invoices/172" });
      expect(events.at(-1)).toEqual({ kind: "verified", text: "QA-proof-{{uid}}" });
      expect(events.some(e => e.kind === "click" && e.name === "Cancel upload")).toBe(false);
      expect(run.replayName).toBe("QA-proof-{{uid}}.pdf");
    }
  } finally {
    await browser.close();
  }
};
it("finds a new record layout, pauses for a PDF, and verifies its extensionless title after reload", () => findsANewRecordLayout(false), 120000);
describe("with AGENT_NARROW_VIEW on (Sprint 4)", () => {
  withFlags("AGENT_NARROW_VIEW");
  it("finds a new record layout, pauses for a PDF, and verifies its extensionless title after reload", () => findsANewRecordLayout(true), 120000);
});

it("reports a native form's upload, its submit and the confirmation it accepted, for the saved check", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/**", route => {
      const request = route.request();
      if (request.method() === "POST") {
        const name = /filename="([^"]+)"/.exec(request.postDataBuffer()?.toString("latin1") ?? "")?.[1] ?? "";
        return route.fulfill({ contentType: "text/html", body: "<h1>Result</h1><p>Successfully uploaded</p><p>" + name + "</p>" });
      }
      return route.fulfill({ contentType: "text/html", body: '<h1>Expense claim</h1><form method="post" action="/claims" enctype="multipart/form-data">'
        + '<label>Receipt <input type="file" name="receipt"></label><button type="submit">Send claim</button></form>' });
    });
    await page.goto(origin);
    const state = trialState();
    const run: PdfRun = {
      task: { goal: "Submit the PDF as an expense receipt", record: "", verification: "acceptance" },
      file: { name: "QA-proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") }, turns: 0,
    };
    const events: TrialEvent[] = [];
    await runPdfTrial(page, origin, state, run, async () => ({ action: "upload_input", id: "file-1" }), e => { events.push(e); });
    expect(state.status, state.report?.observed).toBe("passed");
    expect(events.map(e => e.kind)).toEqual(["upload", "submit", "verified", "verified"]);
    expect(events[0]).toMatchObject({ fileName: run.uploadedName, replayName: "QA-proof-{{uid}}.pdf" });
    // The name alone is not the proof (an error page names the file too): the accepted line is checked as well.
    expect(events.slice(2)).toEqual([
      { kind: "verified", text: "QA-proof-{{uid}}.pdf" },
      { kind: "verified", text: "Successfully uploaded" },
    ]);
  } finally {
    await browser.close();
  }
}, 30000);

it("keeps its verdict when saving the path throws", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/**", route => route.fulfill({
      contentType: "text/html",
      body: new URL(route.request().url()).pathname === "/invoices/172"
        ? '<h1>' + record + '</h1>' : '<h1>Invoices</h1><a href="/invoices/172">' + record + '</a>',
    }));
    await page.goto(origin);
    const state = trialState();
    const run: PdfRun = { task: { goal: "Attach the supplied PDF to " + record, record }, turns: 0 };
    const seen: string[] = [];
    await runPdfTrial(page, origin, state, run,
      async (prompt) => prompt.includes('heading "' + record + '"') ? { action: "stop" } : { action: "click", role: "link", name: record },
      (e) => { seen.push(e.kind); if (e.kind === "click") throw Error("saving failed"); });
    // The click still happened and the run went on to the model's stop, exactly as with no hook.
    expect(page.url()).toBe(origin + "/invoices/172");
    expect(state.report?.observed).toContain("could not identify the next safe action");
    // The failure was reported as something the saved path is missing, not swallowed silently.
    expect(seen).toEqual(["click", "unrecorded"]);
  } finally {
    await browser.close();
  }
}, 30000);

it.each([
  { alert: "Could not upload FILE: file too large.", verdict: "failed", saved: "no", source: "application" },
  { alert: "Could not upload a different file.", verdict: "inconclusive", saved: "unverified", source: "runner" },
  { alert: "Still processing FILE.", verdict: "inconclusive", saved: "unverified", source: "runner" },
])("reports $verdict when the application shows '$alert'", async ({ alert, verdict, saved, source }) => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/**", route => route.fulfill({
      contentType: "text/html",
      body: '<h1>' + record + '</h1><button>Attach PDF</button><input type=file hidden><p role=alert></p>'
        + '<script>const input=document.querySelector("input");'
        + 'document.querySelector("button").onclick=()=>input.click();'
        + 'input.onchange=()=>document.querySelector("[role=alert]").textContent='
        + JSON.stringify(alert) + '.replace("FILE",input.files[0].name);</script>',
    }));
    await page.goto(origin);
    const state = trialState();
    const run: PdfRun = {
      task: { goal: "Attach the supplied PDF to " + record, record },
      file: { name: "QA-proof.pdf", bytes: Buffer.from("%PDF-1.4\n%%EOF") }, turns: 0,
    };
    await runPdfTrial(page, origin, state, run, async () => run.uploadedName
      ? { action: "stop" } : { action: "upload", role: "button", name: "Attach PDF" });
    expect(state.report).toMatchObject({ verdict, saved, source, stage: "confirm_upload", file: run.uploadedName });
    if (verdict === "failed") expect(state.report?.observed).toContain(run.uploadedName);
    else expect(state.report?.observed).toContain("could not identify the next safe action");
  } finally {
    await browser.close();
  }
}, 30000);
