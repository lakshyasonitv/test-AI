// The 5-minute demo's voice-over, in Kokoro af_heart. One clip per sentence, joined per scene with a
// short pause, so captions can be timed exactly: audio/<scene>.wav plus audio/<scene>.json
// ([{ text, start, end }] in seconds from the scene's voice start).
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, writeFileSync } from "node:fs";

export const SCRIPT = {
  "00-intro": [
    "Testing a web app by hand takes days, and test scripts break every time the app changes.",
    "Testbench changes that.",
    "You describe what to test in plain English, and Testbench builds the tests, runs them in a real browser, and tells you exactly what happened.",
    "In the next five minutes, you'll see it test a website, turn a requirements document into tests, and check real business logic inside Salesforce.",
  ],
  "c1-card": ["Part one. Test a website in plain English."],
  "02-write": [
    "Here's an online store.",
    "I type what I want to check, in my own words: log in as the standard user, add the backpack to the cart, and make sure the cart shows one item.",
    "I paste the link, and press Run.",
    "Testbench opens the site, signs in with the login I give it, and maps every page, button, and form.",
  ],
  "03-cases": [
    "Moments later, it has written the test cases.",
    "Not just the one I asked for. It also adds the cases a good tester would think of: a wrong password, an empty username, even an injection attempt.",
    "Each case has clear steps, in plain English. I can edit any step, remove a case, or ask for a fresh set.",
    "I pick the cases I want, and run them.",
  ],
  "04-result": [
    "Testbench runs every step in a real browser.",
    "All three passed.",
    "For each case, it shows what happened in plain words, a screenshot of the final screen, and a full video of the run.",
    "So when something fails, you see exactly where, and why.",
  ],
  "06-save": [
    "Tests worth keeping can be saved.",
    "I click Save case, choose the project, and start a new suite for it.",
  ],
  "07-suite": [
    "Inside the project, the suite holds my saved cases, in the order they run.",
    "I add the other two cases.",
    "Now one click on Run all runs every case, one after another.",
    "Saved suites replay without any AI calls, so they're fast, repeatable, and free to run as often as you like. That makes them perfect for regression testing before every release.",
    "And every saved case opens with its steps in plain English, ready to edit.",
  ],
  "c2-card": ["Part two. Turn a requirements document into tests."],
  "05-doc": [
    "Most teams already have requirements written down.",
    "I tick Pro, and upload the document.",
    "Testbench reads it, and lists every rule it found.",
    "It even noticed that rule six contradicts the document's own acceptance criteria, and asks which one is right.",
    "It also flags anything vague, like a sensible default order, or pages that should load quickly.",
    "I make the vague rule exact, and answer each question.",
    "Then I press Continue. From here on, every test is built from these confirmed rules.",
    "The result: sorting by price, adding two items, and removing one, all checked against the document. And all passed.",
  ],
  "c3-card": ["Part three. Test real business logic in Salesforce."],
  "08-connect": [
    "Testbench also understands Salesforce.",
    "I tick, this is a Salesforce org, and connect it once, through Salesforce's own secure sign-in.",
  ],
  "09-sf-test": [
    "Here's a real business rule: create an Account, add an Opportunity worth five thousand, and check that the Account's total updates to five thousand.",
    "Before writing a single step, Testbench reads the org's setup: its objects, required fields, record types, validation rules, and page layouts.",
    "That's why its steps already fill every required field, pick the new Account in the lookup, and type the close date in the org's own format.",
  ],
  "10-sf-result": [
    "And it passed.",
    "Testbench created both records, went back to the new Account, opened its details, and confirmed the total: five thousand.",
    "It didn't just click buttons. It checked that Salesforce did the math right.",
  ],
  "11-reports": [
    "Every run gives you a report to share with your team, and the test script itself, so you can run it anywhere, including your own pipeline.",
  ],
  "12-close": [
    "Describe it, and Testbench tests it.",
    "Websites and Salesforce, from plain English to passing tests, in minutes.",
    "To see Testbench on your own application, get in touch.",
  ],
};

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1:")}` || process.argv[1]?.endsWith("narration2.mjs")) {
  const GAP = 0.35;                                  // pause between sentences, seconds
  mkdirSync("audio2", { recursive: true });
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  let total = 0;
  for (const [scene, sentences] of Object.entries(SCRIPT)) {
    const chunks = [];
    const timing = [];
    let t = 0, rate = 24000;
    for (const text of sentences) {
      const audio = await tts.generate(text, { voice: "af_heart", speed: 1.0 });
      rate = audio.sampling_rate;
      const pcm = audio.audio;                       // Float32Array
      timing.push({ text, start: t, end: t + pcm.length / rate });
      t += pcm.length / rate;
      chunks.push(pcm, new Float32Array(Math.round(GAP * rate)));
      t += GAP;
    }
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    // 16-bit mono WAV.
    const buf = Buffer.alloc(44 + all.length * 2);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + all.length * 2, 4); buf.write("WAVE", 8);
    buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
    buf.write("data", 36); buf.writeUInt32LE(all.length * 2, 40);
    for (let i = 0; i < all.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(all[i] * 32767))), 44 + i * 2);
    writeFileSync(`audio2/${scene}.wav`, buf);
    writeFileSync(`audio2/${scene}.json`, JSON.stringify(timing, null, 1));
    total += t;
    console.log(`${scene}\t${t.toFixed(1)} s`);
  }
  console.log(`total\t${total.toFixed(1)} s`);
}
