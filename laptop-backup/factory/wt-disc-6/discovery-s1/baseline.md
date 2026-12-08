# Discovery Sprint 1: baseline of today's discovery on Greenleaf

- Run on 2026-12-04, on `discovery/sprint1` at `e47bee8`, with no source changes.
- Engine: `discoverSiteHybrid`, plus `exploreButtons` in the explorer mode.
- Entry address: `http://greenleaf.localhost:<port>`. This passes the loopback guard; Chromium sends it to the fixture on 127.0.0.1.
- The fixture's test login was passed as `creds` in every mode.
- Model: the Azure model from `../test-AI/.env`, used only to label concepts on each page.
- Script: `.factory/discovery-s1/baseline.ts <mode>`. Run it from the repo root:
  `node --env-file=../test-AI/.env --import tsx .factory/discovery-s1/baseline.ts <mode>`

## Score against `src/bench/sites/greenleaf/expected-map.json`

| Mode | Sign-in | Screens | Transitions | Duplicates | Unsupported | Nested `/p/orange-1kg` | Menu-only `/account/orders` | Same-URL wizard | Time |
|---|---|---|---|---|---|---|---|---|---|
| **default** (entry `/`, 5 pages) | no-gate (credentials unused) | 5/13 | 0/18 | 0 | 0 | missed: reached a product page (`/p/apple-1kg`), not via citrus | missed | missed (`/checkout` bounced to `/login`) | 14 s |
| **wide** (entry `/`, `MAX_DISCOVERY_PAGES=30`) | no-gate | 6/13 | 0/18 | **24** (dairy ×21, product ×5) | 0 | **reached** | missed | missed | 235 s |
| **explorer** (default + `exploreButtons`) | no-gate | 5/13 | 0/18 | 0 | 0 | missed | missed | missed | 43 s |
| **login** (entry `/login`, 5 pages) | authenticated | 5/13 | 0/18 | 0 | 0 | missed (out of budget) | missed | 1 of 4 steps; the other three merged into it | 33 s |

How it was scored (in `baseline.ts`, function `classify`):
- An entry is matched to an expected screen by its path.
- `/c/dairy?page=N` counts as a dairy trap entry, and `/account/orders/<id>` as an orders trap entry.
- Any `/p/<slug>` counts as the "product" screen, because every product page uses one template. A second product page is therefore a duplicate.
- `/checkout` can stand only for its first step, `checkout-cart`.
- Duplicates are the entries beyond the first for each expected screen.
- A transition counts only when the output records the action itself. The AppModel records none. The explorer's `new-page` clicks would count, and there were none.

## What the runs show (each confirmed in the output files)

1. **Discovery never signs in from the home page.**
   - Every mode reports `auth: no-gate`, even with credentials supplied.
   - Greenleaf's home page has no password box and no link or button whose whole text is "Sign in". The one-hop login search (`hybridDiscovery.ts:1579`) therefore finds nothing.
   - The Cart link (`/checkout`) bounces to `/login?next=%2Fcheckout`, which is modelled as an anonymous page.
   - Only the `login` mode, which starts at `/login`, signs in (`auth.loginUrl=/login`).
2. **Nested pages: the budget is the problem, not a missing interaction.**
   - With 5 pages, breadth-first order spends the budget on home, fruits, dairy, the login bounce and the first home product, `/p/apple-1kg`.
   - With 30 pages, `/c/fruits/citrus` and `/p/orange-1kg` are reached.
   - In the same run, **20 of the 30 entries are `/c/dairy?page=1..20`**. The crawl keeps the query string and never groups pages by template. Products add 4 more duplicates.
   - The budget is used up before any `/account/*` page could appear.
3. **The menu-only `/account/orders` is missed in every mode.**
   - The menu items (`Orders` and `Addresses`, role `menuitem`) are in the home page's elements, because the static parse includes hidden markup. They have no href, and `internalUrls` contains no `/account` URL.
   - The click probe ran only on pages whose links were all already visited (the login page, product pages, a dairy page). Every route it found was already visited.
   - The explorer clicked `Account` (allowed by `aria-haspopup`) on 4 pages. Each time it saw **no change**: the open menu did not change the screen fingerprint (title and labels), so it was judged the same screen.
   - The explorer skipped the menu items: `menuitem Orders` and `menuitem Addresses` are "not on the allow list", and their `button` duplicates are "not uniquely locatable".
   - Explorer totals: 5 clicks, 62 skipped, 0 new pages (`explorer/explorer.json`).
4. **The same-URL wizard collapses into one page.**
   - Signed in, `/checkout` is one page with 77 elements. It holds every step's controls at once: the coupon field, both Continue buttons, the delivery slot's `Next month`, the recipient fields (named by their ids, `recipient` and `recipient-phone`), the `card` radio, `card-number` and `Place order`.
   - The output has no steps, no order between them and no transitions.
5. **Tabs and the dialog flatten the same way.** `/p/orange-1kg` (wide mode) carries all three tab panels and the "Check delivery PIN" dialog as elements of one page. Nothing records which click reveals them.
6. **Transitions are 0/18 in every mode.** No output of today's discovery records "the action that reached a screen".

## Run outputs (kept, not committed)

Everything is under `.factory/discovery-s1/baseline-runs/`:
- `<mode>/02-appmodel.json`: the full AppModel. It is redacted (`secret:true` credentials).
- `<mode>/score.json`: the scores above, the auth status, and the classification of every entry.
- `explorer/explorer.json`: every click and skip, with the reason.
- `<mode>.log`: the console log from discovery. The `.env` was never printed.
- `<mode>/runs/_cache/…`: the disk caches of this run. They stay inside the folder because each mode runs from its own folder. Delete them freely.

The default mode was run twice, because the first run used an earlier scoring rule. Only the second run's files are kept.

## What this means for the Sprint 1 plan

- The baseline confirms the research trace's predictions in `research-trace.md`, with one correction: the explorer sees **no change** when it opens the account menu, not a new screen.
- The first slice is still **open the menu, then click the item that navigates**. It gives the first transition (0 → 1+) and the first `orders` and `addresses` screens.
- Two problems that are not interactions also show up and need their own work:
  - signing in when the entry page has no sign-in control (the gate is found only behind a redirect);
  - grouping repeated pages by template (pagination ate 20 of 30 pages).
