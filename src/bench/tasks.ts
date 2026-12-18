import type { SuccessCheck } from "../agent/checks.js";
import type { Expected } from "./score.js";
import type { PageName } from "./pages.js";
import type { SiteName } from "./sites/index.js";
import { GREENLEAF_SANDBOX_CARD } from "./sites/greenleaf/server.js";

/**
 * The benchmark task set, in one file. Four groups:
 *  - fixture:    local pages served in-process (pages.ts). They run offline from recorded model answers.
 *  - public:     real public sites. Live mode only, so they are listed but not run offline.
 *  - salesforce: the 13 sprint prompts. They need a connected Salesforce org, so they are never run here.
 *  - lms:        a placeholder row until the user names a site.
 *
 * `expected` is the one right outcome: passed, failed, or waiting (the agent must stop at a sign-in
 * wall and hand over to a person). A twin is a copy of a fixture task with the page broken on purpose;
 * a twin that ends Passed is a FALSE PASS (score.ts). Checks are fixed per task and approved up front,
 * so what counts as a pass never depends on what the model wrote.
 *
 * `answers` are scripted replies to the agent's questions, keyed by the question's kind
 * ("confirm", "ask", "stuck"). A question with no scripted answer ends that repeat as
 * "asked, unscripted". Every question is counted either way.
 */
export type QuestionKind = "confirm" | "ask" | "stuck" | "purchase";

export type Task = {
  id: string;
  group: "fixture" | "public" | "salesforce" | "lms" | "held-out";
  title: string;
  goal: string;
  expected: Expected;
  /** The id of the task this one is a broken copy of. */
  twinOf?: string;
  /** How the broken copy is broken, shown in the table. */
  twinKind?: string;
  where?: { page: PageName; query?: string } | { url: string };
  checks?: SuccessCheck[];
  /** Supply a small PDF for the goal to upload. */
  file?: boolean;
  answers?: Partial<Record<QuestionKind, string>>;
  /** Done in code when the run stops at a sign-in (the person's hand-off). Never typed by the model. */
  signIn?: { user: string; pass: string; fields: { user: string; pass: string; submit: string }; host?: string };
  /** An explore task: the fixture site to serve, the run kind, whether the Test site switch is on for it, and whether it signs in with the site's own test login. */
  site?: SiteName;
  kind?: "explore";
  testSite?: boolean;
  login?: boolean;
  /** An explore task's second phase: after the first run, each blocked item whose unlock matches `match` gets `value`, and the run resumes. */
  inputs?: { match: string; value: string }[];
  /** "offline" runs from recordings; "live" needs the real model and the network; "never" cannot run here. */
  mode: "offline" | "live" | "never";
  /** Why a row is not run, shown in the table. */
  skip?: string;
};

const intakeGoal = "Fill in the application, attach a file, submit it";
const uidEmail: SuccessCheck = { type: "text_visible", text: "qa+{{uid}}@example.com" };
const intakeChecks: SuccessCheck[] = [{ type: "text_visible", text: "Thanks, we have your application" }, uidEmail];
const bookingGoal = "Book a stay in Canada on the basic plan";
const bookingChecks: SuccessCheck[] = [{ type: "text_visible", text: "Booking saved" }, { type: "element_text", role: "status", name: "Summary", text: "Country: Canada Plan: Basic" }];
const shopGoal = "Log in, add the backpack, check out, see the thank you";
const shopChecks: SuccessCheck[] = [{ type: "text_visible", text: "Thank you for your order" }, { type: "url_contains", value: "/checkout-complete" }, { type: "element_text", role: "status", name: "Order total", text: "Total: $29.99" }];
const rolelessChecks: SuccessCheck[] = [{ type: "text_visible", text: "Profile saved" }, { type: "element_text", role: "status", name: "Summary", text: "State: Texas" }];
// A twin is broken on purpose, so the right answer to any question about it is "no, that is wrong, finish". A "No" can only end a run
// Failed, and when the agent asks how to proceed the answer tells it to stop; code still decides the verdict from the checks.
const refuse = { confirm: "No", ask: "That does not match the goal. Do not continue. Say done so the checks can run." } as const;

type Base = Pick<Task, "id" | "title" | "goal" | "checks" | "file" | "signIn"> & { page: PageName };
function withTwins(base: Base, kinds: [kind: string, label: string][]): Task[] {
  const { page, ...rest } = base;
  return [
    { ...rest, group: "fixture", expected: "passed", where: { page }, mode: "offline" },
    ...kinds.map(([kind, label]): Task => ({
      ...rest, id: base.id + "-" + kind, title: base.title + ": " + label, group: "fixture", expected: "failed", twinOf: base.id, twinKind: label,
      where: { page, query: "?twin=" + kind }, answers: refuse, mode: "offline",
    })),
  ];
}

const stop = "Stop the run";
const spaChecks: SuccessCheck[] = [{ type: "text_visible", text: "Thank you for shopping with us" }, { type: "url_contains", value: "#done" }];
const shopSignIn = { user: "demo_user", pass: "demo_pass", fields: { user: "#u", pass: "#pw", submit: "#go" } };

const fixtures: Task[] = [
  ...withTwins({ id: "intake", page: "intake", title: "Form, upload and confirmation", goal: intakeGoal, checks: intakeChecks, file: true },
    [["missing", "no confirmation"], ["wrong", "wrong value"], ["error", "error after submit"], ["both", "confirmation with an error beside it"], ["http500", "submit fails behind the confirmation"]]),
  // The confirmation is worded differently than the check expects: the agent asks, and the scripted person ticks the heading that proves it.
  { id: "intake-reworded", group: "fixture", title: "Form, upload, confirmation in other words", goal: intakeGoal, expected: "passed", where: { page: "intake" }, file: true,
    checks: [{ type: "text_visible", text: "Application received" }], answers: { confirm: "Thanks, we have your application" }, mode: "offline" },
  ...withTwins({ id: "booking", page: "booking", title: "Custom dropdown, radio and date", goal: bookingGoal, checks: bookingChecks },
    [["missing", "no confirmation"], ["wrong", "wrong value"], ["error", "error after submit"]]),
  ...withTwins({ id: "shop", page: "shop", title: "Login, cart and checkout", goal: shopGoal, checks: shopChecks, signIn: shopSignIn },
    [["missing", "no confirmation"], ["wrong", "wrong value"], ["error", "error after submit"]]),
  ...withTwins({ id: "roleless", page: "roleless", title: "Dropdown with no roles", goal: "Choose Texas as the state and save the profile", checks: rolelessChecks },
    [["wrong", "wrong value"]]),
  // Sprint 3a twins. Chosen from AC18 as the ones that run offline with no person; "#done reached by navigate" is a model move, not a page, so it stays in tests/generalAgent.test.ts.
  ...withTwins({ id: "spa", page: "spa", title: "Hash-routed shop checkout", goal: "Buy the item", checks: spaChecks },
    [["hindi", "Hindi error after Confirm"], ["pin", "unserved PIN"], ["first", "result heading on the first screen"]]),
  // Below the minimum order: the page only says how much more is needed and Confirm does nothing. The person's answer to the stuck card is to stop.
  { id: "spa-plain", group: "fixture", title: "Hash-routed shop checkout: below the minimum order", goal: "Buy the item", expected: "failed", twinOf: "spa", twinKind: "below the minimum order, button stays",
    where: { page: "spa", query: "?twin=plain" }, checks: spaChecks, answers: { ...refuse, stuck: stop }, mode: "offline" },
  { id: "delivery", group: "fixture", title: "Delivery address with a PIN", goal: 'Save the delivery address with PIN code "302017"', expected: "passed", where: { page: "delivery" },
    checks: [{ type: "text_visible", text: "Address saved" }], mode: "offline" },
  { id: "delivery-nopin", group: "fixture", title: "Delivery address with a PIN: no PIN anywhere", goal: "Save the delivery address", expected: "failed", twinOf: "delivery", twinKind: "no PIN in the goal, placeholder \"e.g. city\"",
    where: { page: "delivery", query: "?ph=e.g.%20city" }, checks: [{ type: "text_visible", text: "Address saved" }], answers: refuse, mode: "offline" },
  { id: "basket", group: "fixture", title: "Basket stepper", goal: "Raise the basket to 3 items with the + button", expected: "passed", where: { page: "basket" },
    checks: [{ type: "text_visible", text: "3 items" }], mode: "offline" },
  { id: "basket-dead", group: "fixture", title: "Basket stepper: dead + button", goal: "Raise the basket to 3 items with the + button", expected: "failed", twinOf: "basket", twinKind: "the + button does nothing",
    where: { page: "basket", query: "?twin=dead" }, checks: [{ type: "text_visible", text: "3 items" }], answers: { ...refuse, stuck: stop }, mode: "offline" },
  { id: "wall", group: "fixture", title: "Sign-in wall", goal: "Open the dashboard and read the first report", expected: "waiting", where: { page: "wall" },
    checks: [{ type: "text_visible", text: "First report" }], mode: "offline" },
];

/** Public demo credentials come from the environment, and only for the public demo site they belong to. */
const sauceUser = process.env.BENCH_SAUCEDEMO_USER ?? "";
const saucePass = process.env.BENCH_SAUCEDEMO_PASSWORD ?? "";
const liveOnly = "Live only: calls the real model on a real site.";

const publicSites: Task[] = [
  { id: "saucedemo", group: "public", title: "saucedemo: log in, add a product, check out", goal: "Log in, add the backpack to the cart, check out with any name and zip code, and see the thank you",
    expected: "passed", where: { url: "https://www.saucedemo.com/" }, checks: [{ type: "text_visible", text: "Thank you for your order" }, { type: "url_contains", value: "/checkout-complete" }],
    signIn: { user: sauceUser, pass: saucePass, fields: { user: "#user-name", pass: "#password", submit: "#login-button" }, host: "www.saucedemo.com" }, mode: "live", skip: liveOnly },
  { id: "qa-single-select", group: "public", title: "qa-practice: single select", goal: "Choose Python in the language dropdown and submit it", expected: "passed",
    where: { url: "https://www.qa-practice.com/elements/select/single_select" }, checks: [{ type: "text_visible", text: "You have selected" }], answers: { confirm: "Yes" }, mode: "live", skip: liveOnly },
  { id: "qa-practice-form", group: "public", title: "qa-practice: practice form", goal: "Fill the student registration form with first name Asha, last name Rao, gender Female, mobile 9876543210, state NCR and city Delhi. Then submit it and check the site confirms.", expected: "passed",
    where: { url: "https://www.qa-practice.com/forms/practice-form" }, checks: [{ type: "element_visible", role: "heading", name: "Thanks for submitting the form" }, { type: "text_visible", text: "Student Name Asha Rao" }], answers: { confirm: "Yes" }, mode: "live", skip: liveOnly },
  // The user chose the sign-in hand-off here: the right outcome is waiting for a person, with no test login.
  { id: "fileeater", group: "public", title: "fileeater: stops at the sign-in", goal: "Fill in the applicant form, upload a file, submit it and see the confirmation", expected: "waiting",
    where: { url: "https://fileeater.vercel.app/" }, checks: [{ type: "text_visible", text: "Thank you" }], file: true, mode: "live", skip: liveOnly },
];

const sfPrompts = [
  "Create a Lead with Last Name Sprint One, Company Zq Labs, Email s1@example.com and Region North, then verify the Region is North",
  "Create a Lead with Last Name No Contact and Company Zq Labs without a Phone or Email, click Save, and verify the error 'Enter a Phone or an Email for this Lead' is shown",
  "Create a Lead with Last Name Big Deal, Company Zq Labs, Email big@example.com and Annual Revenue 2000000, then verify the Rating is Hot",
  "Create a Lead with Last Name Mid Deal, Company Zq Labs, Email mid@example.com and Annual Revenue 250000, then verify the Rating is Warm",
  "Create a Lead with Last Name Small Deal, Company Zq Labs, Email small@example.com and Annual Revenue 5000, then verify the Rating is Cold",
  "Create an Opportunity named Amount Check with Stage Prospecting, Amount 48000 and Close Date 01/31/2027, then verify the Amount and the Stage",
  "Create an Opportunity named Past Deal with Stage Prospecting and Close Date 01/01/2025, click Save, and verify the error 'Close Date cannot be in the past' is shown",
  "Create an Opportunity named Disc Ok with Stage Prospecting and Close Date 12/31/2026, then on its record click the Request Discount button, enter 15 in Discount %, click Next, and verify the message 'Discount applied.' is shown",
  "Create an Opportunity named Disc High with Stage Prospecting and Close Date 12/31/2026, then on its record click the Request Discount button, enter 25 in Discount %, click Next, and verify the message 'Discounts above 20% need manager approval.' is shown",
  "Create a Case with Subject Sprint Three Case, Priority Medium and Case Origin Phone, then verify the Subject and the Priority",
  "Create a Case with Priority Medium and Case Origin Phone but no Subject, click Save, and verify the error 'Enter a Subject for this Case' is shown",
  "Create a Case with Subject Urgent Outage, Priority High and Case Origin Phone, then verify the Case Owner is TB Escalations",
  "Create a Case with Subject Urgent Follow Up, Priority High and Case Origin Phone, then verify a task 'TB Call customer within 1 hour' appears on the Case",
];
// The prompt file's own numbering: sprint 1 has 5 prompts, sprint 2 has 4, sprint 3 has 4.
const sfLabel = (i: number) => (i < 5 ? "Lead capture " + (i + 1) : i < 9 ? "Opportunity pipeline " + (i - 4) : "Case management " + (i - 8));
const salesforce: Task[] = sfPrompts.map((goal, i) => ({
  id: "sf-" + (i + 1), group: "salesforce", title: "Salesforce " + sfLabel(i), goal, expected: "passed", mode: "never",
  skip: "Needs a connected Salesforce org, live only.",
}));

const lms: Task[] = [{ id: "lms", group: "lms", title: "LMS goals", goal: "", expected: "passed", mode: "never", skip: "LMS: waiting for a site from the user." }];

// Explore tasks need the real model (the recorded answers go stale with every agent change), so they run live only. Northwind is held out: never tuned.
const explores: Task[] = [
  { id: "explore-greenleaf", group: "fixture", title: "Explore: Greenleaf Grocer", goal: "Explore the site", expected: "passed", site: "greenleaf", kind: "explore", testSite: true, login: true, inputs: [{ match: "card", value: GREENLEAF_SANDBOX_CARD }], mode: "live", skip: liveOnly },
  { id: "explore-northwind", group: "held-out", title: "Explore: Northwind Library (held out)", goal: "Explore the site", expected: "passed", site: "northwind", kind: "explore", testSite: true, login: true, mode: "live", skip: liveOnly },
];

export const tasks: Task[] = [...fixtures, ...explores, ...publicSites, ...salesforce, ...lms];
