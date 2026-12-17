# Plan — values that change on every run — NOT BUILT (partly exists)

**Status:** plan, 2026-12-01. Research: two subagents (codebase + vendor docs). Nothing built beyond
what already exists.

## What already exists

These run tokens are resolved at run time inside the spec (`src/text.ts:75-119`, `generator.ts`
`valueCode`):

| Token | Produces | Notes |
|---|---|---|
| `{{uid}}` | a 6-character random code | one per run |
| `{{phone}}` | `415555` + 4 digits | |
| `{{date:+N:locale}}` | today plus N days | |

- Checked: the step editor keeps `Type "ani{{uid}}@gmail.com" into textbox "Email address"`, and each
  run types a different email.
- The resolved values are written to `results.json` as the `run-tokens` annotation.

## Gaps

1. **One `{{uid}}` per run.** Two fields cannot get independent values.
2. **No generators.** There is no name, email, number, text or timestamp generator; an unknown
   `{{...}}` is typed literally.
3. **`{{phone}}` is weak.** Its last 4 digits are `Date.now()`'s last 4 digits: 10,000 values, and
   calls in the same millisecond collide.
4. **The AI is told about tokens only on Salesforce runs** (`salesforceGuidance.ts`).
5. **No way to switch to a token in the UI.** The recorder always saves literals, and the editor has
   no hint.
6. **No seed.** A failed run cannot be replayed with the same data.
7. **CSV data rows** (`dataRows.ts`) exist only at request level, not for a saved test.

## How others do it (vendor docs; see the research notes)

| Tool | Approach |
|---|---|
| Ghost Inspector | `{{timestamp}}`, `{{alphanumeric}}`, and faker-style `{{internet.email}}`; recommends `test+{{timestamp}}@domain` |
| Rainforest | `{{random.email}}` and similar; only the email is guaranteed unique |
| Momentic | inline faker calls regenerate each time; a named variable reuses one value |
| Testim | "Generate random value" into a named variable with length, prefix, suffix and scope |
| mabl, Testim, Ghost Inspector, Katalon | data tables: one run per row |
| Faker | no uniqueness guarantee; seeding repeats output only for the same call order |

## Plan (behind a new flag, default off, except step 1)

1. **Today, no build:** use `{{uid}}`, `{{phone}}` and `{{date}}` in the editor.
2. **More tokens**, in the same resolver source so spec and replay stay identical (TD-07):
   - `{{name}}`, `{{firstName}}`, `{{lastName}}`;
   - `{{email}}`, as `qa+<unique>@<domain>`, with the domain set per project;
   - `{{number:min-max}}`, `{{text:N}}`, `{{timestamp}}`;
   - named instances `{{uid:a}}` / `{{name:cust}}`: one value per name per run, so a later check
     reuses it;
   - `{{phone}}` with real random digits.
   - Unknown tokens are refused by the step parser instead of being typed literally.
3. **Seed:**
   - each run logs a seed;
   - "Run again with the same data" replays with it;
   - the resolved values appear in the run report (partly there).
4. **Editor and recorder:** a "change every run" button on a Type step, which suggests a token from
   the field (email / phone / name boxes).
5. **AI:** describe the tokens for every site, with a code check that the model wrote only known
   tokens (the central rule).
6. **Data table for a saved test:** CSV rows, one run per row.

## Pitfalls

- Site validation (email domain, phone format and length): the pattern must be the user's.
- A check must use the same token as the value it checks.
- Use synthetic domains, never real people's addresses.
- Healing and grounding already skip run-token values (`heal.ts`, `liveExtend.ts`); new tokens must
  join `hasRunToken`.
