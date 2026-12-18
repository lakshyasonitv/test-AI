import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { actionKinds, isActionKind } from "../src/agent/actions.js";
import * as guards from "../src/agent/guards.js";
import { backedByNames, loadSkill, parseSkill, playbookRules, skillFor, skillNames, skillsDir, unlabeledRules } from "../src/agent/skills.js";
import { verifierNames } from "../src/agent/verifiers.js";
import * as guidance from "../src/stages/salesforceGuidance.js";
import * as testData from "../src/stages/testData.js";

// A "(Backed by: X)" name is a registry verifier, a guard exported by guards.ts, or an export of the
// two Salesforce rule files.
const knownNames = new Set([...verifierNames, ...Object.keys(guards), ...Object.keys(guidance), ...Object.keys(testData)]);

/** What is wrong with a skill's text, as readable problems; empty when it is sound. */
function problems(text: string): string[] {
  const skill = parseSkill(text);
  const out: string[] = [];
  for (const v of skill.verifiers) if (!verifierNames.includes(v)) out.push("verifier not in the registry: " + v);
  for (const t of skill.tools) if (!isActionKind(t)) out.push("tool is not an action kind: " + t);
  for (const n of backedByNames(skill.body)) if (!knownNames.has(n)) out.push("Backed by an unknown name: " + n);
  for (const r of unlabeledRules(skill.body)) out.push("rule without a Backed by or No deterministic check note: " + r.slice(0, 60));
  return out;
}

describe("skills/*/SKILL.md", () => {
  it("finds the shipped skills", () => {
    expect(skillNames()).toEqual(expect.arrayContaining(["salesforce-ui", "upload-file"]));
  });

  for (const name of skillNames()) {
    it(name + " is sound: registered verifiers, real action kinds, known Backed-by names, every rule labelled", () => {
      expect(problems(readFileSync(path.join(skillsDir, name, "SKILL.md"), "utf8"))).toEqual([]);
      expect(loadSkill(name).name).toBe(name);
    });
  }

  it("catches a bad skill", () => {
    const bad = [
      "---", "name: bad", "description: x", "tools: [click, teleport]", "verifiers: [nope]", "---",
      "- A rule with a made-up check. (Backed by: notAThing)",
      "- A rule with no label at all.",
    ].join("\n");
    expect(problems(bad)).toEqual([
      "verifier not in the registry: nope",
      "tool is not an action kind: teleport",
      "Backed by an unknown name: notAThing",
      "rule without a Backed by or No deterministic check note: - A rule with no label at all.",
    ]);
  });

  it("rejects a skill with no frontmatter or a wrong field type", () => {
    expect(() => parseSkill("no frontmatter")).toThrow();
    expect(() => parseSkill("---\nname: x\ndescription: y\nmaxTurns: lots\n---\nbody")).toThrow();
  });

  it("selects the upload-file skill by task kind in code, and refuses an unknown kind", () => {
    expect(skillFor("upload_file").name).toBe("upload-file");
    expect(() => skillFor("make_coffee")).toThrow();
  });

  it("gives the upload-file playbook the instructions the prompt shows", () => {
    const skill = loadSkill("upload-file");
    expect(skill.tools.every(t => (actionKinds as string[]).includes(t))).toBe(true);
    expect(playbookRules(skill, "Locate (record)")).toEqual([
      "Find the requested record and its file upload control. Choose actions from the accessibility tree.",
    ]);
    expect(playbookRules(skill, "Act (form)")).toEqual([
      "Use upload_input for forms. Never click a submit button or choose an HTTP destination.",
    ]);
    // The prompt is the cache key and what the live tests read: these lines are byte-for-byte what
    // runPdfTrial wrote inline before the playbook moved into SKILL.md.
    expect(playbookRules(skill, "Locate (form)")).toEqual([
      "Find the form for the user’s request. Choose upload_input with an id from Native file inputs. Use the form heading and destination to distinguish inputs. Testbench fills and submits only the selected form.",
    ]);
    expect(playbookRules(skill, "Navigate")).toEqual([
      'If a relevant section appears only as a heading, scroll to it with {"action":"scroll","name":"exact heading"} and inspect the new screen. A bare scroll moves down.',
      "Use search only for navigation. Use click for navigation and for dismissing the upload completion dialog. Do not change anything except uploading the supplied PDF.",
    ]);
    expect(playbookRules(skill, "Act (record)")).toEqual([
      "Choose upload only on the open record. After uploading, dismiss any completion dialog, reopen, and open the file list if needed. Never upload twice.",
    ]);
  });
});
