import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { app } from "../src/server/index.js";
import { invalidateMemberships } from "../src/server/authz.js";
import { LOCAL_USER_ID } from "../src/server/auth.js";
import { _resetJiraSessions, getConnection, renewableConnection, saveConnection } from "../src/jira/session.js";
import { _resetJiraRenewals, liveConnection } from "../src/jira/refresh.js";

/**
 * D-88 — the Jira sign-in renews itself with Atlassian's rotating refresh token, in memory only.
 * Atlassian faked by stubbing global fetch. Shapes from Atlassian's OAuth 2.0 (3LO) page: POST
 * auth.atlassian.com/oauth/token { grant_type: "refresh_token", client_id, client_secret,
 * refresh_token } -> { access_token, refresh_token, expires_in }; the refresh token sent is disabled.
 */

const CLOUD = "11111111-2222-3333-4444-555555555555";
const SITES = [{ id: CLOUD, name: "acme", url: "https://acme.atlassian.net" }];
const USER = LOCAL_USER_ID; // the synthetic local user (auth off)

let calls: { url: string; body: any }[] = [];
let refreshReply: () => Response;
let n = 0;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  delete process.env.AUTH_ENABLED;
  delete process.env.DB_ENABLED;
  invalidateMemberships();
  _resetJiraSessions();
  _resetJiraRenewals();
  process.env.JIRA_ENABLED = "true";
  process.env.JIRA_CLIENT_ID = "cid";
  process.env.JIRA_CLIENT_SECRET = "client-secret-XYZ";
  calls = []; n = 0;
  refreshReply = () => { n++; return json({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600 }); };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url: u, body });
    if (u === "https://auth.atlassian.com/oauth/token") {
      if (body?.grant_type === "refresh_token") return refreshReply();
      return json({ access_token: "access-0", refresh_token: "refresh-0", expires_in: 3600 });
    }
    if (u === "https://api.atlassian.com/oauth/token/accessible-resources") return json([{ ...SITES[0], scopes: ["read:jira-work"] }]);
    if (u.startsWith(`https://api.atlassian.com/ex/jira/${CLOUD}/rest/api/3/issue/`)) {
      return json({ key: "TBS-1", fields: { summary: "Log in", description: null } });
    }
    throw new Error(`unexpected fetch ${u}`);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["JIRA_ENABLED", "JIRA_CLIENT_ID", "JIRA_CLIENT_SECRET"]) delete process.env[k];
});

/** A connection whose hour is already up. */
function expired(refreshToken?: string) {
  saveConnection(USER, { accessToken: "old-access", expiresAt: Date.now() - 1, sites: SITES, ...(refreshToken ? { refreshToken } : {}) });
}

const refreshCalls = () => calls.filter((c) => c.body?.grant_type === "refresh_token");

describe("signing in keeps the refresh token", () => {
  it("the sign-in link asks for offline_access, and the token from the callback is kept in memory", async () => {
    const start = await request(app).post("/api/jira/connect");
    expect(new URL(start.body.authorizeUrl).searchParams.get("scope")).toBe("read:jira-work offline_access");
    const state = new URL(start.body.authorizeUrl).searchParams.get("state")!;
    await request(app).get(`/api/jira/callback?code=c&state=${encodeURIComponent(state)}`);
    expect(getConnection(USER)?.refreshToken).toBe("refresh-0");
    // The token never reaches the browser.
    const status = await request(app).get("/api/jira/status");
    expect(JSON.stringify(status.body)).not.toContain("refresh-0");
  });
});

describe("an expired sign-in renews itself", () => {
  it("Atlassian's documented refresh body; the NEW refresh token is kept; the user stays connected", async () => {
    expired("refresh-A");
    const story = await request(app).get("/api/jira/issue/TBS-1");
    expect(story.status).toBe(200);
    expect(refreshCalls()).toHaveLength(1);
    expect(refreshCalls()[0].body).toEqual({ grant_type: "refresh_token", client_id: "cid", client_secret: "client-secret-XYZ", refresh_token: "refresh-A" });
    const c = getConnection(USER)!;
    expect(c.accessToken).toBe("access-1");
    expect(c.refreshToken).toBe("refresh-1"); // rotated: the one sent is disabled, the new one kept
    expect(c.sites).toEqual(SITES);
    expect(c.expiresAt).toBeGreaterThan(Date.now() + 50 * 60_000);
    const issueCall = calls.find((x) => x.url.includes("/rest/api/3/issue/"))!;
    expect(issueCall).toBeTruthy();
    expect((await request(app).get("/api/jira/status")).body.connected).toBe(true);
  });

  it("two requests at once share ONE renewal (a second would send a disabled token)", async () => {
    expired("refresh-A");
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const inner = refreshReply;
    refreshReply = () => inner();
    const fetchMock = globalThis.fetch as any;
    const original = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/oauth/token")) await gate;
      return original(url, init);
    });
    const a = liveConnection(USER);
    const b = liveConnection(USER);
    const c = liveConnection(USER);
    release();
    const [ra, rb, rc] = await Promise.all([a, b, c]);
    expect(refreshCalls()).toHaveLength(1);
    expect(ra?.accessToken).toBe("access-1");
    expect(rb).toBe(ra);
    expect(rc).toBe(ra);
  });

  it("a refused refresh token (unused 90 days, access removed) means Connect Jira again", async () => {
    expired("refresh-A");
    refreshReply = () => json({ error: "invalid_grant", error_description: "Unknown or invalid refresh token." }, 403);
    const r = await request(app).get("/api/jira/issue/TBS-1");
    expect(r.status).toBe(401);
    expect(r.body.signedOut).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain("refresh-A");
    expect(getConnection(USER)).toBeNull();
    expect(renewableConnection(USER)).toBeNull(); // forgotten
  });

  it("Jira briefly unreachable is NOT a sign-out: the refresh token is kept for the next try", async () => {
    expired("refresh-A");
    refreshReply = () => json({}, 503);
    const r = await request(app).get("/api/jira/issue/TBS-1");
    expect(r.status).toBe(502);
    expect(r.body.signedOut).toBeUndefined();
    expect(renewableConnection(USER)?.refreshToken).toBe("refresh-A");
    refreshReply = () => json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 });
    expect((await request(app).get("/api/jira/issue/TBS-1")).status).toBe(200);
    expect(getConnection(USER)?.refreshToken).toBe("refresh-9");
  });

  it("a sign-in without a refresh token ends with its hour, exactly as before", async () => {
    expired();
    const r = await request(app).get("/api/jira/issue/TBS-1");
    expect(r.status).toBe(401);
    expect(refreshCalls()).toHaveLength(0);
    expect((await request(app).get("/api/jira/status")).body.connected).toBe(false);
  });

  it("Disconnect forgets the refresh token too", async () => {
    expired("refresh-A");
    await request(app).post("/api/jira/disconnect");
    expect(await liveConnection(USER)).toBeNull();
    expect(refreshCalls()).toHaveLength(0);
  });

  it("the refresh token and client secret never reach a log line", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    expired("refresh-A");
    refreshReply = () => json({}, 500);
    await request(app).get("/api/jira/issue/TBS-1");
    refreshReply = () => json({ error: "invalid_grant" }, 403);
    await request(app).get("/api/jira/issue/TBS-1");
    const logged = spies.flatMap((s) => s.mock.calls.flat()).map(String).join("\n");
    expect(logged).not.toContain("refresh-A");
    expect(logged).not.toContain("client-secret-XYZ");
    spies.forEach((s) => s.mockRestore());
  });
});
