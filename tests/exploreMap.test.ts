import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coverage, newMap, observe, reopen, type ControlFact, type ScreenFacts, type FieldFact } from "../src/explore/map.js";
import { scoreMap } from "../src/explore/score.js";

const O = "http://x";
const ctl = (role: string, name: string, region: ControlFact["region"], extra: Partial<ControlFact> = {}): ControlFact => ({ role, name, region, ...extra });
const link = (name: string, path: string, region: ControlFact["region"] = "main") => ctl("link", name, region, { href: O + path });
const fld = (name: string): FieldFact => ({ role: "textbox", name, required: false, filled: false });
const chrome = [ctl("button", "Account", "chrome", { expands: true }), link("Fruits", "/c/fruits", "chrome"), link("Dairy", "/c/dairy", "chrome"), link("Cart", "/checkout", "chrome")];
const page = (path: string, heads: string[], controls: ControlFact[] = [], o: Partial<ScreenFacts> = {}): ScreenFacts =>
  ({ url: O + path, route: O + path, heads, dialog: "", menu: "", tab: "", fields: [], controls: [...chrome, ...controls], errors: [], signInWall: false, ...o });
const prod = ["Decrease quantity", "Increase quantity", "Add to cart", "Check PIN"].map((n) => ctl("button", n, "main"));

it("builds the Greenleaf map and scores it from expected-map.json", () => {
  const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
  const at = (name: string) => map.frontier.find((i) => i.control?.name === name)?.id;
  const go = (f: ScreenFacts, item?: string, o: { loaded?: boolean; commits?: boolean } = {}) =>
    observe(map, f, { item, steps: [], actions: [], turns: [], commits: !!o.commits, urlLoaded: o.loaded ?? true, shot: () => "shots/1.jpg" });
  go(page("/", ["Greenleaf"]));
  go(page("/", ["Greenleaf"], [], { menu: "Account", controls: [...chrome, ctl("menuitem", "Orders", "menu", { href: O + "/account/orders" }), ctl("menuitem", "Addresses", "menu", { href: O + "/account/addresses" })] }), at("Account"), { loaded: false });
  go(page("/account/orders", ["Orders"], [ctl("button", "Browse", "main")]), at("Orders"));
  go(page("/account/addresses", ["Addresses"], [ctl("button", "Add", "main")]), at("Addresses"));
  go(page("/c/fruits", ["Fruits"], [link("Citrus", "/c/fruits/citrus")]), at("Fruits"));
  go(page("/c/fruits/citrus", ["Citrus"], [link("Oranges, 1 kg", "/p/orange-#kg")]), at("Citrus"));
  go(page("/p/orange-#kg", ["Oranges"], prod), at("Oranges, 1 kg"));
  go(page("/c/dairy", ["Dairy"], [link("Next page", "/c/dairy"), link("Milk", "/p/milk"), link("Curd", "/p/curd"), link("Cheese", "/p/cheese")]), at("Dairy"));
  go(page("/c/dairy", ["Dairy"]));                       // ?page=2: same route, same heads
  go(page("/p/milk", ["Milk"], prod), at("Milk"));
  go(page("/search", ["Search"], [link("Oranges", "/p/orange-#kg"), link("Milk", "/p/milk")]));
  const co = (h: string, fields: FieldFact[] = [], controls: ControlFact[] = [], o: Partial<ScreenFacts> = {}) =>
    page("/checkout", ["Checkout", h], controls, { fields, ...o });
  go(co("Cart", [fld("Coupon code")], [ctl("button", "Continue", "main", { group: "f" })]), at("Cart"));
  const days = [1, 2, 3].map((d) => ctl("button", `Day ${d}`, "main"));
  const dFields = ["Full name", "Street", "City", "Different person?"].map(fld);
  const deliv = (extra: FieldFact[] = [], controls: ControlFact[] = days) => co("Delivery", [...dFields, ...extra], [ctl("button", "Next month", "main"), ...controls]);
  go(deliv(), undefined);
  go(deliv([fld("Recipient name"), fld("Recipient phone")]));
  const n = map.entries.length;
  go(deliv([fld("Recipient name"), fld("Recipient phone")], [...days, ctl("button", "Day 31", "main")]), at("Next month"));
  go(deliv([fld("Recipient name"), fld("Recipient phone")], [...days, ctl("button", "Day 31", "main")]), at("Next month"));
  expect(map.entries.length).toBe(n);
  go(co("Payment", [fld("Card number")], [ctl("button", "Place order", "main", { group: "f" })]));
  go(co("Confirmation"), undefined, { commits: true });

  const byRoute = (p: string) => map.entries.filter((e) => e.route === O + p);
  expect(byRoute("/checkout").length).toBe(4);
  const delivery = byRoute("/checkout").find((e) => e.heads[1] === "Delivery")!;
  expect(delivery.states.some((s) => s.kind === "reveal")).toBe(true);
  expect(delivery.fields.find((f) => f.name === "Recipient name")?.revealedBy).toBeTruthy();
  expect(byRoute("/c/dairy").length).toBe(1);
  const product = map.entries.filter((e) => e.route.includes("/p/"));
  expect(product.length).toBe(1);
  expect([product[0].template, product[0].instances.length]).toEqual(["/p/*", 1]);
  expect(map.frontier.filter((i) => i.key.includes("|day #")).length).toBe(1);
  for (const p of ["/account/orders", "/account/addresses", "/search"]) expect(byRoute(p).length).toBe(1);

  const s = scoreMap(map, JSON.parse(readFileSync("src/bench/sites/greenleaf/expected-map.json", "utf8")));
  expect(s.duplicates).toBe(0);
  expect(s.unsupported).toEqual([]);
  expect(s.hardPaths.sameUrl).toBe("4/4");
  expect(s.hardPaths.menuOnly).toBe("reached");
});

it("keeps one form item per screen when a choice reveals more fields", () => {
  const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
  const radios = [ctl("radio", "Test card", "main", { group: "pay" }), ctl("radio", "Cash on delivery", "main", { group: "pay" })];
  const pay = (fields: FieldFact[]) => page("/pay", ["Payment"], radios, { fields });
  const go = (f: ScreenFacts) => observe(map, f, { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "shots/1.jpg" });
  go(pay([fld("Name")]));
  go(pay([fld("Name"), fld("Card number")]));
  const forms = map.frontier.filter((i) => i.kind === "form");
  expect(forms.length).toBe(1);
  expect(forms[0].fields).toEqual(["Card number", "Name"]);
});

it("lists a blocked branch item in coverage with its unlock", () => {
  const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
  map.frontier.push({ id: "i1", key: "B|s1|need|Card number", entry: "s1", kind: "control", via: [], status: "blocked", code: false, tries: 0, turns: 0, why: "secret", unlock: "Card number" });
  expect(coverage(map).blocked).toEqual([{ entry: "s1", item: "i1", label: "B|s1|need|Card number", unlock: "Card number" }]);
});

const fresh = () => newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
const see = (map: ReturnType<typeof fresh>, f: ScreenFacts, item?: string) =>
  observe(map, f, { item, steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "shots/1.jpg" });
const edges = (map: ReturnType<typeof fresh>, from: string, to: string) => map.transitions.filter((t) => t.from === from && t.to === to);

it("back-fills an inferred edge when a linked screen is found later", () => {
  const map = fresh();
  see(map, page("/a", ["A"], [link("X page", "/x")]));
  see(map, page("/b", ["B"], [link("Go", "/x")]));
  see(map, page("/x", ["X"]), map.frontier.find((i) => i.control?.name === "Go")?.id);
  const a = map.entries.find((e) => e.route === O + "/a")!, x = map.entries.find((e) => e.route === O + "/x")!;
  expect(edges(map, a.id, x.id).map((t) => t.inferred)).toEqual([true]);
});

it("adds no edge for a header link, and one edge for an exact-route link seen twice", () => {
  const map = fresh();
  see(map, page("/c/fruits", ["Fruits"]));
  see(map, page("/c/dairy", ["Dairy"], [link("Fruits again", "/c/fruits")]));
  see(map, page("/c/dairy", ["Dairy"], [link("Fruits again", "/c/fruits")]));
  const fruits = map.entries.find((e) => e.route === O + "/c/fruits")!, dairy = map.entries.find((e) => e.route === O + "/c/dairy")!;
  expect(edges(map, dairy.id, fruits.id).length).toBe(1);
  expect(edges(map, fruits.id, dairy.id).length).toBe(0); // Fruits only has the header link to Dairy
});

it("turns a form's Back button into a code item, leaving month arrows and Continue in the form", () => {
  const map = fresh();
  const g = (n: string) => ctl("button", n, "main", { group: "f" });
  see(map, page("/checkout", ["Delivery"], [g("Back"), g("Previous month"), g("Continue")], { fields: [fld("Street")] }));
  const items = map.frontier.filter((i) => i.kind === "control" && i.control?.region === "main");
  expect(items.map((i) => [i.control!.name, i.code])).toEqual([["Back", true]]);
});

it("labels a blocked branch item with its readable label", () => {
  const map = fresh();
  map.frontier.push({ id: "i1", key: "B|s1|need|Card number", entry: "s1", kind: "control", via: [], status: "blocked", code: false, tries: 0, turns: 0, unlock: "Card number", label: "Test card needs Card number" });
  expect(coverage(map).blocked[0].label).toBe("Test card needs Card number");
});

it("classifies a same-URL step by its most specific heading", () => {
  const expected = { screens: [{ id: "room", route: "/reserve", sameUrlStep: "Room" }, { id: "slot", route: "/reserve", sameUrlStep: "Time slot" }], transitions: [], traps: [] };
  const one = (heads: string[]) => {
    const map = fresh();
    see(map, page("/reserve", heads));
    return scoreMap(map, expected).screens.which;
  };
  expect(one(["Reserve a room", "Pick a time slot"])).toEqual(["slot"]);
  expect(one(["Reserve a room", "Choose a room"])).toEqual(["room"]);
});

it("names stuck items in coverage with their reason", () => {
  const map = fresh();
  map.frontier.push({ id: "i1", key: "C|s1|main|button|save", entry: "s1", kind: "control", via: [], status: "stuck", code: false, tries: 0, turns: 0, control: ctl("button", "Save draft", "main"), why: "no progress after 8 turns" });
  expect(coverage(map).stuck).toEqual([{ label: "Save draft", why: "no progress after 8 turns" }]);
});

describe("control-less sibling record pages", () => {
  const rec = (path: string, o: Partial<ScreenFacts>) => page(path, ["Record"], [], o);
  const shape = "h1,p,dl,p";
  const setup = () => {
    const map = fresh();
    see(map, page("/lib/books", ["Books"], [link("Alpha", "/lib/books/alpha"), link("Beta", "/lib/books/beta")]));
    return map;
  };
  const open = (map: ReturnType<typeof fresh>, f: ScreenFacts, name: string) => see(map, f, map.frontier.find((i) => i.control?.name === name)?.id);

  it("groups two siblings with the same shape and labels", () => {
    const map = setup();
    // A record shows its own heading (two pages with the same heading are tabs of one section, not records: see "same headings" below).
    open(map, page("/lib/books/alpha", ["Alpha"], [], { shape, labels: ["Author", "Year"] }), "Alpha");
    open(map, page("/lib/books/beta", ["Beta"], [], { shape, labels: ["Author", "Year"] }), "Beta");
    expect(map.entries.filter((e) => e.route.includes("/lib/books/")).length).toBe(1);
    expect(map.entries.find((e) => e.route.endsWith("/alpha"))!.instances.length).toBe(1);
  });
  it("keeps sibling listings apart when each has its own main links", () => {
    const map = setup();
    open(map, page("/lib/books/alpha", ["List"], [link("One", "/lib/one"), link("Two", "/lib/two")], { shape, labels: [] }), "Alpha");
    open(map, page("/lib/books/beta", ["List"], [link("Three", "/lib/three"), link("Four", "/lib/four")], { shape, labels: [] }), "Beta");
    expect(map.entries.filter((e) => e.route.includes("/lib/books/")).length).toBe(2);
  });
  it("keeps siblings with different shapes apart", () => {
    const map = setup();
    open(map, rec("/lib/books/alpha", { shape: "h1,ul,ul", labels: [] }), "Alpha");
    open(map, rec("/lib/books/beta", { shape: "h1,form,p", labels: [] }), "Beta");
    expect(map.entries.filter((e) => e.route.includes("/lib/books/")).length).toBe(2);
  });
  it("never groups pages that are not siblings", () => {
    const map = setup();
    open(map, rec("/lib/books/alpha", { shape, labels: ["Author"] }), "Alpha");
    see(map, rec("/lib/films/gamma", { shape, labels: ["Author"] }), map.frontier.find((i) => i.control?.name === "Beta")?.id);
    expect(map.entries.filter((e) => /\/(books|films)\/(alpha|gamma)/.test(e.route)).length).toBe(2);
  });
});

it("tries the setup chain and then the full path for a same-URL step", async () => {
  const { attemptPlans } = await import("../src/agent/skills/explore.js");
  const st = (id: string) => ({ id, action: "click" }) as never;
  const map = { startUrl: O + "/", setup: [{ steps: [st("add")], at: "s1" }] };
  const plans = attemptPlans(map, { short: { url: O + "/checkout", steps: [] }, full: [st("cart"), st("next")] });
  expect(plans.map((p) => p.map((w) => `${w.url}:${w.steps.length}`))).toEqual([
    [`${O}/checkout:0`], [`${O}/:2`], [`${O}/:1`, `${O}/checkout:0`], [`${O}/:1`, `${O}/:2`],
  ]);
  // No setup, and a short path that is the start page: the full path adds nothing new.
  expect(attemptPlans({ startUrl: O + "/", setup: [] }, { short: { url: O + "/", steps: [] }, full: [] })).toHaveLength(1);
});

it("reopens a blocked item whose input was supplied, without its stale reason", () => {
  const map = fresh();
  const item = (id: string, unlock: string) => ({ id, key: id, entry: "s1", kind: "control" as const, via: [], status: "blocked" as const, code: false, tries: 0, turns: 0, why: "no test input was supplied", unlock });
  map.frontier.push(item("i1", "Card number"), item("i2", "Other input"));
  expect(reopen(map, ["Card number"])).toBe(1);
  expect(map.frontier[0]).toMatchObject({ status: "open", unlock: "Card number" });
  expect(map.frontier[0].why).toBeUndefined();
  expect(map.frontier[1]).toMatchObject({ status: "blocked", why: "no test input was supplied" });
});

describe("pages that load with an HTTP error status", () => {
  const setup = (status?: number) => {
    const map = fresh();
    see(map, page("/c/arts", ["Arts"], [link("Colour Theory Basics", "/c/arts/colour-theory"), link("Other", "/c/arts/other")]));
    see(map, page("/c/arts/colour-theory", ["Page not found"], [ctl("button", "Home", "main")], { status }), map.frontier.find((i) => i.control?.name === "Colour Theory Basics")?.id);
    return map;
  };
  it("records a 404 as a broken link: no items from it, not counted as a screen", () => {
    const map = setup(404);
    const bad = map.entries.find((e) => e.route.endsWith("/colour-theory"))!;
    expect(bad.status).toBe(404);
    expect(map.frontier.filter((i) => i.entry === bad.id)).toEqual([]);
    expect(map.transitions.some((t) => t.to === bad.id)).toBe(true);
    const c = coverage(map);
    expect(c.broken).toEqual([{ label: "Colour Theory Basics", from: "Arts", route: O + "/c/arts/colour-theory", status: 404 }]);
    expect(c.entries).toBe(map.entries.length - 1);
  });
  it("treats status 200 and an unknown status as a normal screen", () => {
    for (const status of [200, 0, undefined]) {
      const map = setup(status);
      const e = map.entries.find((x) => x.route.endsWith("/colour-theory"))!;
      expect(e.status).toBeUndefined();
      expect(map.frontier.some((i) => i.entry === e.id)).toBe(true);
      expect(coverage(map).broken).toEqual([]);
    }
  });
});

it("a field revealed in the middle of an item keeps the steps taken so far; one revealed by a finished move leaves them to its transition", () => {
  const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
  const form = (fields: FieldFact[], controls: ControlFact[] = []) => page("/ship", ["Delivery"], [ctl("button", "Continue", "main", { group: "f" }), ...controls], { fields });
  const tick = { id: "t", action: "check" as const, target: { role: "checkbox", name: "Different person?" }, value: "true" };
  const go = (f: ScreenFacts, steps: typeof tick[], item?: string) =>
    observe(map, f, { item, steps, actions: [], turns: [], commits: false, urlLoaded: !steps.length, shot: () => "shots/1.jpg" });
  go(form([fld("Name"), fld("Different person?")]), []);
  go(form([fld("Name"), fld("Different person?"), fld("Recipient name")]), [tick]);   // mid-item: no item settled, so no transition
  const state = map.entries[0].states.find((s) => s.kind === "reveal")!;
  expect(state.by).toBe("");
  expect(state.steps).toEqual([tick]);

  const m2 = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
  const first = observe(m2, form([fld("Name")]), { steps: [], actions: [], turns: [], commits: false, urlLoaded: true, shot: () => "shots/1.jpg" });
  m2.frontier.push({ id: "iX", key: "C|x", entry: first.entry.id, kind: "control", via: [], status: "active", code: false, tries: 0, turns: 0 });
  const res = observe(m2, form([fld("Name"), fld("Phone")]), { item: "iX", steps: [tick], actions: ["Ticked it"], turns: [], commits: false, urlLoaded: false, shot: () => "shots/2.jpg" });
  const s2 = res.entry.states.find((s) => s.kind === "reveal")!;
  expect(s2.by).toBe(res.transition!.id);
  expect(s2.steps).toBeUndefined();
});

describe("script links (href #, javascript:)", () => {
  it("an inPage link is a control item keyed by name, open and not collapsed; a normal link stays keyed by href", () => {
    const map = fresh();
    see(map, page("/prod.html", ["Product"], [ctl("link", "Add to cart", "main", { inPage: true }), link("Basket", "/cart.html"), ctl("link", "Log in", "chrome", { inPage: true })]));
    const add = map.frontier.find((i) => i.control?.name === "Add to cart")!;
    expect(add).toMatchObject({ kind: "control", status: "open", code: true, key: "C|s1|main|link|add to cart" });
    expect(add.into).toBeUndefined();
    expect(map.frontier.find((i) => i.control?.name === "Log in")).toMatchObject({ kind: "control", status: "open", key: "C|link|log in" });
    expect(map.frontier.find((i) => i.control?.name === "Basket")).toMatchObject({ kind: "link", key: "L|" + O + "/cart.html" });
  });
});

describe("a modal that holds fields", () => {
  const pageForm = [ctl("button", "Apply", "main", { group: "pf" })];
  const dlg = [ctl("button", "Purchase", "dialog", { group: "m" }), ctl("button", "Close", "dialog", { group: "m" })];
  const withModal = (extra: Partial<ScreenFacts> = {}) => page("/cart", ["Products"], [ctl("button", "Place Order", "main"), ...pageForm, ...dlg],
    { dialog: "Place order", fields: [fld("Coupon")], dialogFields: [fld("Name"), fld("Card")], ...extra });
  it("on first load: the page's form and the modal's form are two items, the screen's fields are the page's, nothing is swallowed wrongly", () => {
    const map = fresh();
    const a = see(map, withModal()).entry;
    expect(a.fields.map((f) => f.name)).toEqual(["Coupon"]);
    const forms = map.frontier.filter((i) => i.kind === "form");
    expect(forms.map((i) => i.key).sort()).toEqual([`F|${a.id}|Coupon`, `F|${a.id}|dialog|Card,Name`]);
    expect(forms.find((i) => i.key.includes("|dialog|"))!.fields).toEqual(["Card", "Name"]);
    expect(forms.find((i) => !i.key.includes("|dialog|"))!.fields).toEqual(["Coupon"]);
    // the page form's own button and the modal's buttons are all swallowed by their forms; the ordinary button stays an item
    expect(map.frontier.some((i) => i.control?.name === "Apply" || i.control?.name === "Purchase" || i.control?.name === "Close")).toBe(false);
    expect(map.frontier.some((i) => i.control?.name === "Place Order")).toBe(true);
  });
  it("the screen keeps its identity when the modal closes or opens", () => {
    const map = fresh();
    const a = see(map, page("/cart", ["Products"], [ctl("button", "Place Order", "main"), ...pageForm], { fields: [fld("Coupon")] })).entry;
    expect(see(map, withModal()).entry.id).toBe(a.id);
    expect(see(map, page("/cart", ["Products"], [ctl("button", "Place Order", "main"), ...pageForm], { fields: [fld("Coupon")] })).entry.id).toBe(a.id);
    expect(map.entries.length).toBe(1);
    expect(map.frontier.filter((i) => i.kind === "form" && !i.key.includes("|dialog|")).length).toBe(1);
  });
  it("a dialog form never merges into the page form, and a later read of the same modal does not add another", () => {
    const map = fresh();
    const a = see(map, withModal()).entry;
    see(map, withModal({ dialogFields: [fld("Name"), fld("Card"), fld("CVV")] }));
    const forms = map.frontier.filter((i) => i.kind === "form");
    expect(forms.length).toBe(2);
    expect(forms.find((i) => i.key.includes("|dialog|"))!.fields).toEqual(["CVV", "Card", "Name"]);
    expect(forms.find((i) => !i.key.includes("|dialog|"))!.fields).toEqual(["Coupon"]);
    expect(a.fields.map((f) => f.name)).toEqual(["Coupon"]);
  });
  it("a modal's grouped buttons do not make a field-holding page a form", () => {
    const map = fresh();
    see(map, page("/x", ["X"], dlg, { dialog: "Order", fields: [fld("Search")], dialogFields: [fld("Name")] }));
    expect(map.frontier.filter((i) => i.kind === "form").map((i) => i.fields)).toEqual([["Name"]]);
  });
});

describe("two steps of one URL", () => {
  it("a read that fits both steps is matched to the screen the run is on", () => {
    const map = fresh();
    const step = (fields: FieldFact[]) => page("/checkout", ["Checkout"], [ctl("button", "Continue", "main", { group: "f" })], { fields });
    const one = see(map, step([fld("Name"), fld("Street")])).entry;
    const two = see(map, step([fld("Name"), fld("Street"), fld("Card")])).entry; // same URL and headings, a superset of the fields: a new screen? no: it fits step one
    expect(two.id).toBe(one.id);
    // make a second entry for the same route/heads by hand (a step the map told apart earlier), then read facts both fit
    map.entries.push({ ...JSON.parse(JSON.stringify(one)), id: "s9", fields: [{ role: "textbox", name: "Name", required: false, filled: false }, { role: "textbox", name: "Street", required: false, filled: false }, { role: "textbox", name: "Card", required: false, filled: false }] });
    map.current = "s9";
    expect(see(map, step([fld("Name"), fld("Street")])).entry.id).toBe("s9");
    map.current = one.id;
    expect(see(map, step([fld("Name"), fld("Street")])).entry.id).toBe(one.id);
  });
});

describe("screen identity: tabs of a section are not records", () => {
  const tabsOf = (path: string, heads: string[]) => page(path, heads, ["Alpha", "Beta", "Gamma"].map((n) => ctl("button", n, "main")));
  const run = (a: string, b: string, headsB: string[]) => {
    const map = fresh();
    see(map, page("/elements/", ["Elements"], [link("One", a), link("Two", b)]));
    see(map, tabsOf(a, ["Button"]), map.frontier.find((i) => i.control?.name === "One")?.id);
    see(map, tabsOf(b, headsB), map.frontier.find((i) => i.control?.name === "Two")?.id);
    return map;
  };
  it("same headings and a word segment: two screens, no template", () => {
    const map = run("/elements/button", "/elements/checkbox", ["Button"]);
    expect(map.entries.filter((e) => e.route.includes("/elements/") && e.route !== O + "/elements/").length).toBe(2);
    expect(map.entries.some((e) => e.template)).toBe(false);
  });
  it("different headings: one template with an instance", () => {
    const map = run("/elements/button", "/elements/checkbox", ["Checkbox"]);
    expect(map.entries.filter((e) => e.route.endsWith("/elements/button"))[0].instances).toEqual([O + "/elements/checkbox"]);
  });
  it("same heads that are only the document title (headSource other) do not make siblings: still one template", () => {
    const map = fresh();
    const titled = (path: string, controls: ControlFact[]) => page(path, ["My Site"], controls, { headSource: "other" });
    const tabs = ["Alpha", "Beta", "Gamma"].map((n) => ctl("button", n, "main"));
    see(map, titled("/elements/", [link("One", "/elements/button"), link("Two", "/elements/checkbox")]));
    see(map, titled("/elements/button", tabs), map.frontier.find((i) => i.control?.name === "One")?.id);
    see(map, titled("/elements/checkbox", tabs), map.frontier.find((i) => i.control?.name === "Two")?.id);
    expect(map.entries.filter((e) => e.route.endsWith("/elements/button"))[0].instances).toEqual([O + "/elements/checkbox"]);
  });
  it("same headings but an id in the address: still one template", () => {
    const map = run("/elements/item-%23", "/elements/item-%23x", ["Button"]);
    expect(map.entries.filter((e) => e.route.includes("/elements/item")).length).toBe(1);
  });
});

it("records a change state for a main-region control that appeared behind an open dialog (TD-223 F7)", () => {
  const map = fresh();
  see(map, page("/cart", ["Cart"], [ctl("button", "Place Order", "main")]));
  see(map, page("/cart", ["Cart"], [ctl("button", "Place Order", "main"), ctl("button", "Delete", "main"), ctl("button", "Purchase", "dialog"), ctl("button", "Close", "dialog")], { dialog: "Place order" }));
  const e = map.entries[0];
  const change = e.states.find((s) => s.kind === "change");
  expect(change?.added).toEqual(["Delete"]);
  expect(change?.behind).toBe(true); // the dialog's own buttons are not part of it
  expect(e.states.some((s) => s.kind === "dialog")).toBe(true);
});

it("the own-remove proof holds on the demoblaze order: cart seen empty, add to cart, cart opened with the order dialog up (TD-223 F7)", async () => {
  const { addedAfterSetup } = await import("../src/agent/ownRemove.js");
  const map = fresh();
  const add = ctl("button", "Add to cart", "main");
  const idOf = (name: string) => map.frontier.find((i) => i.control?.name === name)?.id;
  see(map, page("/", ["Shop"], [add]));
  see(map, page("/checkout", ["Cart"], [ctl("button", "Place Order", "main")]), idOf("Cart"));
  see(map, page("/", ["Shop"], [add]), idOf("Add to cart"));
  const setupAt = map.transitions.length - 1; // the add-to-cart move
  see(map, page("/checkout", ["Cart"], [ctl("button", "Place Order", "main"), ctl("button", "Delete", "main"), ctl("button", "Purchase", "dialog")], { dialog: "Place order" }), idOf("Cart"));
  const cart = map.entries.find((e) => e.route === O + "/checkout")!;
  expect(addedAfterSetup(map, cart.id, "Delete", setupAt)).toBe(true);
  expect(addedAfterSetup(map, cart.id, "Purchase", setupAt)).toBe(false); // the dialog's own button is not the page's change
});
