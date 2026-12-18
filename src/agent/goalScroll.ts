import type { Locator, Page } from "playwright";

export const isBottomScroll = (name?: string | null) => /^(?:the |page )?bottom$/i.test(name?.trim() ?? "");

/** Consume only the explicit first instruction. The rest of the reply still goes to the planner. */
export const asksToScrollToBottom = (answer: string) =>
  /^(?:please\s+)?scroll(?:\s+down)?\s+(?:all the way\s+)?to\s+(?:the\s+)?bottom(?:\s*(?:[.!?,]|and\b|then\b)|\s*$)/i.test(answer.trim());

/** Scroll the current dialog or the principal content pane and measure real movement. */
export async function scrollGoal(page: Page, modal: Locator | null, name: string | null | undefined) {
  const bottom = isBottomScroll(name);
  const heading = name && !bottom && (modal ?? page).getByRole("heading", { name, exact: true });
  if (heading && await heading.count() === 1) {
    const before = await heading.boundingBox();
    await heading.scrollIntoViewIfNeeded({ timeout: 2000 });
    const after = await heading.boundingBox();
    return { moved: !!before && !!after && Math.abs(after.y - before.y) > 1, bottom: false };
  }

  const root = modal ?? page.locator("body");
  return root.evaluate((scope, opts) => {
    const main = opts.modal ? scope : scope.querySelector('main, [role="main"]');
    const nodes = [scope, ...scope.querySelectorAll("*")];
    let pane: Element | null = null;
    let largest = 0;
    for (const el of nodes) {
      if (el.closest('nav, aside, [role="navigation"], [role="complementary"]')) continue;
      if (main && !main.contains(el) && !el.contains(main)) continue;
      if (el.scrollHeight <= el.clientHeight + 1 || el === document.scrollingElement) continue;
      const style = getComputedStyle(el);
      if (!/^(auto|scroll|overlay)$/.test(style.overflowY) || style.visibility !== "visible") continue;
      const box = el.getBoundingClientRect();
      const width = Math.min(innerWidth, box.right) - Math.max(0, box.left);
      const height = Math.min(innerHeight, box.bottom) - Math.max(0, box.top);
      if (width < 48 || height < 48 || width * height <= largest) continue;
      largest = width * height;
      pane = el;
    }
    pane ??= opts.modal ? null : document.scrollingElement;
    if (!pane) return { moved: false, bottom: false };
    const before = pane.scrollTop;
    const end = Math.max(0, pane.scrollHeight - pane.clientHeight);
    const top = opts.bottom ? end : Math.min(end, before + Math.max(1, Math.round(pane.clientHeight * 0.8)));
    pane.scrollTo({ top, behavior: "instant" });
    return { moved: Math.abs(pane.scrollTop - before) > 1, bottom: pane.scrollTop >= end - 1 };
  }, { bottom, modal: !!modal }, { timeout: 2000 });
}
