import { getServiceClient } from "../db.js";
import type { Role } from "./authz.js";
import { getCaseScript, listSuiteCases } from "./library.js";

/** CRC32 (zip's polynomial), by table. */
const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A stored (method 0) zip: local headers, central directory, end record. */
export function zipStored(files: { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // utf-8 names
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(f.data.length, 18);
    head.writeUInt32LE(f.data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    head.copy(dir, 8, 6, 8); // flags
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(f.data.length, 20);
    dir.writeUInt32LE(f.data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    local.push(head, name, f.data);
    central.push(dir, name);
    offset += 30 + name.length + f.data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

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
    zip: zipStored([
      ...specs,
      { name: "playwright.config.ts", data: Buffer.from(CONFIG) },
      { name: ".env.example", data: Buffer.from(envExample(scripts.map((s) => s.spec))) },
    ]),
  };
}
