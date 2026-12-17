import type { BrowserContext, Frame, Page } from "playwright";

/**
 * Start watching before an action that may navigate.
 *
 * Playwright's locator click waits for the click itself, but an application can begin a route
 * change a little later (for example from an async handler). Waiting for load state only after
 * the click is racy: it can observe the old, already-loaded document and return immediately.
 * This watcher pays only a short grace period for an ordinary click, then performs the longer
 * DOM-ready wait only when the main frame, URL, or a newly-opened page actually changed.
 */
export function armActionSettle(
  page: Page,
  graceMs = 350,
  loadTimeoutMs = 10_000,
): () => Promise<void> {
  const startUrl = page.url();
  let mainFrameNavigated = false;
  let openedPage: Page | undefined;
  const context: BrowserContext = page.context();

  const onFrameNavigated = (frame: Frame) => {
    if (frame === page.mainFrame()) mainFrameNavigated = true;
  };
  const onPage = (candidate: Page) => {
    if (candidate !== page && !openedPage) openedPage = candidate;
  };

  page.on("framenavigated", onFrameNavigated);
  context.on("page", onPage);

  return async () => {
    try {
      await page.waitForTimeout(graceMs).catch(() => {});
      const changed = mainFrameNavigated || page.url() !== startUrl || Boolean(openedPage);
      if (!changed) return;

      const destination = openedPage ?? page;
      await destination.waitForLoadState("domcontentloaded", { timeout: loadTimeoutMs }).catch(() => {});
      // Let the first render/microtasks after DOMContentLoaded complete. Locator actions that
      // follow still retain Playwright's own auto-waiting for the exact target they need.
      await destination.waitForTimeout(100).catch(() => {});
    } finally {
      page.off("framenavigated", onFrameNavigated);
      context.off("page", onPage);
    }
  };
}
