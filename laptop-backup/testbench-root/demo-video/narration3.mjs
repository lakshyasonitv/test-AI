// Voice-over for the edited demo: one WAV per sentence (Kokoro af_heart), so each sentence can be
// placed on the timeline exactly where its action happens.  node narration3.mjs -> audio3/
import { KokoroTTS } from "kokoro-js";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";

export const SCRIPT = {
  "intro": [
    "Testing a web app by hand takes days. And test scripts break, every time the app changes.",
    "Testbench changes that.",
    "You describe what to test, in plain English. Testbench builds the tests, runs them in a real browser, and shows you exactly what happened.",
    "Let's see it test a website, turn a requirements document into tests, and check real business logic in Salesforce.",
  ],
  "part1": ["Part one. Test a website, in plain English."],
  "02-write": [
    "Here's Testbench. Let's test an online store.",
    "I describe what to check, in my own words: log in as the standard user, add the backpack to the cart, and make sure the cart shows one item.",
    "I add the link, and press Run.",
    "Testbench opens the site, signs in with the login I give it, and maps every page, button, and form.",
  ],
  "03-cases": [
    "Moments later, the test cases are ready.",
    "Not just the one I asked for. It also adds the cases a good tester would think of: a wrong password, and even an injection attempt.",
    "Every case has clear steps, in plain English. I can edit any step, remove a case, or ask for a fresh set.",
    "I pick the cases I want, and run them.",
  ],
  "04-result": [
    "Testbench runs every step in a real browser.",
    "All three passed.",
    "For each case, it explains what happened in plain words, with a screenshot of the final screen, and a full video of the run.",
    "So when something fails, you see exactly where, and why.",
  ],
  "06-save": [
    "Tests worth keeping can be saved.",
    "I click Save case, choose the project, and start a new suite.",
  ],
  "07-suite": [
    "Inside the project, the suite holds my saved cases, in the order they run.",
    "I add the other two cases.",
    "Saved suites replay without any AI calls. So they're fast, repeatable, and free to run before every release.",
    "One click on Run all, and every case runs, one after another.",
    "And every saved case opens with its steps in plain English, ready to edit.",
  ],
  "part2": ["Part two. Turn a requirements document into tests."],
  "05-doc": [
    "Most teams already have their requirements written down.",
    "I tick Pro, and upload the document.",
    "Testbench reads it, and lists every rule it found.",
    "It even noticed that rule six contradicts the document's own acceptance criteria, and asks which one is right.",
    "It also flags anything vague, like a sensible default order, or pages that should load quickly.",
    "I make the vague rule exact, and answer each question.",
    "I press Continue. From here on, every test is built from these confirmed rules.",
    "The result: sorting by price, adding two items, and removing one, all checked against the document. All passed.",
  ],
  "part3": ["Part three. Test real business logic in Salesforce."],
  "08-connect": [
    "Testbench also understands Salesforce.",
    "I mark the address as a Salesforce org, and connect it once, through Salesforce's own secure sign-in.",
  ],
  "09-sf-test": [
    "Here's a real business rule: create an Account, add an Opportunity worth five thousand, and check that the Account's total updates to five thousand.",
    "Before writing a single step, Testbench reads the org's setup: its objects, required fields, record types, and validation rules.",
    "That's why its steps already fill every required field, pick the new Account in the lookup, and type the close date in the org's own format.",
  ],
  "10-sf-result": [
    "And it passed.",
    "Testbench created both records, went back to the new Account, opened its details, and confirmed the total: five thousand.",
    "It didn't just click buttons. It checked that Salesforce did the math right.",
  ],
  "11-reports": [
    "Every run also gives you a report to share, and the test script itself, to run anywhere.",
  ],
  "recap": [
    "So, to recap.",
    "Tests written for you, from plain English.",
    "Every run, in a real browser, with screenshots and video.",
    "Requirements documents, turned into tests.",
    "And Salesforce business logic, checked end to end.",
  ],
  "close": [
    "Describe it. Testbench tests it.",
    "To see Testbench on your own application, get in touch.",
  ],
};

if (process.argv[1]?.endsWith("narration3.mjs")) {
  mkdirSync("audio3", { recursive: true });
  const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
  const index = {};
  let total = 0;
  for (const [scene, sentences] of Object.entries(SCRIPT)) {
    index[scene] = [];
    for (let k = 0; k < sentences.length; k++) {
      const file = `audio3/${scene}-${k}.wav`;
      const audio = await tts.generate(sentences[k], { voice: "af_heart", speed: 1.0 });
      await audio.save(file);
      const b = readFileSync(file);
      const dur = (b.length - 44) / b.readUInt32LE(28);
      index[scene].push({ text: sentences[k], file, dur });
      total += dur;
    }
    console.log(`${scene}\t${index[scene].map((s) => s.dur.toFixed(1)).join(" + ")}`);
  }
  writeFileSync("audio3/index.json", JSON.stringify(index, null, 1));
  console.log(`total speech ${total.toFixed(1)} s`);
}
