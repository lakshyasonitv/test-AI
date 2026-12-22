import { exploreRecoveryEnabled } from "./recovery.js";
import { exploreGenericClickables, onByDefault } from "../llm/agentFlags.js";
import { GENERIC_LIMITS } from "../agent/genericLimits.js";
/** The browser half of explore: what the page shows (facts), a tree with references, a text search, a masked screenshot. No site-specific rule. */
import type { Page } from "playwright";
import { QUIET_REGIONS, screenSignals } from "../agent/guards.js";
import { redactSecrets, secretValuesOf } from "../agent/secrets.js";
import type { ControlFact, FrameFact, ScreenFacts } from "./map.js";

export type Facts = ScreenFacts & {
  /** Digits shown in the header and navigation (a cart badge): a change after a click marks a setup action. */
  counts: string;
  controls: (ControlFact & { nth?: number })[];
};

/** The page function's arguments: quiet regions, recovery, and (only when its flag is on, so flag off is the old call) generic clickables. */
const factsArgs = (): [string, boolean] | [string, boolean, boolean] => exploreGenericClickables() ? [QUIET_REGIONS, exploreRecoveryEnabled(), true] : [QUIET_REGIONS, exploreRecoveryEnabled()];

/** TS mirror of the path rule in SCREEN_FACTS' norm(): "/index.html" is "/", a trailing slash is dropped (but for the root). */
export function canonPath(pathname: string): string {
  const p = pathname.replace(/\/index\.(html?|php|aspx?|jsp)$/i, "/");
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/**
 * Read in the page, as a STRING (tsx's __name helper does not exist there, see guards.ts). route = origin + path with digit runs
 * written "%23" (a literal "#" would be read as a fragment by `new URL`), no query, and a hash only when it starts "#/".
 * `chrome` is a header, navigation or footer; a form is the nearest form or section that holds a field.
 */
export const SCREEN_FACTS = new Function("args", `
  var quiet = Array.isArray(args) ? args[0] : args;
  var recovery = Array.isArray(args) ? args[1] : true;
  var generic = Array.isArray(args) ? args[2] === true : false;
  var shown = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  // The words of an element, spaced as the page lays them out: innerText puts a space between adjacent blocks where textContent glues them
  // ("Q" + "Example Items"), as the accessible name does. When both read the same words (only the case or the spacing differs by CSS), the
  // textContent form is kept, since a text-transform changes innerText's case but never the accessible name. Empty innerText: textContent.
  // Read once per element in this read (innerText forces layout): the Map lives and dies with this one evaluation.
  var memo = new Map();
  var text = function (e) {
    if (memo.has(e)) return memo.get(e);
    var tc = (e.textContent || "").replace(/\\s+/g, " ").trim(), it = (e.innerText || "").replace(/\\s+/g, " ").trim();
    var out = !it || it.toLowerCase() === tc.toLowerCase() ? tc : it;
    memo.set(e, out);
    return out;
  };
  var origin = location.origin;
  var norm = function (u) {
    try {
      var x = new URL(u, location.href);
      if (x.origin !== origin) return "";
      // One address per page: "/index.html" is "/", and a trailing slash is dropped (but for the root).
      var pth = x.pathname.replace(/\\/index\\.(html?|php|aspx?|jsp)$/i, "/");
      if (pth.length > 1) pth = pth.replace(/\\/+$/, "");
      return origin + pth.replace(/\\d+/g, "%23") + (x.hash.indexOf("#/") === 0 ? x.hash.replace(/\\d+/g, "%23") : "");
    } catch (e) { return ""; }
  };
  var CHROME = "header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]";
  var inChrome = function (e) { return !!e.closest(CHROME); };
  var FIELD = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]),select,textarea";
  // A label's own words: its text without any field, button or label nested in it.
  var labelText = function (l) {
    var c = l.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll("input, select, textarea, button, label"), function (x) { x.remove(); });
    return text(c);
  };
  // A field's name, in the accessible-name order (so it matches Playwright's own name for the field): aria-labelledby (its first element
  // with text), aria-label, the label (label for= the id, or the one around the field, minus what is nested in it), the placeholder, then
  // the name attribute and the id. ONLY when several labels point at one field (a page can: "Total: 720" and "Name:") is the single label
  // nearest before the field used, never the joined text. The FIND code below picks the same label, so find and facts name a field alike.
  var nameOf = function (e) {
    var own = "", i;
    var ids = (e.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean);
    for (i = 0; i < ids.length && !own; i++) { var ref = document.getElementById(ids[i]); if (ref) own = text(ref); }
    if (!own) own = (e.getAttribute("aria-label") || "").trim();
    if (!own) {
      var labs = e.labels ? Array.prototype.slice.call(e.labels) : [], lab = labs[0];
      for (i = 1; i < labs.length; i++) { if (labs[i].compareDocumentPosition(e) & 4) lab = labs[i]; }
      if (lab) own = labelText(lab);
    }
    return own || e.getAttribute("placeholder") || e.getAttribute("name") || e.id || "";
  };
  var holdsField = function (e) { return Array.prototype.some.call(e.querySelectorAll(FIELD), function (f) { return shown(f) && !inChrome(f); }); };
  var groups = [];
  var DIALOG = 'dialog, [role=dialog], [aria-modal="true"]';
  var fieldDialog = null; // set below, once the overlay is known: the MODAL (or detected overlay) that holds shown fields
  var groupOf = function (e) {
    if (inChrome(e)) return "";
    // A control inside a modal that holds fields is that modal's own group; every other control keeps the normal grouping (the page's form stays a form).
    if (fieldDialog && fieldDialog.contains(e)) return fieldDialog.id || "dialog";
    if (e.closest(DIALOG) || inOverlay(e)) return "";
    for (var a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      if (/^(form|section)$/i.test(a.tagName) && holdsField(a)) {
        var i = groups.indexOf(a); if (i < 0) { groups.push(a); i = groups.length - 1; }
        return a.id || (a.tagName.toLowerCase() + i);
      }
    }
    return "";
  };
  var regionOf = function (e) {
    if (e.closest('dialog, [role=dialog], [aria-modal="true"]') || inOverlay(e)) return "dialog";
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
  var ROLES = { button: 1, link: 1, tab: 1, menuitem: 1, combobox: 1 };
  var modal = Array.prototype.filter.call(document.querySelectorAll('dialog:modal, [aria-modal="true"]'), shown)[0];
  // A layer's name: the text of the element its aria-labelledby points at, else its aria-label, else its first heading (h1 to h6); "" when none.
  var layerName = function (l) {
    var ids = (l.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean), t = "";
    for (var k = 0; k < ids.length && !t; k++) { var le = document.getElementById(ids[k]); if (le) t = text(le); }
    if (!t) t = (l.getAttribute("aria-label") || "").trim();
    // Only a layer with a dialog role has its label as its accessible name; a plain aria-modal div does not.
    lname = t && l.matches('dialog, [role=dialog], [role=alertdialog]') ? "label" : "other";
    if (!t) { var hh = l.querySelector("h1,h2,h3,h4,h5,h6,[role=heading]"); if (hh) { t = text(hh); lname = "heading"; } }
    return t.slice(0, 120);
  };
  var lname = "other";
  var dname = modal ? layerName(modal) : "";
  var dsrc = lname;
  // A dialog built with no dialog markup (a plain div): a fixed layer over the middle of the screen that holds controls, while a
  // control outside it can no longer be clicked (the point under that control's centre belongs to something else). Geometry only.
  // Not a header or nav (an open menu there is not a dialog), and not a fixed app shell (every control is inside it, none covered).
  var overlay = null;
  if (!modal && recovery) {
    var vw = innerWidth, vh = innerHeight;
    var CLICK = "a[href], button, [role=button], [role=tab], [role=menuitem], [role=link], input[type=submit], input[type=button]";
    var layerOf = function (e) { var top = null; for (var a = e; a && a !== document.body && a !== document.documentElement; a = a.parentElement) if (getComputedStyle(a).position === "fixed") top = a; return top; };
    var covered = function (e) {
      var r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (!shown(e) || x < 0 || y < 0 || x >= vw || y >= vh) return false;
      var hit = document.elementFromPoint(x, y);
      return !!hit && hit !== e && !e.contains(hit) && !hit.contains(e);
    };
    var pts = [[0.5, 0.5], [0.5, 0.35], [0.5, 0.65], [0.35, 0.5], [0.65, 0.5]];
    for (var p = 0; p < pts.length && !overlay; p++) {
      var at = document.elementFromPoint(vw * pts[p][0], vh * pts[p][1]);
      var layer = at && layerOf(at);
      if (!layer || inChrome(layer)) continue;
      var holds = Array.prototype.some.call(layer.querySelectorAll(CLICK + "," + FIELD), shown);
      if (holds && Array.prototype.some.call(document.querySelectorAll(CLICK), function (c) { return !layer.contains(c) && covered(c); })) overlay = layer;
    }
  }
  var inOverlay = function (e) { return !!overlay && overlay.contains(e); };
  var oname = overlay ? layerName(overlay) : "";
  var osrc = lname;
  var opener = Array.prototype.filter.call(document.querySelectorAll('[aria-expanded="true"][aria-haspopup], [aria-expanded="true"][aria-controls]'), shown)[0];
  var tab = Array.prototype.filter.call(document.querySelectorAll('[role=tab][aria-selected="true"]'), shown)[0];
  var outside = function (e) { return shown(e) && !e.closest('[role=tabpanel], dialog, [role=dialog], [aria-modal="true"], [role=menu]') && !inOverlay(e); };
  var headsOf = function (sel, calm) {
    return Array.prototype.filter.call(document.querySelectorAll(sel), function (e) { return outside(e) && !(calm && e.closest(quiet)); }).map(text).filter(Boolean);
  };
  // A heading is never empty: the h1 and h2 outside quiet regions; else the same ignoring them; else the step indicator; else any heading; else the page title.
  // headSource says whether the heads are real h1/h2/h3 headings ("heading") or the fallback chain's (step, tab, legend, title: "other").
  var headSource = "heading";
  var heads = headsOf("h1,h2", true);
  if (!heads.length) heads = headsOf("h1,h2", false);
  if (!heads.length) { heads = Array.prototype.filter.call(document.querySelectorAll('[aria-current="step"], [role=tab][aria-selected="true"] , legend'), outside).slice(0, 1).map(text).filter(Boolean); if (heads.length) headSource = "other"; }
  if (!heads.length) heads = headsOf("h3", false).slice(0, 1);
  if (!heads.length) { heads = [document.title || "page"]; headSource = document.title ? "title" : "other"; }
  // A MODAL (dialog:modal, aria-modal=true, shown) or the detected overlay that holds a shown field: its fields are reported apart, as
  // dialogFields; fields stays the page's own. A non-modal role=dialog, or a hidden modal (no shown field), never counts.
  fieldDialog = Array.prototype.filter.call(document.querySelectorAll('dialog:modal, [aria-modal="true"]'), function (d) { return shown(d) && holdsField(d); })[0] || (overlay && holdsField(overlay) ? overlay : null);
  var fieldFact = function (e) {
    var t = e.tagName.toLowerCase(), ty = (e.type || "").toLowerCase();
    var role = t === "select" ? "combobox" : ty === "checkbox" ? "checkbox" : ty === "radio" ? "radio" : ty === "number" ? "spinbutton" : ty === "search" ? "searchbox" : "textbox";
    // An explicit role attribute wins (it is the role Playwright resolves), but only a field role; any other keeps the derived one.
    var er = (e.getAttribute("role") || "").trim().toLowerCase();
    if (/^(textbox|combobox|searchbox|spinbutton|checkbox|radio)$/.test(er)) role = er;
    var f = { role: role, name: nameOf(e).slice(0, 120), required: !!e.required || e.getAttribute("aria-required") === "true",
      filled: ty === "checkbox" || ty === "radio" ? !!e.checked : !!e.value, secret: ty === "password" || e.__tbSecret === true };
    if (t === "select") f.options = Array.prototype.map.call(e.options, function (o) { return (o.label || o.textContent || "").trim(); }).slice(0, 20);
    return f;
  };
  var shownFields = Array.prototype.filter.call(document.querySelectorAll(FIELD), function (e) { return shown(e) && !inChrome(e); });
  var fields = shownFields.filter(function (e) { return !e.closest(DIALOG) && !inOverlay(e); }).map(fieldFact);
  var dialogFields = fieldDialog ? shownFields.filter(function (e) { return fieldDialog.contains(e); }).map(fieldFact) : [];
  var seen = {};
  var controls = [];
  // A control's name. A combobox CONTROL is named by its label (aria-labelledby text, else aria-label, else its first label), never by its current value; no label: no name.
  var ctlName = function (e, role) {
    if (role === "combobox") {
      var lt = "", lids = (e.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean);
      for (var q = 0; q < lids.length; q++) { var lel = document.getElementById(lids[q]); if (lel) lt += (lt ? " " : "") + text(lel); }
      return (lt || e.getAttribute("aria-label") || (e.labels && e.labels[0] ? text(e.labels[0]) : "") || "").trim().slice(0, 120);
    }
    return (e.getAttribute("aria-label") || text(e) || e.value || e.getAttribute("title") || "").slice(0, 120);
  };
  Array.prototype.forEach.call(document.querySelectorAll("a[href], button, [role=button], [role=tab], [role=menuitem], [role=link], [role=combobox], input[type=submit], input[type=button]"), function (e) {
    var role = roleOf(e);
    // A combobox INPUT, select or textarea is a field (read above), not a control; a button or other element with role=combobox is a control.
    if (!ROLES[role] || !shown(e) || (role === "combobox" && e.matches(FIELD))) return;
    var name = ctlName(e, role);
    if (!name) return;
    var c = { role: role, name: name, region: regionOf(e) };
    if (role === "link") {
      // The raw attribute decides, never the text: an empty href, "#", a "#fragment" that is not a "#/" route, or "javascript:" is a script
      // link (it runs code on this page). norm() would turn it into this page's own address, so it would be read as a link to itself.
      var raw = (e.getAttribute("href") || "").trim();
      if (!raw || raw === "#" || raw.toLowerCase().indexOf("javascript:") === 0) c.inPage = true;
      else if (raw.charAt(0) === "#" && raw.indexOf("#/") !== 0) {
        // "#frag": a same-page anchor when its target id or name exists here (no href, no inPage: it is no item); with no target it is a script link.
        var id = raw.slice(1);
        try { id = decodeURIComponent(id); } catch (x) { /* keep as written */ }
        var target = document.getElementById(id) || Array.prototype.filter.call(document.getElementsByName(id), function (n) { return n !== e; })[0];
        if (target) c.anchor = true; else c.inPage = true;
      }
      else { var h = norm(e.href); if (h) c.href = h; }
    }
    var g = groupOf(e); if (g) c.group = g;
    if (e.hasAttribute("aria-expanded") || e.hasAttribute("aria-haspopup")) c.expands = true;
    var ty = (e.type || "").toLowerCase();
    if (e.form && ((e.tagName === "BUTTON" && ty === "submit") || (e.tagName === "INPUT" && (ty === "submit" || ty === "image")))) c.submits = true;
    if (e.hasAttribute("data-dismiss") || e.hasAttribute("data-bs-dismiss") || e.getAttribute("formmethod") === "dialog") c.dismiss = true;
    var k = role + "|" + name;
    seen[k] = (seen[k] || 0) + 1;
    if (seen[k] > 1) return;
    c.dups = Array.prototype.filter.call(document.querySelectorAll("a[href], button, [role=button], [role=tab], [role=menuitem], [role=link], [role=combobox]"), function (x) {
      return shown(x) && roleOf(x) === role && ctlName(x, role) === name;
    }).length;
    controls.push(c);
  });
  // EXPLORE_GENERIC_CLICKABLES: a role-less element the page makes clickable (pointer cursor, tabindex, onclick) is a button named by its first text leaf.
  // Structure only: the OUTERMOST such element (cursor is inherited, so a child of a pointer parent is the same control), no role, not inside a real control.
  // Keep in step with the same naming rule in skills/explore.ts GENERIC_FIND (the click path finds the element again by this name).
  if (generic) {
    var GSKIP = { A: 1, BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SUMMARY: 1, OPTION: 1, SVG: 1, SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, HTML: 1, BODY: 1, HEAD: 1, BR: 1, HR: 1 };
    var GINSIDE = "a, button, label, summary, input, select, textarea, svg, [role]";
    var gname = function (e) {
      var al = (e.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
      if (al) return al;
      var all = e.querySelectorAll("*"), k;
      for (k = 0; k < all.length; k++) {
        if (all[k].children.length === 0 && shown(all[k]) && text(all[k])) return text(all[k]);
      }
      return text(e);
    };
    var gall = document.querySelectorAll("*"), gi, gn = 0, gseen = {};
    for (gi = 0; gi < controls.length; gi++) gseen[controls[gi].role + "|" + controls[gi].name] = 1;
    for (gi = 0; gi < gall.length && gn < 60; gi++) {
      var ge = gall[gi];
      if (GSKIP[ge.tagName.toUpperCase()] || ge.hasAttribute("role") || ge.closest(GINSIDE)) continue;
      if (!shown(ge)) continue;
      var gr = ge.getBoundingClientRect();
      if (gr.width > ${GENERIC_LIMITS.width} || gr.height > ${GENERIC_LIMITS.height}) continue;
      var gstyle = getComputedStyle(ge);
      if (!(gstyle.cursor === "pointer" || (ge.hasAttribute("tabindex") && ge.tabIndex >= 0) || ge.hasAttribute("onclick"))) continue;
      var gp = ge.parentElement;
      if (gp && getComputedStyle(gp).cursor === "pointer") continue;
      var gnm = gname(ge);
      if (!gnm || gnm.length > ${GENERIC_LIMITS.name} || gseen["button|" + gnm]) continue;
      gseen["button|" + gnm] = 1;
      gn++;
      controls.push({ role: "button", name: gnm, region: regionOf(ge), generic: true });
    }
  }
  // The shape of the main content: block element kinds in order (repeats collapsed, capped), and the texts of its term and column labels.
  var root = document.querySelector("main, [role=main]") || document.body;
  var inMain = function (e) { return shown(e) && !inChrome(e) && !e.closest(DIALOG) && !inOverlay(e); };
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
    url: location.href, route: norm(location.href) || location.origin, heads: heads, headSource: headSource,
    dialog: modal ? (dname || "dialog") : overlay ? (oname || "dialog") : "", dialogNamed: modal ? (dname ? dsrc : undefined) : overlay ? (oname ? osrc : undefined) : undefined, menu: opener ? (opener.getAttribute("aria-label") || text(opener)) : "", tab: tab ? text(tab) : "",
    fields: fields, dialogFields: dialogFields.length ? dialogFields : undefined, controls: controls, counts: counts, shape: shape.join(","), labels: labels,
    signInWall: Array.prototype.some.call(document.querySelectorAll("input[type=password]"), shown),
    status: (function () { try { return performance.getEntriesByType("navigation")[0].responseStatus || 0; } catch (e) { return 0; } })()
  };
`) as (args: string | [string, boolean] | [string, boolean, boolean]) => Omit<Facts, "errors">;

/**
 * Read in the page (a STRING, as SCREEN_FACTS): is the element marked `data-tb-target` covered by a dialog or a fixed layer it is not part
 * of? When it is, the covering layer's own close button (exact names only) is marked `data-tb-dismiss`. The point under the element's
 * centre decides, after scrolling it to the middle: a page behind a modal is inert, so a click there would only fail.
 */
const COVER = new Function(`
  var el = document.querySelector("[data-tb-target]");
  if (!el) return { covered: false, close: false };
  el.removeAttribute("data-tb-target");
  el.scrollIntoView({ block: "center", inline: "center" });
  var r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return { covered: false, close: false };
  var layer = hit.closest('dialog, [role=dialog], [aria-modal="true"]');
  for (var a = hit; !layer && a && a !== document.body && a !== document.documentElement; a = a.parentElement) if (getComputedStyle(a).position === "fixed") layer = a;
  if (!layer || layer.contains(el) || layer.closest("header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]")) return { covered: false, close: false };
  // A backdrop with the dialog beside it (not inside): the dialog is the fixed layer that holds controls and sits under the screen's middle.
  var holds = function (x) { return !!x.querySelector("button, [role=button], a[href], input[type=button], input[type=submit]"); };
  if (!holds(layer)) {
    var mid = document.elementFromPoint(innerWidth / 2, innerHeight / 2), up = null;
    for (var b = mid; b && b !== document.body && b !== document.documentElement; b = b.parentElement) if (b.closest('dialog, [role=dialog], [aria-modal="true"]') || getComputedStyle(b).position === "fixed") up = b;
    if (up && holds(up) && !up.contains(el)) layer = up;
  }
  var NAME = /^(close|cancel|dismiss|no thanks|not now|\\u00d7|\\u2715|\\u2716|x)$/i;
  var close = Array.prototype.filter.call(layer.querySelectorAll("button, [role=button], a[href], input[type=button]"), function (c) {
    var rr = c.getBoundingClientRect();
    if (!(rr.width > 0 && rr.height > 0)) return false;
    var n = (c.getAttribute("aria-label") || c.textContent || c.value || c.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
    return NAME.test(n) || /^close\\b/i.test(c.getAttribute("aria-label") || "");
  })[0];
  if (close) close.setAttribute("data-tb-dismiss", "1");
  // The layer's backdrop: a viewport corner (inset 8px) that lands inside the layer on something that is no control and holds none.
  var CTL = "button, [role=button], a[href], input, select, textarea, [contenteditable]", backdrop = null;
  var pts = [[8, 8], [innerWidth - 8, 8], [8, innerHeight - 8], [innerWidth - 8, innerHeight - 8]];
  for (var p = 0; p < pts.length && !backdrop; p++) {
    var bh = document.elementFromPoint(pts[p][0], pts[p][1]);
    if (bh && layer.contains(bh) && !bh.closest(CTL) && !bh.querySelector(CTL)) backdrop = { x: pts[p][0], y: pts[p][1] };
  }
  return backdrop ? { covered: true, close: !!close, backdrop: backdrop } : { covered: true, close: !!close };
`) as () => { covered: boolean; close: boolean; backdrop?: { x: number; y: number } };

/** Is the target covered by a layer it is not in? Undefined when the target cannot be found (the click then fails on its own, as before). */
async function coverOf(page: Page, target: Ref): Promise<{ covered: boolean; close: boolean; backdrop?: { x: number; y: number } } | undefined> {
  try {
    const loc = page.getByRole(target.role as "button", { name: target.name, exact: true }).nth((target.nth ?? 1) - 1);
    if (!await loc.count()) return undefined;
    await loc.evaluate((el: Element) => el.setAttribute("data-tb-target", "1"), undefined, { timeout: 2000 });
    return await page.evaluate(deepDom() ? COVER_DEEP : COVER);
  } catch { return undefined; }
}

/**
 * Before an action on a control: when a dialog the run opened covers it, close that dialog first. Escape, then the dialog's own
 * close button (Close, Cancel, Dismiss, ×; exact names only, so "Cancel order" never qualifies). This is code, not the model, and only
 * ever closes the layer that covers the target: it submits nothing (D-27's "the model proposes" is untouched: no step is recorded).
 * Returns what it did, for the evidence; "still" when the layer would not close (the caller backtracks).
 */
export async function clearCover(page: Page, target: Ref): Promise<"clear" | "escape" | "close" | "backdrop" | "still"> {
  const first = await coverOf(page, target);
  if (!first?.covered) return "clear";
  const unmark = () => (deepDom() ? page.evaluate(UNDISMISS_DEEP) : page.evaluate(() => document.querySelectorAll("[data-tb-dismiss]").forEach((e) => e.removeAttribute("data-tb-dismiss")))).catch(() => {});
  await unmark();
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(250);
  const second = await coverOf(page, target);
  if (!second?.covered) return "escape";
  if (second.close) await page.locator("[data-tb-dismiss]").first().click({ timeout: 3000 }).catch(() => {});
  await unmark();
  await page.waitForTimeout(250);
  const third = await coverOf(page, target);
  if (!third?.covered) return "close";
  if (!third.backdrop) return "still";
  // Last resort: a click on the layer's own backdrop (no control, no panel), the way a person dismisses a modal with no Close.
  await page.mouse.click(third.backdrop.x, third.backdrop.y).catch(() => {});
  await page.waitForTimeout(250);
  return (await coverOf(page, target))?.covered ? "still" : "backdrop";
}

/** A page whose run is following a link that opened a new tab: set (before any await) by the session, resolved when the run's own page has been moved on. */
export const newTabWaits = new WeakMap<Page, Promise<unknown>>();

/** Native alert/confirm/prompt texts shown since the last acting turn, per page: facts.alerts, never facts.errors (an alert is not validation). */
const alerts = new WeakMap<Page, string[]>();
const watched = new WeakSet<Page>();
export function watchAlerts(page: Page): void {
  if (watched.has(page)) return;
  watched.add(page);
  page.on("dialog", (d) => {
    try {
      const text = redactSecrets(d.message().replace(/\s+/g, " ").trim().slice(0, 200), secretValuesOf(page));
      if (text) {
        const list = alerts.get(page) ?? [];
        if (!list.includes(text)) list.push(text);
        alerts.set(page, list);
      }
      dialogKinds.set(page, [...(dialogKinds.get(page) ?? []), d.type()]);
    } catch { /* evidence only */ }
    // A page with no other handler would freeze on the dialog: accept it (when the session's own handler already did, this is a no-op).
    d.accept().catch(() => {});
  });
}
/** In-flight same-site writes (non-GET requests), keyed by request object so a finish or a failure releases exactly the one that started. */
export function createWriteCounter() {
  const open = new Set<unknown>();
  return { start: (r: unknown) => { open.add(r); }, end: (r: unknown) => { open.delete(r); }, count: () => open.size };
}
const writeCounters = new WeakMap<Page, ReturnType<typeof createWriteCounter>>();
/** Starts counting this page's in-flight same-site non-GET requests (called once, with the run's own site). */
export function trackWrites(page: Page, siteHost: string): void {
  if (writeCounters.has(page)) return;
  const c = createWriteCounter();
  writeCounters.set(page, c);
  page.on("request", (r) => { try { if (r.method() !== "GET" && sameRegistrableHost(new URL(r.url()).hostname, siteHost)) c.start(r); } catch { /* not a URL */ } });
  page.on("requestfinished", (r) => c.end(r));
  page.on("requestfailed", (r) => c.end(r));
}
/** After a move that wrote to the site: wait (up to maxMs) for the write to finish, then settle briefly so a dialog raised by its response is caught. */
export async function settleWrites(page: Page, maxMs = 4000, settleMs = 400): Promise<void> {
  const c = writeCounters.get(page);
  if (!c) return;
  const end = Date.now() + maxMs;
  while (c.count() > 0 && Date.now() < end) await page.waitForTimeout(50).catch(() => {});
  await page.waitForTimeout(settleMs).catch(() => {});
}

/** Same hostname, or subdomains sharing the last two labels (www.x.com and api.x.com). */
// ponytail: last-two-labels ceiling; a public suffix like co.uk (a.co.uk vs b.co.uk) reads as the same site. Add a suffix list if that ever matters.
export function sameRegistrableHost(a: string, b: string): boolean {
  if (a === b) return true;
  const root = (h: string) => h.split(".").slice(-2).join(".");
  return a.includes(".") && b.includes(".") && root(a) === root(b);
}

/** Why the items of a sign-in screen are skipped: the run signs in separately. */
export const SIGN_IN_SKIP_WHY = "sign-in page: the run signs in separately";

/** Two origins are the same site when they differ at most by a leading "www." on the host (same scheme and port). One rule, owned by the agent guards. */
import { sameSite as sameHostIgnoringWww } from "../agent/guards.js";
export { sameHostIgnoringWww };

/** The start address moved onto the host the page actually serves from, when that is the typed host's "www." twin (or the reverse); any other address stays as typed. */
export function startOnLandedHost(typed: string, landed: string): string {
  try {
    const a = new URL(typed), b = new URL(landed);
    if (a.origin !== b.origin && /^https?:$/.test(b.protocol) && sameHostIgnoringWww(a.origin, b.origin)) return b.origin + a.pathname + a.search + a.hash;
  } catch { /* not a URL: kept as typed */ }
  return typed;
}

/** Native dialog TYPES (alert, confirm, prompt, beforeunload) shown since the last acting turn, per page. */
const dialogKinds = new WeakMap<Page, string[]>();
export function dialogTypesOf(page: Page): string[] { return dialogKinds.get(page) ?? []; }
export function clearAlerts(page: Page): void { alerts.delete(page); dialogKinds.delete(page); }

/** Routes that stayed title-only after waiting for a heading, per page: the wait happens once per route. */
const titleOnly = new WeakMap<Page, Set<string>>();
/** The address last settled for each page, and whether the network actually went quiet. */
const settled = new WeakMap<Page, { url: string; idle: boolean }>();

const warnedReads = new Set<string>();
/** Facts, with the visible validation messages. A page that is mid-navigation reads as empty. */
export async function readFacts(page: Page): Promise<Facts> {
  const wait = newTabWaits.get(page);
  if (wait) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([wait, new Promise((r) => { timer = setTimeout(r, 10_000); })]);
    clearTimeout(timer);
  }
  let lastErr: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      // A page whose data request is still in flight reads half-empty: on a new address, let the network go quiet first.
      const st = settled.get(page);
      if (!st || st.url !== page.url()) {
        const idle = await page.waitForLoadState("networkidle", { timeout: 3000 }).then(() => true, () => false);
        settled.set(page, { url: page.url(), idle });
      }
      const factsFn = deepDom() ? SCREEN_FACTS_DEEP : SCREEN_FACTS;
      let f = await page.evaluate(factsFn, factsArgs());
      // A heading filled by the page's script after load is not there yet: wait once per route for one, then read again.
      const seen = titleOnly.get(page) ?? new Set<string>();
      if (f.headSource === "title" && !seen.has(f.route)) {
        let idle = settled.get(page)?.idle ?? false;
        // inlined arrow, no named inner function (esbuild's __name would not exist in the page)
        const headWait = deepDom() ? HEAD_WAIT_DEEP : () => Array.from(document.querySelectorAll("h1,h2")).some((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (e.textContent ?? "").trim().length > 0;
        });
        const got = await page.waitForFunction(headWait, undefined, { timeout: 3000 }).then(() => true, () => false);
        if (got) f = await page.evaluate(factsFn, factsArgs());
        if (!got && !idle) {
          idle = await page.waitForLoadState("networkidle", { timeout: 1000 }).then(() => true, () => false);
          settled.set(page, { url: page.url(), idle });
          if (idle) f = await page.evaluate(factsFn, factsArgs());
        }
        // Only a page that went quiet and still has no heading is remembered as title-only.
        if (idle && f.headSource === "title") { seen.add(f.route); titleOnly.set(page, seen); }
      }
      // A control that shares its role and name with others needs nth; only the first is listed, so the caller counts from 1.
      const controls = f.controls.map((c) => { const { dups, ...rest } = c as typeof c & { dups?: number }; return dups && dups > 1 ? { ...rest, nth: 1 } : rest; });
      const errors = [...(await screenSignals(page)).errors];
      // Redacted again here, since a secret may have been typed after the alert was stored.
      const seenAlerts = (alerts.get(page) ?? []).map((a) => redactSecrets(a, secretValuesOf(page)));
      // Deep mode only: same-origin frames are noted (never read as clickable items, see FrameFact), so the map can say what it did not reach.
      const frames = deepDom() ? await frameFacts(page) : [];
      return { ...f, controls, errors, alerts: seenAlerts, ...(frames.length ? { frames } : {}) };
    } catch (err) { lastErr = err; await page.waitForTimeout(300); }
  }
  // A reader that crashed must not look like an empty page: say so, once per distinct message.
  const why = String((lastErr as Error | undefined)?.message ?? lastErr ?? "").split("\n")[0].slice(0, 200);
  if (why && !warnedReads.has(why)) { warnedReads.add(why); console.warn("[explore] page read failed, treating the screen as empty:", why); }
  return { url: page.url(), route: page.url(), heads: [], dialog: "", menu: "", tab: "", fields: [], controls: [], errors: [], signInWall: false, counts: "" };
}

/**
 * Frames other than the top document. The IR target has a `frame` field, but "until then nothing reads it" (src/schema/ir.ts): the
 * resolver and generator cannot address an element inside a frame yet, so a frame's controls are NOT listed as items. They are only
 * counted (same-origin frames: a read of the frame's own document), so the map records the frame as blocked, with the reason.
 * Cross-origin frames cannot be read from here at all. Hidden frames (ads, trackers) are skipped.
 */
async function frameFacts(page: Page): Promise<FrameFact[]> {
  const out: FrameFact[] = [];
  let origin = "";
  try { origin = new URL(page.url()).origin; } catch { return out; }
  for (const fr of page.frames()) {
    if (fr === page.mainFrame() || out.length >= 10) continue;
    try {
      const h = await fr.frameElement();
      if (!await h.isVisible()) continue;
      let sameOrigin = false;
      try { sameOrigin = /^about:(blank|srcdoc)$/.test(fr.url()) || new URL(fr.url()).origin === origin; } catch { /* unreadable address: cross-origin */ }
      const label = (fr.name() || (await h.getAttribute("title")) || (await h.getAttribute("id")) || (() => { try { return new URL(fr.url()).pathname.split("/").filter(Boolean).pop() ?? ""; } catch { return ""; } })() || "frame " + (out.length + 1)).slice(0, 80);
      let fields = 0, controls = 0;
      if (sameOrigin) {
        const inner = await fr.evaluate(SCREEN_FACTS_DEEP, factsArgs()).catch(() => undefined);
        if (inner) { fields = inner.fields.length; controls = inner.controls.length; }
      }
      out.push({ label, sameOrigin, fields, controls });
    } catch { /* a frame that went away mid-read */ }
  }
  return out;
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
    // A name holding ": " makes the snapshot YAML-quote the whole line; unwrap it so the control still gets a ref.
    const q = /^(\s*- )'((?:[^']|'')*)'(.*)$/.exec(line);
    const m = /^(\s*- )([a-z]+) "((?:[^"\\]|\\.)*)"(.*)$/.exec(q ? q[1] + q[2].replace(/''/g, "'") + q[3] : line);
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
  // The words of an element, spaced as the page lays them out: innerText puts a space between adjacent blocks where textContent glues them
  // ("Q" + "Example Items"), as the accessible name does. When both read the same words (only the case or the spacing differs by CSS), the
  // textContent form is kept, since a text-transform changes innerText's case but never the accessible name. Empty innerText: textContent.
  // Read once per element in this read (innerText forces layout): the Map lives and dies with this one evaluation.
  var memo = new Map();
  var text = function (e) {
    if (memo.has(e)) return memo.get(e);
    var tc = (e.textContent || "").replace(/\\s+/g, " ").trim(), it = (e.innerText || "").replace(/\\s+/g, " ").trim();
    var out = !it || it.toLowerCase() === tc.toLowerCase() ? tc : it;
    memo.set(e, out);
    return out;
  };
  var n = needle.toLowerCase(), out = [], seen = {};
  var roleOf = function (e) {
    var r = e.getAttribute("role"), t = e.tagName.toLowerCase(), ty = (e.type || "").toLowerCase();
    if (r) return r;
    if (t === "input") return ty === "checkbox" ? "checkbox" : ty === "radio" ? "radio" : /^(submit|button|image|reset)$/.test(ty) ? "button" : ty === "number" ? "spinbutton" : ty === "search" ? "searchbox" : "textbox";
    return t === "a" ? "link" : t === "button" ? "button" : /^h[1-6]$/.test(t) ? "heading" : t === "select" ? "combobox" : t === "textarea" ? "textbox" : "text";
  };
  // One label: the only one as its full text (as before); with several, the nearest before the field minus nested fields, as SCREEN_FACTS does.
  var labelOf = function (e) {
    var labs = Array.prototype.slice.call(e.labels), lab = labs[0], j;
    if (labs.length === 1) return text(lab);
    for (j = 1; j < labs.length; j++) { if (labs[j].compareDocumentPosition(e) & 4) lab = labs[j]; }
    var c = lab.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll("input, select, textarea, button, label"), function (x) { x.remove(); });
    return text(c);
  };
  var nameOf = function (e) {
    var t = e.tagName.toLowerCase();
    var own = e.getAttribute("aria-label") || (t === "input" && /^(submit|button|image|reset)$/i.test(e.type) ? e.value : "") || (e.labels && e.labels[0] ? labelOf(e) : "") || (t === "input" || t === "textarea" ? e.getAttribute("placeholder") || "" : "");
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
  const hits = await page.evaluate(deepDom() ? FIND_DEEP : FIND, text).catch(() => [] as FindHit[]);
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

/** Flag: read open shadow roots and note same-origin frames (default ON; EXPLORE_DEEP_DOM=false is exactly the plain-document reading above). */
export const deepDom = (): boolean => onByDefault("EXPLORE_DEEP_DOM");

/**
 * Text rewrite of the plain-document sources above into their shadow-piercing twin: every query, `closest`, `contains`, parent step,
 * id lookup and point lookup is replaced by a helper from DEEP_PRELUDE that crosses OPEN shadow roots. A CLOSED root cannot be read
 * from page script at all, so it stays out (nothing here can see into it). The sources are STRINGS, so esbuild never wraps their inner
 * functions in `__name` (the helpers are plain `var f = function` anyway). Nothing is left native: a test greps the result.
 */
export function deepen(src: string): string {
  return DEEP_PRELUDE + src
    .replace(/\bdocument\.getElementById\(ids\[k\]\)/g, "GID(l, ids[k])")
    .replace(/\bdocument\.getElementById\(/g, "GID(e, ")
    .replace(/\bdocument\.elementFromPoint\(/g, "EP(")
    .replace(/\b(\w+)\.querySelectorAll\(/g, "QA($1, ")
    .replace(/\b(\w+)\.querySelector\(/g, "Q1($1, ")
    .replace(/\b(\w+)\.closest\(/g, "CL($1, ")
    .replace(/\b(\w+)\.contains\(/g, "CT($1, ")
    .replace(/\b(\w+)\.parentElement\b/g, "UP($1)");
}
export const DEEP_PRELUDE = `
  // Flat-tree parent: the light parent, else the shadow host (one step out of a shadow root).
  var UP = function (n) { return n.parentElement || (n.parentNode && n.parentNode.host) || null; };
  // querySelectorAll that also walks OPEN shadow roots, in document order (a host's shadow content comes before its light children).
  var QA = function (root, sel) {
    var out = [];
    var walk = function (r) {
      var all = r.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        var x = all[i];
        if (x.matches(sel)) out.push(x);
        if (x.shadowRoot) walk(x.shadowRoot);
      }
    };
    if (root.shadowRoot) walk(root.shadowRoot);
    walk(root);
    return out;
  };
  var Q1 = function (root, sel) { return QA(root, sel)[0] || null; };
  var CL = function (e, sel) { for (var a = e; a; a = UP(a)) { if (a.matches && a.matches(sel)) return a; } return null; };
  var CT = function (a, b) { for (var x = b; x; x = UP(x)) { if (x === a) return true; } return false; };
  // A shadow root's own lookup first, in a try (an LWC synthetic ShadowRoot defines getElementById but throws when it is called), then an
  // attribute query on that root, then the document.
  var GID = function (e, id) {
    var r = e.getRootNode && e.getRootNode(), f = null;
    if (r && r !== document) {
      try { f = r.getElementById ? r.getElementById(id) : null; } catch (x) { f = null; }
      if (!f && r.querySelector) { try { f = r.querySelector('[id="' + CSS.escape(id) + '"]'); } catch (x) { f = null; } }
    }
    return f || document.getElementById(id);
  };
  var EP = function (x, y) { var h = document.elementFromPoint(x, y); while (h && h.shadowRoot) { var n = h.shadowRoot.elementFromPoint(x, y); if (!n || n === h) break; h = n; } return h; };
`;

// Deep twins are built from the ORIGINAL functions' own text at load, so flag off runs the untouched code above.
const bodyOf = (f: unknown): string => { const t = String(f); return t.slice(t.indexOf("{") + 1, t.lastIndexOf("}")); };
const twin = <T>(f: T, ...args: string[]): T => {
  const body = bodyOf(f);
  // tsx/esbuild would wrap named inner functions in __name(...), which does not exist in the page: the project rule forbids them; fail loudly.
  if (body.includes("__name(")) throw new Error("EXPLORE_DEEP_DOM: page function text contains __name(; inline its inner functions");
  return new Function(...args, deepen(body)) as T;
};
const SCREEN_FACTS_DEEP = twin(SCREEN_FACTS, "args");
const COVER_DEEP = twin(COVER);
type FindHit = { role: string; name: string; nth: number; total: number; heading: string };
const FIND_DEEP = twin(FIND, "needle");
const MARK_DEEP = twin(MARK);
const UNMARK_DEEP = twin(UNMARK);
/** For the rewrite-guard test. */
export const deepTwins = () => ({ facts: SCREEN_FACTS_DEEP, cover: COVER_DEEP, find: FIND_DEEP, mark: MARK_DEEP, unmark: UNMARK_DEEP, undismiss: UNDISMISS_DEEP });
const UNDISMISS_DEEP = new Function(deepen(`var l = document.querySelectorAll("[data-tb-dismiss]"); for (var i = 0; i < l.length; i++) l[i].removeAttribute("data-tb-dismiss");`)) as () => void;
const HEAD_WAIT_DEEP = "(function(){" + DEEP_PRELUDE + 'return QA(document, "h1,h2").some(function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (e.textContent || "").trim().length > 0; });' + "})()";


/** A JPEG of the page with every secret box covered: pixels are not redacted by anything else. */
export async function maskedShot(page: Page): Promise<Buffer | null> {
  try {
    await page.evaluate(deepDom() ? MARK_DEEP : MARK);
    return await page.screenshot({ type: "jpeg", quality: 55, mask: [page.locator("[data-tb-mask]")], timeout: 8000 });
  } catch { return null; } finally { await page.evaluate(deepDom() ? UNMARK_DEEP : UNMARK).catch(() => {}); }
}
