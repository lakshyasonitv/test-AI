import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { ClickRepeats, NoProgress, targetKey } from "../src/agent/guards.js";
import type { SuccessCheck } from "../src/agent/checks.js";
import { withFlags } from "./sprint4Flags.js";

/**
 * Sprint 3a slice 2: the guards stop a run that wanders (a carousel, a timer, a dialog in the way, a dead button),
 * the stuck question says what code knows, and goal steps are ticked by code. Real pages on 127.0.0.1, and a
 * scripted chooser that waits 600 ms a turn to stand in for the model's think time.
 */
const WANDER = (carousel: boolean) => `<h1>Shop</h1>${carousel ? '<h2 id="rot">Deal 0</h2>' : ""}
<article><h3>Mango</h3><button id="pic" type="button">Mango picture</button></article>
<dialog id="d"><h2>Mango details</h2><button type="button">Add to cart</button><button type="button" id="x">Close</button></dialog>
<script>var n=0;document.getElementById("pic").onclick=function(){document.getElementById("d").showModal();};
document.getElementById("x").onclick=function(){document.getElementById("d").close();};
${carousel ? 'setInterval(function(){document.getElementById("rot").textContent="Deal "+(++n);},500);' : ""}</script>`;
const STEPPER = `<h1>Basket</h1><article><span id="c">0</span> items <button id="p" type="button">+</button></article>
<script>var k=0;document.getElementById("p").onclick=function(){document.getElementById("c").textContent=++k;};</script>`;
const DEAD = `<h1>Basket</h1><article><span>0 items</span> <button type="button">+</button></article>`;
// A hash app: cart <-> menu, a disabled Continue with its nudge.
const CART = `<main id="app"></main><script>
function show(){var h=location.hash;document.getElementById("app").innerHTML=h==="#/menu"
 ?'<h1>Menu</h1><button id="b" type="button">Back to cart</button>'
 :'<h1>Cart</h1><section><div>₹136 more, minimum ₹150 order</div><button type="button" id="m">Add more</button><button type="button" disabled>Continue</button></section>';
 var b=document.getElementById("b"),m=document.getElementById("m");
 if(b)b.onclick=function(){location.hash="#/cart";};if(m)m.onclick=function(){location.hash="#/menu";};}
if(!location.hash)history.replaceState(null,"","#/cart");addEventListener("hashchange",show);show();</script>`;
// Four screens, one button each, and a cart with a no-op button.
const FLOW = `<main id="app"></main><script>
var next={"":["Open menu","#/menu"],"#/menu":["Open cart","#/cart"],"#/cart":["Open address","#/address"],"#/address":["Open payment","#/payment"]};
function show(){var h=location.hash,n=next[h],t=h.slice(2)||"home";
 document.getElementById("app").innerHTML="<h1>Screen "+t+"</h1>"+(n?'<button type="button" id="g">'+n[0]+"</button>":"")+'<button type="button">Refresh total</button>';
 var g=document.getElementById("g");if(g)g.onclick=function(){location.hash=n[1];};}
addEventListener("hashchange",show);show();</script>`;
const BIG = `<h1>Long list</h1><ul>${Array.from({ length: 700 }, (_, i) => `<li><a href="#i${i}">Product number ${i} with a long descriptive name</a></li>`).join("")}</ul><button type="button">Next page</button>`;
const FORM = `<h1>Applicant details</h1><form novalidate><label for="n">Full name</label><input id="n" required><button type="submit">Next</button></form>`;

const secret = "hunter2secret";
const LONGSECRET = "S3cr3t-" + "k9".repeat(26);
const CUT = `<h1>Basket</h1><input type="password" value="${LONGSECRET}" style="display:none">${Array.from({ length: 1500 }, () => `<p>${LONGSECRET} and some filler words here to fill</p>`).join("")}`;
const TICK = `<h1>Basket</h1><div aria-live="polite" id="t">0</div><article><button type="button">+</button></article>
<script>var k=0;setInterval(function(){document.getElementById("t").textContent=++k;},200);</script>`;
const CAPS = `<h1>Basket</h1><section><div>NEAR${"n".repeat(400)}</div><div aria-disabled="true">Wrapper words</div><button type="button" disabled>${"X".repeat(300)}</button><article><button type="button">+</button></article></section>`;
const ECHO = `<h1>Basket</h1><input type="password" value="${secret}" style="display:none"><p role="alert">Card ${secret} was declined</p><article><button type="button">+</button></article>`;
const MODAL = `<h1>Shop</h1><div role="dialog" aria-modal="true"><h2>Cart</h2><ul>${Array.from({ length: 700 }, (_, i) => `<li>Item number ${i} with a long descriptive name</li>`).join("")}</ul><button type="button">Close</button></div>`;
// Sprint 4 (AGENT_NARROW_VIEW): the narrow view drops long prose, so a dialog that must stay long is made of controls.
const MODAL_BUTTONS = `<h1>Shop</h1><div role="dialog" aria-modal="true"><h2>Cart</h2><ul>${Array.from({ length: 700 }, (_, i) => `<li><button type="button">Item number ${i} with a long descriptive name</button></li>`).join("")}</ul><button type="button">Close</button></div>`;
const PAGES: Record<string, string> = {
  "/modal-buttons": MODAL_BUTTONS, "/caps": CAPS, "/cut": CUT, "/tick": TICK, "/echo": ECHO, "/modal": MODAL,
  "/wander": WANDER(true), "/twin": WANDER(false), "/stepper": STEPPER, "/dead": DEAD, "/cart": CART, "/flow": FLOW, "/big": BIG, "/form": FORM,
};
let server: Server;
let base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title></head><body>${PAGES[(req.url ?? "/").split("?")[0]] ?? ""}</body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

const checks: SuccessCheck[] = [{ type: "text_visible", text: "Order placed" }];
const click = (name: string) => ({ action: "click", role: "button", name });
type Replies = (turn: number, prompt: string) => unknown;
/**
 * Runs the goal with the chooser's replies by turn number; every prompt is kept. `thinkMs` stands in for the
 * model's think time: 600 where a 500 ms carousel or timer must tick inside it, short elsewhere.
 */
async function run(path: string, kind: "general" | "fill_form", replies: Replies, thinkMs = 50) {
  const prompts: string[] = [];
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + path, pdfTask: { goal: "Order a mango", record: "", kind, checks: kind === "general" ? checks : undefined } });
  const s = getRecording(id, "u1", "o1");
  await resumePdfTrial(s, async (prompt) => {
    prompts.push(prompt);
    await new Promise((r) => setTimeout(r, thinkMs));
    return replies(prompts.length, prompt);
  });
  for (let i = 0; i < 1200 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  return { s, prompts };
}
const stuck = (s: ReturnType<typeof getRecording>) => {
  expect(s.trial!.status, s.trial!.report?.observed).toBe("needs_input");
  expect(s.trial!.question?.kind).toBe("stuck");
  return s.trial!.question!.text;
};

describe("guards units", () => {
  it("targetKey turns amounts and digits into #", () => {
    expect(targetKey("button", "Add 2 items for Rs. 120.50")).toBe("button|Add # items for #");
    expect(targetKey("button", "Pay ₹ 1,299")).toBe("button|Pay #");
  });
  it("ClickRepeats: a third try after two idle clicks stops; the 16th effective click stops", () => {
    const r = new ClickRepeats();
    const key = targetKey("button", "+");
    r.before(key);
    expect(r.after(key, false)).toBe("");
    expect(r.after(key, false, "The button \"Continue\" is disabled.")).toBe('Clicking "+" changed nothing. Page text near the control: "The button \\"Continue\\" is disabled.". Choose a different control or ask.');
    expect(() => r.before(key)).toThrow("Clicking + changed nothing twice, so the run stopped.");
    // A skill that does not explore is told at the first idle click, and at the second what to do about a dead goal control.
    const p = new ClickRepeats();
    expect(p.after("button|Add", false, "", true)).toBe('Clicking "Add" changed nothing on the screen.');
    expect(p.after("button|Add", false, "", true)).toBe('Clicking "Add" changed nothing again. If the goal needs this control, the site does not respond to it: choose done, and code runs the checks. Otherwise choose a different control or ask.');
    // With text near the control, the page already says why: read it, do not call it done.
    const q = new ClickRepeats();
    q.after("button|Pay", false, "", true);
    expect(q.after("button|Pay", false, "₹136 more to order", true)).toBe('Clicking "Pay" changed nothing again. Page text near the control: "₹136 more to order". Choose a different control or ask.');
    const w = new ClickRepeats();
    for (let i = 0; i < 15; i++) { w.before("button|Up"); w.after("button|Up", true); }
    expect(() => w.before("button|Up")).toThrow(/Up/);
  });
  it("NoProgress.acted: a new key resets; six repeats re-plan once, six more stop", () => {
    const g = new NoProgress();
    g.visit("a", "A");
    expect(g.acted("b", "B")).toBe("new");
    const seq = Array.from({ length: 6 }, (_, i) => g.acted(i % 2 ? "b" : "a", ""));
    expect(seq).toEqual(["", "", "", "", "", "replan"]);
    expect(g.visited()).toEqual(["A", "B"]);
    for (let i = 0; i < 5; i++) g.acted("a", "");
    expect(() => g.acted("a", "")).toThrow(/no new screen/);
  });
});

describe("a run that wanders stops", () => {
  for (const [name, path] of [["with a rotating heading", "/wander"], ["without the carousel", "/twin"]] as const) {
    it(name + ": the dialog comes first, the click behind it is refused, and the run asks within 3 turns", async () => {
      const { s, prompts } = await run(path, "general", () => click("Mango picture"), 600);
      try {
        const text = stuck(s);
        const dialogTurn = prompts.findIndex((p) => p.includes("Current accessibility tree:\nA dialog is open; close it to reach the page"));
        expect(dialogTurn).toBeGreaterThan(0);
        expect(prompts[dialogTurn + 1]).toContain("A dialog is open; close it to reach the page.");
        expect(prompts.length - 1 - dialogTurn).toBeLessThanOrEqual(3);
        expect(text).toMatch(/^I'm stuck\. /);
        expect(text).not.toContain("no error messages");
      } finally { await closeRecording(s); }
    }, 120_000);
  }
});

describe("clicks that work or change nothing", () => {
  it("a stepper raised 14 times on one screen is not stopped", async () => {
    const { s, prompts } = await run("/stepper", "general", (turn) => (turn <= 14 ? click("+") : { action: "stop" }));
    try {
      // Slice 1 turns a model stop after the agent's own click into done; the page still shows the + control, so it ends at the stuck card (AC5), and no wandering guard fires.
      expect(s.trial!.stuckReason).toBe('The page shows "14 items +" and "+" is still there, so the goal is not finished.');
      expect(s.trial!.actions.filter((a) => a === "Clicked +")).toHaveLength(14);
      expect(prompts.some((p) => p.includes("You have visited"))).toBe(false);
    } finally { await closeRecording(s); }
  }, 180_000);

  it("the 16th effective click on the same control stops the run", async () => {
    const { s } = await run("/stepper", "general", () => click("+"));
    try {
      stuck(s);
      expect(s.trial!.actions.filter((a) => a === "Clicked +")).toHaveLength(15);
      expect(s.trial!.stuckReason).toContain("15 times");
    } finally { await closeRecording(s); }
  }, 180_000);

  it("a dead + next to a ticking live countdown still stops on the third click", async () => {
    const { s } = await run("/tick", "general", () => click("+"), 600);
    try {
      stuck(s);
      expect(s.trial!.stuckReason).toContain("Clicking + changed nothing twice");
    } finally { await closeRecording(s); }
  }, 120_000);

  for (let n = 1; n <= 3; n++) {
    it("a dead + button names itself in the feedback, then stops, never Passed (run " + n + ")", async () => {
      const { s, prompts } = await run("/dead", "general", () => click("+"));
      try {
        stuck(s);
        expect(prompts.some((p) => p.includes('Clicking "+" changed nothing on the screen.'))).toBe(true);
        expect(prompts.some((p) => p.includes('Clicking "+" changed nothing again.') && p.includes("choose done"))).toBe(true);
        expect(s.trial!.stuckReason).toContain("Clicking + changed nothing twice");
        expect(s.trial!.report?.verdict).not.toBe("passed");
      } finally { await closeRecording(s); }
    }, 120_000);
  }

  for (let n = 1; n <= 3; n++) {
    it("a disabled Continue is named in the stuck question, never Passed (run " + n + ")", async () => {
      const { s } = await run("/cart", "general", (turn) => click(turn % 2 ? "Add more" : "Back to cart"));
      try {
        const text = stuck(s);
        expect(text).toContain('The button "Continue" is disabled.');
        expect(text).toContain("minimum ₹150 order");
        expect(text).toContain("Last actions:");
        expect(text).not.toContain("no error messages");
        expect(s.trial!.report?.verdict).not.toBe("passed");
      } finally { await closeRecording(s); }
    }, 180_000);
  }

  it("six turns between two known screens re-plan once, naming the screens and the next step; six more stop", async () => {
    const { s, prompts } = await run("/cart", "general", (turn) => (turn === 1 ? { action: "plan", steps: ["Pick items", "Check out"] } : click(turn % 2 ? "Back to cart" : "Add more")));
    try {
      stuck(s);
      const replans = prompts.filter((p) => p.includes("You have visited: "));
      expect(replans).toHaveLength(1);
      expect(replans[0]).toContain("Cart");
      expect(replans[0]).toContain("Menu");
      expect(replans[0]).toMatch(/The next goal step is "(Pick items|Check out)"/);
      expect(replans[0]).toContain("Choose an action that reaches a new screen.");
    } finally { await closeRecording(s); }
  }, 180_000);
});

describe("the stuck text is capped, button-only and never holds a secret", () => {
  it("caps a long button name and nearby text, and ignores a wrapper that is not a button", async () => {
    const { s } = await run("/caps", "general", () => click("+"));
    try {
      const text = stuck(s);
      expect(/The button "(X+)" is disabled/.exec(text)![1]).toHaveLength(80);
      expect(text).not.toContain("Wrapper");
      expect(text.length).toBeLessThanOrEqual(600);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a password value the page echoes never appears in the stuck text or the reason", async () => {
    const { s, prompts } = await run("/echo", "general", () => click("+"));
    try {
      const text = stuck(s);
      expect(text).toContain("[hidden]");
      expect(text).not.toContain(secret);
      expect(s.trial!.stuckReason).not.toContain(secret);
      expect(prompts.join("\n")).not.toContain(secret);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a secret across the 16,000-character cut is redacted before the cut", async () => {
    const { s, prompts } = await run("/cut", "general", () => ({ action: "stop" }));
    try {
      expect(prompts[0]).toContain("(page continues; scroll to see more)");
      expect(prompts[0]).toContain("[hidden]");
      expect(prompts[0]).not.toContain(LONGSECRET.slice(0, 10));
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a huge dialog is cut to 8000 characters and says so", async () => {
    const { s, prompts } = await run("/modal", "general", () => ({ action: "stop" }));
    try {
      const inside = prompts[0].split("A dialog is open; close it to reach the page\n")[1].split("\n(the page behind the dialog")[0];
      expect(inside.length).toBeLessThanOrEqual(8100);
      expect(inside).toContain("(dialog continues)");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("goal steps", () => {
  const names = ["Menu", "Cart", "Address", "Payment"];
  const path = ["Open menu", "Open cart", "Open address", "Open payment"];
  it("four own clicks to new screens tick four steps in order", async () => {
    const { s } = await run("/flow", "general", (turn) => (turn === 1 ? { action: "plan", steps: names } : turn <= 5 ? click(path[turn - 2]) : { action: "stop" }));
    try {
      expect(s.trial!.goalSteps).toEqual(names.map((name) => ({ name, done: true })));
    } finally { await closeRecording(s); }
  }, 120_000);

  it("steps sent again, and a no-op click, tick nothing", async () => {
    const { s } = await run("/flow", "general", (turn) => (turn === 1 ? { action: "plan", steps: names } : turn <= 3 ? { action: "plan", steps: ["Done", "Done too"] } : turn <= 5 ? click("Refresh total") : { action: "stop" }));
    try {
      expect(s.trial!.goalSteps).toEqual(names.map((name) => ({ name, done: false })));
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a fill-form run with an empty plan gets feedback and must still plan fields", async () => {
    const { s, prompts } = await run("/form", "fill_form", (turn) => (turn === 1 ? { action: "plan", fields: [] } : { action: "stop" }));
    try {
      expect(prompts[1]).toContain("A plan needs fields or steps.");
      expect(prompts[2]).toContain("Start with a plan of the form fields.");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("a long page", () => {
  it("says the page continues when the snapshot was cut", async () => {
    const { s, prompts } = await run("/big", "general", () => ({ action: "stop" }));
    try { expect(prompts[0]).toContain("(page continues; scroll to see more)"); } finally { await closeRecording(s); }
  }, 120_000);
});

describe("with AGENT_NARROW_VIEW on (Sprint 4)", () => {
  withFlags("AGENT_NARROW_VIEW");
  it("a secret across the 16,000-character cut: the evidence keeps today's cut and redaction, the model's view drops the paragraphs", async () => {
    const { s, prompts } = await run("/cut", "general", () => ({ action: "stop" }));
    try {
      expect(s.trial!.screens[0]).toContain("(page continues; scroll to see more)");
      expect(s.trial!.screens[0]).toContain("[hidden]");
      expect(s.trial!.screens[0]).not.toContain(LONGSECRET.slice(0, 10));
      for (const p of prompts) expect(p).not.toContain(LONGSECRET.slice(0, 10));
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a huge dialog is shown alone, cut to 8000 characters, and says so", async () => {
    const { s, prompts } = await run("/modal-buttons", "general", () => ({ action: "stop" }));
    try {
      const inside = prompts[0].split("A dialog is open; close it to reach the page\n")[1];
      expect(prompts[0]).not.toContain("page behind the dialog");
      expect(inside.length).toBeLessThanOrEqual(8100);
      expect(inside).toContain("(dialog continues)");
    } finally { await closeRecording(s); }
  }, 120_000);
});
