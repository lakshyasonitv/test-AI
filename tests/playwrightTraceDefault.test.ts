import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// TD-234: the default trace mode is "off" (Playwright 1.51.1 hangs merging a failed test's trace).
// playwright.config.ts is outside the tsc program, so the resulting `use.trace` is checked by import.
async function traceFor(value: string | undefined): Promise<unknown> {
  vi.resetModules();
  if (value === undefined) delete process.env.PLAYWRIGHT_TRACE;
  else process.env.PLAYWRIGHT_TRACE = value;
  const cfg = (await import("../playwright.config.js")).default as { use?: { trace?: unknown } };
  return cfg.use?.trace;
}

describe("playwright.config trace default (TD-234)", () => {
  const saved = process.env.PLAYWRIGHT_TRACE;
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    if (saved === undefined) delete process.env.PLAYWRIGHT_TRACE;
    else process.env.PLAYWRIGHT_TRACE = saved;
  });

  it("is off when PLAYWRIGHT_TRACE is unset", async () => {
    expect(await traceFor(undefined)).toBe("off");
  });
  it("stays off for 'off' and for an unrecognised value", async () => {
    expect(await traceFor("off")).toBe("off");
    expect(await traceFor("yes-please")).toBe("off");
  });
  it("opts in with retain-on-failure and on", async () => {
    expect(await traceFor("retain-on-failure")).toBe("retain-on-failure");
    expect(await traceFor("on")).toBe("on");
  });
});
