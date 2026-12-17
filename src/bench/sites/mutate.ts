import { readFileSync } from "node:fs";
import { json, send, type Handler } from "./kit.js";

/**
 * A deliberate breakage of a fixture site, for scoring the explore cases (src/bench/caseQuality.ts).
 * `feature` names what the site does that the breakage damages, so the report can say what is unprotected.
 * `probe` (optional) is a GET path, visible once signed in, whose response the breakage must change: the unit
 * test uses it to prove a mutant really edits something (a needle that no longer matches would otherwise be a no-op).
 */
export interface Mutant { id: string; label: string; feature: string; probe?: string; wrap: (h: Handler) => Handler }

/** The page at `path` answers 500. */
export const pageFails = (h: Handler, path: string): Handler => (req, res, url, body) =>
  url.pathname === path ? send(res, 500, "text/html", "<h1>Something went wrong</h1>") : h(req, res, url, body);

/** The API at `path` answers `status` with `data`, whatever was asked. */
export const apiAnswers = (h: Handler, path: string, data: unknown, status = 200): Handler => (req, res, url, body) =>
  url.pathname === path ? json(res, data, status) : h(req, res, url, body);

/** The request body of a POST to `path` is edited before the site sees it. */
export const editRequest = (h: Handler, path: string, edit: (body: string) => string): Handler => (req, res, url, body) =>
  url.pathname === path && req.method === "POST" ? h(req, res, url, edit(body)) : h(req, res, url, body);

/** The response body of every answer whose path passes `when` is edited on its way out. */
export const editResponse = (h: Handler, when: (path: string) => boolean, edit: (text: string) => string): Handler => (req, res, url, body) => {
  if (!when(url.pathname)) return h(req, res, url, body);
  const parts: Buffer[] = [];
  const end = res.end.bind(res);
  res.write = ((c: string | Buffer) => (parts.push(Buffer.from(c)), true)) as typeof res.write;
  res.end = ((c?: string | Buffer) => {
    if (c) parts.push(Buffer.from(c));
    return end(edit(Buffer.concat(parts).toString("utf8")));
  }) as typeof res.end;
  h(req, res, url, body);
};

/** Every HTML page, edited. */
export const editPages = (h: Handler, from: string, to: string): Handler =>
  editResponse(h, (p) => !p.startsWith("/static/") && !p.startsWith("/api/"), (t) => t.split(from).join(to));

/**
 * One of the site's own scripts (/static/<file>) served with `from` replaced by `to`. The needle is checked against the
 * file when the mutant is built, so a script that moved on makes the build throw rather than the mutant silently do nothing.
 */
export function editScript(h: Handler, dir: URL, file: string, from: string, to: string): Handler {
  const src = readFileSync(new URL(file, dir), "utf8");
  if (!src.includes(from)) throw new Error(`mutant needle not found in ${file}: ${from.slice(0, 60)}`);
  const edited = src.split(from).join(to);
  return (req, res, url, body) => url.pathname === `/static/${file}` ? send(res, 200, "text/javascript", edited) : h(req, res, url, body);
}
