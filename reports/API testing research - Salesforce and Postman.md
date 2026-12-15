# API testing for Testbench: Salesforce, Postman and AI tools

10 December 2026. Research only: no code was changed and no Salesforce org was called.

Four Sonnet agents did the research; the main claims were then checked against our code and, where
possible, the original documentation. Section 8 lists what is still unconfirmed.

## 1. Recommendation

Build API testing in Testbench, Salesforce first, in this order:

1. **Salesforce API tests** that use the org connection we already have.
2. **Postman import**, converting a collection's requests into our own tests. Export after that.
3. **API steps around UI tests**: create data by API, test on screen, check the result by API.
4. **Any website**, from an OpenAPI file.

Do not start by letting the AI write free-form API tests. Sending a request is easy. Knowing the **right
answer** is the hard part, and it is where AI-written API tests are weakest.

## 2. How Salesforce API testing works

A UI test opens a browser, fills the New Lead form and clicks Save. An API test sends the same data straight
to Salesforce and reads the reply. There is no page to load and no locator to break. It also does not test
the screen: page layout, buttons and screen-only rules still need UI tests.

| API | What testers use it for |
|---|---|
| REST records | Create, read, update and delete one record |
| SOQL query | Read back what was really saved, including what a flow or trigger changed |
| Composite | Several linked calls in one request |
| Describe / UI API | Read fields, types and picklist values |
| Tooling API | Read validation rules |
| Bulk API 2.0 | Load or delete many records |

### What to check beyond "200 OK"

| Check | What a correct refusal or result looks like |
|---|---|
| Validation rule | Refused with `FIELD_CUSTOM_VALIDATION_EXCEPTION` and that rule's message |
| Required field | `REQUIRED_FIELD_MISSING` |
| Duplicate rule | `DUPLICATES_DETECTED` |
| Wrong picklist value | `INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST` |
| Text too long | `STRING_TOO_LONG` |
| No permission | `INSUFFICIENT_ACCESS_OR_READONLY` |
| Flow or trigger | Save, then query the record and compare the fields it should have changed |

The codes are in Salesforce's [core data types page][sf-codes].

**A trap:** a Composite request answers HTTP 200 even when the calls inside it failed
([Salesforce docs][sf-composite]). A test that checks only the outer 200 passes when nothing was saved.

### Limits and sign-in

- A Developer Edition org allows **15,000 API calls per 24 hours**, shared by everyone using that org. A Full
  Sandbox allows 5,000,000, unless it was created from a template ([limits][sf-limits]).
- Salesforce's old SOAP `login()` call is scheduled to retire in Summer '27 ([policy][sf-eol]). Our org
  connection uses OAuth, so it does not depend on that call.
- New Connected Apps are restricted by default since Spring '26; External Client Apps are the recommended
  replacement ([Salesforce blog][sf-spring26]). This matters when a customer connects a new org.

### Correction: HTTP 420

We had read "HTTP 420" as "too many requests". That was wrong. Salesforce documents it as **no routing
information for this host** ([status codes][sf-status]). The likely cause is an org address that no longer
exists or has changed, so retrying will not help. The app should say "check or reconnect this org".

## 3. How Postman fits

Testers keep requests in a **collection**, put addresses and tokens in an **environment**, and write small
scripts (`pm.test`, `pm.expect`) to check each reply.

- **AI:** Postman's [Agent Mode][pm-agent] can create requests and write or update tests. The
  [pricing page][pm-price] gives 100 AI credits a month on Free and 400 per user on Team.
- **Salesforce collection:** it has more than 250 requests. Its [GitHub copy][pm-sf] was archived in July 2025
  and says it is not officially supported. It is useful for exploring, not a ready test suite.
- **File formats:** v2.1 is one documented JSON file. Postman v12 also has a newer v3 format made of several
  YAML files, which Newman cannot run ([migration page][pm-migrate]).

### Three ways to connect with Postman

| Option | Verdict | Why |
|---|---|---|
| Import and convert to our tests | **Do this** | One runner, one report, and we control the secrets |
| Run the collection with Newman | **No** | It runs script code from a file someone uploaded. Security researchers have [escaped Postman's script sandbox][sonar] before |
| Export our tests to Postman | **Later** | Cheap and helpful for sharing, but some of our checks will not carry over |

Rules for the import:

- Accept v2.1 JSON only, and say clearly when a file is v3.
- **Never run the scripts.** Convert the simple checks we recognise (status, a field equals a value) and list
  every script we could not convert, so nobody thinks it is covered.
- Treat every value in the file as a possible secret. One scan found [1,689 live credentials][truffle] in public
  Postman workspaces.
- For Salesforce requests, keep only the path. The host and token come from our org connection.

## 4. What other AI tools do

| Tool | How API tests are made | Note |
|---|---|---|
| [Katalon][katalon] (beta) | OpenAPI file → positive, negative, edge and security tests | Docs do not say how the expected result is chosen |
| [mabl][mabl] | API steps inside a browser test | Can seed data and check the UI against the backend. Default check is status 200 |
| [Provar][provar] | REST and SOAP steps, built by hand | Strong on Salesforce. We found no AI generation of API tests |
| [Parasoft SOAtest][parasoft] | Captures API calls while someone uses the UI | Vendor description |
| [Keploy][keploy] | Records real traffic and replays it | Compares changing values by format; masks secrets before saving |
| [Schemathesis][schema] (open source) | Generates many inputs from an OpenAPI file | Its authors report 1.4 to 4.5 times more defects than the next best tool |

**What is already common:** making tests from an OpenAPI file, and mixing UI and API steps. We would be
catching up there.

**Where we could stand out:** we found no tool confirmed to build Salesforce API tests from the org's own
validation rules and flows, run once per user role. Some vendors advertise metadata-based generation, so this
is "not found", not "nobody does it".

## 5. The main problem: what is the right answer?

If the AI calls an API, sees the reply and writes a test for that reply, today's bug becomes the expected
result. The test is green and useless. So every check should show where its expected value came from:

| Source | Trust | Example |
|---|---|---|
| The requirement, approved by a person | Highest | "A Lead without a company must be refused" |
| What the test itself sent | High | Sent "Acme", read back "Acme" |
| An org rule, approved once and saved | Good for regression | The rule's message on the approval date |
| What the API returned today | Low | Shown as "observed, not reviewed"; never counts as a pass |

**A limit to be honest about:** a test made from a validation rule proves the rule still works. It does not
prove the rule is *right*. If the rule says 10% and the business wanted 15%, the test still passes. So:

- A person approves the list of rules once, next to the requirement.
- The approved copy is saved **with the test**. If someone later switches the rule off or edits it, the test
  fails. If we re-read the rule on every run, that change would go unnoticed.

Plain required-field and text-length tests mostly test Salesforce itself, so keep those few. The valuable ones
are **flows, triggers, validation rules and permissions per role**: the parts your own team configured.

## 6. What we already have

| Already in the code | Where |
|---|---|
| Signed-in org connection with token refresh; token kept out of files | `src/server/salesforceOAuth.ts` |
| Fields, picklists, layouts and flows read from the org | `src/stages/salesforceOrgModel.ts` |
| **Validation rules with message and formula** (up to 20 formulas) | `readValidationRules`, same file |
| Check after a UI run that the saved value equals the typed value | `src/stages/salesforceOracles.ts` |
| Cleanup that deletes only what the run created | `src/stages/salesforceCleanup.ts` |
| One org connection per persona | `src/stages/salesforceFrontdoor.ts` |
| Production orgs refused by default | `src/server/salesforceOAuth.ts` |

What is missing:

- `apiPost` discards Salesforce's error code and message, so a negative test cannot tell *why* a save was
  refused. There is also no update (PATCH) call.
- There is no API test type, no Postman or OpenAPI reader, and no network capture.
- There is no protection for server-side calls to an address a user types. Salesforce is safe because the
  address comes from the connection. Any other site is not (related: TD-114).

## 7. Plan

Every phase ships behind a setting that is off by default.

### Phase 1: Salesforce API tests (start here)

A new test type with its own small format, run by our server through the org connection. It is **not** a new
step in the existing UI test format: that would touch about 19 files and risk the UI tests that work today.

1. Add an API call that returns the status, error code, message and body, plus update support.
2. Four kinds of test:
   - **Round trip:** create, read back, update, read back, delete, confirm it is gone.
   - **Validation rule:** the AI proposes data that breaks the rule. Code sends it. It passes only if Salesforce
     refuses with that rule's message.
   - **Flow result:** save a record, then check the fields the flow should set.
   - **Role access:** the same call as each persona, with the expected allow or refuse approved by a person.
3. A person sees and approves the tests before the first run.
4. Safety: sandbox, scratch and developer orgs only; every record tracked and deleted; stop when the org's
   daily calls run low.
5. Results on the Run page: what was sent, what came back, what was expected and where that came from.

**Done when**, on a developer org: all four kinds run, a rule switched off on purpose makes its test fail, and
no test records are left behind.

### Phase 2: Postman

Import v2.1 collections with the rules in section 3. Show what converted and what did not. Then export.

### Phase 3: UI and API together

Create the data by API, run the UI test on it, then check the result by API. This should also make Salesforce
UI tests faster, because setup no longer goes through the screens.

### Phase 4: any website

OpenAPI import with four checks that need no AI: no 5xx, the reply matches the schema, bad input is refused, and
a deleted item is really gone. Before this phase, build protection against calls to private addresses, and
allow only read calls unless the site is marked as a test site.

### Do not build

- Tests that save today's reply as the expected result.
- A Newman runner for uploaded collections.
- Create, update or delete calls on a production org.

### Main risks

| Risk | Answer |
|---|---|
| Tests that pass but prove nothing | Show the source of every expected value; "observed" never counts as a pass |
| Test data left in the org | Save each record id as it is created, delete at the end, report anything left |
| Secrets in saved replies | Mask before writing to `runs/`, which is open while login is off (TD-14) |
| One save triggers several rules | Match the exact rule message, not just "it was refused" |

## 8. Not confirmed

- Tricentis, Testsigma, ACCELQ and Copado API features: only search results or vendor pages were available.
- Whether the Salesforce collection inside Postman is still updated, and the Postman environment file format.
- Exact dates in the SOAP `login()` schedule before Summer '27; sources disagree.
- Schemathesis results are its authors' own measurements. Tester complaints came from a few blog posts, not a
  survey.
- Nothing here was tried on a real org. The first step of Phase 1 should confirm the error replies on one.

One thing worth watching: Salesforce can now [generate an OpenAPI file][sf-openapi] for an org's own objects. It
is a beta that Salesforce says not to build production integrations on, so Phase 1 does not use it.

[sf-codes]: https://developer.salesforce.com/docs/platform/api/guide/sforce-api-calls-concepts-core-data-objects.html
[sf-composite]: https://developer.salesforce.com/docs/platform/api-rest/guide/requests-composite.html
[sf-limits]: https://developer.salesforce.com/docs/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html
[sf-status]: https://developer.salesforce.com/docs/platform/api-rest/guide/errorcodes.html
[sf-openapi]: https://developer.salesforce.com/docs/platform/api-rest/guide/openapi-beta.html
[sf-eol]: https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/api_eol_soap.htm
[sf-spring26]: https://www.salesforce.com/blog/spring-26-release-architect-highlights/
[pm-agent]: https://learning.postman.com/docs/agent-mode/overview
[pm-price]: https://www.postman.com/pricing/
[pm-sf]: https://github.com/forcedotcom/postman-salesforce-apis
[pm-migrate]: https://learning.postman.com/docs/reference/newman-cli/migrate-to-postman-cli
[sonar]: https://www.sonarsource.com/blog/scripting-outside-the-box-api-client-security-risks-part-1/
[truffle]: https://trufflesecurity.com/blog/postman-carries-lots-of-secrets
[katalon]: https://docs.katalon.com/katalon-studio/create-test-cases/generate-api-tests-with-ai-beta
[mabl]: https://help.mabl.com/docs/api-steps
[provar]: https://documentation.provar.com/documentation/applications-testing/webservices-testing/web-services-testing/
[parasoft]: https://www.parasoft.com/products/soatest
[keploy]: https://keploy.io/noise-secret-management
[schema]: https://arxiv.org/abs/2112.10328

## 9. Other kinds of Salesforce API testing (added 10 December 2026)

Compared with what the scratch org `energy-energy-8402` really contains (read only).

| Kind | What it proves | In this org | Status |
|---|---|---|---|
| Record create / read / update / delete | Data is stored as sent | All objects | **Done** |
| Validation rules, field settings | Bad data is refused for the right reason | 7 rules on 5 objects | **Done**, except objects that need a linked record |
| Linked records (lookup) | Parent and child work together | Hiring, Contact → Account | **Done** (10 December) |
| Flow and trigger results | Automation does its job | 1 flow, 1 trigger | **Done** (10 December) |
| Approval process | Submit, approve, reject, lock | `Work_Statement_Approval` | **Done** (10 December) ([REST resource][sf-approve]) |
| Role and permission | Each user can do only what they should | 3 custom permission sets | Missing |
| Many records at once | Triggers survive up to 200 records | `ContactTrigger` | **Done** (11 December): 200 Contacts, Contact Count 200; 5 primaries in one call refused by the trigger ([one request, one API call][sf-coll]) |
| Duplicate rules | Duplicates are caught | 3 active | Missing |
| Upsert by external id | Integrations do not create doubles | Not checked | Later |
| Custom Apex REST, SOAP, Pub/Sub events | The org's own interfaces | No Apex REST class found | Not needed here |
| Bulk API 2.0 | Very large loads | – | Not needed for functional testing |

**Order:** linked records, then flow / trigger / approval results, then roles, then 200 records at once, then duplicates.

[sf-approve]: https://developer.salesforce.com/docs/platform/api-rest/guide/resources-process-approvals.html
[sf-coll]: https://developer.salesforce.com/docs/platform/api-rest/guide/resources-composite-sobjects-collections.html
[sf-bulk]: https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/apex_testing_best_practices.htm

## 10. How to build the four missing kinds (researched 11 December 2026)

Two Sonnet agents researched; every org fact below was then checked by read-only queries on `energy-energy-8402`.
Salesforce's docs site refused direct reading, so the doc claims come from search excerpts of the official pages.
Items marked *unconfirmed* must be tried once on the org before anything is built on them.

### Roles and permissions: first

**What it proves.** A user can do only what their access allows, and is refused the rest.

**Expected result, from the org (new source `org-permission`).** `UserEntityAccess` gives a user's create, read, edit
and delete on each object, and it answers for ANOTHER user, not only the connected one (checked). For "abc alex"
(Standard Platform User + `Work_Statement_User_Access`):

| Object | Create | Read | Edit | Delete |
|---|---|---|---|---|
| Work_Statement__c | yes | yes | yes | **no** |
| Client_Manager__c | **no** | yes | **no** | **no** |
| Consultant__c, Hiring__c, Position__c | **no** | **no** | **no** | **no** |
| Account, Contact | yes | yes | yes | yes |

Field access per user (`UserFieldAccess`) and record sharing per user (`UserRecordAccess`, at most 200 ids, only objects
on the Sharing Settings page) work the same way ([UserRecordAccess][sf-ura]). Org-wide defaults: Account, Contact,
Consultant, Client Manager and Work Statement are Read/Write inside the company; Hiring and Position follow their parent.

**How it runs.** Each step can name the user it runs as. Every user needs their own connection, made by that user
signing in once (there is no honest way to act as someone without their sign-in, and we will not build one). Today an
API test has one connection per run (`connect()` in `src/server/apiTestRoutes.ts`); personas already have their own
connections in browser runs (`FrontdoorSession.personas`), so the change is: several connections in one run, all of
the same org (`sameTestOrg`), with clean-up always by the admin connection.

**Pass or fail.** A refused call passes only when the access table says "no"; a refused field must also be checked by
reading the record back, because the error code for a field the user cannot edit is *unconfirmed*
(`INSUFFICIENT_ACCESS_OR_READONLY` or silently dropped).

**Needs:** a connection signed in as abc alex (the user signs in; nobody types the password for them).

### 200 records at once: second

**What it proves.** A trigger or flow still works when 200 records are saved in one call, as data loads do.

**How.** `POST /composite/sobjects` with up to 200 records and `allOrNone` ([collections][sf-coll]). HTTP 200 comes
back even when records fail, so each item's `success` is judged. Clean-up: `DELETE /composite/sobjects?ids=...`
(up to 200 ids; *unconfirmed*). One request counts as one API call (*unconfirmed*).

**In this org.** `ContactTrigger` → `EmployerContactCountSync` and `EmployerPrimaryContactSync`. Read: both query once
for all records, outside the loops, and update once, so they look bulk-safe. Test: 200 Contacts on one Account, then
`Contact_Count__c` must be 200 (expected value from the person or from the count sent).

**Needs:** a new step kind (`createMany`) and the collection call; no extra sign-in.

### Duplicate rules: third

**What it proves.** A duplicate is caught, and a save the rule allows still goes through.

**In this org (checked).** Active: `Standard_Account_Duplicate_Rule` and `Standard_Contact_Duplicate_Rule`, both
**Allow + Alert + Report**, not Block. Their matching rules are Salesforce's standard ones; their exact fields could
not be read over the API (standard matching rules are not retrievable).

**How.** Over the API, a save that matches an Alert rule is refused with `DUPLICATES_DETECTED` unless the call sends the
header `Sforce-Duplicate-Rule-Header: allowSave=true` (*unconfirmed for an Allow rule; try once*)
([header][sf-duphdr]). Test pair: the second Contact with the same name and email is refused without the header and saved
with it. `ApiSend` cannot send extra headers today; that is one small change.

**Needs:** one probe on the org (creates 2 Contacts, deleted after).

### Upsert by external id: last

**What it proves.** An integration that sends the same record twice updates it instead of making a copy.

**How.** `PATCH /sobjects/X/ExtIdField/value`: 201 creates, 200 updates, 300 when several match ([upsert][sf-upsert]).

**In this org.** No field is marked External ID on these objects. `Consultant__c.Email__c` is Unique but not an External
ID. So this needs an admin to add an External ID field first (a change to the org), or it waits for an org that has one.

### Order and size

| Kind | Work | Blocked by |
|---|---|---|
| Roles and permissions | Largest: several connections per run, a new source, a new step field | A connection as abc alex |
| 200 records | Small: one step kind, one call | Nothing |
| Duplicate rules | Small: one header, one probe | One probe on the org |
| Upsert | Small, once a field exists | An External ID field in the org |

[sf-ura]: https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_userrecordaccess.htm
[sf-duphdr]: https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api/headers_duplicaterules.htm
[sf-upsert]: https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/dome_upsert.htm
