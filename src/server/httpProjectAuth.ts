import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpAuthCredentials, HttpAuthSettings, type HttpAuthCredentials as Credentials, type HttpAuthSettings as Settings, type PublicHttpAuth, type StoredHttpAuth } from "../apiTest/http/authConfig.js";
import { readPath } from "../apiTest/http/path.js";
import { sendHttp, type SendRequest } from "../apiTest/http/send.js";
import type { HttpRequest } from "../apiTest/http/schema.js";
import { OWN_HEADERS } from "../apiTest/http/schema.js";
import { decryptSecret, encryptSecret } from "./secretStore.js";
import { AccessError } from "./authz.js";
import type { ApiTestStore } from "./apiTestStore.js";

export const authInput = z.object({ settings: HttpAuthSettings, credentials: HttpAuthCredentials.optional() }).strict();
export function publicAuth(auth?: StoredHttpAuth): PublicHttpAuth {
  return { settings: auth?.settings ?? { kind: "none" }, configured: !!auth, hasCredentials: !!auth };
}

function address(s: string | undefined, allowPrivate: boolean, originOnly: boolean): URL {
  let u: URL;
  try { u = new URL(s ?? ""); } catch { throw new AccessError(400, "Enter a valid authentication URL."); }
  if ((u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) || u.username || u.password || u.search || u.hash || (originOnly && u.pathname !== "/")) {
    throw new AccessError(400, originOnly ? "Enter an HTTPS API origin without a path or credentials." : "Enter an HTTPS token or login URL without credentials or a query.");
  }
  return u;
}

export function saveAuth(input: z.infer<typeof authInput>, old: StoredHttpAuth | undefined, allowPrivate: boolean): StoredHttpAuth | undefined {
  const s: Settings = { ...input.settings };
  if (s.kind === "none") return undefined;
  s.origin = address(s.origin, allowPrivate, true).origin;
  if (s.kind === "apiKey") {
    if (!s.keyName || !/^[A-Za-z0-9_.-]{1,100}$/.test(s.keyName) || !s.keyLocation ||
        /^(_method|x-http-method-override|x-method-override|x-http-method)$/i.test(s.keyName) ||
        (s.keyLocation === "header" && OWN_HEADERS.test(s.keyName))) {
      throw new AccessError(400, "Enter a valid API key name and location.");
    }
  }
  if (s.kind === "oauth2" || s.kind === "login") {
    s.tokenUrl = address(s.tokenUrl, allowPrivate, false).toString();
    s.tokenPath = s.tokenPath || "access_token";
    if (readPath({}, s.tokenPath).problem) throw new AccessError(400, "Enter a valid token JSON path.");
    if (s.kind === "oauth2" && !s.grant) throw new AccessError(400, "Choose an OAuth grant.");
  }
  let c: Credentials = {};
  if (old?.settings.kind === s.kind) c = JSON.parse(decryptSecret(old.sealed)) as Credentials;
  for (const [k, v] of Object.entries(input.credentials ?? {})) if (v !== "") Object.assign(c, { [k]: v });
  const required = s.kind === "bearer" ? ["token"] as const
    : s.kind === "apiKey" ? ["key"] as const
    : s.kind === "basic" ? ["username", "password"] as const
    : s.kind === "login" ? ["loginBody"] as const
    : s.grant === "refresh_token" ? ["clientId", "refreshToken"] as const
    : ["clientId", "clientSecret"] as const;
  if (required.some((k) => !c[k])) throw new AccessError(400, "Fill in all required credentials for this authentication method.");
  if ((c.token && c.token.length < 4) || (c.key && c.key.length < 4) || (c.password && c.password.length < 4) ||
      (c.clientSecret && c.clientSecret.length < 4) || (c.refreshToken && c.refreshToken.length < 4)) {
    throw new AccessError(400, "Secret values must contain at least four characters.");
  }
  if (s.kind === "login") {
    try { const body = JSON.parse(c.loginBody!); if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); }
    catch { throw new AccessError(400, "The login body must be a JSON object."); }
  }
  return { settings: s, sealed: encryptSecret(JSON.stringify(c)), revision: randomUUID() };
}

type Token = { value: string; until: number };
const tokens = new Map<string, Token>();
const pending = new Map<string, Promise<Token>>();

/** Bind credentials to the configured origin. Token endpoints are explicitly configured by an admin. */
export function projectAuthorization(auth: StoredHttpAuth | undefined, orgId: string, projectId: string, store: ApiTestStore,
  allowPrivate: boolean, remember: (value: string) => void) {
  return async (req: SendRequest, mode: HttpRequest["authMode"]): Promise<SendRequest | { error: string }> => {
    if (mode === "custom") return req;
    const s = auth?.settings;
    if (mode === "none") {
      const u = new URL(req.url);
      const key = s?.kind === "apiKey" ? s.keyName?.toLowerCase() : undefined;
      if (key && s?.keyLocation === "query") for (const n of [...u.searchParams.keys()]) if (n.toLowerCase() === key) u.searchParams.delete(n);
      return { ...req, url: u.toString(), headers: req.headers.filter((h) => !/^(authorization|cookie)$/i.test(h.name) && !(key && s?.keyLocation === "header" && h.name.toLowerCase() === key)) };
    }
    if (!auth || !s || s.kind === "none") return req;
    const u = new URL(req.url);
    if (u.origin !== s.origin || u.username || u.password) return { error: "Project authentication is restricted to its configured API origin. Choose custom or no authentication for another origin." };
    const header = s.kind === "apiKey" && s.keyLocation === "header" ? s.keyName! : "Authorization";
    if ((!(s.kind === "apiKey" && s.keyLocation === "query") && req.headers.some((h) => h.name.toLowerCase() === header.toLowerCase())) ||
        (s.kind === "apiKey" && s.keyLocation === "query" && u.searchParams.has(s.keyName!))) return req;
    try {
      const c = JSON.parse(decryptSecret(auth.sealed)) as Credentials;
      for (const v of Object.values(c)) if (v) remember(v);
      if (s.kind === "login" && c.loginBody) {
        const visit = (v: unknown): void => {
          if (typeof v === "string") remember(v);
          else if (v && typeof v === "object") Object.values(v).forEach(visit);
        };
        visit(JSON.parse(c.loginBody));
      }
      let value: string;
      if (s.kind === "bearer") value = `Bearer ${c.token}`;
      else if (s.kind === "basic") value = `Basic ${Buffer.from(`${c.username}:${c.password}`).toString("base64")}`;
      else if (s.kind === "apiKey") {
        if (s.keyLocation === "query") { u.searchParams.set(s.keyName!, c.key!); return { ...req, url: u.toString() }; }
        value = c.key!;
      } else {
        const cacheKey = JSON.stringify([orgId, projectId, auth.revision]);
        let token = tokens.get(cacheKey);
        if (!token || token.until <= Date.now()) {
          let work = pending.get(cacheKey);
          if (!work) {
            work = (async (): Promise<Token> => {
              if (s.kind === "oauth2" && s.grant === "refresh_token") {
                const latest = (await store.read(orgId, projectId)).http.auth;
                if (!latest || latest.revision !== auth.revision) throw new Error();
                c.refreshToken = (JSON.parse(decryptSecret(latest.sealed)) as Credentials).refreshToken;
                if (c.refreshToken) remember(c.refreshToken);
              }
              let body: string;
              let contentType: string;
              if (s.kind === "login") { body = c.loginBody!; contentType = "application/json"; }
              else {
                const form = new URLSearchParams({ grant_type: s.grant!, client_id: c.clientId! });
                if (c.clientSecret) form.set("client_secret", c.clientSecret);
                if (s.grant === "refresh_token") form.set("refresh_token", c.refreshToken!);
                body = form.toString(); contentType = "application/x-www-form-urlencoded";
              }
              const answer = await sendHttp({ method: "POST", url: s.tokenUrl!, headers: [{ name: "Content-Type", value: contentType }], body }, { allowPrivate, maxBytes: 64_000 });
              if ("error" in answer || answer.status < 200 || answer.status >= 300) throw new Error();
              const json: unknown = JSON.parse(answer.body);
              const found = readPath(json, s.tokenPath!);
              if (typeof found.value !== "string" || found.value.length < 4 || /[\r\n\0]/.test(found.value)) throw new Error();
              const obj = json as Record<string, unknown>;
              if (s.kind === "oauth2" && s.grant === "refresh_token" && typeof obj.refresh_token === "string" && obj.refresh_token !== c.refreshToken) {
                if (obj.refresh_token.length < 4) throw new Error();
                const rotated = { ...c, refreshToken: obj.refresh_token };
                await store.update(orgId, projectId, (doc) => {
                  if (doc.http.auth?.revision === auth.revision) doc.http.auth.sealed = encryptSecret(JSON.stringify(rotated));
                });
                c.refreshToken = obj.refresh_token;
              }
              const seconds = typeof obj.expires_in === "number" && Number.isFinite(obj.expires_in) ? Math.max(0, Math.min(obj.expires_in, 3600)) : 300;
              return { value: found.value, until: Date.now() + Math.max(0, seconds - Math.min(30, seconds / 10)) * 1000 };
            })();
            pending.set(cacheKey, work);
          }
          try { token = await work; } finally { if (pending.get(cacheKey) === work) pending.delete(cacheKey); }
          if (tokens.size >= 500) tokens.delete(tokens.keys().next().value!);
          tokens.set(cacheKey, token);
        }
        remember(token.value);
        value = `Bearer ${token.value}`;
      }
      remember(value);
      if (/[\r\n\0]/.test(value)) return { error: "The configured authentication value is invalid." };
      return { ...req, headers: [...req.headers, { name: header, value }] };
    } catch {
      return { error: "Project authentication could not be applied. Check the credentials, token endpoint and server secret configuration." };
    }
  };
}
