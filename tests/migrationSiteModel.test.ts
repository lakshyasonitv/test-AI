import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Site-model phase 3 migration, files only. Reads text; nothing here touches a database.
const read = (p: string) => readFileSync(p, "utf8");
const NEW = "supabase/migrations/20261208120000_project_signin_credentials.sql";
const sql = read(NEW).replace(/--.*$/gm, "");

describe("project_signin credentials migration", () => {
  it("alters only public.project_signin", () => {
    expect(sql).not.toMatch(/create\s+table|drop\s+table|create\s+policy/i);
    const tables = [...sql.matchAll(/alter\s+table\s+(\S+)/gi)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThan(0);
    expect(new Set(tables)).toEqual(new Set(["public.project_signin"]));
    expect([...sql.matchAll(/comment\s+on\s+column\s+(\S+)/gi)].map((m) => m[1])).toEqual(["public.project_signin.sealed"]);
  });

  it("the kind check lists exactly the two kinds", () => {
    const m = /check\s*\(\s*kind\s+in\s*\(([^)]*)\)\s*\)/i.exec(sql);
    expect(m).not.toBeNull();
    expect([...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1])).toEqual(["salesforce-connection", "credentials-form"]);
  });

  it("adds exactly one column: sealed jsonb", () => {
    const cols = [...sql.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?(\w+)\s+(\w+)/gi)];
    expect(cols.map((c) => [c[1], c[2]])).toEqual([["sealed", "jsonb"]]);
  });

  it("the apply note names the three files in order, excludes project_map, and forbids db push", () => {
    const md = read("supabase/APPLY-site-model.md");
    const order = ["20261201120000_project_signin.sql", "20261203120000_project_test_site.sql", "20261208120000_project_signin_credentials.sql"].map((f) => md.indexOf(f));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(md).toMatch(/20261202120000_project_map\.sql[^\n]*(excluded|not apply|do not)/i);
    expect(md).toMatch(/do not[^\n]*db push/i);
    expect(md).toMatch(/never runs/i);
  });

  it("the three existing migrations are unchanged since 344a396", () => {
    // SHA-256 from commit 344a396, with LF line endings. CI only needs the working tree.
    const baseline = {
      "20261201120000_project_signin.sql": "9171b4e09c9d1b04793f8c9d7a6e6509e109ea0b9f498edbd64dea9d78a57892",
      "20261202120000_project_map.sql": "8c95d991c47704bca5ed8822ec751dafc37ea9caea22225df431c6f8ea3c2f92",
      "20261203120000_project_test_site.sql": "7eac42c54fe54407d6f8cd6c43a77e100e987696a5a8e3ca2dd60394bab5948c",
    };
    for (const [file, expected] of Object.entries(baseline)) {
      const sql = read(`supabase/migrations/${file}`).replace(/\r\n/g, "\n");
      expect(createHash("sha256").update(sql).digest("hex"), file).toBe(expected);
    }
  });
});
