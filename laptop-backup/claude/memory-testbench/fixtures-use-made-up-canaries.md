---
name: fixtures-use-made-up-canaries
description: "test fixtures, docs and examples use made-up canaries only, never a real or a site's public demo credential"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d35f3a7c-a879-4732-bd58-dc7c4d409701
  modified: 2026-10-20T04:56:34.264Z
---

Test fixtures, docs, comments, commit messages and examples use MADE-UP canary values only (e.g. `zqcanarypw`),
never a real credential and never a site's public demo credential (SauceDemo's demo password is the user's
SAUCE_PASSWORD).

**Why:** 2026-10-20 a full byte scan found the SauceDemo demo password inside example words I had written into
credentials.ts, a test, TECH_DEBT and docs (commits c4b00ae / 7ac3cb6, already pushed). The user ruled: replace
them, do NOT rewrite pushed history, record "public demo credential in history, accepted" under TD-156, and
"test fixtures and docs use made-up canaries only, never a real or demo credential".

**How to apply:** when writing any example of a credential (substring bugs, redaction tests, docs), invent a
canary. Never type a credential literal in a shell command either (search with a script that reads .env and
prints only counts/file names). See [[shell-collapses-backslashes]].
