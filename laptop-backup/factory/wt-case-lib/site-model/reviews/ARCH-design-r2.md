# ARCH review of UI designs, round 2

Scope: only the five REVISE items from `ARCH-design-r1.md`, plus interface match with `architecture.md`.

## Items from round 1

1. Secret input on case page: done. `project-test-login.md:12`, `:36`, section 7 (`:175`) add the same one-line input next to the Run button at `CasePage.tsx:431`, same copy and clear rule. Matches architecture.md:312.
2. Picker chips: done. `save-to-suite.md:36` and `:93` remove "Saved", "Stale screen" and the refetch; "Map changed" is gone (listed as removed at `:216`). The picker draws only `{ revision, suggestions }`.
3. Download: done. `save-to-suite.md:156`, `:162-170` use the plain `<a href="/api/suites/:id/download" download>`, disabled when empty, no blob fetch or extra states. Matches architecture.md:262 and :292.
4. Role gating: done. `save-to-suite.md:130`, `:137` say viewers see no card; the read-only list and "Ask a tester to save cases." are removed. (The "Ask a tester to explore this site." line in `site-map-tab.md:102` is the empty map state, a different thing, and is fine.)
5. `save` prop: done. `save-to-suite.md:19` uses `save?: { projectId, login }` with no `projectName`, as architecture.md:291.

## Interface match

- `secretInput?: string` on the suite case row and `meta.source.secretInput` read on the case page match architecture.md:267, :283, :312.
- Attended `secretInputs` post matches the `POST /api/replay` row (architecture.md:307).
- No new drift found.

APPROVE
