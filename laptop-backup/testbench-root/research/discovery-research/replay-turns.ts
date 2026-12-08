/**
 * Replay analysis for the snapshot research (research only, not product code).
 * For every model turn of the given runs: rebuild the refs from the recorded tree with today's annotate(),
 * check every ref the reply names, compare any role/name the reply sends next to a ref with the ref's target,
 * and pass the reply through today's rewrite() + the action schema to see whether it is still rejected.
 * Run from the wt-disc-s1 folder:  node --import tsx <this file> <runId> [<runId> ...]
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repo = process.cwd();
const imp = (rel: string) => import(pathToFileURL(path.join(repo, rel)).href);

type Ref = { role: string; name: string; nth?: number };

/** Every {ref, role?, name?} found anywhere in a reply, plus bare "refs" arrays. */
function refsIn(x: unknown, out: { ref: string; role?: string; name?: string }[] = []) {
  if (Array.isArray(x)) { for (const v of x) refsIn(v, out); return out; }
  if (!x || typeof x !== "object") return out;
  const o = x as Record<string, unknown>;
  if (typeof o.ref === "string") out.push({ ref: o.ref, role: typeof o.role === "string" ? o.role : undefined, name: typeof o.name === "string" ? o.name : undefined });
  if (Array.isArray(o.refs)) for (const r of o.refs) if (typeof r === "string") out.push({ ref: r });
  for (const [k, v] of Object.entries(o)) if (k !== "ref" && k !== "refs") refsIn(v, out);
  return out;
}

async function main() {
const { annotate } = await imp("src/explore/page.ts");
const { rewrite } = await imp("src/explore/run.ts");
const { agentAction } = await imp("src/agent/actions.ts");
const totals = { modelTurns: 0, refsNamed: 0, refsCheckable: 0, findCalls: 0, refMissing: 0, roleNameMismatch: 0, multiAction: 0, invalidThen: 0, invalidNow: 0, inspect: 0 };
const rows: string[] = [];
for (const runId of process.argv.slice(2)) {
  const dir = path.join(repo, "runs", runId, "explore", "turns");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort((a, b) => parseInt(a) - parseInt(b));
  const turns = files.map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")));
  turns.forEach((t, i) => {
    if (t.code) return;
    totals.modelTurns++;
    const tree: string = (t.prompt.split("Current accessibility tree:\n")[1] ?? "");
    const raw = tree.split("\n").filter((l: string) => !/^A dialog is open/.test(l)).map((l: string) => l.replace(/\[e\d+\] /, "")).join("\n");
    const { refs } = annotate(raw) as { refs: Map<string, Ref> };
    const named = refsIn(t.reply);
    const notes: string[] = [];
    for (const r of named) {
      totals.refsNamed++;
      if (r.role || r.name) totals.refsCheckable++;
      const target = refs.get(r.ref);
      if (!target) { totals.refMissing++; notes.push(`ref ${r.ref} NOT in tree`); continue; }
      if ((r.role && r.role !== target.role) || (r.name && r.name !== target.name)) {
        totals.roleNameMismatch++;
        notes.push(`ref ${r.ref} is ${target.role} "${target.name}" but reply says ${r.role ?? "?"} "${r.name ?? "?"}"`);
      }
    }
    const reply = t.reply as Record<string, unknown>;
    const multi = reply?.action === "sequence" || Array.isArray(reply?.steps) || Array.isArray(reply?.refs)
      || Object.keys(reply ?? {}).filter((k) => ["check", "click", "fill", "select", "uncheck", "submit", "done", "skip", "plan"].includes(k)).length > (typeof reply?.action === "string" ? 0 : 1)
      || (typeof reply?.action !== "string" && Object.values(reply ?? {}).some((v) => Array.isArray(v) && v.length > 1));
    if (multi) totals.multiAction++;
    // Was it rejected then? The next turn's prompt carries the schema error for this reply.
    const next = turns[i + 1]?.prompt ?? "";
    const res = (next.match(/^Result of the last proposed action: (.*)$/m)?.[1] ?? "");
    const invalidThen = /Invalid discriminator|Required|Expected|ref: Invalid|must contain|A plan needs/.test(res) && turns[i + 1]?.item === t.item;
    if (invalidThen) totals.invalidThen++;
    const env = { carry: "" };
    const now = rewrite(t.reply, refs, env);
    const parsed = agentAction.safeParse(now);
    if (!parsed.success) totals.invalidNow++;
    if ((reply?.action ?? "") === "inspect") totals.inspect++;
    if ((reply?.action ?? "") === "find" || (reply && typeof reply === "object" && "find" in reply)) totals.findCalls++;
    const flag = [notes.join("; "), multi ? "MULTI" : "", invalidThen ? "INVALID-then: " + res.slice(0, 70) : "", !parsed.success ? "INVALID-now: " + parsed.error.issues.map((x: { path: (string | number)[]; message: string }) => x.path.join(".") + " " + x.message).join(", ").slice(0, 90) : ""].filter(Boolean).join(" | ");
    if (flag) rows.push(`${runId.slice(-8)} #${t.n} ${t.item}: ${JSON.stringify(t.reply).slice(0, 110)}\n    -> ${flag}`);
  });
}
console.log(rows.join("\n"));
console.log(JSON.stringify(totals, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
