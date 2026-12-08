---
name: salesforce-work-is-general-purpose
description: "test-AI's Salesforce support must work on any Salesforce-built site (Lightning orgs and Experience Cloud), never tailored to the real-estate EOI test site."
metadata:
  node_type: memory
  type: project
  originSessionId: 41f03f1c-8d69-49a2-a00d-36425e5879e7
  modified: 2026-10-15T17:11:39.631Z
---

Everything in test-AI's Salesforce mode must be general-purpose for every Salesforce-developed site: internal Lightning orgs and public Experience Cloud sites alike. The real-estate sandbox (EOI form, "Select for EOI", "Self Use" and so on) is only the test site.

**Why:** the user said so on 2026-10-15, partway through the screen-map handoff. The product is a Salesforce testing tool, not a script for one site.

**How to apply:**
- Use structure (roles, dialogs, screens, Lightning's generated-id shapes), never names from the test site, in `src/` logic or prompts.
- Test-site names may appear only in comments citing a run, and in test fixtures.
- When a fix is shaped by one site's behaviour, ask whether another Salesforce site would behave the same.
- Gate behaviour on `currentRunTargetApp() === "salesforce"`.

Related: [[work-on-shadowdom-test-locally]].
