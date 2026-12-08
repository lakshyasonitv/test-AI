// Finds, in each scene's footage, when an orange highlight box (the recorder's callouts) is on screen
// and where. Footage time = seconds into the scene's kept footage (out2/scenes/<scene>.txt).
//   node analyze.mjs  ->  edit/highlights.json
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import ffmpegPath from "ffmpeg-static";

const SCENES = ["02-write", "03-cases", "04-result", "06-save", "07-suite", "05-doc", "08-connect", "09-sf-test", "10-sf-result", "11-reports"];
const FPS = 10, W = 160, H = 90;
mkdirSync("edit", { recursive: true });
const out = {};
for (const scene of SCENES) {
  const r = spawnSync(ffmpegPath, ["-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `out2/scenes/${scene}.txt`,
    "-vf", `fps=${FPS},crop=1584:891:0:0,scale=${W}:${H}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 30 });
  const buf = r.stdout;
  const n = Math.floor(buf.length / (W * H * 3));
  const boxes = [];
  for (let f = 0; f < n; f++) {
    let x0 = W, y0 = H, x1 = -1, y1 = -1, c = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (f * W * H + y * W + x) * 3, R = buf[i], G = buf[i + 1], B = buf[i + 2];
      if (R > 205 && G > 55 && G < 140 && B > 25 && B < 110 && R - G > 95) { c++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    boxes.push(c >= 10 ? { t: f / FPS, x: x0 / W, y: y0 / H, w: (x1 - x0 + 1) / W, h: (y1 - y0 + 1) / H } : { t: f / FPS });
  }
  // Onsets: a box present after at least 0.3 s without one.
  const events = [];
  let gap = 99;
  for (const b of boxes) {
    if (b.w) { if (gap >= 3) events.push({ ...b }); gap = 0; } else gap++;
  }
  out[scene] = { length: n / FPS, boxes, events };
  console.log(`${scene}\t${(n / FPS).toFixed(1)}s\tevents at ${events.map((e) => e.t.toFixed(1)).join(", ")}`);
}
writeFileSync("edit/highlights.json", JSON.stringify(out));
