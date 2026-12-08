// Voice-over for the smooth store demo, made BEFORE recording: the recorder waits for each sentence,
// so the screen never has to freeze for the voice.  node narration7.mjs -> audio7/<key>.wav + index.json
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";

export const LINES = {
  intro: "Testbench also tests Salesforce, including the business logic behind your records.",
  s1: "Here, the address is a Salesforce org. It's already connected through Salesforce's own secure sign in, so runs never need a password.",
  s2: "I describe a real business rule: create an Account, add an Opportunity worth five thousand, and check that the Account's total updates to five thousand.",
  s3: "And press Run.",
  s4: "Before writing a single step, Testbench reads the org's setup: its objects, required fields, record types, and validation rules.",
  c1: "Here's the test case it wrote.",
  c2: "It creates the Account, creates an Opportunity linked to it, then goes back to the Account, and checks the total.",
  c3: "I run it.",
  r1: "It passed.",
  r2: "Testbench created both records in the org, opened the new Account, and confirmed the total: five thousand.",
  r3: "It didn't just click buttons. It checked that Salesforce did the math right.",
  outro: "Salesforce business logic, tested end to end.",
};

if (process.argv[1]?.endsWith("narration7.mjs")) {
  mkdirSync("audio7", { recursive: true });
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  const index = {};
  for (const [key, text] of Object.entries(LINES)) {
    const file = `audio7/${key}.wav`;
    const audio = await tts.generate(text, { voice: "af_heart", speed: 0.97 });
    await audio.save(file);
    const b = readFileSync(file);
    index[key] = { text, file, dur: (b.length - 44) / b.readUInt32LE(28) };
  }
  writeFileSync("audio7/index.json", JSON.stringify(index, null, 1));
  console.log(Object.entries(index).map(([k, v]) => `${k} ${v.dur.toFixed(1)}`).join("  "));
}
