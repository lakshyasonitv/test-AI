import { listen } from "./kit.js";
import { greenleaf } from "./greenleaf/server.js";
import { northwind } from "./northwind/server.js";

export const sites = { greenleaf, northwind } as const;
export type SiteName = keyof typeof sites;

/** Starts one fixture site on 127.0.0.1, random port. Each call gets its own in-memory orders and sessions. */
export function serveSite(name: SiteName): Promise<{ base: string; close: () => Promise<void> }> {
  return listen(sites[name]());
}
