import { z } from "zod";

/**
 * HTTP_API_TESTS_ENABLED (default off): API tests for ANY website, from a typed request, a cURL command or a Postman
 * collection. Pure: the web app imports this file too, so nothing from node may enter it.
 *
 * Three rules of this format:
 *  - An expected result is a person's. Nothing is ever asserted because the API answered it today.
 *  - A secret is never stored. A request names it as {{variable}}; its value comes with each run and stays in memory.
 *  - A call that can change data goes only to a host an admin has marked as a test system.
 */
export const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_.-]{0,59})\s*\}\}/g;
export const VarName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,59}$/, "a variable's name is letters, digits, _ . and -");
/** Always there: a new code for every run. */
export const UID_VAR = "uid";

export const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];
/** By HTTP's own definition these change nothing. Every other method needs a test host. */
export const READ_METHODS: readonly Method[] = ["GET", "HEAD", "OPTIONS"];

/** Header, query or body names whose value is a secret unless it is a {{variable}}. Camel case included (authToken, userPassword). */
export const SECRET_NAME = /password|passwd|passphrase|secret(?!ar)|credential|authorization|signature|(api|access|private)[-_.\s]?key|tokens?$|(^|[-_.\s])(token|cookie|pwd|jwt|otp)s?($|[-_.\s])|^session$|session[-_.\s]?id/i;
/** A value that says itself it is not real, so a test of a refused sign-in can be stored. */
export const FAKE_SECRET = /^([A-Za-z]{1,20}\s+)?(not-a-real-value|(wrong|invalid|fake|bad|expired)([-_ ]?(password|token|key|value|secret|credentials))?\d{0,4})$/i;

/** Headers the sender sets itself. */
export const OWN_HEADERS = /^(host|content-length|transfer-encoding|connection|keep-alive|upgrade|te|trailer|expect|proxy-.*)$/i;

const HeaderName = z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/, "that is not a header name");
export const HttpHeader = z.object({ name: HeaderName, value: z.string().max(4000).regex(/^[^\r\n\0]*$/, "a header is one line") }).strict();

export const HttpRequest = z.object({
  method: z.enum(METHODS),
  /** A full http(s) address; any part may be a {{variable}}. */
  url: z.string().trim().min(1).max(4000),
  headers: z.array(HttpHeader).max(40),
  body: z.string().max(100_000).optional(),
  authMode: z.enum(["inherit", "none", "custom"]).optional(),
}).strict();
export type HttpRequest = z.infer<typeof HttpRequest>;

const Scalar = z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()]);
export type Scalar = z.infer<typeof Scalar>;
/** data.items[0].id, or ["odd.name"].x; "" is the whole answer. */
const JsonPath = z.string().max(300);

export const HttpCheck: z.ZodType<HttpCheck> = z.union([
  /** "200", "2xx", or several of either: "401,403". */
  z.object({ on: z.literal("status"), value: z.string().regex(/^[1-5](\d\d|xx)(,[1-5](\d\d|xx)){0,9}$/, "write a status like 200, 4xx or 401,403") }).strict(),
  z.object({ on: z.literal("json"), path: JsonPath, is: z.enum(["equals", "contains"]), value: Scalar }).strict(),
  z.object({ on: z.literal("json"), path: JsonPath, is: z.enum(["present", "absent", "notEmpty"]) }).strict(),
  z.object({ on: z.literal("json"), path: JsonPath, is: z.literal("type"), value: z.enum(["text", "number", "true/false", "list", "object", "null"]) }).strict(),
  z.object({ on: z.literal("json"), path: JsonPath, is: z.literal("count"), value: z.number().int().min(0) }).strict(),
  z.object({ on: z.literal("header"), name: HeaderName, value: z.string().max(500) }).strict(),
  z.object({ on: z.literal("text"), is: z.enum(["contains", "lacks"]), value: z.string().min(1).max(2000) }).strict(),
  z.object({ on: z.literal("time"), maxMs: z.number().int().min(1).max(60_000) }).strict(),
]);
export type HttpCheck =
  | { on: "status"; value: string }
  | { on: "json"; path: string; is: "equals" | "contains"; value: Scalar }
  | { on: "json"; path: string; is: "present" | "absent" | "notEmpty" }
  | { on: "json"; path: string; is: "type"; value: "text" | "number" | "true/false" | "list" | "object" | "null" }
  | { on: "json"; path: string; is: "count"; value: number }
  | { on: "header"; name: string; value: string }
  | { on: "text"; is: "contains" | "lacks"; value: string }
  | { on: "time"; maxMs: number };

export const HttpTestDraft = z.object({
  title: z.string().trim().min(1).max(200),
  request: HttpRequest,
  checks: z.array(HttpCheck).min(1, "say what is expected: at least one check").max(30),
  /** Values of the answer later tests of the same run can use as {{name}}. Tests run in the order they are listed. */
  save: z.array(z.object({ name: VarName, path: JsonPath }).strict()).max(10),
  /** person: typed or ticked. import: converted from a Postman script. convention: what HTTP APIs are expected to do (401 without a token). */
  source: z.enum(["person", "import", "convention", "ai"]),
}).strict();
export type HttpTestDraft = z.infer<typeof HttpTestDraft>;
export type HttpTest = HttpTestDraft & { id: string; approvedBy: string; approvedAt: string };

/** A secret variable is stored by name only. */
export const HttpVar = z.object({ name: VarName, secret: z.boolean(), value: z.string().max(4000).optional() }).strict();
export type HttpVar = z.infer<typeof HttpVar>;

/** One call and its answer, safe to show and store: secrets appear as their {{name}}. */
export interface HttpExchange {
  request: { method: Method; url: string; headers: { name: string; value: string }[]; body?: string };
  /** Absent when no answer came back. Body cut to MAX_SHOWN. */
  response?: { status: number; headers: { name: string; value: string }[]; body: string; bytes: number };
  ms: number;
  /** Why there is no answer, in a plain sentence. */
  error?: string;
}

export interface HttpCheckResult { text: string; ok: boolean; actual: string }
export interface HttpResult {
  testId: string;
  title: string;
  source: HttpTestDraft["source"];
  /** error: no answer, or the test could not be sent (a variable without a value). Never a pass, never "a bug". */
  status: "passed" | "failed" | "error";
  summary: string;
  exchange?: HttpExchange;
  checks: HttpCheckResult[];
  /** Names saved for later tests. */
  saved: string[];
}
export interface HttpRun {
  id: string;
  startedAt: string;
  finishedAt?: string;
  state: "running" | "done" | "stopped";
  reason?: string;
  total: number;
  results: HttpResult[];
}

/** What a project's document keeps for these tests. */
export interface HttpDoc { tests: HttpTest[]; runs: HttpRun[]; vars: HttpVar[]; writeHosts: string[]; auth?: import("./authConfig.js").StoredHttpAuth }

/** What a cURL command or a Postman file became. Secret values are here for the page's memory only and are never sent to be stored. */
export interface Imported {
  tests: HttpTestDraft[];
  vars: { name: string; secret: boolean; value: string }[];
  /** Plain sentences: what was left out and why. */
  notes: string[];
}

export const HTTP_MAX_SHOWN = 8000;
