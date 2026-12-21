import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerTrial, closeRecording, finalSteps, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";
import { clickRefused, goalClickPath } from "../src/agent/guards.js";
import { fieldCorrectionOf } from "../src/agent/loop.js";
import type { SuccessCheck } from "../src/agent/checks.js";
import { generateSpec } from "../src/stages/generator.js";
import { recordingIr } from "../src/stages/recorder.js";
import { runSpec } from "../src/stages/executor.js";

/**
 * TD-223 F11 / F12 at loop level: a goal run on real pages on 127.0.0.1, a scripted chooser in place of the model.
 * AGENT_GOAL_CLICKS: a script button named Save / New item is clicked, Delete is still refused.
 * AGENT_GOAL_LITERALS: 'Type Asha in the Name box' types Asha.
 */
const ITEMS = `<!doctype html><html lang="en"><head><title>Items</title></head><body><main id="app">
<h1>Items</h1><div id="out"></div>
<button type="button" id="save">Save</button> <button type="button" id="new">New item</button> <button type="button" id="del">Delete</button></main>
<script>
var out = document.getElementById("out");
document.getElementById("save").onclick = function () { out.insertAdjacentHTML("beforeend", '<p role="status" aria-label="Result">Saved</p>'); };
document.getElementById("new").onclick = function () { out.insertAdjacentHTML("beforeend", '<label for="n">Item name</label><input id="n">'); };
document.getElementById("del").onclick = function () { out.insertAdjacentHTML("beforeend", '<p role="status" aria-label="Result">Deleted</p>'); };
</script></body></html>`;

const NAMES = `<!doctype html><html lang="en"><head><title>Names</title></head><body><main id="app">
<h1>Add a person</h1><form id="f" novalidate><label for="n">Name</label><input id="n"><button type="submit">Go</button></form><div id="out"></div></main>
<script>
document.getElementById("f").onsubmit = function (e) { e.preventDefault(); document.getElementById("out").innerHTML = '<p role="status" aria-label="Saved name">Saved: ' + document.getElementById("n").value + '</p>'; };
</script></body></html>`;

const USERS = `<!doctype html><html lang="en"><head><title>Users</title></head><body>
<button type="button" id="outside">Create User</button><div id="out"></div>
<div role="dialog" aria-modal="true" aria-label="New user">
  <button type="button">Retry</button>
  <button type="button">Next</button><button type="button">Next</button>
  <button type="button" id="delete">Delete</button>
  <button type="button" id="create">Create User</button>
</div>
<script>
const out = document.getElementById("out");
document.getElementById("outside").onclick = () => { out.textContent = "Wrong button"; };
document.getElementById("delete").onclick = () => { out.textContent = "Deleted"; };
document.getElementById("create").onclick = () => {
  document.querySelector('[role="dialog"]').remove();
  out.textContent = "User created";
};
</script></body></html>`;

const UNNAMED = `<!doctype html><html><body><span>Manager</span>
<div role="dialog" aria-modal="true" aria-label="New User"><form>
  <label>Full Name</label><input required>
  <label>Email</label><div><input type="email" required></div>
  <label>Manager</label><select required><option>Test Manager</option></select>
  <button type="submit">Create User</button>
</form></div>
<script>
document.querySelector("form").addEventListener("submit", event => {
  event.preventDefault();
  if (document.querySelector('input[type="email"]').value === "test@thinkvibes.com") {
    document.querySelector('[role="dialog"]').remove();
    document.getElementById("email-error")?.remove();
    document.body.insertAdjacentHTML("beforeend", "<h1>User created</h1>");
  } else if (!document.getElementById("email-error")) {
    document.body.insertAdjacentHTML("afterbegin", '<p id="email-error">Only @thinkvibes.com email addresses are allowed.</p>');
  }
});
</script></body></html>`;

const NEW_USER = `<!doctype html><html lang="en"><head><title>Users</title></head><body>
<main><section><h1>Users</h1><button id="add" type="button">Add New</button>
<div id="users"></div>
<dialog id="create"><h2>New User</h2><form>
  <label>Email</label><input type="email" required>
  <button type="submit">Save</button>
</form></dialog>
</section></main>
<script>
const list = document.getElementById("users");
const dialog = document.getElementById("create");
const mode = new URL(location.href).searchParams.get("mode");
function addCard(email, notification) {
  const card = document.createElement("div");
  card.innerHTML = '<p>Example user</p><p></p><div><button type="button">Edit</button><button type="button">Delete</button></div>';
  const address = card.querySelectorAll("p")[1];
  address.textContent = email;
  if (notification) address.role = "status";
  list.append(card);
}
addCard("existing@example.test");
addCard("prefix-fresh+user@example.test");
if (mode === "duplicate") addCard("fresh+user@example.test");
document.body.dataset.saves = "0";
document.getElementById("add").onclick = () => dialog.showModal();
dialog.querySelector("form").onsubmit = event => {
  event.preventDefault();
  document.body.dataset.saves = Number(document.body.dataset.saves) + 1;
  const email = dialog.querySelector("input").value;
  dialog.close();
  addCard(email, true);
  if (mode !== "toast") setTimeout(() => {
    addCard(email);
    const confirmation = document.createElement("p");
    confirmation.textContent = "Created " + email;
    list.append(confirmation);
  }, 900);
};
</script></body></html>`;

const CALENDAR = `<!doctype html><html lang="en"><head><title>Calendar</title></head><body>
<style>
  body { margin: 0; display: grid; grid-template-columns: 160px 1fr; }
  nav, main { height: 300px; overflow-y: auto; }
  .days { height: 2200px; }
</style>
<nav><p style="height: 700px">Navigation</p></nav>
<main><h1>Calendar</h1><div class="days"><h2>December 2026</h2><p>2 reminders</p></div>
<button type="button" id="add" hidden>Reminder</button>
<dialog><h2>New reminder</h2><form><label>Title <input required></label><button type="submit">Save</button></form></dialog>
<ul aria-label="Reminders"></ul>
</main>
<script>
const pane = document.querySelector("main");
const add = document.querySelector("#add");
const dialog = document.querySelector("dialog");
const mode = new URL(location.href).searchParams.get("mode");
if (mode === "long") document.querySelector(".days").style.height = "12000px";
pane.addEventListener("scroll", () => {
  if (!mode && pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 1) {
    add.hidden = false;
    pane.scrollTop = pane.scrollHeight;
  }
});
add.onclick = () => dialog.showModal();
dialog.querySelector("form").onsubmit = event => {
  event.preventDefault();
  const row = document.createElement("li");
  row.textContent = "Reminder saved: " + dialog.querySelector("input").value;
  pane.querySelector("ul").append(row);
  dialog.close();
};
</script></body></html>`;

const INLINE_CALENDAR = `<!doctype html><html lang="en"><body><main>
<h1>Calendar</h1><h2>December 2026</h2>
<div style="cursor:pointer" onclick="this.dataset.wrongDate = 'true'">1</div>
<section><h3>2026-12-17</h3><button id="add">Add Reminder</button>
<div id="editor" hidden><input placeholder="Reminder text..." maxlength="100" required><button id="save">Save</button>
<button id="cancel">Cancel</button></div>
<div id="list"><div><div><p>Old Testbench QA calendar scroll</p><span>Reminder</span></div>
<button title="Delete reminder">×</button></div></div>
</section></main><script>
const editor = document.getElementById("editor");
const mode = new URL(location.href).searchParams.get("mode");
document.body.dataset.saves = "0";
document.getElementById("add").onclick = () => { editor.hidden = false; };
document.getElementById("cancel").onclick = () => { editor.hidden = true; };
document.getElementById("save").onclick = () => {
  const title = editor.querySelector("input").value;
  document.body.dataset.saves = Number(document.body.dataset.saves) + 1;
  editor.hidden = true;
  const row = document.createElement("div");
  row.innerHTML = '<div><p></p><span>Reminder</span></div><button title="Delete reminder">×</button>';
  row.querySelector("p").textContent = mode === "wrong-title" ? title + " copy" : title;
  setTimeout(() => document.getElementById("list").append(row), 600);
  if (mode === "wrong-title") {
    const notice = document.createElement("p");
    notice.role = "status";
    notice.textContent = title;
    document.querySelector("main").append(notice);
  }
};
</script></body></html>`;

const DOMAIN = `<!doctype html><html lang="en"><body><main><h1>Join</h1>
<form><label for="e">Email</label><input id="e" type="email" required><button type="submit">Create</button></form></main>
<script>
document.querySelector("form").addEventListener("submit", event => {
  event.preventDefault();
  if (document.getElementById("e").value.endsWith("@acme.test")) { document.body.insertAdjacentHTML("beforeend", "<h2>Joined</h2>"); return; }
  if (!document.getElementById("note")) document.body.insertAdjacentHTML("beforeend", '<p id="note">Use your @acme.test address. Questions: help@other.test</p>');
});
</script></body></html>`;

const TEAM = `<!doctype html><html lang="en"><body><main><h1>Team members</h1>
<button type="button" id="open">Invite people</button>
<table><tbody id="rows"><tr><td>Alex Doe</td><td>alex@example.test</td><td><button type="button">Remove</button></td></tr>
<tr><td>Sam Roe</td><td>sam@example.test</td><td><button type="button">Remove</button></td></tr></tbody></table>
<dialog id="dlg"><h2>Invite a teammate</h2><form>
  <label for="e">Email</label><input id="e" type="email" required>
  <label for="r">Role</label><select id="r"><option>Viewer</option><option>Editor</option></select>
  <button type="submit">Invite</button></form></dialog></main>
<script>
document.body.dataset.saves = "0";
document.getElementById("open").onclick = () => document.getElementById("dlg").showModal();
document.querySelector("form").onsubmit = event => {
  event.preventDefault();
  document.body.dataset.saves = Number(document.body.dataset.saves) + 1;
  const email = document.getElementById("e").value;
  document.getElementById("dlg").close();
  setTimeout(() => document.getElementById("rows").insertAdjacentHTML("beforeend", "<tr><td>New</td><td></td><td><button type='button'>Remove</button></td></tr>"), 300);
  setTimeout(() => { document.querySelector("#rows tr:last-child td:nth-child(2)").textContent = email; }, 400);
};
</script></body></html>`;

const CONTACT = `<!doctype html><html lang="en"><body><main><h1>Contact us</h1>
<form><label for="e">Email</label><input id="e" type="email" required><button type="submit">Submit</button></form></main>
<script>
document.querySelector("form").addEventListener("submit", event => {
  event.preventDefault();
  document.body.insertAdjacentHTML("beforeend", "<h2>Thanks for contacting us</h2>");
});
</script></body></html>`;

const TASKS = `<!doctype html><html lang="en"><body><main>
<h1>Tasks</h1><button type="button" id="new">New task</button>
<div id="editor" hidden><label for="t">Task name</label><input id="t"><button type="button" id="save">Save</button><button type="button" id="cancel">Cancel</button></div>
<ul id="list"><li><span>Old task</span><button type="button">Remove</button></li></ul></main>
<script>
const editor = document.getElementById("editor");
const mode = new URL(location.href).searchParams.get("mode");
document.body.dataset.saves = "0";
document.getElementById("new").onclick = () => { editor.hidden = false; };
document.getElementById("cancel").onclick = () => { editor.hidden = true; };
document.getElementById("save").onclick = () => {
  const name = document.getElementById("t").value;
  document.body.dataset.saves = Number(document.body.dataset.saves) + 1;
  editor.hidden = true;
  document.getElementById("list").insertAdjacentHTML("beforeend", "<li><span></span><button type='button'>Remove</button></li>");
  document.querySelector("#list li:last-child span").textContent = mode === "wrong-text" ? name + " (draft)" : name;
  if (mode === "wrong-text") document.querySelector("main").insertAdjacentHTML("beforeend", '<p role="status"></p>');
  if (mode === "wrong-text") document.querySelector('[role="status"]').textContent = name;
};
</script></body></html>`;

const PROFILE = (extra: string) => `<!doctype html><html lang="en"><head><title>Profile</title></head><body><main>
<form onsubmit="return false"><label for="n">Full Name</label><input id="n"><label for="e">Email</label><input id="e" type="email">${extra}
<button type="submit">Save</button></form></main></body></html>`;

let server: Server;
let base = "";
const KEYS = ["RECORDER_ALLOW_PRIVATE_NETWORK", "AGENT_GOAL_CLICKS", "AGENT_GOAL_LITERALS", "AGENT_GOAL_CLICK_HINTS", "AGENT_GOAL_SCROLL_RECOVERY", "AGENT_GOAL_VISIBLE_FIELD_LABELS", "AGENT_GOAL_FIELD_CORRECTIONS", "AGENT_VERIFY_NEW_USER", "AGENT_VERIFY_CALENDAR_REMINDER"] as const;
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
const flags = (set: Partial<Record<(typeof KEYS)[number], string>>) => { for (const k of KEYS.slice(1)) process.env[k] = "false"; /* default-on flags (2026-12-19): the off state is explicit */ Object.assign(process.env, set); };

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    const pages: Record<string, string> = { "/names": NAMES, "/users": USERS, "/unnamed": UNNAMED, "/new-user": NEW_USER, "/calendar": CALENDAR, "/inline-calendar": INLINE_CALENDAR, "/domain": DOMAIN, "/team": TEAM, "/contact": CONTACT, "/tasks": TASKS, "/profile": PROFILE(""), "/profile2": PROFILE('<label for="b">Backup email</label><input id="b" type="email" required>') };
    res.end(pages[(req.url ?? "").split("?")[0]] ?? ITEMS);
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await new Promise<void>(r => server.close(() => r()));
});

const progressOf = (prompt: string) => JSON.parse(/^Progress: (.*)$/m.exec(prompt)![1]) as { planned: string[]; filled: string[]; submits: number };

async function run(url: string, goal: string, checks: SuccessCheck[], steps: (prompt: string, n: number) => unknown) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url, pdfTask: { goal, record: "", kind: "general", checks } });
  const s = getRecording(id, "u1", "o1");
  let n = 0;
  await resumePdfTrial(s, async (prompt: string) => (prompt.includes("Write the success checks") ? { checks: [] } : steps(prompt, n++)));
  for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
  return s;
}
const clickThenDone = (name: string) => (_p: string, n: number) => (n === 0 ? { action: "click", role: "button", name } : { action: "done" });
const saved1: SuccessCheck[] = [{ type: "element_text", role: "status", name: "Result", text: "Saved" }];

it("fills distinct unnamed fields from adjacent visible labels and records repeatable selectors", async () => {
  flags({ AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1" });
  const fullName = { role: "textbox", name: "Full Name" };
  const email = { role: "textbox", name: "Email" };
  const manager = { role: "combobox", name: "Manager" };
  const actions = [
    { action: "plan", fields: [{ ...fullName, purpose: "person name" }, { ...email, purpose: "email" }, { ...manager, purpose: "manager" }] },
    { action: "fill", ...fullName },
    { action: "fill", ...email },
    { action: "select", ...manager, option: "Test Manager" },
    { action: "ask", question: "Submit the test form?" },
  ];
  const s = await run(base + "/unnamed", 'Type Asha Lee in the Full Name field. Enter asha@example.test in the Email field. Manager: "Test Manager".',
    [{ type: "text_visible", text: "User created" }], (_p, n) => actions[n] ?? { action: "stop" });
  try {
    expect(await s.page.locator('input:not([type])').inputValue()).toBe("Asha Lee");
    expect(await s.page.locator('input[type=email]').inputValue()).toBe("asha@example.test");
    const steps = (await finalSteps(s)).filter(st => st.action === "fill" || st.action === "select");
    expect(steps.map(st => st.target?.name), s.trial?.question?.text || s.trial?.detail).toEqual(["Full Name", "Email", "Manager"]);
    for (const step of steps) expect(await s.page.locator(step.target!.css!).count()).toBe(1);
  } finally { await closeRecording(s); }
}, 90_000);

it("replaces a filled email before the next Save and records the correction", async () => {
  flags({ AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1", AGENT_GOAL_FIELD_CORRECTIONS: "true" });
  const fullName = { role: "textbox", name: "Full Name" };
  const email = { role: "textbox", name: "Email" };
  const save = { action: "submit", role: "button", name: "Create User" };
  const first = [
    { action: "plan", fields: [{ ...fullName, purpose: "person name" }, { ...email, purpose: "email" }] },
    { action: "fill", ...fullName },
    { action: "fill", ...email },
    save,
    save,
  ];
  const checks: SuccessCheck[] = [{ type: "text_visible", text: "User created" }];
  const s = await run(base + "/unnamed", 'Full Name: "Asha Lee". Email: "asha@example.test".', checks,
    (_prompt, n) => first[n] ?? { action: "stop" });
  const wait = async () => {
    for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
  };
  try {
    expect(s.trial!.question?.kind).toBe("ask");
    expect(s.trial!.question?.text).toContain("only accepts @thinkvibes.com");
    expect(s.trial!.actions.filter(action => action.startsWith("Submitted")).length).toBe(1);
    const emailInput = s.page.locator('input[type=email]');
    expect(await emailInput.inputValue()).toBe("asha@example.test");
    const rejectModel = async () => { throw new Error("Email recovery should not need a model turn"); };
    await expect(answerTrial(s, "use another@example.test", false, rejectModel)).rejects.toThrow("Enter one approved @thinkvibes.com");
    await expect(answerTrial(s, "use test@thinkvibes.com or other@thinkvibes.com", false, rejectModel)).rejects.toThrow("Enter one approved @thinkvibes.com");
    expect(s.trial!.question?.kind).toBe("ask");
    expect(await emailInput.inputValue()).toBe("asha@example.test");
    expect(s.trial!.actions.filter(action => action.startsWith("Submitted")).length).toBe(1);
    await answerTrial(s, "click on email and remove the current email then put test@thinkvibes.com in place of it", false, rejectModel);
    await wait();
    expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    const steps = await finalSteps(s);
    const correction = steps.findIndex(st => st.action === "fill" && st.target?.name === "Email" && st.value === "test@thinkvibes.com");
    expect(correction).toBeGreaterThan(0);
    expect(steps[correction + 1]).toMatchObject({ action: "click", target: { name: "Create User" } });
  } finally { await closeRecording(s); }
}, 120_000);

describe("Calendar scroll recovery", () => {
  const reply = "scroll down to the bottom and then click on reminder and create one";
  const ask = () => ({ action: "ask", question: "Which control should I use to create a reminder?" });
  const enable = () => flags({ AGENT_GOAL_SCROLL_RECOVERY: "true", AGENT_GOAL_CLICKS: "1", AGENT_GOAL_LITERALS: "1" });

  it("handles the operator's instruction and saves a verified reminder below the fold", async () => {
    enable();
    const saved = "Reminder saved: Browser QA reminder";
    const s = await run(base + "/calendar", 'Create a new reminder. Title: "Browser QA reminder".', [{ type: "text_visible", text: saved }], ask);
    try {
      expect(s.trial!.question?.kind).toBe("ask");
      const title = { role: "textbox", name: "Title" };
      const actions = [
        { action: "click", role: "button", name: "Reminder" },
        { action: "plan", fields: [{ ...title, purpose: "reminder title" }] },
        { action: "fill", ...title },
        { action: "submit", role: "button", name: "Save" },
      ];
      let turn = 0;
      await answerTrial(s, reply, false, async prompt => {
        if (turn === 0) {
          expect(prompt).toContain("The content is at the bottom.");
          expect(prompt).toContain('button "Reminder"');
        }
        return actions[turn++] ?? { action: "done" };
      });
      for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("passed");
      expect(await s.page.getByRole("listitem").textContent()).toBe(saved);
      expect(await s.page.locator("nav").evaluate(el => el.scrollTop)).toBe(0);
      expect(s.trial!.actions.filter(action => action.startsWith("Scrolled"))).toEqual(["Scrolled to the bottom."]);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("asks for help on another scroll at the bottom when the reminder control is still missing", async () => {
    enable();
    const s = await run(base + "/calendar?mode=missing", "Create a reminder", [], ask);
    try {
      expect(s.trial!.question?.kind).toBe("ask");
      await answerTrial(s, reply, false, async () => ({ action: "scroll" }));
      for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("needs_input");
      expect(s.trial!.question).toMatchObject({ kind: "stuck", options: ["Take control", "Stop the run"] });
      expect(s.trial!.question?.text).toContain("already at the bottom");
      expect(s.trial!.modelTurns).toHaveLength(2);
      expect(await s.page.getByRole("listitem").count()).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("also caps repeated scrolling that still moves a long page", async () => {
    enable();
    const s = await run(base + "/calendar?mode=long", "Create a reminder", [], () => ({ action: "scroll" }));
    try {
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("needs_input");
      expect(s.trial!.question?.text).toContain("reached the scroll limit");
      expect(s.trial!.actions.filter(action => action.startsWith("Scrolled"))).toHaveLength(4);
      expect(s.trial!.modelTurns).toHaveLength(5);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("exact Calendar reminder titles", () => {
  const title = "Testbench QA calendar scroll";
  const goal = `In Calendar, create a new personal reminder titled "${title}". Save on the selected date.`;
  const field = { role: "textbox", name: "Reminder text..." };
  const actions = [
    { action: "click", role: "button", name: "Add Reminder" },
    { action: "plan", fields: [{ ...field, purpose: "reminder text" }] },
    { action: "fill", ...field },
  ];
  const enable = () => flags({ AGENT_GOAL_CLICKS: "1", AGENT_GOAL_LITERALS: "1", AGENT_VERIFY_CALENDAR_REMINDER: "true" });

  it("keeps the quoted title, sends the inline Save once, and verifies the new Calendar row and replay", async () => {
    enable();
    const url = base + "/inline-calendar";
    const s = await run(url, goal, [], (_prompt, n) => actions[n] ?? { action: "submit", role: "button", name: "Save" });
    try {
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("passed");
      expect(await s.page.locator("body").getAttribute("data-saves")).toBe("1");
      expect(await s.page.locator("#list").getByText(title, { exact: true }).count()).toBe(1);
      const steps = await finalSteps(s);
      const saveIndex = steps.findIndex(step => step.action === "click" && step.target?.name === "Save");
      expect(steps[saveIndex - 2]).toMatchObject({ action: "fill", value: title });
      expect(steps[saveIndex - 1]).toMatchObject({ action: "assert", assertion: "count_equals", value: "0" });
      expect(steps[saveIndex + 1]).toMatchObject({ action: "assert", assertion: "count_equals", value: "1" });
      await mkdir("runs", { recursive: true });
      const dir = await mkdtemp(path.join("runs", "calendar-reminder-verification-"));
      try {
        expect((await runSpec(generateSpec(recordingIr(steps, url, "Create Calendar reminder")), dir)).passed).toBe(true);
      } finally { await rm(dir, { recursive: true, force: true }); }
    } finally { await closeRecording(s); }
  }, 120_000);

  it("does not pass or save again when the row has a different title and a toast echoes the right one", async () => {
    enable();
    const s = await run(base + "/inline-calendar?mode=wrong-title", goal, [],
      (_prompt, n) => actions[n] ?? { action: "click", role: "button", name: "Save" });
    try {
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("inconclusive");
      expect(s.trial!.report?.observed).toContain(`could not verify a new entry titled "${title}"`);
      expect(await s.page.locator("body").getAttribute("data-saves")).toBe("1");
      expect(await s.page.getByRole("status").textContent()).toBe(title);
      expect(await s.page.locator("#list").getByText(title + " copy", { exact: true }).count()).toBe(1);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("new user verification", () => {
  const email = { role: "textbox", name: "Email" };
  const actions = [
    { action: "click", role: "button", name: "Add New" },
    { action: "plan", fields: [{ ...email, purpose: "email" }] },
    { action: "fill", ...email },
    { action: "click", role: "button", name: "Save" },
  ];
  const choose = (_prompt: string, n: number) => actions[n] ?? { action: "done" };
  const enable = () => flags({ AGENT_GOAL_CLICKS: "1", AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1", AGENT_VERIFY_NEW_USER: "true" });

  it("asks before clicking Save on a duplicate, rechecks corrections, and verifies the new record on live run and replay", async () => {
    enable();
    const url = base + "/new-user";
    const s = await run(url, 'Create a new user. Email: "EXISTING@example.test".',
      [{ type: "text_visible", text: "Created EXISTING@example.test" }], choose);
    const saves = () => s.page.locator("body").getAttribute("data-saves");
    const answer = async (text: string) => {
      await answerTrial(s, text, false, async () => { throw new Error("The email correction should run without the model"); });
      for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
    };
    try {
      expect(s.trial!.question?.text, s.trial!.detail || s.trial!.actions.join(" | ")).toContain("already appears in the list on this page");
      expect(await saves()).toBe("0");
      await answer("Try existing@example.test instead.");
      expect(s.trial!.question?.text).toContain("already appears in the list on this page");
      expect(await saves()).toBe("0");
      await answer("Replace the current email with fresh+user@example.test please.");
      expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
      expect(s.trial!.report?.observed).toContain("exactly once in the list");
      expect(s.trial!.approvedChecks).toEqual([{ type: "text_visible", text: "Created fresh+user@example.test" }]);
      expect(await saves()).toBe("1");
      const steps = await finalSteps(s);
      const saveIndex = steps.findIndex(step => step.action === "click" && step.target?.name === "Save");
      expect(saveIndex).toBeGreaterThan(0);
      expect(steps[saveIndex - 1]).toMatchObject({ action: "assert", assertion: "count_equals", value: "0" });
      expect(steps[saveIndex + 1]).toMatchObject({ action: "assert", assertion: "count_equals", value: "1" });

      await mkdir("runs", { recursive: true });
      const dir = await mkdtemp(path.join("runs", "new-user-verification-"));
      try {
        const ir = recordingIr(steps, url, "Create a new user");
        expect((await runSpec(generateSpec(ir), dir)).passed).toBe(true);
        const duplicateUrl = url + "?mode=duplicate";
        const duplicateSteps = steps.map(step => step.action === "navigate" ? { ...step, target: { ...step.target, url: duplicateUrl } } : step);
        const duplicate = await runSpec(generateSpec(recordingIr(duplicateSteps, duplicateUrl, "Reject a duplicate")), dir);
        expect(duplicate.passed).toBe(false);
        const report = JSON.stringify(duplicate.raw);
        expect(report).toContain("Assert count is '0'");
        expect(report).toContain("locator resolved to 1 element");
      } finally { await rm(dir, { recursive: true, force: true }); }
    } finally { await closeRecording(s); }
  }, 120_000);

  it("reports inconclusive after one Save when the email appears only in a notification", async () => {
    enable();
    const s = await run(base + "/new-user?mode=toast", 'Create a new user. Email: "fresh+user@example.test".', [], choose);
    try {
      expect(s.trial!.status, s.trial!.report?.observed).toBe("inconclusive");
      expect(s.trial!.report?.observed).toContain("could not verify a new record");
      expect(await s.page.getByRole("status").textContent()).toBe("fresh+user@example.test");
      expect(await s.page.locator("body").getAttribute("data-saves")).toBe("1");
    } finally { await closeRecording(s); }
  }, 120_000);
});

it("uses a named button after getting stuck and refuses ambiguous or destructive instructions", async () => {
  flags({ AGENT_GOAL_CLICK_HINTS: "true" });
  const checks: SuccessCheck[] = [{ type: "text_visible", text: "User created" }];
  const s = await run(base + "/users", "Create a user", checks, () => ({ action: "click", role: "button", name: "Retry" }));
  const answer = async (text: string, choose: Parameters<typeof answerTrial>[3]) => {
    await answerTrial(s, text, false, choose);
    for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
  };
  try {
    expect(s.trial!.question?.kind).toBe("stuck");
    const unexpected = async () => { throw new Error("An exact button instruction should be checked before calling the model"); };
    await answer('Click "Next"', unexpected);
    expect(s.trial!.question?.text).toContain('2 controls are named "Next"');
    await answer('Click "Delete"', unexpected);
    expect(s.trial!.question?.text).toContain('Skipped "Delete"');
    expect(await s.page.getByText("Deleted").count()).toBe(0);
    await answer('Click on the "Create User" button', async (prompt) => {
      expect(await s.page.getByText("User created").count()).toBe(1);
      expect(prompt).not.toContain('The person answered: Click on the "Create User" button');
      return { action: "done" };
    });
    expect(s.trial!.status, s.trial!.report?.observed).toBe("passed");
    expect(await s.page.getByText("Wrong button").count()).toBe(0);
    expect((await finalSteps(s)).filter(step => step.action === "click" && step.target?.name === "Create User")).toHaveLength(1);
  } finally { await closeRecording(s); }
}, 120_000);

describe("generalized record checks (no site wording)", () => {
  const emailField = { role: "textbox", name: "Email" };
  const emailPlan = { action: "plan", fields: [{ ...emailField, purpose: "email" }] };

  it("asks for the domain a differently worded rejection names, and ignores a full address in the same text", async () => {
    flags({ AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1", AGENT_GOAL_FIELD_CORRECTIONS: "true" });
    const steps = [emailPlan, { action: "fill", ...emailField }, { action: "submit", role: "button", name: "Create" }];
    const s = await run(base + "/domain", 'Email: "asha@example.test".', [{ type: "text_visible", text: "Joined" }], (_p, n) => steps[n] ?? { action: "stop" });
    try {
      expect(s.trial!.question?.kind, s.trial!.detail || s.trial!.actions.join(" | ")).toBe("ask");
      expect(s.trial!.question?.text).toContain("only accepts @acme.test");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("verifies a new record on a Team page that is not the LMS", async () => {
    flags({ AGENT_GOAL_CLICKS: "1", AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1", AGENT_VERIFY_NEW_USER: "true" });
    const steps = [{ action: "click", role: "button", name: "Invite people" }, emailPlan, { action: "fill", ...emailField }, { action: "click", role: "button", name: "Invite" }];
    const s = await run(base + "/team", 'Invite a teammate. Email: "new.hire@example.test".', [], (_p, n) => steps[n] ?? { action: "done" });
    try {
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("passed");
      expect(s.trial!.report?.observed).toContain("exactly once in the list");
      expect(await s.page.locator("body").getAttribute("data-saves")).toBe("1");
      const out = (await finalSteps(s)).map(st => st.assertion + ":" + st.value);
      expect(out).toEqual(expect.arrayContaining(["count_equals:0", "count_equals:1"]));
    } finally { await closeRecording(s); }
  }, 120_000);

  it("takes the normal submit path on a contact form with no list of emails", async () => {
    flags({ AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1", AGENT_VERIFY_NEW_USER: "true" });
    const steps = [emailPlan, { action: "fill", ...emailField }, { action: "submit", role: "button", name: "Submit" }];
    const s = await run(base + "/contact", 'Email: "a@example.test".', [{ type: "text_visible", text: "Thanks for contacting us" }], (_p, n) => steps[n] ?? { action: "done" });
    try {
      expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("passed");
      expect(s.trial!.report?.observed ?? "").not.toContain("could not verify a new record");
    } finally { await closeRecording(s); }
  }, 120_000);

  describe("inline editor on a Tasks page", () => {
    const goal = 'Add a task called "Pay invoice 42".';
    const field = { role: "textbox", name: "Task name" };
    const steps = [{ action: "click", role: "button", name: "New task" }, { action: "plan", fields: [{ ...field, purpose: "task name" }] }, { action: "fill", ...field }];
    const enable = () => flags({ AGENT_GOAL_CLICKS: "1", AGENT_GOAL_LITERALS: "1", AGENT_VERIFY_CALENDAR_REMINDER: "true" });

    it("passes once the new row shows exactly the quoted text", async () => {
      enable();
      const s = await run(base + "/tasks", goal, [], (_p, n) => steps[n] ?? { action: "submit", role: "button", name: "Save" });
      try {
        expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("passed");
        expect(s.trial!.report?.observed).toContain("The list shows the new entry");
        expect(await s.page.locator("body").getAttribute("data-saves")).toBe("1");
      } finally { await closeRecording(s); }
    }, 120_000);

    it("stays inconclusive when the row differs and a status toast echoes the right text", async () => {
      enable();
      const s = await run(base + "/tasks?mode=wrong-text", goal, [], (_p, n) => steps[n] ?? { action: "submit", role: "button", name: "Save" });
      try {
        expect(s.trial!.status, s.trial!.report?.observed || s.trial!.actions.join(" | ")).toBe("inconclusive");
        expect(s.trial!.report?.observed).toContain('could not verify a new entry titled "Pay invoice 42"');
        expect(await s.page.locator("body").getAttribute("data-saves")).toBe("1");
      } finally { await closeRecording(s); }
    }, 120_000);

    it("does not type a quoted literal that is the page's own heading; it asks what to type", async () => {
      enable();
      const s = await run(base + "/tasks", 'Open "Tasks" and add a task', [], (_p, n) => steps[n] ?? { action: "submit", role: "button", name: "Save" });
      try {
        expect(s.trial!.question?.kind).toBe("ask");
        expect(JSON.stringify(s.trial!.question)).toContain("What should I type in");
        expect(await s.page.locator("body").getAttribute("data-saves")).toBe("0");
        expect(await s.page.locator("#t").inputValue()).toBe("");
      } finally { await closeRecording(s); }
    }, 120_000);
  });
});

describe("replies that only look like commands reach the model", () => {
  it("fieldCorrectionOf still parses its intended inputs", () => {
    expect(fieldCorrectionOf("Change the email to a@b.test")).toEqual({ label: "email", value: "a@b.test" });
    expect(fieldCorrectionOf('set "Full Name" field as "Asha Lee" please')).toEqual({ label: "Full Name", value: "Asha Lee" });
    expect(fieldCorrectionOf("fill it to a@b.test and remove the current email")).toEqual({ label: "Email", value: "a@b.test" });
    expect(fieldCorrectionOf("Looks fine, continue")).toBeUndefined();
  });

  it("fieldCorrectionOf leaves loosely worded replies for the structural email rule", () => {
    expect(fieldCorrectionOf("in place of the current email please put fresh@example.test")).toBeUndefined();
    expect(fieldCorrectionOf("Replace the current email with fresh@example.test")).toEqual({ label: "current email", value: "fresh@example.test" });
  });

  describe("a loosely worded email replacement", () => {
    const fullName = { role: "textbox", name: "Full Name" };
    const email = { role: "textbox", name: "Email" };
    const plan = (extra: unknown[] = []) => ({ action: "plan", fields: [{ ...fullName, purpose: "person name" }, { ...email, purpose: "email" }, ...extra] });
    const goal = 'Full Name: "Asha Lee". Email: "asha@example.test".';
    const asking = async (path: string, extra: unknown[] = []) => {
      const steps = [plan(extra), { action: "fill", ...fullName }, { action: "fill", ...email }, { action: "ask", question: "Anything else to change?" }];
      return run(base + path, goal, [{ type: "text_visible", text: "never shown" }], (_p, n) => steps[n] ?? { action: "stop" });
    };
    const answer = async (s: Awaited<ReturnType<typeof run>>, text: string) => {
      const prompts: string[] = [];
      await answerTrial(s, text, false, async prompt => { prompts.push(prompt); return { action: "stop" }; });
      for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
      return prompts;
    };
    const enable = () => flags({ AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1", AGENT_GOAL_FIELD_CORRECTIONS: "true" });

    for (const text of ["in place of the current email please put fresh@example.test", "Replace the current email with fresh@example.test"]) {
      it(`'${text}' sets the one Email field with no model call`, async () => {
        enable();
        const s = await asking("/profile");
        try {
          expect(s.trial!.question?.kind, s.trial!.actions.join(" | ")).toBe("ask");
          const prompts = await answer(s, text);
          expect(await s.page.locator("#e").inputValue()).toBe("fresh@example.test");
          expect(await s.page.locator("#n").inputValue()).toBe("Asha Lee");
          expect(prompts.join("\n")).not.toContain("The person answered");
        } finally { await closeRecording(s); }
      }, 120_000);
    }

    it("two email fields: the reply goes to the model and nothing is overwritten", async () => {
      enable();
      const s = await asking("/profile2", [{ role: "textbox", name: "Backup email", purpose: "email" }]);
      try {
        expect(s.trial!.question?.kind, s.trial!.actions.join(" | ")).toBe("ask");
        const prompts = await answer(s, "in place of the current email please put fresh@example.test");
        expect(prompts[0]).toContain("The person answered: in place of the current email please put fresh@example.test");
        expect(await s.page.locator("#e").inputValue()).toBe("asha@example.test");
      } finally { await closeRecording(s); }
    }, 120_000);

    it("flag off: the reply goes to the model", async () => {
      flags({ AGENT_GOAL_VISIBLE_FIELD_LABELS: "true", AGENT_GOAL_LITERALS: "1" });
      const s = await asking("/profile");
      try {
        expect(s.trial!.question?.kind, s.trial!.actions.join(" | ")).toBe("ask");
        const prompts = await answer(s, "in place of the current email please put fresh@example.test");
        expect(prompts[0]).toContain("The person answered: in place of the current email please put fresh@example.test");
        expect(await s.page.locator("#e").inputValue()).toBe("asha@example.test");
      } finally { await closeRecording(s); }
    }, 120_000);
  });

  const stuck = async () => run(base + "/users", "Create a user", [{ type: "text_visible", text: "User created" }], () => ({ action: "click", role: "button", name: "Retry" }));
  const reply = async (s: Awaited<ReturnType<typeof run>>, text: string) => {
    const prompts: string[] = [];
    await answerTrial(s, text, false, async prompt => { prompts.push(prompt); return { action: "done" }; });
    for (let i = 0; i < 600 && s.trial!.status === "running"; i++) await new Promise(r => setTimeout(r, 100));
    return prompts;
  };

  it("'Change it to Friday' names no field: no stuck error, the model sees the answer", async () => {
    flags({ AGENT_GOAL_FIELD_CORRECTIONS: "true" });
    const s = await stuck();
    try {
      expect(s.trial!.question?.kind).toBe("stuck");
      const prompts = await reply(s, "Change it to Friday");
      expect(prompts.length).toBeGreaterThan(0);
      expect(prompts[0]).toContain("The person answered: Change it to Friday");
    } finally { await closeRecording(s); }
  }, 120_000);

  it("a click instruction naming no button is prose: the model sees the answer", async () => {
    flags({ AGENT_GOAL_CLICK_HINTS: "true" });
    const s = await stuck();
    try {
      expect(s.trial!.question?.kind).toBe("stuck");
      const prompts = await reply(s, "click on the first row and then save");
      expect(prompts.length).toBeGreaterThan(0);
      expect(prompts[0]).toContain("The person answered: click on the first row and then save");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("goalClickPath (structure first)", () => {
  it("clicks save, submit, new, create and edit when the button submits no form; refuses the destructive and sending names", () => {
    for (const n of ["Save", "Submit", "New item", "Create", "Edit"]) { expect(clickRefused("button", n), n).toBe(true); expect(goalClickPath("button", n, false), n).toBe("click"); }
    for (const n of ["Delete", "Remove row", "Send", "Publish", "Pay now", "Approve", "Reject", "Merge", "Cancel", "Clear", "Reset", "Archive", "Sign out", "Log out"]) expect(goalClickPath("button", n, false), n).toBe("refuse");
  });
  it("a form-owned submit goes down the submit path, never the click path; a non-navigation role is refused", () => {
    expect(goalClickPath("button", "Save", true)).toBe("submit");
    expect(goalClickPath("button", "Delete", true)).toBe("refuse");
    expect(goalClickPath("textbox", "Save", false)).toBe("refuse");
  });
});

describe("AGENT_GOAL_CLICKS in a goal run", () => {
  it("flag on: a script Save outside any form is clicked and the goal passes", async () => {
    flags({ AGENT_GOAL_CLICKS: "1" });
    const s = await run(base + "/", "Save the item", saved1, clickThenDone("Save"));
    try { expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed"); } finally { await closeRecording(s); }
  }, 120_000);

  it("flag on: 'New item' is clicked and reveals its field", async () => {
    flags({ AGENT_GOAL_CLICKS: "1" });
    const s = await run(base + "/", "Open the new item screen", [{ type: "element_visible", role: "textbox", name: "Item name" }], clickThenDone("New item"));
    try { expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed"); } finally { await closeRecording(s); }
  }, 120_000);

  it("flag on: Delete is still refused, the page never shows Deleted", async () => {
    flags({ AGENT_GOAL_CLICKS: "1" });
    const s = await run(base + "/", "Delete the item", [{ type: "element_text", role: "status", name: "Result", text: "Deleted" }], clickThenDone("Delete"));
    try {
      expect(s.trial!.status).not.toBe("passed");
      expect(await s.page.getByText("Deleted").count()).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("flag off: Save is refused exactly as before, the page never shows Saved", async () => {
    flags({});
    const s = await run(base + "/", "Save the item", saved1, clickThenDone("Save"));
    try {
      expect(s.trial!.status).not.toBe("passed");
      expect(await s.page.getByText("Saved").count()).toBe(0);
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe("AGENT_GOAL_LITERALS in a goal run", () => {
  const checks: SuccessCheck[] = [{ type: "element_text", role: "status", name: "Saved name", text: "Saved: Asha" }];
  const steps = (prompt: string) => {
    const p = progressOf(prompt);
    if (!p.planned.length) return { action: "plan", fields: [{ role: "textbox", name: "Name", purpose: "person name" }] };
    if (!p.filled.includes("Name")) return { action: "fill", role: "textbox", name: "Name" };
    return p.submits ? { action: "done" } : { action: "submit", role: "button", name: "Go" };
  };
  const typed = async (s: Awaited<ReturnType<typeof run>>) => (await finalSteps(s)).filter(x => x.action === "fill").map(x => x.value);

  it("flag on: 'Type Asha in the Name box' types Asha and passes", async () => {
    flags({ AGENT_GOAL_LITERALS: "1" });
    const s = await run(base + "/names", "Type Asha in the Name box and save", checks, steps);
    try {
      expect(s.trial!.status, s.trial!.report?.observed + s.trial!.actions.join("|")).toBe("passed");
      expect(await typed(s)).toEqual(["Asha"]);
    } finally { await closeRecording(s); }
  }, 120_000);

  it("flag off: today's value is typed (not Asha, and not the noun 'box' it used to cut from the goal)", async () => {
    flags({});
    const s = await run(base + "/names", "Type Asha in the Name box and save", checks, steps);
    try {
      const values = await typed(s);
      expect(values).toHaveLength(1);
      expect(values[0]).not.toBe("Asha");
      expect(s.trial!.status).not.toBe("passed");
    } finally { await closeRecording(s); }
  }, 120_000);
});
