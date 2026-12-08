// Builds the 5-minute demo from the timestamped frames: each scene's footage (waits cut out), fitted to
// its narration (never faster than 1.25x), upscaled to 1080p, with the voice, captions and loudness
// levelled.   node assemble2.mjs  ->  out2/testbench-demo-1080p.mp4 (+ .srt)
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";

mkdirSync("out2/scenes", { recursive: true });
const ff = (args) => {
  const r = spawnSync(ffmpegPath, ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr.split("\n").filter((l) => !/fontconfig/i.test(l)).join("\n"));
};
const wavDuration = (f) => { const b = readFileSync(f); return (b.length - 44) / b.readUInt32LE(28); };

const SCENES = [
  ["00-intro", "cards"], ["c1-card", "cards"],
  ["02-write", "A"], ["03-cases", "A"], ["04-result", "A"], ["06-save", "A"], ["07-suite", "suite"],
  ["c2-card", "cards"], ["05-doc", "B"],
  ["c3-card", "cards"], ["08-connect", "sf"], ["09-sf-test", "sf"], ["10-sf-result", "sf"], ["11-reports", "sf"],
  ["12-close", "cards"],
];
const MAX_SPEED = 1.25;
const VOICE_DELAY = 0.4;

/** The scene's kept time ranges (recording clock): its start to end, minus every cut inside. */
function ranges(rec, scene) {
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

/** An ffmpeg concat list: each frame held until the next one, within the kept ranges. */
function frameList(group, rec, rs) {
  const dir = path.resolve(`clips2/${group}-frames`).replace(/\\/g, "/");
  const F = rec.frames;
  const lines = [];
  let total = 0;
  for (const [a, b] of rs) {
    const inside = F.filter((f) => f.t > a && f.t < b);
    const before = [...F].reverse().find((f) => f.t <= a);
    const seq = [...(before ? [{ ...before, t: a }] : []), ...inside];
    for (let i = 0; i < seq.length; i++) {
      const d = Math.max(0.001, (i + 1 < seq.length ? seq[i + 1].t : b) - seq[i].t);
      lines.push(`file '${dir}/${seq[i].n}.jpg'`, `duration ${d.toFixed(4)}`);
      total += d;
    }
  }
  if (lines.length) lines.push(lines[lines.length - 2]); // the concat demuxer needs the last file again
  return { text: lines.join("\n"), total };
}

const srt = [];
const fmt = (t) => {
  const ms = Math.round(t * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};
/** A long sentence is shown in parts (at most ~80 characters each), timed by their length. */
function captionParts(text) {
  if (text.length <= 84) return [text];
  const words = text.split(" ");
  const n = Math.ceil(text.length / 80);
  const per = Math.ceil(words.length / n);
  const parts = [];
  for (let i = 0; i < words.length; i += per) parts.push(words.slice(i, i + per).join(" "));
  return parts;
}

const list = [];
let clock = 0;
const recs = {};
for (const [scene, group] of SCENES) {
  recs[group] ??= JSON.parse(readFileSync(`clips2/${group}.json`, "utf8"));
  const rec = recs[group];
  const rs = ranges(rec, scene);
  const { text, total: V } = frameList(group, rec, rs);
  writeFileSync(`out2/scenes/${scene}.txt`, text);
  const wav = `audio2/${scene}.wav`;
  const N = wavDuration(wav);
  const T = Math.max(N + VOICE_DELAY + 0.9, V / MAX_SPEED);
  const speed = V / T;
  const pace = speed > 1 ? `setpts=PTS/${speed.toFixed(4)}` : `tpad=stop_mode=clone:stop_duration=${(T - V + 0.05).toFixed(2)}`;
  const isCard = group === "cards";
  // The recorder's 1600x900 frames: a thin grey strip sits on the bottom edge, so the frame is cropped
  // to 16:9 just above it, then upscaled with a sharp filter.
  const look = `${pace},fps=30,crop=1584:891:0:0,scale=1920:1080:flags=lanczos,format=yuv420p,` +
    `fade=t=in:st=0:d=${isCard ? 0.5 : 0.25},fade=t=out:st=${(T - (isCard ? 0.5 : 0.25)).toFixed(2)}:d=${isCard ? 0.5 : 0.25},trim=0:${T.toFixed(3)}`;
  const voice = `adelay=${VOICE_DELAY * 1000}|${VOICE_DELAY * 1000},apad,atrim=0:${T.toFixed(3)},aformat=sample_rates=48000:channel_layouts=stereo`;
  ff(["-f", "concat", "-safe", "0", "-i", `out2/scenes/${scene}.txt`, "-i", wav,
    "-filter_complex", `[0:v]${look}[v];[1:a]${voice}[a]`, "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-r", "30", "-c:a", "aac", "-b:a", "192k", `out2/scenes/${scene}.mp4`]);
  // Captions for this scene's sentences.
  const timing = JSON.parse(readFileSync(`audio2/${scene}.json`, "utf8"));
  for (const s of timing) {
    const parts = captionParts(s.text);
    const len = parts.reduce((n, p) => n + p.length, 0);
    let t = clock + VOICE_DELAY + s.start;
    for (const p of parts) {
      const d = (s.end - s.start) * (p.length / len);
      srt.push({ a: t, b: t + d - 0.05, text: p });
      t += d;
    }
  }
  console.log(`${scene}\tfootage ${V.toFixed(1)}s\tvoice ${N.toFixed(1)}s\tscene ${T.toFixed(1)}s\tspeed ${speed > 1 ? speed.toFixed(2) + "x" : "1x (+hold)"}`);
  list.push(`file 'scenes/${scene}.mp4'`);
  clock += T;
}
writeFileSync("out2/list.txt", list.join("\n"));
writeFileSync("out2/testbench-demo.srt", srt.map((c, i) => `${i + 1}\n${fmt(c.a)} --> ${fmt(c.b)}\n${c.text}\n`).join("\n"));
ff(["-f", "concat", "-safe", "0", "-i", "out2/list.txt", "-c", "copy", "out2/joined.mp4"]);
// Captions burned in, and the voice levelled to streaming loudness (-16 LUFS).
ff(["-i", "out2/joined.mp4",
  "-vf", "setsar=1,subtitles=out2/testbench-demo.srt:fontsdir=fonts:force_style='FontName=Segoe UI Semibold,FontSize=13,PrimaryColour=&H00FFFFFF,BackColour=&H4D0B1226,BorderStyle=4,Outline=0,Shadow=0,MarginV=22'",
  "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000",
  "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
  "out2/testbench-demo-1080p.mp4"]);
console.log(`out2/testbench-demo-1080p.mp4\t${Math.floor(clock / 60)}:${String(Math.round(clock % 60)).padStart(2, "0")}`);
