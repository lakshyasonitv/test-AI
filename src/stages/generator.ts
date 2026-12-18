import type { IR, Step } from "../schema/ir.js";
import {
  resolveCode as locator, frameRootCode,
  DOM_ORDER_FIELD_JS, DIALOG_PICK_JS, FIELD_SELECTOR, VISIBLE_DIALOG_SELECTOR,
  SELECTABLE_JS, OPTION_PROBE_JS, MATCH_OPTION_INDEX_JS, OPTION_ERROR_JS, SELECT_TIMEOUT_MS,
} from "./targetResolver.js";
import { isAuthTriggeringStep } from "./authSettle.js";
import { isEnvValueRef, kindOfEnvVar } from "./credentials.js";
import { personaDef, personaProblems, personasUsed, SESSION_RESET_CODE, startsPersonaBlock } from "./personas.js";
import { FRONTDOOR_ENV, SECOND_USER_ENV, isFrontdoorRef, isSecondUserRef, personaFrontdoorEnv, personaFrontdoorSlug, recordRefIndex, recordRefObject, SF_DUPLICATE_CLOSE, SF_DUPLICATE_WARNING, SF_LOGIN_ERROR, SF_LOGIN_FORM, SF_RECORD_PAGES_JS } from "./salesforceFrontdoor.js";
import { hasRunToken, isNamedToggle, RESOLVE_RUN_TOKENS_JS, SHOWN_NUMBER_JS } from "../text.js";
import { otpPauseEnabled } from "../otpPrompts.js";

const q = (s: string) => JSON.stringify(s);

/**
 * How long ONE emitted assertion or action may wait. Was `10000` written out 15 times.
 *
 * Read at generation time and baked into the spec, because the spec is a standalone file that
 * shares nothing with the pipeline (DECISIONS.md D-06) — it cannot read this process's env when
 * Playwright later runs it.
 *
 * Deliberately NOT applied to `SAFE_CLICK_HELPER`'s fallback ladder. Those 2s/3s/5s values are not
 * a generic "how long to wait" — they are a bounded worst case, tuned in TECH_DEBT.md TD-36 after
 * an unbounded ladder reached ~113s for a single click and blew the executor's kill timer. Scaling
 * them with this knob would re-open that.
 */
/** ACTION_SETTLE_ENABLED (default off): wrap every click in armActionSettle (a ~350 ms grace + navigation wait). */
function actionSettleEnabled(): boolean { return process.env.ACTION_SETTLE_ENABLED === "true"; }
const ASSERT_TIMEOUT_MS = Number(process.env.ASSERTION_TIMEOUT_MS) || 10_000;

/** The code for a fill/select value. A user's own credential arrives as an env-reference
 *  sentinel rather than the literal, so it is emitted as a `process.env` read — the spec file
 *  lives under runs/, which the server serves publicly, and must never contain the secret.
 *  The env var name comes from a fixed two-item allowlist, never from LLM or user text. */
const valueCode = (value: string | undefined): string => {
  const envVar = isEnvValueRef(value);
  if (envVar) return `process.env.${envVar} ?? ""`;
  // Run tokens ({{uid}}, {{phone}}, {{date:+N:locale}}) are resolved when the spec RUNS, from one
  // RUN_CTX per run (declared in the header when used), never when the IR was compiled.
  if (hasRunToken(value)) return `resolveRunTokens(${q(value ?? "")}, RUN_CTX)`;
  return q(value ?? "");
};
import { VacuousAssertionError } from "./vacuousAssertionError.js";
export { VacuousAssertionError };

const escapeRe = (s: string) =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Comparison value for the assertions that need one. Accepts target.url for url_contains
 *  because the IR prompt's own examples put the path there; ir.ts normalizes it too, so
 *  this is belt-and-braces. Empty is never OK — see emitAssert. */
function comparisonValue(step: Step): string {
  if (step.assertion === "url_contains") return step.value ?? step.target?.url ?? "";
  return step.value ?? "";
}

function emitAssert(step: Step): string {
  const t = step.target!;

  // An empty comparison value silently turns into `toHaveURL(new RegExp(""))` or
  // `toContainText("")` — assertions that match anything and therefore verify nothing.
  // A test that always passes is worse than one that fails: it reports a green verdict
  // the user has no reason to doubt. Fail loudly instead of lying quietly.
  if (step.assertion === "url_contains" || step.assertion === "text_contains" ||
      step.assertion === "text_equals" || step.assertion === "title_contains" ||
      step.assertion === "title_equals" || step.assertion === "opens_url_contains" || step.assertion === "count_equals" ||
      step.assertion === "alert_contains") {
    if (!comparisonValue(step).trim()) {
      throw new VacuousAssertionError(
        `Step ${step.id}: "${step.assertion}" has no comparison value, which would assert ` +
        `nothing at all (it matches any page). Refusing to emit a vacuous assertion.`
      );
    }
  }

  // "This text is shown on the page", with no element named: what the recorder saves when a person
  // (or a live trial) checks text that has no nameable control of its own (recorder.ts assert_text).
  // It used to reach `t.role` below with no target and throw, so such a recording could be saved but
  // neither previewed as a script nor replayed. The text must be VISIBLE, not merely in the DOM, and
  // `.and(':visible')` comes BEFORE `.first()`: a hidden copy earlier in the DOM (a collapsed tab, a
  // template) would otherwise be the one polled, and the check would fail on a page that shows the
  // text (the same order rule as case "visible" below).
  if (!t && (step.assertion === "text_contains" || step.assertion === "text_equals")) {
    const exact = step.assertion === "text_equals" ? ", { exact: true }" : "";
    return `  await expect(page.getByText(${valueCode(comparisonValue(step))}${exact}).and(page.locator(':visible')).first()).toBeVisible({ timeout: ${ASSERT_TIMEOUT_MS} });`;
  }

  // A record field's VALUE (Target.field, Phase A): read inside that field's own block, never as text
  // anywhere on the page. See SF_FIELD_HELPER.
  if (t?.field && (step.assertion === "text_contains" || step.assertion === "text_equals")) {
    return `  await sfFieldValue(page, ${q(t.field)}, ${valueCode(comparisonValue(step))}, ${q(step.assertion === "text_equals" ? "equals" : "contains")});`;
  }
  // A record field's PRESENCE (Target.field, visible): its label EXACTLY. getByText("SLA") also
  // matches the always-shown "SLA Expiration Date", which made a Dynamic Forms check pass hollow.
  // A calculated field (formula, roll-up) the request asks to verify: the value it SHOWS is read and recorded,
  // and the API check compares it with the value Salesforce computed (salesforceOracles.calculatedChecks).
  if (t?.field && step.assertion === "visible" && /^sf-calc-/.test(step.id)) {
    return `  await sfFieldShown(page, ${q(t.field)});`;
  }
  if (t?.field && step.assertion === "visible") {
    return `  await expect(page.getByText(${q(t.field)}, { exact: true }).and(page.locator(':visible')).first()).toBeVisible({ timeout: ${ASSERT_TIMEOUT_MS} });`;
  }

  switch (step.assertion) {
    // An exact number of visible elements with this role and name (an agent run's count check).
    case "count_equals":
      if (t.css) {
        const css = hasRunToken(t.css) ? `resolveRunTokens(${q(t.css)}, RUN_CTX)` : q(t.css);
        return `  await expect(${frameRootCode(t)}.locator(${css})).toHaveCount(${Number(step.value) || 0}, { timeout: ${ASSERT_TIMEOUT_MS} });`;
      }
      return `  await expect(page.getByRole(${q(t.role ?? "")} as any, { name: ${q(t.name ?? "")}, exact: true }).and(page.locator(':visible'))).toHaveCount(${Number(step.value) || 0}, { timeout: ${ASSERT_TIMEOUT_MS} });`;
    case "visible": {
      // .and(page.locator(':visible')) narrows to elements Playwright considers visible RIGHT
      // NOW, evaluated at query time, before toBeVisible()'s own poll starts. Without it, a
      // locator that matches more than one same-named element (a real page's <option> inside a
      // collapsed dropdown, alongside the intended visible one) can resolve to a hidden
      // candidate and poll forever waiting for something it never asked to become visible.
      // Reproduced directly: getByText("Amazon") matched a hidden <option> in a dropdown menu
      // instead of the real, visible "Amazon" text elsewhere on the page. Scoped to "visible"
      // only — hidden/enabled/disabled/click/fill all depend on matching the SAME element the
      // step already resolved, not filtering it out.
      //
      // NOT .filter({ visible: true }) — that reads like the obvious API but isn't real:
      // Locator.filter() in this project's pinned Playwright (1.49.0) only accepts
      // has/hasNot/hasText/hasNotText. Passing `visible` is silently ignored, not an error —
      // verified directly against the type declarations AND with a real headless-browser run
      // (a hidden and a visible "Amazon" both still matched with `.filter({visible:true})`,
      // count stayed 3 either way). `.and(page.locator(':visible'))` — Playwright's `:visible`
      // pseudo-class intersected via `.and()` — is the real, verified mechanism: the same test
      // dropped the hidden match and kept the one visible "Amazon".
      //
      // Order matters and resolveCode()'s own output already narrows to one candidate for two
      // of its three shapes: text/label/placeholder/testId targets end in a hardcoded
      // `.first()`, and a css target ends in `.first()`/`.nth(N)`. Appending .and() AFTER that
      // narrowing doesn't exclude a hidden element in favor of a visible one — it locks onto
      // whichever candidate DOM order put first, and if THAT one is hidden, intersecting it
      // with :visible afterward just empties the locator (a confusing "resolved to 0" instead
      // of correctly finding the visible sibling) — verified directly: the hidden-option-first
      // test case above resolves to 0 with .and() after .first(), and to the real visible match
      // with .and() before .first(). Inserting it BEFORE the trailing .first()/.nth() — so the
      // visible subset is chosen from first, and only then narrowed — is the only order that
      // works. The role+name path via locate() has no such trailing modifier (it already
      // resolves to one specific element internally), so .and() is simply appended there.
      const raw = locator(t);
      const narrowed = raw.match(/^(.*)(\.first\(\)|\.nth\(\d+\))$/);
      // The :visible operand must hang off the SAME root as the target: Locator.and() refuses
      // two locators from different frames. `page` whenever the target has no frame.
      const visibleRoot = frameRootCode(t);
      const withFilter = narrowed
        ? `${narrowed[1]}.and(${visibleRoot}.locator(':visible'))${narrowed[2]}`
        : `${raw}.and(${visibleRoot}.locator(':visible'))`;
      return `  await expect(${withFilter}).toBeVisible({ timeout: ${ASSERT_TIMEOUT_MS} });`;
    }

    case "hidden":
      // Only when the step NAMED its target: assertGone compares that name against the element's
      // current label, and with no name there is nothing to compare. See TD-95 on the helper.
      return t.name
        ? `  await assertGone(${locator(t)}, ${q(t.name)});`
        : `  await expect(${locator(t)}).toBeHidden({ timeout: ${ASSERT_TIMEOUT_MS} });`;

    case "enabled":
      return `  await expect(${locator(t)}).toBeEnabled({ timeout: ${ASSERT_TIMEOUT_MS} });`;

    case "disabled":
      return `  await expect(${locator(t)}).toBeDisabled({ timeout: ${ASSERT_TIMEOUT_MS} });`;

    // A dropdown needs its SELECTED option compared, never the element's own text. Proven in a
    // real browser: `textContent` of a <select> is every option concatenated —
    // "Name (A to Z)Name (Z to A)Price (low to high)" — so `toHaveText("Name (A to Z)")` cannot
    // ever match, and `toContainText` matches whichever option happens to exist rather than the
    // one chosen, which is worse: it passes while verifying nothing.
    //
    // Observed on a real saucedemo run: "Assert 'Sort products' text is 'Name (A to Z)'" failed
    // with exactly that concatenation in the error. Every dropdown assertion on every site hits
    // this.
    case "text_equals":
      return t.role === "combobox"
        ? `  await assertChoice(${locator(t)}, ${valueCode(comparisonValue(step))}, "equals");`
        : `  await expect(${locator(t)}).toHaveText(${valueCode(comparisonValue(step))}, { timeout: ${ASSERT_TIMEOUT_MS} });`;

    case "text_contains":
      return t.role === "combobox"
        ? `  await assertChoice(${locator(t)}, ${valueCode(comparisonValue(step))}, "contains");`
        : `  await expect(${locator(t)}).toContainText(${valueCode(comparisonValue(step))}, { timeout: ${ASSERT_TIMEOUT_MS} });`;

    case "url_contains": {
      // A record page of some objects is /lightning/r/<record id>/view, with no object name (Service Territory,
      // Work Order: run 2026-11-13T19-31-38-442Z-c26faa54 waited for "/lightning/r/ServiceTerritory/" on a saved
      // record), so the record id stands in for the name.
      const rec = /^\/lightning\/r\/(\w+)\/?$/.exec(comparisonValue(step).trim());
      const pattern = rec ? `/lightning/r/(${rec[1]}|[A-Za-z0-9]{15,18})/` : escapeRe(comparisonValue(step));
      return `  await expect(page).toHaveURL(new RegExp(${q(pattern)}), { timeout: ${ASSERT_TIMEOUT_MS} });`;
    }

    // Page-level, like url_contains — asserts against <title> metadata, never body text.
    // Exists so "verify the page title is X" has a correct compilation target at all; without
    // it the step degraded to a body-text search for a string that only lives in <title>.
    case "title_contains":
      return `  await expect(page).toHaveTitle(new RegExp(${q(
        escapeRe(comparisonValue(step))
      )}), { timeout: ${ASSERT_TIMEOUT_MS} });`;

    case "title_equals":
      return `  await expect(page).toHaveTitle(${q(comparisonValue(step))}, { timeout: ${ASSERT_TIMEOUT_MS} });`;

    // Page-level: the alert the nearest earlier non-assert step raised. The listener was armed BEFORE
    // that step (generateSpec: alertArmIndexes), so the alert is caught however fast it fires.
    case "alert_contains":
      return `  await expectAlert(page, ${valueCode(comparisonValue(step))}, ${ASSERT_TIMEOUT_MS});`;

    // Clicks the link and reads the addresses it opens: in a new tab (a custom link's "new window") or
    // this page. Every page request is kept, redirects included, so the link's own address counts even
    // when the far site forwards elsewhere, or never answers.
    case "opens_url_contains":
      return [
        `  {`,
        `    const asked = [];`,
        // Salesforce sends a custom link through its own redirect page (servlet.ExternalRedirect?url=<the
        // link's address, encoded>; run 2026-11-13T08-06-12-676Z-f25337ed): that address counts too.
        `    const onRequest = (r) => {`,
        `      if (!r.isNavigationRequest()) return;`,
        `      asked.push(r.url());`,
        `      try { const u = new URL(r.url()); if (/ExternalRedirect/i.test(u.pathname) && u.searchParams.get("url")) asked.push(u.searchParams.get("url")); } catch { /* not a URL */ }`,
        `    };`,
        `    page.context().on("request", onRequest);`,
        `    let clickable = ${locator(t)};`,
        // A record's button that is not in its header is under "Show more actions" (Lightning shows the
        // first few only), as a menu item of the same name.
        // And the other way round: a menu item the header shows as a button of its own.
        ...(t.role === "menuitem" && t.name ? [
          `    if (!(await clickable.isVisible().catch(() => false))) {`,
          `      const direct = page.getByRole("button", { name: ${q(t.name)}, exact: true }).first();`,
          `      if (await direct.isVisible().catch(() => false)) { await page.keyboard.press("Escape").catch(() => {}); clickable = direct; }`,
          `    }`,
        ] : []),
        ...(t.role === "button" && t.name ? [
          `    if (!(await clickable.isVisible().catch(() => false))) {`,
          `      const more = page.getByRole("button", { name: "Show more actions", exact: true }).first();`,
          `      if (await more.isVisible().catch(() => false)) {`,
          `        await more.click();`,
          `        clickable = page.getByRole("menuitem", { name: ${q(t.name)}, exact: true }).first();`,
          `      }`,
          `    }`,
        ] : []),
        `    const [opened] = await Promise.all([`,
        `      page.context().waitForEvent("page", { timeout: 15000 }).catch(() => null),`,
        `      clickable.click({ timeout: ${ASSERT_TIMEOUT_MS} }),`,
        `    ]);`,
        `    const where = opened ?? page;`,
        `    try {`,
        `      await expect.poll(() => [...asked, where.url()].join("\\n"), { timeout: 20000 }).toMatch(new RegExp(${q(escapeRe(comparisonValue(step)))}));`,
        `    } finally {`,
        `      page.context().off("request", onRequest);`,
        `      test.info().annotations.push({ type: "opened-url", description: [...asked, where.url()].join(" -> ").slice(0, 1000) });`,
        `      if (opened) await opened.close().catch(() => {});`,
        `    }`,
        `  }`,
      ].join("\n");

    default:
      throw new Error(`Unknown assertion: ${step.assertion}`);
  }
}

// -----------------------------------------------------------------------------
// Dropdown assertion helper
// -----------------------------------------------------------------------------

/**
 * Assert what a dropdown is SHOWING, for both shapes a combobox comes in.
 *
 * Branches on what the element really is, the same way `choose()` does for the select action
 * (TD-70): a native `<select>` has `<option>` children and `option:checked` is its current value;
 * a React/custom combobox is an `<input role="combobox">` with no options at all, where the input's
 * value is what the user sees; a button-style combobox (Lightning picklist) shows it as its text.
 *
 * Deliberately no `page.evaluate` with a named callback — TD-40's `__name` trap makes one a
 * runtime-only failure. The tag read is a bare arrow, as in `choose()`.
 */
const ASSERT_CHOICE_HELPER = `
async function assertChoice(loc, expected, mode) {
  const chosen = loc.locator("option:checked");
  if (await chosen.count() > 0) {
    if (mode === "equals") await expect(chosen).toHaveText(expected, { timeout: ${ASSERT_TIMEOUT_MS} });
    else await expect(chosen).toContainText(expected, { timeout: ${ASSERT_TIMEOUT_MS} });
    return;
  }
  // A Lightning picklist is a <button role="combobox">: no value to read ("Not an input element"),
  // the chosen option is its visible text.
  const tag = await loc.evaluate(el => el.tagName, null, { timeout: ${ASSERT_TIMEOUT_MS} }).catch(() => "INPUT");
  if (!/^(INPUT|SELECT|TEXTAREA)$/i.test(tag)) {
    if (mode === "equals") await expect(loc).toHaveText(expected, { useInnerText: true, timeout: ${ASSERT_TIMEOUT_MS} });
    else await expect(loc).toContainText(expected, { useInnerText: true, timeout: ${ASSERT_TIMEOUT_MS} });
    return;
  }
  const pattern = mode === "equals"
    ? expected
    : new RegExp(expected.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&"));
  await expect(loc).toHaveValue(pattern, { timeout: ${ASSERT_TIMEOUT_MS} });
}
`;

/**
 * `toBeHidden`, but when it fails it says whether the element was RENAMED rather than removed.
 *
 * TECH_DEBT.md TD-95. Discovery records an element's accessible name as its identity, and on real
 * sites that name often encodes STATE: saucedemo's cart is `aria-label="Cart, empty"` and becomes
 * "Cart, 1 item" the moment something is added. The model is shown that name and reasons correctly
 * from it -- after adding an item, "Cart, empty" should no longer be showing -- but `resolveCode`
 * resolves `css` first (it must; it is the only thing that makes icon-only controls addressable),
 * so the locator ignores the name and matches an element that is ALWAYS present. The assertion can
 * never pass, and the run reports a failure against a site that is working.
 *
 * This does not fix that. It makes the failure TRUE: the state did change, the test just expressed
 * it as "the element disappears" instead of "the label changes". Turning that into a specific
 * sentence costs nothing -- no tokens, no LLM call, no second page -- and `extractFailureDetail`
 * takes the FIRST line of the message as the error shown on the card, so the first line is the
 * finding rather than Playwright's generic timeout.
 *
 * WHY IT LIVES IN THE SPEC AND NOT IN failureAnalysis.ts: the page only exists inside this process.
 * `executePlaywright` spawns the runner and reads `result.json` afterwards, by which time the
 * browser is gone, and Playwright's own `toBeHidden` message carries the locator and "Received:
 * visible" but never the element's current label. The question is only answerable while the page is
 * still open, which is here.
 *
 * `aria-label` then text is a deliberate approximation of the accessible name, not the full ARIA
 * computation -- it is what this class of label is actually built from, and a wrong guess here can
 * only omit the extra sentence, never change a verdict. Emitted only when the step names its
 * target: with no name there is nothing to compare and the plain assertion is used.
 *
 * No `page.evaluate` (TD-40's `__name` trap) and no inner named functions -- `getAttribute` and
 * `textContent` answer this through the ordinary locator API.
 */
const ASSERT_GONE_HELPER = `
async function assertGone(loc, namedAs) {
  try {
    await expect(loc).toBeHidden({ timeout: ${ASSERT_TIMEOUT_MS} });
    return;
  } catch (err) {
    let now = null;
    try {
      now = await loc.getAttribute("aria-label");
      if (!now) now = await loc.textContent();
      if (now) now = now.trim().replace(/\\s+/g, " ");
    } catch (probeFailed) {
      now = null;
    }
    if (now && namedAs && now !== namedAs) {
      throw new Error(
        'Still on the page, but now labelled "' + now + '" instead of "' + namedAs +
        '" -- the label changed rather than the element disappearing.\\n' +
        'The state this step was checking DID change. Assert on what the label becomes, ' +
        'not on the element vanishing.\\n\\n' +
        (err && err.message ? err.message : String(err))
      );
    }
    throw err;
  }
}
`;

// -----------------------------------------------------------------------------
// Record pages reached (Phase D cleanup, org-connection specs only)
// -----------------------------------------------------------------------------

/** Runs in the page (an init script, a plain string so no transform touches it): every success toast
 *  "<Object> "<name>" was created." is handed once to the spec's __tbToast. A quick action (Contact's
 *  "New Case") never opens the record it made, so its toast is the only place the record is named
 *  (salesforceOracles.ts toastCreated looks its id up). */
export const SF_TOAST_WATCH_JS = `(() => {
  const seen = new Set();
  new MutationObserver(() => {
    for (const el of document.querySelectorAll(".forceToastMessage, .slds-notify_toast, [role=alert], [role=status]")) {
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (!/ was created\\./.test(t) || seen.has(t) || typeof window.__tbToast !== "function") continue;
      seen.add(t);
      window.__tbToast(t);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
})();`;

// After a Save, Lightning often lands on /lightning/r/<Id>/view with no object in the URL: the record
// tracker names it from the create form before it (run 2026-11-10T12-38-44-987Z-c98c9e72 recorded the
// Account it went back to and missed the Opportunity it created). Insertion order = creation order,
// which cleanup reverses so children go before their parents.
/** A record action that is not on the page: given 5 s to show, then looked for under the record's "Show
 *  more actions" menu. The menu item when it is there; null otherwise (the menu closed again), and the
 *  caller clicks as usual. */
const SF_MORE_ITEM_HELPER = `async function sfMoreItem(page, loc, name) {
  if (await loc.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) return null;
  const more = page.getByRole("button", { name: "Show more actions", exact: true }).first();
  if (!(await more.isVisible().catch(() => false))) return null;
  await more.click();
  const item = page.getByRole("menuitem", { name, exact: true }).first();
  if (await item.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) return item;
  await page.keyboard.press("Escape").catch(() => {});
  return null;
}`;

const SF_RECORDS_HELPER = `const SF_RECORDS = new Set();
let SF_CREATED = {};
let SF_TOASTS = [];
test.beforeEach(async ({ page }) => {
  SF_TOASTS = [];
  await page.exposeFunction("__tbToast", (t) => { SF_TOASTS.push(String(t)); }).catch(() => {});
  await page.addInitScript(${JSON.stringify(SF_TOAST_WATCH_JS)}).catch(() => {});
  const made = (${SF_RECORD_PAGES_JS})();
  SF_CREATED = made.made();
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    made.visit(frame.url());
    for (const [object, ids] of Object.entries(made.made())) for (const id of ids) SF_RECORDS.add(object + "/" + id);
    const m = /\\/lightning\\/r\\/([A-Za-z][A-Za-z0-9_]*)\\/([A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?)\\/view/.exec(frame.url());
    if (m) SF_RECORDS.add(m[1] + "/" + m[2]);
  });
});
test.afterEach(() => {
  test.info().annotations.push({ type: "sf-records", description: JSON.stringify([...SF_RECORDS]) });
  test.info().annotations.push({ type: "sf-created", description: JSON.stringify(SF_CREATED) });
  test.info().annotations.push({ type: "sf-toasts", description: JSON.stringify(SF_TOASTS) });
});`;

/**
 * Phase A: "go back to the <n>th <Object> record this test created" (recordRef). The records this
 * browser creates are noted as it goes (the replay notes them the same way, liveExtend.ts), and the
 * step opens that one: never another record of the object.
 */
const SF_OPEN_RECORD_HELPER = `let sfRecordPages = null;
test.beforeEach(({ page }) => {
  sfRecordPages = (${SF_RECORD_PAGES_JS})();
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) sfRecordPages.visit(frame.url()); });
});
async function sfOpenRecord(page, base, object, n) {
  const id = sfRecordPages && sfRecordPages.created(object, n);
  if (!id) throw new Error("No " + object + " record this test created (number " + n + ") was reached earlier in this test, so there is none to go back to.");
  await page.goto(base + "/lightning/r/" + object + "/" + id + "/view", { waitUntil: "domcontentloaded", timeout: 15000 });
}`;

/**
 * Does a record field's shown text hold `expected`? `lines` is the field block's text by line; the
 * label and the pencil's "Edit <label>" are not the value. Numbers compare as numbers, so "5000",
 * "5,000" and "$5,000.00" agree and "100" never matches "$1,000.00". Exported for its tests.
 */
export const SF_FIELD_MATCH_JS = `(lines, label, expected, mode) => {
  const num = ${SHOWN_NUMBER_JS};
  const shown = lines.map((l) => String(l).replace(/\\s+/g, " ").trim())
    .map((l) => l.startsWith(label + " ") ? l.slice(label.length + 1) : l)
    .filter((l) => l && l !== label && l !== "Edit " + label);
  const want = num(expected);
  if (want !== null) {
    // A whole-number field (Account's Annual Revenue is currency with no decimals) shows the typed
    // 2500000.75 as "$2,500,001" (run 2026-11-13T19-57-24-341Z-d9e0ee3e); the API still holds 2500000.75.
    const same = (t) => {
      const n = num(t);
      return n === want || (n !== null && !Number.isInteger(want) && n === Math.round(want) && !/[.,]\\d{1,2}(?!\\d)/.test(t));
    };
    return shown.some((l) => same(l)
      || (mode !== "equals" && (l.match(/\\d[\\d.,]*/g) || []).some((x) => same(x))));
  }
  const e = String(expected).replace(/\\s+/g, " ").trim();
  return shown.some((l) => mode === "equals" ? l === e : l.includes(e));
}`;

/**
 * Phase A: assert a record field's VALUE (Target.field) inside the field's own block: Lightning's
 * record layout item, a highlights-panel item or an SLDS form element whose label is exactly `label`.
 * A bare getByText("$5,000.00") could be another field's (the Opportunity's own Amount, say).
 */
const SF_FIELD_HELPER = `const sfFieldMatch = ${SF_FIELD_MATCH_JS};
async function sfFieldValue(page, label, expected, mode) {
  const items = page.locator("records-record-layout-item, records-highlights-details-item, .slds-form-element");
  const exact = items.filter({ has: page.getByText(label, { exact: true }) });
  // The page may put the object's word in front of the org's label ("Lead Status" for Lead's "Status"):
  // used only when no field has the label itself, and only when exactly one field reads that way.
  const esc = label.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
  const prefixed = items.filter({ has: page.getByText(new RegExp("^\\\\S+ " + esc + "$")) });
  const deadline = Date.now() + ${ASSERT_TIMEOUT_MS};
  let seen = [];
  for (;;) {
    seen = [];
    // Only VISIBLE blocks count: the record page also holds hidden ones (run 2026-11-10T10-49-45-594Z-b4e80721
    // had a hidden "Status" block, so the visible "Lead Status" was never read).
    const visible = async (loc) => {
      const out = [];
      const n = await loc.count().catch(() => 0);
      for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible().catch(() => false)) out.push(loc.nth(i));
      return out;
    };
    let blocks = await visible(exact);
    if (blocks.length === 0) blocks = await visible(prefixed);
    // The other way round: the case says "Account Type", the page says "Type" (run
    // 2026-11-10T14-58-33-406Z-bf759d61). ponytail: any first word, only when nothing closer is visible.
    if (blocks.length === 0 && /\\s/.test(label)) blocks = await visible(items.filter({ has: page.getByText(label.replace(/^\\S+\\s+/, ""), { exact: true }) }));
    for (const block of blocks) {
      // A checkbox field shows a tick, no text: "true" / "false" is read from the box itself (a flow's
      // "sets IsEscalated = true").
      const box = block.locator('input[type="checkbox"], [role="checkbox"], img[alt="True"], img[alt="False"]').first();
      if (/^(true|false)$/i.test(expected) && await box.count().catch(() => 0)) {
        const alt = await box.getAttribute("alt").catch(() => null);
        const on = alt ? alt === "True" : await box.isChecked().catch(async () => (await box.getAttribute("aria-checked")) === "true");
        if (String(on) === expected.toLowerCase()) return;
        seen.push(on ? "ticked" : "not ticked");
        continue;
      }
      const lines = ((await block.innerText({ timeout: 1000 }).catch(() => "")) || "").split("\\n");
      if (sfFieldMatch(lines, label, expected, mode)) return;
      seen.push(lines.map((l) => l.trim()).filter(Boolean).join(" / "));
    }
    if (Date.now() >= deadline) break;
    await page.waitForTimeout(250);
  }
  throw new Error('The "' + label + '" field does not show "' + expected + '": ' + (seen.length
    ? "it shows " + seen.map((s) => '"' + s + '"').join(", ") : 'no visible field labelled "' + label + '" is on the page') + ".");
}`;

/** A calculated field's shown value, read from its own block on the record page and recorded as the
 *  "sf-shown" annotation; the API check compares it with the value Salesforce computed. The field must
 *  be on the page: no block = the check fails here. */
const SF_FIELD_SHOWN_HELPER = `async function sfFieldShown(page, label) {
  const items = page.locator("records-record-layout-item, records-highlights-details-item, .slds-form-element");
  const block = items.filter({ has: page.getByText(label, { exact: true }) }).and(page.locator(':visible')).first();
  await expect(block).toBeVisible({ timeout: ${ASSERT_TIMEOUT_MS} });
  const lines = ((await block.innerText({ timeout: 1000 }).catch(() => "")) || "").split("\\n").map((l) => l.trim()).filter(Boolean);
  const shown = lines.filter((l) => l !== label && !/^Edit /.test(l)).join(" ");
  test.info().annotations.push({ type: "sf-shown", description: JSON.stringify({ label, shown }) });
}`;

/** Scrolls down a screen at a time until `text` shows, so a lazily drawn section exists before it is
 *  checked (and a "hidden" check has really looked everywhere). A mouse wheel, not window.scrollBy:
 *  Lightning record pages often scroll an inner region, where the window never moves. */
const SF_REVEAL_HELPER = `async function sfReveal(page, text, ready) {
  // ready: an element that exists only once the section has finished loading (a related list's own
  // menu appears well after its heading), so the wait goes on until that, not just the heading.
  const wanted = ready || page.getByText(text).first();
  const view = page.viewportSize() || { width: 1280, height: 720 };
  await page.mouse.move(view.width / 2, view.height * 0.7).catch(() => {});
  for (let i = 0; i < (ready ? 30 : 12); i++) {
    if (await wanted.isVisible().catch(() => false)) return;
    await page.mouse.wheel(0, view.height * 0.8).catch(() => {});
    await page.waitForTimeout(ready ? 700 : 300);
  }
}`;

/** Salesforce's duplicate-rule warning ("Similar Records Exist") opens upward from a form's footer
 *  and covers the fields under it; typing into one then waits until the run is killed (run
 *  2026-11-03T05-07-28-369Z-388aa153, Billing Zip). It is a warning, not a block: closed before each
 *  step of an org-connection test, the Save still goes through. Same names as liveExtend's replay. */
/** A date-time field is a Date box and a Time box inside a lightning-datetimepicker whose legend is the field's
 *  label; a form has several (Service Appointment: Earliest Start Permitted, Due Date), every box named just
 *  "Date" or "Time" (runs 2026-11-13T18-30-28-619Z-653368f1, 18-35-51-793Z-df1af5e4). The value is
 *  "<date> <time>", each in the user's format. Same logic as liveExtend's sfDateTimeLive. */
const SF_DATETIME_HELPER = `async function sfDateTime(page, label, value) {
  const v = String(value).trim();
  const at = v.indexOf(" ");
  const date = at < 0 ? v : v.slice(0, at);
  const time = at < 0 ? "" : v.slice(at + 1).trim();
  const want = label.split("*").join("").trim().toLowerCase();
  const pickers = page.locator("lightning-datetimepicker");
  await pickers.first().waitFor({ timeout: 10000 });
  let box;
  for (let i = (await pickers.count()) - 1; i >= 0 && !box; i--) {
    const legend = ((await pickers.nth(i).locator("legend").first().textContent({ timeout: 2000 }).catch(() => "")) || "");
    if (legend.split("*").join("").replace(/\\s+/g, " ").trim().toLowerCase() === want) box = pickers.nth(i);
  }
  if (!box) throw new Error('No date-time field "' + label + '" on the page');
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
}`;

const SF_DISMISS_DUPLICATES_HELPER = `async function sfDismissDuplicates(page) {
  if (!(await page.getByText(${JSON.stringify(SF_DUPLICATE_WARNING)}, { exact: true }).first().isVisible().catch(() => false))) return;
  await page.getByRole("button", { name: ${JSON.stringify(SF_DUPLICATE_CLOSE)} }).first().click({ timeout: 2000 }).catch(() => {});
}

// A duplicate rule that only warns keeps the form open on the first Save: the record is made by a second
// Save, as a person would click it (run 2026-11-13T16-00-53-324Z-9f8e022d waited for "was created" with the
// New Contact form still open). A rule that blocks shows the warning again, and the run's own check fails.
async function sfSaveThroughDuplicates(page) {
  await page.waitForTimeout(1500);
  if (!(await page.getByText(${JSON.stringify(SF_DUPLICATE_WARNING)}, { exact: true }).first().isVisible().catch(() => false))) return;
  const save = page.locator('role=dialog >> role=button[name="Save"s]').first();
  if (!(await save.isVisible().catch(() => false))) return;
  await page.getByRole("button", { name: ${JSON.stringify(SF_DUPLICATE_CLOSE)} }).first().click({ timeout: 2000 }).catch(() => {});
  await save.click({ timeout: 5000 }).catch(() => {});
  test.info().annotations.push({ type: "sf-duplicate-warning", description: "saved through Salesforce's duplicate warning" });
}`;

// -----------------------------------------------------------------------------
// Auth settle helper
// -----------------------------------------------------------------------------

const AUTH_SETTLE_HELPER = `
async function waitForAuthSettle(page) {
  const startUrl = page.url();

  try {
    await page.waitForURL(
      url => url.toString() !== startUrl,
      { timeout: 3000 }
    );
    return;
  } catch {}

  try {
    await page.waitForLoadState("domcontentloaded", {
      timeout: 8000,
    });
  } catch {}
}
`;

// -----------------------------------------------------------------------------
// Navigation-aware action settle helper
// -----------------------------------------------------------------------------

const ACTION_SETTLE_HELPER = `
function armActionSettle(page, graceMs = 350, loadTimeoutMs = 10000) {
  const startUrl = page.url();
  let mainFrameNavigated = false;
  let openedPage;
  const context = page.context();
  const onFrameNavigated = frame => {
    if (frame === page.mainFrame()) mainFrameNavigated = true;
  };
  const onPage = candidate => {
    if (candidate !== page && !openedPage) openedPage = candidate;
  };
  page.on("framenavigated", onFrameNavigated);
  context.on("page", onPage);

  return async () => {
    try {
      await page.waitForTimeout(graceMs).catch(() => {});
      const changed = mainFrameNavigated || page.url() !== startUrl || Boolean(openedPage);
      if (!changed) return;
      const destination = openedPage || page;
      await destination.waitForLoadState("domcontentloaded", { timeout: loadTimeoutMs }).catch(() => {});
      await destination.waitForTimeout(100).catch(() => {});
    } finally {
      page.off("framenavigated", onFrameNavigated);
      context.off("page", onPage);
    }
  };
}
`;

// -----------------------------------------------------------------------------
// Alert watch — the `alert_contains` assertion
// -----------------------------------------------------------------------------

/**
 * The rule: an `assert` step with assertion "alert_contains" checks the native `window.alert` the
 * nearest EARLIER non-assert step raised. Only that step is watched: generateSpec emits
 * `armAlertWatch(page)` at the top of it, and only when an alert_contains follows it, so a spec with
 * no such assertion has no dialog listener at all and is byte-for-byte what it was.
 *
 * WHY A LISTENER ARMED BEFORE THE ACTION, NOT A WAIT AFTER IT: an alert fired inside a click handler
 * is gone by the time the click returns. Playwright dismisses a dialog nobody listens for, and gives
 * no way to ask afterwards what it said. Registering afterwards would miss every fast alert.
 *
 * THE LISTENER MUST ANSWER THE DIALOG. Once ANY "dialog" listener exists, Playwright stops
 * auto-dismissing, and an unanswered alert freezes the page for good (the click would hang). The
 * handler therefore answers every dialog with the same result as Playwright's own default, which
 * dismisses every dialog except beforeunload (accepted); dismissing and accepting an alert are
 * equivalent, so an alert is accepted here. A confirm or prompt is dismissed. It records what it saw.
 * It is a `page.on`, not a `once`: a second dialog in the same action must not be left unanswered.
 *
 * WHAT IS AND IS NOT GUARANTEED about a stale alert (one raised by an EARLIER step):
 *  - Guaranteed: each arm removes the page's previous watch, so a check reads only dialogs seen since
 *    its own arm. An earlier alert that fired BEFORE the arm is never found by a later check.
 *  - Mitigated, not guaranteed: an earlier step's alert can fire LATE (after a fetch, a timer), and
 *    would then land in the next step's watch. So armAlertWatch first lets the previous step finish:
 *    it waits until none of the page's fetch/XHR requests is in flight (tracked from page creation;
 *    ones open over ALERT_REQUEST_LONG_MS are ignored; capped at ALERT_IDLE_CAP_MS) and then a quiet
 *    window of ALERT_QUIET_MS during which no listener exists, so Playwright's default dismisses any
 *    late dialog unrecorded. Only then does it arm. Not `networkidle`: Playwright fires that once per
 *    document, so it returns at once after page load (TD-219).
 *  - Known limit: an alert that fires later than the request wait plus the quiet window after the earlier
 *    step's own settle (a bare setTimeout of more than about half a second) can still be taken for the
 *    watched step's. tests/alertAssertion.e2e.test.ts pins the exact boundary.
 *  - The watched step is the nearest earlier step that can raise a dialog: `wait` and `assert`
 *    steps are skipped (a wait between a click and the check must not take the arm).
 *
 * ONLY window.alert COUNTS. A confirm() or prompt() is a different thing for the user (it asks a
 * question), so it fails the check with a message that names the type instead of passing or timing out blind.
 *
 * Deliberately no `page.evaluate`, no inner named functions (TD-40's `__name` trap).
 */
const ALERT_QUIET_MS = 500;
// Mirrors networkSettle.ts: a request open longer than this is a background stream, not page content.
const ALERT_REQUEST_LONG_MS = 3000;
const ALERT_IDLE_CAP_MS = 3000;
const ALERT_WATCH_HELPER = `
const alertWatches = new WeakMap();
const alertRequests = new WeakMap();
// Counts the page's fetch/XHR requests from the moment the page exists (test.beforeEach below), so the
// previous step's own request is already in the table when the next step arms. Playwright fires
// "networkidle" once per document, so it cannot say whether a request started by a click has finished (TD-219).
function trackAlertRequests(page) {
  if (alertRequests.has(page)) return;
  const open = new Map();
  alertRequests.set(page, open);
  const streams = ["/cometd", "/streaming", "long-poll", "longpoll", "/eventsource", "/sse", "/socket"];
  page.on("request", (r) => {
    const type = r.resourceType();
    if (type !== "fetch" && type !== "xhr") return;
    const url = r.url().toLowerCase();
    if (streams.some((s) => url.includes(s))) return;
    open.set(r, Date.now());
  });
  page.on("requestfinished", (r) => { open.delete(r); });
  page.on("requestfailed", (r) => { open.delete(r); });
}
test.beforeEach(async ({ page }) => { trackAlertRequests(page); });
async function armAlertWatch(page) {
  const previous = alertWatches.get(page);
  if (previous) page.off("dialog", previous.onDialog);
  // Let the previous step finish first (see the helper's comment): no listener is registered here, so a
  // late dialog from that step is dismissed by Playwright's default and never recorded. First every request
  // that is not a long-lived stream finishes (capped), then the quiet window.
  trackAlertRequests(page);
  const open = alertRequests.get(page);
  const idleDeadline = Date.now() + ${ALERT_IDLE_CAP_MS};
  while (Date.now() < idleDeadline) {
    const now = Date.now();
    let inFlight = 0;
    for (const startedAt of open.values()) if (now - startedAt < ${ALERT_REQUEST_LONG_MS}) inFlight++;
    if (inFlight === 0) break;
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(${ALERT_QUIET_MS});
  const watch = { seen: [], onDialog: undefined };
  watch.onDialog = async (dialog) => {
    watch.seen.push({ type: dialog.type(), message: dialog.message() });
    if (dialog.type() === "alert" || dialog.type() === "beforeunload") await dialog.accept().catch(() => {});
    else await dialog.dismiss().catch(() => {});
  };
  page.on("dialog", watch.onDialog);
  alertWatches.set(page, watch);
}
async function expectAlert(page, expected, timeoutMs) {
  const watch = alertWatches.get(page);
  if (!watch) throw new Error("Expected an alert saying \\"" + expected + "\\", but no earlier step was watching for one.");
  const squash = (s) => String(s).replace(/\\s+/g, " ").trim();
  const wanted = squash(expected);
  const matches = () => watch.seen.some((d) => d.type === "alert" && squash(d.message).includes(wanted));
  const deadline = Date.now() + timeoutMs;
  while (!matches() && Date.now() < deadline) await page.waitForTimeout(50);
  if (matches()) return;
  const alerts = watch.seen.filter((d) => d.type === "alert");
  if (alerts.length) throw new Error("Expected an alert saying \\"" + expected + "\\", but the alert said \\"" + alerts.map((d) => d.message).join("\\" / \\"") + "\\".");
  if (watch.seen.length) throw new Error("Expected an alert (window.alert) saying \\"" + expected + "\\", but the page showed a " + watch.seen[0].type + " dialog (\\"" + watch.seen[0].message + "\\") instead. Only window.alert counts.");
  throw new Error("Expected an alert saying \\"" + expected + "\\", but the page showed no alert within " + timeoutMs + "ms.");
}
`;

// -----------------------------------------------------------------------------
// Screenshot helper — capture a frame that is actually worth looking at
// -----------------------------------------------------------------------------

/**
 * Screenshots taken immediately after an action came out solid white or ghost-faded, which is
 * what a user sees as "blank and blurry".
 *
 * TWO distinct causes, found a session apart. Both are handled below, and the second one
 * invalidates the original diagnosis of the first, so both are recorded here.
 *
 * 1. FADE-IN (the original finding, still true). On the site this helper was written against,
 *    the DOM is fully populated within a few milliseconds of `domcontentloaded` (233 characters
 *    of text, 751px of layout height) while the captured frame is still blank, because the app
 *    fades content in with JS-driven animation — the pixels are near-transparent long after the
 *    DOM is complete. `page.screenshot({ animations: "disabled" })` does not help: it freezes
 *    CSS animations and transitions, not animation driven from JavaScript. So the only signal
 *    that means "this page has stopped moving" is the pixels themselves: sample until two
 *    consecutive frames are identical.
 *
 * 2. NOT-YET-PAINTED (found later; the original comment explicitly ruled paint timing out, and
 *    was wrong to). The stillness test in (1) cannot distinguish "finished painting" from
 *    "hasn't started painting" — two identical BLANK frames pass it just as well. Measured on
 *    a heavy real page: `load` fired 5ms in, samples 0 and 1 were the same empty 4331-byte
 *    frame 150ms apart, the loop exited immediately and wrote it; the same page four seconds
 *    later screenshotted at 547817 bytes. Across the runs on disk this made `step-1.png` (the
 *    post-navigate frame) blank in 23 of 38 cases — a constant 4331 bytes, the same empty
 *    image every time. Fixed by waiting for real rendered content BEFORE sampling, and by
 *    requiring one observed change before the identical-frames rule may exit.
 *
 * Measured cost — an animated page settles in ~750-950ms (4 samples), a static one in ~650ms
 * (3 samples: one extra versus before, to prove the picture was ever drawn), versus a blind
 * 2-3s delay that would be paid on every step of every case regardless.
 */
const SHOT_HELPER = `
async function shot(page, path, now) {
  // A check that just passed has already waited for what it checks, so its frame is taken at once,
  // before a passing message fades. The settle loop below took ~1.5 s, and Salesforce's "was created"
  // toast was gone from the screenshot of the very check that saw it (run 2026-11-16T08-39-16-652Z-9b6494e7).
  if (now) {
    try { writeFileSync(path, await page.screenshot({ caret: "hide" })); } catch {}
    return;
  }
  const step = Number(process.env.SCREENSHOT_SETTLE_MS ?? 150);
  const maxSamples = Number(process.env.SCREENSHOT_MAX_SAMPLES ?? 10);
  const paintTimeout = Number(process.env.SCREENSHOT_PAINT_TIMEOUT_MS ?? 8000);
  await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => document.fonts && document.fonts.ready.then(() => true)).catch(() => {});

  // Wait for the page to have actually RENDERED something before sampling for stillness.
  // Without this the settle loop below cannot tell "finished painting" from "hasn't started
  // painting" — two identical BLANK frames satisfy its exit condition just as well as two
  // identical finished ones. Measured on amazon.in: load fired 5ms in, samples 0 and 1 were
  // both the same empty 4331-byte frame 150ms apart, the loop exited immediately and wrote
  // that; four seconds later the same page screenshotted at 547817 bytes. Polls cheap DOM
  // facts (rendered text + laid-out height), never pixels, and is best-effort throughout —
  // a page that legitimately has no content still proceeds once the timeout lapses.
  await page.waitForFunction(
    () => {
      const b = document.body;
      if (!b) return false;
      return (b.innerText || "").trim().length > 0 || b.scrollHeight > 200;
    },
    undefined,
    { timeout: paintTimeout }
  ).catch(() => {});

  let prev = null;
  let buf = null;
  let changed = false;
  for (let i = 0; i < maxSamples; i++) {
    try {
      buf = await page.screenshot({ animations: "disabled", caret: "hide" });
    } catch {
      break;   // page closed/navigating — keep whatever we already have
    }
    // Two identical frames mean "settled" ONLY once we've seen the picture change at least
    // once; before that they equally mean "nothing has been drawn yet". Requiring one observed
    // change first is what separates the two cases. A genuinely static page costs one extra
    // sample (~150ms) and no more, because the second pair of identical frames does exit.
    if (prev && buf.equals(prev)) {
      if (changed) break;
      changed = true;   // treat the first stable pair as the baseline, sample once more
    } else if (prev) {
      changed = true;
    }
    prev = buf;
    await page.waitForTimeout(step);
  }
  // A screenshot is diagnostic output. It must never be able to fail a passing test.
  try { if (buf) writeFileSync(path, buf); } catch {}
}
`;

// -----------------------------------------------------------------------------
// Self-healing locator helper — ARIA role → CSS fallback chain
// -----------------------------------------------------------------------------

const LOCATE_HELPER = `
async function locate(page, role, name, nth) {
  // exact: true is load-bearing. getByRole's name match defaults to case-insensitive
  // SUBSTRING, so asserting the real, discovered button "All" also matched an embedded video
  // player's hidden "restore all settings to the default" button and a "Open All Categories
  // Menu" hamburger — elements discovery never modelled, so grounding had no way to rule them
  // out. The name here is never a guess: groundingError already rewrites it to the exact
  // accessible name of a specific verified element, so demanding an exact match costs nothing
  // and stops unrelated substring collisions from being picked. See TECH_DEBT.md TD-32.
  const original = page.getByRole(role, { name, exact: true });

  // If nth is specified, use it to disambiguate duplicate elements
  if (nth !== undefined && nth !== null) {
    return original.nth(nth);
  }

  const count = await original.count();
  if (count === 1) return original;

  // CSS fallback: covers dropdown items, menu entries, and off-screen links
  // that ARIA role matching misses due to shadow DOM or collapsed state.
  // :text-is() not :has-text() — same exact-match reasoning as above; :has-text() is a
  // substring match on the element's whole subtree, which is how a video player's settings
  // button won a lookup for "All".
  const q = JSON.stringify(name);
  const cssFallbacks = [
    'a:text-is(' + q + ')',
    'button:text-is(' + q + ')',
    '[role="menuitem"]:text-is(' + q + ')',
  ];
  for (const sel of cssFallbacks) {
    const el = page.locator(sel);
    if (await el.count() === 1) return el;
  }

  // Broadest fallback: any element containing the exact text
  const text = page.getByText(name, { exact: true });
  if (await text.count() === 1) return text;

  // count > 1: genuinely ambiguous — every fallback above requires an exact match of 1, so
  // real duplicate-named elements (same name repeated in a header/footer, or a compressed
  // "N items" group the model targeted) fall through all of them. Prefer the first real match
  // over an unresolvable locator: for most assertions ("is X visible/enabled") any one real
  // instance proves the same thing, and a Playwright strict-mode crash was never a better
  // outcome than a possibly-wrong-instance pass. Not a full fix — page-scoping the application
  // model so nth can be assigned correctly is the real one — see TECH_DEBT.md TD-05.
  if (count > 1) {
    console.warn('[locate] ambiguous match for', role, JSON.stringify(name), '—', count, 'elements, using .first()');
    return original.first();
  }

  // count === 0: genuinely missing — return original so Playwright reports "resolved to 0
  // elements", the correct signal for a truly absent element.
  return original;
}
`;

// -----------------------------------------------------------------------------
// Field helper — locate a form control by whatever labels it, however weakly
// -----------------------------------------------------------------------------

// Mirrors resolveField() in targetResolver.ts. Same manual-sync arrangement as LOCATE_HELPER
// above: the generated spec is standalone (no imports beyond @playwright/test), so the
// algorithm exists twice on purpose.
//
// The last rung is what makes an unlabelled field reachable at all. A control with no
// accessible name, no placeholder and no id — `<div>Full Name</div><input>`, the ordinary
// React form shape — cannot be found by any getBy* name lookup; only its position relative to
// the visible text can find it. :text() matches on substring, so a request that says "Name"
// still reaches the field labelled "Full Name".
// scopeOf/firstUnique are used by field(), choose() AND safeClick(), so they are their own
// splice unit — spliced when ANY of the three is present. Living inside FIELD_HELPER meant a
// spec with a select step but no fill emitted choose() with no scopeOf() to call.
const SCOPE_HELPER = `
// Where to look: the open modal if there is one, otherwise the whole page. A modal covers the
// page it opened over, and that page routinely has a same-named field or button — resolving
// against the document while a dialog is open can act on something the user cannot even see.
// Returns a Locator either way, so callers use one uniform API. TECH_DEBT.md TD-72.
async function scopeOf(page) {
  const dialogs = page.locator(${JSON.stringify(VISIBLE_DIALOG_SELECTOR)});
  try {
    if (await dialogs.count() > 0) {
      const i = await dialogs.evaluateAll(${DIALOG_PICK_JS});
      if (i >= 0) return dialogs.nth(i);
    }
  } catch (e) {}
  return page.locator('body');
}

async function firstUnique(candidates) {
  for (const c of candidates) {
    try {
      const vis = c.locator(':visible');
      if (await vis.count() === 1) return vis;
      if (await c.count() === 1 && await c.isVisible().catch(() => false)) return c;
    } catch (e) {}
  }
  return null;
}
`;

const FIELD_HELPER = `
function nearField(hint, action) {
  const anchor = ':text(' + JSON.stringify(hint) + ')';
  // A 'select' must not fall back onto a plain <input>/<textarea>: selectOption() cannot act on
  // one, so the nearest-control match turned a resolvable step into a hard failure. role, not
  // tag, is what says an element can take a choice. Mirrors nearFieldSelector in
  // targetResolver.ts — tests/selectAction.test.ts pins the two equal (TECH_DEBT.md TD-70/TD-07).
  const tags = action === 'select'
    ? ['select', '[role="combobox"]']
    : ['input', 'textarea', 'select'];
  return tags.map(t => t + ':near(' + anchor + ', 120)').join(', ');
}

async function field(page, hint, action) {
  const scope = await scopeOf(page);

  // Accessible relationships first, exact throughout: a substring match on "Email" also matches
  // "Email address" and "Confirm Email", which silently binds two steps to one control.
  const semantic = action === 'select'
    ? [
      scope.getByRole('combobox', { name: hint, exact: true }),
      scope.getByLabel(hint, { exact: true }),
    ]
    : [
      scope.getByLabel(hint, { exact: true }),
      scope.getByPlaceholder(hint, { exact: true }),
      scope.getByRole('textbox', { name: hint, exact: true }),
      scope.getByRole('combobox', { name: hint, exact: true }),
      scope.getByRole('checkbox', { name: hint, exact: true }),
    ];
  const bySemantics = await firstUnique(semantic);
  if (bySemantics) return bySemantics;

  // DOM ORDER: the control that FOLLOWS the label text. This is the rung that answers "which
  // control does this label describe" instead of "which is nearest in pixels" — the question
  // that filled Full Name with an email address on run 2026-09-06T13-05-36-248Z-db2c0b4c.
  // The body of this callback is authored ONCE, in targetResolver.ts, and interpolated here as
  // SOURCE, so the two implementations are the same characters rather than two copies kept in
  // step (TECH_DEBT.md TD-07).
  //
  // Interpolated BARE, not via JSON.stringify. A string handed to evaluate() is evaluated as an
  // expression, so a function literal is constructed, returned, and lost across the wire as
  // undefined -- the rung then reports "no match" every time and every lookup silently falls
  // through to geometry. That is TD-78, and it is how this shipped green: field() still
  // returns the right control on a simple page, because geometry covers for the dead rung.
  try {
    // The selector is passed in, not baked in: a select step must never be handed a plain
    // <input> (TD-70), and the index below indexes THIS list, so both must be the same one.
    const fieldSel = action === 'select'
      ? 'select, [role="combobox"]'
      : ${JSON.stringify(FIELD_SELECTOR)};
    const idx = await scope.evaluate(${DOM_ORDER_FIELD_JS}, { wanted: hint, fieldSel: fieldSel });
    if (typeof idx === 'number' && idx >= 0) {
      return scope.locator(fieldSel).nth(idx);
    }
  } catch (e) {}

  // Geometry, last. Still useful where DOM order genuinely does not express the layout (a label
  // to the RIGHT of its input, a grid). Prefer a control the label sits above or left of.
  const near = scope.locator(nearField(hint, action));
  try {
    const n = await near.count();
    if (n > 1) {
      const anchor = await scope.locator(':text-is(' + JSON.stringify(hint) + ')').first()
        .boundingBox().catch(() => null);
      if (anchor) {
        for (let i = 0; i < n; i++) {
          const box = await near.nth(i).boundingBox().catch(() => null);
          if (box && (box.y >= anchor.y || box.x >= anchor.x + anchor.width)) return near.nth(i);
        }
      }
    }
  } catch (e) {}
  return near.first();
}
`;

// A "select" step does NOT imply a <select> element. Grounding matches on ROLE, and a React
// combobox is an <input> with a popup list — role="combobox", no <option> children and no
// selectOption() support. Emitting selectOption() unconditionally is how run
// 2026-09-04T10-38-19-619Z-bf20906d killed a valid case with
// "locator.selectOption: Error: Element is not a <select> element" (TECH_DEBT.md TD-70).
//
// So branch on what the element actually IS at run time rather than on what the IR called it.
// Pure code, no model call — the generator stays deterministic (DECISIONS.md D-06).
//
// The evaluate callback is a bare arrow with nothing named inside it, deliberately: esbuild
// rewrites named/const-assigned inner functions to call a __name helper that does not exist in
// the browser (CLAUDE.md sharp edges, TD-40).
/**
 * A LOOKUP field (a record reference) on a Lightning form: typing filters a list of records; one must
 * be PICKED, or the save fails with "Review the following fields" (run 2026-10-24T21-26-12-355Z-15cbc64f).
 * With a value: the first suggestion containing it. Without: the first record the org offers (the
 * input lists recent records on focus). "New <Object>" and "Show all results" rows are never picked.
 * Mirrored by lookupLive in targetResolver.ts for the grounding replay.
 */
const LOOKUP_HELPER = `
const lookupOptionError = ${OPTION_ERROR_JS};
async function lookupPick(page, target, value, root) {
  const inDoc = root || page;
  await target.click({ timeout: ${SELECT_TIMEOUT_MS} });
  const ownId = ((await target.getAttribute('aria-controls').catch(() => null))
    || (await target.getAttribute('aria-owns').catch(() => null)) || '').trim();
  const own = /^[\\w:.-]+$/.test(ownId) ? inDoc.locator('[id="' + ownId + '"]').first() : null;
  // A click that did not open it is repeated once, as in choose() (run
  // 2026-11-02T17-17-02-125Z-59cae03e: the field above dropped its error line on blur, the lookup
  // moved before mouseup, no click fired). Only when the control says it is NOT open.
  if (own || (await target.getAttribute('aria-expanded').catch(() => null)) !== null) {
    const isOpen = async () => (own && await own.isVisible().catch(() => false))
      || (await target.getAttribute('aria-expanded').catch(() => null)) === 'true';
    const openBy = Date.now() + 1500;
    while (!(await isOpen()) && Date.now() < openBy) await page.waitForTimeout(100);
    if (!(await isOpen())) await target.click({ timeout: ${SELECT_TIMEOUT_MS} });
  }
  // An action row ("New Campaign", "Show all results", the "Recent Items" heading) is never a record;
  // Lightning marks its actions with data-value="action...". A record may itself be named "New
  // Campaign x" (run 2026-11-03T05-42-52-539Z-8f96a6d6), so only a bare "New <Object>" counts as one.
  const isRecord = (t) => !t.startsWith('\\u00a7') && !/^(new( \\S+)?|show (all|more).*|search .*|recent items)$/i.test(t);
  const want = (value || '').toLowerCase();
  const match = (ts) => want ? ts.findIndex(t => isRecord(t) && t.toLowerCase().includes(want)) : ts.findIndex(isRecord);
  let where = null, texts = [];
  const settle = async (ms) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const open = own && await own.isVisible().catch(() => false) ? own : null;
      const popup = inDoc.locator('[role="listbox"]:visible').first();
      where = open || ((await popup.count().catch(() => 0)) > 0 ? popup : null);
      if (where) {
        const opts = where.getByRole('option');
        texts = (await opts.evaluateAll(els => els.map(el => ((el.getAttribute('data-value') || '').startsWith('action') ? '\\u00a7' : '')
          + ((el.textContent || '').trim() || (el.shadowRoot ? el.shadowRoot.textContent || '' : '')))).catch(() => []))
          .map(t => t.replace(/\\s+/g, ' ').trim());
        if (match(texts) >= 0) return;
      }
      if (Date.now() >= deadline) return;
      await page.waitForTimeout(150);
    }
  };
  if (want) {
    // An exact recent record can already be selected. Typing first starts an asynchronous
    // refresh that can remove that very option between observing it and clicking it.
    const recent = own?.getByRole("option", { name: value, exact: true });
    if (recent && isRecord(value) && await recent.count() === 1 && await recent.isVisible()
      && !(await recent.getAttribute("data-value") || "").startsWith("action")) {
      await recent.click({ timeout: ${SELECT_TIMEOUT_MS} });
      return;
    }
    await target.fill(value, { timeout: ${SELECT_TIMEOUT_MS} });
  }
  await settle(want ? 5000 : ${SELECT_TIMEOUT_MS});
  // A record created seconds ago is not in Salesforce's search index yet, so typing its name finds
  // nothing (run 2026-11-03T08-05-18-274Z-12e7be67); its record page was just open, so the lookup's
  // Recent Items list has it. Cleared, the input shows that list.
  if (want && match(texts) < 0) {
    await target.fill('', { timeout: ${SELECT_TIMEOUT_MS} });
    await target.click({ timeout: ${SELECT_TIMEOUT_MS} }).catch(() => {});
    await settle(${SELECT_TIMEOUT_MS});
  }
  const idx = match(texts);
  if (idx < 0 || !where) throw new Error(lookupOptionError(value || '(first suggestion)', texts.filter(isRecord)));
  await where.getByRole('option').nth(idx).click({ timeout: ${SELECT_TIMEOUT_MS} });
}
`;

const CHOOSE_HELPER = `
// Authored once in targetResolver.ts and interpolated here as SOURCE, so the live path and this
// spec run the same characters (TECH_DEBT.md TD-07). Interpolated BARE: a function handed to
// evaluate() as a STRING is evaluated as an expression and never called (TD-78).
const optionProbeJs = ${OPTION_PROBE_JS};
const matchOptionIndex = ${MATCH_OPTION_INDEX_JS};
const optionErrorMessage = ${OPTION_ERROR_JS};
const selectableJs = ${SELECTABLE_JS};

async function choose(page, target, value, root) {
  // root: the iframe chain a framed target lives in. Re-indexing the real control and finding its
  // option popup must happen in THAT document; waiting stays on the page. Absent = the page.
  const inDoc = root || page;
  // A role match is not a promise about the tag: the resolved node can be a wrapper div, a
  // label, or a custom shell with the real <select> hidden behind it. Walk to the control that
  // can actually be selected before deciding which branch applies. TECH_DEBT.md TD-79.
  try {
    const tag0 = (await target.evaluate(el => el.tagName).catch(() => '')) || '';
    const role0 = (await target.getAttribute('role').catch(() => '')) || '';
    if (String(tag0).toUpperCase() !== 'SELECT' && role0 !== 'combobox' && role0 !== 'listbox') {
      const si = await target.evaluate(selectableJs, ${q(FIELD_SELECTOR)}).catch(() => -1);
      if (typeof si === 'number' && si >= 0) {
        target = inDoc.locator(${q(FIELD_SELECTOR)}).nth(si);
      }
    }
  } catch (e) {}

  const tag = (await target.evaluate(el => el.tagName).catch(() => '')) || '';
  if (String(tag).toUpperCase() === 'SELECT') {
    // selectOption() matches an option's value or label EXACTLY, so "prashant mishra" misses an
    // <option>Prashant Mishra</option> and Playwright retries for the full timeout reporting only
    // "did not find some options" — which is what killed run 2026-09-06T13-05-36-248Z-db2c0b4c
    // at its Manager dropdown. Resolve the index ourselves: trimmed case-insensitive exact
    // first, then containment, and only then hand the raw value to Playwright so an genuinely
    // absent option still produces its own clear error. TECH_DEBT.md TD-76.
    // Options are very often fetched, so the list can still be empty when the step arrives.
    // Poll, but exit the MOMENT the control is populated and still has no match: waiting the
    // full timeout on a control that is simply the wrong one is how a resolution bug disguises
    // itself as a slow network. TECH_DEBT.md TD-79.
    const deadline = Date.now() + ${SELECT_TIMEOUT_MS};
    let idx = -1;
    for (;;) {
      const probe = await target.evaluate(optionProbeJs, value).catch(() => null);
      if (probe && probe.index >= 0) { idx = probe.index; break; }
      if (probe && probe.populated) break;          // real list, genuinely no match
      if (Date.now() >= deadline) break;
      await page.waitForTimeout(100);
    }
    if (idx >= 0) {
      // Focus first, as a person's click on the dropdown would. selectOption() alone leaves focus
      // in the field typed before it, so that field never fires 'change' — and a form that keeps
      // values on 'change' and re-renders on this choice wipes it (TD-123).
      await target.focus({ timeout: ${SELECT_TIMEOUT_MS} }).catch(() => {});
      await target.selectOption({ index: idx }, { timeout: ${SELECT_TIMEOUT_MS} });
      return;
    }
    // Say what WAS on offer. "did not find some options" names neither the wanted value nor the
    // available ones, which is the difference between a person fixing a typo in ten seconds and
    // re-running the whole case to look at a video.
    const available = await target.evaluate(el => Array.prototype.slice
      .call(el.options || []).map(o => (o.textContent || '').trim()).filter(t => t.length > 0)
    ).catch(() => []);
    throw new Error(optionErrorMessage(value, available));
  }
  // Custom dropdown: open it, then pick the option by its accessible name.
  await target.click({ timeout: ${SELECT_TIMEOUT_MS} });
  // The control's OWN popup first, named by its aria-controls / aria-owns (ARIA's link from a
  // combobox to its listbox). Run 2026-10-24T13-19-15-522Z-c180fec9: a Lightning picklist opened
  // with all its options showing, but scopeOf() below picked the modal's footer (the last
  // [class*="modal"] element), which holds no listbox, and the step failed as "no options at all".
  const ownId = ((await target.getAttribute('aria-controls').catch(() => null))
    || (await target.getAttribute('aria-owns').catch(() => null)) || '').trim();
  const own = /^[\\w:.-]+$/.test(ownId) ? inDoc.locator('[id="' + ownId + '"]').first() : null;
  // A click that did not open it (Lightning swallows one while the field before it commits: run
  // 2026-10-24T13-46-36-401Z-db184799, dropdown closed in the screenshot) is repeated once. Only
  // when the control says it is NOT open, so an open dropdown is never clicked shut.
  if (own || (await target.getAttribute('aria-expanded').catch(() => null)) !== null) {
    const isOpen = async () => (own && await own.isVisible().catch(() => false))
      || (await target.getAttribute('aria-expanded').catch(() => null)) === 'true';
    const openBy = Date.now() + 1500;
    while (!(await isOpen()) && Date.now() < openBy) await page.waitForTimeout(100);
    if (!(await isOpen())) await target.click({ timeout: ${SELECT_TIMEOUT_MS} });
  }
  // Scoped like every other lookup: a listbox behind the modal must not win.
  const optScope = await scopeOf(inDoc);
  // Wait for the popup's items, which are as likely to be fetched as a <select>'s — but wait on
  // the OPEN POPUP, not on the whole scope.
  //
  // ':visible' is load-bearing, not defensive, and for two reasons. A form with several
  // dropdowns has several [role="listbox"] nodes and .first() takes the first in DOM order,
  // which is a CLOSED one. And a native <select> elsewhere on the page contributes its own
  // <option> elements, which carry an implicit role of "option" — so an unscoped
  // getByRole('option') count is above zero before this dropdown has rendered anything, the
  // wait exits instantly, and a late-loading popup fails as though it were empty. Both were
  // caught by running this against a real browser, not by reading it.
  const optDeadline = Date.now() + ${SELECT_TIMEOUT_MS};
  let scope = optScope;
  for (;;) {
    const popup = optScope.locator('[role="listbox"]:visible, [role="menu"]:visible');
    const open = (own && await own.isVisible().catch(() => false)) ? own
      : (await popup.count()) > 0 ? popup.first() : null;
    scope = open ?? optScope;
    // Ready means "this dropdown has rendered its choices", and role="option" is only one way a
    // dropdown says so — plenty render plain <div>/<li> items, which the text fallback below
    // handles. Waiting for a role that will never appear would burn the whole timeout on a
    // dropdown that was ready immediately, so any rendered text in the open popup counts.
    if (await scope.getByRole('option').count() > 0) break;
    if (open && ((await open.textContent().catch(() => '')) || '').trim().length > 0) break;
    if (Date.now() >= optDeadline) break;
    await page.waitForTimeout(100);
  }
  const byRole = scope.getByRole('option', { name: value, exact: true });
  if (await byRole.count() > 0) {
    await byRole.first().click({ timeout: ${SELECT_TIMEOUT_MS} });
    return;
  }
  // Same trimmed, case-insensitive match the native branch uses, so a custom dropdown is not
  // held to a stricter standard than a <select> for no reason.
  const allOpts = scope.getByRole('option');
  const optCount = await allOpts.count();
  if (optCount > 0) {
    // Shadow text too, for the same reason as the error message below (Lightning options).
    const texts = (await allOpts.evaluateAll(els => els.map(el => (el.textContent || '').trim()
      || (el.shadowRoot ? el.shadowRoot.textContent || '' : ''))).catch(() => []))
      .map(t => t.replace(/\\s+/g, ' ').trim());
    const pick = matchOptionIndex(texts, value);
    if (pick >= 0) {
      await allOpts.nth(pick).click({ timeout: ${SELECT_TIMEOUT_MS} });
      return;
    }
  }
  // No option role anywhere in the popup — a dropdown whose items are plain divs or <li>s.
  const exact = scope.getByText(value, { exact: true });
  if (await exact.count() > 0) {
    await exact.first().click({ timeout: ${SELECT_TIMEOUT_MS} });
    return;
  }
  // Nothing matched. Report what the open popup was actually offering rather than letting
  // Playwright time out on a locator that resolves to nothing — same reason as the native
  // branch: the error is the only thing the person sees on the case card. TD-79.
  // A Lightning option's text lives in its OWN shadow root, so its textContent (and innerText) is
  // "" and the error claimed an open list was empty. Read the shadow text when the light text is empty.
  const offered = await scope.locator('[role="option"], li, [role="menuitem"]')
    .evaluateAll(els => els.map(el => (el.textContent || '').trim() || (el.shadowRoot ? el.shadowRoot.textContent || '' : '')))
    .catch(() => []);
  throw new Error(optionErrorMessage(value, offered.map(t => (t || '').replace(/\\s+/g, ' ').trim())
    .filter(t => t.length > 0)));
}
`;

// -----------------------------------------------------------------------------
// Safe click helper — href-based navigation for links, interactive fallback
// -----------------------------------------------------------------------------

const SAFE_CLICK_HELPER = `
async function safeClick(page, role, name, nth) {
  // A modal's "Save" and the page's own "Save" are different buttons. While a dialog is open,
  // look inside it first and only fall back to the document when it holds no such control —
  // otherwise a step can click something the user cannot even see. TECH_DEBT.md TD-72.
  let el = await locate(page, role, name, nth);
  try {
    const scope = await scopeOf(page);
    const inDialog = await locate(scope, role, name, nth);
    if (await inDialog.count() > 0) el = inDialog;
  } catch (e) {}

  // For <a> tags: read href and navigate directly — bypasses all
  // hover/visibility/viewport issues from collapsed dropdown menus.
  if (role.toLowerCase() === "link") {
    // The .catch here looks like TECH_DEBT.md TD-09 ("swallows a strict-mode error on
    // duplicate-named links ... silently falls through to the non-link click branch"). Measured in
    // a real browser — tests/safeClickBrowser.test.ts — TD-09's premise does not hold: swallowing
    // the error leaves href null, control reaches the fallback ladder, and el.waitFor/el.click
    // raise the SAME strict-mode violation. (No backticks in this comment: it lives INSIDE the
    // SAFE_CLICK_HELPER template literal, where one would terminate the string.)
    // Playwright raises the violation the instant a locator resolves to
    // more than one element rather than after a timeout, so the failure is neither silent nor slow.
    // Rethrowing here was tried and reverted: it changed no observable behaviour, and an inert edit
    // to the emitted spec is exactly what DECISIONS.md D-19 warns against shipping.
    const href = await el.getAttribute("href").catch(() => null);
    if (href && !/^\s*(#|javascript:|mailto:|tel:)/i.test(href)) {
      const target = new URL(href, page.url()).toString();
      await page.goto(target, { waitUntil: "domcontentloaded", timeout: 15000 });
      return;
    }
  }

  // Fallback: non-link elements (buttons, menuitems, etc.)
  //
  // EVERY call here carries an explicit timeout. scrollIntoViewIfNeeded() and hover() have
  // none by default, so they inherit Playwright's 30s action default — and both wait for the
  // element to become actionable, which a genuinely hidden element never does. The worst-case
  // ladder was 30 + 5 + 30 + 3 + 30 + 10 + 5 ≈ 113s for a single click step, which blew the
  // executor's own 100s kill timer: the process was SIGKILLed mid-artifact-finalization, so no
  // results.json was ever written and the failure could not be diagnosed at all (TECH_DEBT.md
  // TD-02/TD-36). Reproduced on a hidden "Show/Hide shortcuts" control: 249s of wall clock,
  // two SIGKILLed attempts, zero report. Bounded here to ~13s worst case — a hidden element
  // now fails FAST and reports honestly, which is the outcome that was wanted all along.
  await el.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await el.waitFor({ state: "visible", timeout: 3000 }).catch(async () => {
    await el.hover({ force: true, timeout: 2000 }).catch(() => {});
    await el.waitFor({ state: "visible", timeout: 2000 });
  });
  await el.hover({ timeout: 2000 }).catch(() => {});
  await el.click({ timeout: 5000 }).catch(async () => {
    await el.click({ force: true, timeout: 3000 });
  });
}
`;

// -----------------------------------------------------------------------------
// Emit one IR step
// -----------------------------------------------------------------------------

// Salesforce's login page after a frontdoor sign-in (SF_LOGIN_FORM) and the refusal message
// (SF_LOGIN_ERROR) are imported from salesforceFrontdoor.ts and inlined into the spec as TEXT (the
// spec cannot import): one copy, so replay.ts can recognise a refused sign-in by its message (D-87).

function emitStep(step: Step, baseUrl: string, projectLoginOrigin?: string): string {
  let code: string;

  // Handle preAction (e.g., hover to reveal dropdown)
  code = '';
  if (step.preAction) {
    const preAction = step.preAction;
    const t = preAction.target;
    if (preAction.action === 'hover') {
      // resolveCode() already returns a full locator expression — wrapping it in
      // page.locator() would pass a Locator where a selector string is expected.
      code = `  await ${locator(t)}.hover();\n  await page.waitForTimeout(500); // Wait for dropdown animation\n`;
    } else if (preAction.action === 'click') {
      code = t.role && t.name
        ? `  await safeClick(page, ${q(t.role)}, ${q(t.name)});\n  await page.waitForTimeout(500); // Wait for dropdown animation\n`
        : `  await ${locator(t)}.click({ timeout: ${ASSERT_TIMEOUT_MS} });\n  await page.waitForTimeout(500); // Wait for dropdown animation\n`;
    }
  }

  // The Details tab click salesforceGuidance inserts before a field check: skipped where the record
  // page has no such tab, since it was inserted on a model that did not show the page's tabs.
  // Leaving Details for the record's own first tab: "Related" on an Account, "Activity" on a Lead or an
  // Opportunity (run 2026-11-10T06-19-08-130Z-025cfffb: the Lead's Task is under Activity). The side
  // panel's tabs of those names are already selected, so only the record's own tab is clicked.
  if (step.action === "click" && /^sf-related/.test(step.id)) {
    return code + `  for (const name of ["Related", "Activity"]) {\n`
      + `    const tab = page.getByRole("tab", { name, exact: true });\n`
      + `    for (let k = 0; k < await tab.count(); k++) {\n`
      + `      const t = tab.nth(k);\n`
      + `      if (await t.isVisible() && (await t.getAttribute("aria-selected")) !== "true") await t.click({ timeout: ${ASSERT_TIMEOUT_MS} });\n`
      + `    }\n  }`;
  }
  if (step.action === "click" && /^sf-details/.test(step.id)) {
    return code + `  { const tab = page.getByRole("tab", { name: ${q(step.target?.name ?? "Details")}, exact: true }).first();\n`
      + `    if (await tab.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) await tab.click({ timeout: ${ASSERT_TIMEOUT_MS} }); }`;
  }

  switch (step.action) {
    case "navigate": {
      const u = step.target?.url ?? "/";
      // Phase C: the same browser signs in as the run's second user (the approver), from the env only.
      if (isSecondUserRef(u)) {
        code += `  if (!process.env.${SECOND_USER_ENV}) throw new Error("${SECOND_USER_ENV} is not set: this test acts as a second user of the org (connect that user and run again).");\n`;
        code += `  await page.goto(process.env.${SECOND_USER_ENV}, { waitUntil: "domcontentloaded", timeout: 60000 });\n`;
        code += `  await page.waitForURL((u) => !u.pathname.toLowerCase().includes("frontdoor.jsp"), { timeout: 60000 }).catch(() => {});\n`;
        break;
      }
      // PERSONAS on an org-connection run: this persona signs in through its OWN connection — the same
      // code as the run's own frontdoor below, reading the persona's env name.
      const personaSlugHere = personaFrontdoorSlug(u);
      if (personaSlugHere) {
        const env = personaFrontdoorEnv(personaSlugHere);
        code += `  if (!process.env.${env}) throw new Error("${env} is not set: this persona signs in through its own Salesforce org connection (connect that user and run again).");\n`;
        code += `  await page.goto(process.env.${env}, { waitUntil: "domcontentloaded", timeout: 60000 });\n`;
        code += `  await page.waitForURL((u) => !u.pathname.toLowerCase().includes("frontdoor.jsp"), { timeout: 60000 }).catch(() => {});\n`;
        code += `  if ((new URL(page.url()).searchParams.has("ec") && new URL(page.url()).searchParams.has("startURL")) || await page.locator(${q(SF_LOGIN_FORM)}).first().isVisible().catch(() => false)) throw new Error(${q(SF_LOGIN_ERROR)});`;
        break;
      }
      if (isFrontdoorRef(u)) {
        // D-63: sign in through a Salesforce org connection. The URL carries an access token, so the
        // spec holds only the env name; executor.ts gives the child a fresh one. Outside Testbench
        // (CI), `sf org open --url-only` prints a URL of the same kind.
        code += `  if (!process.env.${FRONTDOOR_ENV}) throw new Error("${FRONTDOOR_ENV} is not set: this test signs in through a Salesforce org connection. Set it to a signed-in frontdoor URL (for example from: sf org open --url-only).");\n`;
        code += `  await page.goto(process.env.${FRONTDOOR_ENV}, { waitUntil: "domcontentloaded", timeout: 60000 });\n`;
        code += `  await page.waitForURL((u) => !u.pathname.toLowerCase().includes("frontdoor.jsp"), { timeout: 60000 }).catch(() => {});\n`;
        // A refused session lands on the org's login page (?ec=302&startURL=..., a username-first
        // form): stop here, not at some later step (run 2026-11-02T17-24-43-232Z-d9a20fcf). Same check
        // as openFrontdoor's; the message never carries the URL, which held the sid.
        code += `  if ((new URL(page.url()).searchParams.has("ec") && new URL(page.url()).searchParams.has("startURL")) || await page.locator(${q(SF_LOGIN_FORM)}).first().isVisible().catch(() => false)) throw new Error(${q(SF_LOGIN_ERROR)});`;
        break;
      }
      // Phase A: the record this test created, known only when the test runs (SF_OPEN_RECORD_HELPER).
      const recordObject = recordRefObject(u);
      if (recordObject) {
        code += `  await sfOpenRecord(page, ${q(baseUrl.replace(/\/$/, ""))}, ${q(recordObject)}, ${recordRefIndex(u)});`;
        break;
      }
      const full = u.startsWith("http")
        ? u
        : baseUrl.replace(/\/$/, "") + u;

      code += `  await page.goto(${q(full)}, { waitUntil: "domcontentloaded", timeout: 15000 });`;
      break;
    }

    case "click": {
      const t = step.target!;
      // A record the test just made, opened from Salesforce's search results: the index has it only after a
      // while (run 2026-11-13T16-35-10-260Z-944deb2f), so the search runs again (the typed term is the step's
      // value) until the result shows, up to about 40 s. salesforceGuidance.globalSearchSubmit marks it.
      if (step.id.startsWith("sf-search-open-") && t.name) {
        code += [
          `  {`,
          `    const result = page.getByRole("link", { name: ${valueCode(t.name)}, exact: true }).first();`,
          `    for (let i = 0; i < 8 && !(await result.isVisible().catch(() => false)); i++) {`,
          `      await page.waitForTimeout(5000);`,
          ...(step.value ? [
            `      const box = page.getByRole("searchbox", { name: "Search...", exact: true }).first();`,
            `      if (!(await box.isVisible().catch(() => false))) await page.getByRole("button", { name: "Search", exact: true }).first().click().catch(() => {});`,
            `      await box.fill(${valueCode(step.value)}).catch(() => {});`,
            `      await box.press("Enter").catch(() => {});`,
          ] : [`      await page.reload().catch(() => {});`]),
          `    }`,
          `    await result.click({ timeout: ${ASSERT_TIMEOUT_MS} });`,
          `  }`,
        ].join("\n");
        break;
      }
      // A click on a named radio or checkbox ticks it (see "check"): its label intercepts a plain click.
      if (isNamedToggle({ ...t, css: undefined })) {
        code += `  await page.getByRole(${q(t.role!)}, { name: ${q(t.name!)}, exact: true }).first().check({ force: true, timeout: ${ASSERT_TIMEOUT_MS} });`;
        break;
      }
      // safeClick is the role+name path only — it calls getByRole under the hood, and
      // Playwright rejects an empty role outright ("Role must not be empty"). A target
      // carrying only text/label/placeholder/testId is legitimate (dynamic content the
      // discovery snapshot never saw), so route it through the same resolver every other
      // action uses instead of passing empty strings that silently drop the target.
      // A verified css selector wins: safeClick goes through getByRole, which cannot match
      // an element whose accessible name is empty or was derived by discovery.
      // Not for a target inside an iframe either: safeClick resolves against `page` and navigates
      // with page.goto/page.url, none of which a frame root offers; locate() via locator(t) does.
      // A record action Lightning keeps under "Show more actions" (a Service Appointment shows New Contact,
      // New Opportunity, New Case and hides Edit; run 2026-11-15T11-55-56-797Z-7153003e timed out on it).
      const more = /\.(salesforce|force)\.com/i.test(baseUrl) && t.role === "button" && t.name && !t.frame
        && !/^(save|cancel|show more actions)$/i.test(t.name);
      if (more) code += `  { const sfItem = await sfMoreItem(page, ${locator(t)}, ${q(t.name!)}); if (sfItem) await sfItem.click({ timeout: ${ASSERT_TIMEOUT_MS} }); else `;
      if (!t.css && !t.frame && t.role && t.name) {
        const nthParam = t.nth !== undefined ? `, ${t.nth}` : '';
        code += `${more ? "" : "  "}await safeClick(page, ${q(t.role)}, ${q(t.name)}${nthParam});`;
      } else {
        code += `${more ? "" : "  "}await ${locator(t)}.click({ timeout: ${ASSERT_TIMEOUT_MS} });`;
      }
      if (more) code += " }";
      // ACTION_SETTLE_ENABLED off: the original post-click wait (restored from before af728d7). On, the
      // click is wrapped in armActionSettle instead (see generateSpec).
      if (!actionSettleEnabled()) code += `
  await page.waitForLoadState("domcontentloaded", { timeout: ${ASSERT_TIMEOUT_MS} }).catch(() => {});`;
      break;
    }

    case "fill":
      if (projectLoginOrigin && kindOfEnvVar(isEnvValueRef(step.value))) {
        const checkOrigin = `if (new URL(page.url()).origin !== ${q(projectLoginOrigin)}) throw new Error("Sign-in blocked: the page is outside the saved test account's site.");`;
        code += `  { ${checkOrigin} const el = ${locator(step.target!, "fill")}; await el.focus({ timeout: ${ASSERT_TIMEOUT_MS} }); ${checkOrigin} await el.fill(${valueCode(step.value)}, { timeout: ${ASSERT_TIMEOUT_MS} }); }`;
        break;
      }
      // A date-time field (testData.dateTimeFills marks it "sf-dt-"): its own Date and Time boxes, found by the
      // field's label (a form has several boxes named just "Date"). Mirrored by liveExtend's sfDateTimeLive.
      if (step.id.startsWith("sf-dt-") && step.target?.name) {
        code += `  await sfDateTime(page, ${q(step.target.name)}, ${valueCode(step.value)});`;
        break;
      }
      // Focus, then the one fill. A field holding a value that redraws on focus (Lightning shows a
      // percent as "10%", the raw "10" when focused) drops the selection fill() made, so the text
      // was added to the old value: "1010" (run 2026-11-02T17-24-47-449Z-ab0328f3). Mirrored by
      // runStepLive's fill in liveExtend.ts.
      code += `  { const el = ${locator(step.target!, "fill")}; await el.focus({ timeout: ${ASSERT_TIMEOUT_MS} }); await el.fill(${valueCode(step.value)}, { timeout: ${ASSERT_TIMEOUT_MS} }); }`;
      break;

    case "select":
      // A lookup (Target.lookup, set from the org model): type, wait for the suggestions, pick the
      // match — or the first suggestion with an empty value. See LOOKUP_HELPER.
      if (step.target!.lookup) {
        code += `  await lookupPick(page, ${locator(step.target!, "select")}, ${valueCode(step.value)}${step.target!.frame ? `, ${frameRootCode(step.target!)}` : ""});`;
        break;
      }
      // choose() decides selectOption-vs-click-the-option at run time, from the element's real
      // tag. See CHOOSE_HELPER. Emitting selectOption() here is what TD-70 was.
      // A target in an iframe passes its frame root as choose()'s 4th argument, for the two
      // lookups that must happen in the target's own document. Omitted otherwise, so a spec with
      // no frames is emitted exactly as before.
      code += `  await choose(page, ${locator(step.target!, "select")}, ${valueCode(step.value)}${step.target!.frame ? `, ${frameRootCode(step.target!)}` : ""});`;
      break;

    case "upload":
      {
      const assets = step.assets ?? (step.asset ? [step.asset] : []);
      if (!assets.length) throw new Error(`Upload step ${step.id} has no asset`);
      // A file name may carry a run token ("QA-proof-{{uid}}.pdf"): each replay then uploads under a
      // name of its own, so a later check for that name can only be satisfied by THIS run's upload,
      // never by a copy an earlier run left on the record. Resolved from the run's one RUN_CTX, the
      // same context a fill or an assertion value uses (valueCode).
      const nameCode = (name: string) => hasRunToken(name) ? `resolveRunTokens(${q(name)}, RUN_CTX)` : q(name);
      const payloads = `[${assets.map((a) => `resolveTestAsset(${q(a.ref)}, ${nameCode(a.fileName)}, ${q(a.mimeType)})`).join(", ")}]`;
      code += step.uploadMode === "drop"
        ? `  await dropFiles(${locator(step.target!, "upload")}, ${payloads});`
        : `  await ${locator(step.target!, "upload")}.setInputFiles(${payloads});`;
      break;
      }

    case "check":
      // A named radio or checkbox with no selector is found by its role and name. The generic field
      // lookup searched open dialogs near the text, and a screen flow's page (which has a modal-style
      // container) never matched (run 2026-11-10T08-43-46-389Z-e1f1d89b). force: Lightning draws its
      // own control over the input, and its label "intercepts pointer events".
      code += isNamedToggle(step.target)
        ? `  await page.getByRole(${q(step.target!.role!)}, { name: ${q(step.target!.name!)}, exact: true }).first().${step.value === "false" ? "uncheck" : "check"}({ force: true, timeout: ${ASSERT_TIMEOUT_MS} });`
        // A styled box over the input "intercepts pointer events" (run 2026-11-10T19-37-34-634Z-c2d480b3,
        // the Case form's "Send notification email to contact"): that one error, and only it, retries forced.
        // Forced, the click still landed on the drawn box and "did not change its state" (run
        // 2026-11-10T20-48-38-282Z-c4075a7d): the input's own DOM click toggles it, then it must read checked.
        : step.value === "false"
          ? `  { const box = ${locator(step.target!, "check")};\n    await box.uncheck({ timeout: ${ASSERT_TIMEOUT_MS} }).catch(async (e) => {\n      if (!/intercepts pointer events|did not change its state/.test(String(e))) throw e;\n      if (await box.isChecked()) await box.evaluate((el) => el.click());\n      if (await box.isChecked()) throw e;\n    }); }`
          : `  { const box = ${locator(step.target!, "check")};\n    await box.check({ timeout: ${ASSERT_TIMEOUT_MS} }).catch(async (e) => {\n      if (!/intercepts pointer events|did not change its state/.test(String(e))) throw e;\n      if (!(await box.isChecked())) await box.evaluate((el) => el.click());\n      if (!(await box.isChecked())) throw e;\n    }); }`;
      break;

    case "press":
      // A press with no target ("press Enter" right after a fill) goes to whatever has focus, as a
      // person's key press does. locator() needs a target: it threw "reading 'frame'" here and the
      // whole run died at the generate stage (run 2026-10-28T05-23-15-586Z-2e6fd7ae).
      code += step.target
        ? `  await ${locator(step.target)}.press(${q(step.value ?? "Enter")}, { timeout: ${ASSERT_TIMEOUT_MS} });`
        : `  await page.keyboard.press(${q(step.value ?? "Enter")});`;
      break;

    case "wait":
      code += `  await page.waitForTimeout(${Number(step.value ?? 1000)});`;
      break;

    case "assert":
      code += emitAssert(step);
      break;

    default:
      throw new Error(`Unknown action: ${(step as any).action}`);
  }

  if (isAuthTriggeringStep(step)) {
    code += `\n  await waitForAuthSettle(page);`;
  }

  return code;
}

// -----------------------------------------------------------------------------
// Step label helper — human-readable name for test.step()
// -----------------------------------------------------------------------------

export function stepLabel(step: Step, index: number, baseUrl: string): string {
  const t = step.target;
  const name = t?.name ? ` '${t.name}'` : t?.field ? ` '${t.field}'` : "";
  // A credential the user supplied is an env reference here, not the literal. Label it in
  // words: this string ends up in results.json and in the UI's step list, and "${env:...}"
  // reads like a bug to anyone looking at it.
  const val = isEnvValueRef(step.value) ? " the credentials you provided"
    : step.value ? ` '${step.value}'` : "";
  switch (step.action) {
    case "navigate": {
      const u = t?.url ?? "/";
      if (isFrontdoorRef(u)) return "Sign in through the Salesforce org connection";
      if (isSecondUserRef(u)) return "Sign in as the second user (the approver)";
      if (personaFrontdoorSlug(u)) return "Sign in through this persona's Salesforce org connection";
      if (recordRefObject(u)) {
        const n = recordRefIndex(u)!;
        return `Go back to the ${recordRefObject(u)} record this test created${n > 1 ? `, number ${n}` : ""}`;
      }
      const full = u.startsWith("http") ? u : baseUrl.replace(/\/$/, "") + u;
      return `Navigate to ${full}`;
    }
    case "click": return `Click${name}`;
    case "fill": return `Fill${name} with${val}`;
    case "select": return `Select${val} in${name}`;
    case "upload": return `Upload '${(step.assets ?? (step.asset ? [step.asset] : [])).map((a) => a.fileName).join(", ") || "file"}' to${name}${step.uploadMode === "drop" ? " by drag and drop" : ""}`;
    case "check": return `${step.value === "false" ? "Uncheck" : "Check"}${name}`;
    case "press": return name ? `Press${val || " Enter"} in${name}` : `Press${val || " Enter"}`;
    case "wait": return `Wait ${step.value ?? 1000}ms`;
    case "assert": {
      const assertion = step.assertion ?? "visible";
      if (assertion === "text_contains") return `Assert${name} contains${val}`;
      if (assertion === "text_equals") return `Assert${name} text is${val}`;
      if (assertion === "url_contains") return `Assert URL contains${val}`;
      if (assertion === "title_contains") return `Assert page title contains${val}`;
      if (assertion === "title_equals") return `Assert page title is${val}`;
      if (assertion === "opens_url_contains") return `Assert${name} opens an address containing${val}`;
      if (assertion === "count_equals") return `Assert${name} count is${val}`;
      if (assertion === "alert_contains") return `Assert an alert says${val}`;
      return `Assert${name} is ${assertion}`;
    }
    default: return `Step ${index + 1}: ${step.action}`;
  }
}

// -----------------------------------------------------------------------------
// The fixed Salesforce login (D-65) — emitted only when ir.meta.fixedLogin === "salesforce"
// -----------------------------------------------------------------------------

/**
 * One fixed login routine for a Salesforce test, instead of replaying the recorded clicks one by one.
 *
 * WHY: the recorded steps are a list of clicks taken on the page DISCOVERY saw. A test runs in a
 * fresh browser that can be shown a different first screen (the email-first "Log In with Username"
 * screen, TD-171), ad requests that slow the page, or a one-screen form whose password box draws
 * late. Discovery already handles all of these (D-64, `salesforceOrgLogin.ts`); this is the same
 * logic, restated as plain Playwright code because the spec is a standalone file that shares
 * nothing with the pipeline (D-06). It is NOT an import, and nothing pins the two equal — the same
 * accepted drift risk as TD-07. `tests/salesforceFixedLoginSpec.test.ts` runs THIS text in Chromium.
 *
 * The decisions are structural, as in D-64: which inputs are visible and which host the page is on.
 * No `page.evaluate` (TD-40), so nothing here is affected by esbuild's `__name` wrapping. The
 * credentials are read from process.env at run time, exactly as the replayed steps read them.
 */
const SALESFORCE_LOGIN_HELPER = `
async function salesforceLogin(page, loginUrl) {
  // c.salesforce.com serves the login page's marketing panel; it is never needed to log in.
  await page.route((url) => url.hostname === "c.salesforce.com", (route) => route.abort());
  await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  const username = page.locator('#username, input[name="username"]').first();
  const password = page.locator('#password, input[name="pw"], input[type="password"]').first();
  const submit = page.locator('#Login, input[type="submit"], button[type="submit"]').first();
  const switchLink = page.getByText(/log in with username/i).first();
  // The email-first screen's email box can ALSO be #username, so the switch link is checked first.
  const deadline = Date.now() + 20000;
  for (;;) {
    // Checked FIRST on every pass: a switch link that never goes away must not loop forever.
    if (Date.now() > deadline) {
      throw new Error("Salesforce login: no username form appeared within 20s. Still at " + salesforceWhere(page) + ".");
    }
    if (await switchLink.isVisible().catch(() => false)) {
      await switchLink.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(500);
      continue;
    }
    if (await username.isVisible().catch(() => false)) break;
    await page.waitForTimeout(250);
  }
  await username.fill(process.env.TEST_USERNAME ?? "", { timeout: 10000 });
  // One screen or two: give a one-screen form 2.5s to draw its password box before deciding.
  const oneScreen = await password.waitFor({ state: "visible", timeout: 2500 }).then(() => true, () => false);
  if (!oneScreen) {
    await submit.click({ timeout: 10000 });
    const screenTwo = await password.waitFor({ state: "visible", timeout: 15000 }).then(() => true, () => false);
    if (!screenTwo) throw new Error((await salesforceLoginFailure(page, "no password box appeared after the username was sent")).message);
  }
  await password.fill(process.env.TEST_PASSWORD ?? "", { timeout: 10000 });
  await submit.click({ timeout: 10000 });
  const landed = await password.waitFor({ state: "hidden", timeout: 30000 }).then(() => true, () => false);
  if (!landed) throw new Error((await salesforceLoginFailure(page, "the login form was still showing 30s after submitting")).message);
  // The password box also disappears when Salesforce swaps in a verification-code screen or hands
  // the login to another company's sign-in page, so "hidden" alone is not proof of a session.
  const after = await salesforceLoginFailure(page, "");
  if (after.kind === "verification" || after.kind === "sso") throw new Error(after.message);
}

function salesforceWhere(page) {
  // Origin and path only: a sign-in redirect can carry a session id in its query (sid=).
  try { const u = new URL(page.url()); return u.origin + u.pathname; } catch { return "an unknown page"; }
}

async function salesforceLoginFailure(page, fallback) {
  // Which screen the login stopped on, decided from which inputs are visible and which host the
  // page is on — never from Salesforce's wording (D-64). Returns { kind, message }.
  let host = "";
  try { host = new URL(page.url()).hostname.toLowerCase(); } catch {}
  const salesforceHost = ["salesforce.com", "force.com", "salesforce-setup.com", "visualforce.com"]
    .some((d) => host === d || host.endsWith("." + d));
  if (host && !salesforceHost) {
    return { kind: "sso", message: "Salesforce login: the login left Salesforce for " + host + ": this org signs in through "
      + "single sign-on, which a test can't drive. Use a user who logs in with a Salesforce username and password." };
  }
  const passwords = await page.locator('input[type="password"]:visible').count().catch(() => 0);
  const usernames = await page.locator('#username:visible, input[name="username"]:visible').count().catch(() => 0);
  const codes = await page.locator('input[autocomplete="one-time-code"]:visible, input[inputmode="numeric"]:visible, '
    + 'input[type="tel"]:visible, input[type="number"]:visible').count().catch(() => 0);
  if (codes > 0 && passwords === 0 && usernames === 0) {
    return { kind: "verification", message: "Salesforce login: Salesforce asked for a verification code — it doesn't "
      + "recognise this IP address. Add 0.0.0.0–255.255.255.255 to the Login IP Ranges on this user's profile." };
  }
  if (passwords >= 2) {
    return { kind: "passwordChange", message: "Salesforce login: Salesforce wants this user's password changed. "
      + "Log in once by hand, set a new password, and run again." };
  }
  if (passwords > 0 || usernames > 0) {
    return { kind: "badCredentials", message: "Salesforce login: still on the login form after submitting — the username "
      + "or password was not accepted. Sandbox usernames are the production username plus the sandbox name, e.g. user@example.com.uat" };
  }
  return { kind: null, message: "Salesforce login: " + fallback + ". Stopped at " + salesforceWhere(page) + "." };
}
`;

/**
 * The fixed-login block of an IR: the indices of its leading `auth-*` steps, when the first one is
 * the prefix's navigate to the login page. Empty when the IR is not marked or the block is not
 * recognisable (an edited case whose login was rearranged) — the steps are then emitted one by one.
 */
function fixedLoginBlock(ir: IR): { loginUrl: string; ids: Set<number> } | null {
  if (ir.meta.fixedLogin !== "salesforce") return null;
  // Switching the flag off switches it off everywhere — including a case saved to the library while
  // it was on, which still carries the marker. Its login is then emitted step by step, as before.
  if (process.env.SALESFORCE_FIXED_LOGIN !== "true") return null;
  const first = ir.steps[0];
  if (first?.id !== "auth-0" || first.action !== "navigate" || !first.target?.url) return null;
  const ids = new Set<number>();
  for (let i = 0; i < ir.steps.length && /^auth-\d+$/.test(ir.steps[i].id); i++) ids.add(i);
  return { loginUrl: first.target.url, ids };
}

// -----------------------------------------------------------------------------
// Generate Playwright spec
// -----------------------------------------------------------------------------

/**
 * @param screenshotDir where per-step screenshots go, relative to the process CWD.
 *   REQUIRED in practice: the previous hard-coded "artifacts/" was relative to the CWD of
 *   the Playwright process (the project root), so every run and every case in a suite
 *   overwrote the same artifacts/step-N.png files. On a multi-user deployment that is a
 *   cross-user leak, since concurrent runs share one CWD.
 */
/**
 * REPLAY_FAIL_ON_SERVER_ERROR (read at generation time, so the spec text shows the behaviour). The page can
 * show its confirmation while the app's own API answered 5xx; no page assertion catches that. Only the
 * test's own origin and only document/xhr/fetch responses count. Reported after the last step, and never
 * over a failure the test already has. Known limit: a case that EXPECTS a server error cannot be told apart.
 */
function serverErrorGuardOn(): boolean {
  return /^(1|true|yes|on)$/i.test(process.env.REPLAY_FAIL_ON_SERVER_ERROR ?? "");
}
function serverErrorHelper(baseUrl: string): string {
  let origin = "";
  try { origin = new URL(baseUrl).origin; } catch { return ""; }
  return `const SERVER_ERROR_ORIGIN = ${q(origin)};
const serverErrors = new WeakMap();
function watchServerErrors(page, seen) {
  page.on("response", (res) => {
    try {
      if (res.status() < 500 || seen.length >= 20) return;
      const req = res.request();
      if (!["document", "xhr", "fetch"].includes(req.resourceType())) return;
      const u = new URL(res.url());
      if (u.origin !== SERVER_ERROR_ORIGIN) return;
      seen.push(req.method() + " " + u.pathname + " -> " + res.status());
    } catch { /* never fail a test over its own watcher */ }
  });
}
test.beforeEach(async ({ page }) => {
  const seen = [];
  serverErrors.set(page, seen);
  watchServerErrors(page, seen);
});
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) return;
  const seen = serverErrors.get(page) ?? [];
  if (seen.length) throw new Error("Server error during the test: " + seen.slice(0, 3).join("; "));
});`;
}

/**
 * PERSONAS_ENABLED: each persona gets its OWN browser context — its own cookies, local and session
 * storage, IndexedDB, service workers and SSO provider session — like a separate incognito window.
 * That is what makes switching persona correct on any site, whatever it keeps its login in; clearing
 * storage in one shared context misses IndexedDB-based logins (Firebase, Auth0, Supabase …) and an
 * identity provider's own domain. A persona met again goes back to its still-signed-in page, so it
 * signs in once per test. The first persona uses the test's own `page` (its video, trace and
 * screenshots); one that follows default-user steps on it starts from a cleared session.
 */
const PERSONA_HELPER = (needsResetFirst: boolean, watchErrors: boolean) => `  activePage = page;
  const PERSONA_PAGES = new Map();
  const openPersona = async (name) => {
    if (PERSONA_PAGES.has(name)) return { p: PERSONA_PAGES.get(name), fresh: false };
    let p = page;
    if (PERSONA_PAGES.size > 0) {
      const use = test.info().project.use || {};
      const ctx = await browser.newContext({
        viewport: use.viewport === undefined ? page.viewportSize() : use.viewport,
        ...(use.locale ? { locale: use.locale } : {}),
        ...(use.timezoneId ? { timezoneId: use.timezoneId } : {}),
      });
      EXTRA_CONTEXTS.push(ctx);
      p = await ctx.newPage();${watchErrors ? "\n      watchServerErrors(p, serverErrors.get(page));" : ""}
    }${needsResetFirst ? `
    else {
      ${SESSION_RESET_CODE.replace(/\n/g, "\n      ")}
    }` : ""}
    PERSONA_PAGES.set(name, p);
    return { p, fresh: true };
  };
`;

/**
 * The code at the first step of a persona block: switch `page` to that persona's own page, and on
 * its first use run its login block. The block's fills are `${env:TEST_*__<SLUG>}` references, so
 * the spec reads them from the environment like every other credential and never contains a value.
 */
function personaLoginCode(ir: IR, name: string): string {
  const def = personaDef(ir, name);
  if (!def) return "";
  const steps = def.login.map((s) => {
    const emitted = emitStep(s, ir.meta.baseUrl);
    const signed = s.action === "click" && actionSettleEnabled()
      ? `{ const settleAfterClick = armActionSettle(page); try {\n${emitted}\n} finally { await settleAfterClick(); } }`
      : emitted;
    // OTP_PAUSE_ENABLED: a persona's own sign-in can ask for a code too.
    return otpPauseEnabled() && (s.action === "click" || s.action === "press")
      ? `${signed}\nawait answerOtpIfAsked(page, ${q(ir.meta.title)});` : signed;
  });
  return `// As ${name.replace(/[\r\n]/g, " ")}: this persona's own browser context, signed in on first use.\n`
    + `{ const persona = await openPersona(${q(name)}); page = persona.p; activePage = page; await page.bringToFront().catch(() => {});\n`
    + `  if (persona.fresh) {\n${steps.join("\n").split("\n").map((l) => "    " + l).join("\n")}\n  } }\n`;
}

/**
 * OTP_PAUSE_ENABLED: after a click or an Enter, if the page now asks for a verification code (its text
 * says so AND a code box is visible), the spec asks Testbench for the code — POST to TB_OTP_URL with
 * the run's one-time token — waits while the person types it on the run page, then fills it (one box,
 * or one character per box for split boxes) and submits. No code (skipped or timed out): it carries on,
 * and the next step fails or the run ends Blocked, exactly as before. The code is never logged here.
 * Both the text and the box must be there, so an ordinary page mentioning "code" is left alone.
 */
const OTP_HELPER = `const OTP_TEXT = /check your (email|phone|inbox)|verification code|verify (your|it's)|6[- ]digit|one[- ]time (code|password|passcode)|\\bOTP\\b|enter (the|your) code|security code|authentication code|two[- ]factor|2-?step|2fa/i;
const OTP_NAME = /otp|one[- ]?time|verification[- ]?code|2fa|passcode/i;
const OTP_NOT = /cvv|cvc|csc|card/i;
// Structural, not textual: a box that says it is a one-time code, a box whose own name/label/placeholder says so,
// or a group of 4-8 single-character boxes. A payment security code (CVV) never counts.
async function findOtpBoxes(page) {
  const all = page.locator("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]) >> visible=true");
  const infos = await all.evaluateAll((els) => els.map((el) => {
    const label = (el.labels && el.labels[0] ? el.labels[0].innerText : "") + " " + (el.getAttribute("aria-label") || "");
    return { ac: (el.getAttribute("autocomplete") || "").toLowerCase(), name: el.getAttribute("name") || "", id: el.id || "", ph: el.getAttribute("placeholder") || "", label, max: el.getAttribute("maxlength") || "" };
  })).catch(() => []);
  const own = (x) => [x.name, x.id, x.ph, x.label].join(" ");
  const ok = (x) => !/^cc-/.test(x.ac) && !OTP_NOT.test(own(x));
  const idx = [];
  infos.forEach((x, i) => { if (ok(x) && (x.ac === "one-time-code" || OTP_NAME.test(own(x)))) idx.push(i); });
  if (!idx.length) {
    const single = [];
    infos.forEach((x, i) => { if (ok(x) && x.max === "1") single.push(i); });
    if (single.length >= 4 && single.length <= 8) idx.push(...single);
  }
  return idx.map((i) => all.nth(i));
}
async function answerOtpIfAsked(page, caseTitle) {
  if (!process.env.TB_OTP_URL || !process.env.TB_OTP_TOKEN) return;
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  let text = "";
  try { text = await page.locator("body").innerText({ timeout: 3000 }); } catch { return; }
  if (!OTP_TEXT.test(text)) return;
  const found = await findOtpBoxes(page);
  const count = found.length;
  if (!count) return;
  const boxes = { first: () => found[0], last: () => found[count - 1], nth: (i) => found[i] };
  const prompt = (text.split("\\n").find((l) => OTP_TEXT.test(l)) || "").trim().slice(0, 200);
  let code = "";
  try {
    const res = await fetch(process.env.TB_OTP_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-otp-token": process.env.TB_OTP_TOKEN },
      body: JSON.stringify({ host: new URL(page.url()).host, prompt, caseTitle }),
    });
    if (res.status === 200) code = String((await res.json()).code || "");
  } catch { return; }
  if (!code) return;
  if (count > 1 && code.length === count) {
    for (let i = 0; i < count; i++) await boxes.nth(i).fill(code[i], { timeout: 10000 });
  } else {
    await boxes.first().fill(code, { timeout: 10000 });
  }
  const submit = page.getByRole("button", { name: /verify|confirm|continue|submit|next|sign in|log in|done/i });
  if (await submit.count().catch(() => 0)) await submit.first().click({ timeout: 10000 }).catch(() => {});
  else await boxes.last().press("Enter").catch(() => {});
  await page.waitForLoadState("domcontentloaded").catch(() => {});
}`;

export function generateSpec(ir: IR, screenshotDir = "artifacts", projectLoginOrigin?: string): string {
  // A persona the test does not define, or a login block typing someone else's password, would run
  // as the wrong user — refused here rather than emitted (personas.ts).
  const personaProblem = personaProblems(ir);
  if (personaProblem) throw new Error(`cannot build this test: ${personaProblem}`);
  const personaCount = personasUsed(ir.steps).length;
  // Default-user steps before the first persona leave a session on the test's page to clear.
  const firstPersonaAt = ir.steps.findIndex((s) => s.persona);
  // Forward slashes and no trailing separator: this string is embedded in generated code and
  // has to be valid on Windows too, where path.join produces backslashes that would need
  // escaping inside a JS string literal.
  const shotDir = screenshotDir.replace(/\\/g, "/").replace(/\/+$/, "");

  // D-65: on a fixed-login IR the leading auth-* steps become ONE login routine. Still one
  // test.step() per IR step (executor.ts and failureAnalysis.ts map steps by position): the first
  // runs the whole login and screenshots where it landed; the rest record that it is done and take
  // no screenshot, so no login frame (with the username readable) is written (TD-173).
  const login = projectLoginOrigin ? null : fixedLoginBlock(ir);
  // A text check after a click on a record's "Details" tab first scrolls its lower sections into
  // being: Lightning draws them only when scrolled to (run 2026-10-26T07-53-42-185Z-83b50b3b).
  const detailsAt = ir.steps.findIndex((s) => s.action === "click" && s.target?.role === "tab" && s.target.name === "Details");
  // alert_contains (ALERT_WATCH_HELPER): the nearest earlier non-assert step of each check is the one watched.
  const alertArmIndexes = new Set<number>();
  ir.steps.forEach((s, j) => {
    if (s.action !== "assert" || s.assertion !== "alert_contains") return;
    for (let p = j - 1; p >= 0; p--) if (ir.steps[p].action !== "assert" && ir.steps[p].action !== "wait") { alertArmIndexes.add(p); break; }
  });
  const orgConnection = ir.steps.some((s) => s.action === "navigate" && isFrontdoorRef(s.target?.url ?? ""))
    // Personas signing in through their own org connections are on the same Salesforce org.
    || (ir.meta.personas ?? []).some((p) => p.login.some((s) => s.action === "navigate" && !!personaFrontdoorSlug(s.target?.url)));
  const body = ir.steps
    .map((step, i) => {
      if (login?.ids.has(i)) {
        if (i === 0) {
          return `    await test.step(${q("Log in to Salesforce (fixed login)")}, async () => {\n` +
            `      await salesforceLogin(page, ${q(login.loginUrl)});\n` +
            `      await shot(page, ${q(`${shotDir}/step-${i + 1}.png`)});\n    });`;
        }
        return `    await test.step(${q(`${stepLabel(step, i, ir.meta.baseUrl)} (done by the Salesforce login)`)}, async () => {\n` +
          `      // Performed inside salesforceLogin() in the first step.\n    });`;
      }
      const label = step.persona ? `As ${step.persona}: ${stepLabel(step, i, ir.meta.baseUrl)}` : stepLabel(step, i, ir.meta.baseUrl);
      // PERSONAS_ENABLED: where the assigned persona changes, sign the browser out and that persona
      // in, INSIDE this step — one test.step() per IR step stays true (executor.ts and
      // failureAnalysis.ts map steps by position).
      const personaLogin = startsPersonaBlock(ir.steps, i) ? personaLoginCode(ir, step.persona!) : "";
      const reveal = step.action === "assert" && step.target?.field && (step.assertion === "text_contains" || step.assertion === "text_equals" || step.assertion === "visible")
        ? `await sfReveal(page, ${q(step.target.field)});\n`
        : detailsAt >= 0 && i > detailsAt && step.action === "assert" && step.target?.text
        && (step.assertion === "visible" || step.assertion === "hidden")
        ? `await sfReveal(page, ${q(step.target.text)});\n`
        // A related list's own menu ("Show actions for Approval History"): Lightning draws a related list only
        // once it is scrolled to (run 2026-11-13T05-00-05-164Z-7f9fd73a timed out with it below the fold).
        : orgConnection && step.action === "click" && /^Show actions for .+/.test(step.target?.name ?? "")
        // The heading shows long before the list's menu does (runs 2026-11-13T05-58-38-915Z-cd560909 and
        // T06-13-33-779Z-9f995e50 clicked too soon), so the wait is for the menu button itself.
        ? `await sfReveal(page, ${q(step.target!.name!.replace(/^Show actions for /, ""))}, page.getByRole("button", { name: ${q(step.target!.name!)}, exact: true }).first());\n` : "";
      const dismiss = orgConnection && (step.action === "fill" || step.action === "select" || step.action === "click")
        ? "await sfDismissDuplicates(page);\n" : "";
      const saveThrough = orgConnection && step.action === "click" && /^save$/i.test((step.target?.name ?? "").trim())
        ? "\nawait sfSaveThroughDuplicates(page);" : "";
      const emitted = emitStep(step, ir.meta.baseUrl, projectLoginOrigin);
      const action = step.action === "click" && actionSettleEnabled()
        ? `{ const settleAfterClick = armActionSettle(page); try {\n${emitted}\n} finally { await settleAfterClick(); } }`
        : emitted;
      // OTP_PAUSE_ENABLED: off, nothing is added and the spec is byte-identical.
      const otp = otpPauseEnabled() && (step.action === "click" || step.action === "press")
        ? `\nawait answerOtpIfAsked(page, ${q(ir.meta.title)});` : "";
      const code = personaLogin + (alertArmIndexes.has(i) ? "await armAlertWatch(page);\n" : "") + dismiss + reveal + action + otp + saveThrough;
      const indented = code.split("\n").map((l) => "    " + l).join("\n");
      return `    await test.step(${q(label)}, async () => {\n${indented}\n      await shot(page, ${q(`${shotDir}/step-${i + 1}.png`)}${step.action === "assert" ? ", true" : ""});\n    });`;
    })
    .join("\n");

  // A `//` line comment breaks on ANY embedded newline — collapsing to a single space (not
  // cutAtBoundary, which preserves internal newlines on purpose for multi-line text) is what
  // truncNote below already does for truncationNote; feature/sourcePrompt need the same
  // treatment since sourcePrompt is free-form user text that can contain a literal newline.
  const oneLine = (s: string, max = 300) => s.replace(/\s+/g, " ").trim().slice(0, max);

  const truncNote = ir.meta.truncated
    ? `// PARTIAL: verified only up to the last grounded step — ${(
      ir.meta.truncationNote ??
      "further steps could not be grounded"
    )
      .replace(/\s+/g, " ")
      .slice(0, 200)}\n`
    : "";

  const needsLocate = body.includes("await locate(") || body.includes("await safeClick(");
  const needsSafeClick = body.includes("await safeClick(");
  const needsAssertChoice = body.includes("await assertChoice(");
  const needsAssertGone = body.includes("await assertGone(");
  const needsField = body.includes("await field(");
  const needsChoose = body.includes("await choose(");
  const needsLookup = body.includes("await lookupPick(");
  const needsScope = needsField || needsChoose || needsSafeClick;

  const needsAuthSettle = body.includes(
    "await waitForAuthSettle(page)"
  );

  const needsTestAsset = body.includes("resolveTestAsset(");
  const needsDropFiles = body.includes("await dropFiles(");

  const serverErrorChecks = serverErrorGuardOn() ? serverErrorHelper(ir.meta.baseUrl) : "";
  const helper = [
    // Unconditional, unlike the others: every step calls shot(), so a `needsShot` flag could
    // only ever be true — and if the splice order ever shifted it could compute false and emit
    // a spec that calls an undefined function. Always-on cannot fail that way.
    SHOT_HELPER,
    body.includes("armActionSettle(page)") ? ACTION_SETTLE_HELPER : "",
    body.includes("armAlertWatch(page)") || body.includes("await expectAlert(") ? ALERT_WATCH_HELPER : "",
    needsLocate ? LOCATE_HELPER : "",
    needsScope ? SCOPE_HELPER : "",
    needsField ? FIELD_HELPER : "",
    needsChoose ? CHOOSE_HELPER : "",
    needsLookup ? LOOKUP_HELPER : "",
    needsSafeClick ? SAFE_CLICK_HELPER : "",
    needsAssertChoice ? ASSERT_CHOICE_HELPER : "",
    needsAssertGone ? ASSERT_GONE_HELPER : "",
    needsAuthSettle ? AUTH_SETTLE_HELPER : "",
    needsTestAsset ? `function resolveTestAsset(ref: string, fileName: string, mimeType: string) {
  if (!/^[0-9a-f]{32}$/.test(ref)) throw new Error("Invalid Testbench asset reference");
  const file = path.resolve(process.env.TESTBENCH_ASSET_DIR || ".testbench-assets", ref);
  if (!existsSync(file)) throw new Error("Test file " + fileName + " is unavailable on this runner (asset " + ref + ")");
  return { name: fileName, mimeType, buffer: readFileSync(file) };
}` : "",
    needsDropFiles ? `async function dropFiles(target: import("@playwright/test").Locator, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const encoded = files.map((f) => ({ name: f.name, mimeType: f.mimeType, base64: f.buffer.toString("base64") }));
  await target.evaluate((el, items) => {
    const transfer = new DataTransfer();
    for (const item of items) {
      const raw = atob(item.base64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      transfer.items.add(new File([bytes], item.name, { type: item.mimeType }));
    }
    for (const type of ["dragenter", "dragover", "drop"]) {
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  }, encoded);
}` : "",
    login ? SALESFORCE_LOGIN_HELPER : "",
    // One context per run of this spec, for every run-token value (see valueCode): the same resolver
    // source the grounding replay uses (text.ts, TD-07). The context rides in results.json as the
    // "run-tokens" annotation, so the report can show the values this run actually typed.
    // Random, not clock-derived: two cases of one suite can start in the same millisecond
    // (SUITE_CASE_CONCURRENCY, D-73), and a repeated uid or phone trips an org's duplicate rules.
    body.includes("resolveRunTokens(")
      ? `const RUN_CTX = { uid: (Math.random().toString(36).slice(2) + "000000").slice(0, 6), phone: "415555" + String(Math.floor(Math.random() * 10000)).padStart(4, "0"), now: Date.now() };
const resolveRunTokens = ${RESOLVE_RUN_TOKENS_JS};
test.beforeEach(() => { test.info().annotations.push({ type: "run-tokens", description: JSON.stringify(RUN_CTX) }); });`
      : "",
    // Phase D: an org-connection spec notes every record page its browser reached, the page a
    // create's Save opens, as the "sf-records" annotation; the run's cleanup deletes only those the
    // org confirms this user created during the run (salesforceCleanup.ts).
    body.includes(`process.env.${FRONTDOOR_ENV}`) ? SF_RECORDS_HELPER : "",
    body.includes("await sfReveal(") ? SF_REVEAL_HELPER : "",
    body.includes("await answerOtpIfAsked(") ? OTP_HELPER : "",
    body.includes("await sfFieldShown(") ? SF_FIELD_SHOWN_HELPER : "",
    body.includes("await sfDismissDuplicates(") ? SF_DISMISS_DUPLICATES_HELPER : "",
    body.includes("await sfOpenRecord(") ? SF_OPEN_RECORD_HELPER : "",
    body.includes("await sfFieldValue(") ? SF_FIELD_HELPER : "",
    body.includes("await sfDateTime(") ? SF_DATETIME_HELPER : "",
    body.includes("await sfMoreItem(") ? SF_MORE_ITEM_HELPER : "",
    serverErrorChecks,
  ]
    .filter(Boolean)
    .join("\n\n");

  const spec = `import { test, expect } from "@playwright/test";
import { writeFileSync${needsTestAsset ? ", existsSync, readFileSync" : ""} } from "node:fs";
${needsTestAsset ? 'import path from "node:path";\n' : ""}
${ helper }

// AUTO-GENERATED from IR — do not edit by hand.
// Feature: ${oneLine(ir.meta.feature, 100)}
// Priority: ${ir.meta.priority}
// Source: ${oneLine(ir.meta.sourcePrompt, 300)}
${ truncNote }
// Record where the flow actually ended up. Some apps stop automation dead — an emailed
// verification code, an external OAuth provider — and a run that halts there must be reported
// as blocked with proof, not as a pass or as a bug in the app. afterEach, not a final step, so
// it still runs when the test fails.
${ personaCount ? `let activePage;
const EXTRA_CONTEXTS = [];
test.afterEach(async ({ page: fixturePage }) => {
  // A persona test moves its page variable to the persona's own page: that is where the flow ended.
  const page = activePage || fixturePage;
  try {
    const text = await page.locator("body").innerText({ timeout: 5000 });
    writeFileSync(${q(`${shotDir}/final-page.txt`)}, page.url() + "\\n" + text.slice(0, 4000));
  } catch { /* best effort: never fail a test over its own postscript */ }
  // Closed here, not at the end of the test body, so a step that throws still releases them.
  for (const c of EXTRA_CONTEXTS) await c.close().catch(() => {});
  EXTRA_CONTEXTS.length = 0;
  activePage = undefined;
});` : `test.afterEach(async ({ page }) => {
  try {
    const text = await page.locator("body").innerText({ timeout: 5000 });
    writeFileSync(${q(`${shotDir}/final-page.txt`)}, page.url() + "\\n" + text.slice(0, 4000));
  } catch { /* best effort: never fail a test over its own postscript */ }
});` }

  test(${ q(ir.meta.title)
}, async ({ page${personaCount ? ", browser" : ""} }) => {
${ personaCount ? PERSONA_HELPER(firstPersonaAt > 0, !!serverErrorChecks) : "" }${ body }
});
`;

  // Sanitize: the LLM sometimes emits networkidle which hangs on real sites.
  return spec.replace(/"networkidle"/g, '"domcontentloaded"');
}
