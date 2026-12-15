import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { closeRecording, finalSteps, generatedTail, getRecording, handleInput, recordingState, startRecording, VIEWPORT } from "../src/server/recorderSessions.js";
import { recordingIr } from "../src/stages/recorder.js";
import { saveTestAsset } from "../src/testAssetStore.js";
import { IR } from "../src/schema/ir.js";
import { generateSpec } from "../src/stages/generator.js";
import { runSpec } from "../src/stages/executor.js";

/**
 * Typing into the kinds of "message" box real sites use must end up as a fill step with the text —
 * a plain textarea, a rich-text editor (contenteditable with paragraphs inside), an editor inside an
 * iframe (TinyMCE / CKEditor 4 / most email composers), a chat box that clears itself on Enter,
 * and a box inside a web component's shadow DOM.
 */
const PAGE = `<!doctype html><html><head><title>Messages</title>
<style>body{font:14px sans-serif} .box{display:block;width:400px;height:40px;margin:6px 0;border:1px solid #888}</style></head><body>
<label for="msg">Message</label><textarea id="msg" class="box"></textarea>
<div id="rich" class="box" contenteditable="true" role="textbox" aria-label="Rich message"><p><br></p></div>
<iframe id="ed" class="box" style="height:60px" title="Editor" srcdoc="<html><body contenteditable='true' style='margin:4px;min-height:40px'><p><br></p></body></html>"></iframe>
<input id="chat" class="box" placeholder="Type a message">
<ul id="log"></ul>
<msg-box id="sh"></msg-box>
<script>
  document.getElementById("chat").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { const li = document.createElement("li"); li.textContent = e.target.value; document.getElementById("log").appendChild(li); e.target.value = ""; }
  });
  customElements.define("msg-box", class extends HTMLElement {
    connectedCallback() { const r = this.attachShadow({ mode: "open" }); r.innerHTML = '<textarea aria-label="Shadow message" style="width:400px;height:40px"></textarea>'; }
  });
</script></body></html>`;

let server: http.Server;
let base = "";
const prevAllow = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    if (req.url?.startsWith("/late-picker")) return void res.end(`<!doctype html><html><body><h1>Files</h1>
<button id="late" type="button">Attach later</button><input id="f" type="file" hidden><button id="plain" type="button">Plain</button><span id="got"></span>
<script>document.getElementById("late").onclick = () => setTimeout(() => document.getElementById("f").click(), 0);
document.getElementById("f").onchange = (e) => { document.getElementById("got").textContent = e.target.files[0].name; };</script></body></html>`);
    if (req.url?.startsWith("/card")) return void res.end(`<!doctype html><html><body style="margin:0"><input aria-label="Card number" style="width:300px;height:30px"></body></html>`);
    if (req.url?.startsWith("/pay")) {
      // Like Shopify's card fields: the frame's name gets a new random tail on every page load.
      const tail = Math.random().toString(36).slice(2, 10) + "00000";
      return void res.end(`<!doctype html><html><body><h1>Pay</h1><iframe name="card-fields-number-${tail}" src="/card" style="width:320px;height:40px"></iframe></body></html>`);
    }
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = prevAllow;
  await new Promise<void>((r) => server.close(() => r()));
});

async function point(s: ReturnType<typeof getRecording>, selector: string, inner?: string) {
  let box = await s.page.locator(selector).first().boundingBox();
  if (inner) box = await s.page.frameLocator(selector).locator(inner).boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: (box.x + Math.min(box.width / 2, 20)) / VIEWPORT.width, y: (box.y + Math.min(box.height / 2, 12)) / VIEWPORT.height };
}

async function typeInto(selector: string, text: string, inner?: string, enter = false) {
  const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}/` });
  const s = getRecording(id, "u1", "o1");
  try {
    await s.page.waitForLoadState("load");
    await handleInput(s, [{ type: "click", ...(await point(s, selector, inner)) }, { type: "text", text }]);
    if (enter) await handleInput(s, [{ type: "key", key: "Enter" }]);
    const steps = await finalSteps(s);
    const notices = (await recordingState(s)).notices;
    return { steps, notices };
  } finally { await closeRecording(s); }
}

describe("typing into message boxes is recorded", () => {
  const fillOf = (r: Awaited<ReturnType<typeof typeInto>>) => r.steps.find((x) => x.action === "fill");

  it("a labelled textarea", async () => {
    const r = await typeInto("#msg", "Hello there");
    expect(fillOf(r)?.value, JSON.stringify(r)).toBe("Hello there");
  }, 60_000);

  it("a rich-text editor (contenteditable with a paragraph inside)", async () => {
    const r = await typeInto("#rich", "Rich hello");
    expect(fillOf(r)?.value, JSON.stringify(r)).toBe("Rich hello");
  }, 60_000);

  it("an editor inside an iframe — recorded with its frame, and the generated test types into it for real", async () => {
    const r = await typeInto("#ed", "Framed hello", "body");
    const fill = fillOf(r);
    expect(fill?.value, JSON.stringify(r)).toBe("Framed hello");
    expect(fill?.target?.frame).toBe("#ed");
    // D-19: run the generated Playwright test, and prove the text really landed inside the frame.
    const ir = IR.parse(recordingIr(r.steps, `${base}/`, "Framed message"));
    ir.steps.push({ id: "chk", action: "assert", assertion: "text_contains", target: { css: "body", frame: "#ed" }, value: "Framed hello" } as IR["steps"][number]);
    const runDir = path.join("runs", `0000-recframe-${process.pid}-${Date.now()}`);
    mkdirSync(runDir, { recursive: true });
    try {
      const result = await runSpec(generateSpec(ir, path.join(runDir, "artifacts")), runDir, {});
      expect(result.passed, JSON.stringify(result).slice(0, 800)).toBe(true);
    } finally { rmSync(runDir, { recursive: true, force: true }); }
  }, 180_000);

  it("a click on the empty area under an editor's text is a click into the editor, not a stray step", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}/` });
    const s = getRecording(id, "u1", "o1");
    try {
      await s.page.waitForLoadState("load");
      const box = (await s.page.locator("#ed").boundingBox())!;
      await handleInput(s, [{ type: "click", x: (box.x + 30) / VIEWPORT.width, y: (box.y + box.height - 5) / VIEWPORT.height }, { type: "text", text: "Low click" }]);
      const steps = await finalSteps(s);
      expect(steps.map((x) => x.action), JSON.stringify(steps)).toEqual(["navigate", "fill"]);
      expect(steps[1].value).toBe("Low click");
    } finally { await closeRecording(s); }
  }, 60_000);

  it("a chat box that clears itself on Enter", async () => {
    const r = await typeInto("#chat", "Chat hello", undefined, true);
    expect(fillOf(r)?.value, JSON.stringify(r)).toBe("Chat hello");
    expect(r.steps.some((x) => x.action === "press")).toBe(true);
  }, 60_000);

  it("a textarea inside a web component's shadow DOM", async () => {
    const r = await typeInto("#sh", "Shadow hello");
    expect(fillOf(r)?.value, JSON.stringify(r)).toBe("Shadow hello");
  }, 60_000);

  it("a frame whose name changes on every load (card fields) is named by its fixed part, and replays on a new load", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}/pay` });
    const s = getRecording(id, "u1", "o1");
    let steps;
    try {
      await s.page.waitForLoadState("load");
      await s.page.frameLocator("iframe").locator("input").waitFor();
      const box = (await s.page.locator("iframe").boundingBox())!;
      await handleInput(s, [{ type: "click", x: (box.x + 40) / VIEWPORT.width, y: (box.y + 15) / VIEWPORT.height }, { type: "text", text: "4242424242424242" }]);
      steps = await finalSteps(s);
    } finally { await closeRecording(s); }
    const fill = steps.find((x) => x.action === "fill");
    expect(fill?.value, JSON.stringify(steps)).toBe("4242424242424242");
    expect(fill?.target?.frame).toBe('iframe[name^="card-fields-number-"]');
    const ir = IR.parse(recordingIr(steps, `${base}/pay`, "Card"));
    ir.steps.push({ id: "chk", action: "assert", assertion: "visible", target: { role: "heading", name: "Pay" } } as IR["steps"][number]);
    const runDir = path.join("runs", `0000-reccard-${process.pid}-${Date.now()}`);
    mkdirSync(runDir, { recursive: true });
    try {
      const result = await runSpec(generateSpec(ir, path.join(runDir, "artifacts")), runDir, {});
      expect(result.passed, JSON.stringify(result).slice(0, 800)).toBe(true);
    } finally { rmSync(runDir, { recursive: true, force: true }); }
  }, 180_000);

  it("tells a generated frame name from a stable one", () => {
    expect(generatedTail("card-fields-number-uyov2nzx39o00000")).toBe("card-fields-number-");
    expect(generatedTail("mce_0_ifr")).toBeNull();
    expect(generatedTail("editor")).toBeNull();
    expect(generatedTail("frame-1")).toBeNull();
    expect(generatedTail("widget_83746251")).toBe("widget_");
  });

  it("with upload capture on, a picker opened a tick after the click is caught, and a plain click does not wait for one", async () => {
    const prev = process.env.TEST_ASSET_UPLOAD_ENABLED;
    process.env.TEST_ASSET_UPLOAD_ENABLED = "true";
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: `${base}/late-picker` });
    const s = getRecording(id, "u1", "o1");
    try {
      await s.page.waitForLoadState("load");
      const plain = (await s.page.locator("#plain").boundingBox())!;
      const t = Date.now();
      for (let i = 0; i < 3; i++) await handleInput(s, [{ type: "click", x: (plain.x + 5) / VIEWPORT.width, y: (plain.y + 5) / VIEWPORT.height }]);
      // Was ~650 ms per click (a fixed 600 ms wait for a picker that never came).
      expect((Date.now() - t) / 3).toBeLessThan(400);
      const late = (await s.page.locator("#late").boundingBox())!;
      await handleInput(s, [{ type: "click", x: (late.x + 5) / VIEWPORT.width, y: (late.y + 5) / VIEWPORT.height }]);
      expect((await recordingState(s)).pendingUpload).toBeTruthy();
      const { handleUpload } = await import("../src/server/recorderSessions.js");
      await handleUpload(s, saveTestAsset(Buffer.from("x"), "late.txt", "text/plain"), true);
      expect(await s.page.locator("#got").textContent()).toBe("late.txt");
    } finally {
      await closeRecording(s);
      if (prev === undefined) delete process.env.TEST_ASSET_UPLOAD_ENABLED; else process.env.TEST_ASSET_UPLOAD_ENABLED = prev;
    }
  }, 60_000);
});
