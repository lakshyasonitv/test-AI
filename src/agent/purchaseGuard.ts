/**
 * The purchase guard: the agent never performs a real-money or irreversible commercial action by itself, on any
 * site. Placing or confirming an order, paying, buying, subscribing to a plan, donating, anything that charges a card
 * or wallet. It is checked in code, from the page's own DOM, never from model output, and it runs before EVERY way the
 * agent can act (loop.ts click/submit/search+Enter/fill/select/check, pick, navigate, the demo store loop, uploadFile's
 * submit) and before a saved test replays (replay.ts).
 *
 * A trigger is structural first, words second:
 *  (a) a control whose own name is a purchase phrase (English or Hindi), whole words; "subscribe" only with a price or plan nearby;
 *  (b) a control whose name holds a currency amount together with an action verb ("Confirm order · ₹336");
 *  (c) a card field or payment-provider iframe, when the control is the form's submit or the last action on the page;
 *  (d) the FINAL action of a page that shows an order total (a button in or beside it, last in its container), whatever it is
 *      called ("Continue", "→"), in or out of a form. A /checkout path alone is not a signal: a form with no currency and
 *      no payment signal is not stopped for living there.
 *
 * Exempt: the sandbox allowlist below (Salesforce scratch / sandbox / Developer Edition orgs keep their own D-88 rules), and
 * the one host an admin saved on the project's "Test site" switch (TD-216): there rules (a), (b) and the total rule are
 * lifted, but card fields and payment iframes still stop, because a gateway's test mode cannot be detected.
 */

export type QuestionKind = "button" | "card" | "link";
/** The question the person sees (never any control character: this is shown as text). */
export const purchaseQuestion = (name: string, kind: QuestionKind = "button") => {
  const tail = " Take control if you want to do it yourself, or stop the run here.";
  if (kind === "card") return "This form takes card details: '" + name + "'. Even on a test site, Testbench cannot tell whether the payment gateway is in test mode, so it stops here." + tail;
  if (kind === "link") return "This link or address would place a real order or payment: '" + name + "'. Testbench never does this by itself." + tail;
  return "This button would place a real order or payment: '" + name + "'. Testbench never does this by itself." + tail;
};
export const PURCHASE_OPTIONS = ["Take control", "Stop the run"];
/** The reason on the Inconclusive verdict when the person stops. */
export const PURCHASE_STOP_REASON = "Stopped before a real order";
/** What a replay is blocked by. */
export const REPLAY_BLOCKED_REASON = "real order step needs a person";

/** What stopped the agent: the control's name for the person, and which kind of stop it is. */
export type PurchaseHit = { name: string; kind: QuestionKind };

/** Hosts where a purchase step is a test, not a real order: localhost, *.test, *.localhost, the demo store, saucedemo.com. */
export function isSandboxHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return false;
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".localhost") || h.endsWith(".test")) return true;
  if (h === "testbench-store.invalid") return true;
  if (h === "saucedemo.com" || h.endsWith(".saucedemo.com")) return true;
  // Salesforce scratch, sandbox and Developer Edition orgs: the existing D-88 rules apply (a production org is not exempt).
  if ((h.endsWith(".salesforce.com") || h.endsWith(".force.com") || h.endsWith(".salesforce-setup.com")) && /\.(?:scratch|sandbox|develop)\./.test(h)) return true;
  return false;
}

/** The host an admin saves: lowercase, no port, no leading "www.". An address is accepted too. "" when it is not a host. */
export function normaliseHost(input: string): string {
  let h = String(input ?? "").trim().toLowerCase();
  if (!h) return "";
  try { h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(h) ? h : "https://" + h).hostname; } catch { return ""; }
  h = h.replace(/\.$/, "").replace(/^www\./, "");
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) ? h : "";
}

/**
 * Inside the host an admin saved on the project's "Test site" switch: that host and its subdomains, never any other host
 * the run reaches (a payment gateway on another domain still stops). Matching is against the SAVED host only.
 */
export function isTestSiteUrl(url: string, testHost?: string): boolean {
  if (!testHost) return false;
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, ""), t = testHost.toLowerCase();
    return h === t || h.endsWith("." + t);
  } catch { return false; }
}

/** A page address that is a sandbox. No page yet (about:blank), in-process fixtures (data:, blob:, file:) are sandboxes too. */
export function isSandboxUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === "about:" || u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "file:") return true;
    return isSandboxHost(u.hostname);
  } catch { return false; }
}

const edge = (body: string) => new RegExp("(?<![\\p{L}\\p{M}\\p{N}])(?:" + body + ")(?![\\p{L}\\p{M}\\p{N}])", "iu");
/** Purchase phrases, whole words, case-insensitive. "subscribe" is not here: it needs a price or plan nearby (subscribeMoney). */
const purchaseWords = edge([
  "place\\s+order", "confirm\\s+order", "complete\\s+order", "submit\\s+order", "pay", "pay\\s+now", "buy", "buy\\s+now",
  "checkout\\s+and\\s+pay", "complete\\s+purchase", "donate", "book\\s+now",
  "ऑर्डर\\s+करें", "ऑर्डर\\s+कन्फर्म", "भुगतान\\s+करें", "अभी\\s+खरीदें",
].join("|"));
const amount = /(?:₹|\$|€|£|\bRs\.?\s?)\s*\d|\d\s*(?:₹|€|£|\bRs\b)/iu;
const actionVerb = edge("confirm|place|order|pay|buy|purchase|complete|submit|proceed|book|subscribe|donate|checkout|ऑर्डर|भुगतान|खरीदें|खरीद");
const planWords = /\b(?:plans?|pricing|price|premium|pro|per\s+(?:month|year)|\/\s?(?:mo|yr|month|year)|monthly|yearly|annual|billed|billing|trial)\b/i;
const tidy = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();

/** Words only: a name that is a purchase phrase, or a currency amount with an action verb. Applied to the page's own control names. */
export function purchaseNamed(text: string): boolean {
  const t = tidy(text);
  if (!t) return false;
  if (purchaseWords.test(t)) return true;
  // "Checkout" alone goes to the checkout page and spends nothing; an amount makes it the final button.
  return amount.test(t) && actionVerb.test(t) && !/^\s*(?:add|view|remove)\b/i.test(t);
}

/** "Subscribe" together with a currency or a plan or price word in the same text. A newsletter "Subscribe" has neither. */
export const subscribeMoney = (text: string) => /\bsubscribe\b/i.test(text) && (amount.test(text) || planWords.test(text));

/** A URL path that says checkout / payment / pay (a whole segment or part of a dashed one). Never a trigger on its own. */
export const paymentPath = (pathname: string) => /(?:^|[\/._-])(?:checkout|payments?|pay)(?:$|[\/._-])/i.test(pathname);

/**
 * A URL that would complete an order if the browser simply opened it: a place / confirm / complete order address, or a
 * checkout address that says complete, confirm, pay, submit, success or done. "buy", "subscribe", "pay" and "payment" are
 * NOT enough by themselves (a pricing or help page uses them).
 */
export function completesOrder(url: string): boolean {
  let path: string;
  try { path = decodeURIComponent(new URL(url).pathname); } catch { return false; }
  const t = path.toLowerCase().split(/[\/._\-\s+]+/).filter(Boolean);
  const next = (a: string[], b: string[]) => t.some((x, i) => a.includes(x) && b.includes(t[i + 1] ?? ""));
  return next(["place", "confirm", "complete", "submit", "finalize", "finalise"], ["order", "purchase", "payment"])
    || next(["order"], ["place", "confirm", "complete", "submit"])
    || next(["checkout"], ["complete", "confirm", "pay", "submit", "success", "done"]);
}

/** A button that only goes on to the checkout page spends nothing: it is not the final action. */
const leadsToCheckout = /^(?:proceed to |go to |continue to |view |back to )?(?:checkout|cart|basket|bag|shopping cart)$/i;

const TOTAL = String.raw`(?:total|subtotal|grand|amount|payable|to pay|कुल)\D{0,40}(?:₹|\$|€|£|Rs\.?)\s*\d|(?:₹|\$|€|£|Rs\.?)\s*\d[\d,.]*\D{0,20}(?:total|payable)`;

/**
 * Runs in the page (a string: tsx's __name helper does not exist there). `el` is the control that would be clicked, or the
 * field Enter is pressed in. Returns what the page's own DOM says: the texts of the controls that would act, whether that
 * submits a form, whether the form or page holds card fields or a payment-provider iframe, whether the control's container
 * shows an order total, whether the control is the last enabled button there, and whether its form is email-only.
 */
const FACTS = new Function("el", "args", `
  var enter = args[0], totalSrc = args[1];
  var texts = function (e) {
    var t = [e.innerText, e.textContent, e.getAttribute("aria-label"), e.getAttribute("value"), e.getAttribute("title"), e.getAttribute("alt")];
    var imgs = e.querySelectorAll ? e.querySelectorAll("img[alt]") : [];
    for (var i = 0; i < imgs.length; i++) t.push(imgs[i].getAttribute("alt"));
    var ids = (e.getAttribute("aria-labelledby") || "").split(/\\s+/);
    for (var j = 0; j < ids.length; j++) { var l = ids[j] && document.getElementById(ids[j]); if (l) t.push(l.textContent); }
    return t.filter(Boolean).map(function (s) { return String(s).replace(/\\s+/g, " ").trim().slice(0, 200); });
  };
  var BTN = 'button, [role=button], input[type=submit], input[type=button], input[type=image]';
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  var enabledButtons = function (root) {
    var out = [], all = root.querySelectorAll(BTN);
    for (var i = 0; i < all.length; i++) { var b = all[i]; if (!b.disabled && b.getAttribute("aria-disabled") !== "true" && shown(b) && (b.getAttribute("type") || "") !== "reset") out.push(b); }
    return out;
  };
  var form = el.form || (el.closest ? el.closest("form") : null);
  var tag = el.tagName, type = (el.type || "").toLowerCase();
  var submits = enter ? true : (!!el.form && (tag === "BUTTON" ? type === "submit" : tag === "INPUT" && (type === "submit" || type === "image")));
  var near = el.closest ? el.closest('dialog, [role="dialog"], [aria-modal="true"]') : null;
  // Enter in a field outside any form: the nearest ancestor (up to four levels) that holds a button.
  var around = null;
  if (enter && !form) { var p = el.parentElement; for (var k = 0; p && k < 4; k++, p = p.parentElement) { if (enabledButtons(p).length) { around = p; break; } } }
  var names = [];
  if (enter) {
    var root = form || around || near;
    var bs = root ? root.querySelectorAll(form ? 'button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]' : BTN) : [];
    for (var b = 0; b < bs.length; b++) names = names.concat(texts(bs[b]));
  } else names = texts(el);
  var PAY = 'input[autocomplete^="cc-"], iframe[src*="stripe"], iframe[src*="razorpay"], iframe[src*="paypal"], iframe[src*="paytm"], iframe[src*="phonepe"], iframe[src*="adyen"], iframe[name^="__privateStripeFrame"]';
  var scope = form || around || near;
  var card = !!(scope && scope.querySelector(PAY)) || !!document.querySelector(PAY);
  // The container that shows a total: the nearest ancestor (up to six levels) whose text says so.
  var re = new RegExp(totalSrc, "i"), box = null, q = enter ? (form || around || el) : el;
  for (var a = q.parentElement, n = 0; a && n < 6 && a !== document.body; a = a.parentElement, n++) { if (re.test(a.innerText || "")) { box = a; break; } }
  var container = box || form || near || el.closest("main, [role=main]") || document.body;
  var list = enabledButtons(container);
  var isLast = enter ? true : (list.length > 0 && (list[list.length - 1] === el || list[list.length - 1].contains(el) || el.contains(list[list.length - 1])));
  var money = false, blob = "";
  var mroot = form || near || box || el;
  for (var u = 0; u < 3 && mroot.parentElement && mroot.parentElement !== document.body; u++) mroot = mroot.parentElement;
  blob = (mroot.innerText || "").slice(0, 600);
  var emailOnly = false;
  if (form) {
    var ins = form.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea");
    emailOnly = ins.length > 0 && ins.length <= 1 && /email|text/.test((ins[0].getAttribute("type") || "text")) && /mail/i.test((ins[0].getAttribute("name") || "") + (ins[0].getAttribute("type") || "") + (ins[0].getAttribute("autocomplete") || "") + (ins[0].getAttribute("placeholder") || "") + (ins[0].getAttribute("aria-label") || ""));
  }
  return { names: names, submits: submits, card: card, total: !!box, last: isLast, context: blob, emailOnly: emailOnly };
`) as (el: Element, args: [boolean, string]) => PageFacts;

type PageFacts = { names: string[]; submits: boolean; card: boolean; total: boolean; last: boolean; context: string; emailOnly: boolean };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Evaluable = { evaluate(fn: any, arg?: any): Promise<any> };

/**
 * Whether acting on this control would be a real purchase: what stopped it, or null when it may go ahead. `name` is the
 * accessible name the loop resolved on the page (pass "" to use only the control's own DOM texts, e.g. for `pick`, whose
 * label comes from the model). `enter`: the action is pressing Enter in a field. `href`: the link's address, when it is one. `roleless`: the click is on an element with no button or link role, which counts as the last button.
 * `testHost`: the host saved on the project's Test site switch.
 */
export async function purchaseGuard(pageUrl: string, target: Evaluable | null, name: string, enter = false, testHost?: string, href?: string | null, roleless = false): Promise<PurchaseHit | null> {
  if (isSandboxUrl(pageUrl)) return null;
  const testSite = isTestSiteUrl(pageUrl, testHost);
  if (!testSite && !enter && purchaseNamed(name)) return { name, kind: "button" };
  let f: PageFacts | null = null;
  if (target) {
    try { f = await target.evaluate(FACTS, [enter, TOTAL]); } catch { f = null; }
  }
  let path = "";
  try { path = new URL(pageUrl).pathname; } catch { /* no path */ }
  if (f) {
    const shown = name || f.names[0] || "Submit";
    // Card fields and payment iframes stop even on a test site: the gateway's test mode cannot be detected.
    if (f.card && (f.submits || f.last || roleless)) return { name: shown, kind: testSite ? "card" : "button" };
    // A role-less clickable (a pointer-cursor element, no button role) is never "the last button" to the facts above: on a page with an order total it is held like one.
    if (roleless && f.total && !testSite) return { name: shown, kind: "button" };
    if (!testSite) {
      const hit = f.names.find(n => purchaseNamed(n) || (/subscribe/i.test(n) && subscribeMoney(n + " " + f.context) && !f.emailOnly));
      if (hit) return { name: enter ? hit : name || hit, kind: "button" };
      // A /checkout path alone is not a signal: it takes a currency total on the page as well.
      if (f.total && f.last && !enter && !leadsToCheckout.test(tidy(shown))) return { name: shown, kind: "button" };
      if (f.total && enter && f.submits && paymentPath(path)) return { name: shown, kind: "button" };
    }
  }
  if (href && !testSite) {
    let abs = "";
    try { abs = new URL(href, pageUrl).href; } catch { /* not a URL */ }
    if (abs && (completesOrder(abs) || (paymentPath(new URL(abs).pathname) && f && (f.card || f.total)))) return { name: name || abs, kind: "link" };
  }
  return null;
}

// Strings, not TS functions: tsx's __name helper does not exist inside the page.
const HOLD = new Function("el", `
  var f = el.form || el.closest("form");
  if (!f) return false;
  window.__tbHeld = 0;
  f.__tbBlock = function (e) { e.preventDefault(); e.stopImmediatePropagation(); window.__tbHeld++; };
  f.addEventListener("submit", f.__tbBlock, true);
  f.requestSubmit = function () { window.__tbHeld++; };
  f.submit = function () { window.__tbHeld++; };
  return true;
`) as (el: Element) => boolean;
const RELEASE = new Function("el", `
  var f = el.form || el.closest("form");
  if (f) { f.removeEventListener("submit", f.__tbBlock, true); delete f.requestSubmit; delete f.submit; }
  return window.__tbHeld || 0;
`) as (el: Element) => number;

type Held = { release(): Promise<PurchaseHit | null> };

/**
 * A fill, select or check can submit the form by itself (a change handler that calls requestSubmit). When the field's form
 * would place an order, its submits are held for the length of the action: nothing is posted, and `release()` says whether one
 * was attempted. Returns null when nothing needs holding (a sandbox, a harmless form, a field outside any form).
 */
export async function holdSubmit(pageUrl: string, target: Evaluable, name: string, testHost?: string): Promise<Held | null> {
  const orders = await purchaseGuard(pageUrl, target, "", true, testHost);
  if (!orders) return null;
  const installed = await target.evaluate(HOLD).catch(() => false);
  if (!installed) return null;
  return {
    async release() {
      const held = await target.evaluate(RELEASE).catch(() => 0);
      return held > 0 ? { name: orders.name || name, kind: orders.kind } : null;
    },
  };
}

type ReplayStep = { action: string; target?: { name?: string; text?: string; label?: string; url?: string; css?: string; testId?: string }; value?: string };
const cssWords = /place[-_ ]?order|confirm[-_ ]?order|submit[-_ ]?order|pay[-_ ]?now|buy[-_ ]?now|btn[-_ ]?pay|checkout[-_ ]?(?:btn|button|submit)|\bpay\b|purchase/i;

/**
 * A saved test about to replay on a real site: the first step that would place a real order, or "". A replay has no person
 * to ask, so it stops there as blocked. From the stored steps alone (no browser): a click on a control named like a purchase
 * (or one with an amount and a verb, or a css / test id that says so), Enter pressed on a checkout or payment address, or opening
 * an address that completes an order. `spec`: a hand-written script that replaces the generated one; its click and press lines
 * are read the same way. `testHost`: the host saved on the project's Test site switch.
 */
export function replayPurchaseStep(ir: { meta: { baseUrl: string }; steps: ReplayStep[] }, spec?: string, testHost?: string): string {
  const urls = [ir.meta.baseUrl, ...ir.steps.map(s => s.target?.url ?? "")].filter(Boolean);
  const real = urls.some(u => !isSandboxUrl(u) && !isTestSiteUrl(u, testHost));
  if (!real) return "";
  let here = ir.meta.baseUrl;
  for (const s of ir.steps) {
    const t = s.target ?? {};
    if (s.action === "navigate" && t.url) {
      here = t.url;
      if (!isSandboxUrl(t.url) && !isTestSiteUrl(t.url, testHost) && completesOrder(t.url)) return "Open " + t.url;
    }
    if (isSandboxUrl(here) || isTestSiteUrl(here, testHost)) continue;
    let path = "";
    try { path = new URL(here).pathname; } catch { /* no path */ }
    if (s.action === "click") {
      const named = [t.name, t.text, t.label].filter((x): x is string => !!x);
      const name = named.find(x => purchaseNamed(x) || subscribeMoney(x));
      if (name) return name;
      // Nothing to read but a css or test id: its own words, or a click on a checkout or payment address.
      if (!named.length) {
        const addr = [t.css, t.testId].filter((x): x is string => !!x).join(" ");
        if (cssWords.test(addr)) return addr.slice(0, 80);
        if (paymentPath(path)) return "an unnamed control on " + path;
      }
    }
    // Enter submits whatever form the field is in: on a checkout or payment address that is the order.
    if (s.action === "press" && /^enter$/i.test(s.value ?? "") && paymentPath(path)) return "Enter on " + path;
  }
  if (spec) {
    for (const line of spec.split("\n")) {
      if (!/\.(?:click|press|dispatchEvent|requestSubmit)\(/.test(line)) continue;
      const hit = line.match(/(["'`])((?:(?!\1).)+)\1/g)?.map(q => q.slice(1, -1)).find(x => purchaseNamed(x) || subscribeMoney(x));
      if (hit) return hit;
    }
  }
  return "";
}
