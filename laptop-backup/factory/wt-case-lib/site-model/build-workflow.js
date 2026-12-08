export const meta = {
  name: 'site-model-build',
  description: 'lsfactory site-model: build and gate slices 1-12 (14 slices) in order on discovery/case-library, then G4 cross-slice and G5 acceptance',
  phases: [
    { title: 'Slice 1' }, { title: 'Slice 2' }, { title: 'Slice 3' }, { title: 'Slice 4a' }, { title: 'Slice 4b' },
    { title: 'Slice 5' }, { title: 'Slice 6a' }, { title: 'Slice 6b' }, { title: 'Slice 7' }, { title: 'Slice 8' },
    { title: 'Slice 9' }, { title: 'Slice 10' }, { title: 'Slice 11' }, { title: 'Slice 12' },
    { title: 'G4 cross-slice' }, { title: 'G5 acceptance' },
  ],
}

const WT = 'C:/Users/Lakshya Soni/Documents/testbench/wt-case-lib'
const F = WT + '/.factory/site-model'
const BASE = '344a396'
const HEAVY = new Set(['2', '4a', '5', '8', '11', '12'])
const FP = '46765c190fe6453b'

const COMMON = `
HOUSE RULES (all roles):
- Worktree: ${WT}, branch discovery/case-library. Build base: ${BASE} (fixed for every slice). Factory files are in ${F} (gitignored). Only write the report/review file you are told to write there.
- Never open, print or copy any .env file. Never run the bench with --live. \`npm run bench\` only after \`test ! -e .env\`.
- Never apply a migration, never call the real Supabase database or Storage bucket, never make a live model call. Tests stub artifactStore and Supabase.
- Never push, never merge, never switch branch. Commits: plain messages, no Co-Authored-By line, no mention of Claude or AI.
- Never edit skills/**, src/agent/** (fingerprinted; the agent fingerprint must stay ${FP}), project-brain/ or other worktrees.
- Do not start or stop servers on ports 3001 or 3002, and do not kill any node process you did not start. Another factory build (harness-r4, in wt-disc-8) runs on this machine at the same time.
- The machine is under load: while developing, run vitest files one at a time (npx vitest run <file>). Only the G1 tester runs the whole suite, once, sequentially (npx vitest run --no-file-parallelism). Run the offline bench (about 10-15 min) in the background and wait for its TOTAL/summary line.
- General behaviour only: never special-case one site or page.
- SMS code is DROPPED (Foreman decision in settings.md): no smsCode field, no TEST_SMS_CODE, no SMS UI or test. Ignore SMS lines in architecture.md, slices 10/11 and design/project-test-login.md.
- Write your output file early and update it as you go, so a stall does not lose the work.
- Dependencies: \`npm ci\` may still be finishing in the background when slice 1 starts. Before your first npm/npx command, wait until ${WT}/node_modules/.package-lock.json exists (check every 30 s, up to 20 min). Never run npm ci or npm install yourself; if it never appears, report that and stop.
`

const SLICES = [
  { n: '1', file: '1-site-model-core.md', title: 'site model core (keys, merge, revision)' },
  { n: '2', file: '2-store-and-merge-on-end.md', title: 'store the model and merge at run end' },
  { n: '3', file: '3-site-map-tab.md', title: 'Site map tab on the project page' },
  { n: '4a', file: '4a-explore-again-engine.md', title: 'Explore again: seeding engine' },
  { n: '4b', file: '4b-explore-again-start.md', title: 'Explore again: start path and button' },
  { n: '5', file: '5-explored-ir.md', title: 'explored IR: meta.source, labels, path safety, source run id' },
  { n: '6a', file: '6a-save-to-suite-server.md', title: 'suggest and save to suite: server' },
  { n: '6b', file: '6b-save-to-suite-web.md', title: 'suggest and save to suite: web' },
  { n: '7', file: '7-suite-zip.md', title: 'Download suite zip' },
  { n: '8', file: '8-stale-case-marks.md', title: 'stale case marks' },
  { n: '9', file: '9-migration-files.md', title: 'migration files (written, not applied)' },
  { n: '10', file: '10-sealed-test-login.md', title: 'sealed test login per project' },
  { n: '11', file: '11-unattended-sign-in.md', title: 'unattended sign-in without prompts' },
  { n: '12', file: '12-refused-sign-in-blocked.md', title: 'refused sign-in ends blocked' },
]

const DEV = {
  type: 'object',
  properties: {
    commit: { type: 'string', description: 'short hash of the new commit' },
    srcLines: { type: 'string', description: 'non-test +added/-removed for this commit (src, web, supabase), from git diff --numstat' },
    testLines: { type: 'string', description: 'test +added/-removed for this commit' },
    typecheck: { type: 'string', description: 'npm run typecheck (and web:typecheck if web touched) result' },
    tests: { type: 'string', description: 'each test file run and its pass/fail counts' },
    failingTests: { type: 'string', description: 'every failing test by name, or "none"' },
    fingerprint: { type: 'string', description: 'the fingerprint one-liner output and whether git diff --stat base -- skills src/agent is empty' },
    notes: { type: 'string', description: 'assumptions, skipped items, deviations (short)' },
  },
  required: ['commit', 'srcLines', 'testLines', 'typecheck', 'tests', 'failingTests', 'fingerprint', 'notes'],
}
const GATE = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['APPROVE', 'REVISE', 'REJECT'] },
    items: { type: 'array', items: { type: 'string' }, description: 'for REVISE/REJECT: numbered blocking items, each with file:line and the fix; empty for APPROVE' },
    summary: { type: 'string', description: 'at most 5 lines' },
    testCommit: { type: 'string', description: 'short hash if you (tester only) committed added tests, else empty' },
    lines: { type: 'string', description: 'tech lead only: non-test line count for the whole slice, else empty' },
  },
  required: ['verdict', 'items', 'summary', 'testCommit', 'lines'],
}

function specBlock(s) {
  return `- Slice spec: ${F}/slices/${s.file} (follow it exactly: files you may touch, interfaces, tests, Must NOT, manual checks).
- PRD: ${F}/prd.md. Architecture: ${F}/architecture.md (section 8.3 is the G1 check list; section 9 the stack rules). Designs: ${F}/design/*.md. Foreman decisions: ${F}/settings.md (last section wins). Accepted review conditions: ${F}/reviews/PL-arch-r1..r4.md, ARCH-design-r1..r2.md.`
}

async function devBuild(s, head) {
  return agent(`YOUR JOB: Developer for slice ${s.n} (${s.title}) of factory round site-model. Build it test-first with the least code that passes, as ONE commit on top of the current tip of discovery/case-library (now ${head}).
INPUTS:
${specBlock(s)}
- Earlier slices are already built on this branch (\`git log --oneline ${BASE}..HEAD\`). Reuse what they added instead of re-writing it.
${COMMON}
WHEN DONE: npm run typecheck (plus npm run web:typecheck and npm run web:build if you touched web/); run every test file the spec lists plus the "must stay green" files, one at a time; run the fingerprint one-liner from architecture.md section 8.3 (must print ${FP}) and \`git diff --stat ${BASE} -- skills src/agent\` (must be empty). Do not run the whole suite or the bench (the tester does).
Write a short report to ${F}/reports/slice-${s.n}-dev-r1.md (create the folder if missing) with the same facts as your structured output.
Return the structured result.`, { agentType: 'lsfactory:developer', model: 'sonnet', schema: DEV, label: `dev s${s.n} r1`, phase: `Slice ${s.n}`, effort: 'high' })
}

async function devRevise(s, round, head, items, reviewFiles) {
  return agent(`YOUR JOB: Developer, round ${round}, for slice ${s.n} (${s.title}) of factory round site-model. The reviewers sent the slice back. Fix exactly the items below as ONE new commit on top of the current tip of discovery/case-library (now ${head}). Do not amend.
ITEMS TO FIX:
${items.map((x, i) => `${i + 1}. ${x}`).join('\n')}
Full reviews (for file:line detail): ${reviewFiles.join(', ')}
INPUTS:
${specBlock(s)}
${COMMON}
WHEN DONE: npm run typecheck (and web checks if web touched); rerun every test file the spec lists plus any you changed, one at a time; fingerprint one-liner and the skills/src/agent diff check. Write ${F}/reports/slice-${s.n}-dev-r${round}.md. Return the structured result.`, { agentType: 'lsfactory:developer', model: 'sonnet', schema: DEV, label: `dev s${s.n} r${round}`, phase: `Slice ${s.n}`, effort: 'high' })
}

function gatePrompts(s, round, sliceBase, prevHead, head) {
  const range = `- Whole slice: \`git diff ${sliceBase} ${head}\`.${round > 1 ? ` This round's change: \`git diff ${prevHead} ${head}\`. Read your own earlier reviews of this slice in ${F}/reviews/ (files named G<gate>-${s.n}-r<round>.md) and check every item is fixed.` : ''}`
  const head1 = `slice ${s.n} (${s.title}) of factory round site-model, round ${round}`
  return {
    g1: `YOUR JOB: Gate G1 (Tester) for ${head1}. Does the slice actually work, and does every acceptance criterion it owns have a test that would fail if the behaviour broke?
INPUTS:
${range}
${specBlock(s)}
${COMMON}
CHECK: run the G1 check list in architecture.md section 8.3 yourself, with BASE=${BASE} (do not trust the author's numbers): the slice's test files and the spec's "must stay green" files one at a time, the ids-not-renumbered check, typecheck, web:typecheck and web:build if web/ was touched, the fingerprint one-liner, the skills/src/agent diff, and the migrations status line. ${HEAVY.has(s.n) ? `This is a CHECKPOINT slice: also run the full unit suite ONCE with --no-file-parallelism and the offline bench (only after \`test ! -e .env\`; expect 81/81, 0 stale, agent ${FP}); start the bench in the background first and run the suite while it runs.` : `Speed rule (Foreman, the user asked for speed): this is NOT a checkpoint slice, so SKIP the full unit suite and the offline bench. The fingerprint check plus the empty skills/src/agent diff stand in for the bench (the offline bench never runs an explore). Checkpoint slices (${[...HEAVY].join(', ')}) run both.`} Map each owned AC to a test; add missing or weak tests in test files only and commit them as one plain commit (report its hash as testCommit). Check scope: nothing from later slices, nothing outside the spec's files. Check the slice's "Manual checks for the user" list exists for its UI parts.
DO NOT edit product code (src/**, web/src/**, supabase/**).
OUTPUT: write ${F}/reviews/G1-${s.n}-r${round}.md (commands run with pass counts, AC-to-test map, tests added, failures with file:line), ending with exactly one word line: APPROVE, REVISE (then a numbered list with file:line) or REJECT. Return the structured result.`,
    g2: `YOUR JOB: Gate G2 (Tech Lead) for ${head1}. Line by line: is every line needed?
INPUTS:
${range}
${specBlock(s)}
${COMMON}
LOOK FOR: dead code; duplicated logic or helpers that re-implement something already in the repo (including what earlier slices added; architecture.md section 2 is the reuse list); fields or params nothing reads; single-use abstractions; branches for impossible cases; anything beyond the slice's ACs; tests that test implementation instead of behaviour; React: reuse of existing components and CSS per design/*.md. Each finding gets file:line and the smaller replacement. Use the ponytail-review skill if installed.
DO NOT edit any file except your review. Do not run the bench or the whole suite; you may run single test files and typecheck.
OUTPUT: write ${F}/reviews/G2-${s.n}-r${round}.md, include the slice's non-test line count (git diff --numstat ${sliceBase} ${head} -- src web/src supabase) and return it as lines, ending with exactly one word line: APPROVE, REVISE (numbered list) or REJECT. Return the structured result.`,
    g3: `YOUR JOB: Gate G3 (Security) for ${head1}. Is this slice safe?
INPUTS:
${range}
${specBlock(s)}
${COMMON}
CHECK: auth and role checks on every new or changed route (org and project scoping: a user can never read or write another org's or project's model, cases, suite zip or secrets); path traversal in Storage paths built from ids; no secret value (test login, secret input, sealed blob, key, env values, typed values) reaches logs, events, run files, the site model, the zip, API responses or the browser; write-only secret fields; sealing only through secretStore; SQL/RLS in any migration (RLS on, no grants to anon/public, service role only for the sealed column); untrusted page text from explore maps rendered safely in React (no dangerouslySetInnerHTML); no path that lets a saved case replay an earlier order. Use Trail of Bits differential-review / insecure-defaults or the built-in security review if available.
DO NOT edit any file except your review. Do not run --live or open any .env.
OUTPUT: write ${F}/reviews/G3-${s.n}-r${round}.md with each finding (file:line, severity, fix), ending with exactly one word line: APPROVE, REVISE (numbered list) or REJECT. Return the structured result.`,
  }
}

async function runGate(prompt, type, model, label, phase) {
  let r = await agent(prompt, { agentType: type, model, schema: GATE, label, phase, effort: 'low' })
  if (!r) { log(`${label} returned nothing, retrying once`); r = await agent(prompt, { agentType: type, model, schema: GATE, label: label + ' retry', phase, effort: 'low' }) }
  return r
}
async function gates(s, round, sliceBase, prevHead, head) {
  const p = gatePrompts(s, round, sliceBase, prevHead, head)
  const ph = `Slice ${s.n}`
  const [g1, g2, g3] = await parallel([
    () => runGate(p.g1, 'lsfactory:tester', 'sonnet', `G1 s${s.n} r${round}`, ph),
    () => runGate(p.g2, 'lsfactory:tech-lead', 'opus', `G2 s${s.n} r${round}`, ph),
    () => runGate(p.g3, 'lsfactory:security', 'opus', `G3 s${s.n} r${round}`, ph),
  ])
  return { g1, g2, g3 }
}
function judge(g) {
  const all = [['G1', g.g1], ['G2', g.g2], ['G3', g.g3]]
  const missing = all.filter(([, r]) => !r).map(([k]) => k)
  if (missing.length) return { state: 'stalled', missing }
  if (all.some(([, r]) => r.verdict === 'REJECT')) return { state: 'reject', items: all.filter(([, r]) => r.verdict === 'REJECT').flatMap(([k, r]) => r.items.map(x => `${k}: ${x}`)) }
  const revise = all.filter(([, r]) => r.verdict === 'REVISE')
  if (!revise.length) return { state: 'approve' }
  return { state: 'revise', items: revise.flatMap(([k, r]) => r.items.map(x => `${k}: ${x}`)), files: revise.map(([k]) => k) }
}
async function gateLoop(s, sliceBase, prevHead, head, rounds) {
  let round = 1
  while (true) {
    const g = await gates(s, round, sliceBase, prevHead, head)
    if (g.g1 && g.g1.testCommit) head = g.g1.testCommit
    const j = judge(g)
    rounds.push({ round, gates: { G1: g.g1 && g.g1.verdict, G2: g.g2 && g.g2.verdict, G3: g.g3 && g.g3.verdict }, lines: g.g2 && g.g2.lines, items: j.items || [], testCommit: g.g1 && g.g1.testCommit })
    log(`slice ${s.n} round ${round}: G1 ${g.g1 && g.g1.verdict}, G2 ${g.g2 && g.g2.verdict}, G3 ${g.g3 && g.g3.verdict}`)
    if (j.state === 'approve') return { ok: true, head }
    if (j.state !== 'revise') return { ok: false, why: j.state, items: j.items || j.missing, head }
    if (round >= 3) return { ok: false, why: 'deadlock after round 3', items: j.items, head }
    const files = j.files.map(k => `${F}/reviews/${k}-${s.n}-r${round}.md`)
    const d = await devRevise(s, round + 1, head, j.items, files)
    if (!d) return { ok: false, why: 'developer returned nothing', head }
    rounds.push({ round: round + 1, dev: d })
    prevHead = head
    head = d.commit
    round++
  }
}

const out = { slices: [] }
let head = BASE
for (const s of SLICES) {
  phase(`Slice ${s.n}`)
  const sliceBase = head
  const rounds = []
  // Slice 1 was committed (f755e7b) before the run was restarted for speed; its developer did not return. Gate it as is.
  let d = s.n === '1'
    ? { commit: 'f755e7b', srcLines: '+183/-0', testLines: '+279/-0', typecheck: 'not reported', tests: 'not reported', failingTests: 'not reported', fingerprint: 'not reported', notes: 'developer stopped after committing; gates check everything' }
    : await devBuild(s, head)
  if (!d) { log(`slice ${s.n} developer returned nothing, retrying once`); d = await devBuild(s, head) }
  if (!d) { out.slices.push({ n: s.n, result: { ok: false, why: 'developer returned nothing' } }); out.head = head; return out }
  rounds.push({ round: 1, dev: d })
  log(`slice ${s.n} built: ${d.commit} (src ${d.srcLines}, tests ${d.testLines}); failing: ${d.failingTests}`)
  const res = await gateLoop(s, sliceBase, sliceBase, d.commit, rounds)
  out.slices.push({ n: s.n, base: sliceBase, result: res, rounds })
  if (!res.ok) { log(`slice ${s.n} stopped: ${res.why}`); out.head = res.head; return out }
  head = res.head
}

phase('G4 cross-slice')
const g4 = await agent(`YOUR JOB: Gate G4 (Architect) for factory round site-model. All 14 slices are built and each passed G1-G3. Review them together as one system: \`git diff ${BASE} ${head}\` in ${WT} (branch discovery/case-library).
INPUTS: ${F}/architecture.md, ${F}/prd.md, ${F}/settings.md, ${F}/design/*.md, every review in ${F}/reviews/, the slice specs in ${F}/slices/.
LOOK FOR: duplicated logic across slices; helpers one slice added that another re-implemented; interfaces that drifted from architecture.md; routes or components that do the same job twice; the merge points with harness-r4 (architecture.md section 4) still as small as planned; anything a later slice left half-wired.
${COMMON}
DO NOT edit any product or test file, do not commit.
OUTPUT: write ${F}/reviews/G4-r1.md ending with exactly one word line: APPROVE, REVISE (numbered list, each with file:line and which slice/author role should fix it) or REJECT. Return the structured result (testCommit and lines empty).`, { agentType: 'lsfactory:architect', model: 'opus', schema: GATE, label: 'G4 cross-slice', phase: 'G4 cross-slice', effort: 'high' })
out.g4 = g4
out.head = head
if (!g4 || g4.verdict !== 'APPROVE') return out

phase('G5 acceptance')
const g5 = await agent(`YOUR JOB: Gate G5 (Product Lead final acceptance) for factory round site-model: exactly what was asked, nothing more?
INPUTS: ${F}/prd.md (AC1-AC39 and Out of scope), ${F}/settings.md, \`git diff ${BASE} ${head}\` in ${WT}, every review and report in ${F}/reviews/ and ${F}/reports/.
CHECK: each AC maps to a test (or, for UI-only parts, to a named manual check for the user from the slice specs); nothing from Out of scope was built (no scheduler, no wake workflow, no schedule table, no SMS code, no applied migration); the migration file and supabase/APPLY-site-model.md exist and list the exact files and order.
${COMMON}
DO NOT edit any file except your review. Do not run the bench.
OUTPUT: write ${F}/reviews/G5-r1.md with an AC -> proof table and the manual-check list for the user, ending with exactly one word line: APPROVE, REVISE (numbered list) or REJECT. Return the structured result (testCommit and lines empty).`, { agentType: 'lsfactory:product-lead', model: 'opus', schema: GATE, label: 'G5 acceptance', phase: 'G5 acceptance', effort: 'high' })
out.g5 = g5
return out
