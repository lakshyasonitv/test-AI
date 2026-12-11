import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * D-95 — the "Browse Jira" panel in public/app.js keeps the platform's UI rules (CLAUDE.md rules 3
 * and 4), and starts runs only through the ordinary POST /api/runs.
 */

const APP = readFileSync("public/app.js", "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF
const CSS = readFileSync("public/style.css", "utf8").replace(/\r\n/g, "\n");

const START = '// "Browse Jira" (D-95)';
const s = APP.indexOf(START);
const e = APP.indexOf("\n}\n", APP.indexOf("function paintJiraBrowse"));
const BLOCK = APP.slice(s, e);
const CODE = BLOCK.split("\n").map((l) => { const i = l.indexOf("//"); return i < 0 ? l : l.slice(0, i); }).join("\n");

describe("the Browse Jira panel in app.js", () => {
  it("is found (the guards below are not vacuous)", () => {
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(s);
    for (const fn of ["function openJiraBrowse", "function jbStartBatch", "function paintJiraBrowse"]) expect(BLOCK).toContain(fn);
  });

  it("uses only classes the stylesheets already define (rule 3)", () => {
    const used = new Set<string>();
    for (const m of BLOCK.matchAll(/class(?:Name)?\s*=\s*"([^"$]+)"/g)) for (const c of m[1].split(/\s+/).filter(Boolean)) used.add(c);
    for (const m of BLOCK.matchAll(/"(badge-[a-z]+)"/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(8);
    const missing = [...used].filter((c) => !new RegExp(`\\.${c.replace(/-/g, "\\-")}(?![\\w-])`).test(CSS));
    expect(missing).toEqual([]);
  });

  it("never toggles .hidden and never calls showView (rule 4)", () => {
    expect(CODE).not.toMatch(/classList\.(add|remove|toggle)\(\s*["']hidden["']/);
    expect(CODE).not.toMatch(/\bshowView\s*\(/);
  });

  it("is only switched on by /api/health, and its button only drawn when it is", () => {
    expect(APP).toMatch(/if \(h && h\.jiraBrowse === true\) enableJiraBrowse\(h\.jiraBatchMax\);/);
    expect(APP).toContain('${jiraBrowseOn ? btn("browse", "Browse Jira") : ""}');
  });

  it("starts each run through POST /api/runs with review on, and nothing else that writes", () => {
    expect(CODE).toContain('api("/api/runs", {');
    expect(CODE).toContain("gateReview: true");
    expect(CODE).toMatch(/JSON\.stringify\(\{ prompt: story\.promptText, url, coverage, options, projectId: project\.id \}\)/);
    // The only other writes: noting the ticket on the run (History), and "+ New project".
    expect(CODE.match(/method: "POST"/g)).toHaveLength(3);
    expect(CODE).toContain("/jira-ticket`");
    expect(CODE).toContain('api("/api/projects", {');
  });

  it('"+ New project" is drawn only for admins and owners, and asks for just a name and a website', () => {
    expect(CODE).toMatch(/function jbCanCreateProject\(\) \{\s*return !auth\.required \|\| \(!!auth\.role && roleAtLeast\(auth\.role, "admin"\)\);/);
    expect(CODE).toContain("${jbCanCreateProject() ? (jb.newProj ?");
    expect(CODE).toContain("JSON.stringify({ name, baseUrl: url })");
    expect(CODE.match(/data-jbr="np[a-z]+"/g)?.sort()).toEqual(['data-jbr="npname"', 'data-jbr="npurl"']);
  });

  it("can't select more than the batch limit", () => {
    expect(CODE).toContain("jb.selected.size < jiraBatchMax");
    expect(CODE).toContain(".slice(0, jiraBatchMax)");
  });
});
