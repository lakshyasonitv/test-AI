# Discovery Sprint 1: fixture sites (ground truth first)

Two invented local sites. Neither copies a real brand. Both are served by one local Node server, in the same way `serveFixtures()` in src/bench/pages.ts serves its pages (127.0.0.1, random port), so tests and the bench can start them.

## Site A, "Greenleaf Grocer": development fixture
Realistic small grocery store. Plain HTML/CSS/JS only, with no framework and no external network.
- **Sign-in:** /login with email and password. Test credentials live in the fixture source, never real ones. A cookie session is set and logout clears it. /account/* and checkout without a session redirect to /login?next=...
- **Header:** logo, a search box (GET /search?q=), a Categories nav, a cart badge, and an account menu button that opens a dropdown (aria-expanded) with "Orders", "Addresses" and "Sign out".
- **Nested pages:** /c/fruits → /c/fruits/citrus → /p/orange-1kg (product page with qty stepper + Add to cart). Also a second category, /c/dairy, with 2 products.
- **Menu-only destination:** /account/orders is reachable ONLY through the account dropdown. No plain link anywhere, and it is not in a sitemap.
- **Tabs:** the product page has Description / Reviews / Delivery tabs (role=tablist) at the same URL.
- **Dialog:** the "Delivery" tab has a "Check PIN" button that opens a modal with a PIN field. A known PIN shows "Delivers tomorrow"; any other PIN shows an inline error.
- **Same-URL wizard:** /checkout is a 4-step Cart → Delivery → Payment → Confirmation flow at ONE URL (JS swaps the step, no hash change).
  - Delivery has address fields. A "Deliver to a different person?" checkbox reveals Recipient name + phone, which is the conditional field. Required fields show visible validation messages on Continue.
  - Cart has a coupon field. A valid code from the fixture source gives 10% off and shows the new total; any other code shows "Invalid code".
  - Payment offers "Cash on delivery" and "Test card". Test card needs a card number field; only the documented sandbox number succeeds. Without it, Confirmation cannot be reached.
  - Place order shows "Order #GL-<n> confirmed". The order is stored in memory and appears in /account/orders.
- **Loop traps:** /c/dairy?page=1..20 pagination, where each page is the same template. /account/orders/<id> detail pages are equivalent records. A date picker on Delivery ("Delivery slot") has next-month arrows that go on forever.

## Site B, "Northwind Library Services": HELD-OUT site
Built once by the same developer and then NOT tuned during the sprint: no selectors or prompts made for it. It has a different structure and vocabulary but the same kinds of difficult paths:
- sign-in;
- a nested catalogue (/catalogue/science/physics/<book>);
- a menu-only "My loans" page behind a profile menu;
- a same-URL 3-step "Reserve a room" wizard: room → time slot → confirm, where the confirm step needs a library card number. A conditional "Accessibility needs" checkbox reveals a textarea.
- a "Renew" dialog.

## Ground truth
Each site ships `expected-map.json`, written BEFORE any discovery run. It lists:
- `screens`: id, route, `sameUrlStep` (the wizard step name, if any), whether sign-in is needed, and the key controls;
- `transitions`: from, to, and the action ("click link Citrus", "open menu Account → Orders", "Continue on Delivery");
- `blockedBranches`: Confirmation, which needs a test card;
- `traps`: pagination, the date arrows and order details, which must not each produce many map entries.

Scoring compares found against expected:
- screens found / expected, and transitions found / expected;
- duplicate entries, i.e. several map entries for one expected screen;
- unsupported entries, i.e. map entries that match no expected screen and are not a trap instance.
