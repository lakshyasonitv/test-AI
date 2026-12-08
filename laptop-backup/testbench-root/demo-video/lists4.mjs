// Per-scene frame lists for the store demo (kept footage only, waits cut), as ffmpeg concat files.
//   node lists4.mjs  ->  edit4/<scene>.txt  (+ prints each scene's footage length)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

export const SCENES = [["s1-write", "store-take"], ["s2-cases", "store-take"], ["s3-results", "store-take"], ["s4-save", "store-take"], ["s5-suite", "suite"]];
const FRAMES = { "store-take": "store", suite: "suite" };

export function ranges(rec, scene) {
  const m = rec.marks;
  const s = m.find((x) => x.type === "scene-start" && x.name === scene).t;
  const e = m.find((x) => x.type === "scene-end" && x.name === scene && x.t >= s).t;
  const out = [];
  let from = s;
  for (let i = 0; i < m.length; i++) {
    if (m[i].type !== "cut-start" || m[i].t < s || m[i].t >= e) continue;
    const back = m.slice(i + 1).find((x) => x.type === "cut-end");
    if (m[i].t - from > 0.2) out.push([from, m[i].t]);
    from = back ? back.t : e;
  }
  if (e - from > 0.2) out.push([from, e]);
  return out;
}

if (process.argv[1]?.endsWith("lists4.mjs")) {
  mkdirSync("edit4", { recursive: true });
  for (const [scene, clip] of SCENES) {
    const rec = JSON.parse(readFileSync(`clips4/${clip}.json`, "utf8"));
    const dir = path.resolve(`clips4/${FRAMES[clip]}-frames`).replace(/\\/g, "/");
    const F = rec.frames, lines = [];
    let total = 0;
    for (const [a, b] of ranges(rec, scene)) {
      const inside = F.filter((f) => f.t > a && f.t < b);
      const before = [...F].reverse().find((f) => f.t <= a);
      const seq = [...(before ? [{ ...before, t: a }] : []), ...inside];
      for (let i = 0; i < seq.length; i++) {
        const d = Math.max(0.001, (i + 1 < seq.length ? seq[i + 1].t : b) - seq[i].t);
        lines.push(`file '${dir}/${seq[i].n}.jpg'`, `duration ${d.toFixed(4)}`);
        total += d;
      }
    }
    lines.push(lines[lines.length - 2]);
    writeFileSync(`edit4/${scene}.txt`, lines.join("\n"));
    console.log(`${scene}\t${total.toFixed(1)} s`);
  }
}
