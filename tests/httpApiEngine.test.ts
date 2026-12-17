import { describe, expect, it } from "vitest";
import { fill, mask, varsIn, base64 } from "../src/apiTest/http/vars.js";
import { readPath } from "../src/apiTest/http/path.js";
import { describeCheck, judge, onlyStatus } from "../src/apiTest/http/judge.js";
import { suggestVariants } from "../src/apiTest/http/variants.js";
import { runHttpTest, tryHttp, type HttpRunDeps } from "../src/apiTest/http/run.js";
import { HttpTestDraft, HTTP_MAX_SHOWN, SECRET_NAME, type HttpCheck } from "../src/apiTest/http/schema.js";

const M = (o: Record<string, string>) => new Map(Object.entries(o));
const ans = (o: Partial<{ status: number; headers: { name: string; value: string }[]; body: string; ms: number }> = {}) => ({ status: 200, headers: [], body: "", ms: 10, ...o });

describe("fill", () => {
  it("is single pass: a value holding {{x}} is not expanded again", () => {
    const r = fill("a {{p}} b {{x}}", M({ p: "{{x}}", x: "BOOM" }), "raw");
    expect(r.text).toBe("a {{x}} b BOOM");
  });
  it("reports missing variables once and leaves them", () => {
    const r = fill("{{a}}/{{a}}/{{b}}", M({}), "raw");
    expect(r.missing).toEqual(["a", "b"]);
    expect(r.text).toBe("{{a}}/{{a}}/{{b}}");
  });
  it("json: escapes inside a quoted string, raw when standing alone", () => {
    const vals = M({ s: 'he said "hi"\n\\', n: "42", o: '{"a":1}' });
    expect(JSON.parse(fill('{"msg":"x {{s}} y","n":{{n}},"o":{{o}}}', vals, "json").text)).toEqual({ msg: 'x he said "hi"\n\\ y', n: 42, o: { a: 1 } });
  });
  it("json: an escaped quote before the variable does not end the string", () => {
    expect(JSON.parse(fill('{"a":"q\\" {{s}}"}', M({ s: '"' }), "json").text)).toEqual({ a: 'q" "' });
  });
  it("url: the start is raw, path and query are encoded", () => {
    const v = M({ base: "https://api.x.com:8443/v1", id: "a b/c", q: "x&y=z#", h: "api.x.com:81" });
    expect(fill("{{base}}/users/{{id}}?q={{q}}", v, "url").text).toBe("https://api.x.com:8443/v1/users/a%20b%2Fc?q=x%26y%3Dz%23");
    expect(fill("https://{{h}}/p", v, "url").text).toBe("https://api.x.com:81/p");
    expect(fill("https://{{q}}/p", v, "url").text).toBe("https://x%26y%3Dz%23/p");
  });
  it("varsIn lists names once and never uid", () => {
    expect(varsIn({ url: "{{base}}/{{ id }}/{{uid}}", headers: [{ name: "A", value: "Bearer {{token}}" }], body: '{"a":"{{id}}"}' })).toEqual(["base", "id", "token"]);
  });
});

describe("mask", () => {
  const sec = (name: string, value: string) => ({ name, value });
  it("masks raw, JSON-escaped, percent-encoded and base64 forms", () => {
    const s = 'pa"ss w/rd&1';
    const t = [s, JSON.stringify(s), encodeURIComponent(s), base64(s)].join(" | ");
    const m = mask(t, [sec("pw", s)]);
    expect(m).toBe("{{pw}} | \"{{pw}}\" | {{pw}} | {{pw}}");
  });
  it("masks the base64 of a user:password pair of secrets", () => {
    const m = mask(`Authorization: Basic ${base64("alice:s3cretpw")}`, [sec("user", "alice"), sec("pass", "s3cretpw")]);
    expect(m).not.toContain("YWxpY2U");
    expect(m).toContain("{{user}}:{{pass}}");
  });
  it("longest first, and the inserted {{name}} is never re-masked", () => {
    const m = mask("abcdefgh and abcd", [sec("short", "abcd"), sec("long", "abcdefgh")]);
    expect(m).toBe("{{long}} and {{short}}");
    expect(mask("a tok1 b", [sec("tok1", "tok1")])).toBe("a {{tok1}} b");
  });
  it("does not mask values shorter than 4 characters", () => {
    expect(mask("the 123 and 12", [sec("pin", "123")])).toBe("the 123 and 12");
  });
});

describe("readPath", () => {
  const d = { data: { items: [{ id: 7 }, { id: 8 }], "odd.name": { x: 1 } }, "": 3, list: [1] };
  it("reads paths", () => {
    expect(readPath(d, "data.items[1].id")).toEqual({ found: true, value: 8 });
    expect(readPath(d, '$.data["odd.name"].x')).toEqual({ found: true, value: 1 });
    expect(readPath(d, "$").value).toBe(d);
    expect(readPath(d, "").value).toBe(d);
    expect(readPath([[1, 2]], "[0][1]").value).toBe(2);
  });
  it("never looks at the prototype", () => {
    for (const p of ["__proto__", "constructor", "constructor.name", "data.constructor", "data.__proto__.x", "toString", "list.length", "data.items.length", 'data["constructor"]', "list[0].toFixed"]) {
      expect(readPath(d, p).found, p).toBe(false);
    }
    expect(readPath(JSON.parse('{"__proto__":{"a":1}}'), "__proto__.a")).toEqual({ found: true, value: 1 });
    expect(({} as any).a).toBeUndefined();
  });
  it("an unreadable path gives a problem", () => {
    for (const p of ["a[", "a[x]", "a..b", "a.", '["x', "a[-1]"]) {
      const r = readPath(d, p);
      expect(r.found).toBe(false);
      expect(r.problem, p).toBeTruthy();
    }
    expect(readPath(d, "nope").problem).toBeUndefined();
  });
});

describe("judge", () => {
  const j = (c: HttpCheck, a = ans()) => judge([c], a)[0];
  it("describes checks in plain sentences", () => {
    expect(describeCheck({ on: "json", path: "data.email", is: "type", value: "text" })).toBe("data.email is text");
    expect(describeCheck({ on: "status", value: "401,403" })).toBe("Status is 401 or 403");
  });
  it("status", () => {
    expect(j({ on: "status", value: "2xx" }, ans({ status: 204 })).ok).toBe(true);
    expect(j({ on: "status", value: "401,403" }, ans({ status: 403 })).ok).toBe(true);
    expect(j({ on: "status", value: "200" }, ans({ status: 201 })).ok).toBe(false);
  });
  it("is strict about types", () => {
    const a = ans({ body: '{"n":5,"s":"5","t":true}' });
    expect(j({ on: "json", path: "n", is: "equals", value: "5" }, a).ok).toBe(false);
    expect(j({ on: "json", path: "s", is: "equals", value: 5 }, a).ok).toBe(false);
    expect(j({ on: "json", path: "t", is: "equals", value: "true" }, a).ok).toBe(false);
    expect(j({ on: "json", path: "n", is: "equals", value: 5 }, a).ok).toBe(true);
  });
  it("json checks on a non-JSON body fail, including absent", () => {
    for (const body of ["<html>", "", "   "]) {
      for (const c of [{ on: "json", path: "a", is: "absent" }, { on: "json", path: "a", is: "present" }, { on: "json", path: "", is: "notEmpty" }, { on: "json", path: "a", is: "type", value: "null" }] as HttpCheck[]) {
        const r = j(c, ans({ body }));
        expect(r.ok, `${body}|${c.is}`).toBe(false);
        expect(r.actual).toBe("the answer is not JSON");
      }
    }
  });
  it("absent passes only when the path is readable and missing", () => {
    const a = ans({ body: '{"a":null}' });
    expect(j({ on: "json", path: "a", is: "absent" }, a).ok).toBe(false);
    expect(j({ on: "json", path: "b", is: "absent" }, a).ok).toBe(true);
    expect(j({ on: "json", path: "b[", is: "absent" }, a).ok).toBe(false);
  });
  it("contains: substring for text, membership for lists, nothing else", () => {
    const a = ans({ body: '{"s":"hello","l":[1,"a"],"n":12345,"o":{"k":1}}' });
    expect(j({ on: "json", path: "s", is: "contains", value: "ell" }, a).ok).toBe(true);
    expect(j({ on: "json", path: "s", is: "contains", value: 1 }, a).ok).toBe(false);
    expect(j({ on: "json", path: "l", is: "contains", value: "a" }, a).ok).toBe(true);
    expect(j({ on: "json", path: "l", is: "contains", value: "1" }, a).ok).toBe(false);
    expect(j({ on: "json", path: "n", is: "contains", value: "23" }, a).ok).toBe(false);
    expect(j({ on: "json", path: "o", is: "contains", value: "k" }, a).ok).toBe(false);
  });
  it("notEmpty", () => {
    const a = ans({ body: '{"s":" ","e":"","l":[],"l2":[0],"o":{},"o2":{"a":1},"z":0,"f":false,"nl":null}' });
    const ne = (p: string) => j({ on: "json", path: p, is: "notEmpty" }, a).ok;
    expect(["s", "e", "l", "o", "nl", "missing"].map(ne)).toEqual([false, false, false, false, false, false]);
    expect(["l2", "o2", "z", "f"].map(ne)).toEqual([true, true, true, true]);
  });
  it("count, type, header, text, time", () => {
    const a = ans({ body: '{"l":[1,2],"s":"x"}', headers: [{ name: "Content-Type", value: "Application/JSON; charset=utf-8" }], ms: 50 });
    expect(j({ on: "json", path: "l", is: "count", value: 2 }, a).ok).toBe(true);
    expect(j({ on: "json", path: "s", is: "count", value: 1 }, a).ok).toBe(false);
    expect(j({ on: "json", path: "l", is: "type", value: "list" }, a).ok).toBe(true);
    expect(j({ on: "header", name: "content-type", value: "application/json" }, a).ok).toBe(true);
    expect(j({ on: "header", name: "x-nope", value: "" }, a).ok).toBe(false);
    expect(j({ on: "text", is: "contains", value: '"s"' }, a).ok).toBe(true);
    expect(j({ on: "text", is: "lacks", value: "zzz" }, a).ok).toBe(true);
    expect(j({ on: "time", maxMs: 49 }, a).ok).toBe(false);
    expect(j({ on: "time", maxMs: 50 }, a).ok).toBe(true);
  });
  it("cuts actual to 200 characters", () => {
    const r = j({ on: "json", path: "a", is: "present" }, ans({ body: JSON.stringify({ a: "x".repeat(1000) }) }));
    expect(r.actual.length).toBeLessThanOrEqual(200);
  });
  it("onlyStatus", () => {
    expect(onlyStatus([{ on: "status", value: "2xx" }, { on: "time", maxMs: 5 }])).toBe(true);
    expect(onlyStatus([{ on: "status", value: "2xx" }, { on: "json", path: "a", is: "present" }])).toBe(false);
  });
});

describe("suggestVariants", () => {
  const base = (o: Partial<HttpTestDraft["request"]>): HttpTestDraft => ({
    title: "Get user",
    request: { method: "GET", url: "https://api.x.com/users/42", headers: [{ name: "Authorization", value: "Bearer {{token}}" }], ...o },
    checks: [{ on: "status", value: "200" }], save: [{ name: "x", path: "a" }], source: "person",
  });
  it("auth and id variants", () => {
    const v = suggestVariants(base({}), ["token"]);
    expect(v.map((x) => x.title)).toEqual(["Get user (without the Authorization header)", "Get user (with a wrong Authorization)", "Get user (an id that does not exist)"]);
    expect(v[0].request.headers).toEqual([]);
    expect(v[1].request.headers[0].value).toBe("Bearer not-a-real-value");
    expect(v[2].request.url).toBe("https://api.x.com/users/999999999");
    expect(v.every((x) => x.source === "convention" && x.save.length === 0)).toBe(true);
    expect(v[0].checks).toEqual([{ on: "status", value: "401,403" }]);
    expect(v[2].checks).toEqual([{ on: "status", value: "404" }]);
  });
  it("a query credential and a uuid", () => {
    const v = suggestVariants(base({ headers: [], url: "https://a.com/o/123e4567-e89b-12d3-a456-426614174000?api_key={{k}}&x=1" }), ["k"]);
    expect(v[0].request.url).toBe("https://a.com/o/123e4567-e89b-12d3-a456-426614174000?x=1");
    expect(v[1].request.url).toContain("api_key=not-a-real-value&x=1");
    expect(v[2].request.url).toContain("00000000-0000-4000-8000-000000000000?");
  });
  it("body variants keep {{vars}} and stay under 6", () => {
    const v = suggestVariants(base({ method: "POST", url: "https://a.com/users", body: '{"name":"{{uid}}","age":{{age}},"x":1}' }), ["token"]);
    expect(v.length).toBeLessThanOrEqual(6);
    const bodies = v.map((x) => x.request.body);
    expect(bodies).toContain('{"age":{{age}},"x":1}');
    expect(bodies).toContain('{"name":"{{uid}}","x":1}');
    expect(bodies).toContain("{ this is not json");
    expect(v.find((x) => x.title.includes("without \"name\""))!.checks).toEqual([{ on: "status", value: "4xx" }]);
  });
  it("nothing to suggest for a plain public GET", () => {
    expect(suggestVariants(base({ headers: [], url: "https://a.com/health" }), [])).toEqual([]);
  });
});

// ---- running ---------------------------------------------------------------------------------------------------

const draft = (o: Partial<HttpTestDraft> & { url?: string; method?: any; headers?: any; body?: string } = {}): HttpTestDraft & { id: string } => ({
  id: "t1", title: "T", source: "person", save: [], checks: [{ on: "status", value: "2xx" }],
  request: { method: o.method ?? "GET", url: o.url ?? "https://api.test/x", headers: o.headers ?? [], ...(o.body !== undefined ? { body: o.body } : {}) },
  ...(o.checks ? { checks: o.checks } : {}), ...(o.save ? { save: o.save } : {}),
});
const deps = (o: Partial<HttpRunDeps> & { values?: Record<string, string>; secrets?: string[] } = {}): HttpRunDeps => ({
  values: M(o.values ?? {}), secretNames: new Set(o.secrets ?? []), uid: "U1", writeHosts: o.writeHosts ?? [], allowPrivate: false, send: o.send,
});
const reply = (r: Partial<{ status: number; headers: { name: string; value: string }[]; body: string; bytes: number; ms: number }> = {}) => async () => ({ status: 200, headers: [], body: "", bytes: 0, ms: 5, ...r });

describe("runHttpTest: variables and the write guard", () => {
  it("a missing variable sends nothing", async () => {
    let called = 0;
    const r = await runHttpTest(draft({ url: "https://api.test/{{id}}" }), deps({ send: async () => { called++; return { error: "x" }; } }));
    expect(called).toBe(0);
    expect(r.status).toBe("error");
    expect(r.summary).toContain("{{id}}");
    expect(r.exchange).toBeUndefined();
  });
  it("uid is filled", async () => {
    let url = "";
    await runHttpTest(draft({ url: "https://api.test/{{uid}}" }), deps({ send: async (q) => { url = q.url; return reply()(); } }));
    expect(url).toBe("https://api.test/U1");
  });
  const guarded = async (o: { method?: string; url?: string; headers?: any; hosts?: string[] }) => {
    let called = 0;
    const r = await runHttpTest(draft({ method: o.method, url: o.url, headers: o.headers }), deps({ writeHosts: o.hosts ?? [], send: async () => { called++; return reply()(); } }));
    return { r, called };
  };
  it("a change-data method needs a marked host (exact, lower case, with port)", async () => {
    let g = await guarded({ method: "POST", url: "https://api.test/x" });
    expect(g.called).toBe(0);
    expect(g.r.status).toBe("error");
    expect(g.r.summary).toContain("can change data, and api.test is not marked as a test system");
    expect((await guarded({ method: "DELETE", url: "https://api.test/x", hosts: ["api.test"] })).called).toBe(1);
    expect((await guarded({ method: "PUT", url: "https://API.TEST/x", hosts: ["api.test"] })).called).toBe(1);
    expect((await guarded({ method: "POST", url: "https://api.test:8443/x", hosts: ["api.test"] })).called).toBe(0);
    expect((await guarded({ method: "POST", url: "https://api.test:8443/x", hosts: ["api.test:8443"] })).called).toBe(1);
    expect((await guarded({ method: "POST", url: "https://api.test:443/x", hosts: ["api.test"] })).called).toBe(1);
    expect((await guarded({ method: "POST", url: "https://api.test.evil.com/x", hosts: ["api.test"] })).called).toBe(0);
    expect((await guarded({ method: "POST", url: "https://api.test@evil.com/x", hosts: ["api.test"] })).called).toBe(0);
    expect((await guarded({ method: "PATCH", url: "https://api.test/x", hosts: ["API.TEST"] })).called).toBe(0); // writeHosts are stored lower case
  });
  it("reads need no mark", async () => {
    for (const m of ["GET", "HEAD", "OPTIONS"]) expect((await guarded({ method: m })).called).toBe(1);
  });
  it("method-override headers and _method on unmarked hosts", async () => {
    for (const h of ["X-HTTP-Method-Override", "x-method-override", "X-Http-Method"]) {
      const g = await guarded({ headers: [{ name: h, value: "DELETE" }] });
      expect(g.called, h).toBe(0);
      expect(g.r.status).toBe("error");
    }
    expect((await guarded({ url: "https://api.test/x?_method=DELETE" })).called).toBe(0);
    expect((await guarded({ url: "https://api.test/x?a=1&_METHOD=PUT" })).called).toBe(0);
    expect((await guarded({ url: "https://api.test/x?_method=DELETE", hosts: ["api.test"] })).called).toBe(1);
    expect((await guarded({ url: "https://api.test/x?method=DELETE" })).called).toBe(1);
  });
  it("a variable that fills the host is judged after filling", async () => {
    let called = 0;
    const r = await runHttpTest(draft({ method: "POST", url: "{{base}}/x" }), deps({ values: { base: "https://prod.example.com" }, writeHosts: ["staging.example.com"], send: async () => { called++; return reply()(); } }));
    expect(called).toBe(0);
    expect(r.status).toBe("error");
  });
});

describe("runHttpTest: verdicts", () => {
  const run = (d: ReturnType<typeof draft>, r: Parameters<typeof reply>[0], dp = deps()) => runHttpTest(d, { ...dp, send: reply(r) });
  it("passed needs every check ok", async () => {
    const d = draft({ checks: [{ on: "status", value: "200" }, { on: "json", path: "a", is: "equals", value: 1 }] });
    expect((await run(d, { body: '{"a":1}' })).status).toBe("passed");
    const f = await run(d, { body: '{"a":2}' });
    expect(f.status).toBe("failed");
    expect(f.summary).toContain("1 of 2 checks failed");
  });
  it("no answer is an error", async () => {
    const r = await runHttpTest(draft(), { ...deps(), send: async () => ({ error: "The address api.test could not be found." }) });
    expect(r.status).toBe("error");
    expect(r.exchange?.error).toContain("could not be found");
    expect(r.exchange?.response).toBeUndefined();
  });
  it("a thrown send never escapes", async () => {
    const r = await runHttpTest(draft(), { ...deps(), send: async () => { throw new Error("boom with secret"); } });
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain("boom");
  });
  it("401, 407 and 429 nobody expected stay failed even if every check is ok", async () => {
    const d = draft({ checks: [{ on: "text", is: "lacks", value: "zzz" }] });
    const a = await run(d, { status: 401 });
    expect(a.status).toBe("failed");
    expect(a.summary).toContain("token may be missing or expired");
    expect((await run(d, { status: 407 })).status).toBe("failed");
    const c = await run(d, { status: 429 });
    expect(c.status).toBe("failed");
    expect(c.summary).toContain("limit");
    const expected = draft({ checks: [{ on: "status", value: "401,403" }] });
    expect((await run(expected, { status: 401 })).status).toBe("passed");
    expect((await run(draft({ checks: [{ on: "status", value: "4xx" }] }), { status: 429 })).status).toBe("passed");
  });
});

describe("runHttpTest: save", () => {
  it("saves from the full body only when passed, and a missing path fails the test", async () => {
    const dp = deps();
    const d = draft({ save: [{ name: "id", path: "data.id" }] });
    const ok = await runHttpTest(d, { ...dp, send: reply({ body: '{"data":{"id":77}}' }) });
    expect(ok.status).toBe("passed");
    expect(ok.saved).toEqual(["id"]);
    expect(dp.values.get("id")).toBe("77");
    const dp2 = deps();
    const bad = await runHttpTest(d, { ...dp2, send: reply({ body: '{"data":{}}' }) });
    expect(bad.status).toBe("failed");
    expect(bad.summary).toContain("data.id");
    expect(dp2.values.has("id")).toBe(false);
    const dp3 = deps();
    const notPassed = await runHttpTest(draft({ checks: [{ on: "status", value: "201" }], save: [{ name: "id", path: "data.id" }] }), { ...dp3, send: reply({ body: '{"data":{"id":1}}' }) });
    expect(notPassed.status).toBe("failed");
    expect(dp3.values.has("id")).toBe(false);
    const dp4 = deps();
    expect((await runHttpTest(d, { ...dp4, send: reply({ body: '{"data":{"id":null}}' }) })).status).toBe("failed");
  });
  it("a saved secret-looking value is masked from then on, including in this very exchange", async () => {
    const dp = deps();
    const login = draft({ save: [{ name: "session", path: "data.access_token" }, { name: "plain", path: "data.other" }] });
    const body = JSON.stringify({ data: { access_token: "tok-ABCDEF123456", other: "visible-value-1" }, echo: "tok-ABCDEF123456" });
    const r = await runHttpTest(login, { ...dp, send: reply({ body, headers: [{ name: "X-Echo", value: "tok-ABCDEF123456" }] }) });
    expect(dp.secretNames.has("session")).toBe(true);
    expect(dp.secretNames.has("plain")).toBe(false);
    const shown = JSON.stringify(r);
    expect(shown).not.toContain("tok-ABCDEF123456");
    expect(r.exchange!.response!.body).toContain("visible-value-1");
    // chaining: the next test uses it
    let seen = "";
    const use = draft({ url: "https://api.test/me", headers: [{ name: "Authorization", value: "Bearer {{session}}" }] });
    const r2 = await runHttpTest(use, { ...dp, send: async (q) => { seen = q.headers[0].value; return { status: 200, headers: [], body: '{"you":"tok-ABCDEF123456"}', bytes: 5, ms: 1 }; } });
    expect(seen).toBe("Bearer tok-ABCDEF123456");
    expect(r2.exchange!.request.headers[0].value).toBe("Bearer {{session}}");
    expect(JSON.stringify(r2)).not.toContain("tok-ABCDEF123456");
  });
  it("a secret named by the last key of the path", async () => {
    const dp = deps();
    await runHttpTest(draft({ save: [{ name: "x", path: "auth.password" }] }), { ...dp, send: reply({ body: '{"auth":{"password":"hunter2hunter2"}}' }) });
    expect(dp.secretNames.has("x")).toBe(true);
  });
});

describe("runHttpTest: nothing secret is shown", () => {
  const SECRET = "s3cr3t-Value/with+odd\"chars";
  const dp = () => deps({ values: { token: SECRET, user: "alice", base: "https://api.test" }, secrets: ["token"] });
  const t = () => draft({
    url: "{{base}}/p?k={{token}}&u={{user}}",
    headers: [{ name: "Authorization", value: "Bearer {{token}}" }, { name: "X-User", value: "{{user}}" }],
    body: '{"t":"{{token}}","u":"{{user}}"}', method: "GET", checks: [{ on: "text", is: "contains", value: "echo" }, { on: "header", name: "x-echo", value: "s3cr3t" }],
  });
  it("the stored request keeps {{token}} and only non-secret values", async () => {
    const r = await runHttpTest(t(), { ...dp(), send: reply({ body: "echo" }) });
    const q = r.exchange!.request;
    expect(q.url).toBe("https://api.test/p?k={{token}}&u=alice");
    expect(q.headers[0].value).toBe("Bearer {{token}}");
    expect(q.body).toBe('{"t":"{{token}}","u":"alice"}');
  });
  it("the real request does carry the secret", async () => {
    let sent: any;
    await runHttpTest(t(), { ...dp(), send: async (q) => { sent = q; return reply({ body: "echo" })(); } });
    expect(sent.headers[0].value).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(sent.body).t).toBe(SECRET);
    expect(sent.url).toContain(`k=${encodeURIComponent(SECRET)}`);
  });
  it("a server that echoes it back in body, header and error text", async () => {
    const enc = encodeURIComponent(SECRET);
    const body = JSON.stringify({ you_sent: SECRET, url: `/p?k=${enc}`, basic: base64(`alice:${SECRET}`), note: `x${SECRET}y` });
    const r = await runHttpTest(t(), { ...dp(), send: reply({ body, headers: [{ name: "X-Echo", value: `got ${SECRET}` }, { name: "Set-Cookie", value: "sid=abc123; HttpOnly" }] }) });
    const all = JSON.stringify(r);
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(JSON.stringify(SECRET).slice(1, -1));
    expect(all).not.toContain(enc);
    expect(r.exchange!.response!.headers.find((h) => h.name === "Set-Cookie")!.value).toBe("(hidden)");
    expect(r.checks[1].actual).not.toContain("s3cr3t-Value");
    const e = await runHttpTest(t(), { ...dp(), send: async () => ({ error: `could not reach ${SECRET}` }) });
    expect(JSON.stringify(e)).not.toContain(SECRET);
  });
  it("a short secret never reaches the stored request, whatever its length", async () => {
    const d = deps({ values: { pin: "ab" }, secrets: ["pin"] });
    const r = await runHttpTest(draft({ url: "https://api.test/{{pin}}/cab" , headers: [{ name: "X-Pin", value: "{{pin}}" }] }), { ...d, send: reply() });
    expect(r.exchange!.request.url).toBe("https://api.test/{{pin}}/cab");
    expect(r.exchange!.request.headers[0].value).toBe("{{pin}}");
  });
  it("hides secret-named fields of the answer even when unknown", async () => {
    const body = JSON.stringify({ user: "bob", api_key: "unknown-key-9999", nested: { password: "pw-unknown", list: [{ session: "s-1" }] }, token: 12345678 });
    const r = await runHttpTest(draft(), { ...deps(), send: reply({ body, headers: [{ name: "X-Auth-Token", value: "zzzz-unknown" }] }) });
    const b = r.exchange!.response!.body;
    expect(b).toContain('"bob"');
    for (const s of ["unknown-key-9999", "pw-unknown", "s-1", "12345678"]) expect(b).not.toContain(s);
    expect(r.exchange!.response!.headers[0].value).toBe("(hidden)");
  });
  it("hides secret-named fields in a cut (invalid) JSON body too", async () => {
    const body = '{"a":1,"password":"leaky-pass-123","b":"x' + "y".repeat(50);
    const r = await runHttpTest(draft(), { ...deps(), send: reply({ body }) });
    expect(r.exchange!.response!.body).not.toContain("leaky-pass-123");
  });
  it("masks before cutting: a secret split at the cut never shows half", async () => {
    const secret = "TOPSECRET-VALUE-0123456789";
    const body = "a".repeat(HTTP_MAX_SHOWN - 10) + secret + "tail";
    const r = await runHttpTest(draft({ checks: [{ on: "text", is: "contains", value: "tail" }] }), { ...deps({ values: { s: secret }, secrets: ["s"] }), send: reply({ body }) });
    const shown = r.exchange!.response!.body;
    expect(shown).not.toContain("TOPSECRET");
    expect(shown).not.toContain("0123456789");
    expect(shown.length).toBeLessThan(HTTP_MAX_SHOWN + 100);
    expect(r.status).toBe("passed"); // checks ran on the full body
  });
  it("pretty-prints JSON", async () => {
    const r = await runHttpTest(draft(), { ...deps(), send: reply({ body: '{"a":[1,2]}' }) });
    expect(r.exchange!.response!.body).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
  });
  it("tryHttp sends and masks without checks", async () => {
    const ex = await tryHttp(t().request, { ...dp(), send: reply({ body: `x${SECRET}`, status: 500 }) });
    expect(ex.response!.status).toBe(500);
    expect(JSON.stringify(ex)).not.toContain(SECRET);
    const miss = await tryHttp(draft({ url: "https://api.test/{{nope}}" }).request, deps());
    expect(miss.error).toContain("{{nope}}");
    const guard = await tryHttp(draft({ method: "DELETE" }).request, deps());
    expect(guard.error).toContain("not marked as a test system");
  });
});

describe("review findings", () => {
  const deps = (o: Partial<HttpRunDeps>): HttpRunDeps => ({ values: M({}), secretNames: new Set(), uid: "u1", writeHosts: [], allowPrivate: false, ...o });
  const test = (checks: HttpCheck[]): HttpTestDraft => ({ title: "t", request: { method: "GET", url: "https://api.x.com/me", headers: [] }, checks, save: [], source: "person" });
  const answer = (body: string, bytes = body.length) => async () => ({ status: 200, headers: [{ name: "Set-Cookie", value: "sid=COOKIEVALUE" }, { name: "X-Auth-Token", value: "HEADERTOKEN" }], body, bytes, ms: 5 });
  it("checks on or around a token nobody saved do not store the token", async () => {
    const body = JSON.stringify({ authToken: "FRESHTOKEN1", data: { userPassword: "PW-ECHO", name: "Asha" } });
    const r = await runHttpTest(test([
      { on: "json", path: "authToken", is: "present" }, { on: "json", path: "data", is: "present" }, { on: "json", path: "", is: "notEmpty" },
      { on: "json", path: "authToken", is: "contains", value: "FRESH" }, { on: "text", is: "contains", value: "Asha" },
      { on: "header", name: "set-cookie", value: "sid" }, { on: "header", name: "x-auth-token", value: "" },
    ]), deps({ send: answer(body) as any }));
    expect(r.status).toBe("passed");
    expect(JSON.stringify(r)).not.toMatch(/FRESHTOKEN1|PW-ECHO|COOKIEVALUE|HEADERTOKEN/);
    const bad = await runHttpTest(test([{ on: "json", path: "authToken", is: "equals", value: "x" }]), deps({ send: answer(body) as any }));
    expect(bad.status).toBe("failed");
    expect(JSON.stringify(bad)).not.toContain("FRESHTOKEN1");
  });
  it("'does not contain' never passes on an empty or a cut answer, and contains nothing is no check", async () => {
    const lacks: HttpCheck = { on: "text", is: "lacks", value: "error" };
    expect((await runHttpTest(test([lacks]), deps({ send: answer("") as any }))).status).toBe("failed");
    expect((await runHttpTest(test([lacks]), deps({ send: answer("fine", 2_000_000) as any }))).status).toBe("failed");
    expect((await runHttpTest(test([lacks]), deps({ send: answer("fine") as any }))).status).toBe("passed");
    expect(judge([{ on: "json", path: "a", is: "contains", value: "" }], ans({ body: '{"a":"x"}' }))[0].ok).toBe(false);
  });
  it("knows secret names in camel case, and leaves ordinary words alone", () => {
    for (const n of ["authToken", "userPassword", "apiKey", "X-Api-Key", "clientSecret", "sessionId", "Authorization", "refresh_token", "csrfToken"]) expect([n, SECRET_NAME.test(n)]).toEqual([n, true]);
    for (const n of ["author", "keyword", "secretary", "tokenizer", "Content-Type", "sessions", "monkey", "name"]) expect([n, SECRET_NAME.test(n)]).toEqual([n, false]);
  });
  it("an expected value may be a variable: what was created is what is read back", async () => {
    const d = (id: string) => deps({ values: M({ id, name: "Asha" }), send: answer('{"id":7,"name":"Asha Rao","code":"007"}') as any });
    const c: HttpCheck[] = [{ on: "json", path: "id", is: "equals", value: "{{id}}" }, { on: "json", path: "name", is: "equals", value: "{{name}} Rao" }];
    expect((await runHttpTest(test(c), d("7"))).status).toBe("passed");
    expect((await runHttpTest(test(c), d("8"))).status).toBe("failed");
    expect((await runHttpTest(test([{ on: "json", path: "code", is: "equals", value: "{{id}}" }]), d("7"))).status).toBe("failed");
    let sent = 0;
    const none = await runHttpTest(test([{ on: "json", path: "id", is: "equals", value: "{{nope}}" }]), deps({ send: (async () => { sent++; return {}; }) as any }));
    expect([none.status, sent]).toEqual(["error", 0]);
  });
});
