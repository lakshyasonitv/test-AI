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
  var attrOf = function (e) { for (var i = 0; i < attrs.length; i++) { var v = e.getAttribute(attrs[i]); if (v) return [attrs[i], v]; } return ["", ""]; };
  var stableId = function (e) { var id = e.getAttribute("id") || ""; return /^[A-Za-z][\\w-]{0,60}$/.test(id) && !gen.test(id) ? id : ""; };
  var numberLike = /^[^A-Za-z]*$/;
  var textsIn = function (root) {
    var out = [];
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length && out.length < 6; i++) {
      var e = all[i];
      if (e === el || el.contains(e) || e.contains(el) || e.children.length > 0) continue;
      var t = (e.textContent || "").replace(/\\s+/g, " ").trim();
      if (t.length < 3 || t.length > 60 || numberLike.test(t) || (t.match(/[A-Za-z]/g) || []).length < 3) continue;
      if (out.indexOf(t) < 0) out.push(t);
    }
    return out;
  };
  var own = attrOf(el);
  var ancestors = [];
  var cur = el.parentElement;
  for (var d = 0; d < 8 && cur && cur !== document.body && cur !== document.documentElement; d++, cur = cur.parentElement) {
    var a = attrOf(cur);
    var cls = (cur.getAttribute("class") || "").split(/\\s+/).filter(function (c) { return /^[A-Za-z][\\w-]{1,40}$/.test(c) && !gen.test(c); }).slice(0, 3);
    ancestors.push({ tag: cur.tagName.toLowerCase(), testAttr: a[0], testValue: a[1], id: stableId(cur), classes: cls, texts: textsIn(cur) });
  }
  return { testAttr: own[0], testValue: own[1], id: stableId(el), nameAttr: el.getAttribute("name") || "", tag: el.tagName.toLowerCase(), ancestors: ancestors };
}`;

const readFacts = new Function("el", "return (" + READ_FACTS + ")(el);") as (el: Element) => Facts;

const attrSel = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`;

/** The selector strings to try, nearest container first, a container's own id or test id before its class, its bare tag last. `leaf` names the control inside the container. */
export function identityCandidates(facts: Facts, leaf: string): string[] {
  const out: string[] = [];
  if (facts.testAttr && facts.testValue) out.push(attrSel(facts.testAttr, facts.testValue));
  if (facts.id) out.push(attrSel("id", facts.id));
  if (facts.nameAttr && /^[\w.\-[\]]{1,80}$/.test(facts.nameAttr)) out.push(`${facts.tag}${attrSel("name", facts.nameAttr)}`);
  // Own addresses only identify the control itself; they say nothing for a leaf looked up by its text.
  for (const a of facts.ancestors) {
    const anchors: string[] = [];
    if (a.testAttr && a.testValue) anchors.push(attrSel(a.testAttr, a.testValue));
    if (a.id) anchors.push(attrSel("id", a.id));
    anchors.push(...a.classes.map(c => `${a.tag}.${CSS_ESCAPE(c)}`), a.tag);
    for (const anchor of anchors) {
      out.push(anchor + leaf);
      for (const text of a.texts) out.push(`${anchor}:has-text(${JSON.stringify(text)})${leaf}`);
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
  try { return await findIdentity(page, handle, ` >> internal:role=${role}[name=${JSON.stringify(name)}s]`, true); } finally { await handle.dispose().catch(() => {}); }
}

/** Address of a role-less element by its exact visible text (a custom dropdown's control or option), found inside a labelled container. */
export async function stableTextIdentity(page: Page, handle: ElementHandle, text: string): Promise<string | null> {
  return findIdentity(page, handle, ` >> internal:text=${JSON.stringify(text)}s >> visible=true`, false);
}

async function findIdentity(page: Page, handle: ElementHandle, leaf: string, ownAddress: boolean): Promise<string | null> {
  const facts = await handle.evaluate(readFacts).catch(() => null) as Facts | null;
  if (!facts) return null;
  let tried = 0;
  for (const candidate of identityCandidates(facts, leaf)) {
    // The element's own id or test id is only an address when the caller is naming a control, not a text leaf.
    if (!ownAddress && !candidate.includes(" >> ")) continue;
    if (++tried > maxTried) break;
    if (await resolvesToOnly(page, candidate, handle)) return candidate;
  }
  return null;
}
