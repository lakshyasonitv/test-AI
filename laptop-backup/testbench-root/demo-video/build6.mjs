// Edit plan for the smooth store demo: footage plays at real speed (the take was paced to the voice),
// waits are cut with short cross-fades, zooms come from the take's focus marks, each line of voice
// sits exactly where the take said it.
//   node build5.mjs -> edit6/frames.json, edit6/voice.wav, edit6/fx.wav, edit6/music.wav, out6/testbench-demo.srt
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { RATE, music, whoosh, writeWav } from "./synth.mjs";

const FPS = 30, XF = 0.45;
const V = JSON.parse(readFileSync("audio6/index.json", "utf8"));
const take = JSON.parse(readFileSync("clips6/take.json", "utf8"));
const M = take.marks, F = take.frames;
const dir = path.resolve("clips6/frames").replace(/\\/g, "/");

// Kept parts of the take (recording time).
const tStart = M.find((m) => m.type === "start").t, tEnd = M.find((m) => m.type === "end").t;
const parts = [];
let from = tStart;
for (const m of M) {
  if (m.type === "cut-start") parts.push([from, m.t]);
  if (m.type === "cut-end") from = m.t;
}
parts.push([from, tEnd]);
// Kept time <-> recording time.
const offs = [];
let acc = 0;
for (const [a, b] of parts) { offs.push(acc); acc += b - a; }
const footageLen = acc;
const toKept = (t) => { for (let i = parts.length - 1; i >= 0; i--) if (t >= parts[i][0] - 1e-6) return offs[i] + Math.min(t, parts[i][1]) - parts[i][0]; return 0; };
const toRec = (k) => { for (let i = parts.length - 1; i >= 0; i--) if (k >= offs[i] - 1e-6) return parts[i][0] + (k - offs[i]); return parts[0][0]; };
// Soft fixes found by comparing frames: a blank loading screen is replaced by the frame before it,
// and every sudden single-frame jump becomes a 0.4 s cross-fade.
const SOFT = JSON.parse(readFileSync("edit6/soft.json", "utf8"));
const blankEnd = [];
for (const [a, b] of SOFT.blank) {
  const after = F.find((f) => f.t > b + 0.001);
  blankEnd.push({ a: a - 0.001, b: after ? after.t : b });
}
const jumpsRec = SOFT.jumps.filter((t, i, all) => !all.some((u) => u !== t && Math.abs(u - t) < 0.09)).concat(blankEnd.map((x) => x.b), SOFT.force ?? []);
const indexAt = (t) => {
  let lo = 0, hi = F.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (F[mid].t <= t) lo = mid; else hi = mid - 1; }
  return lo;
};
const frameAt = (t) => {
  const bl = blankEnd.find((x) => t >= x.a && t < x.b);
  if (bl) t = bl.a - 0.001;
  return `${dir}/${F[indexAt(t)].n}.jpg`;
};

// Timeline: intro card, the footage, outro card.
const INTRO = 1.0 + V.intro.dur + 1.0, OUTRO = 0.6 + V.outro.dur + 2.6;
const total = INTRO + footageLen + OUTRO;

const says = M.filter((m) => m.type === "say").map((m) => ({ key: m.key, at: INTRO + toKept(m.t) }));
const lines = [{ key: "intro", at: 1.0 }, ...says, { key: "outro", at: INTRO + footageLen + 0.6 }]
  .map((l) => ({ ...l, text: V[l.key].text, dur: V[l.key].dur, file: V[l.key].file }));
const segs = M.filter((m) => m.type === "segment").map((m, i) => ({ label: m.label, n: i + 1, at: toKept(m.t) }));
const focuses = [];
for (let i = 0; i < M.length; i++) if (M[i].type === "focus") {
  const end = M.slice(i + 1).find((x) => x.type === "focus-end");
  focuses.push({ a: toKept(M[i].t), b: toKept(end?.t ?? M[i].t + 2), r: M[i] });
}
const cutsAt = offs.slice(1);   // kept-time joins

// Camera target at kept time k: zoom on the focused element, eased in and out.
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
function camera(k) {
  let s = 1, cx = 0.5, cy = 0.5;
  for (const f of focuses) {
    const IN = 0.75, OUT = 0.75;
    if (k < f.a - 0.1 || k > f.b + OUT + 0.6) continue;
    const p = k < f.a + IN ? ease((k - f.a + 0.1) / IN) : k > f.b ? 1 - ease((k - f.b) / OUT) : 1;
    const { x, y, w, h } = f.r;
    const zs = Math.max(1, Math.min(1.32, 0.62 / w, 0.58 / h));
    const half = 0.5 / zs;
    const tx = Math.max(half, Math.min(1 - half, x + w / 2)), ty = Math.max(half, Math.min(1 - half, y + h / 2));
    const hold = Math.max(0, Math.min(1, (k - f.a - IN) / Math.max(0.5, f.b - f.a - IN)));
    s = (1 + (zs - 1) * p) * (1 + 0.035 * ease(hold) * p); cx = 0.5 + (tx - 0.5) * p; cy = 0.5 + (ty - 0.5) * p;
  }
  // A very slow breathing drift (under 2%), so no stretch is ever completely still.
  s *= 1 + 0.009 * (1 - Math.cos(k * 2 * Math.PI / 16));
  return { s: +s.toFixed(4), cx: +cx.toFixed(4), cy: +cy.toFixed(4) };
}

const frames = [];
for (let i = 0; i < Math.ceil(total * FPS); i++) {
  const t = i / FPS;
  // Caption: the latest line started, kept on screen until the next one (fully lit once said).
  let cap = null;
  for (let j = lines.length - 1; j >= 0; j--) if (t >= lines[j].at) {
    const l = lines[j], words = l.text.split(" ");
    const p = Math.min(1, (t - l.at) / l.dur);
    let a = 0, lit = 0;
    for (const w of words) { a += w.length + 1; if (a / l.text.length <= p + 0.03) lit++; }
    cap = { words, lit, j };
    break;
  }
  if (t < INTRO) { frames.push({ kind: "card", scene: "intro", lt: t, T: INTRO }); continue; }
  if (t >= INTRO + footageLen) { frames.push({ kind: "card", scene: "outro", lt: t - INTRO - footageLen, T: OUTRO }); continue; }
  const k = t - INTRO;
  const st = { kind: "footage", file: frameAt(toRec(k)), cam: camera(k), cap: cap && lines[cap.j].key !== "intro" ? cap : null };
  // Cross-fade into each join: the previous part's last frame fades out over XF.
  for (const c of cutsAt) if (k >= c && k < c + XF) { st.prev = frameAt(toRec(c - 0.001)); st.mix = +((k - c) / XF).toFixed(3); }
  if (!st.prev) {
    const r = toRec(k);
    for (const j of jumpsRec) if (r >= j && r < j + 0.4 && toKept(j) <= k) { st.prev = frameAt(j - 0.002); st.mix = +((r - j) / 0.4).toFixed(3); }
  }
  const seg = [...segs].reverse().find((s) => k >= s.at - 0.05) ?? segs[0];
  st.chip = seg.label; st.n = seg.n;
  st.win = +Math.min(1, k / 0.6, (footageLen - k) / 0.5).toFixed(3);
  frames.push(st);
}
mkdirSync("edit6", { recursive: true });
writeFileSync("edit6/frames.json", JSON.stringify({ fps: FPS, frames }));

// Audio.
const N = Math.ceil((total + 0.5) * RATE);
const VL = new Float32Array(N), VR = new Float32Array(N), FL = new Float32Array(N), FR = new Float32Array(N);
function readMono(file) {
  const b = readFileSync(file);
  const format = b.readUInt16LE(20), bits = b.readUInt16LE(34), rate = b.readUInt32LE(24);
  const size = bits / 8, cnt = (b.length - 44) / size;
  const at = (j) => { const o = 44 + Math.min(cnt - 1, j) * size; return format === 3 ? b.readFloatLE(o) : b.readInt16LE(o) / 32768; };
  const out = new Float32Array(Math.floor(cnt * RATE / rate));
  for (let i = 0; i < out.length; i++) { const x = i * rate / RATE, j = Math.floor(x), fr = x - j; out[i] = at(j) + (at(j + 1) - at(j)) * fr; }
  return out;
}
const add = (L, R, at, [sl, sr], g = 1) => { const o = Math.floor(at * RATE); for (let i = 0; i < sl.length && o + i < N; i++) if (o + i >= 0) { L[o + i] += sl[i] * g; R[o + i] += sr[i] * g; } };
const fmt = (t) => { const ms = Math.round(t * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };
const srt = [];
let prevEnd = 0, overlaps = 0;
for (const l of lines) {
  const pcm = readMono(l.file);
  add(VL, VR, l.at, [pcm, pcm]);
  if (l.at < prevEnd - 0.01) overlaps++;
  prevEnd = l.at + l.dur;
  srt.push(`${srt.length + 1}\n${fmt(l.at)} --> ${fmt(l.at + l.dur)}\n${l.text}\n`);
}
const W = whoosh();
add(FL, FR, INTRO - 0.3, W, 0.28);
add(FL, FR, INTRO + footageLen - 0.3, W, 0.28);
writeWav("edit6/voice.wav", VL, VR);
writeWav("edit6/fx.wav", FL, FR);
const [ML, MR] = music(total + 0.5);
writeWav("edit6/music.wav", ML, MR);
mkdirSync("out6", { recursive: true });
writeFileSync("out6/testbench-demo.srt", srt.join("\n"));
writeFileSync("edit6/lines.json", JSON.stringify(lines.map((l) => ({ key: l.key, at: +l.at.toFixed(2), dur: +l.dur.toFixed(2) })), null, 1));
console.log(`total ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}, ${frames.length} frames, ${parts.length - 1} cuts, ${focuses.length} zooms, voice overlaps: ${overlaps}`);
