# lsfactory - software factory plugin for Claude Code

A team of AI agents that builds your code like a factory. Senior roles judge the code from the roles below them and send it back until the extra code is gone.

```
Product Lead (Opus) → Architect (Opus) → Designer (Sonnet)
        → Developers (Sonnet) → Tester (Sonnet) → Tech Lead (Opus) → Security (Opus)
        → Architect review → Product Lead acceptance
```

## Install (once)

1. Unzip this folder somewhere permanent, e.g. `~/claude-plugins/lsfactory`.
2. Start Claude Code in any project and run:
   ```
   /plugin marketplace add ~/claude-plugins/lsfactory
   /plugin install lsfactory@lsfactory
   ```
   Choose **user scope** to have it in every project.
3. Restart Claude Code, or run `/reload-plugins`.

To try it without installing: `claude --plugin-dir ~/claude-plugins/lsfactory/plugins/lsfactory`

## Use

```
/lsfactory:build add check-out / check-in history for assets
/lsfactory:build fix SAVE10 giving 19% off autopilot
```
You can also just ask: "build this through the factory".

- By default it stops **once**, after writing the requirements, for your OK.
- Change that at any time by saying: "autopilot", "check the design with me", or "show me each review".
- It **always** asks before touching anything live: Supabase/Postgres migrations, Salesforce org deploys, Vercel deploys, git push.
- Everything it does is saved in `.factory/` in your project: requirements, design, reviews, the ledger of line counts, and the final report.

## Optional: companion skills (recommended)

The factory works without them, but each one makes a station better. Skim each skill's SKILL.md before installing it.

```
/plugin install mattpocock-skills
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
/plugin marketplace add obra/superpowers-marketplace
/plugin marketplace add trailofbits/skills
npx skills add anthropics/skills --skill frontend-design
npx skills add anthropics/skills --skill webapp-testing
npx skills add supabase/agent-skills
```
After `/plugin marketplace add obra/superpowers-marketplace`, install `superpowers`. After adding the Trail of Bits marketplace, pick static-analysis, differential-review and insecure-defaults from `/plugin menu`.

## Change it

- Role rules and models: `plugins/lsfactory/agents/*.md` (the `model:` line sets Opus or Sonnet).
- The process itself: `plugins/lsfactory/skills/build/SKILL.md`.
- After editing, bump `version` in `plugins/lsfactory/.claude-plugin/plugin.json`, then run `/plugin marketplace update lsfactory`.
