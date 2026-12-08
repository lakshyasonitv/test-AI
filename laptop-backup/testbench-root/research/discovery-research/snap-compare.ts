/**
 * Snapshot research (not product code). Compares, on the same Chromium and the same page state:
 *   app  = the explore loop's tree: tickState(body.ariaSnapshot()) cut at 16,000 chars, then annotate() refs (role + name + nth)
 *   pw   = Playwright 1.49 page.locator("body").ariaSnapshot() as is (no refs)
 *   mcp  = EMULATED Playwright MCP "ai" snapshot: refs stamped on each element, renewed when role or name changes (1.49 has no mode:"ai")
 *   ab   = EMULATED agent-browser `snapshot -i`: durable refs bound to the DOM node, interactive + cells + named headings, hints for duplicates
 * Roles, names and states for both emulations come from Chromium's own accessibility tree (CDP Accessibility.getFullAXTree).
 * Run from the wt-disc-s1 folder:  node --import tsx ../research/discovery-research/snap-compare.ts
 * Never presses Place order, Reserve room or Confirm renewal. Login values are imported, never printed.
 */
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";

const repo = process.cwd();
const OUT = path.join(repo, "..", "research", "discovery-research", "snap-out");
const req = createRequire(path.join(repo, "package.json"));
const { chromium } = req("playwright");
const imp = (rel: string) => import(pathToFileURL(path.join(repo, rel)).href);
const GL = "http://127.0.0.1:51187";
const NW = "http://127.0.0.1:61440";
const tok = (s: string) => Math.round(s.length / 4);

type Ref = { role: string; name: string; nth?: number };
type Ax = Record<string, { role: string; name: string; checked?: string; expanded?: boolean; level?: number; pressed?: string; selected?: boolean; disabled?: boolean; focused?: boolean }>;
type WalkOut = { text: string; refs: { ref: string; bn: string | null; role: string; name: string; hint?: string }[]; gt: { bn: string | null; role: string; name: string }[] };

/** In-page walker, a STRING (tsx helpers do not exist in the page). Builds one neutral tree, then refs + text for one scheme. */
const WALK = `(function (args) {
  var ax = args.ax, mode = args.mode;
  var KEY = mode === "mcp" ? "__mcpRef" : "__abRef", CNT = mode === "mcp" ? "__mcpLast" : "__abNext";
  if (typeof window[CNT] !== "number") window[CNT] = 0;
  var INTER = {button:1,link:1,textbox:1,checkbox:1,radio:1,combobox:1,listbox:1,menuitem:1,menuitemcheckbox:1,menuitemradio:1,option:1,searchbox:1,slider:1,spinbutton:1,"switch":1,tab:1,treeitem:1};
  var CELL = {cell:1,gridcell:1,columnheader:1,rowheader:1};
  var CONTENT = {heading:1,listitem:1,article:1,region:1,main:1,navigation:1};
  var ws = function (s) { return (s || "").replace(/\\s+/g, " ").trim(); };
  var vis = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  var gt = [];
  function build(e) {
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|META|LINK)$/.test(e.tagName)) return null;
    var cs = getComputedStyle(e);
    if (cs.display === "none") return null;
    var a = ax[e.getAttribute("data-bn") || ""];
    if (e.getAttribute("aria-hidden") === "true" && !vis(e)) return null;
    var role = a && a.role ? a.role : "generic";
    if (/^(LabelText|Section|Canvas|Abbr|Ruby|time|Pre|SvgRoot|ListMarker)$/.test(role)) role = "generic";
    var kids = [];
    for (var c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) { var t = ws(c.nodeValue); if (t) kids.push(t); }
      else if (c.nodeType === 1) { var k = build(c); if (!k) continue; if (k.flat) kids.push.apply(kids, k.kids); else kids.push(k); }
    }
    var merged = [];
    kids.forEach(function (k) { if (typeof k === "string" && typeof merged[merged.length - 1] === "string") merged[merged.length - 1] += " " + k; else merged.push(k); });
    if (role === "none" || role === "presentation" || role === "MenuListPopup") return { flat: true, kids: merged };
    var name = a ? ws(a.name) : "";
    if (role === "generic" && !name && cs.display.indexOf("inline") === 0 && merged.every(function (k) { return typeof k === "string"; })) return { flat: true, kids: merged };
    var n = { e: e, role: role, name: name, a: a || {}, kids: merged, visible: vis(e) || role === "option", pe: cs.pointerEvents !== "none",
      cursor: cs.cursor === "pointer" && !(e.parentElement && getComputedStyle(e.parentElement).cursor === "pointer"), bn: e.getAttribute("data-bn") };
    if (INTER[role] && n.visible) gt.push({ bn: n.bn, role: role, name: name });
    if (role === "link" && e.hasAttribute("href")) n.url = e.getAttribute("href");
    if ((e.tagName === "INPUT" || e.tagName === "TEXTAREA") && !/^(checkbox|radio|file)$/i.test(e.type || "")) n.value = e.value;
    if (n.kids.length === 1 && n.kids[0] === name) n.kids = [];
    return n;
  }
  var root = build(document.body);
  var refs = [];
  function stamp(n) {
    var want = mode === "mcp" ? (n.visible && n.pe)
      : (INTER[n.role] || CELL[n.role] || (CONTENT[n.role] && n.name) || (n.cursor && n.role === "generic" && !n.e.closest("a,button,input,select,textarea,[role=button],[role=link]")));
    if (want) {
      var r = n.e[KEY];
      if (mode === "mcp") { if (!r || r.role !== n.role || r.name !== n.name) { r = { role: n.role, name: n.name, ref: "e" + (++window[CNT]) }; n.e[KEY] = r; } }
      else if (!r) { r = { ref: "e" + (++window[CNT]) }; n.e[KEY] = r; }
      n.ref = r.ref;
      refs.push({ ref: r.ref, bn: n.bn, role: n.role, name: n.name, node: n });
    }
    n.kids.forEach(function (k) { if (typeof k !== "string") stamp(k); });
  }
  root.kids.forEach(function (k) { if (typeof k !== "string") stamp(k); });
  var attrs = function (n) {
    var a = n.a, s = "";
    if (a.checked === "true") s += " [checked]"; if (a.checked === "mixed") s += " [checked=mixed]";
    if (a.disabled) s += " [disabled]"; if (a.expanded) s += " [expanded]";
    if (a.focused && mode === "mcp") s += " [active]";
    if (a.level && n.role === "heading") s += " [level=" + a.level + "]";
    if (a.pressed === "true") s += " [pressed]"; if (a.selected) s += " [selected]";
    return s;
  };
  var lines = [];
  var pad = function (d) { return new Array(d + 1).join("  "); };
  if (mode === "mcp") {
    // Distillation (approximate): a nameless generic that holds at most one element is unwrapped.
    var unwrap = function (n) {
      n.kids = [].concat.apply([], n.kids.map(function (k) { return typeof k === "string" ? [k] : unwrap(k); }));
      var elems = n.kids.filter(function (k) { return typeof k !== "string"; });
      if (n.role === "generic" && !n.name && elems.length <= 1 && !(n.cursor && elems.length === 0)) return n.kids;
      return [n];
    };
    var top = [].concat.apply([], root.kids.map(function (k) { return typeof k === "string" ? [k] : unwrap(k); }));
    var visit = function (n, d) {
      if (typeof n === "string") { lines.push(pad(d) + "- text: " + JSON.stringify(n)); return; }
      var key = n.role + (n.name ? " " + JSON.stringify(n.name) : "") + attrs(n) + (n.ref ? " [ref=" + n.ref + "]" + (n.cursor ? " [cursor=pointer]" : "") : "");
      var kids = n.kids.slice(); if (n.value) kids = [n.value];
      var props = n.url !== undefined ? [pad(d + 1) + "- /url: " + n.url] : [];
      if (!kids.length && !props.length) lines.push(pad(d) + "- " + key);
      else if (kids.length === 1 && typeof kids[0] === "string" && !props.length) lines.push(pad(d) + "- " + key + ": " + JSON.stringify(kids[0]));
      else { lines.push(pad(d) + "- " + key + ":"); lines.push.apply(lines, props); kids.forEach(function (k) { visit(k, d + 1); }); }
    };
    top.forEach(function (n) { visit(n, 0); });
  } else {
    // agent-browser -i: only ref'd nodes print; a node without a ref passes its children up at the same indent.
    var count = {};
    refs.forEach(function (r) { if (INTER[r.role]) { var k = r.role + "|" + r.name; count[k] = (count[k] || 0) + 1; } });
    refs.forEach(function (r) {
      if (!INTER[r.role] || (r.name && count[r.role + "|" + r.name] < 2)) return;
      var e = r.node.e, parts = [];
      var id = e.getAttribute("data-testid") ? "data-testid:" + e.getAttribute("data-testid") : e.getAttribute("name") ? "name:" + e.getAttribute("name") : (e.id && !/\\d{3,}/.test(e.id)) ? "id:" + e.id : "";
      if (id) parts.push(id);
      var box = e.closest("tr, li, article");
      if (box) parts.push("in:" + ws(box.innerText).slice(0, 45));
      if (parts.length) r.node.hint = parts.join("; ");
      r.hint = r.node.hint;
    });
    var visitAb = function (n, d) {
      if (typeof n === "string") return;
      if (!n.ref) { n.kids.forEach(function (k) { visitAb(k, d); }); return; }
      var at = [];
      if (n.a.level && n.role === "heading") at.push("level=" + n.a.level);
      if (n.a.checked) at.push("checked=" + n.a.checked);
      if (n.a.expanded !== undefined && /button|combobox|link|menuitem/.test(n.role) && n.e.hasAttribute("aria-expanded")) at.push("expanded=" + !!n.a.expanded);
      if (n.a.selected) at.push("selected");
      if (n.a.disabled) at.push("disabled");
      at.push("ref=" + n.ref);
      var line = pad(d) + "- " + n.role + (n.name ? " " + JSON.stringify(n.name) : "") + " [" + at.join(", ") + "]" + (n.hint ? " hint=" + JSON.stringify(n.hint) : "");
      if (n.value && n.value !== n.name) line += ": " + n.value;
      lines.push(line);
      n.kids.forEach(function (k) { visitAb(k, d + 1); });
    };
    root.kids.forEach(function (k) { visitAb(k, 0); });
  }
  return { text: lines.join("\\n"), refs: refs.map(function (r) { return { ref: r.ref, bn: r.bn, role: r.role, name: r.name, hint: r.hint }; }), gt: gt };
})`;

/** MCP browser_find, ported from playwright-core/src/tools/backend/find.ts: matching lines with 3 lines of context and their ancestor path. */
function mcpFind(snapshot: string, text: string) {
  const lines = snapshot.split("\n");
  const ind = lines.map((l) => l.length - l.trimStart().length);
  const needle = text.toLowerCase();
  const hit = lines.map((l, i) => (l.toLowerCase().includes(needle) ? i : -1)).filter((i) => i >= 0);
  if (!hit.length) return { out: `No matches found for "${text}".`, matches: 0, withRef: 0 };
  const anc = (index: number) => { const r: number[] = []; let d = ind[index]; for (let i = index - 1; i >= 0 && d > 0; i--) if (ind[i] < d) { r.push(i); d = ind[i]; } return r.reverse(); };
  const wins: { s: number; e: number }[] = [];
  for (const l of hit) { const s = Math.max(0, l - 3), e = Math.min(lines.length - 1, l + 3); const last = wins[wins.length - 1]; if (last && s <= last.e + 1) last.e = Math.max(last.e, e); else wins.push({ s, e }); }
  const path = new Set<number>(); for (const m of hit) { path.add(m); for (const a of anc(m)) path.add(a); }
  const snippets = wins.map((w) => { const idx = anc(w.s); for (let i = w.s; i <= w.e; i++) idx.push(i); const out: string[] = []; idx.forEach((x, i) => { if (i > 0 && x > idx[i - 1] + 1 && !path.has(x) && !path.has(idx[i - 1])) out.push(" ".repeat(ind[x]) + "..."); out.push(lines[x]); }); return out.join("\n"); });
  const out = `Found ${hit.length} match${hit.length === 1 ? "" : "es"} for "${text}":\n\n` + snippets.join("\n\n----\n\n");
  return { out, matches: hit.length, withRef: hit.filter((i) => /\[ref=e\d+\]/.test(lines[i])).length };
}

/** Line diff size (added + removed) by LCS. */
function diffLines(a: string, b: string): number {
  const x = a.split("\n"), y = b.split("\n");
  const m = x.length, n = y.length;
  let prev = new Uint16Array(n + 1), cur = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) { for (let j = 1; j <= n; j++) cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]); [prev, cur] = [cur, prev]; cur.fill(0); }
  const lcs = prev[n];
  return (m - lcs) + (n - lcs);
}

async function main() {
  const { annotate, readFacts, findText } = await imp("src/explore/page.ts");
  const { tickState } = await imp("src/agent/guards.ts");
  const { stableIdentity } = await imp("src/agent/identity.ts");
  const { GREENLEAF_LOGIN } = await imp("src/bench/sites/greenleaf/server.ts");
  const { NORTHWIND_LOGIN } = await imp("src/bench/sites/northwind/server.ts");
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const results: Record<string, unknown>[] = [];
  const stability: Record<string, unknown>[] = [];
  const finds: Record<string, unknown>[] = [];
  const dups: Record<string, unknown>[] = [];

  /** Stamp data-bn (the backend DOM node id) on every element Chromium's accessibility tree names, and return roles/names/states by id. */
  async function tag(page: any, cdp: any): Promise<Ax> {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const ax: Ax = {};
    const ids: number[] = [];
    for (const n of nodes) {
      const role = n.role?.value ?? "";
      if (!n.backendDOMNodeId || n.ignored || /^(StaticText|InlineTextBox|RootWebArea|LineBreak)$/.test(role)) continue;
      const p: Record<string, any> = Object.fromEntries((n.properties ?? []).map((x: any) => [x.name, x.value?.value]));
      ax[n.backendDOMNodeId] = { role, name: n.name?.value ?? "", checked: p.checked === undefined ? undefined : String(p.checked), expanded: p.expanded, level: p.level, pressed: p.pressed === undefined ? undefined : String(p.pressed), selected: p.selected, disabled: p.disabled, focused: p.focused };
      ids.push(n.backendDOMNodeId);
    }
    await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeIds } = await cdp.send("DOM.pushNodesByBackendIdsToFrontend", { backendNodeIds: ids });
    await Promise.all(nodeIds.map((id: number, i: number) => (id ? cdp.send("DOM.setAttributeValue", { nodeId: id, name: "data-bn", value: String(ids[i]) }).catch(() => {}) : null)));
    return ax;
  }

  /** The explore loop's tree, exactly as afterSnapshot gets it (loop.ts: tickState, cut at 16,000 chars) and annotate() turns it into refs. */
  async function appTree(page: any) {
    const whole = tickState(await page.locator("body").ariaSnapshot({ timeout: 5000 }));
    const snapshot = whole.slice(0, 16000) + (whole.length > 16000 ? "\n(page continues; scroll to see more)" : "");
    const a = annotate(snapshot) as { tree: string; refs: Map<string, Ref> };
    return { ...a, wholeLen: whole.length };
  }

  /** What each app ref hits on the live page, resolved the way loop.ts does (role + exact name, nth among the visible ones). */
  async function resolveApp(page: any, refs: Map<string, Ref>) {
    const out = new Map<string, string | null>();
    for (const [ref, r] of refs) {
      try {
        const named = page.getByRole(r.role, { name: r.name, exact: true });
        const total = await named.count();
        const shown = total > 1 ? named.and(page.locator(":visible")) : named;
        const count = total > 1 ? await shown.count() : total;
        const pick = !!r.nth && count > 1;
        const target = pick ? shown.nth(r.nth! - 1) : count === 1 && total > 1 ? shown : named;
        const ok = pick ? r.nth! <= count : (await target.count()) === 1 && (await target.isVisible());
        out.set(ref, ok ? await target.getAttribute("data-bn", { timeout: 1000 }) : null);
      } catch { out.set(ref, null); }
    }
    return out;
  }

  async function snap(id: string, page: any, cdp: any, save = true) {
    const ax = await tag(page, cdp);
    const app = await appTree(page);
    const pw = await page.locator("body").ariaSnapshot({ timeout: 5000 });
    const facts = await readFacts(page);
    const mcp: WalkOut = await page.evaluate(`${WALK}(${JSON.stringify({ ax, mode: "mcp" })})`);
    const ab: WalkOut = await page.evaluate(`${WALK}(${JSON.stringify({ ax, mode: "ab" })})`);
    const appHit = await resolveApp(page, app.refs);
    if (save) for (const [k, v] of [["app", app.tree], ["pw", pw], ["mcp", mcp.text], ["ab", ab.text]] as const) writeFileSync(path.join(OUT, `${id}.${k}.txt`), v);
    return { ax, app, pw, facts, mcp, ab, appHit };
  }

  async function measure(id: string, label: string, page: any, cdp: any) {
    const s = await snap(id, page, cdp);
    const gt = s.mcp.gt;
    const gtSet = new Set(gt.map((g) => g.bn));
    const hit = new Set([...s.appHit.values()].filter(Boolean));
    const unresolved = [...s.appHit.values()].filter((v) => !v).length;
    // nth agreement: the k-th app ref with a role+name must hit the k-th visible control with that role+name in DOM order.
    const order = new Map<string, string[]>();
    for (const g of gt) { const k = g.role + "|" + g.name; order.set(k, [...(order.get(k) ?? []), g.bn!]); }
    let nthWrong = 0;
    for (const [ref, r] of s.app.refs) { if (!r.nth) continue; const want = order.get(r.role + "|" + r.name)?.[r.nth - 1]; if (want && s.appHit.get(ref) && s.appHit.get(ref) !== want) nthWrong++; }
    const mcpRefSet = new Set(s.mcp.refs.map((r) => r.bn));
    const abRefSet = new Set(s.ab.refs.map((r) => r.bn));
    const row = {
      id, label, controls: gt.length,
      appChars: s.app.tree.length, appWhole: s.app.wholeLen, pwChars: s.pw.length, mcpChars: s.mcp.text.length, abChars: s.ab.text.length, factsChars: JSON.stringify(s.facts).length,
      appRefs: s.app.refs.size, appCovered: [...gtSet].filter((b) => hit.has(b)).length, appUnresolved: unresolved, appNthWrong: nthWrong,
      mcpRefs: s.mcp.refs.length, mcpCovered: [...gtSet].filter((b) => mcpRefSet.has(b)).length,
      abRefs: s.ab.refs.length, abCovered: [...gtSet].filter((b) => abRefSet.has(b)).length,
    };
    results.push(row);
    console.log(JSON.stringify(row));
    return s;
  }

  /** Refs from the first snapshot used after the change: same control, a different control (misdirected), or gone. Controls only. */
  function replayRefs(before: Map<string, string | null>, after: Map<string, string | null>, controls: Set<string | null>) {
    let same = 0, moved = 0, gone = 0;
    for (const [ref, bn] of before) {
      if (!bn || !controls.has(bn)) continue;
      const now = after.get(ref);
      if (now === undefined || now === null) gone++; else if (now === bn) same++; else moved++;
    }
    const keptRef = (() => { const inv = new Map([...after].filter(([, b]) => b).map(([r, b]) => [b, r])); let k = 0, n = 0; for (const [ref, bn] of before) { if (!bn || !controls.has(bn) || !inv.has(bn)) continue; n++; if (inv.get(bn) === ref) k++; } return `${k}/${n}`; })();
    return { same, misdirected: moved, gone, refUnchangedForSurvivors: keptRef };
  }

  async function change(id: string, label: string, page: any, cdp: any, act: () => Promise<void>) {
    const a = await snap(id + "-before", page, cdp, false);
    await act();
    await page.waitForTimeout(300);
    const b = await snap(id + "-after", page, cdp, true);
    const controls = new Set(a.mcp.gt.map((g) => g.bn));
    const m = (w: WalkOut) => new Map(w.refs.map((r) => [r.ref, r.bn] as [string, string | null]));
    const row = {
      id, label,
      app: replayRefs(a.appHit, b.appHit, controls), mcp: replayRefs(m(a.mcp), m(b.mcp), controls), ab: replayRefs(m(a.ab), m(b.ab), controls),
      diffLines: { app: diffLines(a.app.tree, b.app.tree), mcp: diffLines(a.mcp.text, b.mcp.text), ab: diffLines(a.ab.text, b.ab.text), pwNoRefs: diffLines(a.pw, b.pw) },
      afterLines: { app: b.app.tree.split("\n").length, mcp: b.mcp.text.split("\n").length, ab: b.ab.text.split("\n").length },
    };
    stability.push(row);
    console.log(JSON.stringify(row));
  }

  async function find(id: string, page: any, cdp: any, q: string) {
    const s = await snap(id + "-find", page, cdp, false);
    const appHits: string[] = await findText(page, q, s.app.refs);
    const appOut = "Found: " + JSON.stringify(appHits);
    const refsGiven = appHits.map((h) => /^\[(e\d+)\]/.exec(h)?.[1]).filter(Boolean) as string[];
    const mf = mcpFind(s.mcp.text, q);
    const row = { id, q, app: { hits: appHits.length, withRef: refsGiven.length, distinctRefs: new Set(refsGiven).size, chars: appOut.length }, mcp: { matches: mf.matches, withRef: mf.withRef, chars: mf.out.length }, appSample: appHits.slice(0, 3), mcpSample: mf.out.split("\n").slice(0, 8) };
    finds.push(row);
    console.log(JSON.stringify(row));
  }

  /** Duplicate role+name groups: what each scheme gives the model to tell them apart, and the replay address the app saves (stableIdentity). */
  async function duplicates(id: string, page: any, cdp: any) {
    const s = await snap(id + "-dups", page, cdp, false);
    const groups = new Map<string, string[]>();
    for (const g of s.mcp.gt) { const k = g.role + "|" + g.name; groups.set(k, [...(groups.get(k) ?? []), g.bn!]); }
    for (const [k, bns] of groups) {
      if (bns.length < 2) continue;
      const [role, name] = k.split("|");
      const hints = s.ab.refs.filter((r) => r.role === role && r.name === name).map((r) => r.hint ?? "");
      let ids = 0; const sample: string[] = [];
      for (const bn of bns.slice(0, 8)) {
        const css = await stableIdentity(page, page.locator(`[data-bn="${bn}"]`), role, name).catch(() => null);
        if (css) { ids++; if (sample.length < 2) sample.push(css); }
      }
      const appNth = [...s.app.refs.values()].filter((r) => r.role === role && r.name === name && r.nth).length;
      const row = { id, control: `${role} "${name}"`, count: bns.length, appRefsWithNth: appNth, abUniqueHints: new Set(hints.filter(Boolean)).size, abHintSample: hints.slice(0, 2), appReplayIdentityFound: `${ids}/${Math.min(8, bns.length)}`, appReplaySample: sample };
      dups.push(row);
      console.log(JSON.stringify(row));
    }
  }

  // ---------------- Greenleaf ----------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await page.goto(GL + "/", { waitUntil: "load" });
    await measure("gl-home", "Greenleaf home", page, cdp);
    await change("gl-home-menu", "Greenleaf home: open Account menu", page, cdp, () => page.click("#account-btn"));
    await page.keyboard.press("Escape");
    await page.goto(GL + "/p/orange-1kg", { waitUntil: "load" });
    await measure("gl-product", "Greenleaf product /p/orange-1kg", page, cdp);
    await change("gl-product-tab", "Greenleaf product: Delivery tab", page, cdp, () => page.click("#tab-delivery"));
    await page.click("#add-to-cart");
    // Sign in (values imported from the fixture server, never printed).
    await page.goto(GL + "/login?next=%2Fcheckout", { waitUntil: "load" });
    await page.fill("#email", GREENLEAF_LOGIN.user);
    await page.fill("#password", GREENLEAF_LOGIN.password);
    await Promise.all([page.waitForURL((u: URL) => u.pathname === "/checkout"), page.click('form[action="/login"] button[type=submit]')]);
    await page.waitForLoadState("load");
    await measure("gl-cart", "Greenleaf /checkout Cart step", page, cdp);
    await page.click("#cart-next");
    await measure("gl-delivery", "Greenleaf /checkout Delivery step", page, cdp);
    await change("gl-delivery-tick", "Delivery: tick 'Deliver to a different person?'", page, cdp, () => page.check("#other-person"));
    await find("gl-delivery", page, cdp, "Continue");
    await page.uncheck("#other-person");
    await page.fill("#fullname", "Test Person"); await page.fill("#street", "1 Test Street"); await page.fill("#city", "Testville"); await page.fill("#postcode", "110001");
    await page.click("#delivery-next");
    await page.waitForSelector("#step-payment:not([hidden])");
    await measure("gl-payment", "Greenleaf /checkout Payment step", page, cdp);
    await find("gl-payment", page, cdp, "Cash on delivery");
    await change("gl-payment-radio", "Payment: tick 'Test card' radio", page, cdp, () => page.check("#pay-card"));
    await change("gl-payment-radio2", "Payment: back to 'Cash on delivery'", page, cdp, () => page.check("#pay-cod"));
    // Never: #place-order.
    // Synthetic large listing: the home page with 220 product cards, each with its own "Add to cart", and one control at the very end.
    await page.goto(GL + "/", { waitUntil: "load" });
    await page.evaluate(`(function () {
      var ul = document.querySelector("ul.cards"), h = "";
      for (var i = 1; i <= 220; i++) h += '<li><a href="/p/item-' + i + '">Pantry item ' + i + '</a><p>$' + (i % 9 + 1) + '.50</p><button type="button">Add to cart</button></li>';
      ul.insertAdjacentHTML("beforeend", h);
      ul.insertAdjacentHTML("afterend", '<button type="button" id="load-more">Load more products</button>');
    })()`);
    await measure("gl-big", "SYNTHETIC: Greenleaf home + 220 cards", page, cdp);
    await find("gl-big", page, cdp, "Load more");
    await find("gl-big", page, cdp, "Add to cart");
    await duplicates("gl-big", page, cdp);
    await change("gl-big-menu", "SYNTHETIC big home: open Account menu", page, cdp, () => page.click("#account-btn"));
    await ctx.close();
  }

  // ---------------- Northwind ----------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await page.goto(NW + "/signin?return_to=%2F", { waitUntil: "load" });
    await page.fill("#username", NORTHWIND_LOGIN.user);
    await page.fill("#passphrase", NORTHWIND_LOGIN.password);
    await Promise.all([page.waitForURL((u: URL) => u.pathname === "/"), page.click('form[action="/signin"] button[type=submit]')]);
    await page.goto(NW + "/catalogue/science/physics", { waitUntil: "load" });
    await measure("nw-physics", "Northwind /catalogue/science/physics", page, cdp);
    await change("nw-physics-menu", "Physics: open Profile menu", page, cdp, () => page.click("#profile-btn"));
    await page.goto(NW + "/account/loans", { waitUntil: "load" });
    await measure("nw-loans", "Northwind /account/loans", page, cdp);
    await duplicates("nw-loans", page, cdp);
    await find("nw-loans", page, cdp, "Renew");
    await change("nw-loans-dialog", "Loans: click first Renew (opens dialog)", page, cdp, () => page.locator("[data-renew]").first().click());
    // Never: Confirm renewal.
    await page.goto(NW + "/reserve", { waitUntil: "load" });
    await measure("nw-reserve-room", "Northwind /reserve step 1 (room)", page, cdp);
    await change("nw-reserve-room-radio", "Reserve step 1: tick 'Study room A'", page, cdp, () => page.check("#room-0"));
    await page.click("#room-next");
    await measure("nw-reserve-slot", "Northwind /reserve step 2 (time slot)", page, cdp);
    await find("nw-reserve-slot", page, cdp, "Accessibility");
    await change("nw-reserve-slot-tick", "Reserve step 2: tick 'Accessibility needs'", page, cdp, () => page.check("#needs-access"));
    await page.fill("#access-text", "Step-free entrance");
    await page.check("#slot-2");
    await page.click("#slot-next");
    await page.waitForSelector("#pane-confirm:not([hidden])");
    await measure("nw-reserve-confirm", "Northwind /reserve step 3 (confirm)", page, cdp);
    // Never: #reserve-submit.
    // Synthetic: 60 loans, 60 "Renew" buttons.
    await page.goto(NW + "/account/loans", { waitUntil: "load" });
    await page.evaluate(`(function () {
      var body = document.querySelector("tbody"), h = "";
      for (var i = 3; i <= 60; i++) h += '<tr><td>Library title ' + i + '</td><td>2027-02-' + String(i % 28 + 1).padStart(2, "0") + '</td><td><button type="button" class="action plain">Renew</button></td></tr>';
      body.insertAdjacentHTML("beforeend", h);
    })()`);
    await measure("nw-loans-big", "SYNTHETIC: loans with 60 rows", page, cdp);
    await duplicates("nw-loans-big", page, cdp);
    await find("nw-loans-big", page, cdp, "Renew");
    await ctx.close();
  }

  await browser.close();
  writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ pages: results, stability, finds, dups }, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
