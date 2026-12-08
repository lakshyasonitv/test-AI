// The demo's voice-over: one WAV per scene, in Kokoro's af_heart voice. Prints each clip's length,
// which sets how long that scene's video must run.
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, readFileSync } from "node:fs";

const SCENES = {
  "01-intro": "This is Testbench. You tell it in plain words what to test, and it tests your website for you. No code needed.",
  "02-write": "Let's start with a normal website. I type what I want to check: log in, add a backpack to the cart, and make sure the cart shows one item. I paste the link, and press Run.",
  "03-cases": "Testbench looks at the website first, then writes the test cases for me. Each case has clear steps. I can edit any step. And if I'm not happy, I can ask for a new set.",
  "04-result": "I pick the cases and run them. Testbench opens a real browser and does every step by itself. It passed! Every step has a screenshot, and there's a video of the whole run.",
  "05-doc": "Have a requirements document? Tick Pro, and upload it. Testbench reads it, and lists every rule it found. It even spotted that rule six contradicts the document's own acceptance criteria, and asks which one is right. It also asks about anything vague, like a sensible default order, or load quickly. I make the vague rule exact, and answer each question. I press Continue, and now the tests check exactly what the document says. Sorting, cart count, and remove. All passed!",
  "06-save": "These tests are worth keeping. I click Save case, and pick my project. They're saved, and ready to run again any time.",
  "07-suite": "Inside the project, I make a test suite, and add my saved cases. Now they run together. One click on Run all, and every case runs in order. Re-running a saved suite makes no AI calls, so it's fast, and free. And any saved case opens right from the suite, with its steps in plain English, ready to edit.",
  "08-connect": "Testbench tests Salesforce too. I tick, this is a Salesforce org, and connect my org. I sign in once. After that, it connects by itself.",
  "09-sf-test": "Here's a real business check. Create an Account, add a five thousand dollar Opportunity to it, and make sure the Account's total shows five thousand. Testbench reads the org first: its objects, required fields, and rules. Then it writes the steps. Create the Account, create the Opportunity linked to it, go back to the Account, and check the total.",
  "10-sf-result": "Passed! Here's the new Account, and here's the check on its total: five thousand. Testbench didn't just click buttons. It checked that Salesforce did the math right.",
  "11-reports": "Every run gives you a report to share, and the test script itself, to run anywhere.",
  "12-close": "Describe your test, review the cases, run them, and save them to a suite. Websites and Salesforce, in one place. That's Testbench.",
};

mkdirSync("audio", { recursive: true });
const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
let total = 0;
for (const [name, text] of Object.entries(SCENES)) {
  const audio = await tts.generate(text, { voice: "af_heart", speed: 1.0 });
  await audio.save(`audio/${name}.wav`);
  // WAV header: bytes 24-27 sample rate, 40-43 data size (16-bit mono after save).
  const buf = readFileSync(`audio/${name}.wav`);
  const rate = buf.readUInt32LE(24), bytesPerSec = buf.readUInt32LE(28);
  const secs = (buf.length - 44) / bytesPerSec;
  total += secs;
  console.log(`${name}\t${secs.toFixed(1)} s\t(${rate} Hz)`);
}
console.log(`total\t${total.toFixed(1)} s`);
