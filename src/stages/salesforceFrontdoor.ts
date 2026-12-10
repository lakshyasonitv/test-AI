import { AsyncLocalStorage } from "node:async_hooks";
import type { Page } from "playwright";
import type { ApiSend } from "../apiTest/schema.js";

/**
 * The Salesforce org connection a run signs in with (SALESFORCE_OAUTH_ENABLED, D-63).
 *
 * WHY. A Salesforce org's login is the hardest page this product meets: two screens on one URL,
 * verification codes, MFA, SSO, passkeys. Typing a password into it is what truncated run
 * `2026-10-24T02-55-58-550Z-29189dcc` right before the password (TD-84's guard misfires on an
 * identifier-first login). With an OAuth connection the person signs in on Salesforce's own page,
 * once, and every browser this run opens is signed in through `frontdoor.jsp` instead — no form,
 * no password, no second screen.
 *
 * A RAIL, like runTarget.ts / runContext.ts / llmBudget.ts: discovery, the grounding replay
 * (liveExtend.ts) and the executor's child env all need the session, none of them is called by
 * the route that knows it, and AsyncLocalStorage keeps concurrent runs apart by construction.
 * Entered on EVERY run by the orchestrator, null for a run without a connection, so a run can
 * never inherit another's. Absent (null) means every consumer behaves exactly as before.
 *
 * THE URL IS A SECRET. `mint()` returns a URL that carries the org's access token. It is never
 * logged, emitted, saved, cached or put into a model: the IR and the spec carry FRONTDOOR_REF,
 * an env reference resolved at the last moment (here for the replay, executor.ts for the child).
 */
export interface FrontdoorSession {
  /** Opaque, random connection id. Never a token. */
  connectionId: string;
  /** The org's instance host (e.g. `acme--uat.sandbox.my.salesforce.com`) — safe to log. */
  instanceHost: string;
  /** A fresh signed-in frontdoor URL. Carries the access token: never log, emit, save or cache. */
  mint(): Promise<string>;
  /**
   * GET `<instance>/services/data/v62.0<path>` with the connection's token (in a header only), parsed
   * as JSON. Read-only by construction: there is no other verb. Throws a sentence with the HTTP status
   * and never the token. Optional so a test session can leave it out.
   */
  apiGet?(path: string): Promise<any>;
  /**
   * DELETE `<instance>/services/data/v62.0<path>`. Used by ONE caller only, the Phase D cleanup
   * (salesforceCleanup.ts), behind SALESFORCE_CLEANUP_ENABLED, and only on records the org confirms
   * the run itself created. Discovery never deletes. Throws a sentence with the HTTP status.
   */
  apiDelete?(path: string): Promise<void>;
  /**
   * POST JSON to `<instance>/services/data/v62.0<path>`. Used by Phase D seeding only
   * (salesforceSeed.ts, SALESFORCE_SEED_ENABLED): publishing a platform event a flow listens to.
   * Throws a sentence with the HTTP status.
   */
  apiPost?(path: string, body: unknown): Promise<any>;
  /**
   * API_TESTS_ENABLED: any of GET/POST/PATCH/DELETE, answering {status, body} for EVERY HTTP answer
   * (4xx/5xx included: a test judges the refusal). Rejects only with no answer (network, 30 s timeout)
   * or a path that is not under the API root. Used by src/apiTest only.
   */
  apiSend?: ApiSend;
  /** Phase C: a second user of the same org (the approver), signed in by SECOND_USER_REF. */
  second?: FrontdoorSession;
  /**
   * PERSONAS_ENABLED on an org-connection run: each persona's OWN connection to the same org, by
   * persona slug (`MANAGER`). A persona's login block is one navigate to personaFrontdoorRef(slug), so
   * every persona signs in through Salesforce's frontdoor — no password, no verification code.
   */
  personas?: Record<string, FrontdoorSession>;
}

/** The env name the generated spec reads the frontdoor URL from. */
export const FRONTDOOR_ENV = "SF_FRONTDOOR_URL";
/** What an IR step carries instead of the URL. Same `${env:...}` shape as credential fills. */
export const FRONTDOOR_REF = "${env:SF_FRONTDOOR_URL}";

export function isFrontdoorRef(u: unknown): boolean {
  return u === FRONTDOOR_REF;
}

/**
 * Phase C, a second user in the same test (the approver): a run started with an approver connection
 * carries it as `session.second`. A step navigating to SECOND_USER_REF signs the SAME browser in as that
 * user (frontdoor.jsp replaces the session), so the test goes on as them. The spec reads it from
 * SECOND_USER_ENV, minted per run like the first; neither URL is ever written anywhere.
 */
export const SECOND_USER_ENV = "SF_FRONTDOOR_URL_2";
export const SECOND_USER_REF = "${env:SF_FRONTDOOR_URL_2}";
export function isSecondUserRef(u: unknown): boolean {
  return u === SECOND_USER_REF;
}

/**
 * A persona's sign-in through its own org connection: `${env:SF_FRONTDOOR_URL__MANAGER}`. A CLOSED
 * pattern (an upper-case slug of at most 30 characters, as persona credentials use), so a reference can
 * never name any other environment variable. Minted per run by executor.ts; never written anywhere.
 */
export const PERSONA_FRONTDOOR_PREFIX = "SF_FRONTDOOR_URL__";
export function personaFrontdoorEnv(slug: string): string { return `${PERSONA_FRONTDOOR_PREFIX}${slug}`; }
export function personaFrontdoorRef(slug: string): string { return `\${env:${PERSONA_FRONTDOOR_PREFIX}${slug}}`; }
/** The persona slug a navigate URL signs in as, or null. */
export function personaFrontdoorSlug(u: unknown): string | null {
  const m = /^\$\{env:SF_FRONTDOOR_URL__([A-Z][A-Z0-9_]{0,29})\}$/.exec(String(u ?? ""));
  return m ? m[1] : null;
}

/**
 * What a navigate step carries to go back to a record this test created earlier (Phase A: run
 * 2026-10-26T07-23-21-344Z-9cd29004 created an Opportunity for its new Account and had no way back to
 * the Account): the <n>th <Object> record its create forms saved, so a parent and a child of ONE
 * object (Parent Account) are told apart. The record does not exist when the IR is compiled, so,
 * like FRONTDOOR_REF, it is resolved where the step RUNS: the spec and the grounding replay. Written
 * in code only (salesforceGuidance.returnToCreatedRecords).
 */
export const recordRef = (object: string, n: number): string => `\${record:${object}:${n}}`;

const RECORD_REF = /^\$\{record:([A-Za-z][A-Za-z0-9_]*):([1-9][0-9]*)\}$/;
/** The object a record reference names, or null for any other URL. */
export function recordRefObject(u: unknown): string | null {
  const m = typeof u === "string" ? RECORD_REF.exec(u) : null;
  return m ? m[1] : null;
}
/** Which of that object's created records a record reference means (1 = the first), or null. */
export function recordRefIndex(u: unknown): number | null {
  const m = typeof u === "string" ? RECORD_REF.exec(u) : null;
  return m ? Number(m[2]) : null;
}

/**
 * The records one browser CREATED, as SOURCE so the spec and the replay run the same characters
 * (TD-07, like RESOLVE_RUN_TOKENS_JS). `visit` takes every main-frame URL; `created(object, n)` is the
 * id of the <n>th <object> record a create form saved, else null. Only the record page reached right
 * after a create form counts, never one the flow opened (a record it did not create must never be
 * edited as its own). After a create's Save Lightning shows the new record at `/lightning/r/<Id>/view`,
 * WITHOUT the object (the final page of every 2026-10-26 run), so such a page is the form's record
 * unless something says otherwise: the URL names another object, its id prefix (an id's first three
 * characters name its object) is known to be another object's, or the page was seen before the form
 * (a Cancel goes back to it). Any other page in between means the form was left unsaved.
 */
export const SF_RECORD_PAGES_JS = `() => {
  const made = {};
  const prefixOf = {};
  const seen = new Set();
  let creating = null;
  return {
    visit: (url) => {
      // A create form, or a Clone's (the copy is a new record too; run 2026-11-10T19-03-24-566Z-0071682d
      // left its "Clone Copy" behind).
      const form = /\\/lightning\\/o\\/([A-Za-z][A-Za-z0-9_]*)\\/new\\b/.exec(url)
        || /\\/lightning\\/r\\/([A-Za-z][A-Za-z0-9_]*)\\/[A-Za-z0-9]{15,18}\\/clone\\b/.exec(url);
      if (form) { creating = form[1]; return; }
      const m = /\\/lightning\\/r\\/(?:([A-Za-z][A-Za-z0-9_]*)\\/)?([A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?)\\/view\\b/.exec(url);
      if (!m) { creating = null; return; }
      const p = m[2].slice(0, 3);
      if (m[1]) prefixOf[m[1]] = p;
      const object = m[1] || Object.keys(prefixOf).find((o) => prefixOf[o] === p) || null;
      if (creating && !seen.has(m[2]) && (object === creating || (!object && !prefixOf[creating]))) {
        prefixOf[creating] = p;
        (made[creating] = made[creating] || []).push(m[2]);
      }
      creating = null;
      seen.add(m[2]);
    },
    created: (object, n) => (made[object] || [])[n - 1] || null,
    made: () => made,
  };
}`;
export interface RecordPages { visit(url: string): void; created(object: string, n: number): string | null; made(): Record<string, string[]> }
export const recordPages = new Function(`return (${SF_RECORD_PAGES_JS});`)() as () => RecordPages;

const frontdoorContext = new AsyncLocalStorage<FrontdoorSession | null>();

/** Make `session` this run's connection for the rest of its async chain (orchestrator, every run). */
export function enterWithFrontdoor(session: FrontdoorSession | null): void {
  frontdoorContext.enterWith(session);
}

/** The scoped form, for tests and request handlers. */
export function withFrontdoor<T>(session: FrontdoorSession | null, fn: () => T): T {
  return frontdoorContext.run(session, fn);
}

/** This run's org connection, or null (no connection, or outside a run). */
export function currentFrontdoor(): FrontdoorSession | null {
  return frontdoorContext.getStore() ?? null;
}

/** An error message with the frontdoor URL and any `sid=` value taken out. */
export function withoutFrontdoorSecret(message: string, url?: string): string {
  let out = String(message);
  if (url) out = out.split(url).join("[frontdoor URL]");
  return out.replace(/sid=[^&\s"'<>)]+/gi, "sid=[redacted]");
}

/**
 * What Salesforce's login page shows: a password box, or (an identifier-first login) a Username box
 * and "Log In to Sandbox" with NO password box, which is what a refused sid showed in run
 * 2026-11-02T17-24-43-232Z-d9a20fcf. The generated spec inlines the same literal (it cannot import).
 */
/** Salesforce's duplicate-rule warning and its close button's accessible name, as a run on the scratch
 *  org showed them (run 2026-11-03T05-07-28-369Z-388aa153): closed before each step by the generated
 *  spec (generator.ts sfDismissDuplicates) and the grounding replay (liveExtend.ts). */
export const SF_DUPLICATE_WARNING = "Similar Records Exist";
export const SF_DUPLICATE_CLOSE = "Close error dialog";

export const SF_LOGIN_FORM ='input[type="password"], input#username, input[name="username"], #Login';

/** What a refused frontdoor sign-in says: thrown by openFrontdoor, and inlined (as text) into the
 *  generated spec, which cannot import it (generator.ts). One string, so replay can recognise it. */
export const SF_LOGIN_ERROR = "The Salesforce org connection did not sign in: Salesforce showed its login page. The connection has expired or was revoked (another Testbench server refreshing the same connection does this). Click Connect org and run again.";

/**
 * The `blockedBy` sentences of a saved test whose sign-in failed (D-87). Fixed words, never the
 * Playwright error (a failed goto prints the frontdoor URL, which carries the session id).
 */
export const SIGN_IN_BLOCKED = {
  refused: "sign-in: Salesforce refused the org connection (it expired or was revoked) — reconnect the org and bind it to the project again",
  expired: "sign-in: the Salesforce connection expired — reconnect the org and bind it to the project again",
  missing: "sign-in: this project has no Salesforce connection for saved tests — bind one on the project page",
  wrongOrg: "sign-in: the project's Salesforce connection is for a different org than this test — bind the right org's connection",
  failed: "sign-in: the first step, signing in through the Salesforce connection, did not complete",
} as const;

type NavStep = { action: string; target?: { url?: string } };
/**
 * True when a saved test signs in through the org connection (a navigate to FRONTDOOR_REF), or, with
 * `personas` (ir.meta.personas), when a persona's login block navigates to its own frontdoor reference.
 */
export function signsInThroughConnection(steps: ReadonlyArray<NavStep>, personas?: ReadonlyArray<{ login: ReadonlyArray<NavStep> }>): boolean {
  return steps.some((s) => s.action === "navigate" && isFrontdoorRef(s.target?.url))
    || !!personas?.some((p) => p.login.some((s) => s.action === "navigate" && personaFrontdoorSlug(s.target?.url) !== null));
}

/**
 * Sign `page` in through the org connection and wait until Salesforce has left frontdoor.
 * Returns where it landed, origin + path only (a query can carry a session id).
 *
 * Throws a sentence that never names the URL when it does not sign in. "Did not sign in" is decided
 * by structure: after frontdoor, a visible login form (SF_LOGIN_FORM) or Salesforce's login redirect
 * (`?ec=...&startURL=...`) means it showed its login page instead of the app, i.e. the token was
 * refused (expired or revoked).
 */
export async function openFrontdoor(page: Page, session: FrontdoorSession | null = currentFrontdoor()): Promise<string> {
  if (!session) {
    throw new Error("This step signs in through a Salesforce org connection, but the run has none. Connect the org and run again.");
  }
  const url = await session.mint();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  } catch (err: any) {
    throw new Error(`Opening ${session.instanceHost} through its org connection failed: ${withoutFrontdoorSecret(err?.message ?? String(err), url).split("\n")[0]}`);
  }
  // frontdoor.jsp answers with a redirect chain into Lightning. Wait for whichever comes first: it
  // left frontdoor, or a login form appeared (a refused token shows the login form, possibly
  // without leaving the frontdoor URL — waiting for the URL alone then hangs the full timeout).
  const loginForm = page.locator(SF_LOGIN_FORM).first();
  await Promise.race([
    page.waitForURL((u) => !/frontdoor\.jsp/i.test(u.pathname), { timeout: 60_000 }),
    loginForm.waitFor({ state: "visible", timeout: 60_000 }),
  ]).catch(() => { });
  await page.waitForLoadState("domcontentloaded").catch(() => { });
  const landed = new URL(page.url());
  const loginShown = (landed.searchParams.has("ec") && landed.searchParams.has("startURL"))
    || await loginForm.isVisible().catch(() => false);
  if (loginShown) {
    throw new Error(SF_LOGIN_ERROR);
  }
  return landed.origin + landed.pathname;
}
