import type { Page } from "playwright";
import { actionTimeout, type AgentSkill, type AgentTask, type Ctx, type SkillHandler } from "../loop.js";
import { chooseOption, errorWords, fillFormHandler, keyOf, newFormState, signalTexts } from "./fillForm.js";
import { playbookRules, skillFor } from "../skills.js";
import { checkEvents, describeCheck, evaluateCheck, waitForChecks, type CheckResult, type SuccessCheck } from "../checks.js";
import type { PdfRun } from "../../stages/salesforcePdfTrial.js";
import { hasRunToken } from "../../text.js";

/**
 * The general skill: any goal on the start site. It is the fill-form skill (code-made values, guarded
 * submit, upload, settle, ask/pause/stuck) plus navigation, custom dropdowns, radio groups and uncheck.
 * What differs is the verdict. The model never decides it and no wording is guessed: a person approves
 * success checks before the run, and CODE evaluates every one when the agent says it is done (or a
 * submit already proves them). Playbook: skills/general/SKILL.md.
 */
export const NO_ANSWER = "No answer was given in time.";
const quickMs = 2500;
const wired = new WeakSet<Page>();
const clip = (s: string, n = 200) => s.replace(/\s+/g, " ").trim().slice(0, n);

export function generalHandler(page: Page, run: PdfRun, startUrl: string): SkillHandler<any> {
  const base = fillFormHandler(page, run, startUrl);
  const origin = new URL(startUrl).origin;
  const form = () => run.form ??= newFormState();
  const checks = (): readonly SuccessCheck[] => run.checks ?? [];
  // The submit's answer can arrive after the click returns: keep listening for the run, once per page.
  if (!wired.has(page)) {
    wired.add(page);
    page.on("response", r => {
      const f = run.form;
      if (f?.submits && r.request().method() !== "GET" && new URL(r.url()).origin === origin) f.httpStatus = Math.max(f.httpStatus, r.status());
    });
  }

  const submitNote = () => form().httpStatus ? " The submit answered HTTP " + form().httpStatus + "." : "";
  const unmetText = (results: CheckResult[]) => results.filter(r => !r.met).map(r => r.check + ": " + r.evidence).join(" ");
  const showing = async () => {
    const seen = (await signalTexts(page)).slice(0, 5).map(t => clip(t, 120)).join(" | ");
    const f = form();
    // Text that is new since the last submit, so a person can see what the site did say even if no check matched it.
    const fresh = f.submits ? (await page.locator("body").innerText().catch(() => "")).split("\n").map(l => clip(l, 100)).filter(l => l && !f.beforeBody.includes(l)).slice(0, 6).join(" | ") : "";
    return "The page showed: " + (seen || "no headings, alerts or status messages") + " at " + page.url() + "." + (fresh ? " New text after the submit: " + fresh + "." : "");
  };
  const fail = async (ctx: Ctx, results: CheckResult[], lead: string) => {
    ctx.state.checkResults = results;
    ctx.finish("failed", "no", "application", lead + " " + await showing() + submitNote());
  };
  const pass = async (ctx: Ctx, results: CheckResult[], extra: SuccessCheck[] = [], note = "", shown = results) => {
    ctx.state.checkResults = shown;
    const f = form();
    checks().forEach((c, i) => { if (results[i]?.met) extra.push(c); });
    for (const c of extra) for (const e of checkEvents(c)) await ctx.emit(e);
    ctx.state.actions.push("Checked the result.");
    ctx.finish("passed", "unverified", "application", (note || "All " + results.length + " checks passed.") + submitNote() + (f.submits ? "" : ""));
  };

  /** An error the site showed after the last submit: a failing status or a new alert with error words. Undefined when none. */
  const siteError = async () => {
    const f = form();
    if (f.httpStatus >= 400) return "The site answered the submit with HTTP " + f.httpStatus + ".";
    const error = (await signalTexts(page)).filter(t => !f.before.includes(t)).find(t => errorWords.test(t));
    return error ? "The site showed an error: " + clip(error, 300) : undefined;
  };

  /** The agent said it is done: every check gets a bounded wait, then code decides. */
  const finishDone = async (ctx: Ctx) => {
    const f = form();
    const results = await waitForChecks(page, checks(), f.tokens);
    if (results.every(r => r.met)) return pass(ctx, results);
    const error = await siteError();
    if (error) return fail(ctx, results, error);
    const stillThere = f.submitForm ? await f.submitForm.evaluate(el => el.isConnected).catch(() => false) : true;
    const changed = f.submits > 0 && (page.url() !== f.submitUrl || !stillThere);
    const shown = (await signalTexts(page)).find(t => !f.before.includes(t));
    // A check that names a run value, or an element that is there but shows something else, is contradicted: no question.
    const contradicted = results.some((r, i) => !r.met && (r.present || hasRunToken(JSON.stringify(checks()[i]))));
    if (changed && shown && !contradicted) {
      const question = 'The site now shows: "' + clip(shown) + '". Is this the result you expected?';
      run.confirm = { text: clip(shown), question };
      ctx.state.checkResults = results;
      ctx.state.question = { kind: "confirm", text: question, options: ["Yes", "No"] };
      ctx.state.status = "needs_input";
      ctx.state.detail = "";
      return;
    }
    return fail(ctx, results, "Not met: " + unmetText(results));
  };

  /** The person's answer to "Is this the result you expected?" (or no answer in time). Decided in code, before any model call. */
  const resolveConfirm = async (ctx: Ctx) => {
    const c = run.confirm!;
    const answer = ctx.state.answers.filter(a => a.question === c.question).at(-1)?.answer;
    if (answer === undefined) {
      ctx.state.question = { kind: "confirm", text: c.question, options: ["Yes", "No"] };
      ctx.state.status = "needs_input";
      return;
    }
    run.confirm = undefined;
    const results = ctx.state.checkResults;
    if (/^\s*yes\b/i.test(answer)) {
      const confirmed: SuccessCheck = { type: "text_visible", text: c.text.split(form().tokens.uid).join("{{uid}}") };
      ctx.state.confirmedText = c.text;
      const shown: CheckResult = { check: describeCheck(confirmed), met: true, evidence: 'You confirmed the site showed "' + c.text + '".' };
      await pass(ctx, results, [confirmed], "The site showed \"" + c.text + "\" and you confirmed it was the expected result.", [...results.filter(r => r.met), shown]);
      return;
    }
    await fail(ctx, results, answer === NO_ANSWER ? "Nobody confirmed the result in time. Not met: " + unmetText(results)
      : "You said this was not the expected result. Not met: " + unmetText(results));
  };

  /** A dropdown that is not a native <select>: open it, pick the option code chose by its exact name, check the control shows it. */
  const pickCustom = async (ctx: Ctx, role: string, name: string, target: ReturnType<Page["locator"]>) => {
    await target.click({ timeout: actionTimeout });
    const labels = (await page.locator('[role="option"]:visible').allInnerTexts()).map(t => clip(t, 100)).filter(Boolean);
    const option = chooseOption(labels.map(label => ({ value: label, label, disabled: false })), ctx.task.goal);
    if (!option) { ctx.didNotResolve('Opening "' + name + '" showed no options. Choose a different control.'); return false; }
    const item = page.getByRole("option", { name: option.label, exact: true });
    if (await item.count() !== 1) { ctx.didNotResolve('The option "' + option.label + '" is not unique in the list.'); return false; }
    await item.click({ timeout: actionTimeout });
    const shown = async () => clip(await target.innerText().catch(() => "") + " " + await target.inputValue().catch(() => ""), 300);
    for (let i = 0; i < 8 && !(await shown()).includes(option.label); i++) await page.waitForTimeout(150);
    if (!(await shown()).includes(option.label)) { ctx.didNotResolve('"' + name + '" does not show "' + option.label + '" after choosing it.'); return false; }
    await ctx.emit({ kind: "click", role, name });
    await ctx.emit({ kind: "click", role: "option", name: option.label });
    return true;
  };

  return {
    ...base,
    planRequired: false,
    stopMeansDone: () => form().submits > 0,
    limitMessage: "The run reached its turn limit before it could finish, so the success checks were not run.",

    async afterSnapshot(ctx) {
      const f = form();
      if (run.confirm) { await resolveConfirm(ctx); return true; }
      if (!f.submits || f.waited) return false;
      // Right after a submit: all checks holding proves the goal; an error fails it; anything else, the agent carries on.
      const end = Date.now() + quickMs;
      for (;;) {
        const results = await Promise.all(checks().map(c => evaluateCheck(page, c, f.tokens)));
        if (results.every(r => r.met)) { await pass(ctx, results); return true; }
        const error = await siteError();
        if (error) { await fail(ctx, results, error); return true; }
        if (Date.now() >= end) break;
        await page.waitForTimeout(250);
      }
      f.waited = true;
      return false;
    },

    prompt(ctx, files) {
      const parts = base.prompt(ctx, files);
      const playbook = skillFor("general");
      return {
        ...parts,
        locate: playbookRules(playbook, "Locate"), navigate: playbookRules(playbook, "Navigate"), act: playbookRules(playbook, "Act"),
        observed: [...parts.observed, "Success checks that code will run when you say done: " + JSON.stringify(checks().map(describeCheck))],
      };
    },

    async act(ctx, action, target, files) {
      const f = form();
      if (action.action === "done") { await finishDone(ctx); return "return"; }

      if (action.action === "navigate") {
        let dest: URL | undefined;
        try { dest = new URL(action.url, page.url()); } catch { /* reported below */ }
        if (!dest || dest.origin !== origin) { ctx.didNotResolve("That address is not on " + origin + ". Stay on the site."); return "continue"; }
        try { await page.goto(dest.href, { waitUntil: "domcontentloaded", timeout: 15_000 }); } catch { ctx.didNotResolve("The page " + dest.pathname + " did not open."); return "continue"; }
        await ctx.emit({ kind: "reopen", url: dest.href });
        ctx.state.actions.push("Went to " + dest.pathname + ".");
        return "continue";
      }

      const control = action as Extract<typeof action, { role: string }>;
      const key = control.role !== undefined ? keyOf(control.role, control.name) : "";
      const planned = f.plan.find(p => keyOf(p.role, p.name) === key);

      if (action.action === "uncheck") {
        if (!planned) { ctx.note('"' + control.name + '" is not in the plan. Send a plan that includes it first.'); return "continue"; }
        await target!.uncheck({ timeout: actionTimeout });
        await ctx.emit({ kind: "check", role: control.role, name: control.name, checked: false });
        if (!f.filled.includes(key)) f.filled.push(key);
        ctx.state.actions.push("Unticked " + control.name + ".");
        ctx.feedback = "Continue with the next planned field or step.";
        return "continue";
      }

      if (action.action === "select" && planned && planned.kind !== "select" && !f.filled.includes(key)) {
        if (!await pickCustom(ctx, control.role, control.name, target!)) return "continue";
        f.filled.push(key);
        ctx.state.actions.push("Chose an option in " + control.name + ".");
        ctx.feedback = "Continue with the next planned field or step.";
        return "continue";
      }

      const outcome = await base.act(ctx, action, target, files);
      // One radio chosen answers its whole group.
      if (action.action === "check" && planned?.kind === "radio" && planned.group && f.filled.includes(key)) {
        for (const p of f.plan) if (p.kind === "radio" && p.group === planned.group && !f.filled.includes(keyOf(p.role, p.name))) f.filled.push(keyOf(p.role, p.name));
      }
      return outcome;
    },

    report(verdict, saved, source, observed) {
      const report = base.report(verdict, saved, source, observed);
      return { ...report, expected: checks().map(describeCheck).join("; ") || report.expected };
    },
  };
}

/** The general skill for one run: its playbook and frontmatter, with the handler that backs it. */
export function generalSkill(page: Page, run: PdfRun, startUrl: string): AgentSkill {
  return { ...skillFor("general"), handler: generalHandler(page, run, startUrl) };
}

export function generalTask(run: PdfRun, startUrl: string): AgentTask {
  return {
    kind: "general", goal: run.task.goal, startUrl, scope: "task",
    get brief() { return { goal: run.task.goal, fileSupplied: !!run.file || !!run.form?.uploadedName }; },
    get turns() { return run.turns; },
    set turns(value: number) { run.turns = value; },
  };
}
