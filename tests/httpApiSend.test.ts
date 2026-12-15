import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import net from "node:net";
import zlib from "node:zlib";
import { guardedLookup, isPublicAddress, sendHttp, PRIVATE_SENTENCE, type SendAnswer } from "../src/apiTest/http/send.js";

let hits = 0;
let last: { method?: string; headers: http.IncomingHttpHeaders; body: string } | undefined;
let port = 0;
let other = 0;
let otherHits = 0;
const servers: http.Server[] = [];
const listen = (h: http.RequestListener) => new Promise<{ s: http.Server; port: number }>((res) => {
  const s = http.createServer(h);
  servers.push(s);
  s.listen(0, "127.0.0.1", () => res({ s, port: (s.address() as net.AddressInfo).port }));
});
const U = (p: string) => `http://127.0.0.1:${port}${p}`;
const local = (url: string, extra: Partial<Parameters<typeof sendHttp>[0]> = {}, o: Partial<Parameters<typeof sendHttp>[1]> = {}) =>
  sendHttp({ method: "GET", url, headers: [], ...extra }, { allowPrivate: true, ...o });
const ok = (r: SendAnswer | { error: string }): SendAnswer => { if ("error" in r) throw new Error(r.error); return r; };

beforeAll(async () => {
  const o = await listen((_q, r) => { otherHits++; r.end("other"); });
  other = o.port;
  const m = await listen((q, r) => {
    hits++;
    const chunks: Buffer[] = [];
    q.on("data", (c) => chunks.push(c));
    q.on("end", () => {
      last = { method: q.method, headers: q.headers, body: Buffer.concat(chunks).toString() };
      const u = q.url ?? "/";
      if (u.startsWith("/redirect")) { r.writeHead(302, { Location: `http://127.0.0.1:${other}/`, "Set-Cookie": ["a=1", "b=2"] }); r.end(); }
      else if (u.startsWith("/json")) { r.writeHead(200, { "Content-Type": "application/json" }); r.end('{"ok":true}'); }
      else if (u.startsWith("/gzip")) { r.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "gzip" }); r.end(zlib.gzipSync("zipped hello")); }
      else if (u.startsWith("/deflate")) { r.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "deflate" }); r.end(zlib.deflateSync("deflated hello")); }
      else if (u.startsWith("/br")) { r.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "br" }); r.end(zlib.brotliCompressSync("brotli hello")); }
      else if (u.startsWith("/bomb")) { r.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "gzip" }); r.end(zlib.gzipSync(Buffer.alloc(60 * 1024 * 1024, 65))); }
      else if (u.startsWith("/big")) { r.writeHead(200, { "Content-Type": "text/plain" }); r.end(Buffer.alloc(3 * 1024 * 1024, 66)); }
      else if (u.startsWith("/png")) { r.writeHead(200, { "Content-Type": "image/png" }); r.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])); }
      else if (u.startsWith("/sniffbin")) { r.writeHead(200); r.end(Buffer.from([1, 2, 0, 3])); }
      else if (u.startsWith("/sniff")) { r.writeHead(200); r.end("plain words"); }
      else if (u.startsWith("/drip")) { r.writeHead(200, { "Content-Type": "text/plain" }); const t = setInterval(() => r.write("x"), 30); r.on("close", () => clearInterval(t)); }
      else if (u.startsWith("/hang")) { /* never answers */ }
      else if (u.startsWith("/echo")) { r.writeHead(200, { "Content-Type": "text/plain" }); r.end(JSON.stringify({ m: q.method, h: q.headers, b: last?.body })); }
      else if (u.startsWith("/head")) { r.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "5" }); r.end(); }
      else { r.writeHead(404, { "Content-Type": "text/plain" }); r.end("nope"); }
    });
  });
  port = m.port;
});
afterAll(async () => { servers.forEach((s) => { s.closeAllConnections?.(); s.close(); }); });

describe("isPublicAddress", () => {
  const no = [
    "0.0.0.0", "0.255.255.255", "10.1.2.3", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.255.255.254", "169.254.169.254", "172.16.0.1", "172.31.255.255",
    "192.0.0.8", "192.0.2.1", "192.88.99.1", "192.168.1.1", "198.18.0.1", "198.19.255.255", "198.51.100.5", "203.0.113.9", "224.0.0.1", "239.255.255.250", "240.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a00:1", "::ffff:10.0.0.1", "::ffff:c0a8:101", "::127.0.0.1", "::7f00:1",
    "64:ff9b::7f00:1", "64:ff9b::127.0.0.1", "64:ff9b::a9fe:a9fe", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:db8::1", "2002:7f00:1::", "2002::1", "::ffff:0:7f00:1",
    "1::1", "4000::1", "3fff::1", "garbage", "", "localhost", "0x7f.1", "2130706433", "0177.0.0.1", "127.1", "fe80::1%eth0", "1.2.3", "::1.2.3.256",
  ];
  const yes = ["8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "198.17.255.255", "198.20.0.1", "223.255.255.255", "93.184.216.34",
    "2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001::1", "::ffff:8.8.8.8", "::ffff:808:808", "64:ff9b::808:808", "2400:cb00::1", "3000::1"];
  it.each(no)("refuses %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(yes)("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
});

describe("guardedLookup", () => {
  const run = (resolver: any, opts: any) => new Promise<any[]>((res) => guardedLookup(resolver)("x.test", opts, (...a: any[]) => res(a)));
  const pub = [{ address: "8.8.8.8", family: 4 }, { address: "2001:4860:4860::8888", family: 6 }];
  it("returns exactly the addresses it checked, in both forms", async () => {
    expect(await run(async () => pub, { all: true })).toEqual([null, pub]);
    expect(await run(async () => pub, {})).toEqual([null, "8.8.8.8", 4]);
    expect(await run(async () => pub, { family: 6 })).toEqual([null, "2001:4860:4860::8888", 6]);
  });
  it("refuses when ANY address is not public, in both forms", async () => {
    const mixed = [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }];
    for (const o of [{ all: true }, {}, { family: 4 }]) {
      const [err] = await run(async () => mixed, o);
      expect(err.code).toBe("TESTBENCH_PRIVATE_ADDRESS");
    }
  });
  it("passes DNS failures on", async () => {
    const [err] = await run(async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); }, { all: true });
    expect(err.code).toBe("ENOTFOUND");
    expect((await run(async () => [], {}))[0].code).toBe("ENOTFOUND");
  });
});

describe("sendHttp: this server cannot be used to reach its own network", () => {
  const refused = async (url: string, extra: any = {}) => {
    const before = hits + otherHits;
    const r = await sendHttp({ method: "GET", url, headers: [], ...extra }, { allowPrivate: false, timeoutMs: 2000, resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    expect("error" in r, url).toBe(true);
    expect(hits + otherHits, `${url} must not reach a server`).toBe(before);
    return (r as { error: string }).error;
  };
  it("refuses every spelling of loopback and private IP literals", async () => {
    for (const host of [`127.0.0.1:${port}`, `2130706433:${port}`, `0177.0.0.1:${port}`, `0x7f.1:${port}`, `0x7f000001:${port}`, `127.1:${port}`, `[::1]:${port}`,
      `[::ffff:7f00:1]:${port}`, `[::ffff:127.0.0.1]:${port}`, `[0:0:0:0:0:ffff:7f00:1]:${port}`, `[::127.0.0.1]:${port}`, `[64:ff9b::7f00:1]:${port}`,
      "169.254.169.254", "10.0.0.1", "192.168.0.1", "172.16.0.1", "100.64.0.1", "0.0.0.0", "[fe80::1]", "[fd00::1]", "[::]"]) {
      expect(await refused(`http://${host}/x`), host).toBe(PRIVATE_SENTENCE);
    }
  });
  it("refuses localhost and *.localhost, even with a trailing dot or in capitals", async () => {
    for (const h of ["localhost", "LOCALHOST", "localhost.", "app.localhost", "a.b.LocalHost."]) expect(await refused(`http://${h}:${port}/`), h).toBe(PRIVATE_SENTENCE);
  });
  it("refuses other schemes and credentials in the address", async () => {
    expect(await refused("file:///etc/passwd")).toMatch(/Only http and https/);
    expect(await refused("ftp://x.test/")).toMatch(/Only http and https/);
    expect(await refused("gopher://x.test/")).toMatch(/Only http and https/);
    expect(await refused("javascript:alert(1)")).toMatch(/Only http and https|valid web address/);
    expect(await refused("not a url")).toMatch(/valid web address/);
    expect(await refused("https://user:pw@example.com/")).toMatch(/user name or password/);
    expect(await refused("https://user@example.com/")).toMatch(/user name or password/);
  });
  it("a hostname resolving to one public and one private address is refused, and nothing is dialled", async () => {
    const before = hits;
    for (const addrs of [
      [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }],
      [{ address: "127.0.0.1", family: 4 }, { address: "93.184.216.34", family: 4 }],
      [{ address: "2606:4700::1111", family: 6 }, { address: "::ffff:7f00:1", family: 6 }],
      [{ address: "10.0.0.5", family: 4 }],
    ]) {
      const r = await sendHttp({ method: "GET", url: `http://rebind.example.test:${port}/`, headers: [] }, { allowPrivate: false, timeoutMs: 3000, resolve: async () => addrs });
      expect(r).toEqual({ error: PRIVATE_SENTENCE });
    }
    expect(hits).toBe(before);
  });
  it("a hostname that cannot be found says so plainly", async () => {
    const r = await sendHttp({ method: "GET", url: "https://api.x.com/v1", headers: [] }, { allowPrivate: false, resolve: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } });
    expect(r).toEqual({ error: "The address api.x.com could not be found." });
  });
  it("a redirect to 127.0.0.1 is an answer, not followed", async () => {
    const before = otherHits;
    const r = ok(await local("http://127.0.0.1:" + port + "/redirect"));
    expect(r.status).toBe(302);
    expect(r.headers.find((h) => h.name.toLowerCase() === "location")!.value).toContain(`127.0.0.1:${other}`);
    expect(r.headers.filter((h) => h.name.toLowerCase() === "set-cookie")).toHaveLength(2);
    expect(otherHits).toBe(before);
  });
  it("allowPrivate lifts the address checks but not the scheme", async () => {
    expect(ok(await local(U("/json"))).status).toBe(200);
    expect(await sendHttp({ method: "GET", url: "ftp://127.0.0.1/", headers: [] }, { allowPrivate: true })).toHaveProperty("error");
  });
  it("ignores proxy settings from the environment", async () => {
    const was = process.env.HTTP_PROXY;
    process.env.HTTP_PROXY = "http://127.0.0.1:1";
    process.env.http_proxy = "http://127.0.0.1:1";
    try { expect(ok(await local(U("/json"))).status).toBe(200); }
    finally { if (was === undefined) delete process.env.HTTP_PROXY; else process.env.HTTP_PROXY = was; delete process.env.http_proxy; }
  });
});

describe("sendHttp: what is sent", () => {
  it("sets Host, Content-Length, User-Agent and Accept; drops the sender's own headers", async () => {
    const r = ok(await local(U("/echo"), {
      method: "POST", body: "héllo",
      headers: [{ name: "Host", value: "evil.test" }, { name: "Content-Length", value: "1" }, { name: "Connection", value: "upgrade" }, { name: "Transfer-Encoding", value: "chunked" },
        { name: "Accept-Encoding", value: "zstd" }, { name: "X-A", value: "1" }, { name: "x-a", value: "2" }],
    }));
    const seen = JSON.parse(r.body);
    expect(seen.m).toBe("POST");
    expect(seen.h.host).toBe(`127.0.0.1:${port}`);
    expect(seen.h["content-length"]).toBe(String(Buffer.byteLength("héllo")));
    expect(seen.h["user-agent"]).toBe("Testbench");
    expect(seen.h.accept).toBe("*/*");
    expect(seen.h["accept-encoding"]).toBe("gzip, deflate, br");
    expect(seen.h["transfer-encoding"]).toBeUndefined();
    expect(seen.h.connection).toBe("close");
    expect(seen.h["x-a"]).toBe("1, 2");
    expect(last!.body).toBe("héllo");
  });
  it("keeps a given User-Agent and Accept", async () => {
    await local(U("/echo"), { headers: [{ name: "user-agent", value: "Mine/1" }, { name: "Accept", value: "text/plain" }] });
    expect(last!.headers["user-agent"]).toBe("Mine/1");
    expect(last!.headers.accept).toBe("text/plain");
  });
  it("a POST without a body sends Content-Length 0", async () => {
    await local(U("/echo"), { method: "POST" });
    expect(last!.headers["content-length"]).toBe("0");
  });
  it("a bad header is an error sentence, not a throw", async () => {
    const r = await local(U("/echo"), { headers: [{ name: "X-A", value: "a\r\nInjected: 1" }] });
    expect(r).toHaveProperty("error");
  });
});

describe("sendHttp: answers", () => {
  it("decodes gzip, deflate and brotli", async () => {
    expect(ok(await local(U("/gzip"))).body).toBe("zipped hello");
    expect(ok(await local(U("/deflate"))).body).toBe("deflated hello");
    expect(ok(await local(U("/br"))).body).toBe("brotli hello");
  });
  it("a zip bomb is cut at the cap and flagged", async () => {
    const t = Date.now();
    const r = ok(await local(U("/bomb")));
    expect(r.body.length).toBe(1_048_576);
    expect(r.bytes).toBeGreaterThan(1_048_576);
    expect(Date.now() - t).toBeLessThan(10_000);
  });
  it("a plain big body is cut at the cap and flagged", async () => {
    const r = ok(await local(U("/big")));
    expect(r.body.length).toBe(1_048_576);
    expect(r.bytes).toBeGreaterThan(1_048_576);
    const small = ok(await local(U("/big"), {}, { maxBytes: 100 }));
    expect(small.body).toHaveLength(100);
  });
  it("a slow drip hits the total timeout", async () => {
    const t = Date.now();
    const r = await local(U("/drip"), {}, { timeoutMs: 400 });
    expect(r).toEqual({ error: "127.0.0.1 did not answer within 400 ms." });
    expect(Date.now() - t).toBeLessThan(3000);
    expect(await local(U("/hang"), {}, { timeoutMs: 300 })).toHaveProperty("error");
  });
  it("only text-like bodies are kept as text", async () => {
    expect(ok(await local(U("/png"))).body).toBe("(binary, 7 bytes)");
    expect(ok(await local(U("/sniff"))).body).toBe("plain words");
    expect(ok(await local(U("/sniffbin"))).body).toBe("(binary, 4 bytes)");
  });
  it("HEAD has no body, 404 is an answer", async () => {
    const h = ok(await local(U("/head"), { method: "HEAD" }));
    expect(h.status).toBe(200);
    expect(h.body).toBe("");
    expect(ok(await local(U("/other"))).status).toBe(404);
  });
  it("a refused connection says so, without the address's query", async () => {
    const free = await new Promise<number>((res) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const r = await local(`http://127.0.0.1:${free}/a?token=SUPERSECRETVALUE`);
    expect(r).toEqual({ error: "127.0.0.1 refused the connection." });
  });
  it("a server that hangs up mid-answer is an error", async () => {
    const { port: p } = await listen((_q, r) => { r.writeHead(200, { "Content-Length": "100" }); r.write("abc"); setTimeout(() => r.destroy(), 20); });
    const r = await local(`http://127.0.0.1:${p}/`, {}, { timeoutMs: 3000 });
    expect(r).toHaveProperty("error");
  });
});
