import { createHash } from "node:crypto";
import type { Page, ElementHandle } from "playwright";

export function uploadRejection(lines: string[], filename: string) {
  const errors = lines.filter(line =>
    /upload failed|failed to upload|could not upload|upload rejected|file (?:is )?too large/i.test(line));
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exactFile = new RegExp(`(?:^|[^\\p{L}\\p{N}_.-])${escaped}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`, "u");
  return { matched: errors.find(line => exactFile.test(line)), ambiguous: errors.length > 0 };
}

export async function observeFileInputs(page: Page) {
  const handles = await page.locator('input[type="file"]:visible:enabled').elementHandles();
  const files = await Promise.all(handles.map(async (handle, index) => {
    const context = await handle.evaluate((input: HTMLInputElement) => {
      const form = input.form;
      const heading = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]"))
        .filter(node => Boolean(node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING))
        .at(-1)?.textContent?.trim();
      const label = Array.from(input.labels ?? []).map(node => node.textContent?.trim()).join(" ");
      const nearby = input.closest("tr,fieldset")?.textContent?.trim().slice(0, 120);
      return { heading, label: label || nearby, destination: form?.action, method: form?.method };
    });
    return { ...context, id: "file-" + (index + 1), handle };
  }));
  return files;
}

export async function prepareNativeUpload(
  input: ElementHandle, origin: string, roundTrip: boolean,
) {
  const formHandle = await input.evaluateHandle(el => (el as HTMLInputElement).form);
  const form = formHandle.asElement();
  if (!form) throw Error("The selected file input has no associated form.");
  const buttons = await form.$$('input[type="submit"],button[type="submit"],button:not([type])');
  const valid = [];
  for (const button of buttons) {
    if (!await button.isVisible() || !await button.isEnabled()) continue;
    const target = await button.evaluate((el: HTMLButtonElement | HTMLInputElement) => ({
      url: el.hasAttribute("formaction") ? el.formAction : el.form!.action,
      method: el.hasAttribute("formmethod") ? el.formMethod : el.form!.method,
      name: el.getAttribute("aria-label") || el.textContent?.trim() || el.value,
    }));
    if (target.method.toLowerCase() === "post" && new URL(target.url).origin === origin && target.url.startsWith("https:")) {
      valid.push({ button, ...target });
    }
  }
  if (valid.length !== 1) throw Error("The selected form does not have one visible HTTPS submit control on the authorized origin.");
  if (roundTrip) {
    const options = await form.$$('input[type="checkbox"]');
    const matches = [];
    for (const option of options) {
      const label = await option.evaluate((el: HTMLInputElement) =>
        [el.getAttribute("aria-label"), ...Array.from(el.labels ?? [], label => label.textContent),
          el.closest("tr")?.textContent, el.parentElement?.textContent].join(" "),
      );
      if (/\b(?:re-?)?download\b/i.test(label) && await option.isVisible()) matches.push(option);
    }
    if (matches.length !== 1) throw Error("A unique re-download option could not be found in the selected form.");
    await matches[0].check();
  }
  return valid[0];
}

export async function compareDownloadedPdf(page: Page, origin: string, original: Buffer) {
  const link = page.getByRole("link", { name: /\bdownload\b/i });
  if (await link.count() !== 1 || !await link.isVisible()) throw Error("The upload result has no unique visible download link.");
  const href = await link.getAttribute("href");
  if (!href || new URL(href, page.url()).origin !== origin) {
    throw Error("The download link is outside the authorized origin.");
  }
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 12000 }), link.click({ timeout: 6000 })]);
  const stream = await download.createReadStream();
  if (!stream) throw Error("The browser could not read the downloaded PDF.");
  const checksum = createHash("sha256");
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > original.length) return { matches: false };
      checksum.update(chunk);
    }
    const sha256 = checksum.digest("hex");
    return { matches: sha256 === createHash("sha256").update(original).digest("hex"), sha256 };
  } finally {
    stream.destroy();
    await download.delete().catch(() => {});
  }
}
