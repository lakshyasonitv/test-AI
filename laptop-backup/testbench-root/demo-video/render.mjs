// Renders every planned frame through edit/compose.html, in parallel slices.
//   node render.mjs [from] [to]   ->  edit/render/000000.jpg ...
import { chromium } from "file:///C:/Users/Lakshya%20Soni/Documents/testbench/test-AI/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

const { frames, steps } = JSON.parse(readFileSync("edit/frames.json", "utf8"));
const scenes = JSON.parse(readFileSync("edit/scenes.json", "utf8"));
const T = Object.fromEntries(scenes.map((s) => [s.name, s.T]));
const from = +(process.argv[2] ?? 0), to = Math.min(frames.length, +(process.argv[3] ?? frames.length));
const WORKERS = 4;
mkdirSync("edit/render", { recursive: true });
const browser = await chromium.launch();
const url = "file:///" + path.resolve("edit/compose.html").replace(/\\/g, "/");
const t0 = Date.now();
let done = 0;
await Promise.all(Array.from({ length: WORKERS }, async (_, w) => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(url);
  await page.evaluate((s) => window.setSteps(s), steps);
  for (let i = from + w; i < to; i += WORKERS) {
    const out = `edit/render/${String(i).padStart(6, "0")}.jpg`;
    if (existsSync(out)) { done++; continue; }
    await page.evaluate(([st, t]) => window.render(st, t), [frames[i], T[frames[i].scene]]);
    await page.screenshot({ path: out, type: "jpeg", quality: 92 });
    if (++done % 300 === 0) console.log(`${done}/${to - from} frames, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}));
await browser.close();
console.log(`rendered ${to - from} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
