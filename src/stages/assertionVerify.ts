/**
 * ASSERTION_LIVE_VERIFY_ENABLED (A4, docs/phases/PLAN_ANY_SITE_AUTOMATION.md): every check a compiled
 * case makes is tried against the REAL page before the case is accepted.
 *
 * WHY. Forensics on 41 failed AI cases (2026-12-03) found 9 were "invented expectations": an assert for
 * a heading, message or URL the page never shows. Grounding checks targets on the page BEFORE an
 * action; it cannot know what appears AFTER it. `groundTerminalTextAssertion` closed that for one shape
 * only (the LAST step, pure text). This closes it for every assert step, whatever its kind.
 *
 * HOW. For each assert, the case's own steps before it are walked live (`snapshotAfter`, the same
 * cached walk every other live check uses), and a pure judge reads the result: the URL, the title,
 * the page text and the elements the live page really has. No model is asked anything; the judge
 * checks structure (a URL string, a title string, an element's role and name, the page text), never
 * the model's own prose (CLAUDE.md's central rule).
 *
 *  - holds            -> kept as written.
 *  - near miss        -> a text the page shows with other case or punctuation: the page's own spelling.
 *  - absent           -> walked once more, waiting for the text (a server's answer draws late). Still
 *                        absent -> removed, and recorded in `meta.assertionsDropped`. When that leaves
 *                        the case with no final check, it is truncated (kind "assertion-unverified"),
 *                        which reports as incomplete, never as passed.
 *  - unchecked        -> left exactly as written: what the walk cannot judge (a hidden/disabled state,
 *                        a run-token value, a css-only target, a new tab's URL).
 *
 * Best-effort: a walk that fails, or a budget that runs out, leaves the remaining checks as written.
 * Off (the default), toIR never calls this and every IR is exactly as before.
 */
import type { AppModel } from "../schema/appModel.js";
import type { IR, Step } from "../schema/ir.js";
import type { Credentials, CredentialPolicy } from "./credentials.js";
import { findVerbatim, snapshotAfter, type ReplayOptions, type ReplayResult } from "./liveExtend.js";
import { hasRunToken } from "../text.js";

export function assertionLiveVerifyEnabled(): boolean {
  return process.env.ASSERTION_LIVE_VERIFY_ENABLED === "true";
}

/** Live walks one case may spend on this (default 4). Each is a real Chromium walk of the prefix. */
function maxWalks(): number {
  const n = Number(process.env.ASSERTION_VERIFY_MAX_WALKS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 4;
}
/** Wall-clock budget per case (default 120 s); past it, the remaining checks stay as written. */
function budgetMs(): number {
  const n = Number(process.env.ASSERTION_VERIFY_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 120_000;
}

/** What a walk read, as the judge needs it. */
export interface LiveFacts {
  url: string;
  title?: string;
  /** textContent (what toHaveText reads) and rendered text; either may be empty. */
  textRaw: string;
  text: string;
  /** Role and accessible name of every element the live capture modelled. */
  elements: { role: string; name: string }[];
}

export type Verdict =
  | { kind: "holds" }
  | { kind: "unchecked"; why: string }
  | { kind: "corrected"; text: string }
  | { kind: "absent"; expected: string };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const tokenish = (s?: string) => !!s && (hasRunToken(s) || s.includes("${env:") || /\{\{[^}]+\}\}/.test(s));

function textShown(facts: LiveFacts, s: string): boolean {
  return facts.textRaw.includes(s) || facts.text.includes(s);
}

function elementNamed(facts: LiveFacts, name: string, role?: string): boolean {
  const n = norm(name);
  return facts.elements.some((e) => norm(e.name) === n && (!role || e.role.toLowerCase() === role.toLowerCase()));
}

/**
 * Judge one assert step against what the live page showed. Pure, exported for tests.
 * `allowCorrection` is false when the flow types a run-token value: the walk's record names are not
 * the run's, so a line read here may carry a name the run will never show (same rule as the terminal
 * text check in liveExtend).
 */
export function judgeAssertion(step: Step, facts: LiveFacts, allowCorrection = true): Verdict {
  const t = step.target ?? {};
  const a = step.assertion;
  if (!a) return { kind: "unchecked", why: "no assertion kind" };
  // What the walk cannot see: a hover/click the step does first, and text inside an iframe.
  if (step.preAction) return { kind: "unchecked", why: "the step does a pre-action first" };
  if (t.frame) return { kind: "unchecked", why: "the target is inside an iframe" };
  const v = judgeCore(step, facts, allowCorrection);
  // A read cut at the cap cannot prove a text is absent (script/style text fills it fast).
  if (v.kind === "absent" && a !== "url_contains" && !a.startsWith("title") && factsTruncated(facts)) {
    return { kind: "unchecked", why: "the page text read was truncated at the cap" };
  }
  return v;
}

/** liveExtend's page-text cap (capturePageText / capturePageTextContent): 8000 chars. */
export const PAGE_TEXT_CAP = 8000;
/** True when either text read is at or near the cap, so its silence proves nothing. Pure. */
export function factsTruncated(facts: Pick<LiveFacts, "textRaw" | "text">): boolean {
  // cutAtBoundary (text.ts) can cut well below the cap at a word boundary, then appends this
  // marker: a short read that ends in it is still a truncated one.
  const cut = /\(\d+ more chars omitted\)\s*$/;
  return facts.textRaw.length >= PAGE_TEXT_CAP - 10 || facts.text.length >= PAGE_TEXT_CAP - 10
    || cut.test(facts.textRaw) || cut.test(facts.text);
}

function judgeCore(step: Step, facts: LiveFacts, allowCorrection: boolean): Verdict {
  const t = step.target ?? {};
  const a = step.assertion!;
  if (tokenish(step.value) || tokenish(t.text) || tokenish(t.name) || tokenish(t.url)) {
    return { kind: "unchecked", why: "a run-token or env value" };
  }
  if (a === "hidden" || a === "opens_url_contains") return { kind: "unchecked", why: `${a} is not read from one page` };

  if (a === "url_contains") {
    const v = step.value ?? t.url ?? "";
    if (!v) return { kind: "unchecked", why: "no URL to compare" };
    let decoded = facts.url;
    try { decoded = decodeURIComponent(facts.url); } catch { /* keep raw */ }
    return facts.url.includes(v) || decoded.includes(v) ? { kind: "holds" } : { kind: "absent", expected: v };
  }
  if (a === "title_contains" || a === "title_equals") {
    if (facts.title === undefined) return { kind: "unchecked", why: "this walk did not read the title" };
    const v = step.value ?? "";
    if (!v) return { kind: "unchecked", why: "no title to compare" };
    const ok = a === "title_equals" ? facts.title.trim() === v.trim() : facts.title.includes(v);
    return ok ? { kind: "holds" } : { kind: "absent", expected: v };
  }

  // Element and text checks. A Salesforce field, a css or testId target is resolved by the spec in
  // ways a page model cannot restate: left as written.
  if (t.field) return { kind: "unchecked", why: "a record field" };
  const label = t.name ?? t.text;
  if (!label) return { kind: "unchecked", why: "a css-only or testId target" };

  // The target itself: an element with that role and name, or (for a name the model did not capture,
  // a heading or a plain line) the same words shown on the page.
  const targetThere = (t.role && t.name ? elementNamed(facts, t.name, t.role) : false)
    || elementNamed(facts, label) || textShown(facts, label);

  const pureText = !!t.text && !t.role && !t.name;
  if (!targetThere) {
    if (pureText && allowCorrection && (a === "visible" || a === "text_contains" || a === "text_equals")) {
      const own = findVerbatim(facts.textRaw || facts.text, label);
      if (own !== null && own !== label) return { kind: "corrected", text: own };
      if (own === label) return { kind: "holds" };
    }
    return { kind: "absent", expected: label };
  }

  if (a === "text_contains" || a === "text_equals") {
    const v = step.value;
    if (v === undefined || v === "" || v === label) return { kind: "holds" };
    if (textShown(facts, v)) return { kind: "holds" };
    if (allowCorrection && pureText) {
      const own = findVerbatim(facts.textRaw || facts.text, v);
      if (own !== null && own !== v) return { kind: "corrected", text: own };
    }
    return { kind: "absent", expected: v };
  }
  // visible / enabled / disabled: the element is there; its state is the spec's to check.
  return { kind: "holds" };
}

function factsOf(r: ReplayResult): LiveFacts {
  return {
    url: r.reachedUrl ?? "",
    title: r.title,
    textRaw: r.pageTextRaw ?? "",
    text: r.pageText ?? "",
    elements: (r.pageModel?.elements ?? []).map((e) => ({ role: String(e.role ?? ""), name: String(e.name ?? "") })),
  };
}

/** The walk an assert at `i` is judged after: the steps before the run of asserts it belongs to, so
 *  consecutive asserts share one walk, and a single final assert shares the terminal text check's. */
export function walkEndFor(steps: Step[], i: number): number {
  let start = i;
  while (start > 0 && steps[start - 1].action === "assert") start--;
  return start;
}

export interface VerifyOutcome {
  ir: IR;
  kept: number;
  corrected: number;
  dropped: { stepId: string; assertion: string; expected: string }[];
  unchecked: number;
}

export async function verifyAssertionsLive(
  ir: IR, model: AppModel, creds?: Credentials, policy: CredentialPolicy = "full",
  /** The options the terminal text check walked with, so the final walk is the same cached one. */
  replayOptions: ReplayOptions = {},
  /** Tests inject a walker; production uses the cached live walk. */
  walk: (prefix: Step[], options: ReplayOptions) => Promise<ReplayResult> =
    (prefix, options) => snapshotAfter(model, prefix, creds, policy, options),
): Promise<VerifyOutcome> {
  const started = Date.now();
  const walks = new Map<number, LiveFacts | null>();
  let walksUsed = 0;
  const outcome: VerifyOutcome = { ir, kept: 0, corrected: 0, dropped: [], unchecked: 0 };
  const steps: (Step | null)[] = [...ir.steps];
  const tokenFlow = ir.steps.some((s) => hasRunToken(s.value));

  const read = async (end: number, waitForText?: string): Promise<LiveFacts | null> => {
    if (!waitForText && walks.has(end)) return walks.get(end)!;
    if (walksUsed >= maxWalks() || Date.now() - started > budgetMs()) return null;
    walksUsed++;
    try {
      const r = await walk(ir.steps.slice(0, end), waitForText ? { ...replayOptions, waitForText } : replayOptions);
      const f = factsOf(r);
      if (!waitForText) walks.set(end, f);
      return f;
    } catch (err: any) {
      console.log(`[assertVerify] walk to step ${end} failed, leaving its checks as written: ${err?.message ?? err}`);
      if (!waitForText) walks.set(end, null);
      return null;
    }
  };

  for (let i = 0; i < ir.steps.length; i++) {
    const step = ir.steps[i];
    if (step.action !== "assert") continue;
    const end = walkEndFor(ir.steps, i);
    // Nothing to walk before it (or only navigation to where discovery already looked): grounding
    // already judged it against the discovered page.
    if (end === 0) { outcome.unchecked++; continue; }
    const facts = await read(end);
    if (!facts) { outcome.unchecked++; continue; }
    let verdict = judgeAssertion(step, facts, !tokenFlow);
    if (verdict.kind === "absent" && step.assertion !== "url_contains" && !step.assertion?.startsWith("title")) {
      const again = await read(end, verdict.expected);
      if (again) verdict = judgeAssertion(step, again, !tokenFlow);
    }
    switch (verdict.kind) {
      case "holds": outcome.kept++; break;
      case "unchecked": outcome.unchecked++; break;
      case "corrected": {
        outcome.corrected++;
        const t = step.target ?? {};
        const onValue = step.value !== undefined && step.value !== t.text && (step.assertion === "text_contains" || step.assertion === "text_equals");
        steps[i] = onValue
          ? { ...step, value: verdict.text }
          : { ...step, target: { ...t, text: verdict.text }, ...(step.value !== undefined ? { value: verdict.text } : {}) };
        console.log(`[assertVerify] step ${step.id}: the page spells it "${verdict.text}"`);
        break;
      }
      case "absent":
        outcome.dropped.push({ stepId: step.id, assertion: step.assertion ?? "", expected: verdict.expected });
        steps[i] = null;
        console.log(`[assertVerify] step ${step.id}: the page never showed "${verdict.expected}" (${step.assertion}) — removed`);
        break;
    }
  }

  if (!outcome.dropped.length && !outcome.corrected) return outcome;
  const kept = steps.filter((s): s is Step => s !== null);
  if (!kept.length) return { ...outcome, ir }; // never ship an empty IR; leave it to the other guards
  const meta = { ...ir.meta, ...(outcome.dropped.length ? { assertionsDropped: [...(ir.meta.assertionsDropped ?? []), ...outcome.dropped] } : {}) };
  const lastIsAssert = kept[kept.length - 1].action === "assert";
  if (outcome.dropped.length && !lastIsAssert) {
    const list = outcome.dropped.map((d) => `"${d.expected}"`).join(", ");
    Object.assign(meta, {
      truncated: true,
      truncationKind: "assertion-unverified",
      truncationNote: `The page never showed ${list} when these steps were run live, so ${outcome.dropped.length === 1 ? "that check was" : "those checks were"} removed and this case has no final check left.`,
      hasTerminalAssertion: false,
    });
  }
  outcome.ir = { ...ir, meta, steps: kept };
  return outcome;
}
