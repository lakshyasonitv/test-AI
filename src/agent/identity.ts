import type { ElementHandle, Locator, Page } from "playwright";

/**
 * A saved test cannot say "the third Add to cart". When several controls share one role and exact
 * name, this finds an address that is unique AND stable: the control's own test id or id, or the
 * nearest labelled container (a row, card or form that carries its own id/test id/class and a label
 * text that only it holds) followed by the control's role and name. Every candidate is checked on the
 * live page: it must resolve to exactly this element, so nothing is guessed. No position is ever
 * used. null means nothing unique and stable was found, and the caller keeps the replay gap.
 * Candidates are Playwright selector strings stored as the step's `css`, which the replay resolves with
 * `page.locator(css)` exactly as written here.
 */

type AncestorFacts = { tag: string; testAttr: string; testValue: string; id: string; classes: string[]; texts: string[] };
type Facts = { testAttr: string; testValue: string; id: string; nameAttr: string; tag: string; ancestors: AncestorFacts[] };

// A STRING, not a TS function: tsx's `__name` helper does not exist inside the page (TECH_DEBT.md TD-40).
const READ_FACTS = `(el) => {
  var gen = /\\d{4,}|^:|^(radix|headlessui|mui|react)-|^css-|^[a-z]{1,3}-[a-z0-9]{5,}$/i;
  var attrs = ["data-testid", "data-test-id", "data-test"];
  // An id or test id that ends in the element's own position among its siblings ("row-3" on the third row) is a list position in disguise.
  var posLike = function (e, v) {
    var m = /(\\d+)$/.exec(v);
    if (!m || !e.parentElement) return false;
    var n = Number(m[1]), kids = e.parentElement.children, all = -1, same = -1, k = 0;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] === e) { all = i; same = k; }
      if (kids[i].tagName === e.tagName) k++;
    }
    return n === all || n === all + 1 || n === same || n === same + 1;
  };
  var attrOf = function (e) { for (var i = 0; i < attrs.length; i++) { var v = e.getAttribute(attrs[i]); if (v && !posLike(e, v)) return [attrs[i], v]; } return ["", ""]; };
  var stableId = function (e) { var id = e.getAttribute("id") || ""; return /^[A-Za-z][\\w-]{0,60}$/.test(id) && !gen.test(id) && !posLike(e, id) ? id : ""; };
  // A CSS-module or styled-components class carries a build hash ("Card_title__x7Ab9", "sc-bdVaJa"): it changes with the next build.
  var hashed = function (c) {
    if (/^(sc|jss|css|emotion|styled)[-_]/i.test(c)) return true;
    var m = /[_-]([A-Za-z0-9]{5,8})$/.exec(c);
    if (m && (/\\d/.test(m[1]) || (/[a-z]/.test(m[1]) && /[A-Z]/.test(m[1])))) return true;
    return /^(?=.*\\d)(?=.*[A-Za-z])[A-Za-z0-9]{6,}$/.test(c);
  };
  var numberLike = /^[^A-Za-z]*$/;
  // The item's name: its heading (or an element that says it is a name or title) first. A badge ("New", "Sale") is never a label.
  var textsIn = function (root) {
    var heads = [], rest = [];
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length && heads.length + rest.length < 12; i++) {
      var e = all[i];
      if (e === el || el.contains(e) || e.contains(el) || e.children.length > 0) continue;
      var t = (e.textContent || "").replace(/\\s+/g, " ").trim();
      if (t.length < 4 || t.length > 60 || numberLike.test(t) || (t.match(/[A-Za-z]/g) || []).length < 4) continue;
      var named = /^h[1-6]$/i.test(e.tagName) || e.getAttribute("role") === "heading" || /(^|[-_ ])(name|title|heading)([-_ ]|$)/i.test((e.getAttribute("class") || "") + " " + (e.getAttribute("data-test") || e.getAttribute("data-testid") || ""));
      var list = named ? heads : rest;
      if (list.indexOf(t) < 0) list.push(t);
    }
    return heads.length ? heads.slice(0, 4) : rest.slice(0, 4);
  };
  var own = attrOf(el);
  var ancestors = [];
  var cur = el.parentElement;
  for (var d = 0; d < 8 && cur && cur !== document.body && cur !== document.documentElement; d++, cur = cur.parentElement) {
    var a = attrOf(cur);
    var cls = (cur.getAttribute("class") || "").split(/\\s+/).filter(function (c) { return /^[A-Za-z][\\w-]{1,40}$/.test(c) && !gen.test(c) && !hashed(c); }).slice(0, 3);
    ancestors.push({ tag: cur.tagName.toLowerCase(), testAttr: a[0], testValue: a[1], id: stableId(cur), classes: cls, texts: textsIn(cur) });
  }
  return { testAttr: own[0], testValue: own[1], id: stableId(el), nameAttr: el.getAttribute("name") || "", tag: el.tagName.toLowerCase(), ancestors: ancestors };
}`;

const readFacts = new Function("el", "return (" + READ_FACTS + ")(el);") as (el: Element) => Facts;

const ONE_VISIBLE = " >> visible=true";
const attrSel = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`;

/** The selector strings to try, nearest container first, a container's own id or test id before its class, its bare tag last. `leaf` names the control inside the container. */
export function identityCandidates(facts: Facts, leaf: string, ownAddress = true): string[] {
  const out: string[] = [];
  // `visible=true` ends every address: on replay it must match exactly one VISIBLE element (the resolver is strict about it).
  if (ownAddress) {
    if (facts.testAttr && facts.testValue) out.push(attrSel(facts.testAttr, facts.testValue) + ONE_VISIBLE);
    if (facts.id) out.push(attrSel("id", facts.id) + ONE_VISIBLE);
    if (facts.nameAttr && /^[\w.\-[\]]{1,80}$/.test(facts.nameAttr)) out.push(`${facts.tag}${attrSel("name", facts.nameAttr)}${ONE_VISIBLE}`);
  }
  // Own addresses only identify the control itself; they say nothing for a leaf looked up by its text.
  for (const a of facts.ancestors) {
    const anchors: string[] = [];
    if (a.testAttr && a.testValue) anchors.push(attrSel(a.testAttr, a.testValue));
    if (a.id) anchors.push(attrSel("id", a.id));
    anchors.push(...a.classes.map(c => `${a.tag}.${CSS_ESCAPE(c)}`), a.tag);
    for (const anchor of anchors) {
      out.push(anchor + leaf);
      // :text-is is the exact (whole-text) match; :has-text would match any card that merely contains the words.
      for (const text of a.texts) out.push(`${anchor}:has(:text-is(${JSON.stringify(text)}))${leaf}`);
    }
  }
  return [...new Set(out)];
}

const CSS_ESCAPE = (c: string) => c.replace(/[^\w-]/g, ch => "\\" + ch);

const maxTried = 80;

/** Whether `candidate` resolves to exactly the element behind `target` on the live page. */
async function resolvesToOnly(page: Page, candidate: string, handle: ElementHandle<Node>): Promise<boolean> {
  try {
    const found = page.locator(candidate);
    if (await found.count() !== 1) return false;
    const h = await found.elementHandle({ timeout: 1000 });
    if (!h) return false;
    const same = await h.evaluate((a, b) => a === b, handle).catch(() => false);
    await h.dispose().catch(() => {});
    return same;
  } catch { return false; }
}

/** Address of a control with this exact role and name that shares both with others: see the file comment. */
export async function stableIdentity(page: Page, target: Locator, role: string, name: string): Promise<string | null> {
  const handle = await target.elementHandle({ timeout: 2000 }).catch(() => null);
  if (!handle) return null;
  try { return await stableIdentityOf(page, handle, role, name); } finally { await handle.dispose().catch(() => {}); }
}

/** The same, for an element already in hand (the person's click). */
export function stableIdentityOf(page: Page, handle: ElementHandle, role: string, name: string): Promise<string | null> {
  return findIdentity(page, handle, ` >> internal:role=${role}[name=${JSON.stringify(name)}s]${ONE_VISIBLE}`, true);
}

/** Address of a role-less element by its exact visible text (a custom dropdown's control or option), found inside a labelled container. */
export async function stableTextIdentity(page: Page, handle: ElementHandle, text: string): Promise<string | null> {
  return findIdentity(page, handle, ` >> internal:text=${JSON.stringify(text)}s${ONE_VISIBLE}`, false);
}

/** `bare` is the leaf on its own (no container), tried after the control's own addresses and before the containers. */
async function findIdentity(page: Page, handle: ElementHandle, leaf: string, ownAddress: boolean, bare?: string): Promise<string | null> {
  const facts = await handle.evaluate(readFacts).catch(() => null) as Facts | null;
  if (!facts) return null;
  let tried = 0;
  for (const candidate of [...identityCandidates({ ...facts, ancestors: [] }, leaf, ownAddress), ...(bare ? [bare] : []), ...identityCandidates(facts, leaf, false)]) {
    if (++tried > maxTried) break;
    if (await resolvesToOnly(page, candidate, handle)) return candidate;
  }
  return null;
}

const regexEscape = (t: string) => t.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

// One source for what may change between runs: a currency amount (with its digits, separators, decimals) or a bracketed count "(3)". Every other digit stays exact ("iPhone 15" is not "iPhone 14").
const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;
const PRICE = String.raw`(?:(?:[$€£¥₹]|Rs\.?|INR|USD)\s?${NUM}|${NUM}\s?(?:INR|USD|Rs\b)|\(\d+\))`;
const hasAmount = (name: string) => new RegExp(PRICE).test(name);

/** The name as a pattern: each amount or count matches any amount or count, the words stay exact. */
const priceFreePattern = (name: string) =>
  "/^" + name.split(new RegExp("(" + PRICE + ")")).map((part, i) => i % 2 ? PRICE : regexEscape(part)).join("") + "$/";

/** Address of a control whose name holds a price or count, one that survives the price changing. null: nothing unique was found. */
export async function priceFreeIdentity(page: Page, target: Locator, role: string, name: string): Promise<string | null> {
  const handle = await target.elementHandle({ timeout: 2000 }).catch(() => null);
  if (!handle) return null;
  const bare = `internal:role=${role}[name=${priceFreePattern(name)}]${ONE_VISIBLE}`;
  try { return await findIdentity(page, handle, " >> " + bare, true, bare); } finally { await handle.dispose().catch(() => {}); }
}

// A STRING (TD-40). How many labels name the field, and the one nearest before it (its own words, nested fields and labels left out).
const LABEL_FACTS = new Function("el", `
  var n = el.labels ? el.labels.length : 0;
  var ids = (el.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean).length;
  var near = null;
  for (var i = 0; i < n; i++) { if (el.labels[i].compareDocumentPosition(el) & 4) near = el.labels[i]; }
  near = near || (n ? el.labels[0] : null);
  var text = "";
  if (near) {
    var c = near.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll("input, select, textarea, button, label"), function (x) { x.remove(); });
    text = (c.textContent || "").replace(/\\s+/g, " ").trim();
  }
  return { joined: n + ids > 1 && !el.getAttribute("aria-label"), text: text };
`) as (el: Element) => { joined: boolean; text: string };

const FIELD_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton", "checkbox", "radio"]);

/**
 * A field several labels name has an accessible name that joins them ("Total: 720 Name:"), and the extra text changes. The step then
 * carries an address that does not depend on it: the field's own id, test id or name attribute, else its nearest label as a substring
 * role match (non-exact on purpose: the joined name still contains it). Each candidate is checked to resolve to exactly this field.
 * KNOWN LIMIT: the label candidate is a substring (`i`) match, unique when recorded but it breaks strictly if a longer name containing it
 * ("First Name:") appears later on the page. The exact flag (`s`, supported by the pinned Playwright 1.49) cannot be used here: the
 * field's accessible name IS the joined text, so an exact "Name:" matches nothing (pinned by tests/exploreFieldNameFixes.test.ts).
 * Also pre-existing: identityCandidates does not filter generated name attributes. Prefer the id/test id/name candidates, which come first.
 * Same `css` slot and ` >> visible=true` ending as every identity here, so resolveCode and the replay take it as written. null: none unique.
 */
export async function multiLabelIdentity(page: Page, target: Locator, role: string): Promise<string | null> {
  if (!FIELD_ROLES.has(role)) return null;
  const handle = await target.elementHandle({ timeout: 2000 }).catch(() => null);
  if (!handle) return null;
  try {
    const label = await handle.evaluate(LABEL_FACTS).catch(() => null);
    if (!label?.joined) return null;
    const facts = await handle.evaluate(readFacts).catch(() => null) as Facts | null;
    const candidates = facts ? identityCandidates({ ...facts, ancestors: [] }, "", true) : [];
    if (label.text) candidates.push(`internal:role=${role}[name=${JSON.stringify(label.text)}i]${ONE_VISIBLE}`);
    for (const c of candidates) if (await resolvesToOnly(page, c, handle)) return c;
    return null;
  } finally { await handle.dispose().catch(() => {}); }
}

/** What the loop saves with a control's step: a price-free address when the name holds an amount, else a stable one when several controls share the name. */
export async function controlIdentity(page: Page, target: Locator, role: string, name: string, total: number): Promise<{ role: string; name: string; css: string | null } | undefined> {
  const joined = await multiLabelIdentity(page, target, role);
  if (joined) return { role, name, css: joined };
  const priced = hasAmount(name) ? await priceFreeIdentity(page, target, role, name) : null;
  if (priced) return { role, name, css: priced };
  return total > 1 ? { role, name, css: await stableIdentity(page, target, role, name) } : undefined;
}
