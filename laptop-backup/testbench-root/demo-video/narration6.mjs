// Voice-over for the smooth store demo, made BEFORE recording: the recorder waits for each sentence,
// so the screen never has to freeze for the voice.  node narration6.mjs -> audio6/<key>.wav + index.json
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";

export const LINES = {
  intro: "Testbench can also build your tests straight from a requirements document. Here's how.",
  d1: "Most teams already have their requirements written down. I tick Pro, and upload the document.",
  d2: "Testbench reads it, and lists every rule it found, in plain English.",
  d3: "It also asks about anything vague, like a sensible number of products, or pages that should load quickly.",
  d4: "Rule five says the Add to cart button is only for logged in shoppers, but the acceptance criteria say every shopper sees it. So I fix that rule, right here.",
  d5: "Then I answer the two questions.",
  d6: "I press Continue, and the rules are confirmed. From here on, every test is built from them.",
  d7: "Now I describe the check, add the store's address, and press Run.",
  d8: "Testbench maps the site, and writes the test cases from the confirmed rules.",
  c1: "The test case follows the document: open the Samsung Galaxy S6 from the home page, and check that its page shows the name, and the Add to cart button.",
  c2: "I run it.",
  r1: "It passed. The store behaves exactly as the confirmed rules say.",
  r2: "And as always, you get a plain English explanation, a screenshot of the final screen, and a video of the run.",
  outro: "Your requirements, turned into passing tests.",
};

if (process.argv[1]?.endsWith("narration6.mjs")) {
  mkdirSync("audio6", { recursive: true });
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  const index = {};
  for (const [key, text] of Object.entries(LINES)) {
    const file = `audio6/${key}.wav`;
    const audio = await tts.generate(text, { voice: "af_heart", speed: 0.97 });
    await audio.save(file);
    const b = readFileSync(file);
    index[key] = { text, file, dur: (b.length - 44) / b.readUInt32LE(28) };
  }
  writeFileSync("audio6/index.json", JSON.stringify(index, null, 1));
  console.log(Object.entries(index).map(([k, v]) => `${k} ${v.dur.toFixed(1)}`).join("  "));
}
