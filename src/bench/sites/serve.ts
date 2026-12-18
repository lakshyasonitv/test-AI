import { serveSite, sites, type SiteName } from "./index.js";
import { GREENLEAF_LOGIN } from "./greenleaf/server.js";
import { NORTHWIND_LOGIN } from "./northwind/server.js";

const name = process.argv[2] as SiteName;
if (!(name in sites)) {
  console.error(`usage: node --import tsx src/bench/sites/serve.ts <${Object.keys(sites).join("|")}>`);
  process.exit(1);
}
const { base } = await serveSite(name);
const login = name === "greenleaf" ? GREENLEAF_LOGIN : NORTHWIND_LOGIN;
console.log(`${name} running at ${base}/`);
console.log(`test login: ${login.user} / ${login.password}`);
console.log("Ctrl+C to stop");
