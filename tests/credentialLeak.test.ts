import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { refreshPageModelAt } from "../src/stages/liveExtend.js";
import { applyCredentials, credentialFieldMap, credentialKindForTarget, lastFillIndexByKind } from "../src/stages/credentials.js";

// The real password used to go to the LAST field whose name held "pass", on any page: a "Password hint"
// box, or the Password of an "Add user" form, got it and the login itself kept an invented one (TD-222).
const CREDS = { username: "me@real.example", password: "RealPw1", secret: true };
const PW = "${env:TEST_PASSWORD}";
const USER = "${env:TEST_USERNAME}";
const fill = (name: string, value = "own", more: object = {}) => ({ action: "fill", target: { role: "textbox", name, ...more }, value }) as any;
const click = (name: string) => ({ action: "click", target: { role: "button", name } }) as any;
const nav = (url: string) => ({ action: "navigate", target: { url } }) as any;
const login = () => [nav("/login"), fill("Email"), fill("Password"), click("Sign in")];
const run = (steps: any[], map?: any) => { applyCredentials(steps, CREDS, "full", undefined, map); return steps.filter((s) => s.action === "fill").map((s) => s.value); };
const field = (inputType: string, label: string) => ({ tag: "input", inputType, label, name: "", placeholder: "", id: "", ariaLabel: "" });
const modelOf = (...forms: any[][]) => ({ baseUrl: "https://x.example", pages: forms.map((fields, i) => ({ url: `https://x.example/${i}`, concepts: [], elements: [], forms: [{ fields }] })) }) as any;

describe("the real password goes to the login only", () => {
  it.each(["Password hint", "New password", "Wi-Fi password"])("not to a later %s box", (name) => {
    expect(run([...login(), click("Profile"), fill(name), click("Save")])).toEqual([USER, PW, "own"]);
  });

  it("not to an Add user form with the same field names, reached by clicks or by address", () => {
    expect(run([...login(), click("Users"), click("Add new"), fill("Email"), fill("Password"), click("Save")])).toEqual([USER, PW, "own", "own"]);
    expect(run([...login(), nav("/admin/users/new"), fill("Email"), fill("Password"), click("Save")])).toEqual([USER, PW, "own", "own"]);
    expect(run([...login(), click("Add new"), fill("Full name"), fill("Email"), fill("Password")])).toEqual([USER, PW, "own", "own", "own"]);
  });

  it("not to any box when the login already holds the references (the recorded login)", () => {
    const steps = [nav("/login"), fill("", USER, { css: "#u" }), fill("", PW, { css: "#p" }), click("Go"), fill("Email"), fill("Password")];
    expect(run(steps)).toEqual([USER, PW, "own", "own"]);
    expect(lastFillIndexByKind(steps).get("password")).toBe(2);
  });

  it("not to a form that asks for a password twice", () => {
    expect(run([nav("/"), fill("Password"), fill("Confirm password"), click("Create")])).toEqual(["own", "own"]);
    expect(run([nav("/settings"), fill("Current password"), fill("New password"), fill("Confirm password")])).toEqual(["own", "own", "own"]);
  });

  it("not to a sign-up form before the login, whatever its address", () => {
    expect(run([nav("/start"), fill("Full name"), fill("Email"), fill("Password"), click("Create"), ...login()])).toEqual(["own", "own", "own", USER, PW]);
  });

  it("not the username to a box on the page after the login", () => {
    expect(run([...login(), fill("Search by email")])).toEqual([USER, PW, "own"]);
  });

  it("a box the page says is plain text is no password, whatever its name", () => {
    const map = credentialFieldMap(modelOf([field("email", "Email"), field("password", "Password")], [field("text", "Password hint")]));
    expect(credentialKindForTarget({ role: "textbox", name: "Password hint" } as any, map)).toBeUndefined();
    expect(credentialKindForTarget({ role: "textbox", name: "Password" } as any, map)).toBe("password");
    expect(run([fill("Password hint"), click("Save")], map)).toEqual(["own"]);
  });

  it("a Passport or Passenger box is no password", () => {
    for (const name of ["Passport number", "Passenger name"]) expect(credentialKindForTarget({ role: "textbox", name } as any)).toBeUndefined();
  });
});

describe("logins that worked still get it", () => {
  it("the second try of a wrong-then-right login, with and without opening the page again", () => {
    expect(run([...login(), fill("Email"), fill("Password"), click("Sign in")])).toEqual(["own", "own", USER, PW]);
    expect(run([...login(), ...login()])).toEqual(["own", "own", USER, PW]);
    expect(run([nav("/"), ...login().slice(1), ...login()])).toEqual(["own", "own", USER, PW]);
  });

  it("a two-screen login", () => {
    expect(run([nav("/login"), fill("Username"), click("Next"), fill("Password"), click("Log in")])).toEqual([USER, PW]);
  });

  it("a login with a company code", () => {
    expect(run([nav("/login"), fill("Company code"), fill("Username"), fill("Password"), click("Log in")])).toEqual(["own", USER, PW]);
  });

  it("a password box drawn as plain text, on a site with no password input at all", () => {
    const map = credentialFieldMap(modelOf([field("text", "Username"), field("text", "Password")]));
    expect(run([fill("Username"), fill("Password"), click("Log in")], map)).toEqual([USER, PW]);
  });

  it("names in other languages", () => {
    for (const name of ["Passwort", "Mot de passe", "Passord"]) expect(credentialKindForTarget({ role: "textbox", name } as any)).toBe("password");
  });
});

describe("the live walk, in a real browser", () => {
  let server: Server; let base = ""; const got: Record<string, string> = {};
  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url!, "http://x");
      for (const [k, v] of url.searchParams) got[`${url.pathname} ${k}`] = v;
      const form = (to: string, button: string) => `<form action="${to}"><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button>${button}</button></form>`;
      res.setHeader("content-type", "text/html");
      res.end(url.pathname === "/login" ? form("/home", "Sign in") : url.pathname === "/users" ? form("/saved", "Save")
        : `<h1>${url.pathname}</h1><form action="/users"><button>Add user</button></form>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); });

  it.each([["invented values", "x@y.example", "invented"], ["references", USER, PW]])("signs in with the account and leaves the next form's own values (%s)", async (_n, user, pw) => {
    for (const k of Object.keys(got)) delete got[k];
    const steps = [nav("/login"), fill("Email", user), fill("Password", pw), click("Sign in"), click("Add user"), fill("Email", "new@user.example"), fill("Password", "NewUser1"), click("Save")]
      .map((s, i) => ({ id: `s${i + 1}`, ...s }));
    await refreshPageModelAt({ baseUrl: base, pages: [] } as any, steps, CREDS, "full");
    expect(got).toMatchObject({ "/home email": CREDS.username, "/home password": CREDS.password, "/saved email": "new@user.example", "/saved password": "NewUser1" });
  }, 60_000);
});
