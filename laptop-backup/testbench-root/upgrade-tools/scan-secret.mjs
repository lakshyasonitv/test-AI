// Byte-level scan for the SauceDemo password (read from .env; never printed) across whole trees.
// Usage: node --env-file=<repo>/.env scan-secret.mjs <root> [<root> ...]
// Skips: .git directories (zlib-compressed objects, a plain scan cannot see inside) and any file named
// .env (where the credential lives by design). Every other file, any size up to 200 MB, is read.
import { readdirSync, statSync, openSync, readSync, closeSync } from "node:fs";
import path from "node:path";

const needle = Buffer.from(process.env.SAUCE_PASSWORD ?? "", "utf8");
if (needle.length < 4) { console.error("SAUCE_PASSWORD not set"); process.exit(2); }

let files = 0, bytes = 0, skippedEnv = 0;
const hits = [];
const CHUNK = 8 * 1024 * 1024;

function scanFile(f, size) {
  const fd = openSync(f, "r");
  try {
    const buf = Buffer.alloc(Math.min(CHUNK, size) + needle.length);
    let pos = 0, carry = 0;
    while (pos < size) {
      const n = readSync(fd, buf, carry, Math.min(CHUNK, size - pos), pos);
      if (n <= 0) break;
      if (buf.subarray(0, carry + n).indexOf(needle) >= 0) return true;
      // keep the tail so a match across chunk boundaries is not missed
      const keep = Math.min(needle.length - 1, carry + n);
      buf.copy(buf, 0, carry + n - keep, carry + n);
      carry = keep;
      pos += n;
    }
    return false;
  } finally { closeSync(fd); }
}

function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue; // the worktree's node_modules junction is scanned via the real one
    if (e.isDirectory()) { if (e.name === ".git") continue; walk(p); continue; }
    if (e.name === ".env") { skippedEnv++; continue; }
    let st; try { st = statSync(p); } catch { continue; }
    if (st.size > 200 * 1024 * 1024) continue;
    files++; bytes += st.size;
    try { if (scanFile(p, st.size)) hits.push(p); } catch { /* unreadable: skip */ }
  }
}

for (const root of process.argv.slice(2)) walk(root);
console.log(`scanned ${files} files, ${(bytes / 1048576).toFixed(0)} MB; .env files skipped: ${skippedEnv}`);
console.log(`files containing the password: ${hits.length}`);
for (const h of hits) console.log("  " + h);
