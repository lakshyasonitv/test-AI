import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {chromium} from "playwright";
import {collectCrawlTargets} from "../src/stages/hybridDiscovery.js";
import {storeUrl,storeHtml,trialState,runStoreTrial} from "../src/stages/liveStoreTrial.js";

const dir = join("runs","store-trial-" + Date.now());
await mkdir(dir,{recursive:true});
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  await context.route("**/*",r=>r.request().url() === storeUrl ? r.fulfill({contentType:"text/html",body:storeHtml}) : r.abort());
  const page = await context.newPage();
  await page.goto(storeUrl);
  // Compare the initial link-selection decision. This is not a whole legacy pipeline run.
  const links = await page.locator("a[href]").evaluateAll(nodes=>nodes.map(a=>(a as HTMLAnchorElement).href));
  const initialTargets = collectCrawlTargets(links,storeUrl,new Set([storeUrl]));
  await context.tracing.start({screenshots:true,snapshots:true});
  const state = trialState();
  await runStoreTrial(page,state);
  await context.tracing.stop({path:join(dir,"trace.zip")});
  const score = [
    state.firstActionMs !== null && !state.screens[0]?.includes('heading "Checkout"'),
    state.screens.some(s=>s.includes('heading "Checkout"')),
    state.pending.some(c=>c.control === "Coupon code")
  ];
  await writeFile(join(dir,"result.json"),JSON.stringify({initialTargets,score,state},null,2));
  console.log({dir,initialTargets,score,status:state.status,detail:state.detail,firstActionMs:state.firstActionMs,tokens:state.tokens});
  if (!score.every(Boolean) || state.status !== "passed") process.exitCode=1;
} finally {await browser.close();}
