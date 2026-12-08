import { purchaseGuard } from "../purchaseGuard.js";
import { markSecrets, redactSecrets } from "../secrets.js";
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "playwright";
import { actionTimeout, type AgentSkill, type AgentTask, type SkillHandler } from "../loop.js";
import { loadSkill, playbookRules } from "../skills.js";
import { nativeFormReceipt } from "../verifiers.js";
import type { PdfTrialReport } from "../../schema/pdfTrialReport.js";
import { compareDownloadedPdf, observeFileInputs, prepareNativeUpload } from "../../stages/nativePdfForm.js";
import type { PdfRun } from "../../stages/salesforcePdfTrial.js";

/**
 * Everything specific to uploading a file, moved out of `runPdfTrial`: finding the run's own file on
 * the reopened record (`attachment`), naming the upload (`uniqueName`), waiting for upload progress,
 * recognising a rejection, reopening the record and the `nativePdfForm.ts` calls. The playbook text
 * the model sees is `skills/upload-file/SKILL.md`; the generic loop is `../loop.ts`.
 */
const uploadTimeout = 60000;

/** The listing of `filename` (with or without its extension) on a record, outside navigation, dialogs and alerts. */
export function attachment(page: Page, filename: string) {
  const title = filename.slice(0, -4);
  const fileTitle = page.getByText(title, { exact: true }).or(page.getByText(filename, { exact: true }));
  return fileTitle.and(page.locator(':is(button, a, [role="button"], [role="link"], li, tr, [role="row"], [role="listitem"]), :is(button, a, [role="button"], [role="link"], li, tr, [role="row"], [role="listitem"]) *'))
    .and(page.locator(':visible:not(nav *, [role="navigation"] *, [role="dialog"] *, [role="alert"] *)'));
}

// One name per run. The random code proves a file seen later is THIS run's upload; the saved
// step keeps `{{uid}}` in its place so every replay gets a fresh code of its own.
export function uniqueName(name: string) {
  const base = name.slice(0, -4);
  return { filename: base + "-" + randomUUID().slice(0, 8) + ".pdf", replayName: base + "-{{uid}}.pdf" };
}

/** An explicit application error that names the file. An unrelated toast proves nothing about it. */
export const rejectionText = /upload failed|failed to upload|could not upload|upload rejected|file type (?:is )?not (?:supported|allowed)|file (?:is )?too large/i;

type Observed = Awaited<ReturnType<typeof observeFileInputs>>;

export function uploadFileHandler(page: Page, run: PdfRun, startUrl: string): SkillHandler<Observed> {
  const origin = new URL(startUrl).origin;
  const verification = run.task.verification ?? "record";
  const expected = verification === "record"
    ? "The uniquely named PDF appears on the requested record after reopening it."
    : verification === "round_trip"
      ? "The HTTPS form accepts the exact filename and the downloaded bytes match the submitted PDF."
      : "The HTTPS form confirms that it accepted the exact filename.";
  const recordText = page.getByText(run.task.record, { exact: true }).and(page.locator(":visible"));
  let stage: PdfTrialReport["stage"] = "locate_record_or_upload";
  // Per turn, set by `prepare` and read by the later hooks.
  let uploadDialog: Locator | undefined;
  let rejection: Locator | undefined;

  return {
    limitMessage: "The run reached its action limit before verifying the saved PDF.",
    begin() {
      stage = run.reopened ? "verify_saved_file" : run.uploadedName ? "confirm_upload" : "locate_record_or_upload";
    },

    async prepare(ctx) {
      if (run.reopened && page.url() === run.recordUrl) {
        ctx.state.detail = "Waiting for the reopened record to render.";
        try {
          await recordText.first().waitFor({ state: "visible", timeout: 15000 });
        } catch {
          if (await ctx.signedOut()) return "waiting";
          throw Error("The reopened page did not show the requested record within 15 seconds.");
        }
        ctx.state.detail = "";
      }
      const uploadedName = run.uploadedName;
      uploadDialog = uploadedName ? page.getByRole("dialog").filter({ hasText: uploadedName }) : undefined;
      rejection = uploadedName && !run.reopened && page.url() === run.recordUrl
        ? page.getByRole("alert").and(page.locator(":visible"))
          .filter({ hasText: uploadedName })
          .filter({ hasText: rejectionText })
        : undefined;
      if (uploadedName && uploadDialog && await uploadDialog.count() === 1) {
        // Track the submitted file's progress from the UI. Some dialogs leave a completed bar visible.
        const escapedName = uploadedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pendingUpload = uploadDialog.getByRole("progressbar", {
          name: new RegExp("^(?!.*(?:^|[^0-9])100\\s*%).*" + escapedName, "i"),
        }).and(page.locator(':not([aria-valuenow="100"]):not([value="100"])'));
        if (await pendingUpload.count() === 1 && await pendingUpload.isVisible()) {
          ctx.state.detail = "Waiting for the upload progress to finish.";
          try {
            const progressFinished = pendingUpload.waitFor({ state: "hidden", timeout: uploadTimeout });
            await (rejection ? Promise.race([
              progressFinished, rejection.first().waitFor({ state: "visible", timeout: uploadTimeout }),
            ]) : progressFinished);
          } catch {
            throw Error("The submitted PDF was still uploading after 60 seconds.");
          }
          ctx.state.detail = "";
        }
      }
    },

    async afterSnapshot(ctx) {
      const uploadedName = run.uploadedName;
      if (rejection) {
        const messages = await rejection.allTextContents();
        if (messages.length === 1 && messages[0].trim()) {
          ctx.finish("failed", "no", "application", messages[0].trim().slice(0, 500));
          return true;
        }
      }
      if (run.reopened && page.url() === run.recordUrl && uploadedName && await recordText.count() > 0) {
        // The name carries this run's random code, so ANY visible listing of it on the reopened record is
        // this run's file. A record may list it more than once (a files list and an activity feed).
        const visibleTitles = await attachment(page, uploadedName).allTextContents();
        if (visibleTitles.length > 0) {
          ctx.state.actions.push("Verified " + uploadedName + " after reopening the record.");
          if (run.replayName) await ctx.emit({ kind: "verified", text: run.replayName.slice(0, -4) });
          ctx.finish("passed", "yes", "application", 'The reopened record lists "' + visibleTitles[0].trim() + '".');
          return true;
        }
      }
      return false;
    },

    observe: () => verification === "record" ? Promise.resolve([]) : observeFileInputs(page),

    prompt(_ctx, fileInputs) {
      const playbook = loadedPlaybook();
      const form = verification !== "record";
      return {
        locate: playbookRules(playbook, form ? "Locate (form)" : "Locate (record)"),
        navigate: playbookRules(playbook, "Navigate"),
        act: playbookRules(playbook, form ? "Act (form)" : "Act (record)"),
        observed: ["Native file inputs: " + JSON.stringify(fileInputs.map(({ handle: _handle, ...description }) => description))],
        progress: { uploadedName: run.uploadedName, reopened: run.reopened },
      };
    },

    async act(ctx, action, target, fileInputs) {
      const { state } = ctx;
      if (action.action === "upload_input") {
        const selected = fileInputs.find(input => input.id === action.id);
        if (!selected) {
          ctx.didNotResolve("Choose an id from the observed native file inputs.");
          return "continue";
        }
        if (!run.file) {
          state.status = "needs_pdf";
          state.detail = "Choose the PDF to submit through " + (selected.heading || selected.label || "the selected form") + ".";
          return "return";
        }
        if (run.uploadedName) throw Error("A PDF was already submitted in this run.");
        stage = "submit_file";
        const submit = await prepareNativeUpload(selected.handle, origin, verification === "round_trip");
        // This button is clicked here, not by the loop: it gets the purchase guard too (purchaseGuard.ts).
        const orders = await purchaseGuard(page.url(), submit.button, submit.name, false, ctx.state.testSiteHost);
        if (orders) { ctx.purchase(orders); return "return"; }
        const { filename, replayName } = uniqueName(run.file.name);
        const bytes = run.file.bytes;
        await ctx.emit({ kind: "upload", input: selected.handle, fileName: filename, replayName, bytes });
        await selected.handle.setInputFiles({ name: filename, mimeType: "application/pdf", buffer: bytes }, { timeout: actionTimeout });
        run.replayName = replayName;
        state.actions.push("Selected " + filename + " in " + (selected.heading || selected.label || selected.id) + ".");
        // Named before the click: the button is gone once the form has been posted.
        await ctx.emit({ kind: "submit", button: submit.button });
        const [posted] = await Promise.all([
          page.waitForResponse(response => response.url() === submit.url && response.request().method() === "POST", { timeout: 15000 }),
          submit.button.click({ timeout: actionTimeout }),
        ]);
        run.uploadedName = filename;
        state.actions.push("Submitted the form using " + submit.name + " (HTTP " + posted.status() + ").");
        stage = "confirm_upload";
        await page.waitForLoadState("domcontentloaded", { timeout: 15000 });
        if (new URL(page.url()).origin !== origin) throw Error("The upload result was outside the authorized origin.");
        const uploadResult = page.locator("body");
        const text = await uploadResult.innerText();
        state.screens.push(redactSecrets((await uploadResult.ariaSnapshot({ timeout: actionTimeout })).slice(0, 16000), await markSecrets(page)));
        const resultLine = text.split("\n").map(line => line.trim());
        const { namesFile, rejection: rejected, accepted, confirmation } = nativeFormReceipt(resultLine, filename);
        if (rejected.matched) {
          ctx.finish("failed", "unverified", "application", rejected.matched);
          return "return";
        }
        if (rejected.ambiguous) throw Error("The response included an upload error that could not be linked to " + filename + ".");
        if (!posted.ok() || !namesFile || !confirmation) throw Error("The form response did not explicitly confirm the exact filename " + filename + ".");
        if (verification === "round_trip") {
          stage = "verify_saved_file";
          await ctx.emit({ kind: "unrecorded", what: "the download comparison (a saved test cannot compare downloaded bytes yet)" });
          const downloaded = await compareDownloadedPdf(page, origin, bytes);
          ctx.finish(downloaded.matches ? "passed" : "failed", "unverified", "application", downloaded.matches
            ? "The form confirmed " + filename + " and the downloaded PDF matched SHA-256 " + downloaded.sha256 + "."
            : "The form confirmed " + filename + " but the downloaded bytes did not match the submitted PDF.");
        } else {
          // The saved check asks for the same proof this run accepted, not only the name: a page that
          // reads "Could not upload <name>" shows the name too.
          await ctx.emit({ kind: "verified", text: accepted ? replayName : "Upload: " + replayName });
          if (accepted) await ctx.emit({ kind: "verified", text: accepted });
          ctx.finish("passed", "unverified", "application", confirmation + " The response named " + filename + ".");
        }
        return "return";
      }

      if (action.action === "reopen") {
        if (!run.recordUrl || page.url() !== run.recordUrl || run.reopened) throw Error("Could not reopen the original upload record.");
        if (uploadDialog && await uploadDialog.count() === 1 && await uploadDialog.isVisible()) {
          ctx.note("The dialog for the submitted PDF is still open. Choose its enabled completion button before reopening.");
          return "continue";
        }
        stage = "verify_saved_file";
        await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
        run.reopened = true;
        state.actions.push("Reopened the upload record.");
        await ctx.emit({ kind: "reopen", url: run.recordUrl });
        return "continue";
      }

      // action "upload": the control the model named, already resolved to one visible element.
      if (verification !== "record") {
        ctx.didNotResolve("For a native form, choose upload_input with an observed id.");
        return "continue";
      }
      if (run.uploadedName) throw Error("A PDF was already submitted in this run.");
      if (!await recordText.count()) throw Error("The supplied record identifier was not visible. Use a unique title or record number shown on the record.");
      if (!run.file) {
        state.status = "needs_pdf";
        state.detail = "Choose the PDF to attach to " + run.task.record + ".";
        return "return";
      }
      stage = "submit_file";
      const { filename, replayName } = uniqueName(run.file.name);
      const bytes = run.file.bytes;
      const recordUrl = page.url();
      const [picker] = await Promise.all([page.waitForEvent("filechooser", { timeout: actionTimeout }), target!.click({ timeout: actionTimeout })]);
      if (page.url() !== recordUrl) throw Error("The page changed before the PDF could be attached.");
      // The real file input behind the control, which is what a replay sets the file on. Named
      // BEFORE the file is set: an upload widget may replace its input once it has a file.
      await ctx.emit({ kind: "upload", input: picker.element(), fileName: filename, replayName, bytes });
      await picker.setFiles({ name: filename, mimeType: "application/pdf", buffer: bytes }, { timeout: actionTimeout });
      run.replayName = replayName;
      run.file = undefined;
      run.recordUrl = recordUrl;
      run.uploadedName = filename;
      state.actions.push("Sent " + filename + " for " + run.task.record + ".");
      return "continue";
    },

    report(verdict, saved, source, observed) {
      const recordUrl = run.recordUrl && new URL(run.recordUrl);
      return {
        verdict, saved, source, stage, observed,
        verification, expected,
        record: run.task.record, recordUrl: recordUrl ? recordUrl.origin + recordUrl.pathname : undefined,
        file: run.uploadedName, checkedAt: new Date().toISOString(),
      };
    },

    finished() { run.file = undefined; },
  };
}

let playbook: ReturnType<typeof loadSkill> | undefined;
const loadedPlaybook = () => playbook ??= loadSkill("upload-file");

/** The upload-file skill for one run: its playbook and frontmatter, with the handler that backs it. */
export function uploadFileSkill(page: Page, run: PdfRun, startUrl: string): AgentSkill {
  return { ...loadedPlaybook(), handler: uploadFileHandler(page, run, startUrl) };
}

export function uploadFileTask(run: PdfRun, startUrl: string): AgentTask {
  return {
    kind: "upload_file", goal: run.task.goal, startUrl, scope: "PDF upload task", brief: run.task,
    get turns() { return run.turns; },
    set turns(value: number) { run.turns = value; },
  };
}

