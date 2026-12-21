import type { Locator, Page } from "playwright";
import { actionTimeout, type AgentSkill, type AgentTask, type Ctx, type SkillHandler } from "../loop.js";
import { answersIn, askWhichOption, chooseOption, errorWords, fillFormHandler, keyOf, newFormState, signalTexts } from "./fillForm.js";
import { playbookRules, skillFor } from "../skills.js";
import { bodyLines, checkEvents, clip, describeCheck, echoed, errorTexts, evaluateCheck, heldIn, movedOn, resultCandidates, waitForChecks, type CheckOffer, type ResultCandidate, type CheckResult, type SuccessCheck } from "../checks.js";
import { goalNameRefused, StuckError, unsafeNamed } from "../guards.js";
import { completesOrder, isSandboxUrl, isTestSiteUrl, purchaseGuard } from "../purchaseGuard.js";
import { goalClicks, verifyCalendarReminder } from "../../llm/agentFlags.js";
import { pickFromCustomDropdown, rolelessControls } from "../customDropdown.js";
import { entryRecordSelector, inlineEditor, quotedLiteral } from "../recordCheck.js";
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

export function generalHandler(page: Page, run: PdfRun, startUrl: string): SkillHandler<any> {
  const inlineEnabled = verifyCalendarReminder();
  /** The text the inline editor's input must hold: the goal's one quoted literal, else the person's answer to the question asked for that input. */
  let editorField = "";
  // A quoted literal that is a visible link, button, tab or heading name on the page is navigation ("Open "Tasks""), not the entry text.
  const expectedEntry = async (ctx: Ctx) => {
    const quoted = quotedLiteral(run.task.goal);
    const named = quoted ? await ["link", "button", "tab", "heading"].map(r => page.getByRole(r as "link", { name: quoted, exact: true }))
      .reduce((a, b) => a.or(b)).count() > 0 : false;
    return (named ? undefined : quoted) ?? [...ctx.state.answers].reverse().find(a => a.question === 'What should I type in "' + editorField + '"?')?.answer.trim();
  };
  const base = fillFormHandler(page, run, startUrl, inlineEnabled ? async (ctx, target, name) => {
    const editor = await inlineEditor(page, target);
    if (!editor || await target.and(editor.field).count() !== 1) return undefined;
    editorField = name;
    return await expectedEntry(ctx) || null;
  } : undefined);
  const origin = new URL(startUrl).origin;
  const form = () => run.form ??= newFormState();
  /** Seen on the screen this turn: clickable text no role names (customDropdown.ts). */
  let roleless: string[] = [];
  /**
   * A form is not sent while a dropdown with no role is still untouched: code saw it on the screen, so the model is told to choose in
   * it first. Asked at most twice, so clickable text that is not a dropdown can never block a submit for good.
   */
  /** Roleless texts not yet chosen: neither picked by label nor the text of a chosen option (a chosen option replaces its placeholder). */
  const pending = () => {
    const done = form().filled.filter(k => k.startsWith("pick|")).map(k => k.slice(5).trim().toLowerCase());
    return roleless.filter(t => !done.includes(t.trim().toLowerCase()));
  };
  const dropdownsLeft = () => {
    const f = form();
    const left = pending();
    if (!left.length || f.filled.filter(k => k.startsWith("pickask|")).length >= 2) return "";
    f.filled.push("pickask|" + left.join(","));
    return "Before sending the form, choose a value in " + left.map(t => '"' + t + '"').join(", ") + " with pick.";
  };
  /** After a submit went through, a control that dismisses the site's confirmation (a dialog's Close) is refused, at most twice, so a goal that needs it is not blocked for good. */
  const keepOpen = async (_ctx: Ctx, target: Locator) => {
    const f = form();
    if (!f.submits || f.filled.filter(k => k === "closeask|").length >= 2) return "";
    const name = await target.evaluate(el => (el.getAttribute("aria-label") || (el as HTMLInputElement).value || el.textContent || "").trim());
    if (!/^(close|dismiss|ok|okay|×|x|done|got it)$/i.test(name)) return "";
    f.filled.push("closeask|");
    return "The form was submitted and the site's confirmation is showing. Do not close it: choose done now so code can check it.";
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
  const snap = async () => ({
    body: await page.locator("body").innerText().catch(() => ""), url: page.url(), signals: await signalTexts(page).catch(() => [] as string[]),
    aria: await page.locator("body").ariaSnapshot().catch(() => ""), errs: await errorTexts(page),
  });
  /** Text that is new since the agent's last click or submit. */
  const fresh = async () => {
    const before = run.track?.act?.body ?? (form().beforeBody || run.track?.first.body) ?? "";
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
    if (!run.track) { const first = await snap(); run.track = { prev: checks().map(() => false), proof: checks().map(() => false), count: 0, ...first, first: { url: first.url, body: first.body, aria: first.aria, errs: first.errs } }; }
    const t = run.track;
    const actions = ctx.state.actions;
    const last = actions.at(-1) ?? "";
    const newAction = actions.length > t.count;
    if (advance) t.count = actions.length;
    const acted = newAction && /^(Clicked|Submitted|Searched) /.test(last);
    const navigated = newAction && /^Went to /.test(last);
    // The control's name comes from the loop's own action line, never from the model's words.
    if (acted && advance) { t.act = { body: t.body, url: t.url, signals: t.signals, aria: t.aria, errs: t.errs, clicked: /^Submitted the form using (.*)\.$/.exec(last)?.[1] ?? /^(?:Clicked|Searched using) (.*)$/.exec(last)?.[1], filter: /^Searched /.test(last) }; t.navigated = false; }
    // A fill, choice or tick made after that action, in a search box or in a field outside any form, changes a filter the same way a search does: no control is meant to disappear.
    else if (advance && newAction && t.act && !t.act.filter) {
      const field = /^(?:Filled|Chose an option in|Ticked) (.*)\.$/.exec(last)?.[1];
      const planned = field === undefined ? undefined : form().plan.find(p => p.name === field);
      const origin = [...actions].reverse().find(a => /^(Clicked|Submitted|Searched) /.test(a)) ?? "";
      // Not after a form was sent: its fields are not a filter, and "the button is still there" must keep meaning something.
      if (planned && !/^Submitted the form using /.test(origin) && (planned.facts.searchBox || !planned.facts.inForm)) t.act.filter = true;
    }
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

  const verifyReminder = async (ctx: Ctx, saved: NonNullable<ReturnType<typeof form>["reminderSave"]>, initial: CheckResult[]) => {
    const end = Date.now() + 10_000;
    let results = initial;
    let found = false;
    for (;;) {
      const error = await siteError();
      if (error) return fail(ctx, results, error);
      found = await saved.field.count() === 0 && await page.locator(saved.css).count() === 1;
      if (found && results.every(r => r.met)) {
        await ctx.emit({ kind: "verified_css_count", css: saved.css, count: 1 });
        return pass(ctx, results, [], `The list shows the new entry "${saved.title}".`, [
          ...results, { check: "The exact text appears once in the list", met: true, evidence: "The entry appeared after Save." },
        ]);
      }
      if (Date.now() >= end) break;
      await page.waitForTimeout(250);
      results = await track(ctx, undefined, false);
    }
    ctx.state.checkResults = results;
    const detail = found ? "The list shows the entry, but an approved check did not pass."
      : `Save was clicked. I could not verify a new entry titled "${saved.title}".`;
    ctx.finish("inconclusive", "unverified", "runner", [detail, unmetText(results)].filter(Boolean).join(" "));
  };

  /** An error the site showed after the agent's last click or submit: a failing status of the submit itself or a new alert with error words. */
  const siteError = async () => {
    const f = form();
    if (submitStatus() >= 400) return "The site answered the submit with HTTP " + submitStatus() + ".";
    const before = run.track?.act?.signals ?? f.before;
    const shown = run.track?.act?.errs ?? run.track?.first.errs ?? [];
    const error = (await errorTexts(page)).find(e => !shown.includes(e))
      ?? (await signalTexts(page)).filter(t => !before.includes(t)).find(t => errorWords.test(t))
      ?? (await fresh()).find(l => errorWords.test(l));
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

  /** The agent said it is done (or stopped after its own click): every typed check gets a bounded wait, then code decides. Errors come first. */
  const finishDone = async (ctx: Ctx) => {
    const f = form();
    const results = await track(ctx, await waitForChecks(page, checks(), f.tokens), false);
    const t = run.track!;
    // A sign-in wall is never a failed check: the run needs a person, and keeps what it did so far.
    if ((!checks().length || !results.every(r => r.met)) && await ctx.signedOut()) { ctx.needSignIn(); return; }
    const error = await siteError();
    if (error) return fail(ctx, results, error);
    const typed = checks().length > 0, unmet = unmetText(results);
    if (typed && results.every(r => r.met)) {
      if (proven()) return pass(ctx, results);
      return fail(ctx, results, "The checks hold, but none of them became true after a click or submit the agent made (it opened the page directly, or they were already true), so nothing was proven.");
    }
    const inconclusive = (why: string) => { ctx.state.checkResults = results; return ctx.finish("inconclusive", "unverified", "runner", why); };
    // The agent opened this page itself after its last click, so neither code nor a person can call it that click's result.
    if (t.navigated) return inconclusive("The agent opened this page directly after its last click, so the result of its actions cannot be checked." + (unmet ? " Not met: " + unmet : ""));
    if (!t.act) return typed ? fail(ctx, results, "Not met: " + unmet) : inconclusive("The agent did not click or submit anything that could show a result.");
    const now = await snap();
    // A search or a filled filter leaves its own box on the page by design, so "the control is still there" proves nothing: it goes on to judge the list.
    if (!movedOn(t.act, now, t.act.clicked) && !t.act.filter) {
      const line = (await fresh())[0];
      if (line) throw new StuckError('The page shows "' + line + '" and "' + (t.act.clicked ?? "the control") + '" is still there, so the goal is not finished.');
      return typed ? fail(ctx, results, "Not met: " + unmet) : inconclusive("The page did not change after the agent's last action.");
    }
    // A check that names a run value, or an element that is there but shows something else, is contradicted: no question.
    if (results.some((r, i) => !r.met && (r.present || hasRunToken(JSON.stringify(checks()[i]))))) return fail(ctx, results, "Not met: " + unmet);
    const made = resultCandidates(t.act, now, t.first, f.tokens.uid);
    const repeats = async (c: ResultCandidate) => c.kind !== "url" && await echoed(page, c.check.type === "element_visible" ? { type: "text_visible", text: c.check.name } : c.check, f.tokens);
    const offer = { ...made, candidates: (await Promise.all(made.candidates.map(async c => await repeats(c) ? undefined : c))).filter(c => !!c) };
    if (!offer.candidates.some(c => c.kind !== "text")) {
      return typed ? fail(ctx, results, "Not met: " + unmet) : inconclusive("The page moved on, but showed no new heading, address or named element that code can check." + (offer.evidence.length ? " " + offer.evidence.join("; ") + "." : ""));
    }
    run.confirm = { question: "The site now shows the items below. Tick the ones that prove the goal worked.", ...offer, from: ctx.state.answers.length };
    ctx.state.checkResults = results;
    ask(ctx, run.confirm);
  };
  /** The offer as the person sees it. The check objects stay here. */
  const ask = (ctx: Ctx, c: CheckOffer) => {
    ctx.state.question = { kind: "confirm", text: c.question, options: ["None of these"], candidates: c.candidates.map(({ id, kind, label }) => ({ id, kind, label })), evidence: c.evidence };
    ctx.state.status = "needs_input";
    ctx.state.detail = "";
  };

  /** The person's ticks. Decided in code, before any model call: a tick only counts if the check holds now and did not hold before the action or on the first screen. */
  const resolveConfirm = async (ctx: Ctx) => {
    const c = run.confirm!;
    const answer = ctx.state.answers.slice(c.from).at(-1);
    if (!answer) return ask(ctx, c);
    run.confirm = undefined;
    const results = ctx.state.checkResults;
    const ticked = c.candidates.filter(x => answer.ticked?.includes(x.id));
    if (!ticked.length) return fail(ctx, results, "You said this was not the expected result. Not met: " + unmetText(results));
    const t = run.track!, tokens = form().tokens;
    const read = await Promise.all(ticked.map(x => evaluateCheck(page, x.check, tokens)));
    const bad = ticked.findIndex((x, i) => !read[i].met || heldIn(x.check, t.act!, tokens) || heldIn(x.check, t.first, tokens));
    if (bad >= 0 || !ticked.some(x => x.kind !== "text")) {
      ctx.state.checkResults = results;
      const why = bad < 0 ? "needs a heading, an address or a named element" : read[bad].met ? "was already there before the agent's action" : "no longer holds";
      return ctx.finish("inconclusive", "unverified", "runner", "You ticked " + (bad >= 0 ? ticked[bad].label : "only text") + ", but it " + why + ", so it cannot prove the goal. The page may have changed after the offer.");
    }
    // A count of 0 alone passes on an empty or error page: the item of the same group that is still listed is saved with it.
    const keeps = ticked.flatMap(x => x.keep ? [x.keep] : []).filter((k, i, all) => all.findIndex(o => JSON.stringify(o) === JSON.stringify(k)) === i && !ticked.some(x => JSON.stringify(x.check) === JSON.stringify(k)));
    const labels = ticked.map(x => x.label).join("; ");
    ctx.state.confirmedText = ticked.map(x => "value" in x.check ? x.check.value : "name" in x.check ? x.check.name : "text" in x.check ? x.check.text : "").join("; ");
    ctx.state.approvedChecks = [...ctx.state.approvedChecks, ...ticked.map(x => x.check), ...keeps];
    run.ticked = [...ticked.map(x => x.check), ...keeps];
    const unmet = unmetText(results);
    await pass(ctx, results, [...ticked.map(x => x.check), ...keeps], "You confirmed this result: " + labels + "." + (unmet ? " Checks that did not hold: " + unmet : ""), [...results, ...read]);
  };

  /** A dropdown that is not a native <select>: open it, pick the option code chose by its exact name, check the control shows it. */
  const pickCustom = async (ctx: Ctx, role: string, name: string, target: ReturnType<Page["locator"]>) => {
    if (unsafeNamed(name)) { ctx.note('Skipped "' + name + '" because its name suggests it changes data. Choose a different control.'); return false; }
    // Opening a list is a click on the control, and choosing from it a click on an option: both get the guard, from the page's own names.
    const opener = await purchaseGuard(page.url(), target, name, false, ctx.state.testSiteHost);
    if (opener) { ctx.purchase(opener); return "purchase" as const; }
    await target.click({ timeout: actionTimeout });
    const labels = (await page.locator('[role="option"]:visible').allInnerTexts()).map(t => clip(t, 100)).filter(l => l && !(goalClicks() ? goalNameRefused(l) : unsafeNamed(l)));
    const planned = form().plan.find(p => keyOf(p.role, p.name) === keyOf(role, name));
    const pick = chooseOption(labels.map(label => ({ value: label, label, disabled: false })), ctx.task.goal, answersIn(ctx), name, !planned?.facts.strict || (!!planned.required && !!planned.facts.inForm));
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
    codeFill: undefined, // AGENT_ACTION_CACHE is for form runs only
    reuse: undefined,
    async guardClick(ctx, target) { return await base.guardClick!(ctx, target) || dropdownsLeft(); },
    async useSubmitForClick(target) {
      if (await base.useSubmitForClick?.(target)) return true;
      const editor = inlineEnabled ? await inlineEditor(page, target) : undefined;
      return !!editor && await target.and(editor.save).count() === 1;
    },
    keepOpen,
    offSite,
    async observe(ctx) {
      // An inline editor on the screen (found from its one visible Cancel button) has no dropdowns for the roleless scan to find.
      const cancel = page.getByRole("button", { name: /^cancel$/i }).and(page.locator(":visible"));
      roleless = inlineEnabled && await cancel.count() === 1 && await inlineEditor(page, cancel) ? [] : await rolelessControls(page);
      return base.observe(ctx);
    },
    planRequired: false,
    stopMeansDone: () => !!run.track?.act,
    limitMessage: "The run reached its turn limit before it could finish, so the success checks were not run.",

    async afterSnapshot(ctx) {
      const f = form();
      if (run.confirm) { await resolveConfirm(ctx); return true; }
      let results = await track(ctx, undefined, true);
      if (f.reminderSave) { await verifyReminder(ctx, f.reminderSave, results); return true; }
      if (!f.submits || f.waited) return false;
      // Right after a submit: an error fails it; every check true after the agent's own action proves it; otherwise the agent carries on.
      const userCheck = f.newUserCheck;
      const end = Date.now() + (userCheck ? 10_000 : quickMs);
      let userRecordVisible = false;
      for (;;) {
        if (await base.requestEmailCorrection?.(ctx)) return true;
        const error = await siteError();
        if (error) { await fail(ctx, results, error); return true; }
        if (userCheck) {
          const formVisible = await f.submitForm?.evaluate(el =>
            el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden",
          ).catch(() => false);
          userRecordVisible = !formVisible && await page.locator(userCheck.css).count() === 1;
          if (userRecordVisible && results.every(r => r.met)) {
            await ctx.emit({ kind: "verified_css_count", css: userCheck.replayCss, count: 1 });
            await pass(ctx, results, [], "The submitted email now appears exactly once in the list.", [
              ...results, { check: "The submitted email appears once in the list", met: true, evidence: "The record was absent before Save and is now visible." },
            ]);
            return true;
          }
        } else if (results.every(r => r.met) && proven()) { await pass(ctx, results); return true; }
        if (Date.now() >= end) break;
        await page.waitForTimeout(250);
        results = await track(ctx, undefined, false);
      }
      f.waited = true;
      if (userCheck) {
        ctx.state.checkResults = results;
        const observed = userRecordVisible
          ? "The submitted email appeared in the list, but an approved check did not pass."
          : "Save was clicked. I could not verify a new record for the submitted email in the list.";
        ctx.finish("inconclusive", "unverified", "runner", observed + (unmetText(results) ? " " + unmetText(results) : ""));
        return true;
      }
      return false;
    },

    prompt(ctx, files) {
      const parts = base.prompt(ctx, files);
      const playbook = skillFor("general");
      return {
        ...parts,
        locate: playbookRules(playbook, "Locate"), navigate: playbookRules(playbook, "Navigate"), act: playbookRules(playbook, "Act"),
        observed: [...parts.observed, ...(run.siteMap?.lines ?? []), ...(roleless.length ? ["Clickable text with no role, probably dropdowns (open one with pick and its exact text): " + JSON.stringify(roleless)] : []), checks().length ? "Success checks that code will run when you say done: " + JSON.stringify(checks().map(describeCheck))
          : "No success checks were given. When the goal is finished, choose done; code shows the person what changed."],
      };
    },

    async act(ctx, action, target, files) {
      const f = form();
      if (action.action === "done") { await finishDone(ctx); return "return"; }

      // A plan naming only dropdowns that have no role cannot be planned (they are not fields to code): send the model to pick.
      if (action.action === "plan" && action.fields.length) {
        const todo = pending();
        const names = action.fields.map(p => p.name.trim().toLowerCase());
        if (names.every(n => todo.some(t => t.trim().toLowerCase() === n))) {
          const one = action.fields.length === 1;
          ctx.note(action.fields.map(p => '"' + p.name + '"').join(", ") + (one ? " is a dropdown" : " are dropdowns") + " with no role, so " + (one ? "it" : "they") + " cannot be planned. Use pick with the exact text as label and the option the goal names.");
          return "continue";
        }
      }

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
        const result = await pickFromCustomDropdown(page, action.label, (opts, c) => chooseOption(opts, ctx.task.goal, answersIn(ctx), action.label, c.inForm && c.required), ctx.state.testSiteHost);
        if (!result.ok && result.purchase) { ctx.purchase(result.purchase); return "return"; }
        if (!result.ok && result.ask) { askWhichOption(ctx, action.label, result.ask); return "return"; }
        if (!result.ok) { ctx.didNotResolve(result.why); return "continue"; }
        f.filled.push(done, "pick|" + result.option, "pick|" + result.control);
        await ctx.emit({ kind: "pick", control: result.control, option: result.option, controlCss: result.controlCss, optionCss: result.optionCss, shownCss: result.shownCss });
        ctx.state.actions.push("Chose " + result.option + " in " + result.control + ".");
        const left = pending();
        ctx.feedback = left.length ? "Chose an option in " + result.control + ". These dropdowns still need a choice: use pick with the exact text " + JSON.stringify(left) + "." : "Continue with the next planned field or step.";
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
        const editor = inlineEnabled && target ? await inlineEditor(page, target) : undefined;
        if (editor && target && await target.and(editor.save).count() === 1) {
          if (new URL(page.url()).origin !== origin) throw new StuckError("Save is outside this run's site.");
          const title = await expectedEntry(ctx);
          if (!title || await editor.field.inputValue() !== title) {
            throw new StuckError("I stopped before Save because the editor does not contain the exact requested text.");
          }
          if (await editor.editor.locator(":is(input,textarea,select):required:invalid:visible").count()) {
            throw new StuckError("A required field in the editor is missing or invalid. Please complete it before saving.");
          }
          const css = entryRecordSelector(title);
          if (await page.locator(css).count()) throw new StuckError(`The list already shows an entry titled "${title}". I did not click Save.`);
          f.reminderSave = { css, title, field: editor.field };
          await ctx.emit({ kind: "verified_css_count", css, count: 0 });
          await ctx.emit({ kind: "click", role: action.role, name: action.name });
          await target.click({ timeout: actionTimeout });
          ctx.state.actions.push("Submitted the reminder using " + action.name + ".");
          return "continue";
        }
        const left = dropdownsLeft();
        if (left) { ctx.note(left); return "continue"; }
      }
      if (action.action === "submit" && run.track) run.track.submittedAt = Date.now();
      const submitsBefore = f.submits;
      const outcome = await base.act(ctx, action, target, files);
      // The form-fill hint says "everything is filled, submit" but cannot see the dropdowns no role names: say so, or the model replans in circles.
      const left = pending();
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
      // fillForm's default says "the form was submitted", which a goal with no submit never did (TD-223 F2).
      return { ...report, expected: [...checks(), ...(run.ticked ?? [])].map(describeCheck).join("; ") || form().expect || "The goal's result is showing on the page." };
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
