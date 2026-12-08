// Voice-over for the store demo: one WAV per sentence (Kokoro af_heart).  node narration4.mjs -> audio4/
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";

// [scene, footage second the sentence belongs to (null on cards), text]
export const SCRIPT = {
  intro: [[null, "This is Testbench. You describe a test in plain English, and Testbench builds it, runs it, and shows you the result."]],
  "s1-write": [
    [1.0, "I type what I want to check, in my own words: open the Samsung Galaxy S6, and make sure its page shows the right price."],
    [8.2, "I add the store's address, and press Run."],
    [11.2, "Testbench opens the site in a real browser, and maps its pages, buttons, and links."],
  ],
  "s2-cases": [
    [0.5, "Moments later, the test cases are ready."],
    [5.0, "The first one is the test I asked for."],
    [11.0, "It also suggests cases a careful tester would add, like a missing tax note, or an injection attempt on the login."],
    [20.0, "Every case is written as plain English steps, and I can edit any step before it runs."],
    [34.0, "I pick the case I want, and run it."],
  ],
  "s3-results": [
    [0.5, "Testbench runs every step in a real browser. And the test passed."],
    [6.5, "It explains what happened in plain words, with a screenshot of the final screen."],
    [15.0, "There's also a full video of the run, so you can check every step yourself."],
  ],
  "s4-save": [
    [0.8, "This test is worth keeping. I click Save case, choose the project, and create a new suite called Store checks."],
    [9.8, "Saved."],
  ],
  "s5-suite": [
    [4.2, "Now the test lives in the project's test suite."],
    [9.6, "Saved suites replay without any AI calls, so they're fast, repeatable, and free to run before every release."],
    [12.8, "One click on Run all, and the saved test runs again."],
    [20.2, "Passed again. Your regression check is ready, whenever you need it."],
  ],
  outro: [[null, "Describe it, and Testbench tests it."]],
};

if (process.argv[1]?.endsWith("narration4.mjs")) {
  mkdirSync("audio4", { recursive: true });
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  const index = {};
  for (const [scene, list] of Object.entries(SCRIPT)) {
    index[scene] = [];
    for (let k = 0; k < list.length; k++) {
      const file = `audio4/${scene}-${k}.wav`;
      const audio = await tts.generate(list[k][1], { voice: "af_heart", speed: 0.97 });
      await audio.save(file);
      const b = readFileSync(file);
      index[scene].push({ anchor: list[k][0], text: list[k][1], file, dur: (b.length - 44) / b.readUInt32LE(28) });
    }
    console.log(scene, index[scene].map((s) => s.dur.toFixed(1)).join(" + "));
  }
  writeFileSync("audio4/index.json", JSON.stringify(index, null, 1));
}
