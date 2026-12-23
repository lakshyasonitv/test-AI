import type { Page } from "playwright";
import { z } from "zod";
import { llm } from "../llm/client.js";
import type { PdfTrialReport } from "../schema/pdfTrialReport.js";
import type { CheckResult, SuccessCheck } from "../agent/checks.js";
import type { ExploreSummary } from "../explore/map.js";
import { PURCHASE_OPTIONS, purchaseGuard, purchaseQuestion } from "../agent/purchaseGuard.js";

export const storeUrl = "https://testbench-store.invalid/";
export const storeHtml = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Testbench store</title>
<style>body{font:20px system-ui;background:#f4f6f8;color:#182d43;padding:4rem}main{background:white;padding:2rem;max-width:36rem}button{font:inherit;padding:.6rem;margin:.3rem;cursor:pointer}</style>
<main><h1>Store</h1><p>One notebook in your cart</p><a href="/help">Help</a> <button>View cart</button></main>
<script>
const main = document.querySelector('main');
const screens = [
  '<h1>Cart</h1><p>Notebook · $12.00</p><button>Continue to checkout</button>',
  '<h1>Checkout</h1><label>Coupon code <input></label><p>Total $12.00</p><button>Place test order</button>',
  '<h1>Order confirmed</h1><p>Order TB-101 · Total $12.00</p>'
];
main.addEventListener('click', event => {
  if (event.target.matches('button') && screens.length) main.innerHTML = screens.shift();
});
</script></html>`;

export function trialState() {
  return { status: "running", screens: [] as string[], actions: [] as string[],
    pending: [] as { title: string; screen: string; control: string }[], firstActionMs: null as number | null, tokens: 0, detail: "", report: undefined as PdfTrialReport | undefined,
    modelTurns: [] as {prompt: string; response?: unknown; strictFallback?: string[]}[],
    // Why the path this run took cannot be saved as a replayable test yet (empty = it can).
    replayGaps: [] as string[],
    // A question for the person (status "needs_input"): the agent's own, or "I'm stuck" (kind "stuck").
    question: undefined as { kind: "ask" | "stuck" | "confirm" | "purchase"; text: string; options: string[]; candidates?: { id: string; kind: "url" | "heading" | "element" | "text"; label: string }[]; evidence?: string[] } | undefined,
    // The person pressed Take control: the loop stops between actions and sets status "paused".
    pauseRequested: false,
    // The person handed control back: the next prompt says so, once.
    handedBack: false,
    // What the person answered, in order; every later prompt repeats them (the model keeps no memory).
    answers: [] as { question: string; answer: string; ticked?: string[]; directClick?: boolean; fieldCorrection?: boolean }[],
    pendingClickHint: undefined as string | undefined,
    pendingBottomScroll: false,
    pendingFieldCorrection: undefined as { label: string; value: string; byEmail?: true } | undefined,
    // Steps the agent planned for the goal (written by the loop), shown ticked in the Steps panel.
    goalSteps: undefined as { name: string; done: boolean }[] | undefined,
    // Set when the person chose to stop (or never answered a stuck run): the loop ends inconclusive with this.
    stopRun: "",
    // The host an admin marked "Test site: orders and payments here are not real" (purchaseGuard.ts), or "".
    testSiteHost: "",
    // Pages (origin + path) the person handed back from without signing in: not a sign-in wall for this run (agent/loop.ts).
    notSignIn: [] as string[],
    // Why a stuck run stopped, kept while the person decides (shown nowhere until the run ends).
    stuckReason: "",
    // A general run: the checks the agent proposed (waiting for a person to approve them), the approved list (frozen),
    // what code found for each after the run, and the page text a person confirmed as the expected result.
    proposedChecks: undefined as SuccessCheck[] | undefined,
    approvedChecks: [] as SuccessCheck[],
    checkResults: [] as CheckResult[],
    confirmedText: "",
    // What happened to an answer marked "Remember for this site".
    memoryNote: "",
    // AGENT_RUN_TALK: what the person told the agent mid-run (any time, not only when asked); every later prompt repeats the
    // last few. `at` is the action count when it was sent, so the run view can place it in the timeline.
    notes: [] as { text: string; at: number }[],
    // AGENT_RUN_TALK: the agent's own words about its last action (why it chose it, what it means to do next). Shown only;
    // nothing decides on it (the verdict is code's).
    intent: undefined as { action: string; why: string; next: string } | undefined,
    // AGENT_RUN_TALK: every "why", keyed by the action count when it was given (the action it explains is the next entry of
    // `actions`), so the timeline can show each step's reason after the run too. At most 200.
    intentLog: [] as { at: number; why: string }[],
    // An explore run: the small summary the 1-second poll carries (the map itself is on disk).
    explore: undefined as ExploreSummary | undefined };
}
export type TrialState = ReturnType<typeof trialState>;
const decision = z.object({ button: z.string().min(1), followups: z.array(z.object({
  role: z.enum(["textbox","button","checkbox","combobox","link"]), name: z.string().min(1),
})).max(5) });

export async function runStoreTrial(page: Page, state: TrialState, decide = async (prompt: string) => {
  const reply = await llm(prompt, { role: "main", stage: "live-discovery", json: true });
  state.tokens += reply.usage.totalTokens;
  return JSON.parse(reply.content);
}) {
  const started = Date.now();
  try {
    for (let i = 0; i <= 6; i++) {
      // Take control: stop between actions; hand back runs this loop again from the page as it is.
      if (state.pauseRequested) {
        state.pauseRequested = false;
        state.status = "paused";
        state.detail = "You are in control. Hand back when you are done.";
        return;
      }
      if (page.url() !== storeUrl) throw Error("Left the demo store.");
      const screen = await page.locator("body").ariaSnapshot();
      if (state.screens.includes(screen)) throw Error("The last action did not reveal a new screen.");
      state.screens.push(screen);
      if (await page.getByRole("heading",{name:"Order confirmed",exact:true}).isVisible()
        && await page.getByText("Order TB-101 · Total $12.00",{exact:true}).isVisible()) {
        state.status = "passed";
        return;
      }
      if (i === 6) throw Error("Step limit reached.");
      const next = decision.parse(await decide("Complete a sandbox checkout. Choose the next visible button by exact accessible name. " +
        "Queue optional features as separate test cases when first seen. Use only the exact role and name you observed. " +
        'Return JSON {"button":"name","followups":[{"role":"textbox","name":"accessible name"}]}. ' +
        "Previous actions: " + JSON.stringify(state.actions) + "\nCurrent accessibility tree:\n" + screen));
      for (const item of next.followups) {
        const control = page.getByRole(item.role,{name:item.name,exact:true});
        if (await control.count() === 1 && await control.isVisible() && !state.pending.some(p=>p.control===item.name && p.screen===screen)) {
          state.pending.push({title: `Test ${item.name} with a known input and expected result`, screen, control:item.name});
        }
      }
      const target = page.getByRole("button",{name:next.button,exact:true});
      if (await target.count() !== 1) throw Error("The selected button is missing or ambiguous.");
      // The demo store is a sandbox, so this passes; the same guard as every other way the agent acts (purchaseGuard.ts).
      const orders = await purchaseGuard(page.url(), target, next.button);
      if (orders) {
        state.question = { kind: "purchase", text: purchaseQuestion(orders.name, orders.kind), options: PURCHASE_OPTIONS };
        state.status = "needs_input";
        return;
      }
      await target.click({timeout:3000});
      state.firstActionMs ??= Date.now()-started;
      state.actions.push(next.button);
    }
  } catch (error) {
    state.status = "blocked";
    state.detail = error instanceof Error ? error.message : String(error);
  }
}
