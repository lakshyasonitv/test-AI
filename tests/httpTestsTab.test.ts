import { describe, it, expect } from "vitest";
import {
  addHeader, addRow, answerFields, blankItem, checkFromField, defaultSecret, draftProblem, editRaw, editVtype, hostOf, itemFromDraft, knownValues, mergeImportedVars, moved,
  namesIn, needsEarlier, neededNames, normalizeHost, nextKey, removeRow, rowFrom, scalarOf, setHeader, setJsonIs, setRequest, suggestVarName, suggestedHosts, toDraft,
  valuesToSend, varRowsFrom, varsProblem, varsToSave, withScheme, writeProblem, type Item, type VarRow,
} from "../web/src/pages/projects/httpTests/logic";
import type { HttpTest, HttpTestDraft } from "../src/apiTest/http/schema";

const draft = (over: Partial<HttpTestDraft> = {}): HttpTestDraft => ({
  title: "List users", request: { method: "GET", url: "https://api.example.com/users", headers: [], body: undefined }, checks: [{ on: "status", value: "200" }], save: [], source: "person", ...over,
});
const item = (over: Partial<HttpTestDraft> = {}): Item => itemFromDraft(draft(over), 1, true);
const vr = (name: string, secret: boolean, value: string): VarRow => ({ key: nextKey(), name, secret, value });

describe("typed values keep their type", () => {
  const eq = () => rowFrom({ on: "json", path: "data.count", is: "equals", value: "x" });
  it("a number stays a number", () => {
    const r = editVtype(editRaw(editVtype(eq(), "number"), "5"), "number");
    expect(r.check).toMatchObject({ is: "equals", value: 5 });
    expect(typeof (r.check as { value: unknown }).value).toBe("number");
  });
  it('text "5" stays text', () => {
    const r = editRaw(eq(), "5");
    expect((r.check as { value: unknown }).value).toBe("5");
  });
  it("switching the type re-reads the typed text and keeps it", () => {
    const r = editVtype(editRaw(eq(), "5"), "number");
    expect(r.raw).toBe("5");
    expect((r.check as { value: unknown }).value).toBe(5);
    expect((editVtype(r, "text").check as { value: unknown }).value).toBe("5");
  });
  it("an unfinished number keeps the typed text and flags it, never rewriting it", () => {
    const r = editRaw(editVtype(eq(), "number"), "1.");
    expect(r.raw).toBe("1.");
    expect(r.bad).toBeTruthy();
    expect(draftProblem({ ...item(), rows: [r] })).toBeTruthy();
    expect(editRaw(r, "1.5").bad).toBeUndefined();
  });
  it("true/false and null read as themselves", () => {
    expect(scalarOf("true", "true/false")).toEqual({ ok: true, value: true });
    expect(scalarOf("anything", "null")).toEqual({ ok: true, value: null });
    expect(scalarOf("abc", "number").ok).toBe(false);
  });
  it("count and time are whole numbers", () => {
    const c = setJsonIs(eq(), "count");
    expect(c.check).toMatchObject({ is: "count", value: 0 });
    expect(editRaw(c, "3").check).toMatchObject({ value: 3 });
    expect(editRaw(c, "3.5").bad).toBeTruthy();
    expect(editRaw(rowFrom({ on: "time", maxMs: 100 }), "0").bad).toBeTruthy();
  });
});

describe("a draft keeps what was typed", () => {
  it("does not trim or reformat while editing, only when it is built", () => {
    let it1 = blankItem(1, "api.example.com");
    expect(it1.request.url).toBe("https://api.example.com");
    it1 = setRequest(it1, { url: "  https://x.test/a b " });
    it1 = setRequest(it1, { body: '{"a":1,\n  "b" : 2}  ' });
    expect(it1.request.url).toBe("  https://x.test/a b ");
    expect(it1.request.body).toBe('{"a":1,\n  "b" : 2}  ');
    const d = toDraft(it1);
    expect(d.request.url).toBe("https://x.test/a b");
    expect(d.request.body).toBe('{"a":1,\n  "b" : 2}  ');
  });
  it("leaves blank header rows and an empty body out", () => {
    let i = addHeader(item());
    i = addHeader(setHeader(i, 0, { name: " X-A ", value: " v " }));
    i = setRequest(i, { body: "" });
    const d = toDraft(i);
    expect(d.request.headers).toEqual([{ name: "X-A", value: " v " }]);
    expect("body" in d.request).toBe(false);
  });
  it("needs a title, an address and at least one finished check", () => {
    expect(draftProblem(item())).toBe("");
    expect(draftProblem({ ...item(), title: " " })).toMatch(/title/);
    expect(draftProblem(setRequest(item(), { url: "" }))).toMatch(/address/);
    const one = item();
    expect(draftProblem(removeRow(one, one.rows[0].key))).toMatch(/at least one check/);
    expect(draftProblem(addRow(item(), { on: "text", is: "contains", value: "" }))).toMatch(/text/i);
    expect(draftProblem({ ...item(), save: [{ name: "1bad", path: "id" }] })).toMatch(/name/);
  });
  it("only a typed draft is ticked at first", () => {
    expect(itemFromDraft(draft({ source: "import" }), 1).selected).toBe(false);
    expect(itemFromDraft(draft({ source: "convention" }), 1).selected).toBe(false);
    expect(itemFromDraft(draft({ source: "person" }), 1).selected).toBe(true);
  });
  it("round-trips the checks through the editor unchanged", () => {
    const checks: HttpTestDraft["checks"] = [
      { on: "status", value: "4xx" }, { on: "json", path: "a.b[0]", is: "equals", value: 5 }, { on: "json", path: "a", is: "equals", value: "5" },
      { on: "json", path: "a", is: "equals", value: null }, { on: "json", path: "a", is: "type", value: "list" }, { on: "json", path: "a", is: "count", value: 2 },
      { on: "header", name: "content-type", value: "json" }, { on: "text", is: "lacks", value: "error" }, { on: "time", maxMs: 300 },
    ];
    expect(toDraft(itemFromDraft(draft({ checks }), 1)).checks).toEqual(checks);
  });
  it("withScheme adds https only when there is no scheme", () => {
    expect(withScheme("acme.com")).toBe("https://acme.com");
    expect(withScheme("http://x")).toBe("http://x");
    expect(withScheme("")).toBe("");
  });
});

describe("variables: a secret value never travels to be stored", () => {
  const rows = [vr("baseUrl", false, "https://api.example.com"), vr("apiToken", true, "s3cr3t-VALUE"), vr("password", true, ""), vr("", false, "")];
  it("PUT /vars carries a secret by name only", () => {
    const body = JSON.stringify({ vars: varsToSave(rows) });
    expect(body).not.toContain("s3cr3t-VALUE");
    expect(varsToSave(rows)).toEqual([{ name: "baseUrl", secret: false, value: "https://api.example.com" }, { name: "apiToken", secret: true }, { name: "password", secret: true }]);
  });
  it("send and run carry only secret variables that have a value", () => {
    expect(valuesToSend(rows)).toEqual({ apiToken: "s3cr3t-VALUE" });
    expect(valuesToSend([vr("a", false, "plain")])).toEqual({});
  });
  it("a loaded secret has no value, and a typed one survives a reload of the list", () => {
    const fresh = varRowsFrom([{ name: "apiToken", secret: true }, { name: "baseUrl", secret: false, value: "x" }], rows);
    expect(fresh.find((r) => r.name === "apiToken")?.value).toBe("s3cr3t-VALUE");
    expect(fresh.find((r) => r.name === "baseUrl")?.value).toBe("x");
    expect(varRowsFrom([{ name: "apiToken", secret: true }]).every((r) => r.value === "")).toBe(true);
  });
  it("a name that looks secret is ticked secret by default", () => {
    expect(defaultSecret("api_token")).toBe(true);
    expect(defaultSecret("Authorization")).toBe(true);
    expect(defaultSecret("baseUrl")).toBe(false);
  });
  it("offers names used but not listed, not those a test saves, not uid", () => {
    const r = item({ request: { method: "GET", url: "{{baseUrl}}/u/{{userId}}/{{uid}}", headers: [{ name: "Authorization", value: "Bearer {{apiToken}}" }], body: undefined } }).request;
    expect(namesIn("{{ a }} {{a}} {{uid}} {{b.c}}")).toEqual(["a", "b.c"]);
    expect(neededNames([r], [{ name: "baseUrl" }], [[{ name: "userId", path: "id" }]])).toEqual(["apiToken"]);
  });
  it("checks names", () => {
    expect(varsProblem([vr("a", false, ""), vr("a", false, "")])).toMatch(/twice/);
    expect(varsProblem([vr("1x", false, "")])).toMatch(/not a good name/);
    expect(varsProblem([vr("uid", false, "")])).toMatch(/always there/);
    expect(varsProblem(rows)).toBe("");
  });
  it("an import fills only what is missing", () => {
    const merged = mergeImportedVars([vr("a", false, "")], [{ name: "a", secret: false, value: "1" }, { name: "auth_token", secret: false, value: "t" }]);
    expect(merged.map((r) => [r.name, r.secret, r.value])).toEqual([["a", false, "1"], ["auth_token", true, "t"]]);
  });
});

describe("test systems", () => {
  it("reads the host of an address, with variables filled in", () => {
    expect(hostOf("https://API.Example.com:8443/x?y=1")).toEqual({ host: "api.example.com:8443" });
    expect(hostOf("{{baseUrl}}/users", { baseUrl: "https://t.example.com" })).toEqual({ host: "t.example.com" });
    expect(hostOf("{{baseUrl}}/users")).toEqual({ unknown: true });
    expect(hostOf("https://{{host}}/x")).toEqual({ unknown: true });
    expect(hostOf("https://api.example.com/{{id}}")).toEqual({ host: "api.example.com" });
    expect(hostOf("https://user:pw@api.example.com/x")).toEqual({ host: "api.example.com" });
  });
  it("a read goes anywhere; a write needs a listed host", () => {
    const r = (method: "GET" | "POST" | "DELETE", url: string) => ({ method, url });
    expect(writeProblem(r("GET", "https://live.example.com/a"), [])).toBe("");
    expect(writeProblem(r("POST", "https://live.example.com/a"), ["test.example.com"])).toMatch(/live\.example\.com is not one of the test systems/);
    expect(writeProblem(r("POST", "https://test.example.com/a"), ["test.example.com"])).toBe("");
    // Another port is another system, as the server sees it.
    expect(writeProblem(r("DELETE", "https://TEST.example.com:8080/a"), ["test.example.com"])).toMatch(/not one/);
    expect(writeProblem(r("DELETE", "https://TEST.example.com:8080/a"), ["test.example.com:8080"])).toBe("");
    expect(writeProblem(r("POST", "https://test.example.com:8080/a"), ["test.example.com:9"])).toMatch(/not one/);
    expect(writeProblem(r("POST", "{{base}}/a"), [], {})).toBe("");
    expect(writeProblem(r("POST", "{{base}}/a"), [], { base: "https://x.example.com" })).toMatch(/x\.example\.com/);
  });
  it("suggests the hosts of writing requests not listed yet", () => {
    const rs = [{ method: "POST" as const, url: "https://a.test/x" }, { method: "GET" as const, url: "https://b.test" }, { method: "PUT" as const, url: "https://a.test/y" }, { method: "PATCH" as const, url: "https://c.test" }];
    expect(suggestedHosts(rs, ["c.test"])).toEqual(["a.test"]);
  });
  it("normalizes a host the way the list keeps it", () => {
    expect(normalizeHost(" https://API.test.example.com/path ")).toBe("api.test.example.com");
    expect(normalizeHost("localhost:3000")).toBe("localhost:3000");
    expect(normalizeHost("not a host")).toBe("");
    expect(normalizeHost("")).toBe("");
  });
  it("knownValues always has uid", () => expect(knownValues([vr("a", false, "1"), vr("b", true, "")])).toEqual({ a: "1", uid: "run" }));
});

describe("the fields of an answer", () => {
  const body = { id: 7, name: "Ann", active: true, nothing: null, "odd.key": 1, tags: ["a", "b"], data: { items: [{ id: 1, deep: { x: { y: { z: 1 } } } }, { id: 2 }] } };
  const f = answerFields(body);
  it("lists paths in the syntax the reader takes", () => {
    const paths = f.map((x) => x.path);
    expect(paths).toContain("id");
    expect(paths).toContain('["odd.key"]');
    expect(paths).toContain("data.items[0].id");
    expect(paths).toContain("tags[0]");
  });
  it("takes only the first item of a list and goes four levels deep", () => {
    const paths = f.map((x) => x.path);
    expect(paths.some((p) => p.includes("[1]"))).toBe(false);
    expect(paths).toContain("data.items[0].deep");
    expect(paths).not.toContain("data.items[0].deep.x.y");
  });
  it("stops at 60", () => {
    const wide = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, i]));
    expect(answerFields(wide)).toHaveLength(60);
    expect(answerFields([1, 2, 3]).map((x) => x.path)).toEqual(["[0]"]);
  });
  it("makes checks from a field: the type decides how a value is kept", () => {
    const id = f.find((x) => x.path === "id")!;
    const name = f.find((x) => x.path === "name")!;
    expect(checkFromField(id, "equals")!.check).toEqual({ on: "json", path: "id", is: "equals", value: 7 });
    expect(checkFromField(id, "equals")!.vtype).toBe("number");
    expect(checkFromField(name, "equals")!.vtype).toBe("text");
    expect(checkFromField(name, "type")!.check).toEqual({ on: "json", path: "name", is: "type", value: "text" });
    expect(checkFromField(f.find((x) => x.path === "tags")!, "type")!.check).toMatchObject({ value: "list" });
    expect(checkFromField(f.find((x) => x.path === "tags")!, "equals")).toBeUndefined();
    expect(checkFromField(f.find((x) => x.path === "nothing")!, "equals")!.check).toMatchObject({ value: null });
    expect(checkFromField(id, "present")!.check).toEqual({ on: "json", path: "id", is: "present" });
  });
  it("suggests a name for Use later", () => {
    expect(suggestVarName("data.items[0].id", [])).toBe("id");
    expect(suggestVarName("data.items[0].id", ["id"])).toBe("id2");
    expect(suggestVarName('["odd.key"]', [])).toBe("value");
  });
});

describe("saved tests", () => {
  const t = (id: string, url: string, save: { name: string; path: string }[] = []): HttpTest => ({ ...draft({ request: { method: "GET", url, headers: [], body: undefined }, save }), id, approvedBy: "a", approvedAt: "x" });
  it("moves one step and stays put at the ends", () => {
    expect(moved(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moved(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
  it("knows a test that needs a value an earlier test saves", () => {
    const a = t("a", "https://x/users", [{ name: "userId", path: "id" }]);
    const b = t("b", "https://x/users/{{userId}}");
    expect(needsEarlier(b, [a, b], [])).toBe(true);
    expect(needsEarlier(b, [a, b], [{ name: "userId" }])).toBe(false);
    expect(needsEarlier(a, [a, b], [])).toBe(false);
  });
});
