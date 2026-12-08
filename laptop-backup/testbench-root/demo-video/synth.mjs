// Locally synthesised audio: a calm, modern music bed and two subtle sound effects. No samples, no
// licences. 48 kHz stereo Float32 buffers; writeWav() stores them as 16-bit.
import { writeFileSync } from "node:fs";

export const RATE = 48000;

export function writeWav(file, L, R) {
  const n = L.length, buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36);
  buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4);
  }
  writeFileSync(file, buf);
}

const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** A slow, warm progression (C maj7 - A min9 - F maj7 - G6sus), 88 bpm, pad + pluck arpeggio + bass. */
export function music(seconds) {
  const n = Math.ceil(seconds * RATE);
  const L = new Float32Array(n), R = new Float32Array(n);
  const beat = 60 / 88, bar = beat * 4, chordLen = bar * 2;
  const chords = [
    { root: 48, tones: [60, 64, 67, 71] },        // Cmaj7
    { root: 45, tones: [57, 60, 64, 67, 71] },    // Am9
    { root: 41, tones: [57, 60, 64, 65] },        // Fmaj7
    { root: 43, tones: [55, 59, 62, 64] },        // G6
  ];
  // Pad: three detuned sines per tone, 1.6 s attack/release crossfades between chords.
  const attack = 1.6;
  const nChords = Math.ceil(seconds / chordLen) + 1;
  for (let c = 0; c < nChords; c++) {
    const ch = chords[c % chords.length];
    const t0 = c * chordLen, t1 = t0 + chordLen + attack;
    const s0 = Math.floor(t0 * RATE), s1 = Math.min(n, Math.floor(t1 * RATE));
    for (const [k, tone] of ch.tones.entries()) {
      const f = midi(tone);
      const pan = 0.5 + 0.35 * Math.sin(k * 1.7 + c);
      for (const det of [-0.0035, 0, 0.0041]) {
        const w = 2 * Math.PI * f * (1 + det) / RATE;
        let ph = (k * 1.3 + det * 900) % (2 * Math.PI);
        for (let i = s0; i < s1; i++) {
          const t = i / RATE - t0;
          const env = Math.min(1, t / attack) * Math.min(1, (t1 - i / RATE) / attack);
          const v = (Math.sin(ph) + 0.18 * Math.sin(2 * ph)) * env * 0.022;
          L[i] += v * (1 - pan); R[i] += v * pan;
          ph += w;
        }
      }
    }
    // Bass: the chord root, soft, one long note per bar.
    for (let b = 0; b < 2; b++) {
      const bt0 = t0 + b * bar, f = midi(ch.root), w = 2 * Math.PI * f / RATE;
      const s = Math.floor(bt0 * RATE), e = Math.min(n, Math.floor((bt0 + bar) * RATE));
      for (let i = s, ph = 0; i < e; i++, ph += w) {
        const t = i / RATE - bt0;
        const env = Math.min(1, t / 0.08) * Math.exp(-t * 0.9);
        const v = Math.sin(ph) * env * 0.11;
        L[i] += v; R[i] += v;
      }
    }
    // Arpeggio: eighth notes over the chord, one octave up, short bell-like plucks.
    for (let e8 = 0; e8 < 16; e8++) {
      if (e8 % 4 === 3) continue;                      // breathe
      const tone = ch.tones[(e8 * 3) % ch.tones.length] + 12;
      const st = t0 + e8 * beat / 2, f = midi(tone), w = 2 * Math.PI * f / RATE;
      const s = Math.floor(st * RATE), e = Math.min(n, s + Math.floor(1.2 * RATE));
      const pan = e8 % 2 ? 0.7 : 0.3;
      for (let i = s, ph = 0; i < e; i++, ph += w) {
        const t = (i - s) / RATE;
        const env = Math.min(1, t / 0.004) * Math.exp(-t * 5.5);
        const v = (Math.sin(ph) + 0.35 * Math.sin(2 * ph) + 0.08 * Math.sin(3 * ph)) * env * 0.035;
        L[i] += v * (1 - pan); R[i] += v * pan;
      }
    }
  }
  // Ping-pong delay for space, then a gentle low-pass for warmth.
  const d = Math.floor(beat * 0.75 * RATE);
  for (let i = d; i < n; i++) { L[i] += R[i - d] * 0.28; R[i] += L[i - d] * 0.28; }
  let l = 0, r = 0;
  for (let i = 0; i < n; i++) { l += 0.22 * (L[i] - l); r += 0.22 * (R[i] - r); L[i] = l; R[i] = r; }
  // Fade in / out and normalise to -3 dBFS.
  const fi = 2.5 * RATE, fo = 4 * RATE;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const g = Math.min(1, i / fi) * Math.min(1, (n - i) / fo);
    L[i] *= g; R[i] *= g;
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const k = 0.7 / (peak || 1);
  for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k; }
  return [L, R];
}

/** A soft air whoosh: band-passed noise sweeping up, 0.8 s. */
export function whoosh() {
  const n = Math.floor(0.8 * RATE), L = new Float32Array(n), R = new Float32Array(n);
  let b1 = 0, b2 = 0, seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const f = 300 + 2600 * t * t;
    const a = Math.exp(-2 * Math.PI * f / RATE);
    b1 = (1 - a) * rnd() + a * b1; b2 = (1 - a) * b1 + a * b2;
    const env = Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 2;
    const v = (b1 - b2) * env * 3.2;
    L[i] = v * (1 - 0.4 * t); R[i] = v * (0.6 + 0.4 * t);
  }
  return [L, R];
}

/** A quiet glassy tick for a highlight appearing, 0.12 s. */
export function tick() {
  const n = Math.floor(0.12 * RATE), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const v = (Math.sin(2 * Math.PI * 1760 * t) + 0.4 * Math.sin(2 * Math.PI * 2640 * t)) * Math.exp(-t * 55) * 0.25;
    L[i] = v; R[i] = v;
  }
  return [L, R];
}
