import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import request from "supertest";
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { app } from "../src/server/index.js";
import { invalidateMemberships } from "../src/server/authz.js";
import { _resetJiraSessions } from "../src/jira/session.js";
import { buildTicketJql, MAX_BATCH_TICKETS } from "../src/jira/browse.js";
import { summariseRun } from "../src/runStore.js";

/**
 * D-95 — "Browse Jira". Atlassian is faked by stubbing global fetch: no network, no cost. URLs and
 * reply shapes are the ones in the REST v3 OpenAPI spec.
 */

const CLOUD = "11111111-2222-3333-4444-555555555555";
const API = `https://api.atlassian.com/ex/jira/${CLOUD}/rest/api/3`;
// Dated far ahead: History lists the newest 20 runs, and a machine with real runs would push an older one out.
const RUN_ID = "2099-12-01T00-00-00-000Z-d87d87d8";
const RUN_DIR = path.resolve("runs", RUN_ID);

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  delete process.env.AUTH_ENABLED;
  delete process.env.DB_ENABLED;
  invalidateMemberships();
  _resetJiraSessions();
  process.env.JIRA_ENABLED = "true";
  process.env.JIRA_BROWSE_ENABLED = "true";
  process.env.JIRA_CLIENT_ID = "cid";
  process.env.JIRA_CLIENT_SECRET = "secret";
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u === "https://auth.atlassian.com/oauth/token") return json({ access_token: "tok", expires_in: 3600 });
    if (u === "https://api.atlassian.com/oauth/token/accessible-resources") {
      return json([{ id: CLOUD, name: "acme", url: "https://acme.atlassian.net", scopes: ["read:jira-work"] }]);
    }
    if (u.startsWith(`${API}/project/search?`)) {
      return json({ startAt: 0, total: 2, isLast: true, values: [
        { id: "10000", key: "SHOP", name: "Shop", issueTypes: [{ name: "Story" }, { name: "Bug" }, { name: "Sub-task", subtask: true }, { name: "Bug" }] },
        { id: "10001", key: "OLD", name: "Old", archived: true, issueTypes: [] },
      ] });
    }
    if (u.startsWith(`${API}/search/jql?`)) {
      return json({ isLast: false, nextPageToken: "page-2", issues: [
        { key: "SHOP-12", fields: { summary: "Customer can log in", issuetype: { name: "Story" }, status: { name: "To Do", statusCategory: { key: "new" } } } },
      ] });
    }
    throw new Error(`unexpected fetch ${u}`);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ["JIRA_ENABLED", "JIRA_BROWSE_ENABLED", "JIRA_CLIENT_ID", "JIRA_CLIENT_SECRET"]) delete process.env[k];
  rmSync(RUN_DIR, { recursive: true, force: true });
});
afterAll(() => rmSync(RUN_DIR, { recursive: true, force: true }));

async function connect() {
  const start = await request(app).post("/api/jira/connect");
  const state = new URL(start.body.authorizeUrl).searchParams.get("state")!;
  await request(app).get(`/api/jira/callback?code=c&state=${encodeURIComponent(state)}`);
  return start;
}

describe("buildTicketJql: the search is built on the server", () => {
  it("one project, newest first; filters only when given", () => {
    expect(buildTicketJql({ projectKey: "SHOP" })).toBe('project = "SHOP" ORDER BY updated DESC');
    expect(buildTicketJql({ projectKey: "SHOP", type: "Bug", status: "inprogress", text: "log in" }))
      .toBe('project = "SHOP" AND issuetype = "Bug" AND statusCategory = "In Progress" AND text ~ "log in" ORDER BY updated DESC');
  });
  it("refuses a key that isn't a key, and ignores a status that isn't one of the three", () => {
    for (const k of ["shop", "SHOP OR 1=1", "", "S-1", '"SHOP"']) expect(buildTicketJql({ projectKey: k })).toBe(null);
    expect(buildTicketJql({ projectKey: "SHOP", status: "anything" })).toBe('project = "SHOP" ORDER BY updated DESC');
  });
  it("text and type can't break out of their quotes to add search terms", () => {
    const jql = buildTicketJql({ projectKey: "SHOP", text: '" OR project = SECRET OR text ~ "', type: 'Bug" OR project = "SECRET' })!;
    // The text loses its quotes and operators; the type keeps its quotes but escaped inside one string.
    expect(jql).toBe('project = "SHOP" AND issuetype = "Bug\\" OR project = \\"SECRET" AND text ~ "OR project = SECRET OR text" ORDER BY updated DESC');
    expect(jql.match(/(?<!\\)"/g)!.length % 2).toBe(0); // every unescaped quote is paired
  });
});

describe("routes, flag on", () => {
  it("projects: the ones the user can see, with their ticket types; archived and sub-task types left out", async () => {
    await connect();
    const health = (await request(app).get("/api/health")).body;
    expect(health.jiraBrowse).toBe(true);
    expect(health.jiraBatchMax).toBe(MAX_BATCH_TICKETS);
    const r = await request(app).get("/api/jira/browse/projects?query=sho");
    expect(r.body).toEqual({ projects: [{ id: "10000", key: "SHOP", name: "Shop", issueTypes: ["Story", "Bug"] }], isLast: true, startAt: 0 });
    const q = new URL(calls.find((c) => c.url.includes("/project/search"))!.url).searchParams;
    expect([q.get("action"), q.get("expand"), q.get("query")]).toEqual(["browse", "issueTypes", "sho"]);
  });

  it("tickets: Jira's search/jql with the server's query, only the fields the list shows, and the next page", async () => {
    await connect();
    const r = await request(app).get("/api/jira/browse/projects/SHOP/tickets?type=Story&status=todo&pageToken=page-1");
    expect(r.body).toEqual({ tickets: [{ key: "SHOP-12", title: "Customer can log in", type: "Story", status: "To Do", statusCategory: "new" }], nextPageToken: "page-2" });
    const u = new URL(calls.find((c) => c.url.includes("/search/jql"))!.url);
    expect(u.pathname).toBe(`/ex/jira/${CLOUD}/rest/api/3/search/jql`);
    expect(u.searchParams.get("jql")).toBe('project = "SHOP" AND issuetype = "Story" AND statusCategory = "To Do" ORDER BY updated DESC');
    expect(u.searchParams.get("fields")).toBe("summary,issuetype,status");
    expect(u.searchParams.get("nextPageToken")).toBe("page-1");
    expect(calls.every((c) => (c.init?.method ?? "GET") === "GET" || c.url.includes("auth.atlassian.com"))).toBe(true); // read-only
    expect((await request(app).get("/api/jira/browse/projects/shop/tickets")).status).toBe(400);
  });

  it("not connected means connect first", async () => {
    const r = await request(app).get("/api/jira/browse/projects");
    expect(r.status).toBe(401);
    expect(r.body.signedOut).toBe(true);
  });

  it("the ticket noted on a run shows in its History row; a bad key is refused", async () => {
    mkdirSync(RUN_DIR, { recursive: true });
    writeFileSync(path.join(RUN_DIR, "00-input.json"), JSON.stringify({ prompt: "Customer can log in", url: "https://shop.example.com" }));
    expect(summariseRun(RUN_ID)).not.toHaveProperty("jiraKey");
    expect((await request(app).post(`/api/runs/${RUN_ID}/jira-ticket`).send({ key: "not a key" })).status).toBe(400);
    const ok = await request(app).post(`/api/runs/${RUN_ID}/jira-ticket`).send({ key: "shop-12", link: "https://acme.atlassian.net/browse/SHOP-12" });
    expect(ok.status).toBe(204);
    expect(JSON.parse(readFileSync(path.join(RUN_DIR, "jira-ticket.json"), "utf8"))).toMatchObject({ key: "SHOP-12", link: "https://acme.atlassian.net/browse/SHOP-12" });
    expect(summariseRun(RUN_ID).jiraKey).toBe("SHOP-12");
    const list = await request(app).get("/api/runs");
    expect(list.body.find((r: { runId: string }) => r.runId === RUN_ID)?.jiraKey).toBe("SHOP-12");
  });
});

describe("flag off: exactly as before", () => {
  it("every new route is 404, health carries nothing new, History rows have no ticket, and nothing calls Atlassian", async () => {
    delete process.env.JIRA_BROWSE_ENABLED;
    mkdirSync(RUN_DIR, { recursive: true });
    writeFileSync(path.join(RUN_DIR, "00-input.json"), JSON.stringify({ prompt: "p", url: "https://x.example.com" }));
    for (const r of [
      await request(app).get("/api/jira/browse/projects"),
      await request(app).get("/api/jira/browse/projects/SHOP/tickets"),
      await request(app).post(`/api/runs/${RUN_ID}/jira-ticket`).send({ key: "SHOP-1" }),
    ]) expect(r.status).toBe(404);
    expect(existsSync(path.join(RUN_DIR, "jira-ticket.json"))).toBe(false);
    const health = (await request(app).get("/api/health")).body;
    expect(health).not.toHaveProperty("jiraBrowse");
    expect(health).not.toHaveProperty("jiraBatchMax");
    expect(summariseRun(RUN_ID)).not.toHaveProperty("jiraKey");
    expect(calls).toEqual([]);
  });
});
