// Voice samples: the intro line in Kokoro's brightest female voices, to pick one by ear.
import { KokoroTTS } from "kokoro-js";
import { mkdirSync } from "node:fs";

const LINE = "This is Testbench. You tell it in plain words what to test, and it tests your website for you. No code needed.";
const VOICES = ["af_bella", "af_heart", "af_nova"];

mkdirSync("samples", { recursive: true });
const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
for (const voice of VOICES) {
  const audio = await tts.generate(LINE, { voice, speed: 1.0 });
  await audio.save(`samples/${voice}.wav`);
  console.log(`samples/${voice}.wav`);
}
