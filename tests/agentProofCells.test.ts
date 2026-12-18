import { describe, it, expect } from "vitest";
import { resultCandidates, type Shot } from "../src/agent/checks.js";
import { generalSkill } from "../src/agent/skills/general.js";
import { answerTrial } from "../src/server/recorderSessions.js";

const shot = (over: Partial<Shot> = {}): Shot => ({ url: "http://x.test/prod.html", body: "", aria: "", errs: [], ...over } as Shot);
const labelsOf = (before: Shot, now: Shot, first: Shot = before) => resultCandidates(before, now, first, "77ab12").candidates.map(c => c.label);

describe("TD-223 F1: the proof offer includes a new table body cell", () => {
  const first = shot({ body: "Samsung galaxy s6\n$360 *includes tax", aria: '- heading "Samsung galaxy s6"' });
  const cart = [
    '- heading "Products"', '- table:', '- rowgroup:', '- row "Pic Title Price x":', '- columnheader "Pic"', '- columnheader "Title"',
    '- rowgroup:', '- row "Samsung galaxy s6 360 Delete":', '- cell "Samsung galaxy s6"', '- cell "360"', '- cell "Delete":', '  - link "Delete"', '    - /url: "#"',
  ].join("\n");
  const now = shot({ url: "http://x.test/cart.html", aria: cart, body: "Products\nPic Title Price x\nSamsung galaxy s6 360 Delete" });

  it("offers the cart row's name cell ahead of header text, never a bare price or a control", () => {
    const offer = resultCandidates(first, now, first, "77ab12");
    const labels = offer.candidates.map(c => c.label);
    expect(labels).toContain('Table cell "Samsung galaxy s6"');
    expect(labels).not.toContain('Table cell "360"');
    expect(labels).not.toContain('Table cell "Delete"');
    const text = labels.findIndex(l => l.startsWith('Text "Pic'));
    expect(text).toBeGreaterThan(-1); // the header text is offered too, so the ordering below is not vacuous
    expect(labels.indexOf('Table cell "Samsung galaxy s6"')).toBeLessThan(text);
    const cell = offer.candidates.find(c => c.label.startsWith("Table cell"))!;
    expect(cell.kind).toBe("element");
    expect(cell.check).toEqual({ type: "element_visible", role: "cell", name: "Samsung galaxy s6" });
  });

  it("on the real demoblaze cart snapshot (th reported as cell), the head row is skipped and the product row is offered under the cap", () => {
    const aria = [
      '- heading "Products"', '- heading "Total"', '- table:', '  - rowgroup:', '    - row "Pic Title Price x":',
      '      - cell "Pic"', '      - cell "Title"', '      - cell "Price"', '      - cell "x"',
      '  - rowgroup:', '    - row "Samsung galaxy s6 360 Delete":', '      - cell:', '        - img',
      '      - cell "Samsung galaxy s6"', '      - cell "360"', '      - cell "Delete":', '        - link "Delete"',
    ].join("\n");
    const prior = shot({ url: "http://x.test/prod.html?idp_=1", body: "Samsung galaxy s6\n$360 *includes tax", aria: '- heading "Samsung galaxy s6"' });
    const labels = labelsOf(prior, shot({ url: "http://x.test/cart.html", aria, body: "Products\nPic Title Price x\nSamsung galaxy s6 360 Delete\nTotal" }), prior);
    expect(labels).toHaveLength(4); // address, two headings, and the cap leaves room for the product cell
    expect(labels).toContain('Table cell "Samsung galaxy s6"');
    for (const h of ["Pic", "Title", "Price", "x"]) expect(labels).not.toContain('Table cell "' + h + '"');
    // A table with a single rowgroup keeps all its rows.
    const one = labelsOf(shot(), shot({ url: "http://x.test/c", aria: '- table:\n  - rowgroup:\n    - row "Blue mug":\n      - cell "Blue mug"', body: "x" }));
    expect(one).toContain('Table cell "Blue mug"');
  });

  it("refuses a cell with a word of three or more digits, even one an earlier screen showed", () => {
    const orders = shot({ url: "http://x.test/o.html", aria: '- heading "Orders"\n- cell "Order SM1042"', body: "Orders\nOrder SM1042" });
    const before = shot({ body: "Order SM1042" });
    expect(labelsOf(before, orders)).not.toContain('Table cell "Order SM1042"');
  });

  it("filters before it caps: three cells, one an id and one a date, still offer the plain name", () => {
    const aria = '- cell "SKU 88123"\n- cell "Added 12 Dec"\n- cell "Blue mug"';
    const labels = labelsOf(shot(), shot({ url: "http://x.test/c", aria, body: "x" }));
    expect(labels).toContain('Table cell "Blue mug"');
    expect(labels).not.toContain('Table cell "SKU 88123"');
  });

  it("keeps a product name that is a link to its own page; drops a repeated or going-nowhere link, and any button", () => {
    const aria = [
      '- cell "Blue mug":', '  - link "Blue mug":', '    - /url: /p/blue-mug',
      '- cell "Remove":', '  - link "Remove":', '    - /url: /rm/1',
      '- cell "Remove":', '  - link "Remove":', '    - /url: /rm/2',
      '- cell "Pay now":', '  - button "Pay now"',
    ].join("\n");
    const labels = labelsOf(shot(), shot({ url: "http://x.test/c", aria, body: "x" }));
    expect(labels).toContain('Table cell "Blue mug"');
    expect(labels.some(l => l.includes("Remove") || l.includes("Pay now"))).toBe(false);
  });
});

describe("TD-223 F1 on a real page", () => {
  it("the cell check holds in a browser and is recorded under the name the page spells", async () => {
    const { chromium } = await import("playwright");
    const { evaluateCheck, checkEvents } = await import("../src/agent/checks.js");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent("<table><tr><th>Title</th></tr><tbody><tr><td>Samsung galaxy s6</td><td>360</td><td><a href='#'>Delete</a></td></tr></tbody></table>");
      const check = { type: "element_visible", role: "cell", name: "samsung GALAXY s6" } as const;
      const r = await evaluateCheck(page, check, { uid: "u", phone: "" });
      expect(r).toMatchObject({ met: true, matched: "Samsung galaxy s6" });
      expect(checkEvents(check, r.matched)).toEqual([{ kind: "verified_visible", role: "cell", name: "Samsung galaxy s6" }]);
      const prior = shot({ body: "Samsung galaxy s6" });
      const labels = labelsOf(prior, shot({ url: "http://x.test/cart.html", aria: await page.locator("body").ariaSnapshot(), body: await page.locator("body").innerText() }), prior);
      expect(labels).toContain('Table cell "Samsung galaxy s6"');
      expect(labels).not.toContain('Table cell "Delete"');
    } finally { await browser.close(); }
  }, 60_000);
});

describe("TD-223 F1: ticking only a named element is accepted by the answer route", () => {
  const session = (kind: "element" | "text") => ({
    pdfRun: {}, busy: Promise.resolve(),
    trial: { status: "needs_input", answers: [], question: { kind: "confirm", text: "q", options: ["None of these"], candidates: [{ id: "c1", kind, label: "x" }] } },
  }) as any;
  it("does not refuse an element tick for lacking a heading or address, and still refuses text alone", async () => {
    await expect(answerTrial(session("text"), "Confirm", false, undefined, ["c1"])).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Tick at least one") });
    const err = await answerTrial(session("element"), "Confirm", false, undefined, ["c1"]).then(() => "", (e) => String(e?.message ?? e));
    expect(err).not.toContain("Tick at least one");
  });
});

describe("TD-223 F2: the report's expected", () => {
  const page: any = { on() {}, url: () => "http://x.test/" };
  const expected = (run: any) => (generalSkill(page, run, "http://x.test/") as any).handler.report("passed", "unverified", "application", "ok").expected as string;
  it("never says a form was submitted for a goal with no checks, and names the ticked proof", () => {
    const run: any = {};
    expect(expected(run)).not.toMatch(/form was submitted/);
    run.ticked = [{ type: "url_contains", value: "/cart.html" }];
    expect(expected(run)).toContain("/cart.html");
  });
  it("the form's own expectation comes before the neutral line", () => {
    expect(expected({ form: { expect: "Your form was received", tokens: { uid: "u", phone: "" }, plan: [], filled: [], submits: 0 } })).toBe("Your form was received");
  });
});
