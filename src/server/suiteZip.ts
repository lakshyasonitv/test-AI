import { getServiceClient } from "../db.js";
import type { Role } from "./authz.js";
import { zipFiles } from "../stages/xlsxReport.js";
import { getCaseScript, listSuiteCases } from "./library.js";

/** Sorted unique `NAME=` lines (names only, never values) for every process.env.NAME the specs read. */
export function envExample(specs: string[]): string {
  const names = new Set<string>();
  for (const s of specs) for (const m of s.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) names.add(m[1]);
  return [...names].sort().map((n) => `${n}=\n`).join("");
}

const slugOf = (s: string, fallback: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || fallback;

const CONFIG = `import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  use: { screenshot: "only-on-failure" },
});
`;

export async function suiteZip(
  userId: string, orgId: string, role: Role, suiteId: string,
): Promise<{ name: string; zip: Buffer }> {
  const cases = await listSuiteCases(userId, orgId, role, suiteId); // access check inside
  const scripts = await Promise.all(cases.map((c) => getCaseScript(userId, orgId, role, c.id)));
  const pad = (n: number) => String(n + 1).padStart(2, "0");
  const specs = cases.map((c, i) => ({
    name: `tests/${pad(i)}-${slugOf(c.title, "case")}.spec.ts`,
    data: Buffer.from(scripts[i].spec, "utf8"),
  }));
  const { data } = (await getServiceClient()?.from("suites").select("name").eq("id", suiteId).maybeSingle()) ?? {};
  return {
    name: slugOf(String((data as { name?: unknown } | null)?.name ?? ""), "suite"),
    zip: zipFiles([
      ...specs,
      { name: "playwright.config.ts", data: Buffer.from(CONFIG) },
      { name: ".env.example", data: Buffer.from(envExample(scripts.map((s) => s.spec))) },
    ]),
  };
}
