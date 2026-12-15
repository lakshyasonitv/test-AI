import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { clickRefused, controlPath, submitNameRefused, submitsForm } from "../src/agent/guards.js";
import { formSettled, onlyRefusedSubmit, secondPassIds } from "../src/agent/skills/explore.js";
import { actionKey, pageFingerprint, RepeatGuard } from "../src/explore/repeat.js";
import { readFacts } from "../src/explore/page.js";
import type { ControlFact, Transition } from "../src/explore/map.js";

const REFUSED_EVERYWHERE = ["Delete", "Remove item", "Send message", "Send", "Sign out", "Log out", "Publish", "Cancel", "Clear", "Reset", "Archive", "Unsubscribe", "Deactivate"];

describe("one verdict for click and submit", () => {
  it("(b) everything either path refused today is still refused, form submit or not", () => {
    for (const name of REFUSED_EVERYWHERE) {
      expect(controlPath("button", name, true), name + " (form submit)").toBe("refuse");
      expect(controlPath("button", name, false), name + " (script button)").toBe("refuse");
    }
    expect(submitNameRefused("Send message")).toBe(true); // the submit path now refuses "send" too
    expect(controlPath("textbox", "Name", false)).toBe("refuse");
  });
  it("(a) a refusal never has a tool left to recommend: only a form submit the submit path accepts is ever pointed at submit", () => {
    for (const name of ["Submit", "Save", "Send message", "Delete", "Next", "Contact us", "Save and send"]) {
      for (const submits of [true, false]) {
        const path = controlPath("button", name, submits);
        // the verdict does not depend on which tool the model named, so what click says is what submit says
        expect(controlPath("button", name, submits)).toBe(path);
        if (path === "submit") expect(submits).toBe(true);
        if (path === "click") expect(submits).toBe(false);
        if (path === "refuse") expect(submits ? submitNameRefused(name) : clickRefused("button", name)).toBe(true);
      }
    }
  });
  it("a real form-submit button named Submit or Save goes to the submit path; a script button of that name to the click path", () => {
    expect(controlPath("button", "Submit", true)).toBe("submit");
    expect(controlPath("button", "Save", true)).toBe("submit");
    expect(controlPath("button", "Submit", false)).toBe("click");
    expect(controlPath("button", "Save", false)).toBe("click");
    expect(controlPath("button", "Save and delete", false)).toBe("refuse");
  });
});

describe("(c) a qa-practice style Submit outside a form is actionable through exactly one tool", () => {
  let browser: Browser, page: Page;
  beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage(); });
  afterAll(async () => { await browser.close(); });

  it("a script button is the click path, a form's button the submit path, a Send button refused", async () => {
    await page.setContent(`<main><h1>Forms</h1>
      <input id="a" aria-label="Free text"><button id="js" type="button" onclick="void 0">Submit</button>
      <form onsubmit="return false"><input aria-label="Email"><button id="real" type="submit">Submit</button><button id="send" type="submit">Send message</button></form></main>`);
    const js = await page.locator("#js").evaluate(submitsForm);
    const real = await page.locator("#real").evaluate(submitsForm);
    const send = await page.locator("#send").evaluate(submitsForm);
    expect([js, real, send]).toEqual([false, true, true]);
    expect(controlPath("button", "Submit", js)).toBe("click");
    expect(controlPath("button", "Submit", real)).toBe("submit");
    expect(controlPath("button", "Send message", send)).toBe("refuse");
  });

  it("the page facts say which buttons submit and which only dismiss", async () => {
    await page.setContent(`<main><h1>Home</h1><div aria-modal="true" role="dialog" style="position:fixed;top:20px;left:20px;width:400px;height:300px;background:#fff">
      <h2>Contact</h2><form><input aria-label="Contact Email"><input aria-label="Message"></form>
      <button type="button" data-dismiss="modal">Close</button><button type="button" onclick="void 0">Send message</button></div></main>`);
    const f = await readFacts(page);
    const close = f.controls.find((c) => c.name === "Close")!, send = f.controls.find((c) => c.name === "Send message")!;
    expect(close.dismiss).toBe(true);
    expect(send.dismiss).toBeUndefined();
    expect(send.submits).toBeUndefined();
    // the same controls, as a dialog form's buttons: the only way to submit is refused
    const dlg = (c: ControlFact): ControlFact => ({ ...c, region: "dialog", group: "dialog" });
    expect(onlyRefusedSubmit({ kind: "form", key: "F|s1|dialog|Contact Email,Message" }, [dlg(close), dlg(send)])).toMatch(/only submit control \("Send message"\) is refused \(sends a message\)/);
  });
});

describe("onlyRefusedSubmit settles a form before the model is asked", () => {
  const ctl = (name: string, extra: Partial<ControlFact> = {}): ControlFact => ({ role: "button", name, region: "main", group: "form0", ...extra } as ControlFact);
  const form = { kind: "form" as const, key: "F|s1|Email,Message" };
  it("only a refused way to submit: skipped with a reason", () => {
    expect(onlyRefusedSubmit(form, [ctl("Send", { submits: true })])).toMatch(/refused \(sends a message\)/);
    expect(onlyRefusedSubmit(form, [ctl("Delete account", { submits: true })])).toMatch(/changes data/);
  });
  it("any allowed way to submit keeps the form open; a dismiss button is no way; no buttons is not settled", () => {
    expect(onlyRefusedSubmit(form, [ctl("Send", { submits: true }), ctl("Submit", { submits: true })])).toBeUndefined();
    expect(onlyRefusedSubmit(form, [ctl("Cancel"), ctl("Close", { dismiss: true })])).toMatch(/Cancel/);
    expect(onlyRefusedSubmit(form, [])).toBeUndefined();
    expect(onlyRefusedSubmit({ kind: "control" as never, key: "x" }, [ctl("Send")])).toBeUndefined();
  });
  it("a page form looks only at the page's buttons, a dialog form only at the dialog's", () => {
    expect(onlyRefusedSubmit(form, [ctl("Send", { region: "dialog" })])).toBeUndefined();
    expect(onlyRefusedSubmit({ kind: "form", key: "F|s1|dialog|A" }, [ctl("Send")])).toBeUndefined();
  });
});

describe("formSettled ends a same-screen form", () => {
  const t = (id: string, o: Partial<Transition> = {}): Transition => ({ id, from: "s1", to: "s1", item: "i1", actions: ["Clicked Open", "Filled Name.", "Submitted the form using Submit."],
    steps: [], stepText: [], observed: [], turns: [], commits: false, own: { steps: 0, actions: 1 }, ...o });
  it("a move that repeats one already recorded for the item (same from, to, states, own actions) is a repeat", () => {
    const first = t("t1", { fromState: "s1.1", toState: "s1.2" });
    const again = t("t2", { fromState: "s1.1", toState: "s1.2" });
    expect(formSettled([first, again], again, { grew: true, filled: true })).toBe("repeat");
  });
  it("a different state, other own actions, or another item is not a repeat", () => {
    const first = t("t1", { toState: "s1.2" });
    expect(formSettled([first, t("t2", { toState: "s1.3" })], t("t2", { toState: "s1.3" }), { grew: true, filled: true })).toBe("");
    expect(formSettled([first, t("t2", { toState: "s1.2", actions: ["Clicked Open", "Filled Email."] })], t("t2", { toState: "s1.2", actions: ["Clicked Open", "Filled Email."] }), { grew: true, filled: true })).toBe("");
    expect(formSettled([t("t1", { item: "i9", toState: "s1.2" }), t("t2", { toState: "s1.2" })], t("t2", { toState: "s1.2" }), { grew: true, filled: true })).toBe("");
  });
  it("the first filled submit that showed nothing new finishes it; an empty probe or one that grew does not", () => {
    const only = t("t1");
    expect(formSettled([only], only, { grew: false, filled: true })).toBe("no new state");
    expect(formSettled([only], only, { grew: false, filled: false })).toBe("");
    expect(formSettled([only], only, { grew: true, filled: true })).toBe("");
    expect(formSettled([], undefined, { grew: false, filled: true })).toBe("");
  });
  it("demoblaze t15: fills + submit + a native alert on the same screen is not settled (Name and Credit card still empty)", () => {
    const t15 = t("t15", { observed: ["Alert: Please fill out Name and Creditcard."] });
    expect(formSettled([t15], t15, { grew: false, filled: true, answered: true, incomplete: true })).toBe("");
    expect(formSettled([t15], t15, { grew: false, filled: true, answered: true })).toBe("");
    expect(formSettled([t15], t15, { grew: false, filled: true, incomplete: true })).toBe("");
    expect(formSettled([t15], t15, { grew: false, filled: true, needsInput: true })).toBe("");
  });
  it("a complete fill + submit with no alert, errors, gaps or pending input and nothing new is settled; a repeat still is", () => {
    const only = t("t1");
    expect(formSettled([only], only, { grew: false, filled: true, answered: false, incomplete: false, needsInput: false })).toBe("no new state");
    const again = t("t2");
    expect(formSettled([only, again], again, { grew: false, filled: true, answered: true, incomplete: true })).toBe("repeat");
  });
});

describe("secondPassIds", () => {
  const fr = (id: string, status: "done" | "stuck" | "skipped" | "active" | "open") => ({ id, status });
  it("reopens what ended with nothing new, once; never an item the model skipped", () => {
    const frontier = [fr("i1", "done"), fr("i2", "stuck"), fr("i14", "skipped"), fr("i3", "done"), fr("i4", "open")];
    const noNew = new Set(["i1", "i2", "i14", "i4"]);
    expect(secondPassIds(frontier, noNew, new Set())).toEqual(["i1", "i2"]);
    expect(secondPassIds(frontier, noNew, new Set(["i1"]))).toEqual(["i2"]);
  });
});

describe("RepeatGuard", () => {
  const page = pageFingerprint({ route: "/a", heads: ["A"], dialog: "", menu: "", tab: "", fields: [1], controls: [1, 2] });
  const moved = pageFingerprint({ route: "/a", heads: ["A"], dialog: "Contact", menu: "", tab: "", fields: [1], controls: [1, 2] });
  const inspect = { action: "inspect", ref: "e2" };
  it("the same action on the same item and page: ok, then a note, then leave", () => {
    const g = new RepeatGuard();
    expect([g.check("i13", inspect, page), g.check("i13", { ...inspect }, page), g.check("i13", inspect, page)]).toEqual(["ok", "note", "leave"]);
  });
  it("find and inspect count; the arguments are part of the key", () => {
    const g = new RepeatGuard();
    expect(g.check("i1", { action: "find", text: "OK" }, page)).toBe("ok");
    expect(g.check("i1", { action: "find", text: "OK" }, page)).toBe("note");
    expect(g.check("i1", { action: "find", text: "Cancel" }, page)).toBe("ok");
  });
  it("a page change, another action, another item or a scroll between resets or skips the count", () => {
    const g = new RepeatGuard();
    expect(g.check("i1", inspect, page)).toBe("ok");
    expect(g.check("i1", inspect, moved)).toBe("ok"); // the page changed since
    expect(g.check("i1", { action: "click", role: "button", name: "Next" }, moved)).toBe("ok");
    expect(g.check("i1", inspect, moved)).toBe("ok");
    expect(g.check("i2", inspect, moved)).toBe("ok");
    expect(g.check("i2", inspect, moved)).toBe("note");
    expect(g.check("i2", { action: "scroll" }, moved)).toBe("ok"); // a scroll is neither counted nor a reset
    expect(g.check("i2", inspect, moved)).toBe("leave");
  });
  it("done, skip and ask are never repeats; a missing item is never judged", () => {
    const g = new RepeatGuard();
    for (let n = 0; n < 4; n++) expect(g.check("i1", { action: "done" }, page)).toBe("ok");
    for (let n = 0; n < 4; n++) expect(g.check(undefined, inspect, page)).toBe("ok");
    expect(actionKey({ action: "skip", why: "x" })).toBeUndefined();
    expect(actionKey({ b: 1, action: "click", a: 2 })).toBe(actionKey({ action: "click", a: 2, b: 1 }));
  });
});
