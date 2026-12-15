import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeRecording, finalSteps, getRecording, handleInput, handleUpload, recordingState, setCheckMode, setUploadMode, startRecording, VIEWPORT,
} from "../src/server/recorderSessions.js";
import { PASSWORD_REF, stepsAsText, USERNAME_REF, withCredentialRefs } from "../src/stages/recorder.js";
import { runStepLive } from "../src/stages/liveExtend.js";
import { resolveLive } from "../src/stages/targetResolver.js";
import { saveTestAsset } from "../src/testAssetStore.js";

/**
 * The browser half for real (DECISIONS.md D-19: a Playwright expression is not verified until it
 * runs): a real Chromium, a synthetic login page on 127.0.0.1, and input sent exactly as the React
 * page sends it — fractions of the screen.
 */
const PAGE = `<!doctype html><html><head><title>Shop</title></head><body>
<h1>Sign in</h1>
<form id="f">
  <label for="e">Email</label> <input id="e" type="email"><br>
  <label for="p">Password</label> <input id="p" type="password"><br>
  <label><input type="checkbox" id="r"> Remember me</label><br>
  <label><input type="checkbox" id="n" checked> Newsletter</label><br>
  <select id="c" aria-label="Country"><option value="in">India</option><option value="us">United States</option></select><br>
  <button type="submit">Sign In</button>
</form>
<script>document.getElementById("f").addEventListener("submit", function (e) {
  e.preventDefault(); document.body.innerHTML = "<h1>Welcome back</h1><button>Log out</button>";
});</script>
</body></html>`;

/**
 * A box that is REPLACED by a new element on every keystroke (what a re-rendering modal does), a box
 * with no accessible name at all (only `name=`), and a Save button. The bug this pins: the typed
 * value was read only when the person moved on, from a handle the re-render had detached — so the
 * step was lost, or landed after the next click.
 */
const REMOUNT = `<!doctype html><html><head><title>New module</title></head><body>
<div role="dialog" aria-label="New module">
  <div id="slot"><input placeholder="Module title"></div>
  <input name="code" style="display:block">
  <button>Save</button>
</div>
<script>
  document.getElementById("slot").addEventListener("input", function (e) {
    var old = e.target, fresh = document.createElement("input");
    fresh.placeholder = "Module title"; fresh.value = old.value;
    old.replaceWith(fresh); fresh.focus(); fresh.setSelectionRange(fresh.value.length, fresh.value.length);
  });
</script></body></html>`;

/** React-style controlled field that replaces itself after input but does not restore focus. */
const REMOUNT_BLUR = `<!doctype html><html><body>
<div id="slot"><input aria-label="Task name"></div><button>Save</button>
<script>
  document.getElementById("slot").addEventListener("input", function (e) {
    var old = e.target, fresh = document.createElement("input");
    fresh.setAttribute("aria-label", "Task name"); fresh.value = old.value;
    old.replaceWith(fresh);
  });
</script></body></html>`;

/** Inputs with no label, placeholder, id, name, test id or ARIA name — only nearby visible text. */
const NAMELESS_FIELDS = `<!doctype html><html><body>
<main>
  <div><span>First name</span><input></div>
  <div><span>Last name</span><input></div>
</main>
<button>Save</button>
</body></html>`;

/** A scrollable list inside a tall page: the wheel must scroll the one under the pointer. */
const TALL = `<!doctype html><html><body style="margin:0">
<div id="list" style="width:300px;height:200px;overflow:auto;border:1px solid #000">
  <div style="height:2000px">items</div>
</div>
<div style="height:5000px">long page</div>
</body></html>`;

/** Two fields with the same accessible name: the recorded nth must survive into replay. */
const DUPLICATE_FIELDS = `<!doctype html><html><body>
<label>Primary email <input id="primary" aria-label="Email"></label>
<label>Backup email <input id="backup" aria-label="Email"></label>
<button>Save</button>
</body></html>`;

/** Calendar-like cells: repeated visible text, clickable, but deliberately no role or unique id. */
const DUPLICATE_TABS = `<!doctype html><html><body>
<div onclick="document.body.dataset.chosen='first'">27</div>
<div id="second-day" onclick="document.body.dataset.chosen='second'">27</div>
</body></html>`;

const DELAYED_NAVIGATION = `<!doctype html><html><body>
<button onclick="setTimeout(function () { location.href = '/arrived'; }, 75)">Continue</button>
</body></html>`;
const ARRIVED = `<!doctype html><html><body><h1>Arrived</h1></body></html>`;
const UPLOAD = `<!doctype html><html><body>
<button id="pick" onclick="document.getElementById('hidden').click()">Upload documents</button>
<input id="hidden" aria-label="Documents" type="file" multiple style="display:none">
<output id="chosen"></output>
<div id="drop" data-testid="drop-zone" style="width:240px;height:100px;border:1px solid">Drop files here</div>
<output id="dropped"></output>
<script>
  document.getElementById('hidden').addEventListener('change', function (e) {
    document.getElementById('chosen').textContent = Array.from(e.target.files).map(function (f) { return f.name; }).join(',');
  });
  document.getElementById('drop').addEventListener('dragover', function (e) { e.preventDefault(); });
  document.getElementById('drop').addEventListener('drop', function (e) {
    e.preventDefault(); document.getElementById('dropped').textContent = Array.from(e.dataTransfer.files).map(function (f) { return f.name; }).join(',');
  });
</script></body></html>`;
const UPLOAD_FRAME = `<!doctype html><html><body><iframe id="frame" src="/upload-inner" style="width:400px;height:200px"></iframe></body></html>`;
const UPLOAD_INNER = `<!doctype html><html><body>
<button id="pick" onclick="document.getElementById('hidden').click()">Choose framed file</button>
<label for="hidden">Framed document</label><input id="hidden" type="file" style="display:none">
<output id="chosen"></output><script>document.getElementById('hidden').addEventListener('change', function(e) { document.getElementById('chosen').textContent=e.target.files[0].name; });</script>
</body></html>`;

let server: Server;
let base = "";
const prevAllow = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
const prevUpload = process.env.TEST_ASSET_UPLOAD_ENABLED;
const prevAssetDir = process.env.TESTBENCH_ASSET_DIR;
let assetDir = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(req.url?.startsWith("/remount-blur") ? REMOUNT_BLUR
      : req.url?.startsWith("/remount") ? REMOUNT
      : req.url?.startsWith("/nameless-fields") ? NAMELESS_FIELDS
      : req.url?.startsWith("/tall") ? TALL
      : req.url?.startsWith("/duplicate-fields") ? DUPLICATE_FIELDS
      : req.url?.startsWith("/duplicate-tabs") ? DUPLICATE_TABS
      : req.url?.startsWith("/delayed-navigation") ? DELAYED_NAVIGATION
      : req.url?.startsWith("/arrived") ? ARRIVED
      : req.url?.startsWith("/upload-frame") ? UPLOAD_FRAME
      : req.url?.startsWith("/upload-inner") ? UPLOAD_INNER
      : req.url?.startsWith("/upload") ? UPLOAD
      : PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  assetDir = mkdtempSync(path.join(tmpdir(), "tb-rec-assets-"));
  process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
  process.env.TESTBENCH_ASSET_DIR = assetDir;
});
afterAll(async () => {
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = prevAllow;
  if (prevUpload === undefined) delete process.env.TEST_ASSET_UPLOAD_ENABLED; else process.env.TEST_ASSET_UPLOAD_ENABLED = prevUpload;
  if (prevAssetDir === undefined) delete process.env.TESTBENCH_ASSET_DIR; else process.env.TESTBENCH_ASSET_DIR = prevAssetDir;
  if (assetDir) rmSync(assetDir, { recursive: true, force: true });
  await new Promise<void>((r) => server.close(() => r()));
});

/** The centre of an element, as the fractions the React page sends. */
async function at(s: ReturnType<typeof getRecording>, selector: string) {
  const box = await s.page.locator(selector).boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: (box.x + box.width / 2) / VIEWPORT.width, y: (box.y + box.height / 2) / VIEWPORT.height };
}

describe("recorder session in a real browser", () => {
  it("captures a custom button's hidden chooser and records multiple files", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}upload` });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [{ type: "click", ...(await at(s, "#pick")) }]);
      expect((await recordingState(s)).pendingUpload).toMatchObject({ multiple: true, mode: "input" });
      const one = saveTestAsset(Buffer.from("one"), "one.txt", "text/plain");
      const two = saveTestAsset(Buffer.from("two"), "two.txt", "text/plain");
      await handleUpload(s, one, false);
      await handleUpload(s, two, true);
      expect(await s.page.locator("#chosen").textContent()).toBe("one.txt,two.txt");
      const upload = (await finalSteps(s)).find((step) => step.action === "upload");
      expect(upload?.assets?.map((a) => a.fileName)).toEqual(["one.txt", "two.txt"]);
      const text = stepsAsText(await finalSteps(s)).map((x) => x.text).find((x) => x.startsWith("Upload "));
      expect(text).toContain('"one.txt, two.txt"');
    } finally { await closeRecording(s); }
  }, 60_000);

  it("captures and replays files on a drag-and-drop zone", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}upload` });
    const s = getRecording(id, "u1", "o1");
    try {
      setUploadMode(s, true);
      await handleInput(s, [{ type: "click", ...(await at(s, "#drop")) }]);
      expect((await recordingState(s)).pendingUpload).toMatchObject({ mode: "drop" });
      const asset = saveTestAsset(Buffer.from("drop"), "drop.txt", "text/plain");
      await handleUpload(s, asset, true);
      expect(await s.page.locator("#dropped").textContent()).toBe("drop.txt");
      expect((await finalSteps(s)).find((step) => step.action === "upload")?.uploadMode).toBe("drop");
    } finally { await closeRecording(s); }
  }, 60_000);

  it("captures a hidden file chooser inside an iframe and keeps its frame path", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}upload-frame` });
    const s = getRecording(id, "u1", "o1");
    try {
      const button = s.page.frameLocator("#frame").locator("#pick");
      const box = await button.boundingBox();
      if (!box) throw new Error("framed upload button has no box");
      await handleInput(s, [{ type: "click", x: (box.x + box.width / 2) / VIEWPORT.width, y: (box.y + box.height / 2) / VIEWPORT.height }]);
      expect((await recordingState(s)).pendingUpload).toMatchObject({ mode: "input" });
      const asset = saveTestAsset(Buffer.from("frame"), "frame.txt", "text/plain");
      await handleUpload(s, asset, true);
      expect(await s.page.frameLocator("#frame").locator("#chosen").textContent()).toBe("frame.txt");
      const step = (await finalSteps(s)).find((item) => item.action === "upload");
      expect(step?.target?.frame).toBe("#frame");
      await s.page.reload();
      await runStepLive(s.page, step!, base);
      expect(await s.page.frameLocator("#frame").locator("#chosen").textContent()).toBe("frame.txt");
    } finally { await closeRecording(s); }
  }, 60_000);

  it("records a login, a checkbox, a dropdown and a check as replayable steps", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [{ type: "click", ...(await at(s, "#e")) }, { type: "text", text: "a@b.com" }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "#p")) }, { type: "text", text: "s3cret!" }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "#r")) }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "#c")) }]);
      expect((await recordingState(s)).pendingSelect?.options.map((o) => o.label)).toEqual(["India", "United States"]);
      await handleInput(s, [{ type: "select", value: "us" }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "button")) }]);
      await s.page.getByRole("heading", { name: "Welcome back" }).waitFor();
      setCheckMode(s, true);
      await handleInput(s, [{ type: "click", ...(await at(s, "h1")) }]);

      // The password reached the page (it was really typed) …
      expect(await s.page.locator("body").innerText()).toContain("Welcome back");
      const steps = withCredentialRefs(await finalSteps(s));
      expect(stepsAsText(steps).map((x) => x.text)).toEqual([
        `Go to ${base}`,
        `Type "${USERNAME_REF}" into textbox "Email"`,
        `Type "${PASSWORD_REF}" into textbox "Password"`,
        'Check checkbox "Remember me"',
        'Choose "United States" from combobox "Country"',
        'Click on button "Sign In"',
        'Check that heading "Welcome back" appears on the page',
      ]);
      // … but never into a step (CLAUDE.md rule 5).
      expect(JSON.stringify(await finalSteps(s))).not.toContain("s3cret!");
    } finally {
      await closeRecording(s);
    }
  }, 90_000);

  it("keeps typed text when the box is re-rendered on every key, and records it before the next click", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}remount` });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [{ type: "click", ...(await at(s, "#slot input")) }]);
      // One letter per request, as a person types: every letter remounts the box.
      for (const ch of "Intro") await handleInput(s, [{ type: "text", text: ch }]);
      await handleInput(s, [{ type: "key", key: "Backspace" }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "input[name=code]")) }, { type: "text", text: "M-01" }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "button")) }]);
      expect(stepsAsText(await finalSteps(s)).map((x) => x.text)).toEqual([
        `Go to ${base}remount`,
        'Type "Intr" into textbox "Module title"',
        'Type "M-01" into input[name="code"]',
        'Click on button "Save"',
      ]);
    } finally {
      await closeRecording(s);
    }
  }, 90_000);

  it("keeps typing and records a controlled input that remounts without restoring focus", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}remount-blur` });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [{ type: "click", ...(await at(s, "#slot input")) }]);
      for (const ch of "Plan") await handleInput(s, [{ type: "text", text: ch }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "button")) }]);
      expect(await s.page.locator("#slot input").inputValue()).toBe("Plan");
      expect(stepsAsText(await finalSteps(s)).map((x) => x.text)).toContain('Type "Plan" into textbox "Task name"');
    } finally {
      await closeRecording(s);
    }
  }, 90_000);

  it("records truly nameless fields with a verified structural selector and readable hint", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}nameless-fields` });
    const s = getRecording(id, "u1", "o1");
    try {
      const fields = s.page.locator("input");
      const second = await fields.nth(1).boundingBox();
      if (!second) throw new Error("last-name field has no box");
      await handleInput(s, [{
        type: "click",
        x: (second.x + second.width / 2) / VIEWPORT.width,
        y: (second.y + second.height / 2) / VIEWPORT.height,
      }, { type: "text", text: "Khandelwal" }]);
      await handleInput(s, [{ type: "click", ...(await at(s, "button")) }]);

      const fill = (await finalSteps(s)).find((step) => step.action === "fill");
      expect(fill?.target?.css).toMatch(/input/);
      expect(fill?.target).toMatchObject({ role: "textbox", name: "Last name" });
      expect(stepsAsText(await finalSteps(s)).map((x) => x.text)).toContain('Type "Khandelwal" into textbox "Last name"');
      await (await resolveLive(s.page, fill!.target!, "fill")).fill("Replay");
      expect(await fields.nth(1).inputValue()).toBe("Replay");
      expect(await fields.nth(0).inputValue()).toBe("");
    } finally {
      await closeRecording(s);
    }
  }, 90_000);

  it("keeps which duplicate field was used so replay fills the same one", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}duplicate-fields` });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [
        { type: "click", ...(await at(s, "#backup")) },
        { type: "text", text: "backup@example.com" },
      ]);
      const fill = (await finalSteps(s)).find((step) => step.action === "fill");
      expect(fill?.target).toMatchObject({ role: "textbox", name: "Email", nth: 1 });
      expect(fill?.value).toBe("backup@example.com");
    } finally {
      await closeRecording(s);
    }
  }, 60_000);

  it("records which repeated text cell was clicked instead of dropping the step", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}duplicate-tabs` });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [{ type: "click", ...(await at(s, "#second-day")) }]);
      expect(await s.page.locator("body").getAttribute("data-chosen")).toBe("second");
      const click = (await finalSteps(s)).find((step) => step.action === "click");
      expect(click?.target).toEqual({ text: "27", nth: 1 });
    } finally {
      await closeRecording(s);
    }
  }, 60_000);

  it("waits for a delayed page change after a live replay click", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}delayed-navigation` });
    const s = getRecording(id, "u1", "o1");
    try {
      await runStepLive(s.page, { id: "s1", action: "click", target: { role: "button", name: "Continue" } }, base);
      expect(s.page.url()).toBe(`${base}arrived`);
      expect(await s.page.getByRole("heading", { name: "Arrived" }).innerText()).toBe("Arrived");
    } finally {
      await closeRecording(s);
    }
  }, 60_000);

  it("records a checked checkbox being turned off instead of replaying it as checked", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      await handleInput(s, [{ type: "click", ...(await at(s, "#n")) }]);
      expect(await s.page.locator("#n").isChecked()).toBe(false);
      expect(stepsAsText(await finalSteps(s)).map((x) => x.text)).toContain('Uncheck checkbox "Newsletter"');
    } finally {
      await closeRecording(s);
    }
  }, 60_000);

  it("scrolls what is under the pointer: an inner list, then the page", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}tall` });
    const s = getRecording(id, "u1", "o1");
    try {
      const list = await at(s, "#list");
      await handleInput(s, [{ type: "scroll", dy: 300, x: list.x, y: list.y }]);
      await expect.poll(() => s.page.evaluate(() => document.getElementById("list")!.scrollTop)).toBeGreaterThan(0);
      expect(await s.page.evaluate(() => window.scrollY)).toBe(0);
      await handleInput(s, [{ type: "scroll", dy: 500, x: 0.9, y: 0.9 }]);
      await expect.poll(() => s.page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    } finally {
      await closeRecording(s);
    }
  }, 60_000);

  it("only the user and organisation that started a recording can reach it", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    try {
      expect(() => getRecording(id, "u2", "o1")).toThrow(/no such recording/);
      expect(() => getRecording(id, "u1", "o2")).toThrow(/no such recording/);
      expect(getRecording(id, "u1", "o1").id).toBe(id);
    } finally {
      await closeRecording(getRecording(id, "u1", "o1"));
    }
    expect(() => getRecording(id, "u1", "o1")).toThrow(/no such recording/);
  }, 60_000);

  it("refuses to load a private address unless local development allows it", async () => {
    process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "false";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base });
    const s = getRecording(id, "u1", "o1");
    try {
      const state = await recordingState(s);
      expect(state.notices.join(" ")).toMatch(/Could not open the page/);
      expect(await s.page.content()).not.toContain("Sign in");
    } finally {
      await closeRecording(s);
    }
  }, 60_000);
});
