import {expect,it} from "vitest";
import {chromium} from "playwright";
import {storeUrl,storeHtml,trialState,runStoreTrial} from "../src/stages/liveStoreTrial.js";

it("observes checkout after the cart, queues the coupon, and requires order evidence",async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    await page.route(storeUrl,r=>r.fulfill({contentType:"text/html",body:storeHtml}));
    await page.goto(storeUrl);
    const state=trialState();
    await runStoreTrial(page,state,async prompt=>{
      const screen=prompt.split("Current accessibility tree:\n").pop()!;
      const button=screen.match(/button "([^"]+)"/)?.[1];
      return {button,followups:screen.includes('textbox "Coupon code"')?
        [{role:"textbox",name:"Coupon code",title:"Valid coupon reduces the total"}]:[]};
    });
    expect(state.status).toBe("passed");
    expect(state.actions).toEqual(["View cart","Continue to checkout","Place test order"]);
    expect(state.pending.map(c=>c.control)).toEqual(["Coupon code"]);
    expect(state.screens[0]).not.toContain("Coupon code");
    expect(state.screens).toHaveLength(4);
    await page.reload();
    const blocked=trialState();
    await runStoreTrial(page,blocked,async()=>({button:"Imaginary checkout",followups:[]}));
    expect(blocked.status).toBe("blocked");
    expect(blocked.actions).toHaveLength(0);
  } finally {await browser.close();}
},30000);
