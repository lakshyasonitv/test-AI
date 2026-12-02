import { runReplay } from "./src/stages/replay.js";
import { IR as IRSchema } from "./src/schema/ir.js";

const url = "https://www.saucedemo.com/";
const ir = IRSchema.parse({
  meta: { feature: "Recorded flow", title: "Add backpack", priority: "medium", sourcePrompt: "check", baseUrl: url.replace(/\/$/, "") },
  steps: [
    { id: "s1", action: "navigate", target: { url } },
    { id: "s2", action: "fill", target: { placeholder: "Username" }, value: "${env:TEST_USERNAME}" },
    { id: "s3", action: "fill", target: { placeholder: "Password" }, value: "${env:TEST_PASSWORD}" },
    { id: "s4", action: "click", target: { role: "button", name: "Login" } },
    { id: "s5", action: "click", target: { css: '[data-test="add-to-cart-sauce-labs-backpack"] >> visible=true', role: "button", name: "Add to cart" } },
    { id: "s6", action: "assert", assertion: "text_contains", value: "Remove" },
  ],
});
for (const i of [1, 2]) {
  const out = await runReplay({ runId: `0000-sauce-${process.pid}-${i}`, cases: [{ id: "c1", title: "Add backpack", ir }], label: "x", creds: { username: "standard_user", password: "secret_sauce", secret: true } });
  console.log("RESULT", i, out.results[0].status);
}
