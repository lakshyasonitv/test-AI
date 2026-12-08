// Builds the final demo: each scene's footage (waits cut out), fitted to its narration, then joined.
//   node assemble.mjs   ->  out/testbench-demo.mp4
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import ffmpegPath from "ffmpeg-static";

mkdirSync("out/scenes", { recursive: true });
const ff = (args) => {
  const r = spawnSync(ffmpegPath, ["-y", "-loglevel", "error", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
};
const videoDuration = (f) => {
  const r = spawnSync(ffmpegPath, ["-i", f], { encoding: "utf8" });
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(r.stderr);
  return +m[1] * 3600 + +m[2] * 60 + +m[3];
};
const wavDuration = (f) => { const b = readFileSync(f); return (b.length - 44) / b.readUInt32LE(28); };

/** A scene's footage from a recorded clip: [start, end] minus every cut inside it, in video time. */
function segmentsFromMarks(clip, scene) {
  const { marks, end } = JSON.parse(readFileSync(`clips/${clip}.json`, "utf8"));
  const shift = videoDuration(`clips/${clip}.webm`) - end; // the video starts this much after t0
  const s = marks.find((m) => m.type === "scene-start" && m.name === scene).t;
  const e = marks.find((m) => m.type === "scene-end" && m.name === scene && m.t >= s).t;
  const segs = [];
  let from = s;
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (m.type !== "cut-start" || m.t < s || m.t >= e) continue;
    const back = marks.slice(i + 1).find((x) => x.type === "cut-end");
    if (m.t - from > 0.3) segs.push([from, m.t]);
    from = back ? back.t : e;
  }
  if (e - from > 0.3) segs.push([from, e]);
  return segs.map(([a, b]) => [Math.max(0, a + shift), b + shift]);
}

const SCENES = [
  ["01-intro", "titles"], ["02-write", "A"], ["03-cases", "A"], ["04-result", "A"], ["05-doc", "B"],
  ["06-save", "A"],
  // The first suite take, chosen by eye (video time): suite page and + Add cases, Run all's end and
  // 3 of 3 passed, the saved case's plain-English steps. Its rename glitch and broken edit stay out.
  ["07-suite", "suite-take1", [[23.5, 38.5], [86, 100], [100, 114]]],
  ["08-connect", "sf"], ["09-sf-test", "sf"], ["10-sf-result", "sf"], ["11-reports", "sf"], ["12-close", "titles"],
];

const list = [];
let total = 0;
for (const [scene, clip, manual] of SCENES) {
  const segs = manual ?? segmentsFromMarks(clip, scene);
  const V = segs.reduce((n, [a, b]) => n + (b - a), 0);
  const N = wavDuration(`audio/${scene}.wav`);
  const T = Math.max(N + 1.2, V / 2.5);           // the scene's length: the voice, plus breathing room
  const speed = V / T;                            // > 1 plays faster; < 1 is padded with the last frame
  const parts = segs.map(([a, b], i) => `[0:v]trim=${a.toFixed(2)}:${b.toFixed(2)},setpts=PTS-STARTPTS[v${i}]`).join(";");
  const joined = segs.map((_, i) => `[v${i}]`).join("") + `concat=n=${segs.length}:v=1:a=0[cat]`;
  const pace = speed > 1 ? `[cat]setpts=PTS/${speed.toFixed(3)}[sp]` : `[cat]tpad=stop_mode=clone:stop_duration=${(T - V).toFixed(2)}[sp]`;
  const look = `[sp]fps=30,scale=1280:720,format=yuv420p,fade=t=in:st=0:d=0.35,fade=t=out:st=${(T - 0.35).toFixed(2)}:d=0.35,trim=0:${T.toFixed(2)}[vout]`;
  const voice = `[1:a]adelay=400|400,apad,atrim=0:${T.toFixed(2)},afade=t=out:st=${(T - 0.3).toFixed(2)}:d=0.3[aout]`;
  const out = `out/scenes/${scene}.mp4`;
  ff(["-i", `clips/${clip}.webm`, "-i", `audio/${scene}.wav`, "-filter_complex", [parts, joined, pace, look, voice].join(";"),
    "-map", "[vout]", "-map", "[aout]", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", out]);
  console.log(`${scene}\tfootage ${V.toFixed(1)}s\tvoice ${N.toFixed(1)}s\tscene ${T.toFixed(1)}s\tspeed ${speed.toFixed(2)}x`);
  list.push(`file 'scenes/${scene}.mp4'`);
  total += T;
}
writeFileSync("out/list.txt", list.join("\n"));
ff(["-f", "concat", "-safe", "0", "-i", "out/list.txt", "-c", "copy", "-movflags", "+faststart", "out/testbench-demo.mp4"]);
console.log(`out/testbench-demo.mp4\t${(total / 60).toFixed(0)}:${String(Math.round(total % 60)).padStart(2, "0")}`);
