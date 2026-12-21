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
  name: z.string().min(1).max(1000),
  /** Only when several visible controls share the exact name (six "Add to cart" buttons): which one, counting from 1 at the top. */
  nth: z.number().int().min(1).max(30).optional(),
};

/** Fields the fill-form skill types into, picks from or ticks. Kept apart from controlRoles, which the prompt prints. */
export const fieldRoles = ["textbox", "combobox", "searchbox", "spinbutton", "checkbox", "radio"] as const;
const field = { role: z.enum(fieldRoles), name: z.string().min(1).max(1000), nth: z.number().int().min(1).max(30).optional() };

const clipStep = (s: string): string => {
  if (s.length <= 60) return s;
  const cut = s.slice(0, 59), space = cut.lastIndexOf(" ");
  return (space >= 20 ? cut.slice(0, space) : cut).trimEnd() + "…";
};

/** A question or option is cut at the last space before `max` with an ellipsis (never refused: a refused ask wastes a turn and the person never sees it). Counted and cut in code points, so a character made of two UTF-16 units is never split. */
const clipTo = (max: number) => (s: string): string => {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  const cut = chars.slice(0, max - 1).join(""), space = cut.lastIndexOf(" ");
  return (space >= max / 2 ? cut.slice(0, space) : cut).trimEnd() + "…";
};

/** Options clipped to `max`, with two different options that clip to the same text told apart by " (2)", " (3)" within the cap; an option repeated word for word is dropped. */
const clippedOptions = (max: number) => (xs: string[]): string[] => {
  const clip = clipTo(max), out: string[] = [], raw = new Set<string>();
  for (const x of xs) {
    if (raw.has(x)) continue;
    raw.add(x);
    let text = clip(x);
    for (let n = 2; out.includes(text); n++) {
      const tag = " (" + n + ")";
      text = Array.from(clip(x)).slice(0, max - tag.length).join("").trimEnd() + tag;
    }
    out.push(text);
  }
  return out;
};

export const actionSchemas = [
  // The model only says WHICH field gets WHICH purpose; code makes every value (src/agent/skills/fillForm.ts).
  z.object({
    action: z.literal("plan"),
    // The loop refuses a plan with neither fields nor steps (a union cannot hold a refine).
    fields: z.array(z.object({ ...field, purpose: z.string().trim().max(120).default("") })).max(30).default([]),
    /** Goal steps, named once in the first plan; code ticks them, no verdict reads them. */
    // A long step is cut to 60, and a malformed list is dropped: one wordy goal step is not worth a refused reply and a spent model call (TD-223 F8).
    // The cut falls on a word boundary with an ellipsis (TD-223 F13), still 60 at most.
    steps: z.array(z.string()).transform((xs) => xs.map((x) => clipStep(x.trim())).filter(Boolean).slice(0, 8)).optional().catch(undefined),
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
  z.object({ action: z.literal("scroll"), name: z.string().min(1).max(1000).optional() }),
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
  z.object({ action: z.literal("ask"), question: z.string().trim().min(1).transform(clipTo(300)), options: z.array(z.string().trim().min(1)).max(4).transform(clippedOptions(80)).default([]) }),
  z.object({ action: z.literal("stop") }),
] as const;

/** A click, submit, search or upload that names a FIELD role (spinbutton, checkbox, radio) is not a control to press: the short message that says so, else undefined. */
export function fieldRoleMisuse(raw: unknown): string | undefined {
  const r = raw && typeof raw === "object" ? raw as { action?: unknown; role?: unknown } : {};
  if (typeof r.action !== "string" || !["click", "submit", "search", "upload"].includes(r.action) || typeof r.role !== "string") return undefined;
  if (!(fieldRoles as readonly string[]).includes(r.role) || (controlRoles as readonly string[]).includes(r.role)) return undefined;
  return "role: " + r.role + " is a field, not a button. Use fill (or select, check, uncheck) with its name; " + r.action + " is for buttons, links and the like.";
}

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

type Schema = Record<string, unknown>;
type Shape = Record<string, any>;
const nullable = (s: Schema): Schema => ({ ...s, type: [s.type, "null"] });

/** One zod field as strict JSON schema; `optional` when the key may be left out (ZodOptional, ZodCatch). */
function fieldSchema(t: any): { schema: Schema; optional: boolean } {
  let optional = false;
  while (["ZodOptional", "ZodCatch", "ZodDefault", "ZodEffects"].includes(t._def.typeName)) {
    optional ||= t._def.typeName !== "ZodDefault" && t._def.typeName !== "ZodEffects";
    t = t._def.typeName === "ZodEffects" ? t._def.schema : t._def.innerType;
  }
  const name = t._def.typeName;
  if (name === "ZodObject") return { schema: strictObject(t.shape), optional };
  if (name === "ZodNumber") return { schema: { type: t._def.checks.some((c: any) => c.kind === "int") ? "integer" : "number" }, optional };
  if (name === "ZodBoolean") return { schema: { type: "boolean" }, optional };
  if (name === "ZodArray") {
    const item = t._def.type;
    return { schema: { type: "array", items: item._def.typeName === "ZodObject" ? strictObject(item.shape) : fieldSchema(item).schema }, optional };
  }
  return { schema: { type: "string" }, optional };
}

/** A shape as one strict object: every key required, optional keys nullable (fromReply removes the nulls). */
function strictObject(shape: Shape): Schema & { properties: Record<string, Schema> } {
  const list = Object.entries(shape).map(([k, v]) => { const f = fieldSchema(v); return [k, f.optional ? nullable(f.schema) : f.schema] as const; });
  return { type: "object", properties: Object.fromEntries(list), required: list.map(([k]) => k), additionalProperties: false };
}

/** AC7. Root {"a": {anyOf: variants}} (OpenAI strict needs an object root). Only type, enum, properties,
 *  required, additionalProperties:false, items, anyOf and nullable types: zod keeps every length and range rule. */
export function actionJsonSchema(kinds: readonly string[]): { name: "agent_action"; schema: Schema } {
  const grouped = new Map<string, { kinds: string[]; props: Record<string, Schema> }>();
  for (const s of actionSchemas.filter(s => kinds.includes(s.shape.action.value))) {
    const { action: _a, ...props } = strictObject(s.shape).properties;
    const g = grouped.get(JSON.stringify(props)) ?? { kinds: [] as string[], props };
    g.kinds.push(s.shape.action.value);
    grouped.set(JSON.stringify(props), g);
  }
  const anyOf = [...grouped.values()].map(g => {
    const properties = { action: { type: "string", enum: g.kinds }, ...g.props };
    return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
  });
  return { name: "agent_action", schema: { type: "object", properties: { a: { anyOf } }, required: ["a"], additionalProperties: false } };
}

/** The reply as the loop parses it: {"a": X} with exactly that one key becomes X, then null-valued keys are removed
 *  at any depth. A json_object reply, a cassette, or a scripted reply with no wrapper passes through unchanged. */
export function fromReply(raw: unknown): unknown {
  const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, strip(x)])) : v;
  const keys = raw && typeof raw === "object" ? Object.keys(raw) : [];
  return strip(keys.length === 1 && keys[0] === "a" ? (raw as { a: unknown }).a : raw);
}

export const isActionKind = (value: string): value is ActionKind => (actionKinds as string[]).includes(value);

/** "a, b, or c" for the kinds a skill allows, in the loop's own order. */
export function describeActions(tools: readonly string[]): string {
  const parts = actionKinds.filter(kind => tools.includes(kind)).map(kind => actionHelp[kind]);
  return parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + ", or " + parts.at(-1);
}
