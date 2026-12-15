import { describe, it, expect } from "vitest";
import { healDiffAllowed, healStepDiffLines } from "../src/agent/healDiff.js";
import type { IR, Step } from "../src/schema/ir.js";

const asset = {
  ref: "a".repeat(32), fileName: "proof-{{uid}}.pdf", mimeType: "application/pdf", size: 10, sha256: "b".repeat(64),
};

function base(): IR {
  return {
    meta: { feature: "Files", title: "Upload a file", priority: "high", sourcePrompt: "p", baseUrl: "https://x.test" },
    steps: [
      { id: "s1", action: "navigate", target: { url: "https://x.test/a" } },
      { id: "s2", action: "fill", target: { role: "textbox", name: "Title", css: "#t" }, value: "Hello {{uid}}" },
      { id: "s3", action: "click", target: { role: "button", name: "Save", css: "#save", nth: 0 } },
      { id: "s4", action: "upload", target: { role: "button", name: "Upload" }, asset, assets: [asset], uploadMode: "input" },
      { id: "s5", action: "assert", assertion: "text_contains", value: "Saved", target: { role: "status", name: "Toast", css: ".toast", testId: "t1", nth: 1, frame: "iframe", groundedAt: "replay" } },
    ],
  };
}
const clone = (ir: IR): IR => JSON.parse(JSON.stringify(ir));
const refused = (after: IR, id = "s3"): string => {
  const r = healDiffAllowed(base(), after, id);
  expect(r.ok).toBe(false);
  return r.ok ? "" : r.reason;
};

describe("healDiffAllowed", () => {
  it("allows a changed role/name at the failed click", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Save changes" };
    expect(healDiffAllowed(base(), after, "s3")).toEqual({ ok: true });
  });

  it("allows a css-only grounding change at the failed step", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Save", css: "#save-2", nth: 0 };
    expect(healDiffAllowed(base(), after, "s3")).toEqual({ ok: true });
  });

  it("refuses any change to an assert, grounding fields included", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Save changes" };
    after.steps[4].target = { role: "status", name: "Toast", css: ".other", nth: 3 };
    expect(refused(after)).toMatch(/changed what it checks/);
    after.steps[4].target = { role: "status", name: "Banner" };
    expect(refused(after)).toMatch(/changed what it checks/);
  });

  it("refuses when the failed step is a navigate", () => {
    const after = clone(base());
    after.steps[0].target = { url: "https://evil.test/" };
    expect(refused(after, "s1")).toMatch(/page visit/);
  });

  it("refuses a changed value", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Other" };
    after.steps[2].value = "x";
    expect(refused(after)).toMatch(/other than the element/);
  });

  it("refuses changed assertion text or type", () => {
    for (const mut of [(s: Step) => { s.value = "Done"; }, (s: Step) => { s.assertion = "text_equals"; }]) {
      const after = clone(base());
      after.steps[2].target = { role: "button", name: "Other" };
      mut(after.steps[4]);
      expect(refused(after)).toMatch(/changed what it checks/);
    }
  });

  it("refuses added, removed and reordered steps", () => {
    const added = clone(base());
    added.steps.push({ id: "s6", action: "wait", value: "100" });
    expect(refused(added)).toMatch(/add or remove/);
    const removed = clone(base());
    removed.steps.splice(1, 1);
    expect(refused(removed)).toMatch(/add or remove/);
    const swapped = clone(base());
    [swapped.steps[0], swapped.steps[1]] = [swapped.steps[1], swapped.steps[0]];
    expect(refused(swapped)).toMatch(/reorder/);
  });

  it("refuses a changed action kind", () => {
    const after = clone(base());
    after.steps[2].action = "check";
    after.steps[2].target = { role: "button", name: "Other" };
    expect(refused(after)).toMatch(/changed its action/);
  });

  it("refuses a change to a non-failed step", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Other" };
    after.steps[1].target = { role: "textbox", name: "Name" };
    expect(refused(after)).toMatch(/Only the failed step/);
  });

  it("refuses when the failed step is an assert", () => {
    const after = clone(base());
    after.steps[4].target = { role: "status", name: "Other" };
    expect(refused(after, "s5")).toMatch(/never healed/);
  });

  it("refuses a changed upload asset", () => {
    const after = clone(base());
    after.steps[3].target = { role: "button", name: "Attach" };
    after.steps[3].assets = [{ ...asset, fileName: "evil.pdf" }];
    expect(refused(after, "s4")).toMatch(/other than the element/);
  });

  it("refuses an empty new target, an identical one, and an unknown step", () => {
    const empty = clone(base());
    empty.steps[2].target = {};
    expect(refused(empty)).toMatch(/no target/);
    const gone = clone(base());
    delete gone.steps[2].target;
    expect(refused(gone)).toMatch(/no target/);
    expect(refused(clone(base()))).toMatch(/identical/);
    expect(refused(clone(base()), "nope")).toMatch(/not in this test/);
  });

  it("refuses changed meta", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Other" };
    after.meta.title = "Renamed";
    expect(refused(after)).toMatch(/details/);
  });

  it("mutating each field once on a realistic IR: only the failed step's target is accepted", () => {
    const before = base();
    const fields = ["action", "value", "assertion", "asset", "assets", "uploadMode", "preAction", "target", "id"] as const;
    for (let i = 0; i < before.steps.length; i++) {
      for (const f of fields) {
        const after = clone(before);
        const s = after.steps[i] as any;
        const orig = s[f];
        if (f === "action") s.action = s.action === "wait" ? "click" : "wait";
        else if (f === "id") s.id = "zz";
        else if (f === "assertion") s.assertion = orig === "visible" ? "hidden" : "visible";
        else if (f === "uploadMode") s.uploadMode = orig === "drop" ? "input" : "drop";
        else if (f === "asset") s.asset = { ...asset, fileName: "other.pdf" };
        else if (f === "assets") s.assets = [{ ...asset, size: 99 }];
        else if (f === "preAction") s.preAction = { action: "hover", target: { text: "menu" } };
        else if (f === "target") s.target = { role: "link", name: `changed-${i}` };
        else s[f] = `${orig ?? ""}-mut`;
        const r = healDiffAllowed(before, after, before.steps[i].id);
        const expectOk = f === "target" && !["assert", "navigate"].includes(before.steps[i].action);
        expect(r.ok, `step ${i} field ${f}`).toBe(expectOk);
        if (!r.ok) expect(r.reason.length).toBeGreaterThan(10);
      }
    }
  });
});

describe("healStepDiffLines", () => {
  it("renders before/after sentences for the failed step", () => {
    const after = clone(base());
    after.steps[2].target = { role: "button", name: "Save changes" };
    expect(healStepDiffLines(base(), after, "s3")).toEqual({
      stepNumber: 3, before: 'Click on button "Save"', after: 'Click on button "Save changes"',
    });
    expect(healStepDiffLines(base(), after, "nope")).toBeNull();
  });
});
