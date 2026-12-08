import { chromium } from "playwright";
import { serveFixtures } from "./src/bench/pages.js";
import { interactiveOnly, formView } from "./src/agent/view.js";
const { base, close } = await serveFixtures();
const b = await chromium.launch(); const p = await b.newPage();
for (const name of ["basket", "spa", "booking", "roleless"]) {
  await p.goto(base + "/" + name).catch(() => p.goto(base + "/" + name + ".html"));
  const aria = await p.locator("body").ariaSnapshot();
  console.log("===== " + name + " FULL\n" + aria.slice(0, 1500) + "\n----- interactiveOnly\n" + interactiveOnly(aria).slice(0, 1500));
}
await b.close(); await close();
