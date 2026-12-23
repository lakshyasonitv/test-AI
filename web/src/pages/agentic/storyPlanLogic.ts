/** Pure wording and input rules for the "Story to plan" panel (components/StoryPlan.tsx). */
import type { CaseStatus, PlannedCase, PlannedCheck, StoryPlan } from "../../../../src/story/storyPlan";

/** The server's limit (src/story/storyPlan.ts MAX_STORY_CHARS), restated: that module is server code and not bundled. */
export const MAX_STORY_CHARS = 20_000;

export const STATUS_WORDS: Record<CaseStatus, string> = { ready: "Ready", needs_check: "Needs a check", not_supported: "Not supported yet" };
export const STATUS_CHIP: Record<CaseStatus, string> = { ready: "ok", needs_check: "warn", not_supported: "bad" };

/** Why a picked story file cannot be used, or "". */
export const storyFileProblem = (name: string): string => (/\.(txt|md)$/i.test(name) ? "" : "Choose a .txt or .md file.");

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function summaryLine(cases: Pick<PlannedCase, "status">[]): string {
  const of = (s: CaseStatus) => cases.filter((c) => c.status === s).length;
  const ready = of("ready"), needs = of("needs_check"), unsupported = of("not_supported");
  return [
    count(cases.length, "case"),
    ready ? `${ready} ready` : "",
    needs ? `${needs} ${needs === 1 ? "needs" : "need"} a check` : "",
    unsupported ? `${unsupported} not supported yet` : "",
  ].filter(Boolean).join(" · ");
}

export const mapLine = (map: StoryPlan["map"]): string =>
  map ? `Using the site map from ${map.login} (${count(map.screens, "screen")})` : "No site map for this project yet: the agent will find its own way";

const a = (word: string) => (/^[aeiou]/i.test(word) ? "An" : "A");

export function checkWords(c: PlannedCheck["check"]): string {
  switch (c.type) {
    case "text_visible": return `Text "${c.text}" is shown`;
    case "element_visible": return `${a(c.role)} ${c.role} named "${c.name}" is shown`;
    case "url_contains": return `The address contains "${c.value}"`;
    case "element_text": return `The ${c.role} "${c.name}" shows "${c.text}"`;
    case "count": return `${c.n} ${c.role}${c.n === 1 ? "" : c.role.endsWith("x") ? "es" : "s"} named "${c.name}"`;
  }
}

/** The story lines behind some line numbers; a number outside the story is left out. */
export const numberedLines = (lines: string[], numbers: number[]): { n: number; text: string }[] =>
  numbers.filter((n) => n >= 1 && n <= lines.length).map((n) => ({ n, text: lines[n - 1] }));
