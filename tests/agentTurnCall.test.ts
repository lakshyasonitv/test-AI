import { chromium, type Page } from "playwright";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/llm/client.js", async orig => ({
  ...await orig<typeof import("../src/llm/client.js")>(),
  llm: vi.fn(async () => ({ content: '{"a":{"action":"stop"}}', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 7 } })),
}));

import { llm } from "../src/llm/client.js";
import { liveChooser } from "../src/bench/run.js";
import { trialState } from "../src/stages/liveStoreTrial.js";
import { productChooser, runPdfTrial, type PdfRun } from "../src/stages/salesforcePdfTrial.js";
import { actionJsonSchema } from "../src/agent/actions.js";
import { generalSkill } from "../src/agent/skills/general.js";
import type { TurnOptions } from "../src/agent/loop.js";
import { withAllFlags } from "./sprint4Flags.js";

withAllFlags(); // Sprint 4 as built: the four AGENT_* flags are on for this file

const origin = "https://turn-call.invalid";
const PAGE = `<main id="app"></main><script>
function a() { app.innerHTML = '<h1>Start</h1><button id="m">More</button><button id="n">Next</button><div id="out"></div>';
  m.onclick = () => { out.insertAdjacentHTML("beforeend", "<p>More text " + out.children.length + "</p>"); };
  n.onclick = b; }
function b() { app.innerHTML = '<h1>Second</h1><button id="k">Back</button>'; k.onclick = a; }
a();
</script>`;

async function withPage(fn: (page: Page) => Promise<void>) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(origin + "/**", route => route.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto(origin);
    await fn(page);
  } finally { await browser.close(); }
}

const run = (kind?: "general"): PdfRun => ({ task: { goal: "Look around", record: "", ...(kind ? { kind } : {}) }, turns: 0 });
const click = (name: string) => ({ action: "click", role: "button", name });
const quiet = async (p: Promise<unknown>) => { try { await p; } catch { /* a stop with nothing done ends the run with an error */ } };

describe("the agent turn's model call", () => {
  it("is one call for the product and the scorecard (AC13)", async () => {
    const opts: TurnOptions = { schema: actionJsonSchema(["click", "ask"]), effort: "low" };
    await productChooser(trialState())("p", opts);
    await liveChooser([], false).choose("p", opts);
    const [product, bench] = vi.mocked(llm).mock.calls.slice(-2);
    expect(product[1]).toEqual(bench[1]);
    expect(product[1]).toMatchObject({ jsonSchema: opts.schema, effort: "low", role: "main", stage: "live-pdf" });
  });

  it("sends no schema when proposing checks (AC9)", async () => {
    await withPage(async page => {
      const calls: [string, TurnOptions | undefined][] = [];
      const r = run("general");
      r.task.proposeChecks = true;
      await runPdfTrial(page, origin, trialState(), r, async (prompt, turn) => { calls.push([prompt, turn]); return { checks: [] }; });
      expect(calls).toHaveLength(1);
      expect(calls[0][1]).toBeUndefined();
    });
  }, 60000);

  it("thinks harder on a plan turn, less on a routine one, and passes the schema (AC7, AC12)", async () => {
    await withPage(async page => {
      const turns: TurnOptions[] = [];
      const script = [click("More"), click("More"), click("Next"), click("Back"), { action: "stop" }];
      await quiet(runPdfTrial(page, origin, trialState(), run("general"), async (_p, turn) => { turns.push(turn!); return script[turns.length - 1]; }));
      expect(turns.map(t => t.effort).slice(0, 5)).toEqual(["medium", "low", "low", "medium", "low"]);
      expect(Object.keys((turns[0].schema!.schema as any).properties)).toEqual(["a"]);
      expect(JSON.stringify(turns[0].schema!.schema).length).toBeLessThan(2500); // plan carries the explore skill's optional need object
      const kinds = new Set(((turns[0].schema!.schema as any).properties.a.anyOf as any[]).flatMap(v => v.properties.action.enum));
      expect(kinds).toEqual(new Set([...generalSkill(page, run("general"), origin).tools, "ask"]));
    });
  }, 90000);

  it("starts the resumed run after an answer on a plan turn (AC12)", async () => {
    await withPage(async page => {
      const state = trialState();
      const r = run("general");
      const efforts: (string | undefined)[] = [];
      let n = 0;
      const choose = async (_p: string, turn?: TurnOptions) => { efforts.push(turn?.effort); return n++ === 0 ? { action: "ask", question: "Which?" } : click("More"); };
      await runPdfTrial(page, origin, state, r, choose);
      expect(state.status).toBe("needs_input");
      state.question = undefined;
      state.answers.push({ question: "Which?", answer: "More" });
      state.status = "running";
      await quiet(runPdfTrial(page, origin, state, r, async (_p, turn) => { efforts.push(turn?.effort); throw new Error("enough"); }));
      expect(efforts.slice(0, 2)).toEqual(["medium", "medium"]);
    });
  }, 90000);

  it("sends the schema but no effort for the upload skill (AC12)", async () => {
    await withPage(async page => {
      const turns: TurnOptions[] = [];
      await quiet(runPdfTrial(page, origin, trialState(), run(), async (_p, turn) => { turns.push(turn!); return { action: "stop" }; }));
      expect(turns.length).toBeGreaterThan(0);
      expect(turns[0].effort).toBeUndefined();
      expect(turns[0].schema?.name).toBe("agent_action");
    });
  }, 60000);
});

describe("a strict part Azure refused is reported to the turn", () => {
  it("liveTurn calls onFallback with what was dropped, and only then", async () => {
    const usage = { promptTokens: 1, completionTokens: 1, totalTokens: 7 };
    const seen: string[][] = [];
    const turn: TurnOptions = { schema: actionJsonSchema(["click", "ask"]), onFallback: r => seen.push(r) };
    vi.mocked(llm).mockResolvedValueOnce({ content: '{"action":"stop"}', usage, strictFallback: ["schema:agent_action"] } as never);
    await productChooser(trialState())("p", turn);
    await productChooser(trialState())("p", turn);
    expect(seen).toEqual([["schema:agent_action"]]);
  });
});
