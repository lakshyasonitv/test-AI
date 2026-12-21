import path from "node:path";
import type { ElementHandle, JSHandle, Locator, Page } from "playwright";
import type { AgentAction } from "../actions.js";
import { actionTimeout, fieldCorrectionOf, type AgentSkill, type AgentTask, type Ctx, type SkillHandler } from "../loop.js";
import { isInteractable, isUniqueVisible, modalScope, SEARCH_STRUCTURE, submitRefusal } from "../guards.js";
import { playbookRules, skillFor } from "../skills.js";
import type { PdfTrialReport } from "../../schema/pdfTrialReport.js";
import type { PdfRun } from "../../stages/salesforcePdfTrial.js";
import { formFieldValue, isPhoneField } from "../../stages/testData.js";
import { markGenericClick } from "../genericClick.js";
import { rememberSecret } from "../secrets.js";
import { actionCache, goalClicks, goalFieldCorrections, goalLiterals, goalVisibleFieldLabels, verifyNewUser } from "../../llm/agentFlags.js";
import { newRunTokenContext, resolveRunTokens, type RunTokenContext } from "../../text.js";
import { isNewRecordForm, replaceCheckedEmail, userRecordSelector } from "../recordCheck.js";

/**
 * Everything specific to filling in and submitting an ordinary web form, on any site. The model only
 * says WHICH field has WHICH purpose (`plan`); code makes every value (testData.ts formFieldValue),
 * types it, decides whether a submit may run (guards.ts submitRefusal) and decides the verdict from
 * what the page shows after the submit (judgeSubmission). Playbook text: skills/fill-form/SKILL.md.
 */
const mimeByExtension: Record<string, string> = {
  ".pdf": "application/pdf", ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
};
const magic: Record<string, number[]> = {
  "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d], "image/png": [0x89, 0x50, 0x4e, 0x47], "image/jpeg": [0xff, 0xd8, 0xff],
  "application/msword": [0xd0, 0xcf, 0x11, 0xe0], "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [0x50, 0x4b, 0x03, 0x04],
};

/** The media type of a supported file (PDF, DOC, DOCX, PNG, JPG): its extension and its first bytes must agree. */
export function supportedFileType(name: string, bytes: Buffer): string | undefined {
  const mime = mimeByExtension[path.extname(name).toLowerCase()];
  return mime && magic[mime].every((byte, i) => bytes[i] === byte) ? mime : undefined;
}

/** True when a file input's `accept` list allows the file ("" accepts anything). Tokens are extensions, types or "image/*". */
export function acceptsFile(accept: string, name: string, mime: string): boolean {
  const tokens = accept.toLowerCase().split(",").map(t => t.trim()).filter(Boolean);
  const ext = path.extname(name).toLowerCase();
  return !tokens.length || tokens.some(t => t === ext || t === mime || (t.endsWith("/*") && mime.startsWith(t.slice(0, -1))));
}

/** One name per run: the run's own code before the extension. The saved step keeps `{{uid}}` there. */
export function uniqueFormName(name: string, uid: string) {
  const ext = path.extname(name).toLowerCase();
  const base = name.slice(0, name.length - ext.length);
  return { filename: base + "-" + uid + ext, replayName: base + "-{{uid}}" + ext };
}

const normText = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();

export type Opt = { value: string; label: string; disabled: boolean };
/** `option`: use it. `ask`: show the person these labels (empty: the control has no options). */
export type OptionPick = { option?: Opt; ask?: string[] };

/** Not disabled, not empty, not a "Select..." placeholder. */
export const usableOptions = <T extends Opt>(options: T[]) =>
  options.filter(o => !o.disabled && o.value !== "" && !/^\s*(?:-+\s*)?(?:select|choose|please|pick)\b/i.test(o.label));

const stopWords = /^(?:and|or|a|an|the|with|in|for|to|of|then|on|at|from|is|as|by|that|this|it|but|so|if|when)\b/i;

const reEsc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
/** A label as it stands alone in the goal: not glued to a word or hyphen before it ("first-name"), a whole word after. */
const labelSrc = (l: string) => "(?<![\\w-])" + reEsc(l) + "\\b";

/** The wordings of one label: the whole label, each "/" part, and each earlier part with the last part's trailing words ("Zip/Postal Code": Zip Code). */
export function labelParts(label: string): string[] {
  const segs = label.split("/").map(p => p.trim());
  const tail = segs.length > 1 ? segs.at(-1)!.split(/\s+/).slice(1).join(" ") : "";
  // A bracketed hint is not part of the name the goal uses: "Mobile (10 Digits)*" is "Mobile".
  const bare = label.replace(/\s*\([^)]*\)/g, "").trim();
  return [...new Set([label.trim(), bare, ...(tail ? segs.slice(0, -1).map(x => x + " " + tail) : []), ...segs])].filter(l => l.length >= 2);
}

/**
 * The values the goal names for ONE control: text in double quotes, and the words that follow the control's own
 * label ("State NCR", "city: Delhi"). A word elsewhere in the goal is not a value. `others` are the other labels on the screen:
 * a value stops where one starts, and a match inside a longer one of them ("postal code" for a "Code" box) is theirs.
 */
function valuesNamed(goal: string, label: string, others: string[] = []): { quoted: string[]; after: string[] } {
  const quoted = [...goal.matchAll(/["“”`]([^"“”`]{1,60})["“”`]/g)].map(m => m[1].trim()).filter(Boolean);
  const core = label.replace(/^\s*(?:select|choose|pick|please)\s+/i, "").replace(/[\s:*]+$/, "").trim();
  const after: string[] = [];
  if (core.length >= 2) {
    const sibs = others.filter(o => o.toLowerCase() !== core.toLowerCase());
    const own = new RegExp(labelSrc(core), "i");
    const taken = sibs.filter(o => o.length > core.length && own.test(o))
      .flatMap(o => [...goal.matchAll(new RegExp(labelSrc(o), "gi"))].map(m => [m.index, m.index + m[0].length]));
    const stop = sibs.length ? new RegExp("(?<![\\w-])(?:" + sibs.map(reEsc).join("|") + ")\\b", "i") : undefined;
    // A "." ends the value only before a space or the end ("jane@acme.io", "12.50" stay whole).
    const re = new RegExp("(?<![\\w-])(" + reEsc(core) + ")\\b[\\s:=-]*(?:(?:is|as|to)\\s+)?((?:[^.,;\\n]|\\.(?!\\s|$))*)", "gi");
    for (const m of goal.matchAll(re)) {
      if (taken.some(([x, y]) => m.index >= x && m.index + m[1].length <= y)) continue;
      const cut = stop ? m[2].search(stop) : -1;
      const rest = (cut < 0 ? m[2] : m[2].slice(0, cut)).trim();
      if (rest && !stopWords.test(rest)) after.push(rest);
    }
  }
  return { quoted, after };
}

/**
 * The option for one control, decided in code. The person's earlier answer, or a value the goal quotes or puts right after the
 * control's label, wins when it EQUALS an option's text (trimmed, case-insensitive). When the goal names a value that matches no
 * option exactly, or only partly ("Delhi" for "New Delhi"), the person is asked, with the visible options. When the goal names
 * nothing for this control, code takes the first real option itself, unless `madeAllowed` is false (a goal run's filter or optional list): then the person is asked.
 */
export function chooseOption(options: Opt[], goal: string, answers: string[], label: string, madeAllowed = true): OptionPick {
  const usable = usableOptions(options);
  const equal = (v: string) => usable.filter(o => normText(o.label) === normText(v));
  for (const a of [...answers].reverse()) { const hit = equal(a); if (hit.length === 1) return { option: hit[0] }; }
  const { quoted, after } = valuesNamed(goal, label);
  let asked = false;
  for (const v of quoted) {
    const hit = equal(v);
    if (hit.length === 1) return { option: hit[0] };
    const n = normText(v);
    if (n.length >= 2 && usable.some(o => normText(o.label).includes(n) || (normText(o.label).length >= 3 && n.includes(normText(o.label))))) asked = true;
  }
  for (const rest of after) {
    const words = rest.split(/\s+/);
    for (let k = Math.min(4, words.length); k >= 1; k--) { const hit = equal(words.slice(0, k).join(" ")); if (hit.length === 1) return { option: hit[0] }; }
    asked = true; // the goal names a value for this control and no option is it
  }
  if (asked || (!madeAllowed && usable.length)) return { ask: usable.map(o => o.label) };
  return usable[0] ? { option: usable[0] } : { ask: [] };
}

/** The one answer that leaves an optional box the goal never filled empty. */
export const LEAVE_EMPTY = "Leave it empty";
const leftEmpty = (answers: { question: string; answer: string }[], label: string) => answers.some(a => a.answer.trim().toLowerCase() === LEAVE_EMPTY.toLowerCase() && wordIn(label, a.question));
/** True when a wording of the field's label appears, as whole words, in the goal or in a person's answer: the goal names this field, so it is never skipped silently. */
const goalNamesField = (label: string, goal: string, answers: { answer: string }[]) =>
  labelParts(label).some(l => { const re = new RegExp(labelSrc(l), "i"); return re.test(goal) || answers.some(a => re.test(a.answer)); });
const digitLabel = /\bpin\b|pin ?code|pincode|post ?code|postal/i;
const digitsOnly = (v: string) => /^(?:\d|\{\{phone\}\})+$/.test(v);

type FieldFacts = { label: string; purpose: string; type: string; role?: string; autocomplete?: string; required?: boolean; inForm?: boolean; searchBox?: boolean; strict?: boolean; maxLength?: number; minLength?: number; min?: string; max?: string; placeholder?: string; inputMode?: string; pattern?: string; secret?: boolean; siblings?: string[]; literals?: boolean; patternFits?: (typed: string) => boolean };

const LIT_VERB = "(?:type|enter|input|write|put|fill(?:\\s+in)?|set|use)";
const LIT_TOKEN = "(?!(?:in|into|as|for|to|on|and|then)\\b)[^\\s\"“”`,;]+";
const LIT_VALUE = "(?:[\"“`]([^\"“”`]{1,60})[\"”`]|(" + LIT_TOKEN + "(?:\\s+" + LIT_TOKEN + "){0,3}?))";

/** A quoted value is taken as written; an unquoted one that starts like a description ("your name", "a name", "any city", "valid email") is not a literal. */
const DESCRIBES = /^(?:a|an|the|any|some|your|my|his|her|their|its|this|that|valid|invalid|random|correct|wrong|new|test|sample|dummy|fake)$/i;
const literalOf = (quoted: string | undefined, plain: string | undefined): string | undefined =>
  quoted !== undefined ? quoted.trim() : plain && !DESCRIBES.test(plain.trim().split(/\s+/)[0]) ? plain.trim() : undefined;

/**
 * AGENT_GOAL_LITERALS. A value the goal writes BEFORE the field ("Type Asha in the Name box", "Enter 42 as the quantity"), or, when the
 * page has one field to fill, the only value the goal says to type ("Type Asha and save"). The text is cut from the user's own goal and
 * must end at the label (or at "and"/"then"/the end), so it is never page text or the model's. undefined: none. null: two fields claim
 * the same words, so the run asks. The caller still applies the field's own format checks and never calls this for a secret box.
 */
export function goalLiteral(goal: string, label: string, siblings: string[]): string | null | undefined {
  const claims = (l: string) => {
    const out: { at: number; value: string }[] = [];
    for (const core of labelParts(l)) {
      const re = new RegExp("(?<![\\w-])" + LIT_VERB + "\\s+(?:the\\s+(?:value|text)\\s+)?" + LIT_VALUE + "\\s+(?:in|into|as|for|to|on)\\s+(?:the\\s+)?" + reEsc(core) + "\\b", "gi");
      for (const m of goal.matchAll(re)) { const v = literalOf(m[1], m[2]); if (v) out.push({ at: m.index, value: v }); }
    }
    return out;
  };
  const mine = claims(label);
  if (mine.length) {
    const others = siblings.filter(o => o.trim().toLowerCase() !== label.trim().toLowerCase()).flatMap(claims);
    return mine.some(m => others.some(o => o.at === m.at)) ? null : mine.at(-1)!.value;
  }
  if (siblings.length) return undefined;
  // One field to fill: the goal's single "type X" with no label of its own.
  const bare = [...goal.matchAll(new RegExp("(?<![\\w-])" + LIT_VERB + "\\s+" + LIT_VALUE + "(?=\\s*(?:$|[.,;]|\\s(?:and|then)\\b))", "gi"))];
  return bare.length === 1 ? literalOf(bare[0][1], bare[0][2]) : undefined;
}

/** Where a typed value came from. `made` is code's own test data; every other source is the goal's or the person's words, or the page's own example. */
export type ValueSource = "goal" | "literal" | "answer" | "placeholder" | "made";
export type FieldValueResult = { value?: string; source?: ValueSource };

const wordIn = (w: string, q: string) => !!w.trim() && new RegExp("(?<!\\w)" + w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\w)", "i").test(q);

/** A box that takes a number, by structure: type number or range, the role spinbutton (also set explicitly on a text input), or inputmode numeric or decimal. A phone box (type tel) is not one. */
export const isNumericField = (f: { type?: string; role?: string; inputMode?: string }): boolean =>
  f.type === "number" || f.type === "range" || f.role === "spinbutton" || (f.type !== "tel" && /^(?:numeric|decimal)$/i.test(f.inputMode ?? ""));

/**
 * The only box code may type made-up data into in a goal run: a REQUIRED field of a form (the form the goal fills and sends). A search box,
 * a filter, a number box and anything optional or outside a form gets the goal's or the person's value, or the run asks.
 */
export const madeValueAllowed = (f: { required?: boolean; inForm?: boolean; searchBox?: boolean; type?: string; role?: string; inputMode?: string }): boolean =>
  !!f.required && !!f.inForm && !f.searchBox && !isNumericField(f);

/**
 * The text for one typeable field, decided in code, never by the model, in this order: the value the person's own answer puts after the
 * field's label, then the value the goal quotes after the label, then the plain words the goal puts after it (up to a stop word, a comma,
 * or another field's label), then the person's latest answer to a question naming the label, then (for a field with a digit format) a
 * numeric placeholder, then testData's value IF it fits the format. A value that does not fit a digit, email, number or url field is not
 * typed. In a goal run (`strict`) testData's value is typed only where madeValueAllowed says so.
 * value undefined: nothing fits, so the run asks; with source "made" the value was withheld by that rule (the caller decides: ask or leave alone).
 */
export function fieldValueFrom(goal: string, allAnswers: { question: string; answer: string }[], f: FieldFacts): FieldValueResult {
  const answers = allAnswers.filter(a => a.answer.trim().toLowerCase() !== LEAVE_EMPTY.toLowerCase());
  const given = [...answers].reverse().find(a => wordIn(f.label, a.question) || wordIn(f.purpose, a.question));
  // A secret box (password, one-time code, card number or code) is never filled by code: only the person's own answer goes in.
  if (f.secret) return given ? { value: given.answer, source: "answer" } : {};
  const numeric = isNumericField(f);
  const others = (f.siblings ?? []).flatMap(labelParts);
  // The page's label names a digit box; the model's purpose is read only when the label is empty.
  const digits = digitLabel.test(f.label.trim() ? f.label : f.purpose) || f.inputMode === "numeric" || numeric || /^\^?(?:\\d|\[0-9\]|\d)/.test(f.pattern ?? "");
  // Strict: all digits, inside minlength..maxlength, the whole of the pattern (anchored as the browser does), and exactly maxlength long when there is a length but no pattern.
  const phone = isPhoneField(f); // a phone keeps today's "+1{{phone}}" unless a pattern or length rejects it
  const fits = (v: string) => {
    if (numeric && !phone) return /^-?\d+(?:\.\d+)?$/.test(v);
    if (!digitsOnly(phone ? v.replace(/^\+/, "") : v)) return false;
    const typed = v.replace(/\{\{phone\}\}/g, "0000000000");
    if (f.maxLength && typed.length > f.maxLength) return false;
    if (f.minLength && typed.length < f.minLength) return false;
    // A site's pattern is never run in Node (a hostile one takes exponential time): the page decides it, see pageFieldValue.
    if (f.pattern && f.patternFits) return f.patternFits(typed);
    return phone || !f.maxLength || typed.length === f.maxLength;
  };
  const typeFits = (v: string) => f.type === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) : f.type === "number" || (numeric && !phone) ? /^-?\d+(?:\.\d+)?$/.test(v) : f.type === "url" ? /^https?:\/\/\S+$/i.test(v) : true;
  const usable = (v: string | undefined): v is string => !!v && (!digits || fits(v)) && typeFits(v);
  const plainsOf = (text: string) => labelParts(f.label).flatMap(l => valuesNamed(text, l, others).after)
    .filter(a => !/^["“”`]/.test(a)).map(a => f.literals ? a.replace(/^(?:text\s+)?(?:box|field|input|textbox)\b\s*/i, "") : a)
    .map(a => { const w = a.split(/\s+/), k = w.findIndex(x => stopWords.test(x)); return (k < 0 ? w : w.slice(0, k)).join(" "); });
  const quotedOf = (text: string) => labelParts(f.label).flatMap(l => valuesNamed(text, l, others).after).map(a => /^["“”`]([^"“”`]+)["“”`]/.exec(a)?.[1].trim()).find(Boolean);
  // The person's own newest instruction about THIS field ("Change Min price to 60", 'Type "60" into the Min price box') beats the goal's.
  // Only a typing instruction counts (fieldCorrectionOf, goalLiteral): a remark that merely names the field ("the name is fine") is not a value.
  for (const a of [...answers].reverse()) {
    if (!labelParts(f.label).some(l => wordIn(l, a.answer))) continue;
    const fix = fieldCorrectionOf(a.answer);
    const said = [fix && labelParts(f.label).some(l => l.toLowerCase() === fix.label.toLowerCase()) ? fix.value : undefined, goalLiteral(a.answer, f.label, f.siblings ?? []) ?? undefined].find(usable);
    if (said) return { value: said, source: "answer" };
  }
  const quoted = quotedOf(goal);
  if (quoted && (!numeric || usable(quoted))) return { value: quoted, source: "goal" };
  // AGENT_GOAL_LITERALS: in "the Name box and save" the noun after the label is not the value.
  const plain = plainsOf(goal).find(usable);
  if (plain) return { value: plain, source: "goal" };
  if (f.literals) {
    const lit = goalLiteral(goal, f.label, f.siblings ?? []);
    if (lit === null) return {}; // two fields claim one value: not guessed, the run asks
    if (usable(lit)) return { value: lit, source: "literal" };
  }
  if (given && (!numeric || usable(given.answer))) return { value: given.answer, source: "answer" };
  // A goal run types a page example only where made-up data is allowed at all (a required field of a form): a number box, a filter or an optional box asks.
  if (digits && (!f.strict || madeValueAllowed(f))) {
    const num = /^(?:e\.?g\.?\s*)?(\d+)$/i.exec((f.placeholder ?? "").trim())?.[1];
    if (num && fits(num)) return { value: num, source: "placeholder" };
  }
  const v = formFieldValue(f);
  if (digits && !fits(v)) return {}; // code's own value would not fit this format: the run asks
  return f.strict && !madeValueAllowed(f) ? { source: "made" } : { value: v, source: "made" };
}

export const fieldValue = (goal: string, answers: { question: string; answer: string }[], f: FieldFacts): string | undefined => fieldValueFrom(goal, answers, f).value;

/**
 * fieldValueFrom with the site's pattern checked by the browser, which already runs it for every person typing in that box.
 * Only the values code makes are checked; a check slower than half a second counts as "does not fit", so the person is asked.
 */
export async function pageFieldValueFrom(page: Page, goal: string, answers: { question: string; answer: string }[], f: FieldFacts): Promise<FieldValueResult> {
  if (!f.pattern) return fieldValueFrom(goal, answers, f);
  const tried: string[] = [];
  fieldValueFrom(goal, answers, { ...f, patternFits: v => { tried.push(v); return false; } });
  const ok = await Promise.race([
    page.evaluate(([pattern, values]) => values.filter(v => { const i = document.createElement("input"); i.pattern = pattern; i.value = v; return !i.validity.patternMismatch; }), [f.pattern, tried] as const).catch(() => [] as string[]),
    new Promise<string[]>(r => setTimeout(() => r([]), 500)),
  ]);
  return fieldValueFrom(goal, answers, { ...f, patternFits: v => ok.includes(v) });
}
export const pageFieldValue = async (page: Page, goal: string, answers: { question: string; answer: string }[], f: FieldFacts): Promise<string | undefined> => (await pageFieldValueFrom(page, goal, answers, f)).value;

/** What the person answered during this run. */
export const answersIn = (ctx: Ctx) => ctx.state.answers.map(a => a.answer);

/** Ask the person which option to use, showing what the page offers; the run waits for the answer. */
export function askWhichOption(ctx: Ctx, name: string, labels: string[]) {
  const shown = labels.map(l => l.replace(/\s+/g, " ").trim()).filter(l => l && !/^(?:-+ *)?(?:select|choose|please|pick)\b/i.test(l));
  ctx.state.question = { kind: "ask", text: 'Which option should I choose for "' + name + '"? The list shows: ' + shown.slice(0, 12).join(", ") + (shown.length > 12 ? ", ..." : "") + ".", options: shown.slice(0, 8) };
  ctx.state.status = "needs_input";
  ctx.state.detail = "";
}

export type FormPlanned = { role: string; name: string; purpose: string; kind: string; token: string; required: boolean; group?: string; facts: FieldFacts; adjacentLabel?: true;
  /** origin + path of the page this field was planned on: a field left on another page is no longer to be filled. */
  at?: string };

/** Resolve a real, unnamed control through the short label immediately before it or its wrapper.
 * Require a unique CSS address so the saved Playwright step can repeat the same lookup. */
async function adjacentFieldAddress(page: Page, field: { role: string; name: string }): Promise<string | undefined> {
  const input = field.role === "textbox" ? ":is(input, textarea)" : field.role === "combobox" ? "select" : undefined;
  if (!input || !field.name.trim() || field.name.length > 60) return undefined;
  const dialog = await modalScope(page);
  const scope = dialog ? ':is(dialog:modal, [aria-modal="true"]:visible) ' : "";
  const label = `:is(label, span, p, div):visible:text-is(${JSON.stringify(field.name)})`;
  const css = `${scope}${label} + ${input}:visible, ${scope}${label} + :is(div, span) > ${input}:visible`;
  const addressed = page.locator(css);
  if (!await isUniqueVisible(addressed)) return undefined;
  const unnamed = page.getByRole(field.role as "textbox", { name: "", exact: true });
  return await addressed.and(unnamed).count() === 1 ? css : undefined;
}
/** Kept on the run, not in the handler: a pause for the file builds a new handler on resume. */
export type FormRunState = {
  tokens: RunTokenContext;
  plan: FormPlanned[];
  filled: string[];
  /** Lists the goal never names, refused at plan time: shown in the progress so the next plan of them is not the same turn again. */
  skipped: string[];
  /** Per planned field (role|name): how many answers the person had given when it was last filled; a later answer that names it refills it. */
  marks?: Record<string, number>;
  expect: string;
  submits: number;
  waited: boolean;
  httpStatus: number;
  /** What the page showed when the form was last submitted: only NEW text proves anything. */
  before: string[];
  beforeBody: string;
  uploadedName?: string;
  replayName?: string;
  /** The submitted form (or button) and the URL at submit time: a confirmation needs the form gone or the URL changed. */
  submitForm?: JSHandle;
  submitUrl?: string;
  submitButton?: string;
  emailCorrection?: { label: string; domain?: string; previousAddress?: string };
  newUserCheck?: { css: string; replayCss: string };
  reminderSave?: { css: string; title: string; field: Locator };
  /** AGENT_ACTION_CACHE. A same-origin non-GET request was answered 2xx/3xx after fields were filled (any button, fetch or form): the page may have taken the data. */
  posted?: boolean;
  /** AGENT_ACTION_CACHE. The submit count at each screen's last code refill: one refill per screen per submit. */
  refilledAt?: Record<string, number>;
  /** AGENT_ACTION_CACHE. Per screen key, the fields filled there (never a value): the run's memory, gone with the run. */
  screens?: Record<string, { role: string; name: string; purpose: string; kind: string }[]>;
};
export const keyOf = (role: string, name: string) => role + "|" + name;
export const newFormState = (): FormRunState => ({
  tokens: newRunTokenContext(), plan: [], filled: [], skipped: [], expect: "", submits: 0, waited: false, httpStatus: 0, before: [], beforeBody: "",
});

const confirmationWords = /\b(submitted|received|thank you|thanks|success(?:ful(?:ly)?)?|confirmed|confirmation|completed?|accepted)\b/i;
export const errorWords = /\b(error|failed|failure|could not|couldn't|unable to|rejected|not (?:accepted|allowed|supported)|too large|went wrong|try again)\b/i;
const signals = ":is(h1,h2,h3,h4,[role=heading],[role=status],[role=alert]):visible";
export const signalTexts = async (page: Page) => (await page.locator(signals).allInnerTexts()).map(t => t.replace(/\s+/g, " ").trim()).filter(Boolean);

/**
 * The verdict after a submit, from NEW visible text only. Failed: an error message appeared (or the site
 * answered with an error status). Passed: the planned confirmation text appears exactly, or a heading,
 * status or alert says it was submitted AND repeats this run's unique code in that same element AND the
 * submitted form is gone (or the URL changed): a review step or an autosave notice is not a confirmation.
 */
export async function judgeSubmission(page: Page, form: FormRunState): Promise<{ verdict: "passed" | "failed"; observed: string; confirmation?: string } | undefined> {
  if (!form.submits) return undefined;
  if (form.httpStatus >= 400) return { verdict: "failed", observed: "The site answered the submit with HTTP " + form.httpStatus + "." };
  const texts = (await signalTexts(page)).filter(t => !form.before.includes(t));
  const error = texts.find(t => errorWords.test(t));
  if (error) return { verdict: "failed", observed: error.slice(0, 500) };
  if (form.expect && !form.beforeBody.includes(form.expect)
    && await page.getByText(form.expect, { exact: true }).and(page.locator(":visible")).count() > 0) {
    return { verdict: "passed", observed: 'The page shows "' + form.expect + '".', confirmation: form.expect };
  }
  const said = texts.find(t => confirmationWords.test(t) && t.includes(form.tokens.uid));
  const stillThere = form.submitForm ? await form.submitForm.evaluate(el => el.isConnected).catch(() => false) : false;
  if (said && (!stillThere || page.url() !== form.submitUrl)) {
    return { verdict: "passed", observed: 'The page says "' + said.slice(0, 200) + "\" and repeats this run's unique details.", confirmation: said };
  }
  return undefined;
}

/** The listed native file input whose label is `name`. */
const fileNamed = (files: FileInput[], name: string) => files.find(x => x.label.trim().toLowerCase() === name.trim().toLowerCase());
type FileInput = { id: string; label: string; accept: string; required: boolean; handle: ElementHandle };
export const describeField = (el: Element) => {
  const input = el as HTMLInputElement;
  // In a form: the owner (the form attribute counts) or a form ancestor, also across shadow roots (host after host). No inner function: see the TD-40 note below.
  let inForm = !!input.form;
  for (let at: Element | null = el; at && !inForm; ) { if (at.closest("form")) inForm = true; const root = at.getRootNode(); at = root instanceof ShadowRoot ? root.host : null; }
  const tag = el.tagName.toLowerCase();
  const type = tag === "textarea" || tag === "select" ? tag : (el.getAttribute("type") || (tag === "input" ? "text" : "other")).toLowerCase();
  return {
    type, required: input.required === true || el.getAttribute("aria-required") === "true",
    maxLength: input.maxLength > 0 ? input.maxLength : undefined, minLength: input.minLength > 0 ? input.minLength : undefined, min: input.min || undefined, max: input.max || undefined,
    locked: input.disabled === true || input.readOnly === true,
    inForm,
    secret: (el as unknown as { __tbSecret?: boolean }).__tbSecret === true || type === "password"
      || /(^|\s)(current-password|new-password|one-time-code|cc-csc|cc-number)(\s|$)/i.test(el.getAttribute("autocomplete") || ""),
    group: input.name || el.closest("[role=radiogroup]")?.id || "",
    placeholder: el.getAttribute("placeholder") || undefined, inputMode: el.getAttribute("inputmode") || undefined, pattern: el.getAttribute("pattern") || undefined,
    // An explicit role on the element ("spinbutton" on a text input makes it a number box) and the browser's own autofill hint.
    role: el.getAttribute("role") || undefined, autocomplete: el.getAttribute("autocomplete") || undefined,
  };
};
const typeable = new Set(["text", "email", "tel", "url", "number", "search", "date", "time", "textarea", "other"]);

/** Read in the page. The button's own `formaction` wins over the form's `action`. No named helper functions here: see screenSignals in guards.ts (tsx adds a `__name` call the page lacks). */
const submitFacts = (el: HTMLButtonElement) => {
  const owner = el.form;
  const files = owner ? Array.from(owner.querySelectorAll<HTMLInputElement>('input[type="file"]')) : [];
  return {
    inForm: !!owner, action: el.getAttribute("formaction") ? el.formAction : owner?.action ?? "",
    fileEmpty: files.some(i => i.files?.length === 0), fileRequired: files.some(i => i.required && i.files?.length === 0),
    emptyRequired: owner ? Array.from(owner.querySelectorAll<HTMLInputElement>("input,select,textarea"))
      .filter(i => i.type !== "file" && i.type !== "hidden" && (i as HTMLElement).offsetParent !== null && (i.required || i.getAttribute("aria-required") === "true")
        // A radio group is answered once any radio of that name is chosen: its siblings are not "empty".
        && (i.type === "radio" && i.name ? !owner.querySelector('input[type="radio"][name="' + CSS.escape(i.name) + '"]:checked') : i.type === "checkbox" || i.type === "radio" ? !i.checked : !i.value))
      .map(i => i.labels?.[0]?.textContent?.trim() || i.getAttribute("aria-label") || i.name || i.type) : [],
  };
};

const watchedPosts = new WeakSet<Page>();
export function fillFormHandler(
  page: Page, run: PdfRun, startUrl: string,
  fixedText?: (ctx: Ctx, target: Locator, name: string) => Promise<string | null | undefined>,
): SkillHandler<FileInput[]> {
  const origin = new URL(startUrl).origin;
  // Only the action cache reads `posted` (its refill gate): with the flag off no listener is added (rule 7: flag off = today's path).
  if (actionCache() && !watchedPosts.has(page)) {
    watchedPosts.add(page);
    page.on("response", r => {
      const f = run.form;
      if (!f?.filled.length || r.request().method() === "GET" || r.status() >= 400) return;
      try { if (new URL(r.url()).origin === origin) f.posted = true; } catch { /* not a URL */ }
    });
  }
  const form = () => run.form ??= newFormState();
  let stage: PdfTrialReport["stage"] = "locate_record_or_upload";
  /** What the model needs to hear after each field action, so it does not plan again. */
  /** Nothing left to do for this field: filled, refused, or a radio whose group already has its tick. */
  /** Origin + path (no trailing slash), plus the route of a hash-routed app ("#/step2"); a plain "#section" anchor is the same page. */
  const here = () => { try { const u = new URL(page.url()); return u.origin + (u.pathname.replace(/\/+$/, "") || "") + (/^#!?\//.test(u.hash) ? u.hash : ""); } catch { return ""; } };
  /** Planned fields that were planned on another page and no longer resolve here: refreshed each turn in `prepare`. */
  const gone = new Set<string>();
  const handled = (p: FormPlanned) => { const f = form(); const ticked = (o: FormPlanned) => f.filled.includes(keyOf(o.role, o.name)) && !f.skipped.includes(o.name);
    return ticked(p) || f.skipped.includes(p.name) || (p.kind === "radio" && !!p.group && f.plan.some(o => o.kind === "radio" && o.group === p.group && ticked(o))); };
  const done = (p: FormPlanned) => handled(p) || gone.has(keyOf(p.role, p.name));
  const liveField = (r: { role: string; name: string }) => page.getByRole(r.role as "textbox", { name: r.name, exact: true });
  /** A field planned on another page counts as gone only when the URL differs AND the field no longer resolves here (a client-side route change keeps the same form). */
  const refreshGone = async () => {
    gone.clear();
    const now = here();
    for (const p of form().plan) {
      if (p.at === undefined || p.at === now) continue;
      try {
        const live = p.adjacentLabel ? (await adjacentFieldAddress(page, p) ? 1 : 0) : await liveField(p).count();
        if (live === 0) gone.add(keyOf(p.role, p.name));
      } catch { /* the page is mid-navigation: not gone yet, the next turn asks again */ }
    }
  };
  /** An answer that names a field already filled replaces its value: the field is refilled from it. Marks are per field, so an answer is read once. */
  const refreshAnswered = (ctx: Ctx) => {
    const f = form(); const answers = ctx.state.answers;
    for (const p of f.plan) {
      const key = keyOf(p.role, p.name); const mark = f.marks?.[key];
      if (mark === undefined || mark >= answers.length || !f.filled.includes(key) || p.facts.secret || !typeable.has(p.kind)) continue;
      f.marks![key] = answers.length;
      if (!answers.slice(mark).some(a => labelParts(p.name).some(l => wordIn(l, a.answer)))) continue;
      const r = fieldValueFrom(run.task.goal, answers, p.facts);
      if (r.source === "answer" && r.value !== undefined && r.value !== p.token) { f.filled = f.filled.filter(k => k !== key); p.token = r.value; }
    }
  };
  const emailInForm = async (owner: JSHandle) => {
    const f = form();
    const matches = [];
    for (const field of f.plan) {
      if (field.facts.secret || (field.kind !== "email" && !/^email(?: address)?$/i.test(field.name))) continue;
      const address = field.adjacentLabel ? await adjacentFieldAddress(page, field) : undefined;
      const live = field.adjacentLabel ? (address ? page.locator(address) : null) : liveField(field);
      if (live && await isUniqueVisible(live) && await live.evaluate(
        (el, form) => el instanceof HTMLInputElement && el.form === form, owner,
      ).catch(() => false)) matches.push({ field, live });
    }
    return matches.length === 1 ? matches[0] : undefined;
  };
  const useNewUserCheck = (target: Locator) => verifyNewUser() && run.task.kind === "general"
    ? isNewRecordForm(target) : Promise.resolve(false);
  const next = () => {
    const todo = form().plan.filter(p => !done(p)).map(p => p.name);
    return todo.length ? "Still to fill: " + todo.join(", ") + ". Use fill, select or check for the next one."
      : "Every planned field is filled. Use click for the next step, or upload_input and then submit on the last step.";
  };
  const requestEmailCorrection = async (ctx: Ctx): Promise<boolean> => {
    const f = form();
    if (!goalFieldCorrections() || !f.submitForm || f.submitUrl !== page.url()) return false;
    const before = new Set(f.beforeBody.split("\n").map(line => line.trim()));
    const body = await page.locator("body").innerText();
    // A bare domain token ("@acme.test" with no local part before the @) in text that is new since the submit: the site naming the domain it accepts.
    const domains = new Set(body.split("\n").map(line => line.trim()).filter(line => !before.has(line))
      .flatMap(line => Array.from(line.matchAll(/(?<![A-Za-z0-9._%+-])@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi), m => m[1].toLowerCase().replace(/\.+$/, ""))));
    if (domains.size !== 1) return false;
    const email = await emailInForm(f.submitForm);
    if (!email || !f.filled.includes(keyOf(email.field.role, email.field.name))) return false;
    const { field, live } = email;
    const domain = [...domains][0];
    const current = await live.inputValue({ timeout: actionTimeout });
    if (current.toLowerCase().endsWith("@" + domain)) return false;
    f.emailCorrection = { label: field.name, domain, previousAddress: f.newUserCheck ? current : undefined };
    f.waited = true;
    ctx.state.question = { kind: "ask", text: `The site only accepts @${domain} email addresses. Enter an approved address for "${field.name}" before saving again.`, options: [] };
    ctx.state.status = "needs_input";
    ctx.state.detail = "";
    return true;
  };

  /** Whether a submit to `action` (the form's, or the button's own formaction) stays on the authorized site. */
  const postsToSite = (action: string) => new URL(action || page.url()).origin === origin && new URL(page.url()).origin === origin;

  /** The file to attach with its run-unique name, or why not: a pause for the file, or the run ended on a type the input rejects. */
  const takeFile = (ctx: Ctx, accept: string, label: string) => {
    if (!run.file) {
      ctx.state.status = "needs_pdf";
      ctx.state.detail = "Choose the file to attach to " + (label || "the form") + ".";
      return undefined;
    }
    const mime = supportedFileType(run.file.name, run.file.bytes);
    if (!mime || !acceptsFile(accept, run.file.name, mime)) {
      ctx.finish("inconclusive", "unverified", "runner", "The file input accepts " + (accept || "any file") + ", which does not include the supplied file " + run.file.name + ".");
      return undefined;
    }
    return { ...uniqueFormName(run.file.name, form().tokens.uid), mime, bytes: run.file.bytes };
  };

  /** Attaches the supplied file, to a listed native input or through the chooser a click opens: the same for a model's upload and for a plan or fill that names a file input. */
  const attach = async (ctx: Ctx, chosen: FileInput | undefined, label: string, target?: Locator): Promise<"continue" | "return"> => {
    const file = takeFile(ctx, chosen?.accept ?? "", label);
    if (!file) return "return";
    stage = "submit_file";
    const payload = { name: file.filename, mimeType: file.mime, buffer: file.bytes };
    if (chosen) {
      await chosen.handle.setInputFiles(payload, { timeout: actionTimeout });
      await ctx.emit({ kind: "upload", input: chosen.handle, fileName: file.filename, replayName: file.replayName, bytes: file.bytes, mimeType: file.mime });
    } else {
      const [picker] = await Promise.all([page.waitForEvent("filechooser", { timeout: actionTimeout }), target!.click({ timeout: actionTimeout })]);
      const accept = await picker.element().evaluate((el: HTMLInputElement) => el.accept);
      if (!acceptsFile(accept, file.filename, file.mime)) {
        ctx.finish("inconclusive", "unverified", "runner", "The file input accepts " + accept + ", which does not include the supplied file.");
        return "return";
      }
      await picker.setFiles(payload, { timeout: actionTimeout });
      await ctx.emit({ kind: "upload", input: picker.element(), fileName: file.filename, replayName: file.replayName, bytes: file.bytes, mimeType: file.mime });
    }
    form().uploadedName = file.filename; form().replayName = file.replayName;
    run.file = undefined;
    ctx.state.actions.push("Attached " + file.filename + ".");
    return "continue";
  };

  return {
    limitMessage: "The run reached its action limit before the site confirmed the submission.",
    useSubmitForClick: useNewUserCheck,
    requestEmailCorrection,
    correctionTarget(label, byEmail) {
      const open = form().plan.filter(p => !p.facts.secret && typeable.has(p.kind));
      // Through labelParts: a reply's "Min price" names the field "Min price (X)" (a bracketed hint is not part of the name).
      const named = (l: string) => open.filter(p => labelParts(p.name).some(x => x.toLowerCase() === l.trim().toLowerCase()));
      let matches = named(label);
      // Describing words in the PERSON'S reply label ("the current email") are not part of a field name; a word list over their own reply, never page text. Accept only a single match.
      if (matches.length === 0) matches = named(label.replace(/^(?:(?:the|current|existing|old|present|new)\s+)+/i, ""));
      // A reply that carries exactly one address and names no usable field: aim it at the form's one email field the run already filled, by structure (kind email; a correction replaces a value, so "send it to a@b.test" never fills an empty box). Zero or 2+ such fields: the reply goes to the model.
      if (matches.length === 0 && byEmail) { const mails = open.filter(p => p.kind === "email"); matches = mails.length === 1 && form().filled.includes(keyOf(mails[0].role, mails[0].name)) ? mails : []; }
      if (matches.length !== 1) return undefined;
      const p = matches[0];
      if (p.role !== "textbox" && p.role !== "spinbutton" && p.role !== "searchbox") return undefined;
      return { action: "fill", role: p.role, name: p.name };
    },
    async plannedFieldAddress(control) {
      // A goal run's click on a "button" the page has no button or link role for (a pointer-cursor element with no role). Explore has its own gated rule.
      if (control.action === "click" && control.role === "button") {
        if (run.task.kind === "explore" || !goalClicks()) return undefined;
        const named = { name: control.name, exact: true };
        if (await page.getByRole("button", named).or(page.getByRole("link", named)).count() > 0) return undefined;
        return markGenericClick(page, control.name);
      }
      if (!goalVisibleFieldLabels() || (control.action !== "fill" && control.action !== "select")) return undefined;
      const planned = form().plan.find(p => p.role === control.role && p.name === control.name && p.adjacentLabel);
      return planned ? adjacentFieldAddress(page, planned) : undefined;
    },
    begin() {
      const f = form();
      stage = f.submits ? "confirm_upload" : f.uploadedName ? "submit_file" : "locate_record_or_upload";
    },
    async prepare() { await refreshGone(); },
    /** A plain click on a submit button posts the form too: it may not leave the authorized site. */
    async guardClick(_ctx, target) {
      const facts = await target.evaluate(submitFacts);
      return submitRefusal({ inForm: true, sameOrigin: postsToSite(facts.action), unfilled: [], fileWaiting: false });
    },

    async afterSnapshot(ctx) {
      const f = form();
      if (!f.submits) return false;
      if (!f.waited && await requestEmailCorrection(ctx)) return true;
      let result = await judgeSubmission(page, f);
      // The page may take a moment to answer: wait once per submit for it to say something.
      for (let i = 0; !result && !f.waited && i < 20; i++) {
        await page.waitForTimeout(300);
        if (await requestEmailCorrection(ctx)) return true;
        result = await judgeSubmission(page, f);
      }
      f.waited = true;
      if (!result) return false;
      if (result.verdict === "failed") { ctx.finish("failed", "no", "application", result.observed); return true; }
      const body = await page.locator("body").innerText();
      // Saved with `{{uid}}` for this run's code, or a replay (which has its own code) could never match.
      if (result.confirmation) await ctx.emit({ kind: "verified", text: result.confirmation.split(f.tokens.uid).join("{{uid}}") });
      for (const p of f.plan) {
        if (p.token.includes("{{uid}}") && f.filled.includes(keyOf(p.role, p.name)) && body.includes(resolveRunTokens(p.token, f.tokens))) await ctx.emit({ kind: "verified", text: p.token });
      }
      if (f.replayName && f.uploadedName && body.includes(f.uploadedName)) await ctx.emit({ kind: "verified", text: f.replayName });
      ctx.state.actions.push("Verified the confirmation.");
      ctx.finish("passed", "unverified", "application", result.observed);
      return true;
    },

    async codeFill(ctx?: Ctx) {
      const f = form();
      if (ctx) refreshAnswered(ctx);
      for (const p of f.plan) {
        if (done(p)) continue;
        const action = p.kind === "select" ? "select" : p.kind !== "other" && typeable.has(p.kind) ? "fill" : undefined;
        if (!action) continue;
        if (p.facts.secret) continue;
        const ready = p.adjacentLabel ? await adjacentFieldAddress(page, p) : await isUniqueVisible(liveField(p));
        if (!ready) continue;
        return { action, role: p.role, name: p.name } as Extract<AgentAction, { role: string }>;
      }
      return undefined;
    },

    async reuse(ctx) {
      const f = form();
      const mem = ctx.screen ? f.screens?.[ctx.screen] : undefined;
      if (!mem || f.refilledAt?.[ctx.screen!] === f.submits) return false;
      // After a submit, or any accepted write, only a field the page itself marks aria-invalid is refilled: a form that resets on success
      // (with or without a banner) must never be filled and sent a second time. Page alerts are not read: a success banner is one too.
      if (f.submits || f.posted) {
        let flagged = false;
        for (const r of mem) { const live = liveField(r); if (await live.count() === 1 && await live.getAttribute("aria-invalid").catch(() => null) === "true") { flagged = true; break; } }
        if (!flagged) return false;
      }
      // Cheap, every turn: which remembered fields are filled by this run but empty on the page now.
      const empty: string[] = [];
      for (const r of mem) {
        const key = keyOf(r.role, r.name);
        const live = liveField(r);
        if (f.filled.includes(key) && await live.count() === 1 && await live.evaluate(new Function("el", "return el.value === ''") as (el: Element) => boolean).catch(() => false)) empty.push(key);
      }
      if (!empty.length) return false;
      for (const r of mem) {
        const live = liveField(r);
        const info = await isUniqueVisible(live) && await isInteractable(live, page) ? await live.evaluate(describeField) : undefined;
        if (!info || info.type !== r.kind || info.locked || info.secret) { delete f.screens![ctx.screen!]; return false; }
      }
      f.filled = f.filled.filter(k => !empty.includes(k));
      (f.refilledAt ??= {})[ctx.screen!] = f.submits;
      f.posted = false;
      return true;
    },

    async observe() {
      const handles = await page.locator('input[type="file"]:enabled').elementHandles();
      return Promise.all(handles.map(async (handle, index) => ({
        id: "file-" + (index + 1), handle,
        ...await handle.evaluate((el: HTMLInputElement) => ({
          label: Array.from(el.labels ?? []).map(l => l.textContent?.trim()).join(" ") || el.getAttribute("aria-label") || "",
          accept: el.accept, required: el.required,
        })),
      })));
    },

    prompt(ctx, files) {
      const f = form();
      refreshAnswered(ctx);
      const playbook = skillFor("fill_form");
      return {
        locate: playbookRules(playbook, "Locate"),
        navigate: playbookRules(playbook, "Navigate"),
        act: playbookRules(playbook, "Act"),
        observed: ["Native file inputs: " + JSON.stringify(files.map(({ handle: _handle, ...d }) => d))],
        progress: { planned: f.plan.filter(p => !gone.has(keyOf(p.role, p.name)) || f.filled.includes(keyOf(p.role, p.name))).map(p => p.name), skipped: f.skipped.length ? f.skipped : undefined, filled: f.filled.map(k => k.split("|")[1]), uploaded: f.uploadedName, submits: f.submits },
      };
    },

    async act(ctx, action, target, files) {
      const { state } = ctx;
      const f = form();

      if (action.action === "plan") {
        const names: string[] = [];
        const missing: string[] = [];
        const fileFields: string[] = [];
        const unasked: string[] = [];
        const searchBoxes: string[] = [];
        const skillSearches = (() => { try { return skillFor(run.task.kind ?? "fill_form").tools.includes("search"); } catch { return false; } })();
        const known = action.fields.every(x => f.plan.some(p => keyOf(p.role, p.name) === keyOf(x.role, x.name)));
        for (const field of action.fields) {
          let control = page.getByRole(field.role, { name: field.name, exact: true });
          let adjacentLabel: true | undefined;
          if (!await isUniqueVisible(control)) {
            const address = goalVisibleFieldLabels() ? await adjacentFieldAddress(page, field) : undefined;
            if (!address) { missing.push(field.name); continue; }
            control = page.locator(address);
            adjacentLabel = true;
          }
          // A search box by structure (type, role, an enclosing search landmark, through shadow roots): one fact, one source (guards.ts SEARCH_STRUCTURE).
          const info = { ...await control.evaluate(describeField), searchBox: await control.evaluate(SEARCH_STRUCTURE).catch(() => false) };
          if (info.type === "file") { fileFields.push(field.name); continue; }
          // A secret box is never asked for here: the answer would reach the action log, the model and the facts.
          if (info.type === "password" || info.secret || info.locked) { missing.push(field.name); continue; }
          const strict = run.task.kind !== "explore";
          // An optional list (select or combobox) that the goal never names. Explore leaves one outside any form alone. A goal run leaves one inside a form alone
          // (silently: optional, no value given) and plans one outside a form, so the person is asked which option to use: a filter is never chosen by code.
          if (!info.required && (strict ? info.inForm : !info.inForm) && (info.type === "select" || field.role === "combobox") && (!goalNamesField(field.name, run.task.goal, state.answers) || (strict && leftEmpty(state.answers, field.name)))) { unasked.push(field.name); if (!f.skipped.includes(field.name)) f.skipped.push(field.name); continue; }
          const siblings = [...action.fields.map(x => x.name), ...f.plan.map(p => p.name)].filter(n => n !== field.name);
          const facts: FieldFacts = { ...info, role: info.role ?? field.role, label: field.name, purpose: field.purpose, siblings, ...(goalLiterals() && strict ? { literals: true } : {}), ...(strict ? { strict: true } : {}) };
          const fixed = await fixedText?.(ctx, control, field.name);
          const got: FieldValueResult = !typeable.has(info.type) ? {} : fixed === undefined ? await pageFieldValueFrom(page, run.task.goal, state.answers, facts) : { value: fixed ?? undefined, source: "answer" };
          // A search box is always searched through the search action when this skill has it, so a search is recorded as one. Code pins the query in the loop:
          // every word of it must come from the goal or the person (loop.ts queryPinned); a value they gave is named here.
          if (strict && (info.searchBox || field.role === "searchbox") && skillSearches) { searchBoxes.push(field.name + (got.value !== undefined && (got.source === "goal" || got.source === "literal" || got.source === "answer") ? "\u0000" + got.value : "")); continue; }
          const token = got.value ?? "";
          // A goal run never makes up data for an optional text box. Inside a form it is left alone, silently (optional, no value given). Outside a form it may be
          // the goal's own field (a filter), so it is planned with no value: the run asks, with "Leave it empty" as one answer. A number box or a required field asks too.
          if (strict && typeable.has(info.type) && got.value === undefined && got.source === "made" && !info.required && !isNumericField(facts) && (info.inForm ? !goalNamesField(field.name, run.task.goal, state.answers) || leftEmpty(state.answers, field.name) : leftEmpty(state.answers, field.name))) {
            unasked.push(field.name); if (!f.skipped.includes(field.name)) f.skipped.push(field.name); continue;
          }
          if (typeable.has(info.type) && got.value !== undefined) f.skipped = f.skipped.filter(n => n !== field.name);
          const planned: FormPlanned = {
            role: field.role, name: field.name, purpose: field.purpose, kind: info.type, required: info.required, group: info.group, facts,
            ...(adjacentLabel ? { adjacentLabel } : {}),
            token, at: here(),
          };
          f.plan = f.plan.filter(p => keyOf(p.role, p.name) !== keyOf(field.role, field.name)).concat(planned);
          names.push(field.name);
        }
        // The pass condition is fixed before the submit: after it, the model has seen the result and could pick text that matches.
        if (action.expect && !f.submits) f.expect = action.expect;
        if (known) { ctx.note("Those fields are already planned. " + next()); return "continue"; }
        // A plan that names a listed file input, with a file supplied, attaches it as an upload_input with that id would.
        if (run.file && !f.uploadedName) {
          const input = fileFields.map(n => fileNamed(files, n)).find(Boolean);
          if (input) {
            const out = await attach(ctx, input, input.label);
            if (out === "return") return out;
            fileFields.length = 0;
            if (!names.length) return out;
          }
        }
        const fileHint = fileFields.length ? " " + fileFields.join(", ") + " is a file input: use upload_input with its id from Native file inputs, never plan it." : "";
        const searchHint = searchBoxes.map(n => { const [name, value] = n.split("\u0000"); return '"' + name + '" is a search box: use search' + (value !== undefined ? " with the query " + JSON.stringify(value) + "." : " with the words the goal searches for.") ; }).join(" ");
        if (!names.length && (unasked.length || searchHint) && !missing.length && !fileFields.length) {
          const pending = f.plan.some(p => !done(p));
          ctx.note(((unasked.length ? unasked.map(n => '"' + n + '"').join(", ") + " is optional and has no value, so it stays empty; " : "") + (searchHint ? searchHint + " " : "")
            + (pending ? next() : unasked.length ? "there is nothing to fill on this screen, so click the control for the next goal step instead." : "")).trim());
          return "continue";
        }
        if (!names.length) {
          ctx.didNotResolve((fileHint || (goalVisibleFieldLabels()
            ? "I could not uniquely match the planned labels to editable fields. Use the exact field labels or take control."
            : "None of the planned fields is a visible field on this screen. Plan the fields you can see.")).trim());
          return "continue";
        }
        state.actions.push("Planned " + names.length + " field" + (names.length === 1 ? "" : "s") + ": " + names.join(", ") + ".");
        ctx.note("The plan is saved." + (missing.length ? " These are not fillable fields on this screen: " + missing.join(", ") + "." : "") + fileHint + (searchHint ? " " + searchHint : "") + " " + next());
        return "continue";
      }

      if (action.action === "upload_input" || action.action === "upload") {
        if (f.uploadedName) { ctx.note("A file was already attached in this run."); return "continue"; }
        const chosen = action.action === "upload_input" ? files.find(x => x.id === action.id) : undefined;
        if (action.action === "upload_input" && !chosen) { ctx.didNotResolve("Choose an id from the observed native file inputs."); return "continue"; }
        return attach(ctx, chosen, chosen?.label || (action.action === "upload" ? action.name : ""), target);
      }

      // The rest name one visible field or button, already resolved by the loop.
      const control = action as Extract<typeof action, { role: string }>;
      const key = keyOf(control.role, control.name);
      const planned = f.plan.find(p => keyOf(p.role, p.name) === key);

      if (control.action === "fill" || control.action === "select" || control.action === "check") {
        const fileInput = !planned && control.action === "fill" && run.file && !f.uploadedName ? fileNamed(files, control.name) : undefined;
        if (fileInput) return attach(ctx, fileInput, fileInput.label);
        if (!planned) { ctx.note('"' + control.name + '" is not in the plan. Send a plan that includes it first.'); return "continue"; }
        const correction = control.action === "fill" ? ctx.fieldCorrection : undefined;
        if (correction === undefined) refreshAnswered(ctx);
        if (f.filled.includes(key) && correction === undefined) { ctx.note('"' + control.name + '" is already filled. ' + next()); return "continue"; }
        // One answer per radio group, and the goal's own choice wins: never tick "Male" over a goal's "gender Female".
        if (planned.kind === "radio" && planned.group) {
          const group = f.plan.filter(p => p.kind === "radio" && p.group === planned.group && p !== planned);
          const inGoal = (n: string) => new RegExp("(?<!\\w)" + n.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\w)", "i").test(run.task.goal);
          // The radio the goal names is always allowed; any other waits for, or yields to, the group's real choice.
          const other = inGoal(planned.name) ? undefined
            : group.find(p => inGoal(p.name)) ?? group.find(p => f.filled.includes(keyOf(p.role, p.name)) && !f.skipped.includes(p.name));
          if (other) {
            // Kept in the plan and listed as skipped, not dropped: a dropped field looks unplanned and the model plans it again.
            if (!f.skipped.includes(control.name)) f.skipped.push(control.name);
            ctx.note('"' + other.name + '" is the choice for this group, so "' + control.name + '" stays unticked. ' + next());
            return "continue";
          }
        }
        if (control.action === "fill") {
          if (correction !== undefined) {
            if (f.emailCorrection?.label === control.name && f.emailCorrection.domain
              && (!/^[^\s@]+@[^\s@]+$/.test(correction) || !correction.toLowerCase().endsWith("@" + f.emailCorrection.domain))) {
              ctx.note(`Use an approved @${f.emailCorrection.domain} address for "${control.name}".`);
              return "continue";
            }
            const info = await target!.evaluate(describeField);
            const valid = !info.secret && !info.locked && typeable.has(info.type)
              && !/\{\{|\$\{env:/.test(correction)
              && await target!.evaluate((el, value) => {
                if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
                const probe = el.cloneNode(false) as HTMLInputElement | HTMLTextAreaElement;
                probe.value = value;
                return probe.value === value && (probe.maxLength < 0 || value.length <= probe.maxLength)
                  && (probe.minLength < 0 || value.length >= probe.minLength) && probe.validity.valid;
              }, correction, { timeout: actionTimeout });
            if (!valid) { ctx.note('The replacement does not fit the "' + control.name + '" field.'); return "continue"; }
            await target!.fill(correction, { timeout: actionTimeout });
            if (await target!.inputValue({ timeout: actionTimeout }) !== correction) {
              ctx.note('The "' + control.name + '" field did not retain the replacement.');
              return "continue";
            }
            planned.token = correction;
            if (!f.filled.includes(key)) f.filled.push(key);
            (f.marks ??= {})[key] = state.answers.length;
            if (f.emailCorrection?.label === control.name) {
              if (f.submitButton && f.submitForm && f.submitUrl === page.url()) {
                ctx.retryCorrectedForm = { button: f.submitButton, form: f.submitForm };
                if (run.checks && f.emailCorrection.previousAddress) {
                  const previous = f.emailCorrection.previousAddress;
                  run.checks = Object.freeze(run.checks.map(check => Object.freeze(replaceCheckedEmail(check, previous, correction))));
                  state.approvedChecks = [...run.checks];
                }
              }
              f.emailCorrection = undefined;
            }
            ctx.fieldCorrection = undefined;
            await ctx.emit({ kind: "fill", role: control.role, name: control.name, value: correction });
            state.actions.push("Updated " + control.name + ".");
            ctx.feedback = '"' + control.name + '" was updated as requested. ' + next();
            return "continue";
          }
          const fixed = await fixedText?.(ctx, target!, control.name);
          if (fixed !== undefined) planned.token = fixed ?? "";
          if (fixed === undefined && !planned.token && typeable.has(planned.kind)) planned.token = await pageFieldValue(page, run.task.goal, state.answers, planned.facts) ?? "";
          if (!planned.token && typeable.has(planned.kind) && !planned.required && leftEmpty(state.answers, control.name)) {
            if (!f.skipped.includes(control.name)) f.skipped.push(control.name);
            ctx.note('"' + control.name + '" stays empty, as you said. ' + next());
            return "continue";
          }
          if (!planned.token && typeable.has(planned.kind)) {
            state.question = { kind: "ask", text: 'What should I type in "' + control.name + '"?', options: planned.required ? [] : [LEAVE_EMPTY] };
            state.status = "needs_input";
            state.detail = "";
            return "return";
          }
          if (!planned.token) { ctx.note('"' + control.name + '" is not a text field. Use select or check.'); return "continue"; }
          await target!.fill(fixed ?? resolveRunTokens(planned.token, f.tokens), { timeout: actionTimeout });
          // A secret the person typed is hidden from every later text and never saved as a literal step (replay needs its own).
          if (planned.facts.secret) {
            rememberSecret(page, resolveRunTokens(planned.token, f.tokens));
            await ctx.emit({ kind: "unrecorded", what: 'the secret box "' + control.name + '" was filled from the person\'s answer: a saved test cannot hold it' });
          } else await ctx.emit({ kind: "fill", role: control.role, name: control.name, value: planned.token });
        } else if (control.action === "select") {
          const options = planned.kind === "select" ? await target!.evaluate((el: HTMLSelectElement) =>
            Array.from(el.options, o => ({ value: o.value, label: o.label || o.textContent || "", disabled: o.disabled }))) : [];
          // A goal run's code takes "the first option" only for a required list of a form; a filter or an optional list is the person's to choose.
          const pick = chooseOption(options, run.task.goal, answersIn(ctx), control.name, !planned.facts.strict || (!!planned.required && !!planned.facts.inForm));
          if (pick.ask?.length) { askWhichOption(ctx, control.name, pick.ask); return "return"; }
          const option = pick.option;
          if (!option) { ctx.note('"' + control.name + '" is not a list with options. Use click for a custom list.'); return "continue"; }
          await target!.selectOption({ value: option.value }, { timeout: actionTimeout });
          await ctx.emit({ kind: "select", role: control.role, name: control.name, option: option.label.trim() });
        } else {
          await target!.check({ timeout: actionTimeout });
          await ctx.emit({ kind: "check", role: control.role, name: control.name });
        }
        if (!f.filled.includes(key)) f.filled.push(key);
        (f.marks ??= {})[key] = state.answers.length;
        if (ctx.screen) {
          const seen = (f.screens ??= {})[ctx.screen] ??= [];
          if (!seen.some(r => keyOf(r.role, r.name) === key)) seen.push({ role: control.role, name: control.name, purpose: planned.purpose, kind: planned.kind });
        }
        state.actions.push((control.action === "fill" ? "Filled " : control.action === "select" ? "Chose an option in " : "Ticked ") + control.name + ".");
        ctx.feedback = next();
        return "continue";
      }

      // submit
      const facts = await target!.evaluate(submitFacts);
      const unfilled = [...facts.emptyRequired];
      for (const p of f.plan) {
        const live = page.getByRole(p.role as "textbox", { name: p.name, exact: true });
        if (p.required && !handled(p) && !unfilled.includes(p.name) && await live.count() === 1 && await live.isVisible()) unfilled.push(p.name);
      }
      if (facts.fileRequired && !run.file) { state.status = "needs_pdf"; state.detail = "Choose the file this form requires."; return "return"; }
      const refusal = submitRefusal({ inForm: facts.inForm, sameOrigin: postsToSite(facts.action), unfilled, fileWaiting: facts.fileEmpty && !!run.file && !f.uploadedName });
      if (refusal) { ctx.note(refusal); return "continue"; }
      const verifying = await useNewUserCheck(target!);
      f.newUserCheck = undefined;
      const owner = verifying ? await target!.evaluateHandle(el => (el as HTMLButtonElement).form ?? el) : undefined;
      const email = owner ? await emailInForm(owner) : undefined;
      const value = await email?.live.inputValue({ timeout: actionTimeout }) ?? "";
      // The agent must have filled that email itself in this run; anything else takes the ordinary submit path.
      const verifyingUser = !!owner && !!email && f.filled.includes(keyOf(email.field.role, email.field.name)) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
      if (owner && !verifyingUser) await owner.dispose();
      if (verifyingUser) {
        const css = userRecordSelector(value);
        if (await page.locator(css).count() > 0) {
          f.submitForm = owner;
          f.submitButton = control.name;
          f.submitUrl = page.url();
          f.emailCorrection = { label: email.field.name, previousAddress: value };
          state.question = { kind: "ask", text: "That email already appears in the list on this page. Enter a different approved test email before saving.", options: [] };
          state.status = "needs_input";
          state.detail = "";
          return "return";
        }
        await owner.dispose();
        const token = email.field.token;
        const replayEmail = token.includes("{{uid}}") && resolveRunTokens(token, f.tokens) === value ? token : value;
        const replayCss = userRecordSelector(replayEmail);
        f.newUserCheck = { css, replayCss };
        await ctx.emit({ kind: "verified_css_count", css: replayCss, count: 0 });
      }
      f.before = await signalTexts(page);
      f.beforeBody = await page.locator("body").innerText();
      f.submitForm = await target!.evaluateHandle(el => (el as HTMLButtonElement).form ?? el); f.submitUrl = page.url();
      f.submitButton = control.role === "button" ? control.name : undefined;
      f.httpStatus = 0; f.waited = false; f.submits++;
      stage = "confirm_upload";
      await ctx.emit({ kind: "click", role: control.role, name: control.name });
      const answered = (r: { status(): number; request(): { method(): string }; url(): string }) => {
        if (r.request().method() !== "GET" && new URL(r.url()).origin === origin) f.httpStatus = Math.max(f.httpStatus, r.status());
      };
      page.on("response", answered);
      try {
        await target!.click({ timeout: actionTimeout });
        await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
      } finally { page.off("response", answered); }
      state.actions.push("Submitted the form using " + control.name + ".");
      return "continue";
    },

    report(verdict, saved, source, observed): PdfTrialReport {
      return {
        verdict, saved, source, stage, observed,
        expected: form().expect || "The site confirms that the form was submitted.",
        record: "", file: form().uploadedName, checkedAt: new Date().toISOString(),
      };
    },

    finished() { run.file = undefined; },
  };
}

/** The fill-form skill for one run: its playbook and frontmatter, with the handler that backs it. */
export function fillFormSkill(page: Page, run: PdfRun, startUrl: string): AgentSkill {
  return { ...skillFor("fill_form"), handler: fillFormHandler(page, run, startUrl) };
}

export function fillFormTask(run: PdfRun, startUrl: string): AgentTask {
  return {
    kind: "fill_form", goal: run.task.goal, startUrl, scope: "form task",
    get brief() { return { goal: run.task.goal, fileSupplied: !!run.file || !!run.form?.uploadedName }; },
    get turns() { return run.turns; },
    set turns(value: number) { run.turns = value; },
  };
}
