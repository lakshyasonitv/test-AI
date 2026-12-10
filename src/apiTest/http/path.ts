/**
 * Reads data.items[0].id, ["odd.name"].x, $.a or "" (the whole answer). Own properties only: "__proto__", "constructor" and the like
 * are never looked up, and an array only answers to an index. Pure.
 */
type Tok = { key: string } | { index: number };

function parse(path: string): Tok[] | string {
  let p = path.trim();
  if (p === "") return [];
  if (p[0] === "$" && (p.length === 1 || p[1] === "." || p[1] === "[")) {
    p = p.slice(1);
    if (p[0] === ".") { p = p.slice(1); if (p === "" || p[0] === "." || p[0] === "[") return "nothing follows the dot"; }
  }
  const toks: Tok[] = [];
  let i = 0;
  const n = p.length;
  while (i < n) {
    if (p[i] === "[") {
      i++;
      if (p[i] === '"' || p[i] === "'") {
        const q = p[i++];
        let k = "";
        for (;;) {
          if (i >= n) return "a quote is not closed";
          if (p[i] === "\\" && i + 1 < n) { k += p[i + 1]; i += 2; continue; }
          if (p[i] === q) { i++; break; }
          k += p[i++];
        }
        if (p[i] !== "]") return "a bracket is not closed";
        i++;
        toks.push({ key: k });
      } else {
        let d = "";
        while (i < n && p[i] >= "0" && p[i] <= "9") d += p[i++];
        if (!d || d.length > 15 || p[i] !== "]") return "a bracket holds neither a number nor a quoted name";
        i++;
        toks.push({ index: Number(d) });
      }
    } else {
      let k = "";
      while (i < n && p[i] !== "." && p[i] !== "[") k += p[i++];
      if (!k) return "a name is empty";
      toks.push({ key: k });
    }
    if (i < n) {
      if (p[i] === ".") { i++; if (i >= n || p[i] === "." || p[i] === "[") return "a name is empty"; }
      else if (p[i] !== "[") return "unexpected character";
    }
  }
  return toks;
}

export function readPath(value: unknown, path: string): { found: boolean; value?: unknown; problem?: string } {
  const toks = parse(path);
  if (typeof toks === "string") return { found: false, problem: `The path "${path.slice(0, 60)}" cannot be read: ${toks}.` };
  let cur: unknown = value;
  for (const t of toks) {
    if ("index" in t) {
      if (!Array.isArray(cur) || t.index >= cur.length) return { found: false };
      cur = cur[t.index];
    } else {
      if (cur === null || typeof cur !== "object" || Array.isArray(cur)) return { found: false };
      const d = Object.getOwnPropertyDescriptor(cur, t.key);
      if (!d || !("value" in d)) return { found: false };
      cur = d.value;
    }
  }
  return { found: true, value: cur };
}

/** The name of the last step ("data.access_token" gives "access_token"; an index or the whole answer gives ""). */
export function lastKey(path: string): string {
  const toks = parse(path);
  if (typeof toks === "string" || !toks.length) return "";
  const t = toks[toks.length - 1];
  return "key" in t ? t.key : "";
}
