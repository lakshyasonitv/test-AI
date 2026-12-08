import { actionJsonSchema } from "../wt-s4-merge/src/agent/actions.js";
const tools = ["click","fill","select","pick","check","plan","submit","upload_input","scroll","done","stop"] as any;
const s = JSON.stringify(actionJsonSchema([...tools, "ask"] as any));
console.log(s);
