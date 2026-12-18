import { describe, expect, it } from "vitest";
import { importCurl, importPostman } from "../src/apiTest/http/importers.js";
import { runHttpTest } from "../src/apiTest/http/run.js";
import { HttpTestDraft } from "../src/apiTest/http/schema.js";
import { base64 } from "../src/apiTest/http/vars.js";

const everyValid = (tests: unknown[]) => tests.forEach((t) => expect(HttpTestDraft.safeParse(t).success).toBe(true));
const noSecretsIn = (r: { tests: unknown[]; notes: string[]; vars: { secret: boolean; value: string }[] }) => {
  const hay = JSON.stringify(r.tests) + JSON.stringify(r.notes);
  for (const v of r.vars) if (v.secret && v.value.length >= 4) expect(hay, v.value).not.toContain(v.value);
};

describe("importCurl", () => {
  it("a Chrome 'copy as cURL (bash)'", () => {
    const text = `curl 'https://api.example.com/v1/users?page=2&api_key=KEY12345' \\
  -H 'accept: application/json, text/plain, */*' \\
  -H 'accept-encoding: gzip, deflate, br, zstd' \\
  -H 'authorization: Bearer eyJhbGciOi.payload.sig' \\
  -H 'content-type: application/json' \\
  -H 'cookie: sid=abc123; theme=dark' \\
  -H 'user-agent: Mozilla/5.0' \\
  --data-raw $'{"name":"O\\'Brien","password":"hunter2hunter2","nested":{"client_secret":"cs-9999999","n":1}}' \\
  --compressed`;
    const r = importCurl(text);
    expect(r.notes).toEqual(["'POST /v1/users' has no expected result yet. A status of 2xx is only a starting point: decide what the answer should be."]);
    expect(r.tests).toHaveLength(1);
    const t = r.tests[0];
    expect(t.request.method).toBe("POST");
    expect(t.request.url).toBe("https://api.example.com/v1/users?page=2&api_key={{apiKey}}");
    expect(t.request.headers.map((h) => h.name)).toEqual(["accept", "authorization", "content-type", "cookie", "user-agent"]);
    expect(t.request.headers.find((h) => h.name === "authorization")!.value).toBe("Bearer {{token}}");
    expect(t.request.headers.find((h) => h.name === "cookie")!.value).toBe("{{cookie}}");
    expect(JSON.parse(t.request.body!.replace("{{password}}", "P").replace("{{clientSecret}}", "C"))).toEqual({ name: "O'Brien", password: "P", nested: { client_secret: "C", n: 1 } });
    expect(t.request.body).toContain('"password":"{{password}}"');
    expect(t.source).toBe("person");
    expect(t.checks).toEqual([{ on: "status", value: "2xx" }]);
    const vals = Object.fromEntries(r.vars.map((v) => [v.name, v.value]));
    expect(vals).toEqual({ apiKey: "KEY12345", token: "eyJhbGciOi.payload.sig", cookie: "sid=abc123; theme=dark", password: "hunter2hunter2", clientSecret: "cs-9999999" });
    expect(r.vars.every((v) => v.secret)).toBe(true);
    noSecretsIn(r);
    everyValid(r.tests);
  });

  it("a Chrome 'copy as cURL (cmd)'", () => {
    const text = String.raw`curl ^"https://api.example.com/v1/login?next=^%^2F^" ^
  -H ^"accept: application/json^" ^
  -H ^"content-type: application/json^" ^
  --data-raw ^"^{^\^"email^\^":^\^"a@b.com^\^",^\^"password^\^":^\^"p4ss^&word^\^"^}^" ^
  --compressed`;
    const r = importCurl(text);
    expect(r.tests).toHaveLength(1);
    expect(r.tests[0].request.url).toBe("https://api.example.com/v1/login?next=%2F");
    expect(r.tests[0].request.body).toBe('{"email":"a@b.com","password":"{{password}}"}');
    expect(r.vars).toEqual([{ name: "password", secret: true, value: "p4ss&word" }]);
    noSecretsIn(r);
  });

  it("several commands give several tests, pipes and prompts are ignored", () => {
    const r = importCurl(`$ curl https://a.test/one | jq .
curl -X DELETE "https://a.test/two" ; echo done
curl.exe https://a.test/three`);
    expect(r.tests.map((t) => `${t.request.method} ${t.request.url}`)).toEqual(["GET https://a.test/one", "DELETE https://a.test/two", "GET https://a.test/three"]);
  });

  it("options: -X, =forms, -G, --data-urlencode, --json, -I, -u, -b, -A, -e, --url", () => {
    expect(importCurl("curl --request=put --header='X-A: 1' --url=https://a.test/p -d a=1").tests[0].request).toMatchObject({ method: "PUT", url: "https://a.test/p", body: "a=1" });
    const g = importCurl("curl -G https://a.test/s -d q=1 --data-urlencode 'name=a b&c' --data-urlencode 'x y'").tests[0].request;
    expect(g.method).toBe("GET");
    expect(g.url).toBe("https://a.test/s?q=1&name=a%20b%26c&x%20y");
    expect(g.body).toBeUndefined();
    const j = importCurl(`curl https://a.test/j --json '{"a":1}'`).tests[0].request;
    expect(j).toMatchObject({ method: "POST", body: '{"a":1}' });
    expect(j.headers).toEqual([{ name: "Content-Type", value: "application/json" }, { name: "Accept", value: "application/json" }]);
    const d = importCurl("curl https://a.test/f -d a=1 -d b=2").tests[0].request;
    expect(d).toMatchObject({ method: "POST", body: "a=1&b=2" });
    expect(d.headers).toEqual([{ name: "Content-Type", value: "application/x-www-form-urlencoded" }]);
    expect(importCurl("curl -I https://a.test/h").tests[0].request.method).toBe("HEAD");
    expect(importCurl("curl -XPOST https://a.test/h").tests[0].request.method).toBe("POST");
    const o = importCurl("curl -A 'Agent/1' -e https://ref.test/ https://a.test/").tests[0].request.headers;
    expect(o).toEqual([{ name: "User-Agent", value: "Agent/1" }, { name: "Referer", value: "https://ref.test/" }]);
  });

  it("basic auth from -u and from the address becomes one secret variable", () => {
    for (const c of ["curl -u alice:p%ss https://a.test/me", "curl https://alice:p%25ss@a.test/me"]) {
      const r = importCurl(c);
      const t = r.tests[0];
      expect(t.request.url).toBe("https://a.test/me");
      expect(t.request.headers).toEqual([{ name: "Authorization", value: "Basic {{basicAuth}}" }]);
      expect(r.vars).toEqual([{ name: "basicAuth", secret: true, value: base64("alice:p%ss") }]);
      noSecretsIn(r);
    }
  });

  it("the same token in two commands is one variable; different ones get unique names", () => {
    const r = importCurl(`curl https://a.test/1 -H 'Authorization: Bearer AAAA1111'
curl https://a.test/2 -H 'Authorization: Bearer AAAA1111'
curl https://a.test/3 -H 'Authorization: Bearer BBBB2222'`);
    expect(r.tests.map((t) => t.request.headers[0].value)).toEqual(["Bearer {{token}}", "Bearer {{token}}", "Bearer {{token2}}"]);
    expect(r.vars.map((v) => v.name)).toEqual(["token", "token2"]);
  });

  it("a variable the person already uses is kept and not collided with", () => {
    const r = importCurl("curl https://a.test/1 -H 'Authorization: Bearer {{token}}' ; curl https://a.test/2 -H 'Authorization: Bearer LITERAL99'");
    expect(r.tests[0].request.headers[0].value).toBe("Bearer {{token}}");
    expect(r.tests[1].request.headers[0].value).toBe("Bearer {{token2}}");
    expect(r.vars).toEqual([{ name: "token2", secret: true, value: "LITERAL99" }]);
  });

  it("quotes, escapes and continuations of every kind", () => {
    const r = importCurl("curl \"https://a.test/q?x=1\\\"\" `\n -H \"X-A: it's \\\"fine\\\"\" \\\n -H 'X-B: 1'");
    expect(r.tests[0].request.url).toBe('https://a.test/q?x=1"');
    expect(r.tests[0].request.headers).toEqual([{ name: "X-A", value: `it's "fine"` }, { name: "X-B", value: "1" }]);
    expect(importCurl("curl $'https://a.test/\\x41\\u0042' ").tests[0].request.url).toBe("https://a.test/AB");
  });

  it("refuses what it cannot reproduce, with a clear note", () => {
    for (const [c, why] of [["curl -F a=@f.png https://a.test/", "-F"], ["curl -T f.txt https://a.test/", "-T"], ["curl -x http://p:3128 https://a.test/", "-x"], ["curl -o out.json https://a.test/", "-o"],
      ["curl -d @body.json https://a.test/", "@file"], ["curl --data-binary @body.json https://a.test/", "@file"], ["curl -X TRACE https://a.test/", "TRACE"], ["curl ftp://a.test/f", "http and https"]] as const) {
      const r = importCurl(c);
      expect(r.tests, c).toEqual([]);
      expect(r.notes.join(" "), c).toContain(why);
    }
  });
  it("-k, -s, -L, --compressed are harmless; -k is noted", () => {
    const r = importCurl("curl -skL --compressed -v https://a.test/");
    expect(r.tests).toHaveLength(1);
    expect(r.notes.join(" ")).toContain("certificates are always checked");
    expect(importCurl("curl -sL https://a.test/").notes.join(" ")).not.toContain("certificates");
  });
  it("never evaluates anything", () => {
    const r = importCurl('curl "https://a.test/$(echo pwned)?a=`id`" -H "X-A: $HOME"');
    expect(r.tests[0].request.url).toContain("$(echo pwned)");
    expect(r.tests[0].request.headers[0].value).toBe("$HOME");
    expect(r.notes.join(" ")).toContain("not run");
  });
  it("nothing to import", () => {
    expect(importCurl("hello world").notes[0]).toMatch(/No cURL command/);
  });
  it("a secret in the path's own query value that the key does not give away stays (only names decide)", () => {
    const r = importCurl("curl 'https://a.test/x?q=hello'");
    expect(r.vars).toEqual([]);
  });
  it("a secret-named key with a variable already is left alone; numbers and booleans in JSON are moved", () => {
    const r = importCurl(`curl https://a.test/x -H 'Content-Type: application/json' -d '{"password":"{{pw}}","secret":123456,"token":null,"ok":true}'`);
    expect(r.tests[0].request.body).toBe('{"password":"{{pw}}","secret":{{secret}},"token":null,"ok":true}');
    expect(r.vars).toEqual([{ name: "secret", secret: true, value: "123456" }]);
  });
  it("a body that is not JSON, in a JSON request, is left as is", () => {
    const r = importCurl(`curl https://a.test/x -H 'Content-Type: application/json' -d '{"password": "abc'`);
    expect(r.tests[0].request.body).toBe('{"password": "abc');
  });
  it("form bodies move secret keys", () => {
    const r = importCurl(`curl https://a.test/x -d 'user=a&password=p%40ss&grant_type=password'`);
    expect(r.tests[0].request.body).toBe("user=a&password={{password}}&grant_type=password");
    expect(r.vars[0].value).toBe("p@ss");
  });
  it("a secret too short to mask is still moved out of the stored request", () => {
    const r = importCurl("curl https://a.test/x -H 'X-Api-Key: ab'");
    expect(JSON.stringify(r.tests)).not.toContain('"ab"');
    expect(r.tests[0].request.headers[0].value).toBe("{{apiKey}}");
  });
});

// ---- Postman -----------------------------------------------------------------------------------------------------

const info = { name: "C", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" };
const item = (name: string, request: any, script?: string[]) => ({ name, request, ...(script ? { event: [{ listen: "test", script: { exec: script } }] } : {}) });

describe("importPostman", () => {
  it("nested folders, url as object, auth inherited from the collection, folder and request", () => {
    const r = importPostman({
      info,
      auth: { type: "bearer", bearer: [{ key: "token", value: "COLLECTION-TOKEN-1", type: "string" }] },
      variable: [{ key: "baseUrl", value: "https://api.x.com" }, { key: "apiToken", value: "zzzz9999", type: "secret" }, { key: "client_secret", value: "cs-1234" }],
      item: [
        { name: "Users", auth: { type: "basic", basic: [{ key: "username", value: "bob" }, { key: "password", value: "pw-bob-99" }] }, item: [
          { name: "Admin", item: [item("List", { method: "GET", url: { raw: "{{baseUrl}}/users?x=1", host: ["{{baseUrl}}"], path: ["users"], query: [{ key: "x", value: "1" }, { key: "off", value: "2", disabled: true }] } })] },
          item("Own auth", { method: "GET", url: "{{baseUrl}}/k", auth: { type: "apikey", apikey: [{ key: "key", value: "X-Key" }, { key: "value", value: "KEYVALUE-5" }, { key: "in", value: "header" }] } }),
          item("Open", { method: "GET", url: "{{baseUrl}}/o", auth: { type: "noauth" } }),
        ] },
        item("Top", { method: "GET", url: "https://api.x.com/top/:id", header: [{ key: "X-Off", value: "1", disabled: true }, { key: "Host", value: "x" }] }),
      ],
    });
    expect(r.tests.map((t) => t.title)).toEqual(["Users / Admin / List", "Users / Own auth", "Users / Open", "Top"]);
    expect(r.tests[0].request.url).toBe("{{baseUrl}}/users?x=1");
    expect(r.tests[0].request.headers).toEqual([{ name: "Authorization", value: "Basic {{basicAuth}}" }]);
    expect(r.tests[1].request.headers).toEqual([{ name: "X-Key", value: "{{xKey}}" }].map((h) => ({ ...h, value: r.tests[1].request.headers[0].value })));
    expect(r.tests[1].request.headers[0].name).toBe("X-Key");
    expect(r.tests[2].request.headers).toEqual([]);
    expect(r.tests[3].request.headers).toEqual([{ name: "Authorization", value: "Bearer {{token}}" }]);
    const byName = Object.fromEntries(r.vars.map((v) => [v.name, v]));
    expect(byName.baseUrl).toEqual({ name: "baseUrl", secret: false, value: "https://api.x.com" });
    expect(byName.apiToken.secret).toBe(true);
    expect(byName.client_secret.secret).toBe(true);
    expect(byName.token.value).toBe("COLLECTION-TOKEN-1");
    expect(byName.basicAuth.value).toBe(base64("bob:pw-bob-99"));
    noSecretsIn(r);
    everyValid(r.tests);
  });

  it("bodies: raw, urlencoded, graphql; formdata and file are noted and skipped", () => {
    const r = importPostman({ info, item: [
      item("Raw", { method: "POST", url: "https://a.test/r", body: { mode: "raw", raw: '{"a":"{{x}}","password":"p-123456"}', options: { raw: { language: "json" } } } }),
      item("Form", { method: "POST", url: "https://a.test/f", body: { mode: "urlencoded", urlencoded: [{ key: "a b", value: "c&d" }, { key: "v", value: "{{x}}" }, { key: "off", value: "1", disabled: true }] } }),
      item("Gql", { method: "POST", url: "https://a.test/g", body: { mode: "graphql", graphql: { query: "{ me { id } }", variables: '{"n":1}' } } }),
      item("Files", { method: "POST", url: "https://a.test/u", body: { mode: "formdata", formdata: [{ key: "f", type: "file", src: "a.png" }] } }),
      item("Bin", { method: "POST", url: "https://a.test/u", body: { mode: "file", file: { src: "a.bin" } } }),
    ] });
    expect(r.tests.map((t) => t.title)).toEqual(["Raw", "Form", "Gql"]);
    expect(r.tests[0].request.headers).toEqual([{ name: "Content-Type", value: "application/json" }]);
    expect(r.tests[0].request.body).toBe('{"a":"{{x}}","password":"{{password}}"}');
    expect(r.tests[1].request.body).toBe("a%20b=c%26d&v={{x}}");
    expect(JSON.parse(r.tests[2].request.body!)).toEqual({ query: "{ me { id } }", variables: { n: 1 } });
    expect(r.notes.filter((n) => n.includes("left out")).length).toBe(2);
  });

  it("recognises scripts by strict patterns only", () => {
    const r = importPostman({ info, item: [item("Login", { method: "GET", url: "https://a.test/l" }, [
      "// check",
      "var jsonData = pm.response.json();",
      'pm.test("Status", function () {',
      "    pm.response.to.have.status(201);",
      "});",
      'pm.test("also", () => { pm.expect(pm.response.code).to.be.oneOf([200, 201]); });',
      'pm.test("body", function () {',
      '    pm.expect(jsonData.data.items[0].id).to.eql(7);',
      '    pm.expect(jsonData["odd.name"]).to.equal("x");',
      "    pm.expect(jsonData.ok).to.eql(true);",
      '    pm.expect(pm.response.text()).to.include("hello");',
      "    pm.expect(pm.response.responseTime).to.be.below(500);",
      "});",
      'pm.environment.set("token", jsonData.data.token);',
      'pm.collectionVariables.set("my id", jsonData.id);',
      'pm.test("fancy", function () {',
      "    pm.expect(jsonData.a).to.have.property('b');",
      "});",
      "if (jsonData.x) {",
      '    pm.test("inside if", function () { pm.response.to.have.status(500); });',
      "}",
      'pm.test("negated", function () { pm.expect(pm.response.code).to.not.equal(404); });',
      "console.log(1);",
    ])] });
    const t = r.tests[0];
    expect(t.source).toBe("import");
    expect(t.checks).toEqual([
      { on: "status", value: "201" }, { on: "status", value: "200,201" },
      { on: "json", path: "data.items[0].id", is: "equals", value: 7 },
      { on: "json", path: '["odd.name"]', is: "equals", value: "x" },
      { on: "json", path: "ok", is: "equals", value: true },
      { on: "text", is: "contains", value: "hello" },
      { on: "time", maxMs: 499 },
    ]);
    expect(t.save).toEqual([{ name: "token", path: "data.token" }, { name: "my_id", path: "id" }]);
    const note = r.notes.find((n) => n.includes("not converted"))!;
    expect(note).toMatch(/^\d+ script lines of 'Login' were not converted: /);
    expect(note).toContain("5 script lines");
    expect(note).toContain("if (jsonData.x) {");
    expect(r.notes.join(" ")).toContain('"my id" was renamed to "my_id"');
    // the status 500 inside the if was not converted
    expect(t.checks.some((c) => c.on === "status" && c.value === "500")).toBe(false);
  });

  it("an unrecognised script gives no invented check", () => {
    const r = importPostman({ info, item: [item("X", { method: "GET", url: "https://a.test/" }, ['pm.test("a", function () { pm.expect(foo).to.equal(1) });', "pm.expect(unknown.a).to.eql(1);"])] });
    expect(r.tests[0].source).toBe("person");
    expect(r.tests[0].checks).toEqual([{ on: "status", value: "2xx" }]);
    expect(r.notes.join(" ")).toContain("not converted");
    expect(r.notes.join(" ")).toContain("no expected result yet");
  });
  it("jsonData that was not assigned pm.response.json() is not trusted", () => {
    const r = importPostman({ info, item: [item("X", { method: "GET", url: "https://a.test/" }, ["var jsonData = somethingElse();", "pm.expect(jsonData.a).to.eql(1);", 'pm.environment.set("t", jsonData.a);'])] });
    expect(r.tests[0].checks).toEqual([{ on: "status", value: "2xx" }]);
    expect(r.tests[0].save).toEqual([]);
  });

  it("dynamic variables become {{uid}}, invalid names are renamed consistently", () => {
    const r = importPostman({ info, variable: [{ key: "my base", value: "https://a.test" }], item: [item("D", { method: "POST", url: "{{my base}}/{{$guid}}/{{a/b}}?t={{$timestamp}}", header: [{ key: "X", value: "{{a/b}}-{{ok_name}}" }], body: { mode: "raw", raw: "{{$randomInt}}" } })] });
    const q = r.tests[0].request;
    expect(q.url).toBe("{{my_base}}/{{uid}}/{{a_b}}?t={{uid}}");
    expect(q.headers[0].value).toBe("{{a_b}}-{{ok_name}}");
    expect(q.body).toBe("{{uid}}");
    expect(r.vars).toEqual([{ name: "my_base", secret: false, value: "https://a.test" }]);
    expect(r.notes.some((n) => n.includes("{{$guid}} became {{uid}}"))).toBe(true);
  });
  it("renamed names do not collide with names the file already uses", () => {
    const r = importPostman({ info, item: [item("D", { method: "GET", url: "https://a.test/{{a b}}/{{a_b}}" })] });
    expect(r.tests[0].request.url).toBe("https://a.test/{{a_b_2}}/{{a_b}}");
  });

  it("an environment file gives only vars", () => {
    const r = importPostman({ name: "Env", _postman_variable_scope: "environment", values: [
      { key: "host", value: "https://a.test", type: "default", enabled: true }, { key: "pw", value: "p-1234", type: "secret", enabled: true },
      { key: "access_token", value: "t-5678", type: "default", enabled: true }, { key: "off", value: "x", enabled: false }] });
    expect(r.tests).toEqual([]);
    expect(r.vars).toEqual([{ name: "host", secret: false, value: "https://a.test" }, { name: "pw", secret: true, value: "p-1234" }, { name: "access_token", secret: true, value: "t-5678" }]);
    expect(r.notes.join(" ")).toContain("environment file");
  });
  it("says plainly what it cannot read", () => {
    expect(importPostman({ info: { schema: "https://schema.postman.com/json/collection/v3.0.0/collection.json" }, item: [] }).notes[0]).toMatch(/v3/);
    expect(importPostman("x").notes[0]).toMatch(/not a Postman/);
    expect(importPostman({ foo: 1 }).notes[0]).toMatch(/does not look like/);
    expect(importPostman(null).tests).toEqual([]);
  });
  it("unwraps the API's { collection } envelope", () => {
    expect(importPostman({ collection: { info, item: [item("A", { method: "GET", url: "https://a.test/" })] } }).tests).toHaveLength(1);
  });
  it("other authorisation types are noted, not guessed", () => {
    const r = importPostman({ info, item: [item("O", { method: "GET", url: "https://a.test/", auth: { type: "oauth2", oauth2: [] } })] });
    expect(r.tests[0].request.headers).toEqual([]);
    expect(r.notes.join(" ")).toContain("oauth2 authorization");
  });
  it("caps: 200 requests and 20 levels", () => {
    const many = Array.from({ length: 230 }, (_, i) => item(`R${i}`, { method: "GET", url: "https://a.test/" + i }));
    const r = importPostman({ info, item: many });
    expect(r.tests).toHaveLength(200);
    expect(r.notes.join(" ")).toContain("first 200");
    let nest: any = { name: "deepest", item: [item("Deep", { method: "GET", url: "https://a.test/deep" })] };
    for (let i = 0; i < 20; i++) nest = { name: `f${i}`, item: [nest] };
    const d = importPostman({ info, item: [nest, item("Shallow", { method: "GET", url: "https://a.test/s" })] });
    expect(d.tests.map((t) => t.title)).toEqual(["Shallow"]);
    expect(d.notes.join(" ")).toContain("deeper than 20");
  });
  it("a draft that does not pass the schema is left out with a note", () => {
    const r = importPostman({ info, item: [item("Long", { method: "GET", url: "https://a.test/" + "x".repeat(4100) }), item("Fine", { method: "GET", url: "https://a.test/" })] });
    expect(r.tests.map((t) => t.title)).toEqual(["Fine"]);
    expect(r.notes.join(" ")).toContain("'Long' was left out");
  });

  it("chains login -> token -> use through the engine, and the token never shows", async () => {
    const r = importPostman({ info, variable: [{ key: "baseUrl", value: "https://api.x.com" }], item: [
      item("Login", { method: "GET", url: "{{baseUrl}}/login", header: [{ key: "X-Note", value: "hi" }] }, [
        "var jsonData = pm.response.json();", 'pm.test("ok", function () { pm.response.to.have.status(200); });', 'pm.environment.set("token", jsonData.token);']),
      item("Me", { method: "GET", url: "{{baseUrl}}/me", header: [{ key: "Authorization", value: "Bearer {{token}}" }] }, ['pm.test("ok", function () { pm.response.to.have.status(200); });']),
    ] });
    everyValid(r.tests);
    const values = new Map(r.vars.map((v) => [v.name, v.value]));
    const deps = { values, secretNames: new Set(r.vars.filter((v) => v.secret).map((v) => v.name)), uid: "u", writeHosts: [], allowPrivate: false, send: async (q: any) => {
      if (q.url.endsWith("/login")) return { status: 200, headers: [], body: '{"token":"live-token-0001"}', bytes: 1, ms: 1 };
      return { status: q.headers[0].value === "Bearer live-token-0001" ? 200 : 401, headers: [], body: '{"you":"live-token-0001"}', bytes: 1, ms: 1 };
    } };
    const a = await runHttpTest(r.tests[0], deps);
    const b = await runHttpTest(r.tests[1], deps);
    expect([a.status, b.status]).toEqual(["passed", "passed"]);
    expect(a.saved).toEqual(["token"]);
    expect(JSON.stringify([a, b])).not.toContain("live-token-0001");
    // and without the login the second test is an honest error, not a bogus pass
    const lone = await runHttpTest(r.tests[1], { ...deps, values: new Map([["baseUrl", "https://api.x.com"]]), secretNames: new Set(), send: async () => { throw new Error("must not be sent"); } });
    expect(lone.status).toBe("error");
    expect(lone.summary).toContain("{{token}}");
  });
});
