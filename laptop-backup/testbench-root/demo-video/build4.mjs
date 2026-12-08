// Plans the store demo frame by frame and builds its audio.
//   node build4.mjs -> edit4/frames.json, edit4/scenes.json, edit4/voice.wav, edit4/fx.wav, edit4/music.wav, out4/testbench-store-demo.srt
// Each sentence starts exactly at the footage moment it describes. Footage plays at normal speed
// (up to 1.12x only to catch up); when a sentence needs longer, the screen holds still on that
// moment instead of the voice running ahead.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { RATE, music, whoosh, writeWav } from "./synth.mjs";

const FPS = 30, GAP = 0.5, FAST = 1.12;
const voice = JSON.parse(readFileSync("audio4/index.json", "utf8"));
const PLAN = [
  ["intro", "card"],
  ["s1-write", "footage", "Write a test", null],
  ["s2-cases", "footage", "Review the cases", 40.0],     // ends before the login prompt the run skipped
  ["s3-results", "footage", "See the results", null],
  ["s4-save", "footage", "Save to a test suite", null],
  ["s5-suite", "footage", "Run the suite", null],
  ["outro", "card"],
];

function footageIndex(scene, limit) {
  const lines = readFileSync(`edit4/${scene}.txt`, "utf8").split("\n");
  const files = [], starts = [];
  let t = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const f = /^file '(.+)'$/.exec(lines[i])?.[1], d = /^duration ([\d.]+)$/.exec(lines[i + 1])?.[1];
    if (!f || !d) break;
    if (limit && t >= limit) break;
    files.push(f); starts.push(t); t += +d;
  }
  return { files, starts, V: limit ? Math.min(limit, t) : t };
}
const frameAt = (idx, f) => {
  let lo = 0, hi = idx.starts.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (idx.starts[m] <= f) lo = m; else hi = m - 1; }
  return idx.files[lo];
};

// Anchor points (footage f -> output o): sentences never overlap, footage never runs past its line.
function plan(sents, V) {
  const pts = [{ f: 0, o: 0 }], starts = [];
  let free = 0.5;
  for (const s of sents) {
    const prev = pts[pts.length - 1];
    const o = Math.max(prev.o + (s.anchor - prev.f) / FAST, free);
    pts.push({ f: s.anchor, o });
    starts.push(o);
    free = o + s.dur + GAP;
  }
  const last = pts[pts.length - 1];
  const T = Math.max(last.o + (V - last.f) / FAST, free + 0.3);
  pts.push({ f: V, o: T });
  return { pts, starts, T };
}
// Footage time at output time o: normal speed (faster only to catch up), then hold.
function footageTime(pts, o) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (o > b.o && i + 2 < pts.length) continue;
    const span = b.o - a.o;
    if (span <= 0) return b.f;
    const rate = Math.min(FAST, Math.max(1, (b.f - a.f) / span));
    return Math.min(b.f, a.f + Math.max(0, o - a.o) * rate);
  }
  return pts[pts.length - 1].f;
}

const scenes = [];
let clock = 0;
for (const [name, kind, chip, limit] of PLAN) {
  const sents = voice[name];
  if (kind === "card") {
    const lead = name === "intro" ? 1.0 : 0.6;
    const starts = [lead];
    const T = lead + sents[0].dur + (name === "outro" ? 2.6 : 1.0);
    scenes.push({ name, kind, start: clock, T, starts, sents });
    clock += T;
  } else {
    const idx = footageIndex(name, limit);
    const p = plan(sents, idx.V);
    scenes.push({ name, kind, chip, start: clock, T: p.T, starts: p.starts, sents, idx, pts: p.pts });
    clock += p.T;
  }
}
const total = clock;

const frames = [];
const n = Math.ceil(total * FPS);
for (let i = 0; i < n; i++) {
  const t = i / FPS;
  let si = scenes.findIndex((s) => t >= s.start && t < s.start + s.T);
  if (si < 0) si = scenes.length - 1;
  const sc = scenes[si], lt = t - sc.start;
  let caption = null;
  for (let k = sc.starts.length - 1; k >= 0; k--) {
    if (lt < sc.starts[k]) continue;
    const s = sc.sents[k];
    const until = k + 1 < sc.starts.length ? sc.starts[k + 1] : sc.T;
    if (lt < Math.min(until, sc.starts[k] + s.dur + 0.8)) {
      const words = s.text.split(" ");
      const p = Math.min(1, (lt - sc.starts[k]) / s.dur);
      let acc = 0, lit = 0;
      for (const w of words) { acc += w.length + 1; if (acc / s.text.length <= p + 0.03) lit++; }
      caption = { words, lit };
    }
    break;
  }
  const st = { scene: sc.name, kind: sc.kind, lt, T: sc.T, caption };
  if (sc.kind === "footage") {
    st.file = frameAt(sc.idx, footageTime(sc.pts, lt));
    st.chip = sc.chip;
    st.step = PLAN.filter((p) => p[1] === "footage").findIndex((p) => p[0] === sc.name) + 1;
    const prev = scenes[si - 1], next = scenes[si + 1];
    st.win = Math.min(prev?.kind === "card" ? Math.min(1, lt / 0.6) : 1, next?.kind === "card" ? Math.min(1, (sc.T - lt) / 0.5) : 1);
  }
  frames.push(st);
}
mkdirSync("edit4", { recursive: true });
writeFileSync("edit4/frames.json", JSON.stringify({ fps: FPS, frames }));
writeFileSync("edit4/scenes.json", JSON.stringify(scenes.map((s) => ({ name: s.name, kind: s.kind, start: +s.start.toFixed(2), T: +s.T.toFixed(2),
  sentences: s.sents.map((x, k) => ({ at: +(s.start + s.starts[k]).toFixed(2), dur: +x.dur.toFixed(2), anchor: x.anchor, text: x.text })) })), null, 1));

// Audio: voice placed sentence by sentence, a quiet whoosh into and out of the cards, a music bed.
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
const add = (L, R, at, [sl, sr], g = 1) => {
  const o = Math.floor(at * RATE);
  for (let i = 0; i < sl.length && o + i < N; i++) if (o + i >= 0) { L[o + i] += sl[i] * g; R[o + i] += sr[i] * g; }
};
const srt = [];
const fmt = (t) => { const ms = Math.round(t * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };
const W = whoosh();
for (const sc of scenes) {
  sc.sents.forEach((s, k) => {
    const at = sc.start + sc.starts[k];
    const pcm = readMono(s.file);
    add(VL, VR, at, [pcm, pcm]);
    srt.push(`${srt.length + 1}\n${fmt(at)} --> ${fmt(at + s.dur)}\n${s.text}\n`);
  });
  if (sc.name === "s1-write" || sc.name === "outro") add(FL, FR, sc.start - 0.25, W, 0.3);
}
writeWav("edit4/voice.wav", VL, VR);
writeWav("edit4/fx.wav", FL, FR);
const [ML, MR] = music(total + 0.5);
writeWav("edit4/music.wav", ML, MR);
mkdirSync("out4", { recursive: true });
writeFileSync("out4/testbench-store-demo.srt", srt.join("\n"));
console.log(`total ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}, ${frames.length} frames`);
