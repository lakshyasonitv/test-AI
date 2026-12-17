import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";
import { OWN_HEADERS, type Method } from "./schema.js";

/**
 * Sends one request to a website. This server must never be a way to reach its own network, so the address that is actually
 * connected to is the one that is checked (a custom lookup that returns exactly what it checked), IP-literal hosts are checked
 * before connecting, and nothing is followed, proxied or reused. Server only.
 */

export interface SendRequest { method: Method; url: string; headers: { name: string; value: string }[]; body?: string }
export interface SendAnswer {
  status: number;
  headers: { name: string; value: string }[];
  body: string;
  /** Bytes of the (decoded) answer that arrived. Larger than maxBytes means the body was cut. */
  bytes: number;
  ms: number;
}
export interface SendOptions {
  allowPrivate: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  /** Tests only: replaces the DNS lookup. */
  resolve?: Resolver;
}
export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;

export const PRIVATE_SENTENCE = "That address is on a private network, so it was not called.";
const PRIVATE_CODE = "TESTBENCH_PRIVATE_ADDRESS";
export const SEND_TIMEOUT_MS = 30_000;
export const SEND_MAX_BYTES = 1_048_576;

// ---- addresses -------------------------------------------------------------------------------------------------

const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
];
function v4num(ip: string): number | null {
  if (net.isIPv4(ip) === false) return null;
  const p = ip.split(".").map(Number);
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}
const V4 = V4_BLOCKS.map(([ip, bits]) => ({ base: v4num(ip)!, mask: bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0 }));
const publicV4 = (n: number) => !V4.some((b) => ((n & b.mask) >>> 0) === b.base);

function parseV6(ip: string): number[] | null {
  if (!net.isIPv6(ip) || ip.includes("%")) return null;
  let s = ip;
  const lc = s.lastIndexOf(":");
  if (s.slice(lc + 1).includes(".")) {
    const n = v4num(s.slice(lc + 1));
    if (n === null) return null;
    s = `${s.slice(0, lc + 1)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const grp = (p: string) => (p === "" ? [] : p.split(":"));
  const head = grp(halves[0]);
  const tail = halves.length === 2 ? grp(halves[1]) : [];
  let all: string[];
  if (halves.length === 1) all = head;
  else {
    const gap = 8 - head.length - tail.length;
    if (gap < 1) return null;
    all = [...head, ...Array(gap).fill("0"), ...tail];
  }
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/** True only for a global unicast address. A hostname, an odd spelling or anything unreadable is false. */
export function isPublicAddress(ip: string): boolean {
  const v4 = v4num(ip);
  if (v4 !== null) return publicV4(v4);
  const g = parseV6(ip);
  if (!g) return false;
  const embedded = () => ((g[6] << 16) | g[7]) >>> 0;
  const zero = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (zero(5) && (g[5] === 0xffff || g[5] === 0)) return publicV4(embedded()); // ::ffff:a.b.c.d (mapped), ::a.b.c.d (compatible), ::
  if (zero(4) && g[4] === 0xffff && g[5] === 0) return publicV4(embedded()); // ::ffff:0:a.b.c.d (translated)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return publicV4(embedded()); // NAT64
  if ((g[0] & 0xe000) !== 0x2000) return false; // only 2000::/3 is global unicast
  if (g[0] === 0x2001 && g[1] < 0x0200) return false; // 2001::/23: Teredo, benchmarking, ORCHID, protocol assignments
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (g[0] === 0x2002) return false; // 6to4
  if (g[0] === 0x3fff && g[1] < 0x1000) return false; // documentation
  return true;
}

const defaultResolve: Resolver = async (host) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));

/** A `lookup` for net/tls that resolves every address, refuses when ANY is not public, and hands back those same addresses. */
export function guardedLookup(resolve: Resolver = defaultResolve) {
  return (host: string, options: any, cb: (...a: any[]) => void) => {
    if (typeof options === "function") { cb = options; options = {}; }
    resolve(host).then((addrs) => {
      if (!addrs.length) return cb(Object.assign(new Error("not found"), { code: "ENOTFOUND" }));
      if (addrs.some((a) => !isPublicAddress(a.address))) return cb(Object.assign(new Error("private address"), { code: PRIVATE_CODE }));
      const fam = options?.family;
      const list = fam === 4 || fam === 6 ? addrs.filter((a) => a.family === fam) : addrs;
      if (!list.length) return cb(Object.assign(new Error("not found"), { code: "ENOTFOUND" }));
      if (options?.all) cb(null, list);
      else cb(null, list[0].address, list[0].family);
    }, (err) => cb(err));
  };
}

// ---- answers ---------------------------------------------------------------------------------------------------

const TEXT_TYPE = /^(text\/|application\/(json|xml|javascript|x-javascript|ecmascript|x-www-form-urlencoded|graphql|yaml|x-yaml|csv|problem\+json|problem\+xml|soap\+xml|xhtml\+xml|ld\+json|x-ndjson))|\+(json|xml)\b|^image\/svg\+xml/i;

function bodyText(buf: Buffer, contentType: string, total: number, encodingUnknown: string): string {
  if (encodingUnknown) return `(binary, ${total} bytes)`;
  const ct = contentType.trim();
  let text = !ct || /^application\/octet-stream/i.test(ct) ? undefined : TEXT_TYPE.test(ct) ? "yes" : "";
  if (text === undefined && !ct) {
    text = buf.subarray(0, 1024).includes(0) ? "" : "yes";
  }
  if (text !== "yes") return `(binary, ${total} bytes)`;
  const cs = /charset=["']?([\w-]+)/i.exec(ct)?.[1] ?? "utf-8";
  let dec: TextDecoder;
  try { dec = new TextDecoder(cs); } catch { dec = new TextDecoder("utf-8"); }
  return dec.decode(buf);
}

const fmtTime = (ms: number) => (ms < 1000 ? `${ms} ms` : `${Math.round(ms / 100) / 10} seconds`.replace(/\.0 /, " "));

const CERT_CODES = new Set([
  "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_UNTRUSTED", "CERT_REVOKED", "HOSTNAME_MISMATCH",
]);

function sentence(err: any, host: string): string {
  const code: string = err?.code ?? err?.errors?.find?.((e: any) => e?.code)?.code ?? "";
  if (code === PRIVATE_CODE) return PRIVATE_SENTENCE;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_NODATA" || code === "EAI_NONAME") return `The address ${host} could not be found.`;
  if (code === "ECONNREFUSED") return `${host} refused the connection.`;
  if (code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED") return `The connection to ${host} was closed before an answer came.`;
  if (code === "ETIMEDOUT" || code === "EHOSTUNREACH" || code === "ENETUNREACH") return `${host} could not be reached.`;
  if (CERT_CODES.has(code) || code.startsWith("ERR_TLS_CERT") || code.startsWith("CERT_")) return `The certificate of ${host} is not valid.`;
  if (code === "EPROTO" || code.startsWith("ERR_SSL")) return `${host} did not complete a secure (HTTPS) connection.`;
  if (code.startsWith("HPE_")) return `${host} sent an answer that is not valid HTTP.`;
  return `The call to ${host} failed.`;
}

export async function sendHttp(req: SendRequest, opts: SendOptions): Promise<SendAnswer | { error: string }> {
  let url: URL;
  try { url = new URL(req.url); } catch { return { error: "That is not a valid web address." }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "Only http and https addresses can be called." };
  if (url.username || url.password) return { error: "The address has a user name or password in it. Put it in an Authorization header instead." };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let lookup: ReturnType<typeof guardedLookup> | undefined;
  if (!opts.allowPrivate) {
    const h = host.toLowerCase().replace(/\.+$/, "");
    if (h === "localhost" || h.endsWith(".localhost")) return { error: PRIVATE_SENTENCE };
    if (net.isIP(host)) { if (!isPublicAddress(host)) return { error: PRIVATE_SENTENCE }; }
    else lookup = guardedLookup(opts.resolve);
  }
  const timeoutMs = opts.timeoutMs ?? SEND_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? SEND_MAX_BYTES;

  const headers: Record<string, string | string[]> = {};
  const have = new Map<string, string>();
  for (const h of req.headers) {
    const ln = h.name.toLowerCase();
    if (OWN_HEADERS.test(h.name) || ln === "accept-encoding") continue;
    const key = have.get(ln) ?? h.name;
    have.set(ln, key);
    const cur = headers[key];
    headers[key] = cur === undefined ? h.value : Array.isArray(cur) ? [...cur, h.value] : [cur, h.value];
  }
  if (!have.has("user-agent")) headers["User-Agent"] = "Testbench";
  if (!have.has("accept")) headers["Accept"] = "*/*";
  headers["Accept-Encoding"] = "gzip, deflate, br";
  headers["Host"] = url.host;
  const bodyBuf = req.body !== undefined ? Buffer.from(req.body, "utf8") : undefined;
  if (bodyBuf) headers["Content-Length"] = String(bodyBuf.length);
  else if (req.method === "POST" || req.method === "PUT" || req.method === "PATCH") headers["Content-Length"] = "0";

  return new Promise((resolve) => {
    const started = performance.now();
    let done = false;
    let creq: http.ClientRequest | undefined;
    const finish = (r: SendAnswer | { error: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { creq?.destroy(); } catch { /* already gone */ }
      resolve(r);
    };
    const timer = setTimeout(() => finish({ error: `${host} did not answer within ${fmtTime(timeoutMs)}.` }), timeoutMs);
    try {
      const lib = url.protocol === "https:" ? https : http;
      creq = lib.request({
        host, port: url.port || undefined, path: `${url.pathname}${url.search}`, method: req.method, headers, agent: false, setHost: false,
        ...(lookup ? { lookup: lookup as any } : {}),
        ...(url.protocol === "https:" ? { rejectUnauthorized: true } : {}),
      }, (res) => {
        const enc = String(res.headers["content-encoding"] ?? "").trim().toLowerCase();
        const noBody = req.method === "HEAD" || res.statusCode === 204 || res.statusCode === 304;
        let decoder: zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | undefined;
        let unknown = "";
        if (!noBody) {
          if (enc === "gzip" || enc === "x-gzip") decoder = zlib.createGunzip();
          else if (enc === "deflate") decoder = zlib.createInflate();
          else if (enc === "br") decoder = zlib.createBrotliDecompress();
          else if (enc && enc !== "identity") unknown = enc;
        }
        const chunks: Buffer[] = [];
        let total = 0, kept = 0, ended = false;
        const complete = () => {
          if (ended) return;
          ended = true;
          const buf = Buffer.concat(chunks);
          finish({
            status: res.statusCode ?? 0,
            headers: Array.from({ length: Math.floor(res.rawHeaders.length / 2) }, (_, i) => ({ name: res.rawHeaders[2 * i], value: res.rawHeaders[2 * i + 1] })),
            body: bodyText(buf, String(res.headers["content-type"] ?? ""), total, unknown),
            bytes: total,
            ms: Math.round(performance.now() - started),
          });
        };
        const onData = (chunk: Buffer) => {
          if (ended) return;
          total += chunk.length;
          if (kept < maxBytes && !unknown) {
            const take = Math.min(chunk.length, maxBytes - kept);
            chunks.push(chunk.subarray(0, take));
            kept += take;
          }
          if (total > maxBytes) complete(); // cut: stop reading (this also stops a zip bomb)
        };
        res.on("error", () => { if (!ended) finish({ error: `The connection to ${host} was closed before the whole answer came.` }); });
        res.on("close", () => { if (!ended && !res.complete) finish({ error: `The connection to ${host} was closed before the whole answer came.` }); });
        if (noBody) { res.resume(); res.on("end", complete); return; }
        if (decoder) {
          decoder.on("error", () => { if (!ended) finish({ error: `The answer from ${host} could not be decoded.` }); });
          decoder.on("data", onData);
          decoder.on("end", complete);
          res.pipe(decoder);
        } else {
          res.on("data", onData);
          res.on("end", complete);
        }
      });
      creq.on("error", (err) => finish({ error: sentence(err, host) }));
      creq.end(bodyBuf);
    } catch {
      finish({ error: "The request could not be sent: a header or the address has characters that are not allowed." });
    }
  });
}
