import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface TestAsset {
  ref: string;
  fileName: string;
  mimeType: string;
  size: number;
  sha256: string;
}

const REF = /^[0-9a-f]{32}$/;
const safeName = (name: string): string => {
  const base = path.basename(name).replace(/[^A-Za-z0-9._ -]/g, "_").trim();
  return (base || "upload.bin").slice(0, 180);
};

export function testAssetEnabled(): boolean {
  return process.env.TEST_ASSET_UPLOAD_ENABLED === "true";
}

export function testAssetMaxBytes(): number {
  const configured = Number(process.env.TEST_ASSET_MAX_MB ?? 10);
  return Math.max(1, Math.min(100, Number.isFinite(configured) ? configured : 10)) * 1024 * 1024;
}

export function testAssetDir(): string {
  return path.resolve(process.env.TESTBENCH_ASSET_DIR || ".testbench-assets");
}

export function testAssetPath(ref: string): string {
  if (!REF.test(ref)) throw new Error("invalid test asset reference");
  return path.join(testAssetDir(), ref);
}

/** Store one opaque test asset. The original path never reaches the server or the saved test. */
export function saveTestAsset(body: Buffer, fileName: string, mimeType: string): TestAsset {
  if (!testAssetEnabled()) throw new Error("test asset upload is turned off");
  if (!body.length) throw new Error("the selected file is empty");
  if (body.length > testAssetMaxBytes()) {
    throw new Error(`the selected file is larger than ${Math.round(testAssetMaxBytes() / 1024 / 1024)} MB`);
  }
  const ref = randomUUID().replace(/-/g, "");
  mkdirSync(testAssetDir(), { recursive: true });
  writeFileSync(testAssetPath(ref), body, { flag: "wx", mode: 0o600 });
  return {
    ref,
    fileName: safeName(fileName),
    mimeType: String(mimeType || "application/octet-stream").slice(0, 160),
    size: body.length,
    sha256: createHash("sha256").update(body).digest("hex"),
  };
}

/** Remove a stored asset (cleanup after a refused upload). Only a valid 32-hex ref is accepted; a missing file is fine. */
export function deleteTestAsset(ref: string): void {
  if (!REF.test(ref)) return;
  rmSync(testAssetPath(ref), { force: true });
}

export function readTestAsset(ref: string): Buffer {
  const file = testAssetPath(ref);
  if (!existsSync(file)) throw new Error(`test asset ${ref} is not available on this runner`);
  return readFileSync(file);
}

