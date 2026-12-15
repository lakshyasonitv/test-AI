import type { HttpCheck, HttpCheckResult } from "./schema.js";
import { readPath } from "./path.js";

export interface HttpAnswer {
  status: number;
  headers: { name: string; value: string }[];
  body: string;
  ms: number;
  /** Only the first part of the answer was read. */
  cut?: boolean;
}

const short = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const show = (v: unknown): string => {
  try { return short(JSON.stringify(v) ?? String(v)); } catch { return "(unreadable)"; }
};
const typeName = (v: unknown): "text" | "number" | "true/false" | "list" | "object" | "null" =>
  v === null ? "null" : Array.isArray(v) ? "list" : typeof v === "string" ? "text" : typeof v === "number" ? "number" : typeof v === "boolean" ? "true/false" : "object";
const where = (path: string) => (path === "" ? "The answer" : path);
const NOT_THERE = "(not in the answer)";
const NOT_JSON = "the answer is not JSON";

/** "401,403" / "2xx" against a status. */
export function statusMatches(value: string, status: number): boolean {
  return value.split(",").some((p) => {
    const t = p.trim();
    return t.endsWith("xx") ? Math.floor(status / 100) === Number(t[0]) : Number(t) === status;
  });
}

const orList = (value: string) => {
  const p = value.split(",").map((s) => s.trim());
  return p.length === 1 ? p[0] : `${p.slice(0, -1).join(", ")} or ${p[p.length - 1]}`;
};

/** A plain sentence for a check. */
export function describeCheck(c: HttpCheck): string {
  switch (c.on) {
    case "status": return `Status is ${orList(c.value)}`;
    case "time": return `The answer comes within ${c.maxMs} ms`;
    case "header": return c.value === "" ? `Header ${c.name} is there` : `Header ${c.name} contains "${c.value}"`;
    case "text": return c.is === "contains" ? `The answer text contains "${c.value}"` : `The answer text does not contain "${c.value}"`;
    case "json": {
      const p = where(c.path);
      switch (c.is) {
        case "equals": return `${p} equals ${JSON.stringify(c.value)}`;
        case "contains": return `${p} contains ${JSON.stringify(c.value)}`;
        case "present": return `${p} is there`;
        case "absent": return `${p} is absent`;
        case "notEmpty": return `${p} is not empty`;
        case "type": return c.value === "true/false" ? `${p} is true or false` : `${p} is ${c.value}`;
        case "count": return `${p} has ${c.value} ${c.value === 1 ? "item" : "items"}`;
      }
    }
  }
}

/** True when nothing but the status and the time is checked: the answer's content is not looked at. */
export function onlyStatus(checks: HttpCheck[]): boolean {
  return checks.every((c) => c.on === "status" || c.on === "time");
}

export function judge(checks: HttpCheck[], answer: HttpAnswer): HttpCheckResult[] {
  let parsed: { ok: boolean; value?: unknown } | undefined;
  const json = () => {
    if (!parsed) {
      const t = answer.body.replace(/^\uFEFF/, "").trim();
      try { parsed = t ? { ok: true, value: JSON.parse(t) } : { ok: false }; } catch { parsed = { ok: false }; }
    }
    return parsed;
  };
  return checks.map((c): HttpCheckResult => {
    const text = describeCheck(c);
    try {
      return { text, ...one(c, answer, json) };
    } catch {
      return { text, ok: false, actual: "(this check could not be carried out)" };
    }
  });
}

function one(c: HttpCheck, a: HttpAnswer, json: () => { ok: boolean; value?: unknown }): { ok: boolean; actual: string } {
  switch (c.on) {
    case "status": return { ok: statusMatches(c.value, a.status), actual: String(a.status) };
    case "time": return { ok: a.ms <= c.maxMs, actual: `${Math.round(a.ms)} ms` };
    case "header": {
      const want = c.name.toLowerCase();
      const vals = a.headers.filter((h) => h.name.toLowerCase() === want).map((h) => h.value);
      if (!vals.length) return { ok: false, actual: "(no such header)" };
      const needle = c.value.toLowerCase();
      return { ok: vals.some((v) => v.toLowerCase().includes(needle)), actual: short(vals.join(", ")) };
    }
    case "text": {
      const has = a.body.includes(c.value);
      // "Does not contain" must not pass because there was nothing, or not everything, to look at.
      if (!has && c.is === "lacks" && a.cut) return { ok: false, actual: "only the first part of this long answer was read" };
      return { ok: c.is === "contains" ? has : !has && a.body !== "", actual: short(a.body) || "(empty answer)" };
    }
    case "json": {
      const j = json();
      if (!j.ok) return { ok: false, actual: NOT_JSON };
      const r = readPath(j.value, c.path);
      if (r.problem) return { ok: false, actual: short(r.problem) };
      if (c.is === "absent") return r.found ? { ok: false, actual: show(r.value) } : { ok: true, actual: NOT_THERE };
      if (!r.found) return { ok: false, actual: NOT_THERE };
      const v = r.value;
      switch (c.is) {
        case "present": return { ok: true, actual: show(v) };
        case "equals": return { ok: typeof v === typeof c.value && v === c.value, actual: show(v) };
        case "contains": {
          if (typeof v === "string") return { ok: typeof c.value === "string" && c.value !== "" && v.includes(c.value), actual: show(v) };
          if (Array.isArray(v)) return { ok: v.some((x) => x === c.value && typeof x === typeof c.value), actual: show(v) };
          return { ok: false, actual: `${show(v)} (a ${typeName(v)} cannot contain anything)` };
        }
        case "notEmpty": {
          const ok = typeof v === "string" ? v.trim().length > 0 : Array.isArray(v) ? v.length > 0
            : v !== null && typeof v === "object" ? Object.keys(v).length > 0 : typeof v === "number" || typeof v === "boolean";
          return { ok, actual: show(v) };
        }
        case "type": return { ok: typeName(v) === c.value, actual: typeName(v) };
        case "count": return Array.isArray(v) ? { ok: v.length === c.value, actual: `${v.length} ${v.length === 1 ? "item" : "items"}` } : { ok: false, actual: `not a list (it is ${typeName(v)})` };
      }
    }
  }
}
