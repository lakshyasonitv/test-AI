import { jiraEnabled } from "./client.js";
import { api, getJson } from "./bugs.js";
import type { JiraConnection, JiraSite } from "./session.js";

/**
 * "Browse Jira" (D-95): list the user's Jira projects, list a project's tickets, and let the person
 * tick up to 10 to run. Read-only: every call here needs only `read:jira-work`, the scope the
 * sign-in already asks for, so nobody is asked to consent again.
 *
 * Read from the REST v3 OpenAPI spec (fetched 2026-11-17), not recalled:
 *   - GET /project/search?action=browse&expand=issueTypes   projects the user can see, with their types
 *   - GET /search/jql?jql&fields&maxResults&nextPageToken    tickets; `issues`, `nextPageToken`, `isLast`
 *     (the older GET /search is marked deprecated in the spec, so it is not used)
 *
 * THE SEARCH IS BUILT HERE, NEVER TAKEN FROM THE BROWSER. The browser sends a project key and three
 * filter values; `buildTicketJql` checks the key's shape, maps the status to one of three fixed
 * status categories, and quotes the type and the words — so nothing the browser sends can change
 * what the query means.
 */

export function jiraBrowseEnabled(): boolean {
  return jiraEnabled() && process.env.JIRA_BROWSE_ENABLED === "true";
}

/** Most tickets one batch may run: each one is a full run and spends AI calls. */
export const MAX_BATCH_TICKETS = 10;

export interface BrowseProject { id: string; key: string; name: string; issueTypes: string[] }
export interface BrowseTicket { key: string; title: string; type: string; status: string; statusCategory: string }

/** A Jira project key: a letter, then letters, digits or underscores (Jira's own rule). */
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;

/** The three status categories every Jira has, by the fixed keys the filter sends. */
const STATUS_CATEGORY: Record<string, string> = { todo: "To Do", inprogress: "In Progress", done: "Done" };

/** A JQL string literal: backslash and double quote escaped, so the value can't end the string. */
function quote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * The ticket search for one project. Returns null when the project key is not a key. Free text is
 * reduced to plain words (Jira's text search reads + - & | ! ( ) { } [ ] ^ ~ * ? : as operators, and
 * a stray one makes Jira refuse the whole query), then quoted.
 */
export function buildTicketJql(opts: { projectKey: string; type?: string; status?: string; text?: string }): string | null {
  if (!PROJECT_KEY.test(opts.projectKey)) return null;
  const parts = [`project = ${quote(opts.projectKey)}`];
  const type = (opts.type ?? "").trim().slice(0, 60);
  if (type) parts.push(`issuetype = ${quote(type)}`);
  const cat = STATUS_CATEGORY[opts.status ?? ""];
  if (cat) parts.push(`statusCategory = ${quote(cat)}`);
  const words = (opts.text ?? "").replace(/[+\-&|!(){}[\]^~*?:\\"/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  if (words) parts.push(`text ~ ${quote(words)}`);
  return `${parts.join(" AND ")} ORDER BY updated DESC`;
}

/** Projects this user can see, by name, each with its issue type names (for the type filter). */
export async function listBrowseProjects(
  conn: JiraConnection, site: JiraSite, opts: { query?: string; startAt?: number } = {},
): Promise<{ projects: BrowseProject[]; isLast: boolean; startAt: number }> {
  const q = new URLSearchParams({
    action: "browse", orderBy: "name", expand: "issueTypes", maxResults: "50", startAt: String(Math.max(0, opts.startAt ?? 0)),
  });
  if (opts.query?.trim()) q.set("query", opts.query.trim().slice(0, 100));
  const body = await getJson(conn, `${api(site)}/project/search?${q}`, "the project list");
  const values: any[] = Array.isArray(body.values) ? body.values : [];
  const projects = values
    .filter((p) => p && typeof p.id === "string" && typeof p.key === "string" && !p.archived && !p.deleted)
    .map((p) => ({
      id: p.id as string,
      key: p.key as string,
      name: String(p.name ?? p.key),
      issueTypes: [...new Set((Array.isArray(p.issueTypes) ? p.issueTypes : [])
        .filter((t: any) => t && typeof t.name === "string" && !t.subtask).map((t: any) => t.name as string))] as string[],
    }));
  return { projects, isLast: body.isLast !== false, startAt: Number(body.startAt) || 0 };
}

/** One page of tickets for a search built by `buildTicketJql`. Only the fields the list shows. */
export async function searchTickets(
  conn: JiraConnection, site: JiraSite, jql: string, pageToken?: string,
): Promise<{ tickets: BrowseTicket[]; nextPageToken: string | null }> {
  const q = new URLSearchParams({ jql, fields: "summary,issuetype,status", maxResults: "50" });
  if (pageToken) q.set("nextPageToken", pageToken.slice(0, 2000));
  const body = await getJson(conn, `${api(site)}/search/jql?${q}`, "the tickets in this project");
  const issues: any[] = Array.isArray(body.issues) ? body.issues : [];
  return {
    tickets: issues
      .filter((i) => i && typeof i.key === "string")
      .map((i) => ({
        key: i.key as string,
        title: String(i.fields?.summary ?? ""),
        type: String(i.fields?.issuetype?.name ?? ""),
        status: String(i.fields?.status?.name ?? ""),
        statusCategory: String(i.fields?.status?.statusCategory?.key ?? ""),
      })),
    nextPageToken: body.isLast === false && typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : null,
  };
}
