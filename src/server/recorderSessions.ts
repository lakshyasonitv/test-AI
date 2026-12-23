import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type CDPSession, type ElementHandle, type FileChooser, type Frame, type Locator, type Page } from "playwright";
import { browserContextOptions, chromiumLaunchOptions } from "../browserLaunch.js";
import type { PersonaDef, Step, Target } from "../schema/ir.js";
import {
  appendAction, isAllowedScheme, isBlockedAddress, PASSWORD_REF, stepsAsText, USERNAME_REF, withCredentialRefs, type RecordedAction,
} from "../stages/recorder.js";
import { PERSONA_NAME, personaEnvRef } from "../stages/personas.js";
import { FRAME_PATH_SEPARATOR, resolveLive } from "../stages/targetResolver.js";
import { stableIdentityOf, stableTextIdentity } from "../agent/identity.js";
import { AccessError } from "./authz.js";
import { deleteTestAsset, readTestAsset, saveTestAsset, testAssetEnabled, type TestAsset } from "../testAssetStore.js";

/**
 * Live recording sessions (docs/phases/PLAN_RECORD_ONCE.md, option C; RECORDER_ENABLED).
 *
 * One Chromium per session, on this server. Its screen streams out as CDP screencast frames (only
 * the latest is kept), and the person's input comes back through `page.mouse` / `page.keyboard`.
 *
 * EVERY ACTION GOES THROUGH HERE, so the target is resolved BEFORE the action runs: the element
 * under the click (or the focused box for typing) is named with Playwright's own locators —
 * Chromium's accessibility tree for role + name, then a uniqueness check — while it still exists.
 * No script is injected into the site to watch for clicks, so the site's CSP is irrelevant.
 *
 * Secrets: typed text goes from the request straight to `page.keyboard` and is never logged or
 * stored. A password box is recorded as `${env:TEST_PASSWORD}` and its value is never read
 * (CLAUDE.md rule 5).
 */

export const VIEWPORT = { width: 1280, height: 720 } as const;
const IDLE_MS = Number(process.env.RECORDER_IDLE_MINUTES ?? 10) * 60_000;
const HARD_MS = 30 * 60_000;
const WAIT_MS = Number(process.env.RECORDER_INPUT_WAIT_MINUTES ?? 60) * 60_000;
const maxSessions = () => Math.max(1, Number(process.env.RECORDER_MAX_SESSIONS ?? 2) || 2);
const allowPrivateNetwork = () => process.env.RECORDER_ALLOW_PRIVATE_NETWORK === "true";

export type RecorderInput =
  | { type: "click"; x: number; y: number }
  | { type: "text"; text: string }
  | { type: "key"; key: string }
  | { type: "scroll"; dx?: number; dy: number; x?: number; y?: number }
  | { type: "navigate"; url: string }
  | { type: "back" }
  | { type: "select"; value: string };

interface Typing { handle: ElementHandle; target: Target; secret: boolean; otp: boolean; pw: string; value: string | null; /** The value last read from a password box; remembered once the person leaves the box (never a half-typed prefix). */ secretValue?: string }

import { PURCHASE_STOP_REASON } from "../agent/purchaseGuard.js";
import { storeHtml, storeUrl, runStoreTrial, trialState, type TrialState } from "../stages/liveStoreTrial.js";

import { clickHintName, fieldCorrectionOf, goalPasswordBox, notSignInKey, pageSignInWall } from "../agent/loop.js";
import { agentRunTalk, goalClickHints, goalFieldCorrections, goalScrollRecovery, verifyNewUser } from "../llm/agentFlags.js";
import { addressesIn } from "../agent/recordCheck.js";
import { asksToScrollToBottom } from "../agent/goalScroll.js";
import { exploreScope, hasUnsuppliedInputs, isLoginForm, observeGate, signInSteps, signingIn, supplyInputs, waitingForPerson } from "../explore/run.js";
import { inScope } from "../explore/map.js";
import { newTabWaits, sameHostIgnoringWww, startOnLandedHost } from "../explore/page.js";
import { exploreEnded } from "./siteModelStore.js";
import { recordRunStatus } from "../db.js";
import type { SiteSeed } from "../explore/siteModel.js";
import { runPdfTrial, type PdfRun, type PdfTask, type TrialEvent, type TrialPdf } from "../stages/salesforcePdfTrial.js";
import { proposeFact } from "../kb/projectMap.js";
import { describeCheck, evaluateCheck, validateChecks } from "../agent/checks.js";
import { newRunTokenContext } from "../text.js";
import { FRONTDOOR_REF, openFrontdoor, type FrontdoorSession } from "../stages/salesforceFrontdoor.js";
import { IS_SECRET_JS, markSecrets, redactDeep, rememberSecret, SECRET_QUESTION, secretValuesOf } from "../agent/secrets.js";

export interface Session {
  pdfRun?: PdfRun;
  trial?: TrialState;
  id: string;
  userId: string;
  orgId: string;
  projectId: string;
  startUrl: string;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession | null;
  frame: Buffer | null;
  frameSeq: number;
  steps: Step[];
  checkMode: boolean;
  typing: Typing | null;
  pendingSelect: { handle: ElementHandle; target: Target | null; options: { value: string; label: string }[] } | null;
  pendingUpload: { handle: ElementHandle; target: Target | null; accept: string; multiple: boolean; mode: "input" | "drop"; assets: TestAsset[] } | null;
  uploadMode: boolean;
  notices: string[];
  createdAt: number;
  /** The absolute cap counts from here when set: a person who supplies inputs or hands back starts the run's cap again. */
  capFrom?: number;
  lastActive: number;
  /** When the person last sent input to the live page (the auto-resume after a hand sign-in waits for them to stop). */
  lastInputAt?: number;
  /** An auto-resume is in flight, so a second poll does not start another. */
  autoResuming?: boolean;
  busy: Promise<unknown>;
  closed: boolean;
  /** PERSONAS_ENABLED: each persona's login block as recorded (references only once saved). */
  personas: Map<string, { login: Step[] }>;
  /**
   * Each persona's own page, in its own browser context — separate cookies, storage, IndexedDB and
   * identity-provider session, like an incognito window per persona. Switching back to a persona
   * shows its still-signed-in page, so no password is ever kept to sign it in again.
   */
  personaPages: Map<string, Page>;
  /** The default user's page (the one the recording started on). */
  defaultPage: Page;
  /** The persona the next steps are assigned to; null = the default user. */
  persona: string | null;
  /** The persona that was active when the current new persona's login started (to return to if that login is empty). */
  personaBeforeLogin?: string | null;
  /** While set, recorded actions go into this persona's login block instead of the test's steps. */
  loginFor: string | null;
  /** Where the steps stood when the run last resumed: a sign-in by hand is looked for after this. */
  personFrom?: number;
  /** Where the steps stood when the person first acted during the current sign-in wait (cleared when the run restarts). */
  waitFrom?: number;
  /** Ids of fill steps the PERSON typed during a wait or pause (the agent's own fills are never rewritten as the username). */
  personFills?: Set<string>;
  /** The latest value in each password box filled by hand (target as text); memory only. Two boxes with different values: a change-password form. */
  secretByBox?: Map<string, string>;
  /** The kinds of password box filled so far ("current", "new"): both in one session means a change-password form. */
  secretKinds?: Set<string>;
  /** Values the person finished typing into password boxes, or gave as secret answers: only these make an unmarked box a password box (a username or an input the run was given does not). Memory only. */
  passwordValues?: Set<string>;
  /** Ends a stuck run nobody answers (STUCK_WAIT_MINUTES). */
  stuckTimer?: NodeJS.Timeout;
  /** An explore run's end was already handed to the site model; cleared when the run starts again. */
  exploreMerged?: boolean;
}

/** An explore session's run ended (or its browser closed): merge its map into the site model, once per end. */
function mergeExplore(s: Session): void {
  const runId = s.pdfRun?.task.kind === "explore" ? s.pdfRun.task.explore?.runId : undefined;
  if (!runId || s.exploreMerged) return;
  s.exploreMerged = true;
  // The run's row was written "incomplete" at the start and nothing else ends it: a map that finished its walk is "passed".
  try {
    const map = JSON.parse(readFileSync(path.join("runs", runId, "explore", "map.json"), "utf8")) as { stop?: string };
    recordRunStatus(runId, map.stop === "complete" ? "passed" : "incomplete");
  } catch { /* no map written: the row stays as it was */ }
  void exploreEnded({ orgId: s.orgId, projectId: s.projectId, runId });
}

const sessions = new Map<string, Session>();

// ---------------------------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------------------------

export function activeRecordingCount(): number { return sessions.size; }

export async function startRecording(opts: {
  userId: string; orgId: string; projectId: string; url: string; demo?: boolean; pdfTask?: PdfTask;
  /**
   * D-87: the project's Salesforce org connection, resolved by the route (index.ts) when the project
   * is bound to one of the start address's own org. A PDF trial then signs in through the
   * server-minted frontdoor before opening the start address, and the recorded steps begin with a
   * navigate to FRONTDOOR_REF so a saved test signs in the same way. Absent: exactly as before.
   */
  signIn?: FrontdoorSession;
  /** D-87: why the project's connection was not used (shown once on the page). */
  signInNotice?: string;
  /** Explore again: the stored site model this explore starts from, loaded by the route. */
  seed?: SiteSeed;
  /** A goal run's site map hint, built by the route (siteMapHint.ts); the run copies it as is. */
  siteMap?: NonNullable<PdfRun["siteMap"]>;
  /** The project's "Test site" setting, resolved by the route: orders and payments on this host (and its subdomains) are not real. */
  testSiteHost?: string;
}): Promise<string> {
  sweep();
  if (sessions.size >= maxSessions()) {
    throw new AccessError(429, `${sessions.size} recording(s) already running on this server — finish one and try again.`);
  }
  const browser = await chromium.launch(chromiumLaunchOptions());
  try {
    const context = await browser.newContext({
      ...browserContextOptions(),
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      acceptDownloads: opts.pdfTask?.verification === "round_trip",
      serviceWorkers: "block",
    });
    if (opts.demo) {
      await context.route("**/*", route => route.request().url() === storeUrl
        ? route.fulfill({contentType:"text/html",body:storeHtml}) : route.abort());
    } else await guardNetwork(context);
    const page = await context.newPage();
    const id = randomBytes(16).toString("hex");
    const s: Session = {
      id, userId: opts.userId, orgId: opts.orgId, projectId: opts.projectId, startUrl: opts.url,
      browser, context, page, pdfRun: opts.pdfTask ? {task:opts.pdfTask,turns:0,...(opts.seed ? {seed:opts.seed} : {}),...(opts.siteMap ? {siteMap:opts.siteMap} : {})} : undefined, cdp: null, frame: null, frameSeq: 0,
      steps: [], checkMode: false, typing: null, pendingSelect: null, pendingUpload: null, uploadMode: false, notices: [],
      createdAt: Date.now(), lastActive: Date.now(), busy: Promise.resolve(), closed: false,
      personas: new Map(), persona: null, loginFor: null, personaPages: new Map(), defaultPage: page,
    };
    sessions.set(id, s);
    // The stored test login's password is a secret the run already knows: typing it by hand into a box with no password mark is still a password, never a literal step. The username stays out.
    const storedPassword = opts.pdfTask?.explore?.login?.password;
    if (storedPassword) s.passwordValues = new Set([storedPassword]);
    if (s.pdfRun) s.pdfRun.steps = () => s.steps;
    wirePage(s, page);
    context.on("page", (p) => { void adoptPopup(s, p); });
    await startScreencast(s);
    if (opts.signInNotice) s.notices.push(opts.signInNotice);
    // D-87: sign in through the project's org connection first (PDF trials only). The minted URL
    // carries an access token: it is opened here and never logged, recorded or shown; the step
    // records FRONTDOOR_REF instead. A refusal falls back to today's hand sign-in.
    let signedIn = false;
    if (opts.signIn && opts.pdfTask) {
      try {
        await openFrontdoor(page, opts.signIn);
        signedIn = true;
      } catch (err) {
        s.notices.push(`Signing in through the project's Salesforce connection did not work, so sign in by hand. ${(err as Error).message.split("\n")[0]}`);
        // Leave whatever Salesforce showed (its address can carry the refused session id).
        await page.goto("about:blank").catch(() => {});
      }
    }
    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((err) => {
      s.notices.push(`Could not open the page: ${(err as Error).message.split("\n")[0]}`);
    });
    if (signedIn) s.steps = appendAction(s.steps, { kind: "navigate", url: FRONTDOOR_REF });
    const landed = page.url();
    // The site's own host is the one it serves from: a bare host that redirects to its "www." twin (or back) must not leave the run's
    // origin on the typed host, where every page of the site would look like another site (signed out, out of scope).
    s.startUrl = startOnLandedHost(opts.url, landed);
    // Never record an address that may hold a session id (a frontdoor or login redirect).
    const unsafe = !!opts.signIn && /frontdoor\.jsp|[?&]sid=|startURL=/i.test(landed);
    s.steps = appendAction(s.steps, { kind: "navigate", url: landed !== "about:blank" && !unsafe ? landed : opts.url });
    if (opts.demo) {
      s.trial = trialState();
      void runStoreTrial(page, s.trial);
    }
    if (s.pdfRun) {
      s.trial = trialState();
      s.trial.testSiteHost = opts.testSiteHost ?? "";
      s.trial.status = "ready";
    }
    return id;
  } catch (err) {
    await browser.close().catch(() => {});
    throw err;
  }
}

/** The session, only for the user and organisation that started it; anyone else gets a 404. */
export function getRecording(id: string, userId: string, orgId: string): Session {
  const s = sessions.get(id);
  if (!s || s.closed || s.userId !== userId || s.orgId !== orgId) throw new AccessError(404, "no such recording");
  s.lastActive = Date.now();
  return s;
}

export async function closeRecording(s: Session): Promise<void> {
  if (s.closed) return;
  s.closed = true;
  sessions.delete(s.id);
  s.typing = null;
  clearTimeout(s.stuckTimer);
  // The loop ends on the closed page; it must read as "stopped" (the person closed it), not as a run that could not act.
  if (s.trial?.status === "running" && !s.trial.stopRun) s.trial.stopRun = "Closed by the person.";
  mergeExplore(s);
  if (s.pdfRun) s.pdfRun.file = undefined;
  await s.browser.close().catch(() => {});
}

/** A finished explore run that still needs an input from the person: nothing polls it, so it must outlive the normal idle limit. */
export function waitsForInputs(s: Session): boolean {
  return s.pdfRun?.task.kind === "explore" && s.trial?.status !== "running" && hasUnsuppliedInputs(s.pdfRun);
}

/** Idle limit for a session: the longer input wait while it waits for inputs, else the normal one. */
export function idleLimitMs(s: Session): number { return waitsForInputs(s) ? WAIT_MS : IDLE_MS; }

/**
 * Should the reaper close this session now? Every session has an absolute cap whatever polls it (an open tab keeps lastActive fresh):
 * HARD_MS, or WAIT_MS while it waits for inputs. A running agent counts as activity (the agent never touches lastActive), so only the
 * cap applies to it; anything else is also closed once idle past its limit.
 */
export function sessionExpired(s: Session, now: number): boolean {
  const cap = waitsForInputs(s) ? WAIT_MS : HARD_MS;
  if (now - (s.capFrom ?? s.createdAt) > cap) return true;
  if (s.trial?.status === "running") return false;
  return now - s.lastActive > idleLimitMs(s);
}

function sweep(): void {
  const now = Date.now();
  for (const s of sessions.values()) if (sessionExpired(s, now)) void closeRecording(s);
}
setInterval(sweep, 30_000).unref();
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.once(sig, () => { for (const s of sessions.values()) void s.browser.close().catch(() => {}); });
}

/** Serialise everything that touches one session's page, so two requests never interleave. */
function serial<T>(s: Session, fn: () => Promise<T>): Promise<T> {
  const next = s.busy.then(fn, fn);
  s.busy = next.catch(() => {});
  return next;
}

// ---------------------------------------------------------------------------------------------
// network guard (SSRF)
// ---------------------------------------------------------------------------------------------

/**
 * Every request the recording browser makes is checked here: only http(s)/data/blob, and never an
 * address in a private, loopback or link-local range (169.254.169.254 included). Names are resolved
 * and EVERY address is checked. Known gap: Chromium resolves names again itself, so DNS rebinding is
 * only narrowed, not closed — an egress proxy is the complete fix (the plan's follow-ups list it).
 * RECORDER_ALLOW_PRIVATE_NETWORK=true turns the address check off (local development only).
 */
async function guardNetwork(context: BrowserContext): Promise<void> {
  const cache = new Map<string, boolean>();
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!isAllowedScheme(url)) return route.abort("blockedbyclient");
    let host = "";
    try { host = new URL(url).hostname; } catch { return route.abort("blockedbyclient"); }
    if (!host || allowPrivateNetwork()) return route.continue();
    let blocked = cache.get(host);
    if (blocked === undefined) {
      const bare = host.replace(/^\[|\]$/g, "");
      if (isIP(bare)) blocked = isBlockedAddress(bare);
      else if (host === "localhost" || host.endsWith(".localhost")) blocked = true;
      else {
        try {
          const addrs = await lookup(host, { all: true });
          blocked = addrs.some((a) => isBlockedAddress(a.address));
        } catch { blocked = false; } // unresolvable: Chromium will fail it on its own
      }
      cache.set(host, blocked);
    }
    return blocked ? route.abort("blockedbyclient") : route.continue();
  });
}

// ---------------------------------------------------------------------------------------------
// live view
// ---------------------------------------------------------------------------------------------

async function startScreencast(s: Session): Promise<void> {
  if (s.cdp) await s.cdp.detach().catch(() => {});
  // The page's own context: a persona's page lives in its own context (PERSONAS_ENABLED).
  const cdp = await s.page.context().newCDPSession(s.page);
  s.cdp = cdp;
  cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number }) => {
    // Ack first: an un-acked frame stops the stream.
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    s.frame = Buffer.from(f.data, "base64");
    s.frameSeq++;
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg", quality: 60, maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height, everyNthFrame: 1,
  });
}

function wirePage(s: Session, page: Page): void {
  page.on("dialog", (d) => {
    s.notices.push(`The page showed a ${d.type()} ("${d.message().slice(0, 80)}") — it was accepted.`);
    void d.accept().catch(() => {});
  });
}

/**
 * A link that opened a new tab. While recording by hand, that tab is shown from now on, as the person would see it.
 * An agent run (or the demo) keeps the page it holds: the new tab's address is read, the tab closed, and the run's own page opens it.
 */
async function adoptPopup(s: Session, p: Page): Promise<void> {
  // Only a tab opened from the page being recorded (a persona's other context is not on screen).
  if (s.closed || p === s.page || p.context() !== s.page.context()) return;
  if (s.pdfRun || s.trial) return followNewTab(s, p);
  await p.waitForLoadState("domcontentloaded").catch(() => {});
  const old = s.page;
  s.page = p;
  if (old === s.defaultPage) s.defaultPage = p;
  for (const [name, pp] of s.personaPages) if (pp === old) s.personaPages.set(name, p);
  wirePage(s, p);
  await startScreencast(s).catch(() => {});
  await old.close().catch(() => {});
  s.notices.push("A new tab opened; the recording continues in it. The saved test will open that address directly.");
  record(s, { kind: "navigate", url: p.url() });
}

async function followNewTab(s: Session, p: Page): Promise<void> {
  const page = s.page;
  let done!: () => void;
  const wait = new Promise<void>((r) => { done = r; });
  newTabWaits.set(page, wait);
  try {
    await p.waitForURL(/^https?:/, { waitUntil: "commit", timeout: 5_000 }).catch(() => {});
    const url = p.url();
    await p.close().catch(() => {});
    if (!/^https?:/.test(url)) { s.notices.push("A new tab opened with no address; it was closed and the run stayed on its page."); return; }
    const scope = s.pdfRun && exploreScope(s.pdfRun);
    const at = new URL(url);
    if (scope && !inScope(scope, at.origin + at.pathname)) { s.notices.push(`A link opened a new tab on ${at.host}, outside this exploration. It was closed and the run stayed on its page.`); return; }
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    } catch (err) {
      s.notices.push(`A link opened a new tab that the run could not open on its own page: ${(err as Error).message.split("\n")[0]}`);
      return;
    }
    s.notices.push("A link opened a new tab; the run opened that address on its own page. The saved test will open it directly.");
    s.steps = appendAction(s.steps, { kind: "navigate", url: page.url() });
  } finally {
    done();
    if (newTabWaits.get(page) === wait) newTabWaits.delete(page);
  }
}

/** The latest frame, or null when nothing newer than `after` has arrived. */
export async function latestFrame(s: Session, after: number): Promise<{ jpeg: Buffer; seq: number } | null> {
  // A page that never repainted has sent no frame yet: take one picture so the view is never blank.
  if (!s.frame) {
    await serial(s, async () => {
      if (s.frame) return;
      s.frame = await s.page.screenshot({ type: "jpeg", quality: 60 }).catch(() => null);
      if (s.frame) s.frameSeq++;
    });
  }
  if (!s.frame || s.frameSeq <= after) return null;
  return { jpeg: s.frame, seq: s.frameSeq };
}

// ---------------------------------------------------------------------------------------------
// naming an element (the part that makes a recording replayable)
// ---------------------------------------------------------------------------------------------

/** Chromium accessibility roles that `getByRole` can address, with Chromium's own spelling mapped. */
const ROLE_ALIASES: Record<string, string> = { image: "img" };
const NAMELESS_ROLES = new Set(["generic", "none", "StaticText", "LabelText", "paragraph", "InlineTextBox",
  "group", "section", "Section", "RootWebArea", "main", "region", "LineBreak", "presentation"]);

/**
 * Plain facts about the element, read in the page. A STRING handed to `new Function`, not a TS
 * function: tsx's `__name` helper does not exist inside the page (TECH_DEBT.md TD-40).
 */
const DESCRIBE = new Function("el", `
  var tag = el.tagName ? el.tagName.toLowerCase() : "";
  var type = (el.getAttribute && (el.getAttribute("type") || "")).toLowerCase();
  var testId = el.getAttribute && (el.getAttribute("data-testid") || el.getAttribute("data-test-id") || el.getAttribute("data-test") || "");
  var label = "";
  if (el.labels && el.labels.length) label = (el.labels[0].innerText || el.labels[0].textContent || "").trim();
  var text = ((el.innerText || el.textContent || "") + "").replace(/\\s+/g, " ").trim();
  var options = [];
  if (tag === "select") for (var i = 0; i < el.options.length; i++) options.push({ value: el.options[i].value, label: (el.options[i].label || el.options[i].text || "").trim() });
  // A readable hint for a control whose accessibility name is empty. This is display metadata;
  // replay still uses the verified cssPath below, so nearby prose is never trusted as a locator.
  var hint = ((el.getAttribute && (el.getAttribute("title") || el.getAttribute("name"))) || "").replace(/[_.-]+/g, " ").replace(/\\s+/g, " ").trim();
  if (!hint && el.previousElementSibling) hint = ((el.previousElementSibling.innerText || el.previousElementSibling.textContent || "") + "").replace(/\\s+/g, " ").trim();
  if (!hint && el.parentElement) {
    var own = "";
    for (var h = 0; h < el.parentElement.childNodes.length; h++) {
      var n = el.parentElement.childNodes[h];
      if (n === el) break;
      if (n.nodeType === 3 || (n.nodeType === 1 && !/^(input|textarea|select|button)$/i.test(n.tagName || ""))) own += " " + (n.innerText || n.textContent || "");
    }
    hint = own.replace(/\\s+/g, " ").trim();
  }
  if (hint.length > 80) hint = "";

  // Last-resort identity for nameless controls: an exact path observed on the live element. Prefer
  // a stable ancestor id; otherwise retain nth-of-type at every level. The server verifies this
  // selector resolves back to this exact handle before it can be stored.
  var parts = [], cur = el;
  while (cur && cur.nodeType === 1 && parts.length < 12) {
    var curTag = (cur.tagName || "").toLowerCase();
    if (!curTag) break;
    var curId = (cur.getAttribute && cur.getAttribute("id")) || "";
    if (/^[A-Za-z][\\w-]{0,60}$/.test(curId) && !/\\d{4,}|^:|^(radix|headlessui|mui|react)-/i.test(curId)) {
      parts.unshift("#" + CSS.escape(curId));
      break;
    }
    var part = curTag;
    var parent = cur.parentElement;
    if (parent) {
      var same = [];
      for (var j = 0; j < parent.children.length; j++) if ((parent.children[j].tagName || "").toLowerCase() === curTag) same.push(parent.children[j]);
      if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(cur) + 1) + ")";
    }
    parts.unshift(part);
    if (cur === document.body) break;
    cur = parent;
  }
  var secret = ${IS_SECRET_JS};
  if (secret) el.__tbSecret = true;
  var otp = /one-time-code/i.test((el.getAttribute && el.getAttribute("autocomplete")) || "");
  var ac = (el.getAttribute && el.getAttribute("autocomplete")) || "";
  var pw = /current-password/i.test(ac) ? "current" : /new-password/i.test(ac) ? "new" : "";
  return {
    secret: secret, otp: otp, pw: pw,
    tag: tag, type: type, testId: testId || "", label: label.replace(/\\s+/g, " ").slice(0, 120),
    placeholder: (el.getAttribute && el.getAttribute("placeholder")) || "",
    text: text.length <= 80 ? text : "",
    options: options,
    checked: !!el.checked,
    id: (el.getAttribute && el.getAttribute("id")) || "",
    nameAttr: (el.getAttribute && el.getAttribute("name")) || "",
    hint: hint,
    structuralCss: parts.join(" > "),
    isFrame: tag === "iframe" || tag === "frame",
    editable: tag === "textarea" || (tag === "input" && ["button","submit","reset","checkbox","radio","file","image","hidden"].indexOf(type) < 0) || el.isContentEditable === true,
    accept: (el.getAttribute && el.getAttribute("accept")) || "",
    multiple: !!el.multiple
  };
`) as (el: Element) => ElementInfo;

interface ElementInfo {
  tag: string; type: string; testId: string; label: string; placeholder: string; text: string;
  options: { value: string; label: string }[]; checked: boolean; id: string; nameAttr: string;
  hint: string; structuralCss: string;
  isFrame: boolean; editable: boolean; accept: string; multiple: boolean;
  /** Seen as a password at any time this session (see secrets.ts). */
  secret: boolean; otp: boolean; pw: string;
}

/** An id that looks generated per render (React useId ":r1:", long digit runs) is not kept. */
const STABLE_ID = /^[A-Za-z][\w-]{0,60}$/;
const looksGenerated = (id: string) => /\d{4,}|^:|^(radix|headlessui|mui|react)-/i.test(id);

/** The clickable element under a point: through shadow roots, then up to the nearest control. */
const elementAtExpr = (x: number, y: number) => `(() => {
  var el = document.elementFromPoint(${x}, ${y});
  while (el && el.shadowRoot) { var inner = el.shadowRoot.elementFromPoint(${x}, ${y}); if (!inner || inner === el) break; el = inner; }
  if (!el) return null;
  // The empty area below an editor's last line hits <html>; in an editable document (a rich-text
  // editor in an iframe) that click is a click into the editor's body.
  if (el === document.documentElement && document.body && document.body.isContentEditable) el = document.body;
  var cur = el;
  for (var i = 0; i < 6 && cur; i++) {
    var t = cur.tagName ? cur.tagName.toLowerCase() : "";
    if (["a","button","input","select","textarea","summary","option","label","iframe"].indexOf(t) >= 0) return cur;
    if (cur.getAttribute && (cur.getAttribute("role") || cur.getAttribute("data-testid") || cur.hasAttribute("onclick") || cur.getAttribute("contenteditable") === "true")) return cur;
    cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
  }
  return el;
})()`;

/**
 * Where an element lives: the top page, or an iframe reached through `path` (one verified-unique
 * selector per <iframe>, outermost first — the `Target.frame` format). Message boxes very often
 * sit in a frame: rich-text editors (TinyMCE, CKEditor 4), chat widgets, email composers.
 */
interface InFrame { root: Page | Frame; path: string[] }

/**
 * null when `v` looks stable; otherwise the part before its generated tail ("" when the whole
 * value looks generated). A tail is generated when it mixes letters and digits over 6+ characters,
 * or is a long digit run: "card-fields-number-uyov2nzx39o00000" → "card-fields-number-".
 */
export function generatedTail(v: string): string | null {
  const m = /^(.*?[-_.])?([A-Za-z0-9]+)$/.exec(v);
  if (!m) return looksGenerated(v) ? "" : null;
  const tail = m[2];
  const random = (tail.length >= 6 && /\d/.test(tail) && /[A-Za-z]/.test(tail)) || /\d{4,}/.test(tail);
  if (random) return m[1] ?? "";
  return looksGenerated(v) ? "" : null;
}

/** A selector for this <iframe> that matches exactly it in `parent`, or null. */
async function frameSelector(parent: Page | Frame, iframe: ElementHandle): Promise<string | null> {
  const f = await iframe.evaluate((el) => ({
    id: (el as Element).getAttribute("id") || "", name: (el as Element).getAttribute("name") || "", title: (el as Element).getAttribute("title") || "",
  })).catch(() => null);
  if (!f) return null;
  const cands: string[] = [];
  // A frame's id/name is often generated per page load: Shopify's card fields are named
  // "card-fields-number-uyov2nzx39o00000", a new tail every visit, so the exact name recorded never
  // matches on replay. Such a value is used by its fixed start ("card-fields-number-") instead —
  // still checked below to match exactly this one frame.
  const add = (attr: "id" | "name", v: string) => {
    if (!v || !/^[\w.-]{1,80}$/.test(v)) return;
    const prefix = generatedTail(v);
    if (prefix === null) cands.push(attr === "id" ? `#${v}` : `iframe[name="${v}"]`);
    else if (prefix.length >= 4) cands.push(`iframe[${attr}^="${prefix}"]`);
  };
  add("id", f.id);
  add("name", f.name);
  if (f.title && f.title.length <= 120 && !/["\\\n]/.test(f.title)) cands.push(`iframe[title="${f.title}"]`);
  const structural = (await iframe.evaluate(DESCRIBE).catch(() => null))?.structuralCss;
  if (structural) cands.push(structural);
  for (const sel of cands) {
    if (sel.includes(FRAME_PATH_SEPARATOR.trim())) continue;
    const r = await indexIn(parent.locator(sel), iframe);
    if (r.index >= 0 && r.count === 1) return sel;
  }
  return null;
}

/**
 * Step from an <iframe> handle into its document. Null when it has no reachable document or no
 * selector that names it uniquely (then it is handled as before: not recorded, with a notice).
 */
async function intoFrame(where: InFrame, iframe: ElementHandle): Promise<InFrame | null> {
  const frame = await iframe.contentFrame().catch(() => null);
  if (!frame) return null;
  const sel = await frameSelector(where.root, iframe);
  return sel ? { root: frame, path: [...where.path, sel] } : null;
}

/** The control under a page point, following into iframes (up to 4 deep). */
async function elementAt(s: Session, x: number, y: number): Promise<{ handle: ElementHandle; info: ElementInfo; where: InFrame } | null> {
  let where: InFrame = { root: s.page, path: [] };
  for (let depth = 0; ; depth++) {
    const handle = (await where.root.evaluateHandle(elementAtExpr(x, y)).catch(() => null))?.asElement() as ElementHandle | null;
    if (!handle) return null;
    const info = await handle.evaluate(DESCRIBE).catch(() => null) as ElementInfo | null;
    if (!info) { await handle.dispose().catch(() => {}); return null; }
    if (!info.isFrame || depth >= 4) return { handle, info, where };
    const inner = await intoFrame(where, handle);
    if (!inner) return { handle, info, where };
    // The point in the frame's own coordinates: minus the frame's position and border.
    const off = await handle.evaluate((el) => { const e = el as Element; const r = e.getBoundingClientRect(); return { x: r.left + e.clientLeft, y: r.top + e.clientTop }; }).catch(() => null);
    await handle.dispose().catch(() => {});
    if (!off) return null;
    x -= off.x; y -= off.y;
    where = inner;
  }
}

/** The focused box, following focus into iframes (an iframe holding focus is not the box). */
async function activeBox(s: Session): Promise<{ handle: ElementHandle | null; where: InFrame }> {
  let where: InFrame = { root: s.page, path: [] };
  for (let depth = 0; depth <= 4; depth++) {
    const h = (await where.root.evaluateHandle(ACTIVE_EXPR).catch(() => null))?.asElement() as ElementHandle | null;
    if (!h) return { handle: null, where };
    const tag = await h.evaluate((el) => (el as Element).tagName.toLowerCase()).catch(() => "");
    if (tag !== "iframe" && tag !== "frame") return { handle: h, where };
    const inner = await intoFrame(where, h);
    if (!inner) return { handle: h, where };
    await h.dispose().catch(() => {});
    where = inner;
  }
  return { handle: null, where };
}

const ACTIVE_EXPR = `(() => { var a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a && (a !== document.body || a.isContentEditable) ? a : null; })()`;

/** Chromium's own role and accessible name for an element (exactly what getByRole matches). */
async function axRoleName(s: Session, handle: ElementHandle): Promise<{ role: string; name: string } | null> {
  if (!s.cdp) return null;
  const mark = `tb${randomBytes(4).toString("hex")}`;
  try {
    await handle.evaluate((el, m) => (el as Element).setAttribute("data-tb-pick", m), mark);
    const doc = await s.cdp.send("DOM.getDocument", { depth: 0 }) as { root: { nodeId: number } };
    const q = await s.cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: `[data-tb-pick="${mark}"]` }) as { nodeId: number };
    if (!q.nodeId) return null;
    const ax = await s.cdp.send("Accessibility.getPartialAXTree", { nodeId: q.nodeId, fetchRelatives: false }) as
      { nodes: { role?: { value?: string }; name?: { value?: string }; ignored?: boolean }[] };
    const node = ax.nodes.find((n) => !n.ignored) ?? ax.nodes[0];
    const role = String(node?.role?.value ?? "");
    const name = String(node?.name?.value ?? "").replace(/\s+/g, " ").trim();
    if (!role || NAMELESS_ROLES.has(role) || !name) return null;
    return { role: ROLE_ALIASES[role] ?? role, name };
  } catch {
    return null;
  } finally {
    await handle.evaluate((el) => (el as Element).removeAttribute("data-tb-pick")).catch(() => {});
  }
}

/** Index of `handle` among what `loc` matches, or -1 (also -1 when it matches more than 30). */
async function indexIn(loc: Locator, handle: ElementHandle): Promise<{ index: number; count: number }> {
  const count = await loc.count().catch(() => 0);
  if (count === 0 || count > 30) return { index: -1, count };
  const all = await loc.elementHandles().catch(() => [] as ElementHandle[]);
  let index = -1;
  for (let i = 0; i < all.length && index < 0; i++) {
    if (await all[i].evaluate((a, b) => a === b, handle).catch(() => false)) index = i;
  }
  await Promise.all(all.map((h) => h.dispose().catch(() => {})));
  return { index, count };
}

/**
 * The target a replay will find: the first candidate that resolves to THIS element, checked with
 * the same Playwright locators the generated spec uses. role+name may carry `nth` (the generator
 * honours it); testId/label/placeholder/text only when unique, because the generator ends those
 * with `.first()`.
 */
export async function resolveTarget(s: Session, handle: ElementHandle, info: ElementInfo, where?: InFrame): Promise<Target | null> {
  const t = await resolveIn(s, handle, info, where?.root ?? s.page);
  // Inside an iframe: the same locators, looked for inside that frame (Target.frame, which the
  // generator and the live resolver already turn into page.frameLocator(...)).
  return t && where?.path.length ? { ...t, frame: where.path.join(FRAME_PATH_SEPARATOR) } : t;
}

async function resolveIn(s: Session, handle: ElementHandle, info: ElementInfo, page: Page | Frame): Promise<Target | null> {
  if (info.testId) {
    const r = await indexIn(page.getByTestId(info.testId), handle);
    if (r.index >= 0) return r.count > 1 ? { testId: info.testId, nth: r.index } : { testId: info.testId };
  }
  // Chromium's accessibility read goes through the top document's CDP session; inside a frame the
  // label / placeholder / text / id fallbacks below name the box instead.
  const ax = page === s.page ? await axRoleName(s, handle) : null;
  if (ax) {
    const r = await indexIn(page.getByRole(ax.role as Parameters<Page["getByRole"]>[0], { name: ax.name, exact: true }), handle);
    if (r.index >= 0) return r.count > 1 ? { role: ax.role, name: ax.name, nth: r.index } : { role: ax.role, name: ax.name };
  }
  if (info.label) {
    const r = await indexIn(page.getByLabel(info.label, { exact: true }), handle);
    if (r.index >= 0) return r.count > 1 ? { label: info.label, nth: r.index } : { label: info.label };
  }
  if (info.placeholder) {
    const r = await indexIn(page.getByPlaceholder(info.placeholder, { exact: true }), handle);
    if (r.index >= 0) return r.count > 1 ? { placeholder: info.placeholder, nth: r.index } : { placeholder: info.placeholder };
  }
  if (info.text) {
    const r = await indexIn(page.getByText(info.text, { exact: true }), handle);
    // Calendar days, repeated tabs and grid cells often have the same visible text and no useful
    // ARIA role. The exact live element is still known, so keep its verified position instead of
    // dropping the action as "not unique".
    if (r.index >= 0) return r.count > 1 ? { text: info.text, nth: r.index } : { text: info.text };
  }
  // Last: a box with no accessible name at all, by its id or name attribute — observed on the live
  // page and checked unique here, never guessed (the generator resolves `css` as written).
  const css: string[] = [];
  if (info.id && STABLE_ID.test(info.id) && !looksGenerated(info.id)) css.push(`#${info.id}`);
  if (info.nameAttr && /^[\w.\-[\]]{1,80}$/.test(info.nameAttr)) css.push(`${info.tag}[name="${info.nameAttr}"]`);
  for (const sel of css) {
    const r = await indexIn(page.locator(sel), handle);
    if (r.index >= 0) return r.count > 1 ? { css: sel, nth: r.index } : { css: sel };
  }
  // A nameless control can still be recorded safely when its exact live DOM path resolves back
  // to this handle. Keep a human hint alongside it for the Steps panel; css remains first in the
  // replay resolver, so that hint is never mistaken for an accessible name.
  if (info.structuralCss) {
    const r = await indexIn(page.locator(info.structuralCss), handle);
    if (r.index >= 0) {
      const role = info.tag === "select" ? "combobox"
        : info.editable ? "textbox"
        : info.tag === "button" ? "button"
        : info.tag === "a" ? "link"
        : undefined;
      return {
        css: info.structuralCss,
        ...(role && info.hint ? { role, name: info.hint } : {}),
        ...(r.count > 1 ? { nth: r.index } : {}),
      };
    }
  }
  return null;
}

/** Resolve a chooser's real input inside an iframe and retain the verified frame selector path. */
async function resolveFramedUploadTarget(s: Session, handle: ElementHandle, info: ElementInfo): Promise<Target | null> {
  const owner = await handle.ownerFrame();
  if (!owner || owner === s.page.mainFrame()) return resolveTarget(s, handle, info);
  const frames: string[] = [];
  let cursor: Frame | null = owner;
  while (cursor && cursor !== s.page.mainFrame()) {
    const frameEl = await cursor.frameElement().catch(() => null);
    if (!frameEl) return null;
    const parent: Frame | null = cursor.parentFrame();
    // Same uniqueness check as the non-upload path: a selector matching exactly this iframe.
    const sel = parent ? await frameSelector(parent, frameEl) : null;
    await frameEl.dispose().catch(() => {});
    if (!parent || !sel) return null;
    frames.unshift(sel);
    cursor = parent;
  }
  const withFrame = (target: Target | null): Target | null => target ? { ...target, frame: frames.join(FRAME_PATH_SEPARATOR) } : null;
  if (info.testId) {
    const r = await indexIn(owner.getByTestId(info.testId), handle);
    if (r.index >= 0) return withFrame(r.count > 1 ? { testId: info.testId, nth: r.index } : { testId: info.testId });
  }
  if (info.label) {
    const r = await indexIn(owner.getByLabel(info.label, { exact: true }), handle);
    if (r.index >= 0) return withFrame(r.count > 1 ? { label: info.label, nth: r.index } : { label: info.label });
  }
  if (info.placeholder) {
    const r = await indexIn(owner.getByPlaceholder(info.placeholder, { exact: true }), handle);
    if (r.index >= 0) return withFrame(r.count > 1 ? { placeholder: info.placeholder, nth: r.index } : { placeholder: info.placeholder });
  }
  if (info.structuralCss) {
    const r = await indexIn(owner.locator(info.structuralCss), handle);
    if (r.index >= 0) return withFrame({ css: info.structuralCss, ...(r.count > 1 ? { nth: r.index } : {}) });
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// input
// ---------------------------------------------------------------------------------------------

/**
 * Record one action: into the login block of the persona signing in (`loginFor`), else into the
 * test's steps, assigned to the current persona.
 */
function record(s: Session, action: RecordedAction): void {
  if (s.loginFor) {
    const p = s.personas.get(s.loginFor)!;
    p.login = appendAction(p.login, action);
    return;
  }
  const next = appendAction(s.steps, action);
  if (s.persona && next.length) {
    const last = next[next.length - 1];
    if (!last.persona) next[next.length - 1] = { ...last, persona: s.persona };
  }
  s.steps = next;
}

/** Names a reason the agent's path cannot be replayed (the save is refused while one stands). */
function trialGap(s: Session, why: string): void {
  if (s.trial && !s.trial.replayGaps.includes(why)) s.trial.replayGaps.push(why);
}

/** Whether the person is driving an agent run that is waiting for them or paused. */
const personDriving = (s: Session) => !!s.pdfRun && !!s.trial && (s.trial.status === "waiting" || s.trial.status === "paused");

/**
 * The person's click goes through the same address-finding as the agent's (identity.ts). A target
 * that is only a position (nth) is replaced by a unique stable address, or the click is not saved and
 * the path gets a gap: a replay must never press "the third Add to cart".
 */
async function personTarget(s: Session, handle: ElementHandle, info: ElementInfo, target: Target | null): Promise<Target | null> {
  if (!target) return null;
  const positional = (target.nth !== undefined && target.nth !== null) || (!!target.css && /:nth-(of-type|child)\(/.test(target.css));
  if (!positional) return target;
  const ax = await axRoleName(s, handle);
  let css = ax ? await stableIdentityOf(s.page, handle, ax.role, ax.name) : null;
  if (!css && info.text) css = await stableTextIdentity(s.page, handle, info.text);
  if (css) return { css, ...(ax ? { role: ax.role, name: ax.name } : {}) } as Target;
  trialGap(s, "a click by hand could only be named by its position among similar controls, which a replay cannot rely on");
  return null;
}

/**
 * Write the box's current value into the steps. Called straight after EVERY keystroke batch, not
 * only when the person moves on: a framework that re-renders the box (a React modal does) detaches
 * the handle we hold, and a value read only "later" was then lost — the step vanished, or landed
 * after the next click. Consecutive fills of one box merge (appendAction), so this costs no steps.
 * When the handle is gone, the box that has focus now is read instead.
 */
/** A box the page has removed still answers with its OLD value, so a detached one reads as null. */
const readValue = (h: ElementHandle) => h.evaluate((el) => {
  const e = el as HTMLInputElement;
  if (!e.isConnected) return null;
  return typeof e.value === "string" ? e.value : (e.textContent ?? "");
});

/** True when `value` is exactly a password the person typed (or a secret answer) in this session: not a username, not an input the run was given. */
const isPasswordValue = (s: Session, value: string | null | undefined): boolean => !!value && !!s.passwordValues?.has(value);

/** Remembers a finished password: hidden from every text, and recognised if it turns up in an unmarked box. */
function rememberPassword(s: Session, value: string | null | undefined): void {
  if (!value) return;
  rememberSecret(s.page, value);
  (s.passwordValues ??= new Set()).add(value);
}

/** A box that already holds a secret typed earlier (a toggle swapped in a fresh input) is secret too: it inherits the mark. */
async function inheritSecret(s: Session, handle: ElementHandle, info: ElementInfo): Promise<void> {
  if (info.secret || !info.editable) return;
  if (!isPasswordValue(s, await readValue(handle).catch(() => null))) return;
  info.secret = true;
  await handle.evaluate((el) => { (el as unknown as { __tbSecret: boolean }).__tbSecret = true; }).catch(() => {});
}

async function captureTyped(s: Session): Promise<void> {
  const t = s.typing;
  if (!t) return;
  if (t.otp && s.trial) {
    // A one-time code is for this sign-in only: never saved as a literal, and a replay cannot reuse it.
    trialGap(s, "one-time code typed by hand: replay cannot reuse it");
    return;
  }
  if (t.secret) {
    const typed = await readValue(t.handle).catch(() => null);
    // A click into the box with nothing typed is no fill: the click step stays, and no sign-in is claimed from it.
    if (typed === "") return;
    record(s, { kind: "fill", target: t.target, value: "", secret: true });
    // What was typed is kept in memory for this session only, so a copy of it in another box is recognised. It is remembered when the
    // person leaves the box (flushTyping), never per keystroke: every half-typed prefix would otherwise count as a secret.
    if (typed) t.secretValue = typed;
    if (s.trial && typed)(s.secretByBox ??= new Map()).set(JSON.stringify(t.target), typed);
    if (s.trial) {
      (s.secretKinds ??= new Set()).add(t.pw);
      // A change-password form has the current and a new password: one reference cannot stand for both. A sign-up password and its confirmation are one value.
      if (s.secretKinds.has("current") && s.secretKinds.has("new")) trialGap(s, "a form with the current and a new password was filled: replay cannot tell which password goes where");
    }
    return;
  }
  const read = readValue;
  let value = await read(t.handle).catch(() => null);
  if (value === null) {
    const active = (await activeBox(s)).handle;
    if (active) {
      value = await read(active).catch(() => null);
      await t.handle.dispose().catch(() => {});
      t.handle = active;
    }
  }
  // Some React-controlled fields replace the input and deliberately do not restore DOM focus.
  // The click was already grounded to a replayable target, so find that same field again instead
  // of losing the fill just because the original element handle became detached.
  if (value === null) {
    const current = await (await resolveLive(s.page, t.target, "fill")).elementHandle().catch(() => null);
    if (current) {
      value = await read(current).catch(() => null);
      await t.handle.dispose().catch(() => {});
      t.handle = current;
    }
  }
  // The same secret in a box that was not marked (the page swapped in a new input): it is a password too.
  if (value !== null && isPasswordValue(s, value)) {
    t.secret = true;
    t.secretValue = value;
    await t.handle.evaluate((el) => { (el as unknown as { __tbSecret: boolean }).__tbSecret = true; }).catch(() => {});
    record(s, { kind: "fill", target: t.target, value: "", secret: true });
    return;
  }
  if (value !== null) t.value = value;
  if (t.value !== null) record(s, { kind: "fill", target: t.target, value: t.value, secret: false });
}

/** Record what has been typed so far. `end` also forgets the box (the person moved on). */
async function flushTyping(s: Session, end: boolean): Promise<void> {
  const t = s.typing;
  if (!t) return;
  await captureTyped(s);
  if (end && t.secret) rememberPassword(s, t.secretValue);
  // The person has moved on: two password boxes holding different values are a change-password form, even with no autocomplete hint.
  if (end && t.secret && s.trial && new Set(s.secretByBox?.values()).size > 1) trialGap(s, "two password boxes were filled with different values (a change-password form): replay cannot tell which password goes where");
  if (end) { await t.handle.dispose().catch(() => {}); s.typing = null; }
}

async function beginTyping(s: Session): Promise<boolean> {
  const { handle: active, where } = await activeBox(s);
  if (!active && s.typing) {
    // A controlled input may have remounted and dropped focus between two input batches. Restore
    // focus to the already-grounded target so the next characters reach the same field.
    const current = await (await resolveLive(s.page, s.typing.target, "fill")).elementHandle().catch(() => null);
    if (!current) return false;
    await current.focus().catch(() => {});
    await s.typing.handle.dispose().catch(() => {});
    s.typing.handle = current;
    return true;
  }
  if (!active) return false;
  if (s.typing && await s.typing.handle.evaluate((a, b) => a === b, active).catch(() => false)) {
    await active.dispose().catch(() => {});
    return true;
  }
  await flushTyping(s, true);
  const info = await active.evaluate(DESCRIBE).catch(() => null);
  if (!info?.editable) { await active.dispose().catch(() => {}); return false; }
  await inheritSecret(s, active, info);
  const resolved = await resolveTarget(s, active, info, where);
  // Reached by Tab or a click: named like the agent names a control, never by position.
  const target = personDriving(s) ? await personTarget(s, active, info, resolved) : resolved;
  if (!target) {
    s.notices.push("Typing into a box that could not be named — it was not recorded.");
    await active.dispose().catch(() => {});
    return false;
  }
  s.typing = { handle: active, target, secret: info.secret, otp: info.otp, pw: info.pw, value: null };
  return true;
}

const clamp = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.round(v)));

/**
 * Click, and return the file chooser the click opened, or null. A page opens the picker from its
 * click handler — synchronously (input.click()) or a tick later — so once one round trip into the
 * page has let a timer run, a picker that is coming has come. Waiting a fixed 600 ms instead cost
 * every ordinary click 0.6 s while upload capture was on (measured: 17 ms → 647 ms per click), and
 * the clicks queue, so a whole recording dragged. Allow extra time for hidden inputs on a
 * readable page and keep the full bound for a frame that could not be inspected.
 */
async function clickWatchingForChooser(s: Session, x: number, y: number, where?: InFrame): Promise<FileChooser | null> {
  if (!testAssetEnabled()) { await s.page.mouse.click(x, y); return null; }
  const likelyFileChooser = !where || await where.root.locator('input[type="file"]').count().then((n) => n > 0, () => true);
  let chooser: FileChooser | null = null;
  const watching = s.page.waitForEvent("filechooser", { timeout: 600 }).then((c) => { chooser = c; return c; }).catch(() => null);
  // Playwright sends the chooser subscription asynchronously. Let it reach the browser
  // before clicking, since a synchronous input.click() can open the picker immediately.
  await s.page.evaluate(() => null).catch(() => null);
  await s.page.mouse.click(x, y);
  if (!where) return watching;
  // Two timer turns in the page: the click handler, and anything it scheduled for the next tick.
  const settled = s.page.evaluate(() => new Promise((done) => setTimeout(() => setTimeout(() => done(null), 0), 0))).catch(() => null);
  await Promise.race([watching, settled]);
  if (!chooser) await Promise.race([watching, new Promise((done) => setTimeout(done, likelyFileChooser ? 120 : 40))]);
  return chooser;
}

async function onClick(s: Session, xf: number, yf: number): Promise<void> {
  await flushTyping(s, true);
  if (s.trial) await markSecrets(s.page, [...(s.passwordValues ?? [])]); // a password box shown as text by an eye icon stays secret
  const x = clamp(xf * VIEWPORT.width, VIEWPORT.width);
  const y = clamp(yf * VIEWPORT.height, VIEWPORT.height);
  const at = await elementAt(s, x, y);
  const handle = at?.handle ?? null;
  const info = at?.info ?? null;

  if (!handle || !info) { await s.page.mouse.click(x, y); return; }
  if (s.trial) await inheritSecret(s, handle, info);
  if (info.isFrame) {
    // Only a frame elementAt() could not step into (no unique selector for it) reaches here. A file
    // chooser it opens is still captured; any other click in it is not recorded.
    const chooser = await clickWatchingForChooser(s, x, y);
    if (chooser) {
      const fileHandle = await chooser.element();
      const fileInfo = await fileHandle.evaluate(DESCRIBE).catch(() => null);
      const fileTarget = fileInfo ? await resolveFramedUploadTarget(s, fileHandle, fileInfo) : null;
      s.pendingUpload = {
        handle: fileHandle, target: fileTarget,
        accept: fileInfo?.accept ?? "", multiple: fileInfo?.multiple ?? false, mode: "input", assets: [],
      };
      s.notices.push("A file chooser opened inside an embedded frame. Choose the file in Testbench.");
    } else {
      s.notices.push("That click is inside an embedded frame that could not be named, so it was not recorded — the click still happened.");
    }
    await handle.dispose().catch(() => {});
    return;
  }

  const resolved = await resolveTarget(s, handle, info, at!.where);
  const target = personDriving(s) ? await personTarget(s, handle, info, resolved) : resolved;

  if (s.uploadMode) {
    s.uploadMode = false;
    if (!testAssetEnabled()) {
      s.notices.push("File upload recording is turned off on this server.");
      await handle.dispose().catch(() => {});
      return;
    }
    s.pendingUpload = { handle, target, accept: "", multiple: true, mode: "drop", assets: [] };
    s.notices.push("Choose one or more files to drop on the selected area.");
    return;
  }

  if (s.checkMode) {
    if (target) record(s, { kind: "assert_visible", target });
    else if (info.text) record(s, { kind: "assert_text", text: info.text });
    else s.notices.push("Nothing nameable there to check.");
    await handle.dispose().catch(() => {});
    return; // a check does not click
  }

  if (info.tag === "select") {
    // A native dropdown is not part of the screencast: the page offers the options instead.
    s.pendingSelect = { handle, target, options: info.options };
    return;
  }

  if (info.tag === "input" && info.type === "file") {
    if (!testAssetEnabled()) {
      s.notices.push("File upload recording is turned off on this server.");
      await handle.dispose().catch(() => {});
      return;
    }
    s.pendingUpload = { handle, target, accept: info.accept, multiple: info.multiple, mode: "input", assets: [] };
    s.notices.push("Choose the file in Testbench to attach it to this upload control.");
    return;
  }

  // A styled button or label often opens a hidden file input. Arm the chooser event before the
  // click; when it fires, record the real input rather than the cosmetic trigger.
  const chooser = await clickWatchingForChooser(s, x, y, at!.where);
  if (chooser) {
    const fileHandle = await chooser.element();
    const fileInfo = await fileHandle.evaluate(DESCRIBE).catch(() => null);
    const fileTarget = fileInfo ? await resolveFramedUploadTarget(s, fileHandle, fileInfo) : null;
    s.pendingUpload = {
      handle: fileHandle, target: fileTarget,
      accept: fileInfo?.accept ?? "", multiple: fileInfo?.multiple ?? false, mode: "input", assets: [],
    };
    s.notices.push("The button opened a file chooser. Choose the file in Testbench to record it.");
    await handle.dispose().catch(() => {});
    return;
  }
  if (!target) {
    s.notices.push(info.text ? `Clicked "${info.text.slice(0, 40)}", but it could not be named uniquely — not recorded.` : "That click could not be named — not recorded.");
  } else if (info.tag === "input" && (info.type === "checkbox" || info.type === "radio")) {
    // `info.checked` was read before the click. A checkbox that was on is now off; recording every
    // toggle as "check" made replay restore the opposite state. Radios cannot be unchecked by a
    // normal click, so they remain a check action.
    record(s, { kind: "check", target, checked: info.type === "radio" ? true : !info.checked });
  } else if (!info.editable) {
    record(s, { kind: "click", target });
  } else {
    // Remember the exact field at click time. Waiting until the first text batch to discover the
    // active element loses React-controlled inputs that remount or blur themselves on focus.
    s.typing = { handle, target, secret: info.secret, otp: info.otp, pw: info.pw, value: null };
    record(s, { kind: "click", target }); // dropped again if typing into this box follows
    return; // the typing state owns this handle
  }
  await handle.dispose().catch(() => {});
}

const RECORDED_KEYS = new Set(["Enter", "Escape"]);

export function supplyTrialPdf(s: Session, file: TrialPdf): Promise<void> {
  return serial(s, async () => {
    if (!s.pdfRun || !s.trial || !["ready", "waiting", "needs_pdf"].includes(s.trial.status)) {
      throw new AccessError(409, "This run is not waiting for a PDF.");
    }
    s.pdfRun.file = file;
  });
}

/**
 * Save what the live trial just did as an ordinary recorded step, so a run that passes can be kept
 * as a test and replayed with no model (the same steps, generator and save path a hand recording
 * uses). The model chose the action; what is stored is the element Playwright actually acted on,
 * named here against the live page. Anything a saved step cannot repeat is listed in
 * `trial.replayGaps` instead, and the page offers Save only when that list is empty.
 */
async function recordTrialEvent(s: Session, e: TrialEvent): Promise<void> {
  const trial = s.trial;
  if (!trial) return;
  const gap = (why: string) => { if (!trial.replayGaps.includes(why)) trial.replayGaps.push(why); };
  // `css` is a unique, stable address the loop found for a control that shares its name with others (agent/identity.ts).
  const named = (x: { role: string; name: string; css?: string }): Target => ({ role: x.role, name: x.name, ...(x.css ? { css: x.css } : {}) });
  // A button or input shared with others by name: a position among them is not a stable address, so it is a gap, never a silent index.
  const positional = (t: Target | null) => t?.nth !== undefined && t.nth !== null;
  switch (e.kind) {
    case "click":
      record(s, { kind: "click", target: named(e) });
      return;
    case "search":
      record(s, { kind: "fill", target: named(e), value: e.query, secret: false });
      if (e.submit) record(s, { kind: "press", key: "Enter" });
      return;
    case "fill":
      record(s, { kind: "fill", target: named(e), value: e.value, secret: false });
      return;
    case "select":
      record(s, { kind: "select", target: named(e), value: e.option });
      return;
    case "check":
      record(s, { kind: "check", target: named(e), checked: e.checked !== false });
      return;
    case "verified_visible":
      record(s, { kind: "assert_visible", target: { role: e.role, name: e.name } });
      return;
    case "verified_url":
      record(s, { kind: "assert_url", value: e.value });
      return;
    case "reopen":
      record(s, { kind: "navigate", url: e.url });
      return;
    case "verified":
      record(s, { kind: "assert_text", text: e.text, ...(e.role && e.name ? { target: { role: e.role, name: e.name } } : {}) });
      return;
    case "verified_count":
      record(s, { kind: "assert_count", target: { role: e.role, name: e.name }, n: e.n });
      return;
    case "verified_css_count":
      record(s, { kind: "assert_count", target: { css: e.css }, n: e.count });
      return;
    case "pick":
      if (!e.controlCss || !e.optionCss) { gap('the dropdown "' + e.control + '" has no role and no unique stable address for its control or options, so a saved test cannot choose in it'); return; }
      record(s, { kind: "click", target: { css: e.controlCss, text: e.control } });
      record(s, { kind: "click", target: { css: e.optionCss, text: e.option } });
      if (e.shownCss) record(s, { kind: "assert_visible", target: { css: e.shownCss, text: e.option } });
      return;
    case "unrecorded":
      gap(e.what);
      return;
    case "submit": {
      const info = await e.button.evaluate(DESCRIBE).catch(() => null);
      const target = info ? await resolveTarget(s, e.button, info) : null;
      if (positional(target)) gap("the form's submit button shares its name with others and could only be told apart by position");
      else if (target) record(s, { kind: "click", target });
      else gap("the form's submit button could not be named uniquely");
      return;
    }
    case "upload": {
      if (!testAssetEnabled()) { gap("saving uploaded files is turned off on this server (TEST_ASSET_UPLOAD_ENABLED)"); return; }
      const info = await e.input.evaluate(DESCRIBE).catch(() => null);
      const target = info ? await resolveFramedUploadTarget(s, e.input, info) : null;
      if (!target || positional(target)) { gap("the file input could not be named uniquely"); return; }
      // Stored under the name with `{{uid}}` in place of this run's code: each replay uploads under
      // a fresh name, so its check can only be met by its own upload (generator.ts, upload).
      let stored: TestAsset;
      try { stored = saveTestAsset(e.bytes, e.fileName, e.mimeType ?? "application/pdf"); } catch (err) {
        gap(`the PDF could not be stored for replay (${(err as Error).message})`);
        return;
      }
      record(s, { kind: "upload", target, assets: [{ ...stored, fileName: e.replayName }], mode: "input" });
      return;
    }
  }
}

/**
 * Why a live trial's steps may NOT be saved as a test right now, or null when they may: only a run
 * that PASSED, with nothing in `replayGaps`. Checked by the save route itself, not only by the page
 * hiding its button — a save while the run is still going, or one whose path cannot replay, would
 * store a test that does not do what the trial proved.
 */
export function trialSaveRefusal(s: Session): string | null {
  if (!s.trial) return null;
  if (!s.pdfRun) return "This browser is controlled by the worker.";
  if (s.trial.status !== "passed") return "Only a live run that passed can be saved as a test.";
  if (s.trial.replayGaps.length) return "This run cannot be saved as a repeatable test yet: " + s.trial.replayGaps.join("; ") + ".";
  return null;
}

type Choose = Parameters<typeof runPdfTrial>[4];
const stuckWaitMs = () => Number(process.env.STUCK_WAIT_MINUTES ?? 15) * 60_000;
export const STOP_RUN = "Stop the run";

/** Starts (or restarts) the agent loop; a run that ends stuck waits for an answer, but not forever. */
function startTrialRun(s: Session, choose?: Choose): void {
  const trial = s.trial!;
  trial.status = "running";
  trial.detail = "";
  trial.question = undefined;
  trial.pauseRequested = false;
  s.waitFrom = undefined;
  clearTimeout(s.stuckTimer);
  s.exploreMerged = false;
  // A stuck run, an unanswered "is this the result you expected?" or checks nobody approved wait for a person, but not forever.
  // Nobody answering ends the run Inconclusive, never Failed: the run did not reach its end.
  const waiting = () => !s.closed && trial.status === "needs_input" && (trial.question?.kind === "stuck" || trial.question?.kind === "purchase" || trial.question?.kind === "confirm" || !!trial.proposedChecks);
  void runPdfTrial(s.page, s.startUrl, trial, s.pdfRun!, choose, (e) => recordTrialEvent(s, e)).then(() => {
    if (s.trial?.explore?.stop) mergeExplore(s);
    if (!waiting()) return;
    s.stuckTimer = setTimeout(() => void serial(s, async () => {
      if (!waiting()) return;
      const minutes = Math.round(stuckWaitMs() / 60_000);
      if (trial.proposedChecks) {
        trial.proposedChecks = undefined;
        trial.report = { verdict: "inconclusive", saved: "unverified", source: "runner", stage: "locate_record_or_upload", expected: "", record: "", checkedAt: new Date().toISOString(),
          observed: "Nobody approved the success checks in " + minutes + " minutes, so nothing ran." };
        trial.status = "inconclusive";
        return;
      }
      trial.stopRun = trial.question!.kind === "purchase" ? PURCHASE_STOP_REASON
        : "Nobody answered in " + minutes + " minutes, so the run stopped. " + (trial.question!.kind === "confirm" ? "The result was never confirmed." : trial.stuckReason);
      startTrialRun(s, choose);
    }), stuckWaitMs());
    s.stuckTimer.unref();
  }).catch((err: unknown) => {
    // One run's error ends that run, never the server: an unhandled rejection here stopped the whole process (2026-12-10, a page that
    // failed to load during an explore), taking every other person's run with it.
    const message = err instanceof Error ? err.message : String(err);
    console.error("[trial] run " + s.id + " stopped on an error:", message);
    if (s.closed) return;
    trial.question = undefined;
    trial.status = "inconclusive";
    trial.report = { verdict: "inconclusive", saved: "unverified", source: "runner", stage: "locate_record_or_upload", expected: "", record: "", checkedAt: new Date().toISOString(),
      observed: ("The run stopped on an internal error: " + message).slice(0, 600) };
    if (s.trial?.explore?.stop) mergeExplore(s);
  });
}

/**
 * The person approved (and maybe edited) the success checks of a general run. The shape is checked
 * here, a check that already holds on the first screen is refused (it would prove nothing), and the
 * list is frozen: nothing changes it after this. Only once, and only while the run waits for it.
 */
export function approveChecks(s: Session, raw: unknown, choose?: Choose): Promise<void> {
  return serial(s, async () => {
    const t = s.trial;
    if (!s.pdfRun || !t || s.pdfRun.task.kind !== "general" || s.pdfRun.checks || !t.proposedChecks || t.status !== "needs_input") {
      throw new AccessError(409, "This run is not waiting for its success checks.");
    }
    const valid = validateChecks(raw);
    if (!valid.ok) throw new AccessError(400, valid.error);
    const tokens = newRunTokenContext();
    for (const c of valid.checks) {
      if ((await evaluateCheck(s.page, c, tokens)).met) throw new AccessError(400, describeCheck(c) + ", but it is already true before the test starts, so it proves nothing. Change or remove it.");
    }
    s.pdfRun.checks = Object.freeze(valid.checks.map(c => Object.freeze({ ...c })));
    t.approvedChecks = [...s.pdfRun.checks];
    t.proposedChecks = undefined;
    startTrialRun(s, choose);
  });
}

/** Take control: a running agent stops after its current action; a stuck run stops at once. */
export function pauseTrial(s: Session): Promise<void> {
  return serial(s, async () => {
    const t = s.trial;
    if (!t) throw new AccessError(409, "This run cannot be paused.");
    if (t.status === "running") t.pauseRequested = true;
    else if (t.status === "needs_input" && (t.question?.kind === "stuck" || t.question?.kind === "purchase")) {
      clearTimeout(s.stuckTimer);
      t.status = "paused";
      t.question = undefined;
      t.detail = "You are in control. Hand back when you are done.";
    } else if (t.status !== "waiting" && t.status !== "paused") throw new AccessError(409, "The run cannot be paused now.");
  });
}

/** The person's answer to the agent's question (or "Stop the run" to a stuck run). */
export function answerTrial(s: Session, answer: string, remember = false, choose?: Choose, ticked?: string[]): Promise<void> {
  return serial(s, async () => {
    const t = s.trial;
    const q = t?.question;
    if (!s.pdfRun || !t || t.status !== "needs_input" || !q) throw new AccessError(409, "This run is not waiting for an answer.");
    const text = answer.trim().slice(0, 500);
    if (!text) throw new AccessError(400, "Type or choose an answer.");
    if (q.kind === "purchase" && text !== STOP_RUN) {
      // Only "Stop the run" or Take control (pauseTrial) answer this: the agent never goes on to place the order itself.
      throw new AccessError(400, 'Choose "Take control" to do it yourself, or "Stop the run".');
    }
    // Ticks on an offer of result candidates: only shown ids, and a tick needs a heading, an address or a named element. No tick means none.
    const picked = q.kind === "confirm" && q.candidates ? [...new Set(ticked ?? [])] : undefined;
    if (picked?.some(id => !q.candidates!.some(c => c.id === id))) throw new AccessError(400, "Tick only the items shown.");
    if (picked?.length && !picked.some(id => q.candidates!.find(c => c.id === id)!.kind !== "text")) throw new AccessError(400, "Tick at least one heading, address or named element.");
    if (q.kind === "purchase") {
      t.stopRun = PURCHASE_STOP_REASON;
    } else if (q.kind === "stuck" && text === STOP_RUN) {
      t.stopRun = "Stopped by the person after the run got stuck. " + t.stuckReason;
    } else {
      // One of the question's own options ("Visa or Mastercard?") is a choice, not a secret.
      const secret = q.kind === "ask" && SECRET_QUESTION.test(q.text) && !(q.options ?? []).includes(text);
      // A secret answer is hidden from every prompt, poll and report from here on (TD-217); code still fills the box from it.
      if (secret) rememberPassword(s, text);
      const requiredEmail = (goalFieldCorrections() || verifyNewUser()) && (q.kind === "ask" || q.kind === "stuck") ? s.pdfRun.form?.emailCorrection : undefined;
      const clickHint = !requiredEmail && goalClickHints() && q.kind === "stuck" && s.pdfRun.task.kind !== "explore" ? clickHintName(text) : undefined;
      let correction: typeof t.pendingFieldCorrection;
      if (requiredEmail) {
        const addresses = addressesIn(text);
        if (addresses.length !== 1 || (requiredEmail.domain && !addresses[0].toLowerCase().endsWith("@" + requiredEmail.domain))) {
          const domain = requiredEmail.domain ? ` @${requiredEmail.domain}` : "";
          throw new AccessError(400, `Enter one approved${domain} email address. The form has not been saved again.`);
        }
        correction = { label: requiredEmail.label, value: addresses[0] };
      } else if (goalFieldCorrections() && !secret && (q.kind === "ask" || q.kind === "stuck") && s.pdfRun.task.kind !== "explore") {
        correction = fieldCorrectionOf(text);
        // Exactly one address in the reply is a new email whatever the wording ("in place of the current email put …"): flag it so the email field is found by structure when no label matches.
        const only = addressesIn(text);
        if (only.length === 1 && (!correction || correction.value === only[0])) correction = { label: correction?.label ?? "", value: only[0], byEmail: true };
      }
      t.pendingClickHint = clickHint;
      t.pendingFieldCorrection = correction;
      t.pendingBottomScroll = !requiredEmail && !correction && !secret && goalScrollRecovery()
        && s.pdfRun.task.kind === "general" && (q.kind === "ask" || q.kind === "stuck") && asksToScrollToBottom(text);
      t.answers.push({ question: q.text, answer: text, ...(picked ? { ticked: picked } : {}), ...(clickHint ? { directClick: true } : {}), ...(correction ? { fieldCorrection: true } : {}) });
      t.actions.push("Answered: " + (secret ? "[hidden]" : text.slice(0, 100)));
      t.memoryNote = "";
      if (remember && secret) t.memoryNote = "A secret answer is used for this run only and never saved.";
      else if (remember) {
        // Only ever a PROPOSED fact: it needs approval, and it is never used as evidence.
        const saved = await proposeFact(s.orgId, s.projectId, {
          kind: "person_answer", subject: { origin: new URL(s.startUrl).origin }, source: "person", confidence: 1,
          statement: "When asked \"" + q.text + "\", the person answered \"" + text + "\".",
        }).catch(() => null);
        t.memoryNote = saved ? "Saved as a proposed fact for this site. It needs approval before it is used." : "Saved for this run only.";
      }
    }
    startTrialRun(s, choose);
  });
}

/** Words that say a message carries a secret. Such a message is refused: a password goes through the sign-in step, never a chat box. */
const NOTE_SECRET = /\b(pass(?:word|code)?|pwd|otp|one[- ]time code|pin|api[\s_-]?key|token|secret)\b/i;
const NOTE_FINAL = new Set(["passed", "failed", "inconclusive", "blocked"]);

/**
 * AGENT_RUN_TALK: the person tells the agent something at any time of a goal run, not only when it asks. The message is read by
 * the agent at its next step (loop.ts repeats the last five) and shown in the timeline. `remember` stores it as a PROPOSED fact
 * for the site, exactly like a remembered answer: it needs approval and is never evidence. A message that looks like it holds a
 * secret is refused. It neither answers an open question nor changes the run's status.
 */
export function noteTrial(s: Session, text: unknown, remember = false): Promise<void> {
  return serial(s, async () => {
    const t = s.trial;
    if (!agentRunTalk()) throw new AccessError(404, "Messages to the agent are not turned on for this server.");
    if (!s.pdfRun || !t || s.pdfRun.task.kind === "explore") throw new AccessError(409, "Messages go to a goal run only.");
    if (NOTE_FINAL.has(t.status)) throw new AccessError(409, "The run has ended.");
    const note = typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, 500) : "";
    if (!note) throw new AccessError(400, "Type a message for the agent.");
    if (NOTE_SECRET.test(note)) throw new AccessError(400, "Do not send a password, code or key here. Sign in in the browser instead.");
    t.notes = [...(t.notes ?? []), { text: note, at: t.actions.length }];
    t.actions.push("You said: " + note.slice(0, 300));
    if (remember) {
      const saved = await proposeFact(s.orgId, s.projectId, {
        kind: "person_answer", subject: { origin: new URL(s.startUrl).origin }, source: "person", confidence: 1,
        statement: "During a run the person said: \"" + note + "\".",
      }).catch(() => null);
      t.memoryNote = saved ? "Saved as a proposed fact for this site. It needs approval before it is used." : "Saved for this run only.";
    }
  });
}

/** An explore run that finished or paused with items waiting for a test input: the person typed them, so the items open again and the run goes on. */
export function supplyExploreInputs(s: Session, inputs: Record<string, string>, choose?: Choose): Promise<void> {
  return serial(s, async () => {
    const t = s.trial;
    if (!s.pdfRun || !t || s.pdfRun.task.kind !== "explore" || t.status === "running") throw new AccessError(409, "No explore run is waiting for inputs.");
    // A run waiting for a sign-in restarts only through Hand back (or by itself once the sign-in is done): restarting it here would claim a sign-in nobody made.
    if (t.status === "waiting") throw new AccessError(409, "Sign in and hand control back first, then supply the inputs.");
    if (!supplyInputs(s.page, s.pdfRun, t, inputs)) throw new AccessError(409, "No explore run is waiting for inputs.");
    // A paused run has what the person did by hand written down first, as a hand back does.
    if (t.status === "paused") { await flushTyping(s, true); s.personFrom = s.steps.length; t.handedBack = true; }
    s.capFrom = Date.now();
    startTrialRun(s, choose);
  });
}

export function resumePdfTrial(s: Session, choose?: Choose, auto = false): Promise<void> {
  return serial(s, async () => {
    // An automatic resume decided before this turn came up: the run may have moved on or closed meanwhile.
    if (s.closed || (auto && (s.trial?.status !== "waiting" || !signInCaptured(s) || !signInSubmitIsLast(s.steps.slice(s.waitFrom ?? s.steps.length))))) return;
    if (!s.pdfRun && s.trial?.status === "paused") {
      // The demo store run: the same loop, started again on the page the person left.
      s.trial.status = "running";
      s.trial.detail = "";
      void runStoreTrial(s.page, s.trial);
      return;
    }
    if (!s.pdfRun || !s.trial || !["ready", "waiting", "needs_pdf", "paused"].includes(s.trial.status)) return;
    if (s.trial.status === "paused") s.trial.handedBack = true;
    // What the person typed or clicked while the run waited or was paused is saved as steps (handleInput),
    // a password as ${env:TEST_PASSWORD}. The box still being typed in is written now, before the agent's own steps.
    if (s.pdfRun) await flushTyping(s, true);
    // A sign-in that produced no step (a session the person already had, a page the screen could not click) cannot be repeated by a replay.
    if (s.trial.status === "waiting") {
      // A goal run pauses on any visible password box, so a sign-up or change-password page (no structural sign-in wall) is recorded as not a sign-in
      // here; otherwise the run would pause on it again after every hand-back. The agent still never types a password.
      const setup = s.pdfRun.task.kind !== "explore" && !await pageSignInWall(s.page) && await goalPasswordBox(s.page);
      if (setup) {
        const key = notSignInKey(s.page.url());
        if (key && !s.trial.notSignIn.includes(key)) s.trial.notSignIn.push(key);
      } else if (!signInCaptured(s)) {
      // Nothing was signed in and the page still shows the wall: the person's hand-back says it is not one (recorded so the run does not wait again).
      // The replay gap stays for a real login form (password + identifier box); a lone password box the person called "not a sign-in"
      // (a practice page) needs no sign-in to replay, so it must not block Save.
      const notOne = await noSignInHandBack(s) && !await isLoginForm(s.page);
      const why = "sign-in was done by hand, so a replay needs its own way to sign in";
      if (!notOne && !s.trial.replayGaps.includes(why)) s.trial.replayGaps.push(why);
      }
    }
    s.personFrom = s.steps.length;
    s.capFrom = Date.now();
    startTrialRun(s, choose);
  });
}

/** How long the person must have stopped typing before the run takes over on its own. */
const AUTO_RESUME_IDLE_MS = 2000;

/**
 * An explore run waits for a sign-in; the person signed in, so the wall is gone from the page: the run goes on by itself, exactly as Hand
 * back would. Decided by structure (no password or code box, no identifier-first gate, still on the site), and never while the person is
 * typing. Hand back keeps working. Called from the poll, so it never throws.
 */
async function autoResumeAfterSignIn(s: Session): Promise<void> {
  const t = s.trial;
  if (s.autoResuming || s.closed || !s.pdfRun || s.pdfRun.task.kind !== "explore" || !t || t.status !== "waiting" || !waitingForPerson(s.pdfRun)) return;
  if (Date.now() - (s.lastInputAt ?? 0) < AUTO_RESUME_IDLE_MS) return;
  s.autoResuming = true;
  try {
    const url = s.page.url();
    if (!/^https?:/i.test(url) || !sameHostIgnoringWww(new URL(url).origin, new URL(s.startUrl).origin)) return;
    // Only a sign-in the person made (a password reference typed, then a click or key) counts: browsing past a page with no wall is not one.
    if (!signInCaptured(s) || !signInSubmitIsLast(s.steps.slice(s.waitFrom ?? s.steps.length))) return;
    // A string expression (TD-40). A page still loading, or one that throws here, is not "the wall is gone": the catch waits for the next poll.
    if (await s.page.evaluate("document.readyState") !== "complete") return;
    if (await pageSignInWall(s.page) || await observeGate(s.page)) return;
    if (s.page.url() !== url) return;
    await resumePdfTrial(s, undefined, true);
  } catch { /* the next poll looks again */ } finally { s.autoResuming = false; }
}

/** The fills the person typed on an agent run (none for a hand recording, which rewrites as before). */
export const personFillsOf = (s: Session): ReadonlySet<string> | undefined => (s.pdfRun && s.trial ? (s.personFills ?? new Set<string>()) : undefined);

/** Waiting for a sign-in, handed back with none made while the page still shows a sign-in wall: that page is recorded as not a sign-in. */
async function noSignInHandBack(s: Session): Promise<boolean> {
  const key = notSignInKey(s.page.url());
  if (!key || !sameHostIgnoringWww(new URL(key).origin, new URL(s.startUrl).origin) || !await pageSignInWall(s.page)) return false;
  if (!s.trial!.notSignIn.includes(key)) s.trial!.notSignIn.push(key);
  return true;
}

/** The person's sign-in was saved as steps: a password reference typed during the wait, then a click or key after it. */
function signInCaptured(s: Session): boolean {
  return signInSteps(s.steps.slice(s.waitFrom ?? s.steps.length));
}

/**
 * Exactly one click or key follows the person's last typed password: the submit of that sign-in. A failed sign-in followed by a click elsewhere
 * (Help, Forgot password) has two, so it never resumes by itself; a longer sign-in (a code step) still resumes by Hand back.
 */
export function signInSubmitIsLast(mine: readonly Step[]): boolean {
  let at = -1;
  mine.forEach((x, i) => { if (x.action === "fill" && x.value === PASSWORD_REF) at = i; });
  const after = at < 0 ? [] : mine.slice(at + 1).filter((x) => x.action === "click" || x.action === "press");
  return after.length === 1 && (mine[mine.length - 1].action === "click" || mine[mine.length - 1].action === "press");
}

const PERSON_LOST = "something you did by hand could not be saved as a step, so a replay would not repeat it";

/** True when the click lands on blank page (the body itself): nothing to name, and a replay needs nothing. */
const blankAt = (s: Session, ev: { x: number; y: number }) =>
  s.page.evaluate(`(() => { var e = document.elementFromPoint(${clamp(ev.x * VIEWPORT.width, VIEWPORT.width)}, ${clamp(ev.y * VIEWPORT.height, VIEWPORT.height)}); return !e || e === document.body || e === document.documentElement; })()`).catch(() => false) as Promise<boolean>;

export function handleInput(s: Session, events: RecorderInput[]): Promise<void> {
  return serial(s, async () => {
    s.lastInputAt = Date.now();
    // An agent run that waits for a sign-in or is paused takes the person's input like the Record tab does:
    // each click and keystroke becomes a replayable step (a password only as a reference).
    const person = !!s.pdfRun && !!s.trial && (s.trial.status === "waiting" || s.trial.status === "paused");
    if (s.pdfRun || s.trial) {
      const status = s.trial?.status;
      if (status !== "waiting" && status !== "paused") return;
      if (!s.pdfRun) {
        // The demo store run: nothing is saved from it.
        for (const ev of events) {
          if (ev.type === "click") await s.page.mouse.click(ev.x * VIEWPORT.width, ev.y * VIEWPORT.height);
          if (ev.type === "text") await s.page.keyboard.insertText(ev.text);
          if (ev.type === "key") await s.page.keyboard.press(ev.key);
          if (ev.type === "scroll") await s.page.mouse.wheel(ev.dx ?? 0, ev.dy);
        }
        return;
      }
    }
    if (person && s.trial?.status === "waiting") s.waitFrom ??= s.steps.length;
    for (const ev of events) {
      const before = person ? { steps: s.steps, blank: ev.type === "click" ? await blankAt(s, ev) : false } : null;
      switch (ev.type) {
        case "click":
          await onClick(s, ev.x, ev.y);
          break;
        case "text":
          if (!ev.text) break;
          await beginTyping(s);
          await s.page.keyboard.insertText(ev.text);
          await captureTyped(s);
          break;
        case "key": {
          if (RECORDED_KEYS.has(ev.key)) {
            await flushTyping(s, true);
            await s.page.keyboard.press(ev.key);
            record(s, { kind: "press", key: ev.key });
          } else if (ev.key === "Tab" || ev.key === "Shift+Tab") {
            await flushTyping(s, true);
            await s.page.keyboard.press(ev.key);
          } else {
            // Backspace, Delete, arrows, Ctrl+A …: they change the box, so its value is read again.
            await s.page.keyboard.press(ev.key);
            await captureTyped(s);
          }
          break;
        }
        case "scroll":
          // The wheel scrolls whatever is under the pointer (a list, a modal, the page), so the
          // pointer goes where the person's mouse is first.
          if (typeof ev.x === "number" && typeof ev.y === "number") {
            await s.page.mouse.move(clamp(ev.x * VIEWPORT.width, VIEWPORT.width), clamp(ev.y * VIEWPORT.height, VIEWPORT.height));
          }
          await s.page.mouse.wheel(ev.dx ?? 0, ev.dy);
          break;
        case "navigate":
          await flushTyping(s, true);
          await s.page.goto(ev.url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((err) => {
            s.notices.push(`Could not open ${ev.url}: ${(err as Error).message.split("\n")[0]}`);
          });
          record(s, { kind: "navigate", url: s.page.url() });
          break;
        case "back":
          await flushTyping(s, true);
          await s.page.goBack({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
          record(s, { kind: "navigate", url: s.page.url() });
          break;
        case "select": {
          const p = s.pendingSelect;
          if (!p) break;
          s.pendingSelect = null;
          await p.handle.selectOption(ev.value).catch(() => {});
          if (p.target) record(s, { kind: "select", target: p.target, value: p.options.find((o) => o.value === ev.value)?.label || ev.value });
          else s.notices.push("That dropdown could not be named — the choice was made but not recorded.");
          await p.handle.dispose().catch(() => {});
          break;
        }
      }
      if (before) {
        await afterPersonInput(s, ev, before);
        const known = new Set<Step>(before.steps); // by object: a fill replaces the click before it under the same id
        for (const x of s.steps) if (x.action === "fill" && !known.has(x)) (s.personFills ??= new Set()).add(x.id);
      }
    }
    s.lastInputAt = Date.now(); // the idle is measured from when the input ended, not when it began
  });
}

/** The schema allows at most this many files on one upload step (src/schema/ir.ts). */
export const MAX_UPLOAD_ASSETS = 20;

/** Throws unless a file can be accepted now: an upload control is pending and has room. Checked BEFORE a file is written. */
export function assertUploadRoom(s: Session): void {
  if (!s.pendingUpload) throw new AccessError(409, "click a file upload control in the recorded page first");
  if (s.pendingUpload.assets.length >= MAX_UPLOAD_ASSETS) {
    throw new AccessError(409, `an upload step can carry at most ${MAX_UPLOAD_ASSETS} files`);
  }
}

/**
 * After one input event of a person on an agent run: anything that did not become a step is named as a replay gap,
 * decided from what the session now holds (steps, typing state, a pending chooser), never from the text of a notice.
 */
async function afterPersonInput(s: Session, ev: RecorderInput, before: { steps: Step[]; blank: boolean }): Promise<void> {
  const trial = s.trial!;
  const gap = (why: string) => { if (!trial.replayGaps.includes(why)) trial.replayGaps.push(why); };
  // The agent screen has no chooser for a native dropdown or a file: drop it, and say it was not saved.
  if (s.pendingSelect || s.pendingUpload) {
    await s.pendingSelect?.handle.dispose().catch(() => {});
    await s.pendingUpload?.handle.dispose().catch(() => {});
    s.pendingSelect = null;
    s.pendingUpload = null;
    gap("a dropdown or file control was used by hand, which a saved test cannot repeat");
    return;
  }
  const lost = ev.type === "click" ? !before.blank && s.steps === before.steps
    : ev.type === "text" ? !s.typing
    : ev.type === "key" ? !RECORDED_KEYS.has(ev.key) && ev.key !== "Tab" && ev.key !== "Shift+Tab" && !s.typing
    : false;
  if (lost) gap(PERSON_LOST);
}

/** Attach a server-managed asset to the file input the person clicked and record one upload step. */
export function handleUpload(s: Session, asset: TestAsset, final = true): Promise<void> {
  return serial(s, async () => {
    assertUploadRoom(s);
    const pending = s.pendingUpload!;
    pending.assets.push(asset);
    if (!final) return;
    s.pendingUpload = null;
    if (!pending.target) {
      for (const a of pending.assets) deleteTestAsset(a.ref);
      await pending.handle.dispose().catch(() => {});
      throw new AccessError(422, "that file upload control could not be named uniquely");
    }
    const payloads = pending.assets.map((a) => ({
      name: a.fileName, mimeType: a.mimeType, buffer: readTestAsset(a.ref),
    }));
    if (pending.mode === "input") {
      await pending.handle.setInputFiles(payloads);
    } else {
      const transfer = await s.page.evaluateHandle((files) => {
        const dt = new DataTransfer();
        for (const f of files) {
          const raw = atob(f.base64);
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          dt.items.add(new File([bytes], f.name, { type: f.mimeType }));
        }
        return dt;
      }, pending.assets.map((a) => ({ name: a.fileName, mimeType: a.mimeType, base64: readTestAsset(a.ref).toString("base64") })));
      try {
        for (const event of ["dragenter", "dragover", "drop"]) {
          await pending.handle.dispatchEvent(event, { dataTransfer: transfer });
        }
      } finally { await transfer.dispose(); }
    }
    record(s, { kind: "upload", target: pending.target, assets: pending.assets, mode: pending.mode });
    await pending.handle.dispose().catch(() => {});
  });
}

// ---------------------------------------------------------------------------------------------
// state, check mode, undo, the final steps
// ---------------------------------------------------------------------------------------------

/** The page's address without its query or fragment (a sign-in redirect can carry a session id there): what a poll shows while the person drives. */
const withoutQuery = (url: string): string => { try { const u = new URL(url); return u.origin === "null" ? url : u.origin + u.pathname; } catch { return url; } };

export async function recordingState(s: Session) {
  await serial(s, () => flushTyping(s, false));
  await autoResumeAfterSignIn(s);
  const notices = s.notices.splice(0);
  // Nothing the poll sends may carry a secret the person or a test input typed: one pass over the trial and the steps.
  const secrets = secretValuesOf(s.page);
  return {
    id: s.id,
    projectId: s.projectId,
    url: redactDeep(s.pdfRun && s.trial?.status === "ready" ? s.startUrl : s.pdfRun && s.trial?.status === "waiting" ? withoutQuery(s.page.url()) : s.page.url(), secrets),
    // A page that is mid-navigation can leave title() waiting for a long time; the poll must not wait with it.
    title: redactDeep(await Promise.race([s.page.title().catch(() => ""), new Promise<string>((ok) => setTimeout(() => ok(""), 1000))]), secrets),
    viewport: VIEWPORT,
    frameSeq: s.frameSeq,
    // An explore run keeps its prompts and snapshots in the turn files, so the poll sends none of them.
    ...(s.trial ? {trial: redactDeep(s.pdfRun?.task.kind === "explore" ? {...s.trial, status: signingIn(s.pdfRun, s.trial) ? "running" : s.trial.status, screens: [], answers: s.trial.answers.map(a => ({question: a.question, answer: ""})), modelTurns: s.trial.modelTurns.map(t => ({response: t.response}))} : s.trial, secrets)} : {}),
    ...(s.pdfRun ? {taskKind: s.pdfRun.task.kind ?? "upload_file"} : {}),
    // AGENT_RUN_TALK: which site map this goal run was given, and the known way to the chosen screen (names and paths, never a value).
    ...(agentRunTalk() && s.pdfRun?.siteMap ? { siteMap: { login: s.pdfRun.siteMap.login, revision: s.pdfRun.siteMap.revision, lines: s.pdfRun.siteMap.lines.length,
      ...(s.pdfRun.siteMap.target ? { target: s.pdfRun.siteMap.target } : {}), ...(s.pdfRun.siteMap.route ? { route: s.pdfRun.siteMap.route } : {}) } } : {}),
    checkMode: s.checkMode,
    steps: redactDeep(stepsAsText(s.steps), secrets),
    pendingSelect: s.pendingSelect ? { options: s.pendingSelect.options } : null,
    uploadMode: s.uploadMode,
    pendingUpload: s.pendingUpload ? { accept: s.pendingUpload.accept, multiple: s.pendingUpload.multiple, mode: s.pendingUpload.mode } : null,
    notices,
    // PERSONAS_ENABLED (names and login-block sentences only — never a typed value).
    persona: s.persona,
    loginFor: s.loginFor,
    personaStepRecorded: s.steps.some((st) => !!st.persona),
    personas: [...s.personas.entries()].map(([name, p]) => ({ name, loginSteps: stepsAsText(personaLoginRefs(name, p.login)).map((x) => x.text) })),
  };
}

export function setCheckMode(s: Session, on: boolean): void { s.checkMode = on; }
export function setUploadMode(s: Session, on: boolean): void { s.uploadMode = on; if (on) s.checkMode = false; }

export function undoLastStep(s: Session): Promise<void> {
  return serial(s, async () => {
    await flushTyping(s, true);
    if (s.loginFor) {
      const p = s.personas.get(s.loginFor)!;
      if (p.login.length > 1) p.login = p.login.slice(0, -1);
      return;
    }
    // The first navigate stays; signed in through the connection, the landed page's navigate stays too.
    const keep = s.steps[0]?.action === "navigate" && s.steps[0].target?.url === FRONTDOOR_REF ? 2 : 1;
    if (s.steps.length > keep) s.steps = s.steps.slice(0, -1);
  });
}

// ---------------------------------------------------------------------------------------------
// personas (PERSONAS_ENABLED)
// ---------------------------------------------------------------------------------------------

/** A login block with its credential fills as THIS persona's references (`TEST_PASSWORD__LEARNER`). */
function personaLoginRefs(name: string, login: Step[]): Step[] {
  return withCredentialRefs(login).map((st) =>
    st.value === PASSWORD_REF ? { ...st, value: personaEnvRef("password", name) }
      : st.value === USERNAME_REF ? { ...st, value: personaEnvRef("username", name) }
      : st);
}

/** Show `p` in the live view from now on. */
async function showPage(s: Session, p: Page): Promise<void> {
  s.page = p;
  await p.bringToFront().catch(() => {});
  await startScreencast(s).catch(() => {});
  s.frame = null; // the next frame request takes a fresh picture of this page
}

/**
 * Switch who the next steps are done by. Each persona has its own browser context (its own
 * cookies, storage, IndexedDB and identity-provider session), so nothing of one user leaks into
 * another on any site. A persona met before is shown again, still signed in; a new one gets a fresh
 * context and its login is recorded first ("Done signing in" ends it). `null` = the default user.
 */
export function switchPersona(s: Session, name: string | null): Promise<void> {
  return serial(s, async () => {
    if (name !== null && !PERSONA_NAME.test(name)) throw new AccessError(400, "a persona name is 1–30 letters, digits, spaces, _ or -, starting with a letter");
    if (s.loginFor) throw new AccessError(409, `finish signing in as ${s.loginFor} first`);
    await flushTyping(s, true);
    if (name === s.persona) return;
    if (name === null) {
      // The saved test refuses an unassigned step after a persona step (personaProblems), so once a
      // persona has done a step the default user cannot take over again.
      if (s.steps.some((st) => st.persona)) {
        throw new AccessError(409, "Once another user has recorded a step, the rest of the test must stay with a named user. Switch to a named user instead.");
      }
      s.persona = null;
      await showPage(s, s.defaultPage);
      return;
    }
    const known = s.personaPages.get(name);
    if (known && !known.isClosed()) {
      s.persona = name;
      await showPage(s, known);
      s.notices.push(`Back to ${name}, still signed in. The next steps are done as ${name}.`);
      return;
    }
    s.personaBeforeLogin = s.persona;
    const ctx = await s.browser.newContext({
      ...browserContextOptions(), viewport: VIEWPORT, deviceScaleFactor: 1, acceptDownloads: false, serviceWorkers: "block",
    });
    await guardNetwork(ctx);
    ctx.on("page", (p) => { void adoptPopup(s, p); });
    const page = await ctx.newPage();
    wirePage(s, page);
    s.personaPages.set(name, page);
    s.personas.set(name, { login: [] });
    s.persona = name;
    s.loginFor = name;
    await showPage(s, page);
    await page.goto(s.startUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
    record(s, { kind: "navigate", url: page.url() !== "about:blank" ? page.url() : s.startUrl });
    s.notices.push(`Sign in as ${name} in the screen, then press "Done signing in". Those steps become ${name}'s login; the password is saved only as a reference.`);
  });
}

/** End the login block of the persona signing in; the next steps are done as that persona. */
export function finishPersonaLogin(s: Session): Promise<void> {
  return serial(s, async () => {
    const name = s.loginFor;
    if (!name) return;
    await flushTyping(s, true);
    const p = s.personas.get(name)!;
    s.loginFor = null;
    if (p.login.length < 2) {
      s.personas.delete(name);
      const page = s.personaPages.get(name);
      s.personaPages.delete(name);
      // After a persona has recorded steps the default user may not take over (switchPersona's
      // guard): go back to the persona that was active, else the last one that recorded a step.
      const lastWithStep = [...s.steps].reverse().find((st) => st.persona)?.persona ?? null;
      const back = lastWithStep === null ? null
        : (s.personaBeforeLogin && s.personaPages.get(s.personaBeforeLogin) ? s.personaBeforeLogin : lastWithStep);
      const backPage = back ? s.personaPages.get(back) : undefined;
      s.persona = backPage && !backPage.isClosed() ? back : null;
      await showPage(s, s.persona ? backPage! : s.defaultPage);
      await page?.context().close().catch(() => {});
      s.notices.push(`Nothing was recorded for ${name}'s login, so ${name} was not added.`);
      return;
    }
    s.notices.push(`${name}'s login is recorded. The next steps are done as ${name}.`);
  });
}

/** Every persona this recording defined, with its login block as references (for the saved IR). */
export function recordedPersonas(s: Session): PersonaDef[] {
  return [...s.personas.entries()]
    .filter(([name]) => s.loginFor !== name)
    .map(([name, p]) => ({ name, login: personaLoginRefs(name, p.login) }));
}

/** The steps so far without ending the typing in progress (for a live preview). */
export function currentSteps(s: Session): Promise<Step[]> {
  return serial(s, async () => { await flushTyping(s, false); return s.steps.map((x) => ({ ...x })); });
}

export function recordingStartUrl(s: Session): string { return s.startUrl; }

/** The recorded steps as they stand (typing in progress included). */
export function finalSteps(s: Session): Promise<Step[]> {
  return serial(s, async () => { await flushTyping(s, true); return s.steps.map((x) => ({ ...x })); });
}
