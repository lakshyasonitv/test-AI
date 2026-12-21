import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { changeBlock, compactView } from "../src/agent/view.js";
import type { SuccessCheck } from "../src/agent/checks.js";
import { withAllFlags } from "./sprint4Flags.js";

withAllFlags(); // Sprint 4 as built: the four AGENT_* flags are on for this file

/** Sprint 4 slice 2: the model sees a narrower screen and what changed. Real pages on 127.0.0.1, a scripted chooser that records every prompt. */
const links = (n: number, tag = "L") => Array.from({ length: n }, (_, i) => `<li><a href="#${tag}${i}">${tag}link number ${i}</a></li>`).join("");
const FIELDS = `<label for="a">Full name</label><input id="a" required><label for="b">Email address</label><input id="b" required><label for="c">Phone number</label><input id="c" required>`;
const secret = "hunter2secret";
const PAGES: Record<string, string> = {
  "/dialog": `<h1>Shop</h1><p>Page behind text</p><ul>${links(100)}</ul><dialog id="d"><h2>Sign up</h2><label for="e">Your email</label><input id="e"><button type="button">Save it</button><button type="button">Dismiss</button></dialog><script>document.getElementById("d").showModal();</script>`,
  "/form": `<h1>Applicant details</h1><ul>${links(60, "M")}</ul><form id="f" novalidate>${FIELDS}<button type="submit">Save</button></form><p>Footer paragraph</p>`,
  "/formtwin": `<h1>Applicant details</h1><ul>${links(60, "M")}</ul><form id="f" novalidate>${FIELDS}</form><button type="submit" form="f">Save</button><p>Footer paragraph</p>`,
  "/shop": `<h1>Shop</h1><p>Free delivery over 500 ${"and more words ".repeat(12)}</p>${["Mango", "Guava", "Papaya", "Lychee", "Pear", "Plum"].map((n) => `<article><p>${n}</p><button type="button" onclick="this.insertAdjacentHTML('afterend','<span>Added</span>')">Add to cart</button></article>`).join("")}`,
  "/note": `<h1>Cart</h1><button type="button" onclick="document.getElementById('n').innerHTML='<p>Minimum order is ₹99</p>'">Show note</button><div id="n"></div>`,
  "/nop": `<h1>Cart</h1><button type="button">Nothing</button>`,
  "/go": `<h1>Cart</h1><button type="button" onclick="location.href='/two'">Next page</button>`,
  "/two": `<h1>Second page</h1><button type="button">Back</button>`,
  "/echo": `<h1>Cart</h1><input type="password" value="${secret}" style="display:none"><button type="button" onclick="document.body.insertAdjacentHTML('beforeend','<p>Card ${secret} on file</p>')">Show</button>`,
  "/cont": `<h1>Applicant details</h1><form id="f" novalidate>${FIELDS}<button type="submit">Save</button></form><p>Footer paragraph</p><button type="button" onclick="document.body.innerHTML='<h1>All done</h1>'">Continue</button>`,
  "/pay": `<h1>Pay</h1><form id="f" novalidate><label for="a">Full name</label><input id="a" required><button type="submit">Pay now</button></form><script>document.getElementById("f").onsubmit=function(e){e.preventDefault();document.body.insertAdjacentHTML("beforeend",'<p role="alert">Payment failed</p><p>Receipt ready</p>');};</script>`,
  "/cart": `<main id="app"></main><script>
function show(){var h=location.hash;document.getElementById("app").innerHTML=h==="#/menu"?'<h1>Menu</h1><button id="b" type="button">Back to cart</button>':'<h1>Cart</h1><section><div>₹136 more, minimum ₹150 order</div><button type="button" id="m">Add more</button></section>';
 var b=document.getElementById("b"),m=document.getElementById("m");if(b)b.onclick=function(){location.hash="#/cart";};if(m)m.onclick=function(){location.hash="#/menu";};}
if(!location.hash)history.replaceState(null,"","#/cart");addEventListener("hashchange",show);show();</script>`,
};
let server: Server;
let base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body>${PAGES[(req.url ?? "/").split("?")[0]] ?? ""}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

const click = (name: string, nth?: number) => ({ action: "click", role: "button", name, ...(nth ? { nth } : {}) });
const fields = [{ role: "textbox", name: "Full name", purpose: "applicant name" }, { role: "textbox", name: "Email address", purpose: "contact email" }, { role: "textbox", name: "Phone number", purpose: "contact phone" }];
const progress = (p: string) => JSON.parse(/^Progress: (.*)$/m.exec(p)![1]) as { planned: string[]; filled: string[] };
const treeOf = (p: string) => p.split("Current accessibility tree:\n").at(-1) ?? "";
const nextField = (p: string) => {
  const pr = progress(p);
  if (!pr.planned.length) return { action: "plan", fields };
  const f = fields.find((x) => !pr.filled.includes(x.name));
  return f ? { action: "fill", role: f.role, name: f.name } : undefined;
};
async function run(path: string, replies: (turn: number, prompt: string) => unknown, checks?: SuccessCheck[], goal = "Order a mango") {
  const prompts: string[] = [];
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal, record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => {
    prompts.push(prompt);
    await new Promise((r) => setTimeout(r, 50));
    return replies(prompts.length, prompt);
  });
  for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return { s, prompts };
}

describe("compactView", () => {
  const long = "- paragraph: " + "word ".repeat(60);
  const aria = [
    '- heading "Shop" [level=1]', "- paragraph: Intro words", '- link "Home":', "  - /url: /", "- list:", "  - listitem:",
    '- textbox "Email": a@b.c', long, "- text: 0 items", '- alert:', "  - paragraph: Card declined", "- text: Select a state", '- group "Plan":',
  ].join("\n");
  it("keeps controls, headings, short state text, group labels and wrappers; drops urls and a 300-character paragraph", () => {
    const out = compactView(aria).split("\n");
    expect(out).toEqual(['- heading "Shop" [level=1]', "- paragraph: Intro words", '- link "Home":', "- list:", "  - listitem:", '- textbox "Email": a@b.c',
      "- text: 0 items", "- alert:", "  - paragraph: Card declined", "- text: Select a state", '- group "Plan":']);
  });
  it("keeps a long product line next to each shared control, and an alert's long text", () => {
    const shop = [long, '- button "Add to cart"', long.replace("word", "gird"), '- button "Add to cart"', long.replace("word", "moon"), '- button "Buy"', "- alert:", "  " + long].join("\n");
    const out = compactView(shop).split("\n");
    expect(out).toEqual([long, '- button "Add to cart"', long.replace("word", "gird"), '- button "Add to cart"', '- button "Buy"', "- alert:", "  " + long]);
    const two = ['- paragraph: X', '- button "Add"', '- button "Add"'].join("\n");
    expect(compactView(two)).toBe(two);
  });
});

describe("changeBlock", () => {
  const prev = { key: "k", text: '- heading "Cart" [level=1]\n- paragraph: Old line' };
  it("says New screen when the key changed", () => {
    expect(changeBlock(prev, { key: "k2", label: "Menu", text: "" })).toBe("New screen: Menu");
  });
  it("lists a new paragraph, then Gone lines", () => {
    expect(changeBlock(prev, { key: "k", label: "Cart", text: '- heading "Cart" [level=1]\n- paragraph: Minimum order is ₹99' }))
      .toBe("Added: Minimum order is ₹99\nGone: Old line");
  });
  it("lists the paragraph before eight new textbox values, and caps at 15 lines", () => {
    const boxes = Array.from({ length: 8 }, (_, i) => `- textbox "F${i}": v${i}`).join("\n");
    const out = changeBlock(prev, { key: "k", label: "", text: prev.text + "\n" + boxes + "\n- paragraph: Fresh message" }).split("\n");
    expect(out[0]).toBe("Added: Fresh message");
    expect(out).toHaveLength(9);
    const many = Array.from({ length: 30 }, (_, i) => `- paragraph: Line number ${i}`).join("\n");
    expect(changeBlock(prev, { key: "k", label: "", text: many }).split("\n")).toHaveLength(15);
  });
  it("says nothing changed for identical text", () => {
    expect(changeBlock(prev, { key: "k", label: "", text: prev.text })).toBe("Nothing on the screen changed after your last action.");
  });
});

describe("AC1 and AC2: the model sees a dialog alone, or the form it is filling", () => {
  it("an open dialog is shown alone with its controls, none of the 100 links", async () => {
    const { s, prompts } = await run("/dialog", () => ({ action: "stop" }));
    try {
      const tree = treeOf(prompts[0]);
      expect(tree.startsWith("A dialog is open; close it to reach the page\n")).toBe(true);
      for (const name of ['heading "Sign up"', 'textbox "Your email"', 'button "Save it"', 'button "Dismiss"']) expect(tree).toContain(name);
      expect(tree).not.toContain("Llink number");
      expect(tree).not.toContain("page behind");
      expect(tree).not.toContain("Page behind text");
    } finally { await closeRecording(s); }
  }, 120_000);

  for (const [name, path] of [["a form", "/form"], ["a twin with Submit outside the form but form=\"f\"", "/formtwin"]] as const) {
    it(name + ": after a fill the model sees the form, the page heading and the continuation line, not the menu", async () => {
      const { s, prompts } = await run(path, (_t, p) => nextField(p) ?? { action: "stop" });
      try {
        const after = prompts.find((p) => progress(p).filled.length >= 1)!;
        const tree = treeOf(after);
        for (const n of ['textbox "Full name"', 'textbox "Email address"', 'textbox "Phone number"', 'button "Save"', 'heading "Applicant details"', "(the page continues outside this form)"]) expect(tree).toContain(n);
        expect(tree).not.toContain("Mlink number");
        expect(tree.trimEnd().endsWith("(the page continues outside this form)")).toBe(true);
        expect(await s.page.locator("[data-tb-scope]").count()).toBe(0);
      } finally { await closeRecording(s); }
    }, 120_000);
  }
});

describe("AC3: shared controls keep their product line", () => {
  it("six Add to cart buttons: every product name is shown and the third one is clicked; loose paragraphs are not", async () => {
    const { s, prompts } = await run("/shop", (turn, p) => {
      if (turn > 1) return { action: "stop" };
      const names = [...treeOf(p).matchAll(/^\s*- paragraph: (\w+)$/gm)].map((m) => m[1]);
      return click("Add to cart", names.indexOf("Papaya") + 1);
    }, undefined, "Order the Papaya");
    try {
      for (const n of ["Mango", "Guava", "Papaya", "Lychee", "Pear", "Plum"]) expect(prompts[0]).toContain(n);
      expect(prompts[0]).not.toContain("Free delivery over 500");
      expect(await s.page.locator("article").nth(2).innerText()).toContain("Added");
      expect(await s.page.locator("article").nth(0).innerText()).not.toContain("Added");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("AC4: what changed", () => {
  const second = async (path: string, name: string) => {
    const r = await run(path, (turn) => (turn === 1 ? click(name) : { action: "stop" }));
    return { ...r, line: /^What changed since your last action: ([\s\S]*?)\nCurrent accessibility tree:/m.exec(r.prompts[1] ?? "")?.[1] };
  };
  it("a note that appears on the same screen is named", async () => {
    const { s, prompts, line } = await second("/note", "Show note");
    try { expect(line, prompts[1]).toContain("Added: Minimum order is ₹99"); expect(prompts[0]).not.toContain("What changed"); } finally { await closeRecording(s); }
  }, 120_000);
  it("a click that changes nothing says so", async () => {
    const { s, line } = await second("/nop", "Nothing");
    try { expect(line).toBe("Nothing on the screen changed after your last action."); } finally { await closeRecording(s); }
  }, 120_000);
  it("a click to a new page says New screen", async () => {
    const { s, line } = await second("/go", "Next page");
    try { expect(line).toMatch(/^New screen: /); } finally { await closeRecording(s); }
  }, 120_000);
  it("a password value echoed by the page never reaches a prompt or the change block", async () => {
    const { s, prompts, line } = await second("/echo", "Show");
    try {
      expect(line).toContain("[hidden]");
      expect(prompts.join("\n")).not.toContain(secret);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("AC5: the whole screen comes back when the narrow one fails", () => {
  const checks: SuccessCheck[] = [{ type: "text_visible", text: "All done" }];
  it("an unresolved proposal on a form view is followed by the whole tree, and the run finishes", async () => {
    const { s, prompts } = await run("/cont", (_t, p) => {
      const tree = treeOf(p);
      if (tree.includes('heading "All done"')) return { action: "done" };
      return nextField(p) ?? (tree.includes('button "Continue"') ? click("Continue") : click("Next"));
    }, checks);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      // The model fills each planned field (a general run never code-fills), so the form view is shown after the first fill; the first whole page after a form view is the answer to the unresolved proposal.
      const i = prompts.findIndex((p, k) => k > 0 && p.includes("Result of the last proposed action:") && treeOf(p).includes("Footer paragraph") && !treeOf(prompts[k - 1]).includes("Footer paragraph"));
      expect(i).toBeGreaterThan(0);
      expect(treeOf(prompts[i - 1])).not.toContain('button "Continue"');
      expect(treeOf(prompts[i])).toContain('button "Continue"');
    } finally { await closeRecording(s); }
  }, 120_000);
  it("a stop on a form view gets one whole-tree prompt; a second stop ends the run", async () => {
    const { s, prompts } = await run("/cont", (_t, p) => nextField(p) && progress(p).filled.length < 1 ? nextField(p) : { action: "stop" });
    try {
      const i = prompts.findIndex((p) => treeOf(p).trimEnd().endsWith("(the page continues outside this form)"));
      expect(i).toBeGreaterThan(0);
      expect(treeOf(prompts[i])).not.toContain("Footer paragraph");
      expect(treeOf(prompts[i + 1])).toContain("Footer paragraph");
      expect(prompts).toHaveLength(i + 2);
      expect(s.trial!.status).not.toBe("running");
    } finally { await closeRecording(s); }
  }, 120_000);
  it("the prompt after a re-plan is the whole screen", async () => {
    const { s, prompts } = await run("/cart", (turn) => (turn === 1 ? { action: "plan", steps: ["Pick items", "Check out"] } : click(turn % 2 ? "Back to cart" : "Add more")));
    try {
      const replan = prompts.find((p) => p.includes("You have visited: "))!;
      expect(replan).toBeDefined();
      expect(treeOf(replan)).toContain("minimum ₹150 order");
    } finally { await closeRecording(s); }
  }, 180_000);
});

describe("AC6: the verdict still reads the whole page", () => {
  it("an error banner outside the form ends the run Failed, never Passed", async () => {
    const { s } = await run("/pay", (_t, p) => {
      const f = progress(p);
      if (!f.planned.length) return { action: "plan", fields: [fields[0]] };
      if (!f.filled.length) return { action: "fill", role: "textbox", name: "Full name" };
      return /Payment failed/.test(p) ? { action: "done" } : { action: "submit", role: "button", name: "Pay now" };
    }, [{ type: "text_visible", text: "Receipt ready" }]);
    try {
      expect(s.trial!.status, JSON.stringify(s.trial!.report) + s.trial!.actions.join("|")).toBe("failed");
    } finally { await closeRecording(s); }
  }, 120_000);
});
