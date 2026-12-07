import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { chromium, type Browser, type BrowserContext, type CDPSession, type ElementHandle, type FileChooser, type Frame, type Locator, type Page } from "playwright";
import { browserContextOptions, chromiumLaunchOptions } from "../browserLaunch.js";
import type { PersonaDef, Step, Target } from "../schema/ir.js";
import {
  appendAction, isAllowedScheme, isBlockedAddress, PASSWORD_REF, stepsAsText, USERNAME_REF, withCredentialRefs, type RecordedAction,
} from "../stages/recorder.js";
import { PERSONA_NAME, personaEnvRef } from "../stages/personas.js";
import { FRAME_PATH_SEPARATOR, resolveLive } from "../stages/targetResolver.js";
import { AccessError } from "./authz.js";
import { deleteTestAsset, readTestAsset, testAssetEnabled, type TestAsset } from "../testAssetStore.js";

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

interface Typing { handle: ElementHandle; target: Target; secret: boolean; value: string | null }

export interface Session {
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
  lastActive: number;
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
}

const sessions = new Map<string, Session>();

// ---------------------------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------------------------

export function activeRecordingCount(): number { return sessions.size; }

export async function startRecording(opts: { userId: string; orgId: string; projectId: string; url: string }): Promise<string> {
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
      acceptDownloads: false,
      serviceWorkers: "block",
    });
    await guardNetwork(context);
    const page = await context.newPage();
    const id = randomBytes(16).toString("hex");
    const s: Session = {
      id, userId: opts.userId, orgId: opts.orgId, projectId: opts.projectId, startUrl: opts.url,
      browser, context, page, cdp: null, frame: null, frameSeq: 0,
      steps: [], checkMode: false, typing: null, pendingSelect: null, pendingUpload: null, uploadMode: false, notices: [],
      createdAt: Date.now(), lastActive: Date.now(), busy: Promise.resolve(), closed: false,
      personas: new Map(), persona: null, loginFor: null, personaPages: new Map(), defaultPage: page,
    };
    sessions.set(id, s);
    wirePage(s, page);
    context.on("page", (p) => { void adoptPopup(s, p); });
    await startScreencast(s);
    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((err) => {
      s.notices.push(`Could not open the page: ${(err as Error).message.split("\n")[0]}`);
    });
    s.steps = appendAction(s.steps, { kind: "navigate", url: page.url() !== "about:blank" ? page.url() : opts.url });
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
  await s.browser.close().catch(() => {});
}

function sweep(): void {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (now - s.lastActive > IDLE_MS || now - s.createdAt > HARD_MS) void closeRecording(s);
  }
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

/** A link that opened a new tab: show that tab from now on, as the person would see it. */
async function adoptPopup(s: Session, p: Page): Promise<void> {
  // Only a tab opened from the page being recorded (a persona's other context is not on screen).
  if (s.closed || p === s.page || p.context() !== s.page.context()) return;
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
  return {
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

/**
 * Write the box's current value into the steps. Called straight after EVERY keystroke batch, not
 * only when the person moves on: a framework that re-renders the box (a React modal does) detaches
 * the handle we hold, and a value read only "later" was then lost — the step vanished, or landed
 * after the next click. Consecutive fills of one box merge (appendAction), so this costs no steps.
 * When the handle is gone, the box that has focus now is read instead.
 */
async function captureTyped(s: Session): Promise<void> {
  const t = s.typing;
  if (!t) return;
  // A box the page has removed still answers with its OLD value, so a detached one reads as null.
  const read = (h: ElementHandle) => h.evaluate((el) => {
    const e = el as HTMLInputElement;
    if (!e.isConnected) return null;
    return typeof e.value === "string" ? e.value : (e.textContent ?? "");
  });
  if (t.secret) { record(s, { kind: "fill", target: t.target, value: "", secret: true }); return; }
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
  if (value !== null) t.value = value;
  if (t.value !== null) record(s, { kind: "fill", target: t.target, value: t.value, secret: false });
}

/** Record what has been typed so far. `end` also forgets the box (the person moved on). */
async function flushTyping(s: Session, end: boolean): Promise<void> {
  const t = s.typing;
  if (!t) return;
  await captureTyped(s);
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
  const target = await resolveTarget(s, active, info, where);
  if (!target) {
    s.notices.push("Typing into a box that could not be named — it was not recorded.");
    await active.dispose().catch(() => {});
    return false;
  }
  s.typing = { handle: active, target, secret: info.type === "password", value: null };
  return true;
}

const clamp = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.round(v)));

/**
 * Click, and return the file chooser the click opened, or null. A page opens the picker from its
 * click handler — synchronously (input.click()) or a tick later — so once one round trip into the
 * page has let a timer run, a picker that is coming has come. Waiting a fixed 600 ms instead cost
 * every ordinary click 0.6 s while upload capture was on (measured: 17 ms → 647 ms per click), and
 * the clicks queue, so a whole recording dragged. The full timeout stays as the outer bound.
 */
async function clickWatchingForChooser(s: Session, x: number, y: number): Promise<FileChooser | null> {
  if (!testAssetEnabled()) { await s.page.mouse.click(x, y); return null; }
  let chooser: FileChooser | null = null;
  const watching = s.page.waitForEvent("filechooser", { timeout: 600 }).then((c) => { chooser = c; return c; }).catch(() => null);
  await s.page.mouse.click(x, y);
  // Two timer turns in the page: the click handler, and anything it scheduled for the next tick.
  const settled = s.page.evaluate(() => new Promise((done) => setTimeout(() => setTimeout(() => done(null), 0), 0))).catch(() => null);
  await Promise.race([watching, settled]);
  if (!chooser) await Promise.race([watching, new Promise((done) => setTimeout(done, 40))]);
  return chooser;
}

async function onClick(s: Session, xf: number, yf: number): Promise<void> {
  await flushTyping(s, true);
  const x = clamp(xf * VIEWPORT.width, VIEWPORT.width);
  const y = clamp(yf * VIEWPORT.height, VIEWPORT.height);
  const at = await elementAt(s, x, y);
  const handle = at?.handle ?? null;
  const info = at?.info ?? null;

  if (!handle || !info) { await s.page.mouse.click(x, y); return; }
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

  const target = await resolveTarget(s, handle, info, at!.where);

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
  const chooser = await clickWatchingForChooser(s, x, y);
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
    s.typing = { handle, target, secret: info.type === "password", value: null };
    record(s, { kind: "click", target }); // dropped again if typing into this box follows
    return; // the typing state owns this handle
  }
  await handle.dispose().catch(() => {});
}

const RECORDED_KEYS = new Set(["Enter", "Escape"]);

export function handleInput(s: Session, events: RecorderInput[]): Promise<void> {
  return serial(s, async () => {
    for (const ev of events) {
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
    }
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

export async function recordingState(s: Session) {
  await serial(s, () => flushTyping(s, false));
  const notices = s.notices.splice(0);
  return {
    id: s.id,
    projectId: s.projectId,
    url: s.page.url(),
    title: await s.page.title().catch(() => ""),
    viewport: VIEWPORT,
    frameSeq: s.frameSeq,
    checkMode: s.checkMode,
    steps: stepsAsText(s.steps),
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
    if (s.steps.length > 1) s.steps = s.steps.slice(0, -1); // the first navigate stays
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
