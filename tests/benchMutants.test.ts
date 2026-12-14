import { describe, expect, it } from "vitest";
import { GREENLEAF_MUTANTS } from "../src/bench/sites/greenleaf/mutants.js";
import { GREENLEAF_LOGIN, greenleaf } from "../src/bench/sites/greenleaf/server.js";
import { listen, type Handler } from "../src/bench/sites/kit.js";
import type { Mutant } from "../src/bench/sites/mutate.js";
import { NORTHWIND_MUTANTS } from "../src/bench/sites/northwind/mutants.js";
import { NORTHWIND_LOGIN, northwind } from "../src/bench/sites/northwind/server.js";

/** Fetches `probe` from a site (signed in), returning status and body. No browser. */
async function fetchProbe(handler: Handler, form: { path: string; fields: Record<string, string> }, probe: string): Promise<string> {
  const site = await listen(handler);
  try {
    const login = await fetch(site.base + form.path, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form.fields) });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    const r = await fetch(site.base + probe, { headers: { cookie } });
    return `${r.status}\n${await r.text()}`;
  } finally { await site.close(); }
}

const sites = [
  { name: "greenleaf", base: greenleaf, mutants: GREENLEAF_MUTANTS, form: { path: "/login", fields: { email: GREENLEAF_LOGIN.user, password: GREENLEAF_LOGIN.password } } },
  { name: "northwind", base: northwind, mutants: NORTHWIND_MUTANTS, form: { path: "/signin", fields: { username: NORTHWIND_LOGIN.user, passphrase: NORTHWIND_LOGIN.password } } },
];

describe.each(sites)("$name mutants", ({ base, mutants, form }) => {
  it("have unique ids and name the feature they break", () => {
    expect(new Set(mutants.map((m: Mutant) => m.id)).size).toBe(mutants.length);
    expect(mutants.length).toBeGreaterThanOrEqual(10);
    for (const m of mutants) expect(m.feature.length).toBeGreaterThan(3);
  });

  it("each one with a probe really changes what the site answers", async () => {
    for (const m of mutants.filter((x: Mutant) => x.probe)) {
      const [good, bad] = await Promise.all([fetchProbe(base(), form, m.probe!), fetchProbe(m.wrap(base()), form, m.probe!)]);
      expect(bad, m.id).not.toBe(good);
    }
  });
});
