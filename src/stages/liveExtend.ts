import { currentRunPersonas, personaCacheDimension } from "../runPersonas.js";
import { isNamedToggle, nameFromAriaSnapshot, hasMadeUpNames } from "../text.js";
import { chromium, type Page } from "playwright";
import { chromiumLaunchOptions, browserContextOptions, localeCacheDimension } from "../browserLaunch.js";
import { AppModel } from "../schema/appModel.js";
import type { IR, Step } from "../schema/ir.js";
import { extractDomModelFromPage } from "./domDiscovery.js";
import {
  modelFromAria, detectInteractiveElements, formatInteractiveElements, attachElementIdentity,
} from "./discovery.js";
import { resolveLive, chooseLive, lookupLive } from "./targetResolver.js";
import {
  credentialForStep, redactCredentials, credentialFieldMap, credentialKindForStep, isEnvValueRef,
  lastFillIndexByKind, type Credentials, type CredentialFieldMap, type CredentialPolicy,
} from "./credentials.js";
import { isAuthTriggeringStep, waitForAuthSettle } from "./authSettle.js";
import { llmCacheGet, llmCacheSet, makeCacheKey, credentialFingerprint, isCacheableResult, llmCacheVersion } from "../kb/llmCache.js";
import { cutAtBoundary, pageKey, lineKey, hasRunToken, resolveRunTokens } from "../text.js";
import { replayContext } from "./replayCodes.js";
import { llmCacheDimension } from "../llm/llmContext.js";
import { mergeScreenInto } from "./screens.js";
import { currentRunTargetApp } from "../runTarget.js";
import { networkSettleEnabled, settleBeforeSnapshot, trackNetwork, waitForRecordPage, waitForScreenSettle } from "./networkSettle.js";
import { dropVolatileIdCss, volatileIdDetectionEnabled } from "./volatileIds.js";
import { captureErrorMarkers, errorMarkersOf, lastInteractionIndex, pageAlertTexts, type ErrorMarker } from "./hollowPassGuards.js";
import {
  currentFrontdoor, isFrontdoorRef, isSecondUserRef, openFrontdoor, personaFrontdoorSlug, recordPages, recordRefIndex, recordRefObject, type RecordPages,
  SF_DUPLICATE_CLOSE, SF_DUPLICATE_WARNING,
} from "./salesforceFrontdoor.js";
import type { RunTokenContext } from "../text.js";
import { armActionSettle } from "./actionSettle.js";
import { readTestAsset } from "../testAssetStore.js";

/** Per replay page (Phase A): the records its create forms saved, for a step back to one (recordRef). */
const replayRecordPages = new WeakMap<Page, RecordPages>();
/** Per replay page (Phase A): ONE run-token context, when a lookup picks a record the flow created
 *  under a run-token name; the fill that typed that name must have typed the same code. */
const replayTokens = new WeakMap<Page, RunTokenContext>();

/**
 * Get `page` ready to replay `prefix`, like the spec's own helpers: note the records it creates when a
 * step goes back to one, and share one run-token context when a lookup names a record the flow created.
 * Neither applies to any other prefix, which replays exactly as before.
 */
export function prepareReplayPage(page: Page, prefix: Step[]): void {
  // On every org-connection run, not only a prefix that already goes back to a record: grounding
  // replays in stages on one page, and a stage that had no step back yet left the page untracked, so
  // the later "go back to the Account" found no Account (run 2026-11-10T08-06-20-359Z-aa2ffc07). It
  // only reads main-frame URLs.
  if (!replayRecordPages.has(page) && (currentFrontdoor() || prefix.some((s) => s.action === "navigate" && recordRefObject(s.target?.url)))) {
    const pages = recordPages();
    replayRecordPages.set(page, pages);
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) pages.visit(frame.url()); });
  }
  // Also when an upload's file name carries a token ("QA-proof-{{uid}}.pdf"): a later step that names
  // that file must use the same code the upload did.
  if (prefix.some((s) => (s.action === "select" && s.target?.lookup && hasRunToken(s.value))
    || (s.action === "upload" && (s.assets ?? (s.asset ? [s.asset] : [])).some((a) => hasRunToken(a.fileName))))) {
    replayTokens.set(page, replayContext());
  }
}


/** Close Salesforce's "Similar Records Exist" warning when it is open (generator.ts sfDismissDuplicates). */
export async function dismissDuplicateWarning(page: Page): Promise<void> {
  if (!(await page.getByText(SF_DUPLICATE_WARNING, { exact: true }).first().isVisible().catch(() => false))) return;
  await page.getByRole("button", { name: SF_DUPLICATE_CLOSE }).first().click({ timeout: 2000 }).catch(() => {});
}

/** Run one grounded prefix step against a live page. Mirrors generator.ts's emitStep,
 *  but executed instead of emitted. Assertions are skipped by the caller — they only
 *  check state, they don't advance it, and a strict assertion shouldn't abort the replay. */
/** A date-time field: the Date and Time boxes of the lightning-datetimepicker whose legend is `label`; `value`
 *  is "<date> <time>". The spec's sfDateTime (generator.ts SF_DATETIME_HELPER) does the same. */
export async function sfDateTimeLive(page: Page, label: string, value: string): Promise<void> {
  const v = value.trim();
  const at = v.indexOf(" ");
  const date = at < 0 ? v : v.slice(0, at);
  const time = at < 0 ? "" : v.slice(at + 1).trim();
  const want = label.split("*").join("").trim().toLowerCase();
  const pickers = page.locator("lightning-datetimepicker");
  await pickers.first().waitFor({ timeout: 10000 });
  let box;
  for (let i = (await pickers.count()) - 1; i >= 0 && !box; i--) {
    const legend = (await pickers.nth(i).locator("legend").first().textContent({ timeout: 2000 }).catch(() => "")) ?? "";
    if (legend.split("*").join("").replace(/\s+/g, " ").trim().toLowerCase() === want) box = pickers.nth(i);
  }
  if (!box) throw new Error(`No date-time field "${label}" on the page`);
  const d = box.locator("lightning-datepicker input").first();
  await d.focus({ timeout: 10000 });
  await d.fill(date, { timeout: 10000 });
  if (time) {
    const t = box.locator("lightning-timepicker input").first();
    // Typed key by key, then its own option picked: a value set in one go is refused as "does not match
    // the allowed format" (run 2026-11-13T19-16-31-705Z-1c10477d).
    await t.click({ timeout: 10000 });
    await t.fill("", { timeout: 10000 });
    await t.pressSequentially(time, { delay: 30 });
    const opt = box.getByRole("option", { name: time, exact: true }).first();
    if (await opt.isVisible().catch(() => false)) await opt.click({ timeout: 5000 }).catch(() => {});
    else await t.press("Tab").catch(() => {});
  }
}

export async function runStepLive(
  page: Page, step: Step, baseUrl: string, creds?: Credentials,
  /** Same DOM-derived field map the IR uses. Without it the replay can't tell which box is
   *  the password on an unlabelled login form, types the wrong value, never gets past the
   *  login, and every later step loses its grounding. */
  fieldMap?: CredentialFieldMap,
  policy: CredentialPolicy = "full",
  /** False for an earlier, deliberately-different login attempt in a compound case (e.g. the
   *  wrong-password half of a "verify invalid login, then verify valid login" flow) — mirrors
   *  applyCredentials's own lastFillIndexByKind rule so live replay doesn't type the real
   *  credential into a fill the executed test will leave alone. Defaults true: every existing
   *  single-occurrence call is unaffected. */
  isFinalCredentialAttempt: boolean = true,
): Promise<void> {
  // The spec's sfDismissDuplicates: Salesforce's duplicate warning covers the fields under it.
  if (currentFrontdoor() && (step.action === "fill" || step.action === "select" || step.action === "click")) {
    await dismissDuplicateWarning(page);
  }
  switch (step.action) {
    case "navigate": {
      const u = step.target?.url ?? "/";
      // D-63: the login of a run signed in through a Salesforce org connection. The step carries
      // an env reference, never the URL (it holds the access token); resolve it here, for this run.
      // Appending it to baseUrl, as below, is the same bug TD-84 records for `${env:TEST_USERNAME}`.
      if (isFrontdoorRef(u)) { await openFrontdoor(page); return; }
      // Phase C: the same browser signs in as the run's second user (the approver).
      if (isSecondUserRef(u)) { await openFrontdoor(page, currentFrontdoor()?.second ?? null); return; }
      // PERSONAS on an org-connection run: this persona's own connection.
      const personaSlugHere = personaFrontdoorSlug(u);
      if (personaSlugHere) { await openFrontdoor(page, currentFrontdoor()?.personas?.[personaSlugHere] ?? null); return; }
      // Phase A: the record this flow created, as the spec's sfOpenRecord finds it.
      const object = recordRefObject(u);
      if (object) {
        const n = recordRefIndex(u)!;
        const id = replayRecordPages.get(page)?.created(object, n);
        if (!id) throw new Error(`no ${object} record this test created (number ${n}) was reached before step ${step.id}, so there is none to go back to`);
        await page.goto(`${baseUrl.replace(/\/$/, "")}/lightning/r/${object}/${id}/view`, { waitUntil: "domcontentloaded" });
        return;
      }
      const full = u.startsWith("http") ? u : baseUrl.replace(/\/$/, "") + u;
      await page.goto(full, { waitUntil: "domcontentloaded" });
      return;
    }
    case "fill": {
      // credentialForSTEP, not ForTarget: the kind is decided from the step's `${env:...}` value
      // first and only then from its target. The executed spec already keys on the value
      // (generator.ts's `valueCode` compiles it to `process.env.X`); the walk keying on the
      // target instead is what made it type the literal string `${env:TEST_USERNAME}` into the
      // login box of any site whose fields are named by placeholder. TECH_DEBT.md TD-84.
      const raw = (creds && isFinalCredentialAttempt ? credentialForStep(step, creds, fieldMap, policy) : undefined) ?? step.value ?? "";
      // Run tokens: a fresh context per replayed fill (per replay when a lookup names a record the flow
      // created, prepareReplayPage). A replay that clicks Save creates a real record too, and must not
      // collide with the run's own name or another replay's (duplicate rules).
      const val = hasRunToken(raw) ? resolveRunTokens(raw, replayTokens.get(page) ?? replayContext()) : raw;
      // A date-time field's own Date and Time boxes (generator.ts SF_DATETIME_HELPER, the same logic).
      if (step.id.startsWith("sf-dt-") && step.target?.name) { await sfDateTimeLive(page, step.target.name, val); return; }
      // Focus first, as the spec's fill step does: a prefilled field that redraws on focus would
      // otherwise get the value appended ("10" into "10%" gave "1010").
      const el = await resolveLive(page, step.target!, "fill");
      await el.focus();
      await el.fill(val);
      return;
    }
    case "click": {
      // Arm before the click so a navigation that starts during the action cannot be mistaken
      // for the old page already being loaded. The finally block also cleans listeners up when
      // the click fails or one of the special Salesforce branches returns early.
      const settleAfterClick = armActionSettle(page);
      try {
      // The spec's own rule (generator.ts): a related list's menu is scrolled into being first (lazy lists).
      if (/^Show actions for .+/.test(step.target?.name ?? "")) {
        // Waits for the list's own menu, which loads well after its heading.
        const menu = page.getByRole("button", { name: step.target!.name!, exact: true }).first();
        // A mouse wheel: Lightning record pages scroll an inner region, where the window never moves.
        const view = page.viewportSize() ?? { width: 1280, height: 720 };
        await page.mouse.move(view.width / 2, view.height * 0.7).catch(() => {});
        for (let k = 0; k < 30 && !(await menu.isVisible().catch(() => false)); k++) {
          await page.mouse.wheel(0, view.height * 0.8).catch(() => {});
          await page.waitForTimeout(700);
        }
      }
      // The spec's own rule (generator.ts): the inserted Details tab click is skipped where there is none.
      if (/^sf-related/.test(step.id)) {
        // The spec's own rule (generator.ts): the record's own Related or Activity tab, whichever it has.
        for (const name of ["Related", "Activity"]) {
          const tab = page.getByRole("tab", { name, exact: true });
          for (let k = 0; k < await tab.count(); k++) {
            const t = tab.nth(k);
            if (await t.isVisible() && (await t.getAttribute("aria-selected")) !== "true") await t.click();
          }
        }
        return;
      }
      if (/^sf-details/.test(step.id)) {
        const tab = page.getByRole("tab", { name: step.target?.name ?? "Details", exact: true }).first();
        if (await tab.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await tab.click();
        return;
      }
      // A click on a named radio or checkbox ticks it, as the spec does (generator.ts isNamedToggle):
      // Lightning's label "intercepts pointer events" on the input (run 2026-11-10T08-43-46-389Z-e1f1d89b).
      if (isNamedToggle({ ...step.target, css: undefined })) {
        await page.getByRole(step.target!.role as "radio" | "checkbox", { name: step.target!.name!, exact: true }).first().check({ force: true });
        return;
      }
      // The spec's own rule (generator.ts sfMoreItem): a record action under "Show more actions" (a Service
      // Appointment's Edit; run 2026-11-15T12-19-24-259Z-744d6c2b never captured its edit form).
      if (currentFrontdoor() && step.target?.role === "button" && step.target.name && !/^(save|cancel|show more actions)$/i.test(step.target.name)) {
        const own = step.target.css ? page.locator(step.target.css).first() : page.getByRole("button", { name: step.target.name, exact: true }).first();
        if (!(await own.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false))) {
          const more = page.getByRole("button", { name: "Show more actions", exact: true }).first();
          if (await more.isVisible().catch(() => false)) {
            await more.click();
            const item = page.getByRole("menuitem", { name: step.target.name, exact: true }).first();
            if (await item.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) { await item.click(); return; }
            await page.keyboard.press("Escape").catch(() => {});
          }
        }
      }
      await (await resolveLive(page, step.target!)).click();
      // The replay skips the "was created" check, which in the spec waits for the save: without it the
      // replay moved on before Lightning opened the new record, and a later step back to that record
      // found none (run 2026-11-10T08-52-16-490Z-992e5782). After a Save on an org-connection run,
      // wait for the page to leave the create form.
      if (currentFrontdoor() && /^save$/i.test(step.target?.name ?? "") && /\/lightning\/o\/[^/?#]+\/new\b/.test(page.url())) {
        await page.waitForURL((u) => !/\/lightning\/o\/[^/?#]+\/new\b/.test(u.toString()), { timeout: 10_000 }).catch(() => {});
      }
      return;
      } finally {
        await settleAfterClick();
      }
    }
    // Not a bare selectOption(): that is an EXACT match against an option list that is very often
    // still being fetched, and its failure ("did not find some options") names neither the wanted
    // value nor the available ones. chooseLive shares its matching and its message with the
    // generated spec. TECH_DEBT.md TD-76/TD-79.
    case "select":
      if (step.target!.lookup) {
        const ctx = replayTokens.get(page);
        const v = step.value ?? "";
        await lookupLive(page, await resolveLive(page, step.target!, "select"), ctx && hasRunToken(v) ? resolveRunTokens(v, ctx) : v);
        return;
      }
      await chooseLive(page, await resolveLive(page, step.target!, "select"), step.value ?? "");
      return;
    case "upload":
      {
      const assets = step.assets ?? (step.asset ? [step.asset] : []);
      if (!assets.length) throw new Error(`upload step ${step.id} has no asset`);
      const target = await resolveLive(page, step.target!, "upload");
      // The spec's own rule (generator.ts): a run token in a file name is resolved when the step runs.
      const tokens = replayTokens.get(page) ?? replayContext();
      const named = (name: string) => hasRunToken(name) ? resolveRunTokens(name, tokens) : name;
      if (step.uploadMode === "drop") {
        const transfer = await page.evaluateHandle((files) => {
          const dt = new DataTransfer();
          for (const f of files) {
            const raw = atob(f.base64);
            const bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
            dt.items.add(new File([bytes], f.name, { type: f.mimeType }));
          }
          return dt;
        }, assets.map((a) => ({ name: named(a.fileName), mimeType: a.mimeType, base64: readTestAsset(a.ref).toString("base64") })));
        try {
          for (const event of ["dragenter", "dragover", "drop"]) await target.dispatchEvent(event, { dataTransfer: transfer });
        } finally { await transfer.dispose(); }
      } else {
        await target.setInputFiles(assets.map((a) => ({
          name: named(a.fileName), mimeType: a.mimeType, buffer: readTestAsset(a.ref),
        })));
      }
      return;
      }
    case "check":
      // The spec's own rule (generator.ts isNamedToggle): a named radio or checkbox by role and name.
      if (isNamedToggle(step.target)) {
        const box = page.getByRole(step.target!.role as "radio" | "checkbox", { name: step.target!.name!, exact: true }).first();
        if (step.value === "false") await box.uncheck({ force: true });
        else await box.check({ force: true });
        return;
      }
      {
        // The spec's own rule (generator.ts): a box drawn over the input retries forced, on that error only.
        const box = await resolveLive(page, step.target!, "check");
        const setState = step.value === "false" ? box.uncheck.bind(box) : box.check.bind(box);
        await setState({ timeout: 10_000 }).catch(async (e) => {
          if (!/intercepts pointer events|did not change its state/.test(String(e))) throw e;
          const wantChecked = step.value !== "false";
          if ((await box.isChecked()) !== wantChecked) await box.evaluate((el) => (el as HTMLElement).click());
          if ((await box.isChecked()) !== wantChecked) throw e;
        });
        return;
      }
    // No target: the key goes to whatever has focus, exactly as generator.ts emits it.
    case "press":
      if (!step.target) { await page.keyboard.press(step.value ?? "Enter"); return; }
      await (await resolveLive(page, step.target)).press(step.value ?? "Enter");
      return;
    case "wait": await page.waitForTimeout(Number(step.value ?? 1000)); return;
    case "assert": return; // state check only — skip during replay
  }
}

/**
 * Cache namespace for browser walks. Separate from the LLM answers so "Clear verification cache"
 * can drop the walks — the ones that can go stale in ways their key does not capture — without
 * discarding model responses that cost money. TECH_DEBT.md TD-85.
 */
export const WALK_CACHE_NS = "walks";

/** Visible body text, normalized and capped — used both to ground text-only assertions
 *  against reality and as a cheap, comparable snapshot for logging. */
async function capturePageText(page: Page): Promise<string> {
  try {
    const text = await page.locator("body").innerText();
    const normalized = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return normalized.length > 8000 ? cutAtBoundary(normalized, 8000) : normalized;
  } catch {
    return "";
  }
}

/**
 * The SAME body text a `text_equals`/`text_contains` assertion will actually be judged against.
 *
 * Why this exists beside `capturePageText`. That one reads `innerText()`, which is the RENDERED
 * text — and rendering applies CSS `text-transform: uppercase`. Playwright's `toHaveText` /
 * `toContainText` read `textContent`, which does not. So on a page whose confirmation header is
 * CSS-uppercased, the corrector's ground truth was `"THANK YOU FOR YOUR ORDER!"` while the
 * executed assertion's ground truth was `"Thank you for your order!"` — two different truths on
 * the two sides of one pipeline, and the corrector would happily confirm an uppercase guess that
 * could never match at run time.
 *
 * `capturePageText`'s rendered form is deliberately KEPT for the candidate/diff machinery below:
 * those are line-oriented and visible-only, and `textContent` (no line breaks, includes hidden and
 * `<style>`/`<script>` text) would wreck them. Only the confirm/near-miss comparison uses this.
 *
 * Deliberately `locator().textContent()` and NOT `page.evaluate` — an evaluate callback here would
 * sit under CLAUDE.md/TD-40's trap, where esbuild wraps any named inner function in a `__name()`
 * that does not exist in the browser context, a failure that passes every unit test and throws
 * only on a real `npm run serve`. A plain API call has no such hazard.
 */
async function capturePageTextContent(page: Page): Promise<string> {
  try {
    const text = (await page.locator("body").textContent()) ?? "";
    const normalized = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    return normalized.length > 8000 ? cutAtBoundary(normalized, 8000) : normalized;
  } catch {
    return "";
  }
}

export interface ReplayResult {
  reachedUrl: string;
  pageModel: AppModel["pages"][number];
  /** Normalized visible text of the page as it stood right after the replay. */
  pageText: string;
  /**
   * The same page's `textContent` — what a `text_*` assertion is actually judged against at run
   * time, unaffected by CSS `text-transform`. ADDITIVE and optional: this result is cached to disk
   * forever under `WALK_CACHE_NS`, so entries written before this field existed come back without
   * it. Every read must default it (see `groundTerminalTextAssertion`), exactly as `pageText`
   * already has to.
   */
  pageTextRaw?: string;
  /** The selected tab's name (`[role=tab][aria-selected=true]`) at capture time. Only a screen
   *  capture reads it (`settle`), for the screen fingerprint (D-52). Optional for the same
   *  cached-forever reason as `pageTextRaw`. */
  tab?: string;
  /** TD-162: what the page itself marks as an error at capture time (`captureErrorMarkers`). Only a
   *  replay asked for `errorSignals` reads it; optional for the same cached-forever reason. */
  errorMarkers?: ErrorMarker[];
  /** The page's <title> at capture time. Read by ASSERTION_LIVE_VERIFY (title_* checks). Optional for
   *  the same cached-forever reason as `pageTextRaw`: an older entry has none, and the check skips it. */
  title?: string;
}

/** Options for a replay. Each one changes what is captured, so each one used is a cache-key part. */
export interface ReplayOptions {
  /**
   * Wait for the screen to finish rendering before capturing it: no visible spinner and a control
   * count that has stopped changing (D-52). Lightning renders a form's next screen in several
   * async passes, and a capture taken between two of them models half a screen — the missing half
   * then reads as "not on this screen" for the steps that need it.
   */
  settle?: boolean;
  /** TD-162 (HOLLOW_PASS_GUARDS_ENABLED): also read the page's own error markers (`errorMarkers`). */
  errorSignals?: boolean;
  /**
   * Before reading the page, wait (bounded) for this text to be visible. A server's answer to a
   * click (a validation message, a toast) draws a moment after it; the plain capture read the page
   * too early and the assertion was "corrected" away (run 2026-10-24T14-30-05-546Z-6cbf9b51).
   */
  waitForText?: string;
  /**
   * Walk the live page even when this prefix is cached (the result is still cached). Self-heal
   * needs it: the walk cache never expires, so a heal served from it re-reads the very page the
   * failing IR was built from (Session 102).
   */
  fresh?: boolean;
}

/** How long a `waitForText` replay waits for the text before reading the page anyway. */
const WAIT_FOR_TEXT_MS = 8000;

/**
 * Count a page's in-flight fetch/XHR requests, and wait for them to drain. Fetch/XHR only: images,
 * fonts and long-lived streams would keep the count above zero on a page that has finished
 * rendering. `quiet` waits until none have been in flight for `idleMs`, bounded by `budgetMs`.
 */
export function trackInflightRequests(page: Page): { quiet: (budgetMs: number, idleMs?: number) => Promise<void> } {
  const live = new Set<unknown>();
  const counted = (r: { resourceType(): string }) => r.resourceType() === "fetch" || r.resourceType() === "xhr";
  page.on("request", (r) => { if (counted(r)) live.add(r); });
  page.on("requestfinished", (r) => { live.delete(r); });
  page.on("requestfailed", (r) => { live.delete(r); });
  return {
    async quiet(budgetMs: number, idleMs = 500): Promise<void> {
      const deadline = Date.now() + budgetMs;
      let idleSince = live.size === 0 ? Date.now() : 0;
      while (Date.now() < deadline) {
        if (live.size === 0) {
          if (!idleSince) idleSince = Date.now();
          if (Date.now() - idleSince >= idleMs) return;
        } else {
          idleSince = 0;
        }
        await page.waitForTimeout(100);
      }
    },
  };
}

/**
 * Scroll the window to the bottom one viewport at a time, then back to the top, so lazily-rendered
 * content is in the DOM before a capture. Returns whether the page was scrollable at all.
 * Each `page.evaluate` callback is a single expression with no inner functions (TD-40).
 */
export async function scrollThroughPage(page: Page, maxSteps = 15, pauseMs = 300): Promise<boolean> {
  let scrolled = false;
  for (let i = 0; i < maxSteps; i++) {
    const atBottom = await page.evaluate(
      () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
    ).catch(() => true);
    if (atBottom) break;
    await page.evaluate(() => window.scrollBy(0, window.innerHeight)).catch(() => {});
    scrolled = true;
    await page.waitForTimeout(pauseMs);
  }
  if (scrolled) await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  return scrolled;
}

// waitForScreenSettle now lives in networkSettle.ts (so domDiscovery can use it without an import
// cycle); re-exported here so every existing import keeps working.
export { waitForScreenSettle };

/**
 * The "walks" cache key for one replay. Its parts are documented at its call site in
 * replayAndSnapshot. Exported for tests.
 *
 * Handoff Phase 3 (D-55): on a Salesforce run the walker's selector ladder is different (no
 * generated ids; role and label selectors), and the ladder is an input the other parts do not
 * carry. A walk cached before it, holding `#email-145`, an id from a session long gone, would
 * otherwise be served forever, since the disk half never expires. So a Salesforce run's key gains
 * a ladder version, appended ONLY on Salesforce runs: every ordinary key and its entry are
 * unchanged.
 */
export function walkCacheKey(
  model: AppModel, prefix: Step[], creds: Credentials | undefined, policy: CredentialPolicy, options: ReplayOptions = {},
): string {
  const keyParts = [
    model.baseUrl, JSON.stringify(prefix), policy, credentialFingerprint(creds), llmCacheDimension("main"), localeCacheDimension(), llmCacheVersion()];
  // :2 — captures now scroll through the page first; a :1 entry lacks below-the-fold content.
  if (options.settle) keyParts.push("screen-settle:2");
  // sf-landmarks: a Salesforce walk also records each element's landmark (pageSection) now.
  // sf-locators:2 (2026-10-24): chain-free role and attribute locators, no body-positional paths;
  // walks cached under :1 hold the session-dependent chains that broke runs 12-18-19 and 12-33-54.
  if (currentRunTargetApp() === "salesforce") keyParts.push("sf-locators:2", "sf-landmarks:1");
  // Phase 1: a settled capture can hold content an unsettled one missed, and this cache never
  // expires on disk (TD-22). Appended only with the flag on, so every existing key is unchanged.
  if (networkSettleEnabled()) keyParts.push("net-settle:1");
  // Phase 4: walks taken while id evidence is applied pick different css (TD-22).
  if (volatileIdDetectionEnabled()) keyParts.push("volatile-ids:1");
  // TD-162: a walk that read the page's error markers holds a field an older one lacks. Appended
  // only when asked for, so every existing key is unchanged. :2 — Phase A also reads page-level
  // alerts that are new after the last interaction; a :1 walk lacks them.
  if (options.errorSignals) keyParts.push("error-signals:2");
  // TD-222: an older walk may have typed the real login into another form. Only walks with an account.
  if (creds) keyParts.push("login-fields:1");
  // D-63: a walk signed in through an org connection carries `${env:SF_FRONTDOOR_URL}`, the same
  // string for every connection; the key names the org it signed into. Absent on every other run.
  const frontdoor = currentFrontdoor();
  if (frontdoor) keyParts.push(`sf-frontdoor:${frontdoor.instanceHost}`);
  // A walk that waited for a text can hold content an immediate one missed. Only when asked for.
  if (options.waitForText) keyParts.push(`wait-text:${options.waitForText}`);
  // PERSONAS_ENABLED: a walk signed in as one set of accounts is never served to another. Only for a
  // prefix that has personas, so every other walk keeps its exact key.
  if (prefix.some((s) => s.persona)) keyParts.push(...personaCacheDimension());
  return makeCacheKey(...keyParts);
}

/** Replay a step prefix in a real browser and snapshot+model whatever page it lands on.
 *  Shared by extendAppModel (wants a genuinely NEW page) and refreshPageModel (wants the
 *  CURRENT truth for a page it may already know) — they differ only in how the result gets
 *  merged back into the model. */
async function replayAndSnapshot(
  model: AppModel,
  prefix: Step[],
  creds?: Credentials,
  policy: CredentialPolicy = "full",
  options: ReplayOptions = {},
): Promise<ReplayResult> {
  // Policy is folded in because the fill values it produces differ by policy, and relying on
  // that difference to always change the prefix's own JSON (rather than asserting it) is the
  // exact caching-bug shape that has already bitten this codebase twice.
  //
  // So are the CREDENTIALS, as a digest (TD-85). The prefix carries `${env:TEST_USERNAME}`, not
  // the value, so a walk run with the wrong password and a walk run with the right one produced
  // byte-identical keys — and the disk half of this cache never expires. One failed sign-in
  // therefore pinned the login-page snapshot for every later edit of that case, for good. The
  // fingerprint is a SHA-1 of the values, never the values: a key is not a place to put a secret.
  //
  // Namespaced to "walks" so it can be cleared on its own, without discarding the LLM answers in
  // the same store that cost real money to obtain.
  // llmCacheDimension("main") is the ORGANISATION's credential fingerprint (provider-prefixed,
  // D-10 / TD-22), not the site's. A walk is not a model call, but it is still cached forever on
  // disk and is still per-tenant work: two organisations walking the same URL must not share an
  // entry, or one tenant's authenticated page state is served to another. The "main" role is
  // picked because walks serve the main-model stages (toIR's live-extend and the rewrite routes).
  //
  // And so is the LOCALE/TIMEZONE pair. A walk's result is a page snapshot, and this key carries
  // neither the page's content nor the locale it was rendered in — so a walk taken under one
  // locale was served verbatim to a run using another, permanently, because the disk half of this
  // cache never expires. That is the same defect as the credential case above with a different
  // input, and the three LLM keys do not have it: theirs already contain the AppModel or the page
  // text, so they re-key themselves (see archive:docs/archive/FINDINGS_2026-09-28.md §7.4). This one cannot.
  //
  // `settle` captures something different (a fully-rendered screen, plus its tab), so it is a key
  // part — appended ONLY when set, so every existing walk keeps its exact key and cache entry.
  const cacheKey = walkCacheKey(model, prefix, creds, policy, options);
  const cached = options.fresh ? undefined : llmCacheGet<ReplayResult>(cacheKey, WALK_CACHE_NS);
  // A cached screen flow capture with made-up names predates the naming: walked again, never served.
  if (cached && !(/\/flow\//.test(cached.reachedUrl) && hasMadeUpNames(cached.pageModel.elements))) {
    // Phase 4: this walk never expires, so an id proven volatile SINCE it was cached must not be
    // served back as a locator.
    if (volatileIdDetectionEnabled()) dropVolatileIdCss(cached.reachedUrl, cached.pageModel.elements);
    return cached;
  }

  const fieldMap = credentialFieldMap(model);
  // Same "only the LAST attempt at a given credential kind gets substituted" rule
  // applyCredentials applies at execution time — computed here too so a compound case's
  // grounding replay doesn't type the real password into its earlier, deliberately-wrong leg.
  const lastOfKind = lastFillIndexByKind(prefix, fieldMap);
  const browser = await chromium.launch(chromiumLaunchOptions());
  try {
    // Same locale the discovery snapshot was taken under, or the replay walks a differently
    // localised page than the AppModel it is being checked against. One page, so the options go
    // on newPage() — not newContext() + context.newPage(), which would lose sessionStorage
    // (TD-41 / D-23) on exactly the authenticated flows this function exists to replay.
    let page = await browser.newPage(browserContextOptions());
    prepareReplayPage(page, prefix);
    // PERSONAS_ENABLED: each persona walks in its own page and context (browser.newPage makes one),
    // signed in once with its login block and its own credentials from the run rail — the same
    // isolation the generated spec uses, so the walk reaches the pages each persona really sees.
    const runPersonas = prefix.some((s) => s.persona) ? currentRunPersonas() : null;
    const personaPages = new Map<string, Page>();
    // Only a screen capture reads this; counting from the first request so a fetch a click starts
    // is seen even if it began before the capture's own wait does.
    // Phase 1 (NETWORK_SETTLE_ENABLED): the long-poll-aware tracker replaces the old one, and is
    // attached here, before the first navigation, so it sees every request the replay causes.
    const settleOn = networkSettleEnabled();
    if (settleOn) trackNetwork(page);
    const network = options.settle && !settleOn ? trackInflightRequests(page) : undefined;
    let urlBeforeLastStep = model.baseUrl;
    /** Where the flow was when it last typed a credential, and what it typed it into. Used
     *  below to tell "signed in" from "still sitting on the sign-in form". */
    let credentialFill: { url: string; target: Step["target"] } | undefined;
    // TD-162 Phase A: the page-level alerts on screen just before the last interaction, so one that is
    // new after it counts as its outcome (`captureErrorMarkers`). Only for an error-signals replay.
    const lastInteraction = options.errorSignals ? lastInteractionIndex(prefix) : -1;
    let pageAlertsBefore: string[] | undefined;
    for (let i = 0; i < prefix.length; i++) {
      const step = prefix[i];
      if (runPersonas && step.persona && (i === 0 || prefix[i - 1].persona !== step.persona)) {
        let personaPage = personaPages.get(step.persona);
        if (!personaPage) {
          // The first persona keeps the walk's own page when no default-user step came before it.
          personaPage = personaPages.size === 0 && !prefix.slice(0, i).some((s) => !s.persona)
            ? page
            : await browser.newPage(browserContextOptions());
          if (personaPage !== page) { prepareReplayPage(personaPage, prefix); if (settleOn) trackNetwork(personaPage); }
          personaPages.set(step.persona, personaPage);
          const def = runPersonas.defs.find((d) => d.name === step.persona);
          const personaCreds = runPersonas.creds.get(step.persona);
          for (const loginStep of def?.login ?? []) {
            await runStepLive(personaPage, loginStep, model.baseUrl, personaCreds, fieldMap, "full", true);
            if (isAuthTriggeringStep(loginStep)) await waitForAuthSettle(personaPage);
          }
        }
        page = personaPage;
        await page.bringToFront().catch(() => {});
      }
      if (i === prefix.length - 1) urlBeforeLastStep = page.url();
      if (i === lastInteraction) pageAlertsBefore = await pageAlertTexts(page);
      // Value-first, matching runStepLive and lastFillIndexByKind. All three have to agree about
      // which fills are credential fills or `isFinalAttempt` is computed against a different set
      // of steps than the substitution uses. TD-84.
      const kind = credentialKindForStep(step, fieldMap);
      // A step that already holds the reference is typed as the real value, as the spec does.
      const isFinalAttempt = kind && !isEnvValueRef(step.value) ? lastOfKind.get(kind) === i : true;
      if (kind && creds && isFinalAttempt) credentialFill = { url: page.url(), target: step.target };
      await runStepLive(page, step, model.baseUrl, creds, fieldMap, policy, isFinalAttempt);
      // After an auth‑triggering step (click/press on a login‑verb button),
      // wait for the SPA's own async redirect to settle before evaluating
      // whether the target page was reached.  Bounded so a hung redirect
      // doesn't stall the whole run.
      if (isAuthTriggeringStep(step)) {
        await waitForAuthSettle(page);
      }
    }
    // Let navigation triggered by the last step settle before snapshotting, else we'd
    // capture the pre-navigation page. Bounded so a site with long-lived connections
    // (never truly "idle") doesn't stall the whole run.
    await page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => { });

    // A last step that opens a modal (e.g. an "Add New" button) doesn't navigate at all —
    // domcontentloaded above is already satisfied, but the dialog's content can still be
    // mid-render (React/Next state update). Seen in practice: a modal's form fields came
    // back with only the page's static chrome modeled, none of the fields inside it. Prefer
    // a real signal — a dialog becoming visible — over a blind sleep; not `networkidle`,
    // which generator.ts deliberately strips from generated specs because it hangs on real
    // sites, so it's avoided here too. Falls back to a short bounded wait when no dialog
    // appears, since the last step might not have opened one at all.
    //
    // Only worth probing when the last step DIDN'T navigate: a step that changed pages can't
    // have opened a modal we care about (the merge branch below ignores dialogSeen in that
    // case anyway), and paying the 2500ms timeout on every ordinary login/checkout replay
    // added ~3s to each one. The 600ms floor is kept on both paths though — sitting directly
    // above capturePageText and the DOM extraction, it doubles as settle time for an SPA
    // that updates the URL before rendering the page it navigated to.
    const navigatedAway = page.url() !== urlBeforeLastStep;
    // A Salesforce record page draws its actions late: captured at once it had no actions menu, and a
    // delete could not ground (networkSettle.ts waitForRecordPage). Org-connection runs only.
    if (currentFrontdoor()) await waitForRecordPage(page);
    let dialogSeen = false;
    if (navigatedAway) {
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(600);
    } else {
      await page.waitForSelector('[role="dialog"], [aria-modal="true"]', { state: "visible", timeout: 2500 })
        .then(() => { dialogSeen = true; })
        .catch(() => page.waitForTimeout(600));
    }

    if (options.settle) {
      // Salesforce pages fetch their data (Apex/UI API calls) after the DOM is up; a list that
      // arrives late is simply not in a capture taken before it. Not `networkidle`: that fires
      // once per document load, so after an in-page click it returns at once. Bounded.
      if (settleOn) await settleBeforeSnapshot(page, "screen capture");
      else {
        await network?.quiet(5000);
        await waitForScreenSettle(page);
      }
      // Content below the fold that loads on scroll (a unit list, a related list) is not in the
      // DOM until the page is scrolled, so a capture of the top alone misses it. Real run
      // 2026-10-13T11-24-27-837Z-67382ff8: the project page's "Select for EOI" buttons were never
      // in the model and the AI dropped the step. Scroll through, settle again, back to the top.
      // Not while a menu is open: the last click opened it ("Show more actions") and the capture is
      // ABOUT it, but scrolling closes it. Run 2026-10-26T06-15-41-870Z-92ed6e57 captured the
      // record page without its menu, so the "Clone" item could never ground.
      const menuOpen = await page.locator('[role="menu"]:visible').count().then((n) => n > 0).catch(() => false);
      if (!menuOpen && await scrollThroughPage(page)) {
        if (settleOn) await settleBeforeSnapshot(page, "screen capture, after scroll");
        else {
          await network?.quiet(3000);
          await waitForScreenSettle(page);
        }
      }
    } else if (settleOn) {
      // Phase 1 on an ordinary replay: the same wait, before the page text and the model below.
      await settleBeforeSnapshot(page, "replay");
    }
    const tab = options.settle
      ? ((await page.locator('[role="tab"][aria-selected="true"]:visible').first().textContent({ timeout: 500 }).catch(() => null)) ?? "").trim()
      : undefined;

    const reachedUrl = page.url();

    // Did the sign-in actually work?
    //
    // If the walk typed a credential and then ended on the SAME page it typed it into, with that
    // same box still sitting there, it did not get in. Snapshotting anyway models the login form
    // and reports every post-login target as "not present on the page" — a message that blames
    // the user's edit for a credential problem. Failing here says the true thing instead, and
    // (with the cache-key change below) stops a login-page snapshot being written to the cache
    // and served forever. TECH_DEBT.md TD-84.
    //
    // Deliberately needs BOTH signals. `pageKey` ignores scheme, port, `www.` and query, so a
    // post-login redirect that only adds `?next=` still reads as the same page — which is why
    // "same URL" alone is not enough for a single-page app that legitimately keeps one URL
    // through sign-in. The credential field still being present is what distinguishes "the form
    // is still here" from "this app just doesn't change its URL". No site-specific strings, no
    // dependency on `appModel.auth.loginUrl` — which is precisely absent in the empty-model case
    // this exists to fix.
    if (credentialFill && pageKey(reachedUrl) === pageKey(credentialFill.url)) {
      const stillThere = credentialFill.target
        ? await resolveLive(page, credentialFill.target, "fill")
          .then((l) => l.count().then((n) => n > 0))
          .catch(() => false)
        : false;
      if (stillThere) {
        throw new Error(
          "sign-in did not succeed during verification — check the credentials for this site. " +
          "The steps before the edit could not be replayed, so there was no page to verify against.",
        );
      }
    }

    if (options.waitForText) {
      // The text engine pierces open shadow roots and ignores aria-hidden (Lightning's error popover).
      const wanted = page.getByText(options.waitForText).first();
      await wanted.waitFor({ state: "visible", timeout: WAIT_FOR_TEXT_MS }).catch(() => {});
      // Lightning draws a record's lower Details sections only once they are scrolled to, so a field
      // there is not in the DOM at all (run 2026-10-26T07-53-42-185Z-83b50b3b: "SLA Expiration Date",
      // in "Additional Information", read as absent and the check was dropped). Scroll, look again.
      if (!(await wanted.isVisible().catch(() => false)) && await scrollThroughPage(page)) {
        await wanted.waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
      }
    }
    const title = await page.title();
    const pageText = await capturePageText(page);
    const pageTextRaw = await capturePageTextContent(page);
    const errorMarkers = options.errorSignals ? await captureErrorMarkers(page, pageAlertsBefore) : undefined;

    // Try DOM-based discovery first for the reached page. Snapshot the replay's OWN page
    // handle — its session/cookies are intact, so an authenticated URL is modeled as the
    // real post-login page. discoverUsingCrawler would launch a fresh, session-less browser
    // that hits the login redirect: the resulting LOGIN-page snapshot is non-empty, so the
    // vision fallback below was never consulted to correct it, and the wrong model got
    // cached under dom:reachedUrl for every later run.
    let fresh: AppModel | null = null;
    try {
      fresh = await extractDomModelFromPage(page, reachedUrl, settleOn ? { alreadySettled: true } : undefined);
    } catch {
      // DOM discovery failed for the reached page
    }

    // Consult vision when either:
    //  - DOM found nothing at all (existing case), or
    //  - the last step opened a dialog WITHOUT navigating (the modal case). DOM extraction
    //    from the live page usually sees the dialog's fields too, but it is attribute-based:
    //    a custom-built dialog's fields can be real <input> elements (so DOM sees them) or,
    //    in component libraries that skip semantic HTML, effectively invisible to it. Vision
    //    reads pixels, so it catches that case. A dialog signal never REPLACES the DOM result
    //    (unlike the empty case) — it's merged in, adding whatever elements vision saw that
    //    DOM's page didn't already have, by role+name. This keeps DOM's richer structured
    //    fields (forms, buttons, ...) as the base instead of discarding them for a strictly
    //    poorer vision-only model.
    const domEmpty = !fresh || !fresh.pages[0]?.elements?.length;
    const consultVision = domEmpty || (dialogSeen && !navigatedAway);

    if (consultVision) {
      const aria = await page.locator("body").ariaSnapshot();
      const detected = await detectInteractiveElements(page);
      const screenshotBase64 = (await page.screenshot()).toString("base64");
      const visionModel = attachElementIdentity(
        await modelFromAria(reachedUrl, title, aria + formatInteractiveElements(detected), screenshotBase64),
        detected
      );
      if (domEmpty) {
        fresh = visionModel;
      } else {
        const basePage = fresh!.pages.find((p) => pageKey(p.url) === pageKey(reachedUrl)) ?? fresh!.pages[0];
        const visionPage = visionModel.pages.find((p) => pageKey(p.url) === pageKey(reachedUrl)) ?? visionModel.pages[0];
        const known = new Set(basePage.elements.map((e) => `${e.role.toLowerCase()}|${e.name.toLowerCase()}`));
        const extra = (visionPage?.elements ?? []).filter(
          (e) => !known.has(`${e.role.toLowerCase()}|${e.name.toLowerCase()}`)
        );
        if (extra.length) {
          console.log(`[liveExtend] modal detected — vision found ${extra.length} element(s) DOM missed`);
          fresh = {
            ...fresh!,
            pages: fresh!.pages.map((p) =>
              p.url === basePage.url ? { ...p, elements: [...p.elements, ...extra] } : p
            ),
          };
        }
      }
    }
    // Always non-null here: the domEmpty branch above unconditionally assigns it, and the
    // merge branch only runs when it was already non-null.
    const pageModel = fresh!.pages.find((p) => pageKey(p.url) === pageKey(reachedUrl)) ?? fresh!.pages[0];
    if (!pageModel) throw new Error(`replay reached ${reachedUrl} but produced no page model`);
    // A screen flow's fields come out of the walk as "input 23" / "radio 0 24": named from the accessibility
    // snapshot, as discovery does (hybridDiscovery). The live capture of a flow's later screen had none
    // (run 2026-11-10T09-24-49-788Z-9a7bbeeb).
    if (/\/flow\//.test(page.url())) {
      const yaml = await page.locator("body").ariaSnapshot({ timeout: 5000 }).catch(() => "");
      nameFromAriaSnapshot(pageModel.elements, yaml);
    }
    // The replay just typed the user's real credentials into this page, and a logged-in page
    // routinely echoes the identifier back. Scrub before anything persists it: this result is
    // cached under runs/_cache and its pageModel ends up inside 04-ir.json, both of which the
    // server exposes as static files. No-op for the public demo accounts.
    const result = redactCredentials<ReplayResult>(
      { reachedUrl, pageModel, pageText, pageTextRaw, title, ...(tab !== undefined ? { tab } : {}),
        ...(errorMarkers !== undefined ? { errorMarkers } : {}) }, creds);
    if (isCacheableResult(result)) llmCacheSet(cacheKey, result, WALK_CACHE_NS);
    return result;
  } finally {
    await browser.close();
  }
}

/**
 * ASSERTION_LIVE_VERIFY_ENABLED (assertionVerify.ts): the page as it stands after `prefix`, read from the
 * same cached walk every other check here uses. Additive: a thin export of the private walk.
 */
export function snapshotAfter(
  model: AppModel, prefix: Step[], creds?: Credentials, policy: CredentialPolicy = "full", options: ReplayOptions = {},
): Promise<ReplayResult> {
  return replayAndSnapshot(model, prefix, creds, policy, options);
}

/**
 * Reach the state the IR needs but discovery never saw: replay the already-grounded
 * step prefix in a real browser (substituting real credentials into login fields),
 * snapshot the page it lands on, model it, and append that page to the AppModel.
 * Returns a NEW AppModel — the original is never mutated. Throws if replaying the
 * prefix fails (e.g. login rejected) or the reached page adds nothing new, so the
 * caller can fall back to a truncated test rather than loop forever.
 */
export async function extendAppModel(
  model: AppModel,
  prefix: Step[],
  creds?: Credentials,
  policy: CredentialPolicy = "full",
): Promise<AppModel> {
  const { reachedUrl, pageModel } = await replayAndSnapshot(model, prefix, creds, policy);
  const knownUrls = new Set(model.pages.map((p) => p.url));
  if (knownUrls.has(reachedUrl)) {
    throw new Error(`replay reached ${reachedUrl} but discovered no page not already in the model`);
  }
  return AppModel.parse({ ...model, pages: [...model.pages, pageModel] });
}

/**
 * Self-heal's counterpart to extendAppModel: re-snapshot a page's CURRENT live state even
 * when its URL is already in the model. A selector/element failure usually means the page we
 * already know has drifted, not that a new page appeared — extendAppModel's "must be new"
 * check would throw on exactly that case. Replaces the page at that URL if present (else
 * appends it), so the fresh snapshot wins.
 */
/**
 * Put a freshly-snapshotted page into a model, replacing the one it supersedes.
 *
 * Matched by `pageKey`, not by exact string (TD-88). Every LOOKUP in this codebase is pageKey-based
 * — scheme, port, `www.`, trailing slash and query all ignored — so an exact-match filter left
 * `https://x.app` in place beside a fresh `https://x.app/`, and the next `find` returned whichever
 * came first: the stale one. The whole point of a refresh is that the new snapshot wins.
 *
 * Exported so this is testable without launching a browser — it is the entire substance of the
 * merge, and a test that re-implemented the filter would be measuring itself.
 */
export function mergePageInto(
  model: AppModel, pageModel: AppModel["pages"][number], reachedUrl: string,
): AppModel {
  const pages = model.pages.filter((p) => pageKey(p.url) !== pageKey(reachedUrl));
  return AppModel.parse({ ...model, pages: [...pages, pageModel] });
}

export async function refreshPageModel(
  model: AppModel,
  prefix: Step[],
  creds?: Credentials,
  policy: CredentialPolicy = "full",
  options: ReplayOptions = {},
): Promise<AppModel> {
  return (await refreshPageModelAt(model, prefix, creds, policy, options)).model;
}

/**
 * `refreshPageModel`, but it also tells you WHERE the walk landed.
 *
 * The caller needs that to ground an edited step against the page the walk actually reached,
 * instead of against every page in the model. Without it, a step whose page cursor has gone stale
 * — which any click that is not a plain link makes it — is matched against all pages at once, so
 * an untouched "Save" can silently bind to a Save button on a different page (TD-86).
 *
 * Additive: `refreshPageModel` keeps its exact signature and return type, so every existing
 * caller is untouched.
 */
export async function refreshPageModelAt(
  model: AppModel,
  prefix: Step[],
  creds?: Credentials,
  policy: CredentialPolicy = "full",
  options: ReplayOptions = {},
): Promise<{ model: AppModel; reachedUrl: string }> {
  const { reachedUrl, pageModel } = await replayAndSnapshot(model, prefix, creds, policy, options);
  return { model: mergePageInto(model, pageModel, reachedUrl), reachedUrl };
}

/**
 * Capture the SCREEN the flow is on after `prefix` (D-52): replay it, wait for the screen to
 * settle, and merge the result as a screen — replacing the screen it is the same as, or adding a
 * new one beside the other screens of the same URL. Unlike `refreshPageModel`, which replaces
 * whatever page shares the URL, this keeps a wizard's earlier screens.
 *
 * Returns the screen's key so the caller can ground the steps after `prefix` against exactly this
 * screen, and `replacedKey` when an older capture of the same screen was replaced.
 */
export async function captureScreenAt(
  model: AppModel,
  prefix: Step[],
  creds?: Credentials,
  policy: CredentialPolicy = "full",
): Promise<{ model: AppModel; reachedUrl: string; key: string; replacedKey?: string }> {
  const { reachedUrl, pageModel, tab } = await replayAndSnapshot(model, prefix, creds, policy, { settle: true });
  const merged = mergeScreenInto(model, { ...pageModel, url: pageModel.url || reachedUrl }, tab ?? "");
  return { ...merged, reachedUrl };
}

// ---------------------------------------------------------------------------
// Text-assertion grounding — replace a guessed message with the real one
// ---------------------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Find the page's OWN spelling of `guess` — the substring of `raw` that matches once case,
 * whitespace and surrounding punctuation are ignored, returned with the page's real capitalisation
 * and punctuation intact.
 *
 * WHY THIS EXISTS. The corrector used to confirm a guess whenever `norm(page).includes(norm(guess))`
 * — a case- and whitespace-insensitive test. But the assertion it was validating compiles to
 * `toHaveText`/`toContainText`, which are case-SENSITIVE and (for `text_equals`) whole-element
 * exact. So `"THANK YOU FOR YOUR ORDER"` was stamped "confirmed against the live page" against a
 * page reading `"Thank you for your order!"`, and shipped verbatim into a test that could never
 * pass. The validator was more lenient than the thing it validated.
 *
 * This is NOT TD-39's case. TD-39 handles text that is ABSENT from the page and needs a candidate
 * found by keyword scan or structural diff. Here the text is present and merely shaped differently,
 * so the fix is to return the page's own spelling rather than go hunting for a replacement.
 *
 * Tolerance borrows TD-76's `matchOptionIndexFn` (`targetResolver.ts`) — trimmed and
 * case-insensitive — but deliberately NOT its bidirectional containment. That function compares
 * whole `<option>` labels, where "either direction" is safe; here the left-hand side is an
 * arbitrary line of page text, and `guess.includes(line)` matches every short fragment on the page.
 * Caught by the unit tests below: a nav line reading `"A"` is a substring of
 * `"thank you for your order"`, so it matched and — being the shortest candidate — won.
 * Edge punctuation is handled explicitly instead, which is the tolerance actually needed.
 *
 * Returns `null` when nothing matches, so the caller can fall through to TD-39's machinery.
 * Pure and exported so it is unit-testable without a browser.
 */
/**
 * Write a corrected string onto the terminal step's `target.text` — and onto `value` whenever the
 * step already carries one.
 *
 * Both halves matter and they are read by DIFFERENT parts of the generator: `target.text` becomes
 * the LOCATOR (`page.getByText(...)`) while `value` becomes the COMPARISON
 * (`toHaveText(comparisonValue(step))`, `generator.ts:26-29`). Correcting one and not the other
 * emits `expect(page.getByText(A)).toHaveText(B)` — a test that looks for one string and asserts a
 * different one. Extracted so both correction paths below share exactly one implementation rather
 * than two that can drift.
 *
 * `value` is set only when it was already defined, preserving the existing contract for assertion
 * kinds (`visible`/`hidden`) that never carry one.
 */
function writeTerminalText(ir: IR, text: string): IR {
  return {
    ...ir,
    steps: ir.steps.map((s, i) =>
      i === ir.steps.length - 1
        ? { ...s, target: { ...s.target, text }, ...(s.value !== undefined ? { value: text } : {}) }
        : s
    ),
  };
}

/** Drop leading/trailing non-alphanumerics — the trailing "!" that makes a guess and the page's
 *  own wording differ by punctuation alone. Interior punctuation is preserved. */
const stripEdgePunct = (s: string) =>
  s.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");

export function findVerbatim(raw: string, guess: string): string | null {
  const wanted = norm(guess);
  if (!wanted || !raw) return null;
  const wantedCore = stripEdgePunct(wanted);
  if (!wantedCore) return null;

  // How much longer than the guess a candidate may be and still be "the same message" — enough for
  // the punctuation and whitespace normalisation drops, not a whole extra sentence.
  const slack = Math.max(16, Math.ceil(wanted.length * 0.5));

  // Line-shaped first: a confirmation banner is one line, and a line boundary gives the message's
  // exact extent with no index arithmetic back through normalisation. Shortest wins — a parent
  // block can hold the message plus unrelated copy, and the tightest matching line is the message.
  let best: string | null = null;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const n = norm(trimmed);
    // Either the same string modulo case and edge punctuation, or a line that CONTAINS the guess
    // and is not materially longer than it. The length bound is what stops a whole-page
    // `textContent` blob being returned as "the message"; that case falls to the window scan.
    if (stripEdgePunct(n) === wantedCore || (n.includes(wanted) && trimmed.length <= wanted.length + slack)) {
      if (best === null || trimmed.length < best.length) best = trimmed;
    }
  }
  if (best !== null) return best;

  // `textContent` often carries no line breaks at all, so slide a window over the raw string and
  // return the first whose normalised core matches. Bounded by the guess's own length plus the
  // same slack, and the text is capped at 8000 chars upstream.
  for (let start = 0; start < raw.length; start++) {
    // Start on a real word character. Without this the scan happily begins on the punctuation
    // belonging to the PRECEDING sentence — on "…Complete!Thank you for your order!…" it returned
    // "!Thank you for your order", carrying another element's exclamation mark into the assertion.
    if (!/[\p{L}\p{N}]/u.test(raw[start])) continue;
    for (let len = wantedCore.length; len <= wanted.length + slack && start + len <= raw.length; len++) {
      const window = raw.slice(start, start + len).trim();
      if (stripEdgePunct(norm(window)) === wantedCore) return window;
    }
  }
  return null;
}

// A short, message-shaped line — the kind of thing a UI shows as a single banner or
// validation string, not a paragraph of body copy. Deliberately generic: this scans for
// "something that reads like a status message," not specifically failure or success
// wording, because grounding should work for both directions.
const MESSAGE_LIKE = /\b(invalid|error|incorrect|wrong|fail(s|ed|ure)?|denied|required|unable|cannot|success|welcome|congratulations|confirmed|complete[ds]?|already|must|please)\b/i;

function candidateMessageLines(pageText: string): string[] {
  return pageText
    .split("\n")
    .map(l => l.trim())
    .filter(l => l.length >= 4 && l.length <= 200 && MESSAGE_LIKE.test(l));
}

// A diff genuinely found nothing worth trusting once it needs to reject more than this many
// candidates as chrome — a real navigation between two structurally different pages (a new
// template, not just a form replaced by its own confirmation) can differ in dozens of lines,
// and picking among that many "new" lines is closer to guessing than grounding.
const MAX_DIFF_CANDIDATES = 15;

/**
 * Fallback candidate source for when `candidateMessageLines` (the keyword scan) finds nothing —
 * real confirmation copy doesn't always contain a MESSAGE_LIKE word. Caught in practice: a
 * WPForms "thank you" page reading "Thanks for contacting us! We will be in touch with you
 * shortly." contains none of MESSAGE_LIKE's vocabulary, so the keyword scan came up empty and
 * the wrong guess ("Message sent successfully") was left in place.
 *
 * Structural instead of another wording guess: whatever text is genuinely NEW on the page after
 * the triggering action — present in `afterText`, absent from `beforeText` — is a much stronger
 * signal than "does it contain one of these words," and doesn't need updating every time a site
 * phrases its confirmation differently.
 *
 * Two noise guards, since a real page navigation (this exact case: contact page -> a
 * DIFFERENT, undiscovered "thank you" page) can change more than just the confirmation line —
 * a different template's header/footer, a rotating "recent posts" widget, session-specific
 * chrome:
 *  - a candidate that appears verbatim as text on some OTHER page this run already discovered
 *    (via `page.markdown`, the rendered-text snapshot discovery already captured) is dropped —
 *    the same "persistent site-wide chrome isn't proof of anything" principle ir.ts's own
 *    prompt already states for assertion targets, applied here to candidate SOURCES instead.
 *  - if more than MAX_DIFF_CANDIDATES survive that filter, the diff is too noisy to trust —
 *    bail out entirely rather than guess among many plausible-looking new lines.
 */
function diffNewMessageLines(beforeText: string, afterText: string, appModel: AppModel): string[] {
  const beforeLines = new Set(beforeText.split("\n").map(l => norm(l.trim())).filter(Boolean));
  const seen = new Set<string>();
  const fresh: string[] = [];
  for (const raw of afterText.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed.length < 4 || trimmed.length > 200) continue;
    const key = norm(trimmed);
    if (!key || seen.has(key) || beforeLines.has(key)) continue;
    seen.add(key);
    fresh.push(trimmed);
  }
  if (!fresh.length) return [];

  const candidates = withoutModelledLines(fresh, appModel);
  if (candidates.length > MAX_DIFF_CANDIDATES) return [];
  return candidates;
}

/** `lines` minus any line some discovered page's markdown already holds (chrome, static form text). */
function withoutModelledLines(lines: string[], appModel: AppModel): string[] {
  const chromeCorpus = new Set<string>();
  for (const page of appModel.pages) {
    if (!page.markdown) continue;
    for (const line of page.markdown.split("\n")) {
      const key = lineKey(line);
      if (key) chromeCorpus.add(key);
    }
  }
  return lines.filter(l => !chromeCorpus.has(lineKey(l)));
}

/** True when the step is a terminal-style pure-text assertion: exactly the kind
 *  groundingError exempts (no role/name to check against the AppModel), and therefore the
 *  one kind whose asserted text is never verified against anything real. */
export function isPureTextAssertion(step: Step): boolean {
  if (step.action !== "assert") return false;
  const t = step.target;
  if (!t?.text || t.role || t.name) return false;
  return step.assertion === "visible" || step.assertion === "hidden"
    || step.assertion === "text_contains" || step.assertion === "text_equals";
}

/**
 * Replay the IR's steps up to (not including) its terminal assertion, read what the page
 * actually shows afterward, and check the asserted text against reality — correcting it
 * when it's wrong rather than just flagging it.
 *
 * This is the grounding groundingError() cannot do: it deliberately exempts pure-text
 * targets because a post-action banner isn't in the discovery snapshot, which is correct,
 * but it leaves the text itself as an unvalidated LLM guess. In practice that guess is
 * often wrong in a specific way — right general shape ("an error appeared"), wrong exact
 * wording (asserted "Your username is invalid!" when the real page said "Your password is
 * invalid!", because the username was in fact valid). assertionContradictsCase catches the
 * subset of that where the guess reads as SUCCESS wording on a case that should fail; it
 * cannot catch two failure-shaped strings just being the wrong one. This does, because it
 * checks against the real page instead of pattern-matching the guess.
 *
 * Best-effort and non-fatal by design: replay can fail for reasons that have nothing to do
 * with the assertion (site flakiness, a login that needs different creds this time), and
 * the existing pattern-based guards in ir.ts remain the safety net for whatever this can't
 * fix. Returns the same IR unchanged whenever it can't confidently improve on it.
 */
export async function groundTerminalTextAssertion(
  ir: IR, model: AppModel, creds?: Credentials, policy: CredentialPolicy = "full",
  /** Passed to the replay. toIR asks for `errorSignals` when `finalScreenErrors` already replayed the
   *  same prefix that way (TD-162), so the two share one walk instead of launching two browsers. */
  replayOptions: ReplayOptions = {},
): Promise<{ ir: IR; grounded: boolean; corrected: boolean }> {
  const last = ir.steps[ir.steps.length - 1];
  // Missing text is the expected result of a hidden assertion. Keep the original target for Playwright.
  if (!last || last.assertion === "hidden" || !isPureTextAssertion(last)) return { ir, grounded: false, corrected: false };

  const prefix = ir.steps.slice(0, -1);
  if (!prefix.length) return { ir, grounded: false, corrected: false };

  let pageText: string;
  let pageTextRaw: string;
  try {
    // Defaulted, not asserted: replayAndSnapshot's result is cached to disk by llmCache, and
    // only its in-memory half honours the TTL — a pre-`pageText` entry written before this
    // function existed is returned verbatim, forever. Without the default, norm() below
    // throws on it, outside this try, escaping toIR's loop instead of degrading to
    // "leave the assertion alone" like every other failure here.
    ({ pageText = "", pageTextRaw = "" } = await replayAndSnapshot(model, prefix, creds, policy, replayOptions));
  } catch (err: any) {
    console.log("[liveExtend] text-assertion grounding: replay failed, leaving assertion as-is:", err?.message ?? err);
    return { ir, grounded: false, corrected: false };
  }

  const assertedRaw = last.target!.text!;
  const asserted = norm(assertedRaw);

  // Judge against textContent — the same text the emitted toHaveText/toContainText will read —
  // falling back to the rendered text when a pre-`pageTextRaw` cache entry has none, so this can
  // only ever be as good as the old behaviour, never worse.
  let judgeText = pageTextRaw || pageText;

  // Not on the page yet? Replay once more, waiting for it, before calling the guess wrong: a
  // server's answer to the last click draws a moment later (run 2026-10-24T14-30-05-546Z-6cbf9b51
  // "corrected" three exact validation-rule messages away). One extra replay, only on a miss.
  if (asserted && findVerbatim(judgeText, assertedRaw) === null && !judgeText.includes(assertedRaw)) {
    try {
      console.log(`[liveExtend] text-assertion grounding: "${assertedRaw}" not on the page yet, replaying once more and waiting for it`);
      const again = await replayAndSnapshot(model, prefix, creds, policy, { ...replayOptions, waitForText: assertedRaw });
      if (again.pageText || again.pageTextRaw) {
        pageText = again.pageText ?? "";
        pageTextRaw = again.pageTextRaw ?? "";
        judgeText = pageTextRaw || pageText;
      }
      console.log(`[liveExtend] text-assertion grounding: after waiting, the text is ${judgeText.includes(assertedRaw) ? "there" : "still absent"}`);
    } catch (err: any) {
      console.log("[liveExtend] text-assertion grounding: waiting replay failed, using the first read:", err?.message ?? err);
    }
  }

  // TIER 1 — the guess appears VERBATIM, at the strictness the assertion will actually be judged
  // at. `text_equals` compiles to `toHaveText`, a WHOLE-ELEMENT exact match, so a guess that is
  // merely a substring of the page is not confirmed — "Thank you for your order" against an
  // element reading "Thank you for your order!" fails at run time, and treating it as confirmed
  // is the bug this whole function exists to close. A whole line is the closest proxy for "the
  // element's entire text" that body text affords. Every other eligible kind (`text_contains`,
  // `visible`) is substring-shaped, so plain containment is the right test for them.
  const wholeElementMatch = last.assertion === "text_equals";
  // For a substring-shaped assertion the RENDERED text counts too: textContent does not enter shadow
  // roots, where Lightning draws its toasts, so "was created" read as absent and was "corrected" into
  // the whole toast line, record number included (run 2026-10-25T10-28-59-649Z-7acbedab). The
  // candidates below are drawn from the rendered text, so a guess it contains is on the page.
  const verbatimHit = wholeElementMatch
    ? judgeText.split("\n").some((l) => l.trim() === assertedRaw)
    : judgeText.includes(assertedRaw) || pageText.includes(assertedRaw);
  if (asserted && verbatimHit) {
    return { ir, grounded: true, corrected: false };
  }

  // A flow that types a `{{uid}}` value names its record with a code the replay chose, not the code
  // the run will use, so any line read here can carry a record name the run will never show (the
  // Account run's correction to 'Account "Test Account - automated" was created' had one). Confirm
  // only; never correct.
  if (prefix.some((s) => hasRunToken(s.value))) {
    console.log("[liveExtend] text-assertion grounding: the flow types a run-token value — not correcting, leaving the assertion as written");
    return { ir, grounded: false, corrected: false };
  }

  // TIER 2 — NEAR MISS: it matches only once case/whitespace/punctuation are ignored. This is the
  // branch that used to return "confirmed" and ship a test that could never pass. The page is
  // showing this very message, just spelled differently, so correct to the page's own spelling
  // rather than hunting for a replacement via TD-39's machinery below.
  //
  // This is the reported failure: guess "THANK YOU FOR YOUR ORDER" against a page reading
  // "Thank you for your order!" — one string, three differences (case, trailing punctuation, and
  // exactness), each individually fatal to `toHaveText`.
  if (asserted) {
    const actual = findVerbatim(judgeText, assertedRaw);
    if (actual !== null && actual !== assertedRaw) {
      // States findVerbatim's ACTUAL tolerance, not the narrower one it looks like. Its line and
      // window scans both accept a candidate up to `max(16, ceil(guess.length * 0.5))` characters
      // longer than the guess (see findVerbatim above), so the correction can carry whole extra
      // words — the old claim that only presentation could differ stopped being true the moment
      // the slack allowed more than markup. The predicate itself is left unchanged on purpose;
      // the looseness it tolerates is filed as TECH_DEBT.md TD-115.
      console.log(
        `[liveExtend] text-assertion grounding: near miss, corrected "${assertedRaw}" -> "${actual}" ` +
        `(matched findVerbatim's case/punctuation/whitespace-insensitive scan, which also tolerates the ` +
        `page's spelling running up to max(16, half the guess) characters longer than the guess — so the ` +
        `correction can contain additional text, not only a respelling)`,
      );
      return { ir: writeTerminalText(ir, actual), grounded: true, corrected: true };
    }
    // Matched the page's own spelling exactly — same as tier 1, reached via the line/window scan.
    if (actual === assertedRaw) return { ir, grounded: true, corrected: false };
  }

  // TIER 3 — genuinely absent from the page. Fall through to TD-39's keyword scan and structural
  // diff, unchanged.

  // Not found — the asserted text doesn't match what the page actually shows. Look for a
  // real message-shaped line to correct it to, closest in length to the original guess
  // (the closest proxy available, without reintroducing a general string-similarity
  // matcher, for "probably the same message, differently worded").
  // A line the page already showed when discovery modelled it (form chrome such as
  // "* = Required Information") is not the outcome of the click; never correct to it.
  let candidates = withoutModelledLines(candidateMessageLines(pageText), model);
  let viaDiff = false;

  // The keyword scan found nothing — real confirmation copy doesn't always contain a
  // MESSAGE_LIKE word (see diffNewMessageLines' doc comment for the real example this was
  // written for). Fall back to a structural diff before giving up: replay one step earlier
  // (before whatever triggered this page state) and see what's genuinely new.
  if (!candidates.length && prefix.length > 1) {
    try {
      const { pageText: beforeText = "" } = await replayAndSnapshot(model, prefix.slice(0, -1), creds, policy);
      candidates = diffNewMessageLines(beforeText, pageText, model);
      if (candidates.length) {
        viaDiff = true;
        console.log(`[liveExtend] text-assertion grounding: keyword scan found nothing, structural diff found ${candidates.length} new line(s)`);
      }
    } catch (err: any) {
      console.log("[liveExtend] text-assertion grounding: before-state replay for structural diff failed, leaving assertion as-is:", err?.message ?? err);
    }
  }

  if (!candidates.length) {
    console.log("[liveExtend] text-assertion grounding: no message-shaped text found on the replayed page, leaving assertion as-is");
    return { ir, grounded: false, corrected: false };
  }
  const targetLen = last.target!.text!.length;
  // Diff candidates need a different tie-break than keyword candidates. The keyword path's
  // "closest to the original guess's length" is a reasonable proxy when every candidate is
  // already message-shaped (contains an error/success/etc. word) — but a diff candidate set
  // can legitimately contain more than one genuinely-new line (a real confirmation page often
  // has BOTH its message AND an incidental short link, e.g. "Click here to re-submit the
  // form"), and the wrong guess's length has no real relationship to either when the keyword
  // scan already came up empty. Prefer the LONGEST candidate instead: a confirmation sentence
  // is reliably the more substantial new content; a nav-adjacent action link is reliably
  // shorter. Caught in practice: length-to-guess picked "Click here to re-submit the form"
  // (34 chars, coincidentally close to a 26-char wrong guess) over the real 65-char
  // confirmation sentence.
  const best = viaDiff
    ? candidates.reduce((a, b) => (b.length > a.length ? b : a))
    : candidates.reduce((a, b) =>
        Math.abs(b.length - targetLen) < Math.abs(a.length - targetLen) ? b : a
      );

  console.log(`[liveExtend] text-assertion grounding: corrected "${last.target!.text}" -> "${best}"`);
  return { ir: writeTerminalText(ir, best), grounded: true, corrected: true };
}

/**
 * TD-162 (HOLLOW_PASS_GUARDS_ENABLED): the error markers the page itself shows on the screen a case
 * ENDS on, after every step before its final assertion (all of them, when the last step is not one).
 * toIR asks this of a positive case before accepting its IR, whatever kind of final assertion it has:
 * a form error marked on that screen is the structural proof that the flow did not succeed, so no
 * assertion there can make the case pass. Without it, run 8e01a75f's re-check skips the error and
 * lands on any other message on the screen, its sidebar's "Fully refundable…" line.
 *
 * The replay is the one `groundTerminalTextAssertion` makes for the same prefix when it is given
 * `errorSignals` too, so the two share one walk. Best-effort, like that re-check: a replay that fails
 * reports no errors and leaves every other guard in place.
 */
export async function finalScreenErrors(
  ir: IR, model: AppModel, creds?: Credentials, policy: CredentialPolicy = "full",
): Promise<ErrorMarker[]> {
  const prefix = ir.steps.at(-1)?.action === "assert" ? ir.steps.slice(0, -1) : ir.steps;
  if (!prefix.length) return [];
  try {
    return errorMarkersOf(await replayAndSnapshot(model, prefix, creds, policy, { errorSignals: true }));
  } catch (err: any) {
    console.log("[liveExtend] final-screen error check: replay failed, no errors read:", err?.message ?? err);
    return [];
  }
}
