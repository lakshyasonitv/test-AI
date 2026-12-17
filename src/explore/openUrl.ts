import type { Page } from "playwright";

/** The whole of one openUrl call, retry included: a dead host must not cost minutes per walk (a backtrack chains several). */
export const OPEN_URL_CAP_MS = 45_000;

/**
 * Opens a page the way every explore walk does (backtrack, the item walk, the seed walk): wait out a navigation already under way,
 * go to the address as soon as the browser commits to it (a slow server may take 30 s to answer), then wait for the document.
 * One retry after a navigation that was interrupted by another. Throws when the second try fails too, or when `capMs` is used up
 * (a "Timeout" error, which callers already treat as a slow page).
 */
export async function openUrl(page: Page, url: string, capMs = OPEN_URL_CAP_MS): Promise<void> {
  const end = Date.now() + capMs;
  const left = (max: number) => Math.max(1, Math.min(max, end - Date.now()));
  const once = async () => {
    await page.waitForLoadState("domcontentloaded", { timeout: left(15_000) }).catch(() => {});
    await page.goto(url, { waitUntil: "commit", timeout: left(30_000) });
    await page.waitForLoadState("domcontentloaded", { timeout: left(30_000) });
  };
  const run = async () => {
    try { await once(); }
    catch (err) {
      if (!/interrupted/i.test(err instanceof Error ? err.message : "")) throw err;
      await once();
    }
  };
  let timer: NodeJS.Timeout | undefined;
  const cap = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`Timeout ${capMs}ms exceeded opening ${url}`)), capMs); });
  try { await Promise.race([run(), cap]); }
  finally { clearTimeout(timer); }
}
