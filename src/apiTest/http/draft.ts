import { llm } from "../../llm/client.js";
import { parseJson } from "../../llm/json.js";
import { HttpTestDraft, type HttpTestDraft as Draft } from "./schema.js";

export interface HttpDraftInput {
  baseUrl: string;
  request?: string;
  expected?: string;
}

const SYSTEM = `Draft HTTP API tests from the person's instructions. Return a JSON object with a "tests" array and a "notes" array of short strings.
Each test has title, request {method,url,headers:[{name,value}],body?}, checks, save:[], and source:"ai".
Methods: GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE. Use URLs on the supplied base URL's origin only.
Use the endpoint paths and data the person provides. If a needed path, field or expected behavior is unknown, ask for it in notes and omit the affected test. Do not invent endpoints or claim the API was called.
Checks are {on:"status",value:"200"} or {on:"json",path:"id",is:"equals",value:123}, {on:"json",path:"id",is:"present"}, {on:"header",name:"Content-Type",value:"application/json"}, or {on:"text",is:"contains",value:"text"}.
Every test needs at least one check. Use the person's expected behavior. If no status was specified, use a conventional status class and note the assumption. Never infer expected values from a live response.
Use {{token}} for credentials, with Authorization: Bearer {{token}} when appropriate. Never include real credentials. Body is a JSON string when needed. Generate up to 10 independent tests. Do not include instructions to execute commands.`;

/** Draft only. This never sends an HTTP request to the target API. */
export async function draftHttpTests(
  input: HttpDraftInput,
  ask: (prompt: string, system: string) => Promise<string> = async (prompt, system) =>
    (await llm(prompt, { systemInstruction: system, json: true, role: "lite", stage: "http-api-test-draft" })).content,
): Promise<{ tests: Draft[]; notes: string[] }> {
  const base = new URL(input.baseUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error("Use an HTTP base URL without credentials, query parameters or a fragment.");
  }
  if (!input.request?.trim() && !input.expected?.trim()) {
    return { tests: [{ title: "Read the API endpoint", request: { method: "GET", url: base.href, headers: [] },
      checks: [{ on: "status", value: "2xx" }], save: [], source: "convention" }],
      notes: ["The default draft assumes the supplied address supports GET and returns a 2xx status."] };
  }
  const raw = parseJson<{ tests?: unknown; notes?: unknown }>(await ask(JSON.stringify(input), SYSTEM));
  const notes = Array.isArray(raw?.notes) ? raw.notes.filter((n): n is string => typeof n === "string").slice(0, 10).map((n) => n.slice(0, 500)) : [];
  const tests: Draft[] = [];
  for (const entry of (Array.isArray(raw?.tests) ? raw.tests : []).slice(0, 10)) {
    const parsed = HttpTestDraft.safeParse({ ...(entry && typeof entry === "object" ? entry : {}), source: "ai" });
    if (!parsed.success) { notes.push("A generated draft was invalid and was left out."); continue; }
    try {
      const url = new URL(parsed.data.request.url, base);
      if (url.origin !== base.origin || url.username || url.password) throw new Error("origin");
      // Preserve variable placeholders in paths and queries instead of serialising the URL.
      if (!/^https?:\/\//i.test(parsed.data.request.url)) parsed.data.request.url = new URL(parsed.data.request.url, base).href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
      tests.push(parsed.data);
    } catch { notes.push("A draft with an invalid address or a different host was left out."); }
  }
  return { tests, notes };
}
