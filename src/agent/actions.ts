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
  /** Only when several visible controls share the exact name (six "Add to cart" buttons): which one, counting from 1 at the top. */
  nth: z.number().int().min(1).max(30).optional(),
};

/** Fields the fill-form skill types into, picks from or ticks. Kept apart from controlRoles, which the prompt prints. */
export const fieldRoles = ["textbox", "combobox", "searchbox", "spinbutton", "checkbox", "radio"] as const;
const field = { role: z.enum(fieldRoles), name: z.string().min(1).max(250), nth: z.number().int().min(1).max(30).optional() };

export const actionSchemas = [
  // The model only says WHICH field gets WHICH purpose; code makes every value (src/agent/skills/fillForm.ts).
  z.object({
    action: z.literal("plan"),
    // The loop refuses a plan with neither fields nor steps (a union cannot hold a refine).
    fields: z.array(z.object({ ...field, purpose: z.string().trim().max(120).default("") })).max(30).default([]),
    /** Goal steps, named once in the first plan; code ticks them, no verdict reads them. */
    steps: z.array(z.string().trim().min(1).max(60)).max(8).optional(),
    // Only the older form task reads it; a reply that sends anything but text here is not worth refusing.
    expect: z.string().trim().max(300).catch(""),
    /** Explore skill only: a secret box or code-less value the plan cannot make (a card number). Code resolves the name to a field on screen; other skills ignore it. A malformed one is dropped, not refused. */
    need: z.object({ input: z.string().trim().min(1).transform((s) => s.slice(0, 200)), why: z.string().trim().max(200).default("") }).optional().catch(undefined),
  }),
  z.object({ action: z.literal("fill"), ...field }),
  z.object({ action: z.literal("select"), ...field }),
  z.object({ action: z.literal("check"), ...field }),
  z.object({ action: z.literal("uncheck"), ...field }),
  z.object({ action: z.literal("submit"), ...control }),
  z.object({ action: z.literal("click"), ...control }),
  z.object({ action: z.literal("search"), ...control, query: z.string().trim().min(1).max(150), submit: z.boolean().default(false) }),
  z.object({ action: z.literal("scroll"), name: z.string().min(1).max(250).optional() }),
  z.object({ action: z.literal("upload"), ...control }),
  z.object({ action: z.literal("upload_input"), id: z.string().regex(/^file-\d+$/) }),
  z.object({ action: z.literal("reopen") }),
  // General skill: go to another page of the start site, and say the goal is finished (code then runs the success checks).
  // General skill: a dropdown that is plain elements with no role (customDropdown.ts). The label is its visible label or placeholder; code picks the option.
  z.object({ action: z.literal("pick"), label: z.string().trim().min(1).max(120) }),
  z.object({ action: z.literal("navigate"), url: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("done") }),
  // Explore skill (explore.ts): read-only lookups and the two ways to leave an item. None names a page element for the loop to act on.
  z.object({ action: z.literal("find"), text: z.string().trim().min(1).max(120) }),
  z.object({ action: z.literal("inspect"), ref: z.string().regex(/^e\d{1,4}$/) }),
  z.object({ action: z.literal("need"), input: z.string().trim().min(1).transform((s) => s.slice(0, 200)), why: z.string().trim().max(200).default("") }),
  z.object({ action: z.literal("skip"), why: z.string().trim().min(1).max(200) }),
  // Allowed for every skill: the loop owns it. The question and options are shown to a person; page text never fills them.
  z.object({ action: z.literal("ask"), question: z.string().trim().min(1).max(300), options: z.array(z.string().trim().min(1).max(80)).max(4).default([]) }),
  z.object({ action: z.literal("stop") }),
] as const;

export const agentAction = z.discriminatedUnion("action", actionSchemas);
export type AgentAction = z.infer<typeof agentAction>;
export type ActionKind = AgentAction["action"];

/** Every kind, in prompt order. */
export const actionKinds = actionSchemas.map(schema => schema.shape.action.value) as ActionKind[];

/** How the prompt's "Return one JSON object with action ..." sentence describes each kind. */
export const actionHelp: Record<ActionKind, string> = {
  plan: "plan (fields, expect)",
  fill: "fill (role, name)",
  select: "select (role, name)",
  check: "check (role, name)",
  uncheck: "uncheck (role, name)",
  submit: "submit (role, name)",
  click: "click (role, name)",
  search: "search (role, name, query, optional submit boolean)",
  scroll: "scroll (optional heading name)",
  upload: "upload (role, name)",
  upload_input: "upload_input (id)",
  reopen: "reopen",
  pick: "pick (label: the visible label or placeholder text of a dropdown that has no role)",
  navigate: "navigate (url on the same site)",
  done: "done (the goal is finished)",
  find: "find (text: look for visible elements whose text or name contains it)",
  inspect: "inspect (ref: read one region of the tree in full)",
  need: "need (input: the name of a missing test input, why)",
  skip: "skip (why: leave this item, it is unsafe, out of scope or blocked by something else)",
  ask: "ask (question, optional options of up to 4 short choices)",
  stop: "stop",
};

/** Kinds the loop resolves to one element on the page (role + exact name) before acting. */
export const targetKinds: ReadonlySet<ActionKind> = new Set<ActionKind>(["click", "search", "upload", "fill", "select", "check", "uncheck", "submit"]);

export const isActionKind = (value: string): value is ActionKind => (actionKinds as string[]).includes(value);

/** "a, b, or c" for the kinds a skill allows, in the loop's own order. */
export function describeActions(tools: readonly string[]): string {
  const parts = actionKinds.filter(kind => tools.includes(kind)).map(kind => actionHelp[kind]);
  return parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + ", or " + parts.at(-1);
}
