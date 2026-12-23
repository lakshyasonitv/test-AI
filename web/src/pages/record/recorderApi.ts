import { acctFetch, acctJson, jsonBody } from "../../lib/session";
import type { PdfTrialReport } from "../../../../src/schema/pdfTrialReport";
import type { ExploreSummary } from "../../../../src/explore/map";
import type { LoginKey, SiteModel } from "../../../../src/explore/siteModel";

/** What GET /api/recordings/:id (and every input call) answers. */
export interface RecState {
  id: string;
  projectId: string;
  url: string;
  title: string;
  viewport: { width: number; height: number };
  frameSeq: number;
  trial?: {status:string; screens:string[]; actions:string[]; pending:{title:string}[]; firstActionMs:number|null; detail:string; report?:PdfTrialReport; modelTurns?:{prompt:string; response?:unknown}[]; replayGaps?:string[]; question?:{kind:"ask"|"stuck"|"confirm"|"purchase"; text:string; options:string[]; candidates?:{id:string; kind:"url"|"heading"|"element"|"text"; label:string}[]; evidence?:string[]}; proposedChecks?:SuccessCheck[]; approvedChecks?:SuccessCheck[]; checkResults?:{check:string; met:boolean; evidence:string}[]; confirmedText?:string; pauseRequested?:boolean; testSiteHost?:string; memoryNote?:string; answers?:{question:string; answer:string; ticked?:string[]}[]; goalSteps?:{name:string; done:boolean}[]; explore?:ExploreSummary; /** AGENT_RUN_TALK: the agent's own words about its last action (display only), and what the person sent. */ intent?:{action:string; why:string; next:string}; intentLog?: { at: number; why: string }[]; notes?:{text:string; at:number}[]};
  /** AGENT_RUN_TALK: the stored site map this run was given as a hint. */
  siteMap?: { login: "visitor" | "signed-in"; revision: string; lines: number; target?: string; route?: string[] };
  checkMode: boolean;
  uploadMode: boolean;
  steps: { id: string; text: string }[];
  pendingSelect: { options: { value: string; label: string }[] } | null;
  pendingUpload: { accept: string; multiple: boolean; mode: "input" | "drop" } | null;
  notices: string[];
  /** PERSONAS_ENABLED: who the next steps are done by; the persona whose login is being recorded. */
  persona?: string | null;
  loginFor?: string | null;
  /** True once a persona has recorded a step: the default user can no longer take over. */
  personaStepRecorded?: boolean;
  personas?: { name: string; loginSteps: string[] }[];
  /** What code chose for an agent run: "general" or "upload_file" (the page never asks). */
  taskKind?: string;
}

/** The fixed vocabulary of success checks (src/agent/checks.ts). */
export type SuccessCheck =
  | { type: "text_visible"; text: string }
  | { type: "element_visible"; role: string; name: string }
  | { type: "url_contains"; value: string }
  | { type: "element_text"; role: string; name: string; text: string }
  | { type: "count"; role: string; name: string; n: number };

export type RecInput =
  | { type: "click"; x: number; y: number }
  | { type: "text"; text: string }
  | { type: "key"; key: string }
  | { type: "scroll"; dy: number; dx?: number; x?: number; y?: number }
  | { type: "navigate"; url: string }
  | { type: "back" }
  | { type: "select"; value: string };

const base = (id: string) => `/api/recordings/${encodeURIComponent(id)}`;

/** Explore options. The login is sent once for this run and kept in memory on the server; the browser never stores it. */
export interface ExploreOptions { budget?: { minutes: number }; login?: { username: string; password: string }; seed?: LoginKey }
export const startRecording = (projectId: string, url: string, demo = false, pdfTask?: {goal:string; record:string; verification?:PdfTrialReport['verification']; kind?:"fill_form"|"upload_file"|"general"|"auto"|"explore"; checks?:SuccessCheck[]; explore?:ExploreOptions; siteMap?:boolean; siteMapTarget?:string}) =>
  acctJson<{ recordingId: string }>("/api/recordings", jsonBody("POST", { projectId, url, demo, pdfTask }));
/** "Test site: orders and payments here are not real" (src/agent/purchaseGuard.ts). Read by anyone on the project; only an admin can change it. */
export interface TestSite { enabled: boolean; host: string; enabledBy: string | null; enabledAt: string | null }
export const getTestSite = (projectId: string) => acctJson<{ testSite: TestSite }>(`/api/projects/${encodeURIComponent(projectId)}/test-site`);
export const setTestSite = (projectId: string, enabled: boolean, host = "") => acctJson<{ testSite: TestSite }>(`/api/projects/${encodeURIComponent(projectId)}/test-site`, jsonBody("PUT", { enabled, host }));
/** The stored site model of a project (by project, not by run). `logins` lists the models that exist. */
export const getSiteModel = (projectId: string, login?: LoginKey) =>
  acctJson<{ model: SiteModel | null; logins: LoginKey[] }>(`/api/projects/${encodeURIComponent(projectId)}/site-model${login ? `?login=${login}` : "?latest=true"}`);
/** The stored site map as a pick list for a goal run (AGENT_SITE_MAP). `enabled` is the server's flag; an empty `screens` means no map for this site. */
export interface SiteScreens { enabled: boolean; revision: string | null; updatedAt: string | null; login: LoginKey | null; logins: LoginKey[]; screens: { id: string; name: string; route: string; reachable: boolean; heads: string[]; via: string[] }[] }
export const getSiteScreens = (projectId: string, origin: string) =>
  acctJson<SiteScreens>(`/api/projects/${encodeURIComponent(projectId)}/site-model/screens?origin=${encodeURIComponent(origin)}`);
export const getSiteRoute = (projectId: string, login: LoginKey, screen: string, origin: string) =>
  acctJson<{ steps: string[] } | { blocked: string }>(`/api/projects/${encodeURIComponent(projectId)}/site-model/route?login=${login}&screen=${encodeURIComponent(screen)}&origin=${encodeURIComponent(origin)}`);
export const supplyPdf = (id: string, file: File) => acctJson<RecState>(
  `${base(id)}/pdf?name=${encodeURIComponent(file.name)}`,
  {method:"POST", headers:{"Content-Type":file.type === "application/pdf" ? "application/pdf" : "application/octet-stream"}, body:file},
);
export const continueTrial = (id: string) => acctJson<RecState>(`${base(id)}/continue`, jsonBody("POST", {}));
export const pauseTrial = (id: string) => acctJson<RecState>(`${base(id)}/pause`, jsonBody("POST", {}));
export const handBack = (id: string) => acctJson<RecState>(`${base(id)}/handback`, jsonBody("POST", {}));
/** The test inputs an explore run was blocked on (a card number). The server never logs the values. */
export const supplyExploreInputs = (id: string, inputs: Record<string, string>) => acctJson<RecState>(`${base(id)}/explore/inputs`, jsonBody("POST", { inputs }));
export const answerTrial = (id: string, answer: string, remember = false, ticked?: string[]) => acctJson<RecState>(`${base(id)}/answer`, jsonBody("POST", { answer, remember, ticked }));
/** AGENT_RUN_TALK: a message the agent reads at its next step. */
export const sendNote = (id: string, text: string, remember = false) => acctJson<RecState>(`${base(id)}/note`, jsonBody("POST", { text, remember }));
export const approveChecks = (id: string, checks: SuccessCheck[]) => acctJson<RecState>(`${base(id)}/checks`, jsonBody("POST", { checks }));
export const getState = (id: string) => acctJson<RecState>(base(id));
export const sendInput = (id: string, events: RecInput[]) => acctJson<RecState>(`${base(id)}/input`, jsonBody("POST", { events }));
export async function uploadRecordingFiles(id: string, files: File[]): Promise<RecState> {
  if (!files.length) throw new Error("Choose at least one file");
  let state: RecState | null = null;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const res = await acctFetch(`${base(id)}/upload`, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "x-file-name": encodeURIComponent(file.name),
        "x-file-type": file.type || "application/octet-stream",
        "x-upload-final": i === files.length - 1 ? "true" : "false",
      },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
    state = data as RecState;
  }
  return state!;
}
export const setCheckMode = (id: string, on: boolean) => acctJson<RecState>(`${base(id)}/check-mode`, jsonBody("POST", { on }));
export const setUploadMode = (id: string, on: boolean) => acctJson<RecState>(`${base(id)}/upload-mode`, jsonBody("POST", { on }));
export const undoStep = (id: string) => acctJson<RecState>(`${base(id)}/undo`, jsonBody("POST", {}));
export const saveRecording = (id: string, body: { title: string; suiteId?: string; steps: string[] }) =>
  acctJson<{ id: string; projectId: string }>(`${base(id)}/save`, jsonBody("POST", body));
export const switchPersona = (id: string, name: string | null) =>
  acctJson<RecState>(`${base(id)}/persona`, jsonBody("POST", { name }));
export const finishPersonaLogin = (id: string) =>
  acctJson<RecState>(`${base(id)}/persona/done`, jsonBody("POST", {}));
export const getScript = (id: string, title: string) =>
  acctJson<{ spec: string }>(`${base(id)}/script${title ? `?title=${encodeURIComponent(title)}` : ""}`);
export const stopRecording = (id: string) =>
  acctFetch(base(id), { method: "DELETE", keepalive: true }).catch(() => null);

/** The newest screen after `after`, as an object URL the caller must revoke; null when unchanged. */
export async function fetchFrame(id: string, after: number): Promise<{ url: string; seq: number } | null> {
  const res = await acctFetch(`${base(id)}/frame?after=${after}`);
  if (res.status === 204 || !res.ok) return null;
  const seq = Number(res.headers.get("X-Frame-Seq") ?? after + 1);
  return { url: URL.createObjectURL(await res.blob()), seq };
}

/** Run the picked suggested cases in the background (a new run, no model calls). `blocked` lists cases missing input; those are not run. */
export interface ExploreCaseRun { runId: string; blocked: { id: string; needs: string[] }[] }
export const runExploreCases = (runId: string, body: { ids: string[]; inputs: Record<string, string>; caseInputs?: Record<string, Record<string, string>>; creds?: { username: string; password: string } }) =>
  acctJson<ExploreCaseRun>(`/api/explore/${encodeURIComponent(runId)}/cases`, jsonBody("POST", body));
/** Re-run the saved cases exactly as saved, with the AI off. */
export const replayExploreCases = (runId: string, body: { secret?: string; creds?: { username: string; password: string } }) =>
  acctJson<ExploreCaseRun>(`/api/explore/${encodeURIComponent(runId)}/cases/replay`, jsonBody("POST", body));

/** A file the explorer wrote under runs/<runId>/explore/ (map.json, turns/<n>.json), through the guarded run route. */
export const fetchExploreFile = async <T,>(runId: string, rel: string): Promise<T> => {
  const res = await acctFetch(`/runs/${encodeURIComponent(runId)}/explore/${rel}`);
  if (!res.ok) throw new Error(`${rel}: ${res.status}`);
  return res.json() as Promise<T>;
};
