# Survey — test-AI-recorder-agent (branch prototype/recorder-browser-worker)

- **Stack:** Node ≥20, TypeScript (ESM, tsx), Express server (src/server/index.ts), React 18 + Vite UI in web/ (served at /app/), classic UI in public/app.js. Playwright 1.49 drives browsers. Zod for schemas. LLM: Azure OpenAI (gpt-5-mini) via src/llm/client.ts. Supabase for storage (migrations in supabase/migrations, applied only with the user's yes).
- **Tests:** vitest (`npx vitest run`, ~3700 tests, ~276 files; several real-Chromium tests time out under load and pass alone: lookupLive, multiScreenWizard, selectOnTextbox, specRoutes). `npx tsc --noEmit`, `npm run web:typecheck`, `npm run web:build`. Bench: `npm run bench` (offline cassettes, src/bench/, on agent/sprint3-scorecard, not merged).
- **Read first:** CLAUDE.md (central rule: structural checks over text regexes on model output; route/event shapes only gain optional fields; no LLM in generator/executor), DECISIONS.md, TECH_DEBT.md, project-brain/sprints.md.
- **Agent code (the area for this sprint):**
  - src/agent/loop.ts — runAgentTask: snapshot → model turn → zod action → guards → act; settlePage; plan-first; ask/needs_input; pause/handback.
  - src/agent/actions.ts — action union (click, fill, select, check, upload, navigate, pick, search, ask, done, submit…).
  - src/agent/guards.ts — unsafeName, submitRefusal/guardClick, NoProgress, FailureTracker, screenSignals, StuckError, skip-link refusal.
  - src/agent/checks.ts — success-check vocabulary, validation, evaluation (bounded wait), mapping to saved assertions; proof rule (a check must go false→true across the agent's own click/submit; navigate resets proof).
  - src/agent/skills/general.ts — general skill (finishDone, track(), siteError(), waitForChecks, ask "Is this the result you expected?").
  - src/agent/skills/fillForm.ts, uploadFile.ts, customDropdown.ts (role-less pick), identity.ts (unique addresses), secrets.ts (password watch).
  - src/agent/purchaseGuard.ts (on fix/purchase-guard) — order/pay stop + per-project Test site switch.
  - skills/*/SKILL.md — prompt text per skill.
  - src/server/recorderSessions.ts — run state, recordTrialEvent, save as test, replayGaps. Garvit owns the Record tab capture paths (onClick/beginTyping/captureTyped) — avoid.
  - web/src/pages/agentic/* — AgentStartForm, AgentRunView (three columns), ChecksCard.
- **Existing helpers to reuse:** settlePage, screenSignals/NoProgress, siteError, waitForChecks, checks→assertions mapping, identity.ts, purchaseGuard, the ask/needs_input flow, fixtures pattern in tests/generalAgent.test.ts, agentWall.test.ts, reviewFixes.test.ts.
- **Stack profiles:** React (web/), Python/AI-style LLM rules (model output untrusted; prompts in skills/*/SKILL.md; eval = scorecard/bench), Supabase only if storage is needed (migrations not applied without yes).
- **Input design:** .factory/design-input.md (Opus diagnosis of the sabjimitra run and proposed changes A–D).
