import { afterEach, describe, expect, it } from "vitest";
import { FORM_RETRY_MAX, newMap, observe, type ControlFact, type FieldFact, type ScreenFacts } from "../src/explore/map.js";

// EXPLORE_FORM_RETRY: a form submitted into its own screen's validation messages stays one screen and one open item.
const O = "http://shop.example.test";
const FLAG = "EXPLORE_FORM_RETRY";
const saved = process.env[FLAG];
afterEach(() => { if (saved === undefined) delete process.env[FLAG]; else process.env[FLAG] = saved; });

const fld = (name: string, extra: Partial<FieldFact> = {}): FieldFact => ({ role: "textbox", name, required: true, filled: false, ...extra });
const submit: ControlFact = { role: "button", name: "Continue", region: "main", group: "f", submits: true };
const facts = (path: string, heads: string[], fields: FieldFact[], errors: string[] = []): ScreenFacts =>
  ({ url: O + path, route: O + path, heads, dialog: "", menu: "", tab: "", fields, controls: [submit], errors, signInWall: false });
const person = ["First Name", "Last Name", "Postal Code"].map((n) => fld(n));

function start(fields: FieldFact[] = person, path = "/checkout") {
  const map = newMap("r", O + "/", { scope: { origin: O, pathPrefix: "/" }, budget: { turns: 1, minutes: 1, calls: 1 }, model: "m" });
  const go = (f: ScreenFacts, item?: string) => observe(map, f, { item, steps: [], actions: [], turns: [], commits: false, urlLoaded: !item, shot: () => "shots/1.jpg" });
  go(facts(path, ["Swag Labs"], fields));
  const form = map.frontier.find((i) => i.kind === "form")!;
  form.status = "active";
  return { map, go, form };
}

describe("EXPLORE_FORM_RETRY", () => {
  it("an empty submit that shows an error is the same screen, a validation state, and the item stays open", () => {
    const { map, go, form } = start();
    const r = go(facts("/checkout", ["Error: First Name is required"], person, ["Error: First Name is required"]), form.id);
    expect(map.entries.length).toBe(1);
    expect(r.isNew).toBe(false);
    expect(r.formRetry).toBe("hold");
    expect(map.entries[0].states.some((s) => s.kind === "validation" && s.errors[0] === "Error: First Name is required")).toBe(true);
    expect(form.status).toBe("active");
    expect(map.transitions.length).toBe(1);
  });

  it("a second submit with every field filled lands on a new route: item done, new entry", () => {
    const { map, go, form } = start();
    go(facts("/checkout", ["Error: First Name is required"], person, ["Error: First Name is required"]), form.id);
    const r = go(facts("/overview", ["Overview"], []), form.id);
    expect(r.isNew).toBe(true);
    expect(r.formRetry).toBeUndefined();
    expect(map.entries.length).toBe(2);
    expect(form.status).toBe("done");
    expect(form.into).toBe(r.entry.id);
  });

  const fail = (n: string) => facts("/checkout", [`Error: ${n} is required`], person, [`Error: ${n} is required`]);

  it("a form that names one more missing field per submit keeps going until a submit passes", () => {
    const { map, go, form } = start();
    const seen = ["First Name", "Last Name", "Postal Code"].map((n) => go(fail(n), form.id).formRetry);
    expect(seen).toEqual(["hold", "hold", "hold"]);
    expect(form.status).toBe("active");
    const r = go(facts("/overview", ["Overview"], []), form.id);
    expect(r.isNew).toBe(true);
    expect(form.status).toBe("done");
    expect(map.entries.length).toBe(2);
  });

  it("the same errors twice in a row end the item on the second", () => {
    const { map, go, form } = start();
    expect(go(fail("First Name"), form.id).formRetry).toBe("hold");
    expect(go(fail("First Name"), form.id).formRetry).toBe("spent");
    expect(form.status).toBe("done");
    expect(map.entries.length).toBe(1);
  });

  it("always-different errors end the item at the hard cap", () => {
    const { go, form } = start();
    const seen = Array.from({ length: FORM_RETRY_MAX }, (_, i) => go(fail(`Field ${i}`), form.id).formRetry);
    expect(seen.slice(0, -1).every((s) => s === "hold")).toBe(true);
    expect(seen.at(-1)).toBe("spent");
    expect(form.status).toBe("done");
  });

  it("an error set this item already showed is no progress (A, B, A ends at the third; A, B, A, A would too)", () => {
    const { go, form } = start();
    expect(go(fail("First Name"), form.id).formRetry).toBe("hold");
    expect(go(fail("Last Name"), form.id).formRetry).toBe("hold");
    expect(go(fail("First Name"), form.id).formRetry).toBe("spent");
    expect(form.status).toBe("done");
  });

  it("a message after every field was filled is an outcome, not missing input: spent on the first submit", () => {
    const filled = person.map((f) => ({ ...f, filled: true }));
    const { map, go, form } = start();
    const r = go(facts("/checkout", ["Thanks, we will call you"], filled, ["Thanks, we will call you"]), form.id);
    expect(r.formRetry).toBe("spent");
    expect(form.status).toBe("done");
    expect(map.entries.length).toBe(1);
  });

  it("a hold needs the item to belong to the screen the run is on", () => {
    const { map, go, form } = start();
    const twin = { ...map.entries[0], id: "s2", kind: "step" as const, states: [], instances: [] };
    map.entries.push(twin);
    map.current = "s2";
    const r = go(fail("First Name"), form.id);
    expect(r.entry.id).toBe("s2");
    expect(r.formRetry).toBeUndefined();
    expect(form.status).toBe("done");
  });

  it("flag false: the message makes a new step entry and the item is done, as before", () => {
    process.env[FLAG] = "false";
    const { map, go, form } = start();
    const r = go(facts("/checkout", ["Error: First Name is required"], person, ["Error: First Name is required"]), form.id);
    expect(r.isNew).toBe(true);
    expect(r.entry.kind).toBe("step");
    expect(r.formRetry).toBeUndefined();
    expect(map.entries.length).toBe(2);
    expect(form.status).toBe("done");
  });

  it("a sign-in form and a form with a secret or payment field keep the old behaviour", () => {
    const cases: FieldFact[][] = [
      [fld("Email"), fld("Password")],
      [fld("Name"), fld("Token", { secret: true })],
      [fld("Name"), fld("Card number")],
    ];
    for (const fields of cases) {
      const { map, go, form } = start(fields, "/pay");
      const msg = "Error: required";
      const r = go(facts("/pay", [msg], fields, [msg]), form.id);
      expect(r.formRetry, fields.map((x) => x.name).join()).toBeUndefined();
      expect(r.isNew).toBe(true);
      expect(map.entries.length).toBe(2);
      expect(form.status).toBe("done");
    }
  });
});
