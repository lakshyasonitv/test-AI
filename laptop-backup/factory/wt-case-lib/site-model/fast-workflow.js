export const meta = {
  name: 'site-model-fast',
  description: 'site-model fast build: 3 parallel tracks (phase 1 / 2 / 3) with no per-slice gates, merge, slice 12, then one full review + fix round, G5',
  phases: [
    { title: 'Track A', detail: 'slices 3, 4a, 4b in wt-case-lib' },
    { title: 'Track B', detail: 'slices 5, 6a, 6b, 7, 8 in wt-sm-b' },
    { title: 'Track C', detail: 'slices 9, 10, 11 in wt-sm-c' },
    { title: 'Merge + slice 12' },
    { title: 'Final review' },
    { title: 'Fix' },
    { title: 'G5 acceptance' },
  ],
}

const TB = 'C:/Users/Lakshya Soni/Documents/testbench'
const F = TB + '/wt-case-lib/.factory/site-model'
const BASE = '344a396'
const FP = '46765c190fe6453b'
const A = { name: 'A', wt: TB + '/wt-case-lib', branch: 'discovery/case-library' }
const B = { name: 'B', wt: TB + '/wt-sm-b', branch: 'discovery/site-model-b' }
const C = { name: 'C', wt: TB + '/wt-sm-c', branch: 'discovery/site-model-c' }

const RULES = `
HOUSE RULES:
- Never open, print or copy any .env file. Never run the bench with --live. Never apply a migration, never call the real Supabase database or Storage bucket, never make a live model call. Tests stub artifactStore and Supabase.
- Never push, never switch branch, never rebase. Commits: plain messages, no Co-Authored-By line, no mention of Claude or AI.
- Never edit skills/**, src/agent/** (fingerprinted; the agent fingerprint must stay ${FP}), project-brain/ or .factory/ (except the report or review file you are told to write).
- node_modules in wt-sm-b and wt-sm-c is a junction to wt-case-lib/node_modules: never run npm ci or npm install, never delete node_modules.
- Three developers build in parallel in sibling worktrees (wt-case-lib, wt-sm-b, wt-sm-c). Touch only your own worktree.
- Do not start or stop servers, and do not kill any process you did not start.
- Run vitest files one at a time (npx vitest run <file>). Do not run the whole suite or the bench unless your job says so.
- General behaviour only: never special-case one site or page.
- SMS code is DROPPED: no smsCode field, no TEST_SMS_CODE, no SMS UI or test. Ignore SMS lines in architecture.md, slices 10/11 and design/project-test-login.md.
- Write your report file early and update it as you go.
`
const SPEC = `Factory files (read-only for you): PRD ${F}/prd.md, architecture ${F}/architecture.md (section 2 reuse list, section 8.3 checks, section 9 stack rules), designs ${F}/design/*.md, Foreman decisions ${F}/settings.md (last sections win), accepted review conditions ${F}/reviews/PL-arch-r1..r4.md and ARCH-design-r1..r2.md.`

const DEV = {
  type: 'object',
  properties: {
    commit: { type: 'string', description: 'short hash of your last commit' },
    srcLines: { type: 'string' }, testLines: { type: 'string' },
    checks: { type: 'string', description: 'typecheck / web checks / each test file with pass counts / fingerprint + skills-src/agent diff' },
    failingTests: { type: 'string', description: 'every failing test by name, or "none"' },
    notes: { type: 'string', description: 'assumptions, skipped items, deviations (short)' },
  },
  required: ['commit', 'srcLines', 'testLines', 'checks', 'failingTests', 'notes'],
}
const GATE = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['APPROVE', 'REVISE', 'REJECT'] },
    items: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    testCommit: { type: 'string', description: 'tester only: short hash of an added-tests commit, else empty' },
  },
  required: ['verdict', 'items', 'summary', 'testCommit'],
}

async function dev(n, file, title, T, pre) {
  const prompt = `YOUR JOB: Developer for slice ${n} (${title}) of factory round site-model, FAST MODE (the user wants it working today; there are no per-slice reviews, one full review runs at the end). Build it test-first with the least code that passes, as ONE commit on branch ${T.branch} in worktree ${T.wt}.
${pre ? 'FIRST: ' + pre + '\n' : ''}INPUTS: slice spec ${F}/slices/${file} (follow it: files you may touch, interfaces, tests, Must NOT, manual checks). ${SPEC}
The slice's "After slice X" ordering is already satisfied by the track plan; earlier slices on your branch are in \`git log --oneline ${BASE}..HEAD\`. Reuse what they added.
${RULES}
WHEN DONE: npm run typecheck (plus npm run web:typecheck and npm run web:build if you touched web/); run every test file the spec lists plus its "must stay green" files, one at a time; run the fingerprint one-liner from architecture.md section 8.3 (must print ${FP}) and \`git diff --stat ${BASE} -- skills src/agent\` (must be empty). Fix anything red before committing.
Write ${F}/reports/fast-slice-${n}.md with the same facts as your structured output. Return the structured result.`
  let d = await agent(prompt, { agentType: 'lsfactory:developer', model: 'sonnet', schema: DEV, label: `dev s${n} (${T.name})`, phase: `Track ${T.name}`, effort: 'high' })
  if (!d) { log(`slice ${n} developer returned nothing, retrying once`); d = await agent(prompt, { agentType: 'lsfactory:developer', model: 'sonnet', schema: DEV, label: `dev s${n} (${T.name}) retry`, phase: `Track ${T.name}`, effort: 'high' }) }
  if (d) log(`slice ${n} (${T.name}) built: ${d.commit} src ${d.srcLines} tests ${d.testLines}; failing: ${d.failingTests}`)
  return d
}

let a3done, b5done
const a3 = new Promise(r => { a3done = r })
const b5 = new Promise(r => { b5done = r })
const out = { tracks: {} }

const trackA = async () => {
  const r = []
  const d3 = await dev('3', '3-site-map-tab.md', 'Site map tab on the project page', A)
  r.push(d3); a3done(d3)
  if (!d3) return r
  r.push(await dev('4a', '4a-explore-again-engine.md', 'Explore again: seeding engine', A))
  if (!r[r.length - 1]) return r
  r.push(await dev('4b', '4b-explore-again-start.md', 'Explore again: start path and button', A))
  return r
}
const trackB = async () => {
  const r = []
  const d5 = await dev('5', '5-explored-ir.md', 'explored IR: meta.source, labels, path safety, source run id', B)
  r.push(d5); b5done(d5)
  if (!d5) return r
  const s3 = await a3
  if (!s3) { log('track B stops: slice 3 failed'); return r }
  const merge3 = `in ${B.wt} run \`git merge --no-edit ${A.branch}\` to bring in slice 3 (Site map tab) from track A. If there are conflicts, resolve them keeping both sides' intent, run npm run typecheck, and commit the merge. Then build the slice.`
  for (const [n, f, t, pre] of [
    ['6a', '6a-save-to-suite-server.md', 'suggest and save to suite: server', merge3],
    ['6b', '6b-save-to-suite-web.md', 'suggest and save to suite: web', null],
    ['7', '7-suite-zip.md', 'Download suite zip', null],
    ['8', '8-stale-case-marks.md', 'stale case marks', null],
  ]) {
    const d = await dev(n, f, t, B, pre)
    r.push(d)
    if (!d) return r
  }
  return r
}
const trackC = async () => {
  const r = []
  for (const [n, f, t] of [['9', '9-migration-files.md', 'migration files (written, not applied)'], ['10', '10-sealed-test-login.md', 'sealed test login per project']]) {
    const d = await dev(n, f, t, C)
    r.push(d)
    if (!d) return r
  }
  const s5 = await b5
  if (!s5) { log('track C stops: slice 5 failed'); return r }
  r.push(await dev('11', '11-unattended-sign-in.md', 'unattended sign-in without prompts', C,
    `in ${C.wt} run \`git merge --no-edit ${s5.commit}\` (slice 5 from track B: meta.source in the IR schema). If there are conflicts, resolve them keeping both sides' intent, run npm run typecheck, and commit the merge. Then build the slice.`))
  return r
}

const [ra, rb, rc] = await parallel([trackA, trackB, trackC])
out.tracks = { A: ra, B: rb, C: rc }
const okTrack = (r, len) => r && r.length === len && r.every(Boolean)
if (!okTrack(ra, 3) || !okTrack(rb, 5) || !okTrack(rc, 3)) { log('a track did not finish; stopping before merge'); return out }

phase('Merge + slice 12')
const merged = await agent(`YOUR JOB: Developer, merge step of factory round site-model (fast mode). In worktree ${A.wt} (branch ${A.branch}), merge the two parallel tracks: \`git merge --no-edit ${B.branch}\` then \`git merge --no-edit ${C.branch}\`.
Resolve every conflict by keeping both sides' intent (most conflicts will be in src/server/index.ts routes, web/src/pages/suite/SuitePage.tsx and web/src/pages/case/CasePage.tsx, where each track added its own piece). Commit each merge.
${SPEC}
${RULES}
THEN CHECK: npm run typecheck, npm run web:typecheck, npm run web:build; run every test file named in architecture.md section 8.2 one at a time, plus tests/exploreMap.test.ts; fingerprint one-liner (${FP}) and empty \`git diff --stat ${BASE} -- skills src/agent\`. Fix any red caused by the merge in a separate plain commit.
Write ${F}/reports/fast-merge.md. Return the structured result (commit = the tip after the merges and fixes).`, { agentType: 'lsfactory:developer', model: 'sonnet', schema: DEV, label: 'merge tracks', phase: 'Merge + slice 12', effort: 'high' })
out.merge = merged
if (!merged) return out
const d12 = await dev('12', '12-refused-sign-in-blocked.md', 'refused sign-in ends blocked', { ...A, name: 'A' })
out.s12 = d12
if (!d12) return out
let head = d12.commit

phase('Final review')
const range = (h) => `the whole feature: \`git diff ${BASE} ${h}\` in ${A.wt} (branch ${A.branch}); 14 slices built in fast mode with no per-slice reviews`
function reviews(h, round, prior) {
  const again = round > 1 ? ` This is re-check round ${round}: check that every item in your round ${round - 1} review (${F}/reviews/FINAL-<gate>-r${round - 1}.md) is fixed, and only raise new items for clear bugs.` : ''
  return {
    g1: `YOUR JOB: Gate G1 (Tester), final review of ${range(h)}.${again}
${SPEC} Slice specs: ${F}/slices/*.md.
${RULES}
CHECK (all of it, yourself): the G1 check list in architecture.md section 8.3 with BASE=${BASE}: every test file from section 8.2 one at a time, the ids-not-renumbered check, the FULL unit suite once (npx vitest run --no-file-parallelism), npm run typecheck, npm run web:typecheck, npm run web:build, the offline bench (only after \`test ! -e .env\`: 81/81, 0 stale, agent ${FP}; start it in the background first and run the suite while it runs), the fingerprint one-liner, the skills/src/agent diff, and \`git status --porcelain -- supabase/migrations\`. Map every AC1-AC39 to a test (or to a named manual check for UI-only parts). Add missing or weak tests in test files only and commit them as one plain commit (testCommit).
DO NOT edit product code (src/**, web/src/**, supabase/**).
OUTPUT: write ${F}/reviews/FINAL-G1-r${round}.md first, then refine; end with one word line APPROVE, REVISE (numbered, file:line, fix) or REJECT. Return the structured result.`,
    g2: `YOUR JOB: Gate G2 (Tech Lead), final review of ${range(h)}.${again}
${SPEC}
${RULES}
LOOK FOR: duplicated logic (especially between the three parallel tracks and the merge), helpers re-implemented instead of reused (architecture.md section 2), dead code, unused fields or params, single-use abstractions, impossible-case branches, scope beyond the PRD, tests of implementation instead of behaviour, React components not reused per the designs. Only blocking items in the numbered list; put nits in a separate "Nits (not blocking)" section.
DO NOT edit files except your review; do not run the bench or the whole suite.
OUTPUT: write ${F}/reviews/FINAL-G2-r${round}.md first, then refine; end with APPROVE, REVISE or REJECT. Return the structured result (testCommit empty).`,
    g3: `YOUR JOB: Gate G3 (Security), final review of ${range(h)}.${again}
${SPEC}
${RULES}
CHECK: auth and role checks and org/project scoping on every new or changed route (model, suggestions, save to suite, suite zip, test secrets, unattended replay); path traversal in Storage keys; no secret value (test login, secret inputs, sealed blob, key, env values) in logs, events, run files, the site model, the zip, API responses or the browser; write-only secret fields; sealing only via secretStore; migration SQL: RLS on, no grants to anon/public, sealed column service-role only; untrusted page text rendered safely (no dangerouslySetInnerHTML); no path that replays an earlier order; unattended runs never prompt or wait. Only blocking items in the numbered list.
DO NOT edit files except your review. Never open .env.
OUTPUT: write ${F}/reviews/FINAL-G3-r${round}.md first, then refine; end with APPROVE, REVISE or REJECT. Return the structured result (testCommit empty).`,
    g4: `YOUR JOB: Gate G4 (Architect), cross-slice review of ${range(h)}.${again}
${SPEC} Slice specs: ${F}/slices/*.md.
${RULES}
LOOK FOR: the three tracks fitting as one system after the merge; interfaces drifted from architecture.md; duplicated routes or components; half-wired pieces; the harness-r4 merge points (architecture.md section 4) still as small as planned (one thin call in src/explore/run.ts). Only blocking items in the numbered list.
DO NOT edit files except your review.
OUTPUT: write ${F}/reviews/FINAL-G4-r${round}.md first, then refine; end with APPROVE, REVISE or REJECT. Return the structured result (testCommit empty).`,
  }
}
async function gate(prompt, type, model, effort, label) {
  let r = await agent(prompt, { agentType: type, model, schema: GATE, label, phase: 'Final review', effort })
  if (!r) r = await agent(prompt, { agentType: type, model, schema: GATE, label: label + ' retry', phase: 'Final review', effort })
  return r
}
out.rounds = []
let round = 1
let need = ['g1', 'g2', 'g3', 'g4']
while (true) {
  const p = reviews(head, round)
  const spec = { g1: ['lsfactory:tester', 'sonnet', 'low'], g2: ['lsfactory:tech-lead', 'opus', 'low'], g3: ['lsfactory:security', 'opus', 'low'], g4: ['lsfactory:architect', 'opus', 'high'] }
  const res = await parallel(need.map(k => () => gate(p[k], spec[k][0], spec[k][1], spec[k][2], `FINAL ${k.toUpperCase()} r${round}`).then(v => [k, v])))
  const got = Object.fromEntries(res.filter(Boolean))
  if (got.g1 && got.g1.testCommit) head = got.g1.testCommit
  out.rounds.push({ round, verdicts: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v && v.verdict])) })
  log(`final review round ${round}: ` + Object.entries(got).map(([k, v]) => `${k} ${v && v.verdict}`).join(', '))
  const missing = need.filter(k => !got[k])
  const revise = Object.entries(got).filter(([, v]) => v && v.verdict !== 'APPROVE')
  if (missing.length) { out.stalled = missing; break }
  if (!revise.length) { out.approved = true; break }
  if (revise.some(([, v]) => v.verdict === 'REJECT')) { out.rejected = revise; break }
  if (round >= 3) { out.deadlock = revise.map(([k, v]) => ({ k, items: v.items })); break }
  const items = revise.flatMap(([k, v]) => v.items.map(x => `${k.toUpperCase()}: ${x}`))
  phase('Fix')
  const fix = await agent(`YOUR JOB: Developer, fix round ${round + 1} of factory round site-model (fast mode). Fix exactly these review items as plain commits on ${A.branch} in ${A.wt} (current tip ${head}). Do not amend.
ITEMS:
${items.map((x, i) => `${i + 1}. ${x}`).join('\n')}
Full reviews: ${revise.map(([k]) => `${F}/reviews/FINAL-${k.toUpperCase()}-r${round}.md`).join(', ')}
${SPEC}
${RULES}
WHEN DONE: npm run typecheck, web:typecheck and web:build; rerun every test file you touched or that covers a changed file, one at a time; fingerprint one-liner and the skills/src/agent diff. Write ${F}/reports/fast-fix-r${round + 1}.md. Return the structured result.`, { agentType: 'lsfactory:developer', model: 'sonnet', schema: DEV, label: `fix r${round + 1}`, phase: 'Fix', effort: 'high' })
  if (!fix) { out.fixFailed = true; break }
  head = fix.commit
  need = revise.map(([k]) => k)
  if (!need.includes('g1')) need.unshift('g1')
  round++
}
out.head = head
if (!out.approved) return out

phase('G5 acceptance')
out.g5 = await agent(`YOUR JOB: Gate G5 (Product Lead final acceptance) for factory round site-model: exactly what was asked, nothing more?
INPUTS: ${F}/prd.md (AC1-AC39, Out of scope), ${F}/settings.md, \`git diff ${BASE} ${head}\` in ${A.wt}, the final reviews ${F}/reviews/FINAL-*.md and reports in ${F}/reports/.
CHECK: each AC maps to a test or, for UI-only parts, to a named manual check; nothing from Out of scope was built (no scheduler, no wake workflow, no schedule table, no SMS code, no applied migration); supabase/APPLY-site-model.md lists the exact files and order.
${RULES}
OUTPUT: write ${F}/reviews/G5-r1.md with an AC -> proof table and the manual-check list for the user (short, numbered, in the order a person would click through), ending with APPROVE, REVISE (numbered) or REJECT. Return the structured result (testCommit empty).`, { agentType: 'lsfactory:product-lead', model: 'opus', schema: GATE, label: 'G5 acceptance', phase: 'G5 acceptance', effort: 'high' })
return out
