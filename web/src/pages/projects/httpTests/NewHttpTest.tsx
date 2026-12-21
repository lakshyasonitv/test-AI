import { useId, useState } from "react";
import { importCurl, importPostman, importOpenApi } from "../../../../../src/apiTest/http/importers";
import type { Imported } from "../../../../../src/apiTest/http/schema";

type Way = "type" | "curl" | "postman" | "openapi";
const MAX_FILE = 5 * 1024 * 1024;

/**
 * "New test": three ways in. All three panels stay mounted (only hidden), so switching between them loses nothing. Importing
 * happens in this browser: a pasted secret is read here and goes no further than the Variables card's memory.
 */
export function NewHttpTest({ baseUrl, openApiEnabled, onType, onImported }: { baseUrl: string; openApiEnabled: boolean; onType: () => void; onImported: (r: Imported, what: string) => void }) {
  const uid = useId();
  const [way, setWay] = useState<Way>("type");
  const [curl, setCurl] = useState("");
  const [apiBase, setApiBase] = useState(baseUrl);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const ways: [Way, string][] = [["type", "Type a request"], ["curl", "Paste cURL"], ["postman", "Add collections"]];
  if (openApiEnabled) ways.push(["openapi", "Import OpenAPI"]);

  const fromOpenApi = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (!/\.json$/i.test(file.name) || file.size > MAX_FILE) throw new Error("Choose an OpenAPI 3 JSON file up to 5 MB.");
      const result = importOpenApi(JSON.parse(await file.text()), apiBase.trim());
      if (!result.tests.length) throw new Error(result.notes[0] ?? "No supported operations were found.");
      onImported(result, "the OpenAPI document");
      setMsg({ text: `${result.tests.length} drafts added for review.`, error: false });
    } catch (e) {
      setMsg({ text: e instanceof SyntaxError ? "That file is not valid JSON." : e instanceof Error ? e.message : "Could not import this document.", error: true });
    }
  };

  const fromCurl = () => {
    try {
      const r = importCurl(curl);
      if (!r.tests.length) { setMsg({ text: r.notes[0] ?? "No request was found in that text.", error: true }); return; }
      onImported(r, "the cURL command");
      setCurl(""); // a pasted token is already in the Variables card; the text is not kept
      setMsg({ text: "Added to the drafts below.", error: false });
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : "That cURL command could not be read.", error: true }); }
  };
  const fromFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.json$/i.test(file.name)) { setMsg({ text: "Choose a .json file exported from Postman.", error: true }); return; }
    if (file.size > MAX_FILE) { setMsg({ text: "That file is over 5 MB. Export a smaller collection.", error: true }); return; }
    let json: unknown;
    try { json = JSON.parse(await file.text()); } catch { setMsg({ text: "That file is not valid JSON.", error: true }); return; }
    try {
      const r = importPostman(json);
      if (!r.tests.length && !r.vars.length) { setMsg({ text: r.notes[0] ?? "Nothing to import was found in that file.", error: true }); return; }
      onImported(r, "the Postman file");
      setMsg({ text: r.tests.length ? "Added to the drafts below." : "Only variables were found; they are in the Variables card.", error: false });
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : "That file could not be read as a Postman export.", error: true }); }
  };

  return (
    <div data-dash="card">
      <div data-dash="card-head"><h2>Manual requests</h2></div>
      <div role="tablist" aria-label="How to make a test" className="rx-api-add" style={{ marginBottom: 10 }}>
        {ways.map(([k, label]) => <button key={k} type="button" role="tab" id={`${uid}-t-${k}`} aria-controls={`${uid}-p-${k}`} className="dl-btn-inline" aria-selected={way === k} aria-pressed={way === k} onClick={() => { setWay(k); setMsg(null); }}>{label}</button>)}
      </div>
      <div role="tabpanel" id={`${uid}-p-type`} aria-labelledby={`${uid}-t-type`} hidden={way !== "type"} className="rx-api-form">
        <div className="hrow-meta">Write the method, the address, any headers and a body yourself. A draft opens below with the project's address filled in.</div>
        <button type="button" className="run-btn" onClick={onType}>Add a request</button>
      </div>
      <div role="tabpanel" id={`${uid}-p-curl`} aria-labelledby={`${uid}-t-curl`} hidden={way !== "curl"} className="rx-api-form">
        <label htmlFor={`${uid}-curl`}>A cURL command</label>
        <textarea id={`${uid}-curl`} className="project-form-input" rows={5} spellCheck={false} autoComplete="off" placeholder="curl 'https://api.example.com/users' -H 'accept: application/json'" value={curl} onChange={(e) => setCurl(e.target.value)} />
        <div className="hrow-meta">In Chrome: DevTools &gt; Network &gt; right-click a request &gt; Copy &gt; Copy as cURL. It is read in this browser; a token in it goes to the Variables card, not to the server.</div>
        <button type="button" className="run-btn" disabled={!curl.trim()} onClick={fromCurl}>Make a test from it</button>
      </div>
      <div role="tabpanel" id={`${uid}-p-postman`} aria-labelledby={`${uid}-t-postman`} hidden={way !== "postman"} className="rx-api-form">
        <label htmlFor={`${uid}-file`}>A Postman collection or environment file (.json, up to 5 MB)</label>
        <input id={`${uid}-file`} type="file" accept=".json,application/json" onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="hrow-meta">Collections and environment files both work. Postman scripts are never run: what they checked is shown as notes, and you decide what to expect.</div>
      </div>
      {openApiEnabled && <div role="tabpanel" id={`${uid}-p-openapi`} aria-labelledby={`${uid}-t-openapi`} hidden={way !== "openapi"} className="rx-api-form">
        <label htmlFor={`${uid}-api-base`}>API base URL</label>
        <input id={`${uid}-api-base`} className="project-form-input" value={apiBase} onChange={(e) => setApiBase(e.target.value)} placeholder="https://api.example.com/v1" />
        <label htmlFor={`${uid}-openapi-file`}>OpenAPI 3 document (.json, up to 5 MB)</label>
        <input id={`${uid}-openapi-file`} type="file" accept=".json,application/json" disabled={!apiBase.trim()} onChange={(e) => { void fromOpenApi(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="hrow-meta">The chosen base URL is combined with each path. Fill in variables and request bodies during review. References are not fetched.</div>
      </div>}
      {msg && <p className={msg.error ? "team-error" : "team-ok"} role={msg.error ? "alert" : "status"}>{msg.text}</p>}
    </div>
  );
}
