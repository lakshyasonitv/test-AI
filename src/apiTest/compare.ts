import type { FieldValue } from "./schema.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const instant = (s: string): number => {
  let t = s.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(t)) t += "Z";
  return Date.parse(t);
};
const text = (s: string) => s.replace(/\r\n?/g, "\n").trim();

/** Equal by value, not by spelling. */
export function sameValue(expected: FieldValue, actual: unknown): boolean {
  if (expected === null) return actual === null || actual === undefined || actual === "";
  if (actual === null || actual === undefined) return expected === "";
  if (typeof expected === "boolean") return actual === expected;
  if (typeof expected === "number") {
    if (typeof actual === "number") return actual === expected;
    return typeof actual === "string" && actual.trim() !== "" && Number(actual) === expected;
  }
  if (typeof actual === "number") return String(actual) === expected.trim();
  if (typeof actual !== "string") return false;
  if (DATE.test(expected.trim()) || DATE.test(actual.trim())) return expected.trim() === actual.trim();
  if (DATETIME.test(expected.trim()) && DATETIME.test(actual.trim())) {
    const a = instant(expected), b = instant(actual);
    return !Number.isNaN(a) && a === b;
  }
  return text(expected) === text(actual);
}
