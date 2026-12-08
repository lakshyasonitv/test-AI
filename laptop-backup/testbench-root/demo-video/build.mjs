// Plans the edited demo frame by frame and builds its audio.
//   node build.mjs  ->  edit/frames.json (one state per output frame), edit/voice.wav, edit/fx.wav,
//                       edit/music.wav, out3/testbench-demo.srt
// Sync rule: every narration sentence is anchored to the footage moment it describes (ANCHORS); the
// footage between anchors is retimed (0.85x to 1.15x, holding on the last frame when the voice needs
// longer) so a sentence never starts before its moment, nor overlaps the one before.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { RATE, music, whoosh, tick, writeWav } from "./synth.mjs";

const FPS = 30;
const voice = JSON.parse(readFileSync("audio3/index.json", "utf8"));
const HL = JSON.parse(readFileSync("edit/highlights.json", "utf8"));

const STEPS = ["Write a test", "Review cases", "Results", "Save & suites", "Requirements", "Salesforce"];
// [scene, kind, step index, chip label, sentence anchors (footage seconds)]
const PLAN = [
  ["intro", "card"],
  ["part1", "card"],
  ["02-write", "footage", 0, "Write a test", [0, 1.8, 8.0, 12.0]],
  ["03-cases", "footage", 1, "Review cases", [0, 1.8, 10.0, 24.0]],
  ["04-result", "footage", 2, "Results", [0, 1.7, 6.0, 12.5]],
  ["06-save", "footage", 3, "Save & suites", [0, 2.0]],
  ["07-suite", "footage", 3, "Save & suites", [0, 11.5, 22.5, 27.0, 41.0]],
  ["part2", "card"],
  ["05-doc", "footage", 4, "Requirements", [0, 0.8, 4.0, 7.2, 11.0, 14.0, 34.0, 52.0]],
  ["part3", "card"],
  ["08-connect", "footage", 5, "Salesforce", [0, 2.0]],
  ["09-sf-test", "footage", 5, "Salesforce", [0, 11.0, 15.0]],
  ["10-sf-result", "footage", 5, "Salesforce", [1.4, 4.0, 9.0]],
  ["11-reports", "footage", 5, "Salesforce", [0]],
  ["recap", "card"],
  ["close", "card"],
];
const GAP = 0.45, FAST = 1.15, SLOW = 0.85;

/** The footage of a scene: its recorded frames and where each starts in the scene's footage time. */
function footageIndex(scene) {
  const lines = readFileSync(`out2/scenes/${scene}.txt`, "utf8").split("\n");
  const files = [], starts = [];
  let t = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const f = /^file '(.+)'$/.exec(lines[i])?.[1], d = /^duration ([\d.]+)$/.exec(lines[i + 1])?.[1];
    if (!f || !d) break;
    files.push(f); starts.push(t); t += +d;
  }
  return { files, starts, V: t };
}
function frameAt(idx, f) {
  let lo = 0, hi = idx.starts.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (idx.starts[m] <= f) lo = m; else hi = m - 1; }
  return idx.files[lo];
}

/** Output timing of a footage scene: anchor points (footage f -> output o) and sentence starts. */
function planFootage(sents, anchors, V) {
  const pts = [{ f: 0, o: 0 }], starts = [];
  let free = 0.6;
  anchors.forEach((a, k) => {
    const prev = pts[pts.length - 1];
    const o = Math.max(prev.o + (a - prev.f) / FAST, free);
    pts.push({ f: a, o });
    starts.push(o);
    free = o + sents[k].dur + GAP;
  });
  const last = pts[pts.length - 1];
  const T = Math.max(last.o + (V - last.f) / FAST, free + 0.6);
  pts.push({ f: V, o: T });
  return { pts, starts, T };
}
function footageTime(pts, o) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (o > b.o && i + 2 < pts.length) continue;
    const span = b.o - a.o;
    if (span <= 0) return b.f;
    const s = (b.f - a.f) / span;
    const into = Math.max(0, o - a.o);
    return s >= SLOW ? a.f + into * s : Math.min(b.f, a.f + into * SLOW);   // slow, then hold
  }
  return pts[pts.length - 1].f;
}

// --- scenes on the output timeline ---------------------------------------------------------------
const scenes = [];
let clock = 0;
for (const [name, kind, step, chip, anchors] of PLAN) {
  const sents = voice[name];
  if (kind === "card") {
    const lead = name === "intro" ? 1.2 : 0.7;
    const starts = [];
    let t = lead;
    for (const s of sents) { starts.push(t); t += s.dur + GAP; }
    const T = t + (name === "close" ? 2.8 : name === "intro" ? 0.6 : 0.5);
    scenes.push({ name, kind, start: clock, T, starts, sents });
    clock += T;
  } else {
    const idx = footageIndex(name);
    const plan = planFootage(sents, anchors, idx.V);
    scenes.push({ name, kind, step, chip, start: clock, T: plan.T, starts: plan.starts, sents, idx, pts: plan.pts, hl: HL[name] });
    clock += plan.T;
  }
}
const total = clock;
console.log(`total ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}`);

// --- frames ---------------------------------------------------------------------------------------
const frames = [];
let cam = { s: 1, cx: 0.5, cy: 0.5, spot: 0 };
let lastBox = null, lastBoxF = -9;
const nFrames = Math.ceil(total * FPS);
const words = (text) => text.split(" ");
for (let i = 0; i < nFrames; i++) {
  const t = i / FPS;
  const si = scenes.findIndex((s) => t >= s.start && t < s.start + s.T);
  const sc = scenes[si === -1 ? scenes.length - 1 : si];
  const lt = t - sc.start;
  const prev = scenes[si - 1], next = scenes[si + 1];
  // Caption: the sentence being spoken (held briefly after it ends), words lit as they are said.
  let caption = null;
  for (let k = sc.starts.length - 1; k >= 0; k--) {
    if (lt >= sc.starts[k] - 0.05) {
      const s = sc.sents[k], until = k + 1 < sc.starts.length ? sc.starts[k + 1] - 0.05 : s.dur + sc.starts[k] + 0.9;
      if (lt < until) {
        const w = words(s.text), total = s.text.length;
        const p = Math.min(1, Math.max(0, (lt - sc.starts[k]) / s.dur));
        let acc = 0, lit = 0;
        for (const x of w) { acc += x.length + 1; if (acc / total <= p + 0.04) lit++; }
        caption = { words: w, lit, k };
      }
      break;
    }
  }
  const st = { t, scene: sc.name, kind: sc.kind, lt, sentStarts: sc.starts, caption };
  if (sc.kind === "footage") {
    const f = footageTime(sc.pts, lt);
    st.file = frameAt(sc.idx, f);
    st.step = sc.step; st.chip = `${String(sc.step + 1).padStart(2, "0")}  ${sc.chip.toUpperCase()}`;
    // Camera: follow the highlight on screen, eased.
    if (lt < 1 / FPS) { lastBox = null; lastBoxF = -9; }                // no highlight carries over from the last scene
    const b = sc.hl.boxes[Math.min(sc.hl.boxes.length - 1, Math.round(f * 10))];
    if (b?.w) { lastBox = b; lastBoxF = f; }
    const box = b?.w ? b : (f - lastBoxF < 0.7 ? lastBox : null);
    let tgt = { s: 1, cx: 0.5, cy: 0.5, spot: 0 };
    if (box && box.w < 0.9 && box.h < 0.9) {
      const s = Math.max(1, Math.min(1.45, Math.min(0.62 / box.w, 0.66 / box.h)));
      const clamp = (v) => Math.max(0.5 / s, Math.min(1 - 0.5 / s, v));
      tgt = { s, cx: clamp(box.x + box.w / 2), cy: clamp(box.y + box.h / 2), spot: s > 1.04 ? 1 : 0, box };
    }
    if (lt < 1 / FPS) { cam = { s: 1, cx: 0.5, cy: 0.5, spot: 0, box: null }; }   // each scene opens framed
    const a = 1 - Math.exp(-(1 / FPS) / 0.42);
    cam = { s: cam.s + (tgt.s - cam.s) * a, cx: cam.cx + (tgt.cx - cam.cx) * a, cy: cam.cy + (tgt.cy - cam.cy) * a,
      spot: cam.spot + (tgt.spot - cam.spot) * a * 1.4, box: tgt.box ?? cam.box };
    st.cam = { s: +cam.s.toFixed(4), cx: +cam.cx.toFixed(4), cy: +cam.cy.toFixed(4), spot: +Math.min(1, cam.spot).toFixed(3),
      box: cam.box ? { x: cam.box.x, y: cam.box.y, w: cam.box.w, h: cam.box.h } : null };
    // Window in after a card, out before one.
    const inP = prev?.kind === "card" ? Math.min(1, lt / 0.7) : 1;
    const outP = next?.kind === "card" ? Math.min(1, (sc.T - lt) / 0.5) : 1;
    st.win = +Math.min(inP, outP).toFixed(3);
  }
  frames.push(st);
}
mkdirSync("edit", { recursive: true });
writeFileSync("edit/frames.json", JSON.stringify({ fps: FPS, steps: STEPS, frames }));
console.log(`${frames.length} frames planned`);

// --- audio ----------------------------------------------------------------------------------------
const N = Math.ceil((total + 0.5) * RATE);
const VL = new Float32Array(N), VR = new Float32Array(N), FL = new Float32Array(N), FR = new Float32Array(N);
/** A mono WAV as samples at RATE. Kokoro writes 32-bit float (format 3); 16-bit PCM is read too. */
function readMono(file) {
  const b = readFileSync(file);
  const format = b.readUInt16LE(20), bits = b.readUInt16LE(34), rate = b.readUInt32LE(24);
  const size = bits / 8, n = (b.length - 44) / size;
  const at = (j) => {
    const o = 44 + Math.min(n - 1, j) * size;
    return format === 3 ? b.readFloatLE(o) : b.readInt16LE(o) / 32768;
  };
  const out = new Float32Array(Math.floor(n * RATE / rate));
  for (let i = 0; i < out.length; i++) {
    const x = i * rate / RATE, j = Math.floor(x), fr = x - j;
    const a = at(j), c = at(j + 1);
    out[i] = a + (c - a) * fr;
  }
  return out;
}
const add = (L, R, at, [sl, sr], g = 1) => {
  const o = Math.floor(at * RATE);
  for (let i = 0; i < sl.length && o + i < N; i++) if (o + i >= 0) { L[o + i] += sl[i] * g; R[o + i] += sr[i] * g; }
};
const srt = [];
const fmt = (t) => {
  const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};
const W = whoosh(), K = tick();
for (const sc of scenes) {
  sc.sents.forEach((s, k) => {
    const at = sc.start + sc.starts[k];
    const pcm = readMono(s.file);
    add(VL, VR, at, [pcm, pcm]);
    srt.push(`${srt.length + 1}\n${fmt(at)} --> ${fmt(at + s.dur)}\n${s.text}\n`);
  });
  if (sc.kind === "card") add(FL, FR, sc.start - 0.15, W, 0.5);
  else {
    const prevKind = scenes[scenes.indexOf(sc) - 1]?.kind;
    if (prevKind === "card") add(FL, FR, sc.start - 0.1, W, 0.35);
    // A soft tick when each highlight appears, at its output time.
    for (const e of sc.hl.events) {
      let o = 0;
      for (let x = 0; x < sc.T; x += 1 / FPS) if (footageTime(sc.pts, x) >= e.t) { o = x; break; }
      add(FL, FR, sc.start + o, K, 0.32);
    }
  }
}
writeWav("edit/voice.wav", VL, VR);
writeWav("edit/fx.wav", FL, FR);
const [ML, MR] = music(total + 0.5);
writeWav("edit/music.wav", ML, MR);
mkdirSync("out3", { recursive: true });
writeFileSync("out3/testbench-demo.srt", srt.join("\n"));
writeFileSync("edit/scenes.json", JSON.stringify(scenes.map((s) => ({ name: s.name, kind: s.kind, start: +s.start.toFixed(2), T: +s.T.toFixed(2), starts: s.starts.map((x) => +x.toFixed(2)) })), null, 1));
console.log("audio and captions written");
