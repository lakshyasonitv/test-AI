import { describeCheck } from "../../../../../src/apiTest/http/judge";
import type { HttpCheck, HttpRequest } from "../../../../../src/apiTest/http/schema";

/** A readable view of the actual draft, updated as its request and checks are edited. */
export function describeTextCase(title: string, request: HttpRequest, checks: HttpCheck[]): string {
  return [
    title.trim() || "Untitled test",
    "Steps",
    `1. Send a ${request.method} request to ${request.url || "(address required)"}.`,
    "Expected result",
    ...(checks.length ? checks.map((check) => `- ${describeCheck(check)}`) : ["- Add an expected result."]),
  ].join("\n");
}
