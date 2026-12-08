// Voice-over for the smooth store demo, made BEFORE recording: the recorder waits for each sentence,
// so the screen never has to freeze for the voice.  node narration5.mjs -> audio5/<key>.wav + index.json
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";

export const LINES = {
  intro: "This is Testbench. You describe a test in plain English, and Testbench builds it, runs it, and shows you the result.",
  w1: "I type what I want to check, in my own words: open the Samsung Galaxy S6, and make sure its product page opens, with an Add to cart button.",
  w2: "I add the store's address, and press Run.",
  w3: "Testbench opens the site in a real browser, and maps its pages, buttons, and links.",
  c1: "Moments later, the test cases are ready.",
  c2: "The first one is the test I asked for.",
  c3: "It also suggests other cases a careful tester would think of, like log in and form checks.",
  c4: "Every case is written as plain English steps, and I can edit any step before it runs.",
  c5: "I pick the case I want, and run it.",
  r1: "Testbench runs every step in a real browser. And the test passed.",
  r2: "It explains what happened in plain words, with a screenshot of the final screen.",
  r3: "There's also a full video of the run, so you can check every step yourself.",
  sv1: "This test is worth keeping. I click Save case, choose the project, and create a new suite.",
  sv2: "Saved.",
  st1: "Now I open that suite, right from the project in the sidebar.",
  st2: "Saved suites replay without any AI calls, so they're fast, repeatable, and free to run before every release.",
  st3: "One click on Run all, and the saved test runs again.",
  st4: "Passed again. Your regression check is ready, whenever you need it.",
  outro: "Describe it, and Testbench tests it.",
};

if (process.argv[1]?.endsWith("narration5.mjs")) {
  mkdirSync("audio5", { recursive: true });
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  const index = {};
  for (const [key, text] of Object.entries(LINES)) {
    const file = `audio5/${key}.wav`;
    const audio = await tts.generate(text, { voice: "af_heart", speed: 0.97 });
    await audio.save(file);
    const b = readFileSync(file);
    index[key] = { text, file, dur: (b.length - 44) / b.readUInt32LE(28) };
  }
  writeFileSync("audio5/index.json", JSON.stringify(index, null, 1));
  console.log(Object.entries(index).map(([k, v]) => `${k} ${v.dur.toFixed(1)}`).join("  "));
}
