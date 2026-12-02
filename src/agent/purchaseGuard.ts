/**
 * The purchase guard: the agent never performs a real-money or irreversible commercial action by itself, on any
 * site. Placing or confirming an order, paying, buying, subscribing, donating, booking with payment, anything that
 * charges a card or wallet. It is checked in code, from the page's own DOM, never from model output, and it runs
 * before EVERY way the agent can act (loop.ts click/submit/search+Enter, pick, navigate, the demo store loop) and
 * before a saved test replays (replay.ts).
 *
 * A trigger is structural first, words second:
 *  (a) a control whose own name is a purchase phrase (English or Hindi), whole words;
 *  (b) a control whose name holds a currency amount together with an action verb ("Confirm order · ₹336");
 *  (c) a form with payment fields (autocomplete cc-*) or a payment-provider iframe, when the click would submit it;
 *  (d) a click that would submit a form on a page whose URL path says checkout, payment or pay.
 *
 * Exempt: the sandbox allowlist below (and Salesforce scratch / sandbox / Developer Edition orgs, which keep their own D-88 rules).
 * A per-project "this site is a test shop" switch is a later item (TECH_DEBT TD-purchase-switch); nothing else is exempt.
 */

/** The question the person sees. The options are the same ones a stuck run offers. */
export const purchaseQuestion = (name: string) =>
  "This button would place a real order or payment: '" + name + "'. Testbench never does this by itself. Take control if you want to do it yourself, or stop the run here.";
export const PURCHASE_OPTIONS = ["Take control", "Stop the run"];
/** The reason on the Inconclusive verdict when the person stops. */
export const PURCHASE_STOP_REASON = "Stopped before a real order";
/** What a replay is blocked by. */
export const REPLAY_BLOCKED_REASON = "real order step needs a person";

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

/** A page address that is a sandbox. No page yet (about:blank), in-process fixtures (data:, blob:, file:) are sandboxes too. */
export function isSandboxUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === "about:" || u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "file:") return true;
    return isSandboxHost(u.hostname);
  } catch { return false; }
}

const edge = (body: string) => new RegExp("(?<![\\p{L}\\p{M}\\p{N}])(?:" + body + ")(?![\\p{L}\\p{M}\\p{N}])", "iu");
/** Purchase phrases, whole words, case-insensitive. Longer phrases first only for readability: any of them alone triggers. */
const purchaseWords = edge([
  "place\\s+order", "confirm\\s+order", "complete\\s+order", "submit\\s+order", "pay", "pay\\s+now", "buy", "buy\\s+now",
  "checkout\\s+and\\s+pay", "complete\\s+purchase", "subscribe", "donate", "book\\s+now",
  "ऑर्डर\\s+करें", "ऑर्डर\\s+कन्फर्म", "भुगतान\\s+करें", "अभी\\s+खरीदें",
].join("|"));
const amount = /(?:₹|\$|€|£|\bRs\.?\s?)\s*\d|\d\s*(?:₹|€|£|\bRs\b)/iu;
const actionVerb = edge("confirm|place|order|pay|buy|purchase|complete|submit|proceed|book|subscribe|donate|checkout|ऑर्डर|भुगतान|खरीदें|खरीद");
const tidy = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();

/** Words only: a name that is a purchase phrase, or a currency amount with an action verb. Applied to the page's own control names. */
export function purchaseNamed(text: string): boolean {
  const t = tidy(text);
  if (!t) return false;
  if (purchaseWords.test(t)) return true;
  // "Checkout" alone goes to the checkout page and spends nothing; an amount makes it the final button.
  return amount.test(t) && actionVerb.test(t) && !/^\s*(?:add|view|remove)\b/i.test(t);
}

/** A URL path that says checkout / payment / pay (a whole segment or part of a dashed one). */
export const paymentPath = (pathname: string) => /(?:^|[\/._-])(?:checkout|payments?|pay)(?:$|[\/._-])/i.test(pathname);

/** A URL that would complete an order if the browser simply opened it (a GET to a success, pay or place-order address). */
export function completesOrder(url: string): boolean {
  let path: string;
  try { path = decodeURIComponent(new URL(url).pathname); } catch { return false; }
  const t = path.toLowerCase().split(/[\/._\-\s+]+/).filter(Boolean);
  const has = (...w: string[]) => w.some(x => t.includes(x));
  const next = (a: string[], b: string[]) => t.some((x, i) => a.includes(x) && b.includes(t[i + 1] ?? ""));
  return has("pay", "payment", "payments", "purchase", "buy", "subscribe", "donate")
    || next(["place", "confirm", "complete", "submit", "finalize", "finalise"], ["order", "purchase", "payment"])
    || next(["order"], ["place", "confirm", "complete", "submit"])
    || next(["checkout"], ["complete", "confirm", "pay", "submit", "success", "done"]);
}

/**
 * Runs in the page (a string: tsx's __name helper does not exist there). `el` is the control that would be clicked, or the
 * field Enter is pressed in. Returns what the page's own DOM says: the texts of the controls that would act, whether that
 * submits a form, and whether the form (or page) holds payment fields or a payment-provider iframe.
 */
const FACTS = new Function("el", "enter", `
  var texts = function (e) {
    var t = [e.innerText, e.textContent, e.getAttribute("aria-label"), e.getAttribute("value"), e.getAttribute("title"), e.getAttribute("alt")];
    var imgs = e.querySelectorAll ? e.querySelectorAll("img[alt]") : [];
    for (var i = 0; i < imgs.length; i++) t.push(imgs[i].getAttribute("alt"));
    var ids = (e.getAttribute("aria-labelledby") || "").split(/\\s+/);
    for (var j = 0; j < ids.length; j++) { var l = ids[j] && document.getElementById(ids[j]); if (l) t.push(l.textContent); }
    return t.filter(Boolean).map(function (s) { return String(s).replace(/\\s+/g, " ").trim().slice(0, 200); });
  };
  var form = el.form || (el.closest ? el.closest("form") : null);
  var tag = el.tagName, type = (el.type || "").toLowerCase();
  var submits = enter ? !!form : (!!el.form && (tag === "BUTTON" ? type === "submit" : tag === "INPUT" && (type === "submit" || type === "image")));
  var names = [];
  if (enter && form) {
    var bs = form.querySelectorAll('button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]');
    for (var b = 0; b < bs.length; b++) names = names.concat(texts(bs[b]));
  } else names = texts(el);
  var scope = form || (el.closest ? el.closest('dialog, [role="dialog"], [aria-modal="true"]') : null);
  var pay = 'input[autocomplete^="cc-"], input[autocomplete="cc-number"], iframe[src*="stripe"], iframe[src*="razorpay"], iframe[src*="paypal"], iframe[src*="paytm"], iframe[src*="phonepe"], iframe[src*="adyen"], iframe[name^="__privateStripeFrame"]';
  var fields = !!(scope && scope.querySelector(pay)) || (submits && !!document.querySelector('iframe[src*="stripe"], iframe[src*="razorpay"], iframe[src*="paypal"], iframe[src*="paytm"], iframe[src*="phonepe"], iframe[src*="adyen"], iframe[name^="__privateStripeFrame"]'));
  return { names: names, submits: submits, payment: fields };
`) as (el: Element, enter: boolean) => { names: string[]; submits: boolean; payment: boolean };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Evaluable = { evaluate(fn: any, arg?: any): Promise<any> };

/**
 * Whether acting on this control would be a real purchase: the name to show the person, or "" when it may go ahead.
 * `name` is the accessible name the loop resolved; the control's own DOM texts are checked too. `enter`: the action is
 * pressing Enter in a field (it submits the form the field is in).
 */
export async function purchaseGuard(pageUrl: string, target: Evaluable | null, name: string, enter = false): Promise<string> {
  if (isSandboxUrl(pageUrl)) return "";
  if (!enter && purchaseNamed(name)) return name;
  let facts: { names: string[]; submits: boolean; payment: boolean } | null = null;
  if (target) {
    try { facts = await target.evaluate(FACTS, enter); } catch { facts = null; }
  }
  if (facts) {
    const hit = facts.names.find(purchaseNamed);
    if (hit) return enter ? hit : name || hit;
    let path = "";
    try { path = new URL(pageUrl).pathname; } catch { /* no path */ }
    if (facts.submits && (facts.payment || paymentPath(path))) return name || facts.names[0] || "Submit";
  }
  return "";
}

type ReplayStep = { action: string; target?: { name?: string; text?: string; label?: string; url?: string }; value?: string };

/**
 * A saved test about to replay on a real site: the first step that would place a real order, or "". A replay has no person
 * to ask, so it stops there as blocked. From the stored steps alone (no browser): a click on a control named like a purchase
 * (or one with an amount and a verb), Enter pressed, or opening an address that completes an order. `spec`: a hand-written
 * script that replaces the generated one; its click lines are read the same way.
 */
export function replayPurchaseStep(ir: { meta: { baseUrl: string }; steps: ReplayStep[] }, spec?: string): string {
  const urls = [ir.meta.baseUrl, ...ir.steps.map(s => s.target?.url ?? "")].filter(Boolean);
  const real = urls.some(u => !isSandboxUrl(u));
  if (!real) return "";
  // A step that opens a sandbox address is not a purchase on a real site: only addresses that are not sandboxes count.
  for (const s of ir.steps) {
    const t = s.target ?? {};
    if (s.action === "navigate" && t.url && !isSandboxUrl(t.url) && completesOrder(t.url)) return "Open " + t.url;
    if (s.action === "click") {
      const name = [t.name, t.text, t.label].find(x => x && purchaseNamed(x));
      if (name) return name;
    }
  }
  if (spec) {
    for (const line of spec.split("\n")) {
      if (!/\.(?:click|press|dispatchEvent|requestSubmit)\(/.test(line)) continue;
      const hit = line.match(/(["'`])((?:(?!\1).)+)\1/g)?.map(q => q.slice(1, -1)).find(purchaseNamed);
      if (hit) return hit;
    }
  }
  return "";
}
