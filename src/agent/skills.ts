import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * A skill is a markdown playbook with a small frontmatter: which task kinds select it, which
 * actions it may use, which code verifiers back its rules, whether it may commit changes, and how
 * many turns it gets. Skills live in the top-level `skills/<name>/SKILL.md` (not under docs/, which
 * .dockerignore excludes). Selection is code (`skillFor`); the model never picks a skill.
 */
export const skillFrontmatter = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]*$/),
  description: z.string().trim().min(1),
  taskKinds: z.array(z.string().min(1)).default([]),
  tools: z.array(z.string().min(1)).default([]),
  verifiers: z.array(z.string().min(1)).default([]),
  commits: z.boolean().default(false),
  maxTurns: z.number().int().positive().max(100).default(18),
});
export type SkillDef = z.infer<typeof skillFrontmatter>;
export type Skill = SkillDef & { body: string };

// ponytail: a tiny key: value / [a, b] parser, not YAML (no dependency); no nested values or multi-line strings.
function scalar(raw: string): unknown {
  const v = raw.trim();
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v.startsWith("[") && v.endsWith("]")) return v.slice(1, -1).split(",").map(s => s.trim()).filter(Boolean);
  return v.replace(/^(["'])(.*)\1$/, "$2");
}

/** Parses SKILL.md text. Throws a readable error for a missing or invalid frontmatter. */
export function parseSkill(text: string): Skill {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.replace(/^\uFEFF/, ""));
  if (!match) throw Error("A skill needs a --- frontmatter block.");
  const raw: Record<string, unknown> = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon < 1) throw Error("Skill frontmatter line is not 'key: value': " + line);
    raw[line.slice(0, colon).trim()] = scalar(line.slice(colon + 1));
  }
  const def = skillFrontmatter.parse(raw);
  return { ...def, body: match[2].trim() };
}

/** The repository root: `src/agent/skills.ts` is two folders down. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const skillsDir = path.join(repoRoot, "skills");

export function loadSkill(name: string): Skill {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw Error("Invalid skill name: " + name);
  const file = path.join(skillsDir, name, "SKILL.md");
  if (!existsSync(file)) throw Error("No skill named " + name);
  const skill = parseSkill(readFileSync(file, "utf8"));
  if (skill.name !== name) throw Error("Skill folder " + name + " holds a skill named " + skill.name);
  return skill;
}

export function skillNames(): string[] {
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(path.join(skillsDir, entry.name, "SKILL.md")))
    .map(entry => entry.name).sort();
}

/** The one skill whose `taskKinds` lists this kind. Code chooses; the task form sends a fixed enum. */
export function skillFor(taskKind: string): Skill {
  const found = skillNames().map(loadSkill).filter(skill => skill.taskKinds.includes(taskKind));
  if (found.length !== 1) throw Error(found.length ? "More than one skill handles " + taskKind : "No skill handles " + taskKind);
  return found[0];
}

/** Rule lines under one `## heading` of a playbook, each without its bullet and its trailing "(Backed by: ...)" note. */
export function playbookRules(skill: Pick<Skill, "body">, heading: string): string[] {
  const lines = skill.body.split(/\r?\n/);
  const start = lines.findIndex(line => line.trim() === "## " + heading);
  if (start < 0) throw Error("The playbook has no section " + heading);
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("- ")) out.push(stripBacking(line.slice(2)));
  }
  return out;
}

const backing = /\s*\((?:Backed by: [^)]*|No deterministic check\.)\)\s*$/;
export const stripBacking = (rule: string) => rule.replace(backing, "");

/** Every name written as "(Backed by: a, b)" in a playbook body. */
export function backedByNames(body: string): string[] {
  const names: string[] = [];
  for (const m of body.matchAll(/\(Backed by: ([^)]*)\)/g)) {
    for (const part of m[1].split(/,|\band\b/)) {
      const n = part.trim().replace(/\.$/, "");
      if (n) names.push(n);
    }
  }
  return names;
}

/** Rules that end with neither a "(Backed by: ...)" nor a "(No deterministic check.)" note. */
export function unlabeledRules(body: string): string[] {
  return body.split(/\r?\n/).filter(line => line.startsWith("- ") && !backing.test(line));
}
