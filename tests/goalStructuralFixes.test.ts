import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerTrial, closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { agentAction } from "../src/agent/actions.js";
import { fieldCorrectionOf } from "../src/agent/loop.js";
import { fieldValue, fieldValueFrom } from "../src/agent/skills/fillForm.js";
import { formFieldValue, GENERIC_ENTRY } from "../src/stages/testData.js";

/**
 * Structural fixes for goal runs, each against the structure that failed: a search box is searched, never filled with a made-up value;
 * "megaphones" is not a phone; a long control name and a long question are accepted / clipped, not refused; a role-less pointer-cursor
 * element is clicked by its text; a field planned on another page is no longer "still to fill"; code makes up data only for a REQUIRED
 * field of a form (a filter, a search box and a number box get the goal's or the person's value, or the run asks); a typed correction
 * reaches the field it names. A scripted chooser stands in for the model.
 */
describe("field words are whole words, read from the label", () => {
  it("a word that merely contains 'phone' or 'city' is not a phone or a city", () => {
    for (const word of ["Search query (e.g., megaphones)", "zPhone 15", "smartphone", "Capacity", "Ethnicity", "e.g. cell towers"]) {
      const v = formFieldValue({ label: "Query", purpose: word });
      expect(v, word).not.toContain("{{phone}}");
      expect(v, word).not.toBe("San Francisco");
    }
    for (const label of ["Megaphones", "zPhone", "Smartphone", "Capacity", "Ethnicity"]) {
      expect(formFieldValue({ label }), label).toBe(GENERIC_ENTRY);
    }
    expect(formFieldValue({ label: "Query" })).toBe(GENERIC_ENTRY);
  });
  it("phone and city wordings, joined, camelCase or with a separator", () => {
    for (const label of ["Phone number", "Mobile", "Telephone", "Mobile number", "phone_number", "PhoneNumber", "mobileNo", "Cellphone", "Phone-number", "Mobile No.", "Handphone"]) {
      expect(formFieldValue({ label }), label).toContain("{{phone}}");
    }
    for (const label of ["City", "Hometown", "billing_city", "CityName", "Town"]) expect(formFieldValue({ label }), label).toBe("San Francisco");
  });
  it("structure first: type, autocomplete and inputmode name the kind when the label does not", () => {
    expect(formFieldValue({ label: "Contact", type: "tel" })).toContain("{{phone}}");
    expect(formFieldValue({ label: "Contact", autocomplete: "tel-national" })).toContain("{{phone}}");
    expect(formFieldValue({ label: "Contact", inputMode: "tel" })).toContain("{{phone}}");
    expect(formFieldValue({ label: "Contact", autocomplete: "address-level2" })).toBe("San Francisco");
    expect(formFieldValue({ label: "Contact", autocomplete: "email" })).toContain("@example.com");
    expect(formFieldValue({ label: "Contact", autocomplete: "username" })).toContain("{{uid}}");
  });
  it("the model's purpose is read only when the label is empty", () => {
    expect(formFieldValue({ label: "", purpose: "phone number" })).toContain("{{phone}}");
    expect(formFieldValue({ label: "Reference", purpose: "phone number" })).toBe(GENERIC_ENTRY);
  });
  it("email and name are whole words", () => {
    expect(formFieldValue({ label: "E-mail" })).toContain("@example.com");
    expect(formFieldValue({ label: "Work email" })).toContain("@example.com");
    expect(formFieldValue({ label: "Voicemail greeting" })).not.toContain("@example.com");
    for (const label of ["Username", "Filename", "Nickname"]) expect(formFieldValue({ label }), label).not.toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(formFieldValue({ label: "Full name" })).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  });
  it("a Notes box gets the multi-line text, not the generic entry (a real word boundary, not a control byte)", () => {
    expect(formFieldValue({ label: "Notes" })).toContain("Automated test submission");
    expect(formFieldValue({ label: "Order notes" })).toContain("Automated test submission");
  });
  it("fieldValue (the digit-format path): a numeric inputmode keeps a phone a phone", () => {
    const f = (label: string, extra = {}) => ({ label, purpose: "", type: "text", inputMode: "numeric", ...extra });
    for (const label of ["Telephone", "Phone", "Cellphone", "Mobile No."]) expect(fieldValue("go", [], f(label)), label).toContain("{{phone}}");
    expect(fieldValue("go", [], f("Telephone", { maxLength: 15 }))).toContain("{{phone}}");
    expect(fieldValue("Search for megaphones", [], { label: "Search", purpose: "enter product search query (e.g., megaphones)", type: "text" })).not.toContain("{{phone}}");
  });
  it("no control byte in the source", async () => {
    const { readFileSync } = await import("node:fs");
    for (const file of ["src/stages/testData.ts", "src/agent/skills/fillForm.ts", "src/agent/loop.ts"]) expect(readFileSync(file).includes(8), file).toBe(false);
  });
});

describe("code makes up data only for a required field of a form", () => {
  const base = { purpose: "", siblings: [] as string[], strict: true };
  it("a number box is never given made-up data, by any structure that makes it a number box", () => {
    for (const extra of [{ type: "number" }, { type: "range" }, { type: "text", role: "spinbutton" }, { type: "text", inputMode: "numeric" }, { type: "text", inputMode: "decimal" }]) {
      for (const where of [{ required: false, inForm: false }, { required: true, inForm: true }]) {
        const r = fieldValueFrom("Browse the results", [], { ...base, label: "Max price", ...extra, ...where });
        expect(r.value, JSON.stringify([extra, where])).toBeUndefined();
      }
    }
  });
  it("outside a goal run (explore) a number box still gets a number", () => {
    expect(fieldValueFrom("x", [], { ...base, strict: false, label: "Max price", type: "number" })).toEqual({ value: "5", source: "made" });
    expect(fieldValueFrom("x", [], { ...base, strict: false, label: "Max price", type: "text", role: "spinbutton" })).toEqual({ value: "5", source: "made" });
  });
  it("a required field of a form is generated; any other is not", () => {
    const subject = { ...base, label: "Subject", type: "text" };
    expect(fieldValueFrom("Send it", [], { ...subject, required: true, inForm: true })).toEqual({ value: GENERIC_ENTRY, source: "made" });
    expect(fieldValueFrom("Send it", [], { ...subject, required: false, inForm: true })).toEqual({ source: "made" });
    expect(fieldValueFrom("Send it", [], { ...subject, required: true, inForm: false })).toEqual({ source: "made" });
    expect(fieldValueFrom("Send it", [], { ...subject, required: true, inForm: true, searchBox: true })).toEqual({ source: "made" });
  });
  it("the source tells where a value came from; the goal's and the person's words win", () => {
    const nameBox = { ...base, label: "Full name", type: "text", required: true, inForm: true };
    expect(fieldValueFrom('Full name "Asha Rao"', [], nameBox)).toEqual({ value: "Asha Rao", source: "goal" });
    expect(fieldValueFrom("Type Maya in the Full name box", [], { ...nameBox, literals: true })).toEqual({ value: "Maya", source: "literal" });
    expect(fieldValueFrom("Send it", [{ question: 'What should I type in "Full name"?', answer: "Nina" }], nameBox)).toEqual({ value: "Nina", source: "answer" });
    expect(fieldValueFrom("Send it", [{ question: "Anything else?", answer: "Change Full name to Dev" }], nameBox)).toEqual({ value: "Dev", source: "answer" });
    expect(fieldValueFrom("Send it", [], { ...nameBox, label: "PIN code", placeholder: "560001", maxLength: 6 })).toEqual({ value: "560001", source: "placeholder" });
    expect(fieldValueFrom("Send it", [], nameBox).source).toBe("made");
  });
  it("text is never typed into a number box", () => {
    const box = { ...base, label: "Min price", type: "text", role: "spinbutton", required: false, inForm: false };
    expect(fieldValueFrom("Set the Min price to abc", [], box).value).toBeUndefined();
    expect(fieldValueFrom("Send it", [{ question: 'What should I type in "Min price"?', answer: "cheap" }], box).value).toBeUndefined();
    expect(fieldValueFrom("Send it", [{ question: 'What should I type in "Min price"?', answer: "60" }], box)).toEqual({ value: "60", source: "answer" });
  });
});

describe("a typed correction names the field in either order", () => {
  it("fieldCorrectionOf: verb, label, to, value", () => {
    expect(fieldCorrectionOf("Change Min price to 60")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf("Set the Min price to 60")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf("Enter the Min price as 60")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf("Yes, set Min price to 60")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf("Yes - change the Min price (X) field to 60")).toEqual({ label: "Min price (X)", value: "60" });
  });
  it("fieldCorrectionOf: verb, value, into, label", () => {
    expect(fieldCorrectionOf('Type "60" into the "Min price (X)" box')).toEqual({ label: "Min price (X)", value: "60" });
    expect(fieldCorrectionOf("Type 60 into Min price")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf("Enter 60 in the Min price field")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf("Put 60 in the Min price box.")).toEqual({ label: "Min price", value: "60" });
    expect(fieldCorrectionOf('Yes, type "Asha Rao" in the Full name box')).toEqual({ label: "Full name", value: "Asha Rao" });
  });
  it("fieldCorrectionOf: prose and descriptions are not corrections", () => {
    expect(fieldCorrectionOf("Looks fine, continue")).toBeUndefined();
    expect(fieldCorrectionOf("Yes, set to 60")).toBeUndefined();
    expect(fieldCorrectionOf("Enter a valid email in the email field")).toBeUndefined();
    expect(fieldCorrectionOf("Put the cursor in the box")).toBeUndefined();
  });
});

describe("action schema", () => {
  it("accepts a 430-character control name and field name", () => {
    const name = "A".repeat(430);
    expect(agentAction.safeParse({ action: "click", role: "link", name }).success).toBe(true);
    expect(agentAction.safeParse({ action: "fill", role: "textbox", name }).success).toBe(true);
    expect(agentAction.safeParse({ action: "scroll", name }).success).toBe(true);
  });
  it("clips a long question and long options instead of refusing them", () => {
    const question = "word ".repeat(70).trim(); // 349 characters
    const r = agentAction.parse({ action: "ask", question, options: ["x".repeat(30) + " " + "y".repeat(100)] });
    if (r.action !== "ask") throw new Error("not an ask");
    expect(r.question.length).toBeLessThanOrEqual(300);
    expect(r.question.endsWith("…")).toBe(true);
    expect(r.question.slice(0, -1).trimEnd().endsWith("word")).toBe(true);
    expect(r.options[0].length).toBeLessThanOrEqual(80);
    expect(agentAction.parse({ action: "ask", question: "short?" })).toMatchObject({ question: "short?" });
  });
});

const SEARCH = `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Shop</h1>
<form action="/search" method="GET"><input type="text" title="Search the catalogue"><button type="submit">Search</button></form></main></body></html>`;
const TYPE_SEARCH = `<!doctype html><html lang="en"><body><main><h1>Shop</h1><input type="search" aria-label="Find items"></main></body></html>`;
const ROLE_SEARCH = `<!doctype html><html lang="en"><body><main><h1>Shop</h1><div role="search"><input aria-label="Search products"></div></main></body></html>`;
const TWO_FIELD_GET = `<!doctype html><html lang="en"><body><main><h1>Find</h1>
<form action="/find"><label for="u">Username</label><input id="u" required><label for="p">Reference</label><input id="p"></form></main></body></html>`;
const FILTERS = `<!doctype html><html lang="en"><body><main><h1>Results</h1>
<label for="f">Filter by name</label><input id="f"><label for="x">Max price</label><input id="x" type="number"><label for="e">Email</label><input id="e" type="email"></main></body></html>`;
const SPIN = `<!doctype html><html lang="en"><body><main><h1>Prices</h1><label for="m">Lowest value (X)</label><input id="m" type="text" role="spinbutton"></main></body></html>`;
const CONTACT = `<!doctype html><html lang="en"><body><main><h1>Contact</h1><form onsubmit="return false">
<label for="s">Subject</label><input id="s" required><label for="o">Nickname</label><input id="o"><button type="submit">Send</button></form></main></body></html>`;
const PROFILE = `<!doctype html><html lang="en"><body><main><h1>Profile</h1><form onsubmit="return false">
<label for="s">Subject</label><input id="s" required><label for="o">Nickname</label><input id="o"><label for="m">Motto</label><input id="m">
<label for="d">Delivery speed</label><select id="d"><option value="">Choose</option><option>Standard</option><option>Express</option></select>
<label for="g">Gift wrap</label><select id="g"><option value="">Choose</option><option>Plain</option><option>Fancy</option></select><button type="submit">Send</button></form></main></body></html>`;
const SORT = `<!doctype html><html lang="en"><body><main><h1>Sort</h1>
<div style="cursor:pointer;padding:8px;display:inline-block" onclick="document.body.dataset.sorted='size'">Smallest first</div>
<button type="button" onclick="document.body.dataset.go='button'">Go</button><div style="cursor:pointer;padding:8px;display:inline-block" onclick="document.body.dataset.go='div'">Go</div>
<div style="cursor:pointer;padding:8px;display:inline-block" onclick="document.body.dataset.twin='a'">Twin</div><div style="cursor:pointer;padding:8px;display:inline-block" onclick="document.body.dataset.twin='b'">Twin</div>
</main></body></html>`;
const PAGE_A = `<!doctype html><html lang="en"><body><main><h1>One</h1><form onsubmit="return false"><label for="n">Full Name</label><input id="n" required></form></main></body></html>`;
const PAGE_B = `<!doctype html><html lang="en"><body><main><h1>Two</h1><form onsubmit="return false"><label for="c">Company</label><input id="c" required></form></main></body></html>`;
// One page, two screens by the URL's hash route: the same field stays on both.
const ROUTED = `<!doctype html><html lang="en"><body><main><h1>Routed</h1><form onsubmit="return false"><label for="n">Full Name</label><input id="n" required><label for="c">Company</label><input id="c" required></form></main></body></html>`;

let server: Server;
let base = "";
const KEYS = ["RECORDER_ALLOW_PRIVATE_NETWORK", "AGENT_GOAL_CLICK_HINTS"] as const;
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    const pages: Record<string, string> = { "/search": SEARCH, "/type-search": TYPE_SEARCH, "/role-search": ROLE_SEARCH, "/two": TWO_FIELD_GET, "/filters": FILTERS, "/spin": SPIN, "/contact": CONTACT, "/profile": PROFILE,"/sort": SORT, "/a": PAGE_A, "/b": PAGE_B, "/routed": ROUTED };
    res.end(pages[(req.url ?? "").split("?")[0]] ?? PAGE_A);
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
  process.env.AGENT_GOAL_CLICK_HINTS = "true";
});
afterAll(async () => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await new Promise<void>(r => server.close(() => r()));
});

const settle = async (s: ReturnType<typeof getRecording>) => { for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100)); };
async function run(url: string, goal: string, steps: (prompt: string, n: number) => unknown) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", checks: [] } });
  const s = getRecording(id, "u1", "o1");
  let n = 0;
  await resumePdfTrial(s, async (prompt: string) => (prompt.includes("Write the success checks") ? { checks: [] } : steps(prompt, n++)));
  await settle(s);
  return s;
}
const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; skipped?: string[] };
const plan = (name: string, purpose: string, role = "textbox") => ({ action: "plan", fields: [{ role, name, purpose }] });

describe("a search box is searched, not planned", () => {
  for (const [path, name, role] of [["/type-search", "Find items", "searchbox"], ["/role-search", "Search products", "textbox"]] as const) {
    it(`${path}: the plan is refused with a note, and the model's own query is typed`, async () => {
      const prompts: string[] = [];
      const s = await run(base + path, "Search for megaphones and open a product", (prompt, n) => {
        prompts.push(prompt);
        return n === 0 ? plan(name, "enter product search query (e.g., megaphones)", role)
          : n === 1 ? { action: "search", role, name, query: "megaphones", submit: false } : { action: "stop" };
      });
      try {
        expect(prompts[1]).toContain(`"${name}" is a search box: use search with the words the goal searches for.`);
        expect(prompts[1]).not.toContain("None of the planned fields");
        expect(progressOf(prompts[1]).planned).toEqual([]);
        expect(await s.page.getByRole(role, { name, exact: true }).inputValue()).toBe("megaphones");
        expect(JSON.stringify((await finalSteps(s)).map(st => st.value ?? ""))).not.toContain("Test entry");
      } finally { await closeRecording(s); }
    }, 90_000);
  }

  it("a GET form with two fields is not a search box: its fields are planned", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/two", "Look something up", (prompt, n) => { prompts.push(prompt); return n === 0 ? plan("Username", "name") : { action: "stop" }; });
    try {
      expect(prompts[1]).toContain("The plan is saved.");
      expect(prompts[1]).not.toContain("is a search box");
    } finally { await closeRecording(s); }
  }, 90_000);
});

describe("made-up data in a goal run", () => {
  it("an optional out-of-form text box the goal gives no value for is planned with no value (the run asks), never filled by code, and code never says it is not part of the goal", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/filters", 'Browse the results and set Email "asha@example.test"', (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? plan("Filter by name", "filter the list") : n === 1 ? plan("Email", "email address") : { action: "stop" };
    });
    try {
      expect(prompts[1]).toContain("The plan is saved.");
      expect(prompts.join("\n")).not.toContain("is not part of the goal");
      expect(progressOf(prompts[2]).planned).toEqual(["Filter by name", "Email"]);
      expect(await s.page.getByLabel("Filter by name").inputValue()).toBe("");
    } finally { await closeRecording(s); }
    // The same box, once the goal names a value for it, is planned.
    const again: string[] = [];
    const t = await run(base + "/filters", 'Filter by name "Asha"', (prompt, n) => { again.push(prompt); return n === 0 ? plan("Filter by name", "filter the list") : { action: "stop" }; });
    try {
      expect(again[1]).toContain("The plan is saved.");
      expect(progressOf(again[1]).planned).toEqual(["Filter by name"]);
    } finally { await closeRecording(t); }
  }, 120_000);

  it("filling that box asks, offering 'Leave it empty'; that answer leaves it empty and the box is not typed into", async () => {
    const s = await run(base + "/filters", "Browse the results", (_p, n) => n === 0 ? plan("Filter by name", "filter the list") : n === 1 ? { action: "fill", role: "textbox", name: "Filter by name" } : { action: "stop" });
    try {
      expect(s.trial!.question).toMatchObject({ kind: "ask", text: 'What should I type in "Filter by name"?', options: ["Leave it empty"] });
      let again = 0;
      await answerTrial(s, "Leave it empty", false, async () => (again++ === 0 ? { action: "fill", role: "textbox", name: "Filter by name" } : { action: "stop" }));
      await new Promise(r => setTimeout(r, 1500));
      expect(await s.page.getByLabel("Filter by name").inputValue()).toBe("");
      expect(s.trial!.actions.join("|")).not.toContain("Filled Filter by name");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a skipped box is not skipped for good: the person's answer plans it", async () => {
    const s = await run(base + "/filters", "Browse the results", (_p, n) => n === 0 ? plan("Filter by name", "filter the list") : { action: "ask", question: 'What should I type in "Filter by name"?' });
    try {
      expect(s.trial!.question?.kind).toBe("ask");
      let turn = 0;
      await answerTrial(s, "Asha", false, async () => (turn++ === 0 ? plan("Filter by name", "filter the list") : turn === 2 ? { action: "fill", role: "textbox", name: "Filter by name" } : { action: "stop" }));
      for (let i = 0; i < 100 && (await s.page.getByLabel("Filter by name").inputValue()) === ""; i++) await new Promise(r => setTimeout(r, 100));
      expect(await s.page.getByLabel("Filter by name").inputValue()).toBe("Asha");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a number box (type number) is planned with no value and the run asks; nothing is typed", async () => {
    const s = await run(base + "/filters", "Browse the results", (_p, n) => n === 0 ? plan("Max price", "highest price", "spinbutton") : n === 1 ? { action: "fill", role: "spinbutton", name: "Max price" } : { action: "stop" });
    try {
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "ask", text: 'What should I type in "Max price"?' });
      expect(await s.page.getByRole("spinbutton", { name: "Max price" }).inputValue()).toBe("");
    } finally { await closeRecording(s); }
  }, 90_000);

  it("a text input with the spinbutton role outside a form: the goal's own field is asked, never typed with the generic entry, never skipped", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/spin", "Set the minimum price to 60", (prompt, n) => { prompts.push(prompt); return n === 0 ? plan("Lowest value (X)", "minimum price", "spinbutton") : { action: "fill", role: "spinbutton", name: "Lowest value (X)" }; });
    try {
      expect(prompts[1]).toContain("The plan is saved.");
      expect(prompts[1]).not.toContain("is not part of the goal");
      expect(s.trial!.status).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "ask", text: 'What should I type in "Lowest value (X)"?' });
      const box = s.page.getByRole("spinbutton", { name: "Lowest value (X)" });
      expect(await box.inputValue()).toBe("");
      await answerTrial(s, "60", false, async () => ({ action: "fill", role: "spinbutton", name: "Lowest value (X)" }));
      for (let i = 0; i < 100 && (await box.inputValue()) === ""; i++) await new Promise(r => setTimeout(r, 100));
      expect(await box.inputValue()).toBe("60");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a typed correction ('Type \"60\" into the \"Lowest value (X)\" box') reaches the filled field", async () => {
    const field = { role: "spinbutton", name: "Lowest value (X)" };
    const steps = [plan(field.name, "minimum price", "spinbutton"), { action: "fill", ...field }, { action: "ask", question: "Anything else to change?" }];
    const s = await run(base + "/spin", 'Set Lowest value to "50"', (_p, n) => steps[n] ?? { action: "stop" });
    try {
      const box = s.page.getByRole("spinbutton", { name: field.name });
      expect(await box.inputValue()).toBe("50");
      await answerTrial(s, 'Type "60" into the "Lowest value (X)" box', false, async () => ({ action: "stop" }));
      for (let i = 0; i < 100 && (await box.inputValue()) === "50"; i++) await new Promise(r => setTimeout(r, 100));
      expect(await box.inputValue()).toBe("60");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a required field of a form is generated; an optional one in the same form is left alone", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/contact", "Fill the contact form and send it", (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? { action: "plan", fields: [{ role: "textbox", name: "Subject", purpose: "subject" }, { role: "textbox", name: "Nickname", purpose: "nickname" }] }
        : n === 1 ? { action: "fill", role: "textbox", name: "Subject" } : { action: "stop" };
    });
    try {
      expect(prompts[1]).toContain("The plan is saved.");
      expect(progressOf(prompts[1]).planned).toEqual(["Subject"]);
      expect(await s.page.getByLabel("Subject").inputValue()).toBe(GENERIC_ENTRY);
      expect(await s.page.getByLabel("Nickname").inputValue()).toBe("");
    } finally { await closeRecording(s); }
  }, 90_000);

  // The goal names the field, so an optional field INSIDE the form is planned with no value (the run asks), never skipped silently.
  for (const [goal, field, role] of [
    ["Put Bob into Nickname and save", "Nickname", "textbox"],
    ["Set the nickname of the profile to Bob and save", "Nickname", "textbox"],
    ['Choose "Express" for the delivery speed', "Delivery speed", "combobox"],
  ] as const) {
    it(`an optional in-form field the goal names is asked, never skipped: ${goal}`, async () => {
      const prompts: string[] = [];
      const s = await run(base + "/profile", goal, (prompt, n) => { prompts.push(prompt); return n === 0 ? plan(field, "the field", role) : { action: "stop" }; });
      try {
        expect(progressOf(prompts[1]).planned).toEqual([field]);
        expect(progressOf(prompts[1]).skipped ?? []).not.toContain(field);
      } finally { await closeRecording(s); }
    }, 90_000);
  }

  it("an optional in-form field the goal does not name is still left alone", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/profile", "Put Bob into Nickname and save", (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? { action: "plan", fields: [{ role: "textbox", name: "Motto", purpose: "motto" }, { role: "combobox", name: "Gift wrap", purpose: "wrap" }] } : { action: "stop" };
    });
    try {
      expect(progressOf(prompts[1]).planned).toEqual([]);
      expect(progressOf(prompts[1]).skipped).toEqual(expect.arrayContaining(["Motto", "Gift wrap"]));
    } finally { await closeRecording(s); }
  }, 90_000);
});

describe("a role-less clickable in a goal run", () => {
  it("is clicked by its exact text as a button; the onclick effect happens and the step is recorded by name", async () => {
    const s = await run(base + "/sort", "Sort by size", (_p, n) => n === 0 ? { action: "click", role: "button", name: "Smallest first" } : { action: "stop" });
    try {
      expect(await s.page.locator("body").getAttribute("data-sorted")).toBe("size");
      const step = (await finalSteps(s)).find(st => st.action === "click" && st.target?.name === "Smallest first");
      expect(step).toBeTruthy();
      expect(JSON.stringify(step)).not.toContain("data-tb-generic");
    } finally { await closeRecording(s); }
  }, 90_000);
  it("a real button with the same name is preferred", async () => {
    const s = await run(base + "/sort", "Go", (_p, n) => n === 0 ? { action: "click", role: "button", name: "Go" } : { action: "stop" });
    try { expect(await s.page.locator("body").getAttribute("data-go")).toBe("button"); } finally { await closeRecording(s); }
  }, 90_000);
  it("two matching role-less elements: nothing is clicked", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/sort", "Twin", (prompt, n) => { prompts.push(prompt); return n === 0 ? { action: "click", role: "button", name: "Twin" } : { action: "stop" }; });
    try {
      expect(await s.page.locator("body").getAttribute("data-twin")).toBeNull();
      expect(prompts[1]).toContain("Twin");
    } finally { await closeRecording(s); }
  }, 90_000);
  it("the person's exact-text answer clicks it (the hint is kept)", async () => {
    const s = await run(base + "/sort", "Sort by size", () => ({ action: "click", role: "button", name: "Nothing here" }));
    try {
      expect(s.trial!.question?.kind).toBe("stuck");
      const unexpected = async () => { throw new Error("An exact instruction is checked before the model is called"); };
      await answerTrial(s, 'Click "Smallest first"', false, unexpected);
      for (let i = 0; i < 100 && !(await s.page.locator("body").getAttribute("data-sorted")); i++) await new Promise(r => setTimeout(r, 100));
      expect(await s.page.locator("body").getAttribute("data-sorted")).toBe("size");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("a plan from another page is not 'still to fill'", () => {
  it("drops an unfilled field planned on page A once the run is on page B", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/a", "Fill in the forms", (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? plan("Full Name", "name") : n === 1 ? { action: "navigate", url: base + "/b" } : n === 2 ? plan("Company", "company") : { action: "stop" };
    });
    try {
      expect(prompts[1]).toContain("Still to fill: Full Name");
      expect(progressOf(prompts[2]).planned).toEqual([]);
      expect(prompts[3]).toContain("Still to fill: Company.");
      expect(prompts[3]).not.toContain("Still to fill: Full Name");
    } finally { await closeRecording(s); }
  }, 90_000);

  it("a hash-route change that keeps the field does not drop it", async () => {
    const prompts: string[] = [];
    const s = await run(base + "/routed#/one", "Fill in the form", (prompt, n) => {
      prompts.push(prompt);
      return n === 0 ? { action: "plan", fields: [{ role: "textbox", name: "Full Name", purpose: "name" }, { role: "textbox", name: "Company", purpose: "company" }] }
        : n === 1 ? { action: "navigate", url: base + "/routed#/two" } : { action: "stop" };
    });
    try {
      expect(progressOf(prompts[2]).planned).toEqual(["Full Name", "Company"]);
      expect(progressOf(prompts[2]).filled).toEqual([]);
    } finally { await closeRecording(s); }
  }, 90_000);
});
