import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";

/** Small helpers shared by the fixture sites. Node's http only, nothing else. */
export type Handler = (req: IncomingMessage, res: ServerResponse, url: URL, body: string) => void;

export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (part.slice(0, i) === name) return part.slice(i + 1);
  }
  return undefined;
}

export function send(res: ServerResponse, status: number, type: string, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": `${type}; charset=utf-8`, ...headers });
  res.end(body);
}

export const html = (res: ServerResponse, body: string, status = 200): void => send(res, status, "text/html", body, {});
export const json = (res: ServerResponse, data: unknown, status = 200): void => send(res, status, "application/json", JSON.stringify(data));
export const redirect = (res: ServerResponse, to: string, headers: Record<string, string> = {}): void => {
  res.writeHead(303, { location: to, ...headers });
  res.end();
};

/** Only same-site paths: a `next` of "//evil" or "http://..." falls back to the default. */
export const safeNext = (next: string | null, fallback: string): string => (next && /^\/(?!\/)/.test(next) ? next : fallback);

/** Serves /static/<file> out of a site's own folder. Returns true when it answered. */
export function serveStatic(dir: URL, res: ServerResponse, url: URL): boolean {
  const m = /^\/static\/([\w.-]+)$/.exec(url.pathname);
  if (!m) return false;
  try {
    send(res, 200, m[1].endsWith(".css") ? "text/css" : "text/javascript", readFileSync(new URL(m[1], dir), "utf8"));
  } catch {
    send(res, 404, "text/plain", "not found");
  }
  return true;
}

export async function listen(handler: Handler): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        handler(req, res, new URL(req.url ?? "/", "http://127.0.0.1"), Buffer.concat(chunks).toString("utf8"));
      } catch (e) {
        send(res, 500, "text/plain", String(e));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }),
  };
}
