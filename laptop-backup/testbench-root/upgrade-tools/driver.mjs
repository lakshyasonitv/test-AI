// Discovery-upgrade run driver. Usage (from the repo root):
//   node --env-file=.env <this file> <sf|sauce|demoblaze> [label]
// Starts ONE run on the local server with the fixed request, answers a credential prompt from
// SAUCE_USER / SAUCE_PASSWORD (SauceDemo only, in memory only, never printed), waits for the end.
const BASE = "http://localhost:3001";
const SITES = {
  sf: {
    url: "https://th1790674436190--realestate.sandbox.my.site.com/",
    prompt: "Browse the available projects, open one, choose an available unit and select it for EOI, then fill the enquiry form with full name, email and phone country code, submit it and verify the confirmation.",
    targetApp: "salesforce",
  },
  sauce: {
    url: "https://www.saucedemo.com/",
    prompt: "Log in as the standard user, add two products to the cart, open the cart, check out with first name, last name and postal code, and verify the order is complete.",
    creds: true,
  },
  demoblaze: {
    url: "https://www.demoblaze.com/",
    prompt: "Open the Phones category, open a phone, add it to the cart, go to the cart, place the order filling the order form, purchase, and verify the thank-you message.",
  },
};

const key = process.argv[2];
const label = process.argv[3] ?? "";
const site = SITES[key];
if (!site) { console.error("site must be one of", Object.keys(SITES).join(", ")); process.exit(2); }

const options = { gateReview: false, ...(site.targetApp ? { targetApp: site.targetApp } : {}) };
const t0 = Date.now();
const r = await fetch(`${BASE}/api/runs`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ prompt: site.prompt, url: site.url, options }),
});
if (r.status !== 202) { console.error("start failed", r.status, await r.text()); process.exit(1); }
const { runId } = await r.json();
console.log(`START ${key} ${label} ${runId}`);

let answered = 0;
const DEADLINE = t0 + 60 * 60 * 1000;
while (Date.now() < DEADLINE) {
  await new Promise((res) => setTimeout(res, 3000));
  let events;
  try { events = await (await fetch(`${BASE}/api/runs/${runId}/state`)).json(); } catch { continue; }
  if (!Array.isArray(events)) continue;
  const credStarts = events.filter((e) => e.stage === "credentials" && e.status === "started").length;
  const credDone = events.filter((e) => e.stage === "credentials" && e.status === "completed").length;
  if (credStarts > credDone && answered < credStarts) {
    answered = credStarts;
    const user = process.env.SAUCE_USER, pass = process.env.SAUCE_PASSWORD;
    const body = site.creds && user && pass ? { username: user, password: pass } : { skip: true };
    const a = await fetch(`${BASE}/api/runs/${runId}/credentials`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    console.log(`CREDENTIALS ${body.skip ? "skipped" : "supplied"} -> ${a.status}`);
  }
  const end = events.find((e) => (e.stage === "done" && e.status === "completed") || (e.stage === "error" && e.status === "failed"));
  if (end) {
    console.log(`END ${key} ${label} ${runId} ${end.stage} passed=${end.data?.passed ?? "-"} ${((Date.now() - t0) / 60000).toFixed(1)}min`);
    process.exit(0);
  }
}
console.log(`TIMEOUT ${key} ${label} ${runId}`);
process.exit(1);
