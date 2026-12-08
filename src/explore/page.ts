/** The browser half of explore: what the page shows (facts), a tree with references, a text search, a masked screenshot. No site-specific rule. */
import type { Page } from "playwright";
import { QUIET_REGIONS, screenSignals } from "../agent/guards.js";
import type { ControlFact, ScreenFacts } from "./map.js";

export type Facts = ScreenFacts & {
  /** Digits shown in the header and navigation (a cart badge): a change after a click marks a setup action. */
  counts: string;
  controls: (ControlFact & { nth?: number })[];
};

/**
 * Read in the page, as a STRING (tsx's __name helper does not exist there, see guards.ts). route = origin + path with digit runs
 * written "%23" (a literal "#" would be read as a fragment by `new URL`), no query, and a hash only when it starts "#/".
 * `chrome` is a header, navigation or footer; a form is the nearest form or section that holds a field.
 */
export const SCREEN_FACTS = new Function("quiet", `
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  var text = function (e) { return (e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var origin = location.origin;
  var norm = function (u) {
    try {
      var x = new URL(u, location.href);
      if (x.origin !== origin) return "";
      return origin + x.pathname.replace(/\\d+/g, "%23") + (x.hash.indexOf("#/") === 0 ? x.hash.replace(/\\d+/g, "%23") : "");
    } catch (e) { return ""; }
  };
  var CHROME = "header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]";
  var inChrome = function (e) { return !!e.closest(CHROME); };
  var FIELD = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]),select,textarea";
  var nameOf = function (e) {
    return e.getAttribute("aria-label") || (e.labels && e.labels[0] ? text(e.labels[0]) : "") || e.getAttribute("placeholder") || e.getAttribute("name") || e.id || "";
  };
  var holdsField = function (e) { return Array.prototype.some.call(e.querySelectorAll(FIELD), function (f) { return shown(f) && !inChrome(f); }); };
  var groups = [];
  var DIALOG = 'dialog, [role=dialog], [aria-modal="true"]';
  var groupOf = function (e) {
    if (inChrome(e) || e.closest(DIALOG)) return "";
    for (var a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      if (/^(form|section)$/i.test(a.tagName) && holdsField(a)) {
        var i = groups.indexOf(a); if (i < 0) { groups.push(a); i = groups.length - 1; }
        return a.id || (a.tagName.toLowerCase() + i);
      }
    }
    return "";
  };
  var regionOf = function (e) {
    if (e.closest('dialog, [role=dialog], [aria-modal="true"]')) return "dialog";
    if (e.closest("[role=menu]")) return "menu";
    return inChrome(e) ? "chrome" : "main";
  };
  var roleOf = function (e) {
    var r = e.getAttribute("role"), t = e.tagName.toLowerCase();
    if (r) return r;
    if (t === "a") return e.hasAttribute("href") ? "link" : "";
    if (t === "button") return "button";
    if (t === "input" && /^(submit|button|image|reset)$/i.test(e.type)) return "button";
    return "";
  };
  var ROLES = { button: 1, link: 1, tab: 1, menuitem: 1 };
  var modal = Array.prototype.filter.call(document.querySelectorAll('dialog:modal, [aria-modal="true"]'), shown)[0];
  var dh = modal ? modal.querySelector("h1,h2,h3,[role=heading]") : null;
  var opener = Array.prototype.filter.call(document.querySelectorAll('[aria-expanded="true"][aria-haspopup], [aria-expanded="true"][aria-controls]'), shown)[0];
  var tab = Array.prototype.filter.call(document.querySelectorAll('[role=tab][aria-selected="true"]'), shown)[0];
  var outside = function (e) { return shown(e) && !e.closest('[role=tabpanel], dialog, [role=dialog], [aria-modal="true"], [role=menu]'); };
  var headsOf = function (sel, calm) {
    return Array.prototype.filter.call(document.querySelectorAll(sel), function (e) { return outside(e) && !(calm && e.closest(quiet)); }).map(text).filter(Boolean);
  };
  // A heading is never empty: the h1 and h2 outside quiet regions; else the same ignoring them; else the step indicator; else any heading; else the page title.
  var heads = headsOf("h1,h2", true);
  if (!heads.length) heads = headsOf("h1,h2", false);
  if (!heads.length) heads = Array.prototype.filter.call(document.querySelectorAll('[aria-current="step"], [role=tab][aria-selected="true"] , legend'), outside).slice(0, 1).map(text).filter(Boolean);
  if (!heads.length) heads = headsOf("h3", false).slice(0, 1);
  if (!heads.length) heads = [document.title || "page"];
  var fields = Array.prototype.filter.call(document.querySelectorAll(FIELD), function (e) { return shown(e) && !inChrome(e) && !e.closest(DIALOG); }).map(function (e) {
    var t = e.tagName.toLowerCase(), ty = (e.type || "").toLowerCase();
    var role = t === "select" ? "combobox" : ty === "checkbox" ? "checkbox" : ty === "radio" ? "radio" : ty === "number" ? "spinbutton" : ty === "search" ? "searchbox" : "textbox";
    var f = { role: role, name: nameOf(e).slice(0, 120), required: !!e.required || e.getAttribute("aria-required") === "true",
      filled: ty === "checkbox" || ty === "radio" ? !!e.checked : !!e.value, secret: ty === "password" || e.__tbSecret === true };
    if (t === "select") f.options = Array.prototype.map.call(e.options, function (o) { return (o.label || o.textContent || "").trim(); }).slice(0, 20);
    return f;
  });
  var seen = {};
  var controls = [];
  Array.prototype.forEach.call(document.querySelectorAll("a[href], button, [role=button], [role=tab], [role=menuitem], [role=link], input[type=submit], input[type=button]"), function (e) {
    var role = roleOf(e);
    if (!ROLES[role] || !shown(e)) return;
    var name = (e.getAttribute("aria-label") || text(e) || e.value || e.getAttribute("title") || "").slice(0, 120);
    if (!name) return;
    var c = { role: role, name: name, region: regionOf(e) };
    if (role === "link") { var h = norm(e.href); if (h) c.href = h; }
    var g = groupOf(e); if (g) c.group = g;
    if (e.hasAttribute("aria-expanded") || e.hasAttribute("aria-haspopup")) c.expands = true;
    var k = role + "|" + name;
    seen[k] = (seen[k] || 0) + 1;
    if (seen[k] > 1) return;
    c.dups = Array.prototype.filter.call(document.querySelectorAll("a[href], button, [role=button], [role=tab], [role=menuitem], [role=link]"), function (x) {
      return shown(x) && roleOf(x) === role && (x.getAttribute("aria-label") || text(x) || x.value || "").slice(0, 120) === name;
    }).length;
    controls.push(c);
  });
  // The shape of the main content: block element kinds in order (repeats collapsed, capped), and the texts of its term and column labels.
  var root = document.querySelector("main, [role=main]") || document.body;
  var inMain = function (e) { return shown(e) && !inChrome(e) && !e.closest(DIALOG); };
  var shape = [];
  Array.prototype.forEach.call(root.querySelectorAll("h1,h2,h3,h4,h5,h6,p,dl,table,ul,ol,form,img,figure,article,section"), function (e) {
    var k = e.tagName.toLowerCase();
    if (inMain(e) && shape[shape.length - 1] !== k && shape.length < 40) shape.push(k);
  });
  var labels = Array.prototype.filter.call(root.querySelectorAll("dt, th"), inMain).map(function (e) { return text(e).slice(0, 60); }).filter(Boolean).slice(0, 40);
  var counts = Array.prototype.map.call(document.querySelectorAll("header a, header button, nav a, nav button"), function (e) {
    return (((e.getAttribute("aria-label") || "") + " " + text(e)).match(/\\d+/g) || []).join(",");
  }).join("|");
  return {
    url: location.href, route: norm(location.href) || location.origin, heads: heads,
    dialog: dh ? text(dh) : modal ? "dialog" : "", menu: opener ? (opener.getAttribute("aria-label") || text(opener)) : "", tab: tab ? text(tab) : "",
    fields: fields, controls: controls, counts: counts, shape: shape.join(","), labels: labels,
    signInWall: Array.prototype.some.call(document.querySelectorAll("input[type=password]"), shown),
    status: (function () { try { return performance.getEntriesByType("navigation")[0].responseStatus || 0; } catch (e) { return 0; } })()
  };
`) as (quiet: string) => Omit<Facts, "errors">;

/** A page whose run is following a link that opened a new tab: set (before any await) by the session, resolved when the run's own page has been moved on. */
export const newTabWaits = new WeakMap<Page, Promise<unknown>>();

/** Facts, with the visible validation messages. A page that is mid-navigation reads as empty. */
export async function readFacts(page: Page): Promise<Facts> {
  const wait = newTabWaits.get(page);
  if (wait) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([wait, new Promise((r) => { timer = setTimeout(r, 10_000); })]);
    clearTimeout(timer);
  }
  for (let i = 0; i < 3; i++) {
    try {
      const f = await page.evaluate(SCREEN_FACTS, QUIET_REGIONS);
      // A control that shares its role and name with others needs nth; only the first is listed, so the caller counts from 1.
      const controls = f.controls.map((c) => { const { dups, ...rest } = c as typeof c & { dups?: number }; return dups && dups > 1 ? { ...rest, nth: 1 } : rest; });
      return { ...f, controls, errors: (await screenSignals(page)).errors };
    } catch { await page.waitForTimeout(300); }
  }
  return { url: page.url(), route: page.url(), heads: [], dialog: "", menu: "", tab: "", fields: [], controls: [], errors: [], signInWall: false, counts: "" };
}

const INTERACTIVE = new Set(["button", "link", "tab", "menuitem", "option", "textbox", "combobox", "searchbox", "spinbutton", "checkbox", "radio"]);
export type Ref = { role: string; name: string; nth?: number };

/** The loop's own aria snapshot with `[eN]` in front of every control, and the table that turns a reference back into role, name and nth. */
export function annotate(snapshot: string): { tree: string; refs: Map<string, Ref> } {
  const refs = new Map<string, Ref>();
  const count = new Map<string, number>();
  const all = new Map<string, number>();
  const lines = snapshot.split("\n");
  const parsed = lines.map((line) => {
    const m = /^(\s*- )([a-z]+) "((?:[^"\\]|\\.)*)"(.*)$/.exec(line);
    if (!m || !INTERACTIVE.has(m[2])) return null;
    let name = m[3];
    try { name = JSON.parse('"' + m[3] + '"'); } catch { /* keep as written */ }
    const key = m[2] + "|" + name;
    all.set(key, (all.get(key) ?? 0) + 1);
    return { m, role: m[2], name, key };
  });
  let n = 0;
  const out = lines.map((line, i) => {
    const p = parsed[i];
    if (!p) return line;
    const nth = (count.set(p.key, (count.get(p.key) ?? 0) + 1), count.get(p.key)!);
    const id = "e" + ++n;
    refs.set(id, { role: p.role, name: p.name, ...(all.get(p.key)! > 1 ? { nth } : {}) });
    return p.m[1] + "[" + id + "] " + p.m[2] + ' "' + p.m[3] + '"' + p.m[4];
  });
  return { tree: out.join("\n"), refs };
}

const FIND = new Function("needle", `
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  var text = function (e) { return (e.textContent || "").replace(/\\s+/g, " ").trim(); };
  var n = needle.toLowerCase(), out = [], seen = {};
  var roleOf = function (e) {
    var r = e.getAttribute("role"), t = e.tagName.toLowerCase(), ty = (e.type || "").toLowerCase();
    if (r) return r;
    if (t === "input") return ty === "checkbox" ? "checkbox" : ty === "radio" ? "radio" : /^(submit|button|image|reset)$/.test(ty) ? "button" : ty === "number" ? "spinbutton" : ty === "search" ? "searchbox" : "textbox";
    return t === "a" ? "link" : t === "button" ? "button" : /^h[1-6]$/.test(t) ? "heading" : t === "select" ? "combobox" : t === "textarea" ? "textbox" : "text";
  };
  var nameOf = function (e) {
    var t = e.tagName.toLowerCase();
    var own = e.getAttribute("aria-label") || (t === "input" && /^(submit|button|image|reset)$/i.test(e.type) ? e.value : "") || (e.labels && e.labels[0] ? text(e.labels[0]) : "") || (t === "input" || t === "textarea" ? e.getAttribute("placeholder") || "" : "");
    return (own || text(e)).slice(0, 160);
  };
  var list = document.querySelectorAll("a,button,[role],input:not([type=hidden]),select,textarea,h1,h2,h3,h4,p,li,td,th,span");
  var hits = [], meta = new Map(), used = new Set();
  var IN = { button: 1, link: 1, tab: 1, menuitem: 1, option: 1, textbox: 1, combobox: 1, searchbox: 1, spinbutton: 1, checkbox: 1, radio: 1 };
  for (var i = 0; i < list.length; i++) {
    var e = list[i];
    if (!shown(e)) continue;
    var name = nameOf(e);
    if (!name) continue;
    var role = roleOf(e), k = role + "|" + name;
    seen[k] = (seen[k] || 0) + 1;
    meta.set(e, { role: role, name: name, nth: seen[k], key: k });
    if (name.toLowerCase().indexOf(n) < 0) continue;
    if (Array.prototype.some.call(e.children, function (c) { return shown(c) && text(c).toLowerCase().indexOf(n) >= 0; })) continue;
    var h = null;
    for (var a = e; a && !h; a = a.parentElement) { var p = a.previousElementSibling; while (p && !h) { if (/^h[1-6]$/i.test(p.tagName)) h = p; p = p.previousElementSibling; } }
    var m = meta.get(e);
    // The innermost text (a span in a button) is reported as the control around it, once.
    if (!IN[role]) {
      var up = e.closest("a[href], button, [role]") || (e.closest("label") && e.closest("label").control);
      var um = up && meta.get(up);
      if (um && IN[um.role]) { if (used.has(up)) continue; used.add(up); m = um; }
    } else used.add(e);
    hits.push({ role: m.role, name: m.name, nth: m.nth, key: m.key, heading: h ? text(h).slice(0, 80) : "" });
  }
  hits.forEach(function (x) { x.total = seen[x.key]; });
  return hits;
`) as (needle: string) => { role: string; name: string; nth: number; total: number; heading: string }[];

/**
 * Visible elements whose text or name contains `text`: at most 10 listed, the rest counted. Each control gets the reference the tree gave
 * it, or (past the tree's cut) a new one kept in `extra` (numbered from 1001, so it never meets a tree reference) and added to `refs`.
 */
export async function findText(page: Page, text: string, refs: Map<string, Ref>, extra: Map<string, Ref> = new Map()): Promise<string[]> {
  const hits = await page.evaluate(FIND, text).catch(() => []);
  const lines = hits.slice(0, 10).map((h) => {
    let ref: string | undefined;
    if (INTERACTIVE.has(h.role)) {
      const want: Ref = { role: h.role, name: h.name, ...(h.total > 1 ? { nth: h.nth } : {}) };
      ref = [...refs].find(([, r]) => r.role === want.role && r.name === want.name && r.nth === want.nth)?.[0];
      if (!ref) { ref = "e" + (1001 + extra.size); extra.set(ref, want); refs.set(ref, want); }
    }
    return (ref ? "[" + ref + "] " : "") + h.role + ' "' + h.name.slice(0, 100) + '"' + (h.heading ? ' under "' + h.heading + '"' : "");
  });
  if (hits.length > 10) lines.push(`(${hits.length - 10} more matched; narrow the text)`);
  return lines;
}

const MARK = new Function(`
  var list = document.querySelectorAll("input, textarea");
  for (var i = 0; i < list.length; i++) {
    var e = list[i];
    if (e.__tbSecret === true || (e.getAttribute("type") || "").toLowerCase() === "password") e.setAttribute("data-tb-mask", "1");
  }
`) as () => void;
const UNMARK = new Function(`
  var list = document.querySelectorAll("[data-tb-mask]");
  for (var i = 0; i < list.length; i++) list[i].removeAttribute("data-tb-mask");
`) as () => void;

/** A JPEG of the page with every secret box covered: pixels are not redacted by anything else. */
export async function maskedShot(page: Page): Promise<Buffer | null> {
  try {
    await page.evaluate(MARK);
    return await page.screenshot({ type: "jpeg", quality: 55, mask: [page.locator("[data-tb-mask]")], timeout: 8000 });
  } catch { return null; } finally { await page.evaluate(UNMARK).catch(() => {}); }
}
