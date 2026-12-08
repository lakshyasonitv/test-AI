// One-page summary of 15-20 Oct 2026 work, as a Word file on the Desktop.
const fs = require("fs");
const {
  Document, Packer, Paragraph, TextRun, AlignmentType, LevelFormat, BorderStyle,
} = require("docx");

const FONT = "Calibri";
const BODY = 20; // 10 pt, in half-points
const ACCENT = "1F4E79";

const run = (text, opts = {}) => new TextRun({ text, font: FONT, size: BODY, ...opts });
const heading = (text) => new Paragraph({
  spacing: { before: 140, after: 50 },
  border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "BFBFBF", space: 1 } },
  children: [run(text, { bold: true, size: 23, color: ACCENT })],
});
const bullet = (label, text) => new Paragraph({
  numbering: { reference: "dots", level: 0 },
  spacing: { after: 35 },
  children: label ? [run(label, { bold: true }), run(text)] : [run(text)],
});
const para = (children, after = 40) => new Paragraph({ spacing: { after }, children });

const doc = new Document({
  styles: { default: { document: { run: { font: FONT, size: BODY } } } },
  numbering: {
    config: [{
      reference: "dots",
      levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 300, hanging: 220 } } } }],
    }],
  },
  sections: [{
    properties: { page: { margin: { top: 760, bottom: 680, left: 900, right: 900 } } },
    children: [
      new Paragraph({ spacing: { after: 20 }, children: [run("What I worked on: 15 to 20 October 2026", { bold: true, size: 32, color: ACCENT })] }),
      para([run("Project: test-AI, the AI testing tool  ·  Branch: shadowdom  ·  Updated 20 Oct 2026", { color: "595959", size: 18 })], 80),
      para([
        run("In one line: ", { bold: true }),
        run("I made the Salesforce tests work end to end, made page discovery more reliable, and made sure a test can never say “passed” when it did not really finish the job."),
      ], 20),

      heading("What I did"),
      bullet("15–16 Oct – Salesforce flow. ", "Fixed why the EOI (Expression of Interest) test stopped after a few steps, gave every test a video, and added a “screen map” that remembers each screen of a multi-step form. Fixed a false pass. Merged to main and deployed to Azure."),
      bullet("17–18 Oct – Reliability. ", "Fixed first-run problems on multi-screen forms, including why the SauceDemo checkout test had stopped working. Pushed to main (18 Oct)."),
      bullet("18–19 Oct – Discovery upgrade, 5 parts. ", "Wait until a page has really finished loading; handle hidden pop-ups; match screens more accurately; spot element ids that change on every visit; a safe explorer that clicks only harmless buttons. Each part has its own on/off switch, off by default, and was measured on Salesforce, SauceDemo and Demoblaze. A 6th part (record once) is a plan only."),
      bullet("18–20 Oct – Security. ", "Found and fixed two ways a login password could end up saved in files: in run logs, and in “negative” tests. Cleaned the old files, then scanned the whole machine: 0 copies left. New rule: tests and docs use made-up passwords only."),
      bullet("19–20 Oct – Stopping “hollow passes”. ", "A Salesforce test said passed, but it had typed the word “email” as the email, stopped on step 1 of 3 and checked the site’s own error message. I added a guard (switch HOLLOW_PASS_GUARDS_ENABLED): if the last screen of a should-succeed test shows an error, the AI is asked to fix the test, and if it still can’t, the result is “incomplete”, never “passed”. It also catches Salesforce error pop-ups (toasts)."),
      bullet("19–20 Oct – Housekeeping. ", "Deleted 47 duplicate runs (about 540 MB) and fixed a test that wiped saved data every time the tests ran."),

      heading("Where things stand"),
      bullet("", "About 2,376 automated checks pass. The 7 that fail are old, known ones."),
      bullet("", "Every new feature is switched off by default, so nothing changes for users until we turn it on."),
      bullet("", "With the guard on, the SauceDemo and Demoblaze tests reach the real “Thank you” screen. Salesforce still stops at step 2 of 3 and “passes” on a sidebar line; the next fix closes this."),
      bullet("", "The code is on the shadowdom branch (pushed up to 9590f54; 4 newer commits are local). Main is unchanged since 18 Oct."),

      heading("What’s next"),
      bullet("", "A self-healed test can never turn “no check” into “passed”."),
      bullet("", "Typed values must suit the field: a real email in an email box, only the options a dropdown really offers."),
      bullet("", "A should-succeed test must finish the whole form, not stop at step 2 of 3."),
      bullet("", "When a request names fields but gives no values, use realistic test data. Then two smaller fixes and a before-and-after comparison on all sites."),

      heading("If someone asks"),
      para([run("What is a hollow pass? ", { bold: true }), run("A test that reports “passed” without doing what was asked.")], 25),
      para([run("Why on/off switches? ", { bold: true }), run("So each change can be turned on, measured, and turned off again safely.")], 25),
      para([run("Is it live? ", { bold: true }), run("Not yet. It’s on the shadowdom test branch; main and production have not changed since 18 Oct.")], 0),
    ],
  }],
});

Packer.toBuffer(doc).then((buf) => {
  const out = process.argv[2];
  fs.writeFileSync(out, buf);
  console.log("wrote", out, buf.length, "bytes");
});
