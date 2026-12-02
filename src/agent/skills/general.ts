import type { Page } from "playwright";
import { actionTimeout, type AgentSkill, type AgentTask, type Ctx, type SkillHandler } from "../loop.js";
import { answersIn, askWhichOption, chooseOption, errorWords, fillFormHandler, keyOf, newFormState, signalTexts } from "./fillForm.js";
import { playbookRules, skillFor } from "../skills.js";
import { checkEvents, describeCheck, echoed, evaluateCheck, waitForChecks, type CheckResult, type SuccessCheck } from "../checks.js";
import { unsafeNamed } from "../guards.js";
import { completesOrder, isSandboxUrl, isTestSiteUrl, purchaseGuard } from "../purchaseGuard.js";
import { pickFromCustomDropdown, rolelessControls } from "../customDropdown.js";
import type { PdfRun } from "../../stages/salesforcePdfTrial.js";
import { hasRunToken, resolveRunTokens } from "../../text.js";

/**
 * The general skill: any goal on the start site. It is the fill-form skill (code-made values, guarded
 * submit, upload, settle, ask/pause/stuck) plus navigation, custom dropdowns, radio groups and uncheck.
 * What differs is the verdict. The model never decides it and no wording is guessed: a person approves
 * success checks before the run, and CODE evaluates every one. A pass needs (1) no error from the site,
 * (2) every check true, and (3) at least one check that was false before a click or submit the agent made
 * and true after it, so a page the agent merely opened, or text that was already there, proves nothing.
 * Playbook: skills/general/SKILL.md.
 */
const quickMs = 2500;
const wired = new WeakSet<Page>();
const clip = (s: string, n = 200) => s.replace(/\s+/g, " ").trim().slice(0, n);
const bodyLines = (body: string) => body.split("\n").map(l => clip(l, 100)).filter(l => l.length > 2);

export function generalHandler(page: Page, run: PdfRun, startUrl: string): SkillHandler<any> {
  const base = fillFormHandler(page, run, startUrl);
  const origin = new URL(startUrl).origin;
  const form = () => run.form ??= newFormState();
  /** Seen on the screen this turn: clickable text no role names (customDropdown.ts). */
  let roleless: string[] = [];
  /**
   * A form is not sent while a dropdown with no role is still untouched: code saw it on the screen, so the model is told to choose in
   * it first. Asked at most twice, so clickable text that is not a dropdown can never block a submit for good.
   */
  const dropdownsLeft = () => {
    const f = form();
    const left = roleless.filter(t => !f.filled.includes("pick|" + t));
    if (!left.length || f.filled.filter(k => k.startsWith("pickask|")).length >= 2) return "";
    f.filled.push("pickask|" + left.join(","));
    return "Before sending the form, choose a value in " + left.map(t => '"' + t + '"').join(", ") + " with pick.";
  };
  const checks = (): readonly SuccessCheck[] => run.checks ?? [];
  // The submit's own answer can arrive after the click returns: keep listening for the run, once per page.
  // Only the submit's page load, or a request to the submitted form's own address, counts. Background calls do not.
  if (!wired.has(page)) {
    wired.add(page);
    page.on("response", async r => {
      const f = run.form, t = run.track;
      if (!f?.submits || !t || new URL(r.url()).origin !== origin) return;
      const req = r.request();
      const path = new URL(r.url()).pathname;
      let own = req.isNavigationRequest() && r.frame() === page.mainFrame();
      if (!own && req.method() !== "GET") {
        const action = await f.submitForm?.evaluate(el => (el as HTMLFormElement).action || (el as HTMLButtonElement).form?.action || "").catch(() => "") ?? "";
        // The form's own address, or a script's request right after the click that is not a tracking call.
        own = (!!action && new URL(action).pathname === path)
          || (["xhr", "fetch"].includes(req.resourceType()) && Date.now() - (t.submittedAt ?? 0) < 5000 && !/analytics|track|telemetry|beacon|metric|collect|pixel|gtag|log/i.test(path));
      }
      if (own) t.status = { submit: f.submits, code: Math.max(t.status?.submit === f.submits ? t.status.code : 0, r.status()) };
    });
  }

  /** The HTTP status of the submit's own request (not background calls), or 0 when none was seen. */
  const submitStatus = () => run.track?.status?.submit === form().submits ? run.track.status.code : 0;
  const submitNote = () => submitStatus() ? " The submit answered HTTP " + submitStatus() + "." : "";
  const unmetText = (results: CheckResult[]) => results.filter(r => !r.met).map(r => r.check + ": " + r.evidence).join(" ");
  const snap = async () => ({ body: await page.locator("body").innerText().catch(() => ""), url: page.url(), signals: await signalTexts(page).catch(() => [] as string[]) });
  /** Text that is new since the agent's last click or submit. */
  const fresh = async () => {
    const before = run.track?.act?.body ?? form().beforeBody;
    return bodyLines(await page.locator("body").innerText().catch(() => "")).filter(l => !before.includes(l));
  };
  const showing = async () => {
    const seen = (await signalTexts(page)).slice(0, 5).map(t => clip(t, 120)).join(" | ");
    const lines = (await fresh()).slice(0, 6).join(" | ");
    return "The page showed: " + (seen || "no headings, alerts or status messages") + " at " + page.url() + "." + (lines ? " New text after the last click or submit: " + lines + "." : "");
  };
  const fail = async (ctx: Ctx, results: CheckResult[], lead: string) => {
    ctx.state.checkResults = results;
    ctx.finish("failed", "no", "application", lead + " " + await showing() + submitNote());
  };
  const pass = async (ctx: Ctx, results: CheckResult[], extra: SuccessCheck[] = [], note = "", shown = results) => {
    ctx.state.checkResults = shown;
    const heldNames = new Map<SuccessCheck, string | undefined>();
    checks().forEach((c, i) => { if (results[i]?.met) { extra.push(c); heldNames.set(c, results[i].matched); } });
    for (const c of extra) for (const e of checkEvents(c, heldNames.get(c))) await ctx.emit(e);
    ctx.state.actions.push("Checked the result.");
    ctx.finish("passed", "unverified", "application", (note || "All " + results.length + " checks passed.") + submitNote());
  };

  /**
   * Reads every check and updates which ones the agent's own click or submit turned from false to true.
   * A page reached by the model's navigate, or text that only echoes what was typed, never counts.
   * `advance`: this is the turn's snapshot (the "before" for the next action); false: a re-read in the same turn.
   */
  const track = async (ctx: Ctx, results?: CheckResult[], advance = false) => {
    const now = results ?? await Promise.all(checks().map(c => evaluateCheck(page, c, form().tokens)));
    const t = run.track ??= { prev: checks().map(() => false), proof: checks().map(() => false), count: 0, ...await snap() };
    const actions = ctx.state.actions;
    const last = actions.at(-1) ?? "";
    const newAction = actions.length > t.count;
    if (advance) t.count = actions.length;
    const acted = newAction && /^(Clicked|Submitted|Searched) /.test(last);
    const navigated = newAction && /^Went to /.test(last);
    if (acted && advance) { t.act = { body: t.body, url: t.url, signals: t.signals }; t.navigated = false; }
    // A page the agent opened itself is not the result of its earlier click: that click no longer counts.
    if (navigated) { t.act = undefined; t.navigated = true; }
    for (let i = 0; i < now.length; i++) {
      if (!now[i].met || navigated) t.proof[i] = false;
      else if (!t.prev[i] && (acted || (!advance && !!t.act)) && !await echoed(page, checks()[i], form().tokens)) t.proof[i] = true;
    }
    if (advance) { t.prev = now.map(r => r.met); Object.assign(t, await snap()); }
    return now;
  };
  const proven = () => !!run.track?.proof.some(Boolean);

  /** An error the site showed after the agent's last click or submit: a failing status of the submit itself or a new alert with error words. */
  const siteError = async () => {
    const f = form();
    if (submitStatus() >= 400) return "The site answered the submit with HTTP " + submitStatus() + ".";
    const before = run.track?.act?.signals ?? f.before;
    const error = (await signalTexts(page)).filter(t => !before.includes(t)).find(t => errorWords.test(t));
    return error ? "The site showed an error: " + clip(error, 300) : undefined;
  };

  /** The browser was sent to another site with no sign-in wall in sight: that is a failure with evidence, unless the checks hold. */
  const offSite = async (ctx: Ctx) => {
    if (ctx.state.handedBack || !checks().length || new URL(page.url()).origin === origin || await ctx.signInWall()) return false;
    const results = await track(ctx, await waitForChecks(page, checks(), form().tokens), false);
    if (results.every(r => r.met)) return false;
    const at = new URL(page.url());
    await fail(ctx, results, "The site sent the browser to " + at.origin + at.pathname + ", which is not on " + origin + ". Not met: " + unmetText(results));
    return true;
  };

  /** The agent said it is done: every check gets a bounded wait, then code decides. Errors come first. */
  const finishDone = async (ctx: Ctx) => {
    const f = form();
    const results = await track(ctx, await waitForChecks(page, checks(), f.tokens), false);
    // A sign-in wall is never a failed check: the run needs a person, and keeps what it did so far.
    if (!results.every(r => r.met) && await ctx.signedOut()) { ctx.needSignIn(); return; }
    const error = await siteError();
    if (error) return fail(ctx, results, error);
    if (results.every(r => r.met)) {
      if (proven()) return pass(ctx, results);
      return fail(ctx, results, "The checks hold, but none of them became true after a click or submit the agent made (it opened the page directly, or they were already true), so nothing was proven.");
    }
    const t = run.track;
    // The agent opened this page itself after its last click, so neither code nor a person can call it that click's result.
    if (t?.navigated) {
      ctx.state.checkResults = results;
      return ctx.finish("inconclusive", "unverified", "runner", "The agent opened this page directly after its last click, so the result of its actions cannot be checked. Not met: " + unmetText(results));
    }
    const lines = await fresh();
    // Any new error text, even in a plain paragraph, is a failure and is never put to the person as a result.
    const bad = lines.find(l => errorWords.test(l));
    if (bad) return fail(ctx, results, "The site showed an error: " + clip(bad, 300));
    const stillThere = f.submitForm ? await f.submitForm.evaluate(el => el.isConnected).catch(() => false) : true;
    const changed = !!t?.act && (page.url() !== t.act.url || (f.submits > 0 && !stillThere) || lines.length > 0);
    const shown = (await signalTexts(page)).find(x => !(t?.act?.signals ?? f.before).includes(x)) ?? lines[0];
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

  /** The person's answer to "Is this the result you expected?". Decided in code, before any model call. */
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
      const unmet = unmetText(results);
      await pass(ctx, results, [confirmed], 'You confirmed this result: the site showed "' + c.text + '".' + (unmet ? " Checks that did not hold: " + unmet : ""), [...results, shown]);
      return;
    }
    await fail(ctx, results, "You said this was not the expected result. Not met: " + unmetText(results));
  };

  /** A dropdown that is not a native <select>: open it, pick the option code chose by its exact name, check the control shows it. */
  const pickCustom = async (ctx: Ctx, role: string, name: string, target: ReturnType<Page["locator"]>) => {
    if (unsafeNamed(name)) { ctx.note('Skipped "' + name + '" because its name suggests it changes data. Choose a different control.'); return false; }
    // Opening a list is a click on the control, and choosing from it a click on an option: both get the guard, from the page's own names.
    const opener = await purchaseGuard(page.url(), target, name, false, ctx.state.testSiteHost);
    if (opener) { ctx.purchase(opener); return "purchase" as const; }
    await target.click({ timeout: actionTimeout });
    const labels = (await page.locator('[role="option"]:visible').allInnerTexts()).map(t => clip(t, 100)).filter(l => l && !unsafeNamed(l));
    const pick = chooseOption(labels.map(label => ({ value: label, label, disabled: false })), ctx.task.goal, answersIn(ctx), name);
    if (pick.ask?.length) { askWhichOption(ctx, name, pick.ask); return "asked" as const; }
    const option = pick.option;
    if (!option) { ctx.didNotResolve('Opening "' + name + '" showed no safe options. Choose a different control.'); return false; }
    const item = page.getByRole("option", { name: option.label, exact: true });
    if (await item.count() !== 1) { ctx.didNotResolve('The option "' + option.label + '" is not unique in the list.'); return false; }
    const chosen = await purchaseGuard(page.url(), item, "", false, ctx.state.testSiteHost);
    if (chosen) { ctx.purchase(chosen); return "purchase" as const; }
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
    async guardClick(ctx, target) { return await base.guardClick!(ctx, target) || dropdownsLeft(); },
    offSite,
    async observe(ctx) { roleless = await rolelessControls(page); return base.observe(ctx); },
    planRequired: false,
    stopMeansDone: () => form().submits > 0,
    limitMessage: "The run reached its turn limit before it could finish, so the success checks were not run.",

    async afterSnapshot(ctx) {
      const f = form();
      if (run.confirm) { await resolveConfirm(ctx); return true; }
      let results = await track(ctx, undefined, true);
      if (!f.submits || f.waited) return false;
      // Right after a submit: an error fails it; every check true after the agent's own action proves it; otherwise the agent carries on.
      const end = Date.now() + quickMs;
      for (;;) {
        const error = await siteError();
        if (error) { await fail(ctx, results, error); return true; }
        if (results.every(r => r.met) && proven()) { await pass(ctx, results); return true; }
        if (Date.now() >= end) break;
        await page.waitForTimeout(250);
        results = await track(ctx, undefined, false);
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
        observed: [...parts.observed, ...(roleless.length ? ["Clickable text with no role, probably dropdowns (open one with pick and its exact text): " + JSON.stringify(roleless)] : []), "Success checks that code will run when you say done: " + JSON.stringify(checks().map(describeCheck))],
      };
    },

    async act(ctx, action, target, files) {
      const f = form();
      if (action.action === "done") { await finishDone(ctx); return "return"; }

      if (action.action === "navigate") {
        let dest: URL | undefined;
        try { dest = new URL(action.url, page.url()); } catch { /* reported below */ }
        if (!dest || dest.origin !== origin) { ctx.didNotResolve("That address is not on " + origin + ". Stay on the site."); return "continue"; }
        // Opening an address that completes an order is a real order too, however the model got there.
        if (!isSandboxUrl(page.url()) && !isTestSiteUrl(dest.href, ctx.state.testSiteHost) && completesOrder(dest.href)) { ctx.purchase({ name: dest.pathname, kind: "link" }); return "return"; }
        let words = dest.pathname + dest.search;
        try { words = decodeURIComponent(words); } catch { /* keep it raw */ }
        if (unsafeNamed(words.replace(/[-_/.=&?+]+/g, " "))) { ctx.note("Skipped " + dest.pathname + " because it looks like it signs out or changes data. Reach pages by clicking."); return "continue"; }
        // The model may not open the very page a success check is waiting for: that must come from a click or submit.
        if (checks().some(c => c.type === "url_contains" && dest.href.includes(resolveRunTokens(c.value, f.tokens)))) {
          ctx.note("That address is what a success check looks for. Reach it by clicking or submitting, not by opening it.");
          return "continue";
        }
        try { await page.goto(dest.href, { waitUntil: "domcontentloaded", timeout: 15_000 }); } catch { ctx.didNotResolve("The page " + dest.pathname + " did not open."); return "continue"; }
        await ctx.emit({ kind: "reopen", url: dest.href });
        ctx.state.actions.push("Went to " + dest.pathname + ".");
        return "continue";
      }

      if (action.action === "pick") {
        const done = "pick|" + action.label;
        if (f.filled.includes(done)) { ctx.note('"' + action.label + '" is already chosen.'); return "continue"; }
        const result = await pickFromCustomDropdown(page, action.label, opts => chooseOption(opts, ctx.task.goal, answersIn(ctx), action.label), ctx.state.testSiteHost);
        if (!result.ok && result.purchase) { ctx.purchase(result.purchase); return "return"; }
        if (!result.ok && result.ask) { askWhichOption(ctx, action.label, result.ask); return "return"; }
        if (!result.ok) { ctx.didNotResolve(result.why); return "continue"; }
        f.filled.push(done, "pick|" + result.option, "pick|" + result.control);
        await ctx.emit({ kind: "pick", control: result.control, option: result.option, controlCss: result.controlCss, optionCss: result.optionCss, shownCss: result.shownCss });
        ctx.state.actions.push("Chose " + result.option + " in " + result.control + ".");
        ctx.feedback = "Continue with the next planned field or step.";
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
        const picked = await pickCustom(ctx, control.role, control.name, target!);
        if (picked === "asked" || picked === "purchase") return "return";
        if (!picked) return "continue";
        f.filled.push(key);
        ctx.state.actions.push("Chose an option in " + control.name + ".");
        ctx.feedback = "Continue with the next planned field or step.";
        return "continue";
      }

      if (action.action === "submit") {
        const left = dropdownsLeft();
        if (left) { ctx.note(left); return "continue"; }
      }
      if (action.action === "submit" && run.track) run.track.submittedAt = Date.now();
      const submitsBefore = f.submits;
      const outcome = await base.act(ctx, action, target, files);
      // The form-fill hint says "everything is filled, submit" but cannot see the dropdowns no role names: say so, or the model replans in circles.
      const left = roleless.filter(t => !f.filled.includes("pick|" + t));
      if (left.length && ctx.feedback.includes("Every planned field is filled")) ctx.feedback = "Every planned field is filled. These dropdowns still need a choice: use pick with the exact text " + JSON.stringify(left) + ".";
      // The model does not see the verdict, so it must be told a submit went through, or it submits again.
      if (action.action === "submit" && f.submits > submitsBefore) ctx.feedback = "The form was submitted. If the goal is finished, choose done now and code will run the success checks. Do not submit again.";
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
