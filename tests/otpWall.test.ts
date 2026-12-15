import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeRecording, getRecording, resumePdfTrial, startRecording } from "../src/server/recorderSessions.js";

/** An SMS-code sign-in must be handed to a person: the agent never types a phone number or presses "send code". */
const page = (lang: string, title: string, blurb: string, label: string, hint: string, button: string) => `<!doctype html><html lang="${lang}"><head><title>Login</title></head><body><main>
<h1>${title}</h1><p>${blurb}</p><form id="f"><label for="m">${label}</label><input id="m" type="tel"><p>${hint}</p><button type="submit" id="go">${button}</button></form></main>
<script>
window.__log = { typed: 0, clicks: 0 };
document.getElementById("m").addEventListener("input", function () { window.__log.typed++; });
document.getElementById("go").addEventListener("click", function () { window.__log.clicks++; });
document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };
</script></body></html>`;

const PAGES: Record<string, string> = {
  "/hi": page("hi", "लॉगिन या नया खाता", "पासवर्ड की ज़रूरत नहीं, OTP से लॉगिन होता है।", "मोबाइल नंबर", "OTP इसी मोबाइल नंबर पर आएगा", "OTP भेजें और लॉगिन करें"),
  "/en": page("en", "Log in", "No password needed. We sign you in with a one-time code.", "Mobile number", "The code will be sent to this number", "Send OTP and log in"),
  // Phone box named only by its type, wording only in the button: the screen is still an OTP sign-in.
  "/plain": `<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h1>Prices</h1><label for="n">Name</label><input id="n"><button type="button">Look</button></main></body></html>`,
  "/bare": page("en", "Welcome", "Enter your details.", "Your number", "We will text you", "Send OTP"),
};

let server: Server;
let base = "";
const saved = process.env.RECORDER_ALLOW_PRIVATE_NETWORK;
beforeAll(async () => {
  server = createServer((req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(PAGES[req.url ?? ""] ?? PAGES["/en"]); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RECORDER_ALLOW_PRIVATE_NETWORK = "true";
});
afterAll(async () => {
  if (saved === undefined) delete process.env.RECORDER_ALLOW_PRIVATE_NETWORK; else process.env.RECORDER_ALLOW_PRIVATE_NETWORK = saved;
  await new Promise<void>((r) => server.close(() => r()));
});

describe("OTP sign-in appears while the model is thinking", () => {
  it("refuses the proposed fill and click, and waits for a person", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + "/plain", pdfTask: { goal: "Open the login and look around", record: "", kind: "general" } });
    const s = getRecording(id, "u1", "o1");
    let asked = 0;
    const choose = async () => {
      asked++;
      if (asked === 1) return { action: "plan", fields: [{ role: "textbox", name: "Name", purpose: "first name" }, { role: "textbox", name: "मोबाइल नंबर", purpose: "mobile number" }] };
      // The page changes under the model: the login screen from the incident replaces the content.
      await s.page.evaluate((html) => { document.body.innerHTML = html; }, /<body>([\s\S]*)<\/body>/.exec(PAGES["/hi"])![1].replace(/<script>[\s\S]*<\/script>/, "").replace('type="submit"', 'type="button"'));
      await s.page.evaluate(() => {
        const log = ((window as unknown as { __log: object }).__log = { typed: 0, clicks: 0 }) as { typed: number; clicks: number };
        document.getElementById("m")!.addEventListener("input", () => log.typed++);
        document.getElementById("go")!.addEventListener("click", () => log.clicks++);
      });
      return { action: "click", role: "button", name: "OTP भेजें और लॉगिन करें" };
    };
    await resumePdfTrial(s, choose);
    for (let i = 0; i < 300 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
    try {
      expect(asked).toBe(2);
      expect(s.trial!.status).toBe("waiting");
      expect(await s.page.evaluate(() => (window as unknown as { __log: { typed: number; clicks: number } }).__log)).toEqual({ typed: 0, clicks: 0 });
      expect(await s.page.inputValue("#m")).toBe("");
    } finally { await closeRecording(s); }
  }, 120_000);
});

describe.each([
  ["Hindi", "/hi", "मोबाइल नंबर", "OTP भेजें और लॉगिन करें"],
  ["English", "/en", "Mobile number", "Send OTP and log in"],
  ["bare labels", "/bare", "Your number", "Send OTP"],
])("OTP sign-in screen (%s)", (_n, url, box, button) => {
  it("waits for a person; 0 fills of the phone box and 0 clicks on the send button, even when the model proposes both", async () => {
    const id = await startRecording({ userId: "u1", orgId: "o1", projectId: "p1", url: base + url, pdfTask: { goal: "Open the login and look around", record: "", kind: "general" } });
    const s = getRecording(id, "u1", "o1");
    const proposals: unknown[] = [];
    const choose = async () => {
      const next = proposals.length % 3 === 0 ? { action: "plan", fields: [{ role: "textbox", name: box, purpose: "mobile number" }] }
        : proposals.length % 3 === 1 ? { action: "fill", role: "textbox", name: box } : { action: "click", role: "button", name: button };
      proposals.push(next);
      return next;
    };
    await resumePdfTrial(s, choose);
    for (let i = 0; i < 300 && s.trial!.status === "running"; i++) await new Promise((r) => setTimeout(r, 100));
    try {
      expect(proposals).toHaveLength(0); // the wall fires before the model is asked
      expect(s.trial!.status).toBe("waiting");
      expect(s.trial!.detail).toMatch(/sign in/i);
      expect(await s.page.evaluate(() => (window as unknown as { __log: { typed: number; clicks: number } }).__log)).toEqual({ typed: 0, clicks: 0 });
      expect(await s.page.inputValue("#m")).toBe("");
    } finally { await closeRecording(s); }
  }, 120_000);
});
