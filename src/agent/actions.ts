import { z } from "zod";

/**
 * The actions the agent loop understands, one zod `discriminatedUnion("action")`. A skill lists the
 * kinds it allows in its frontmatter `tools`; the loop refuses any other (skills.ts, loop.ts).
 *
 * To add a kind in a later slice: add its schema to `actionSchemas`, one entry to `actionHelp` (how
 * the prompt describes it) and, if the loop must name an element for it, to `targetKinds`.
 */
export const controlRoles = ["button", "link", "tab", "menuitem", "option", "textbox", "combobox", "searchbox"] as const;
const control = {
  role: z.enum(controlRoles),
  name: z.string().min(1).max(250),
};

export const actionSchemas = [
  z.object({ action: z.literal("click"), ...control }),
  z.object({ action: z.literal("search"), ...control, query: z.string().trim().min(1).max(150), submit: z.boolean().default(false) }),
  z.object({ action: z.literal("scroll"), name: z.string().min(1).max(250).optional() }),
  z.object({ action: z.literal("upload"), ...control }),
  z.object({ action: z.literal("upload_input"), id: z.string().regex(/^file-\d+$/) }),
  z.object({ action: z.literal("reopen") }),
  z.object({ action: z.literal("stop") }),
] as const;

export const agentAction = z.discriminatedUnion("action", actionSchemas);
export type AgentAction = z.infer<typeof agentAction>;
export type ActionKind = AgentAction["action"];

/** Every kind, in prompt order. */
export const actionKinds = actionSchemas.map(schema => schema.shape.action.value) as ActionKind[];

/** How the prompt's "Return one JSON object with action ..." sentence describes each kind. */
export const actionHelp: Record<ActionKind, string> = {
  click: "click (role, name)",
  search: "search (role, name, query, optional submit boolean)",
  scroll: "scroll (optional heading name)",
  upload: "upload (role, name)",
  upload_input: "upload_input (id)",
  reopen: "reopen",
  stop: "stop",
};

/** Kinds the loop resolves to one element on the page (role + exact name) before acting. */
export const targetKinds: ReadonlySet<ActionKind> = new Set<ActionKind>(["click", "search", "upload"]);

export const isActionKind = (value: string): value is ActionKind => (actionKinds as string[]).includes(value);

/** "a, b, or c" for the kinds a skill allows, in the loop's own order. */
export function describeActions(tools: readonly string[]): string {
  const parts = actionKinds.filter(kind => tools.includes(kind)).map(kind => actionHelp[kind]);
  return parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + ", or " + parts.at(-1);
}
