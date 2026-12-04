import { useState } from "react";
import type { ExploreMap } from "../../../../../src/explore/map";
import { suggest } from "../../../../../src/explore/suggest";

const GROUPS = [["normal", "Normal"], ["validation", "Validation"], ["edge", "Edge"]] as const;

/** Suggested cases from the map: evidence chips, expected outcome, inputs for what is missing. Running comes in slice 7. */
export function ExploreCases({ map, onPick }: { map: ExploreMap; onPick: (entryId: string) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const all = suggest(map);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const label = (id: string) => map.entries.find((e) => e.id === id)?.label ?? id;
  return <section className="panel rx-ag-section" aria-label="Suggested cases">
    <h2>Suggested cases ({all.length})</h2>
    {!all.length && <p className="rx-ag-hint">Suggestions appear once the map has forms, validation or a flow.</p>}
    {GROUPS.map(([kind, title]) => { const list = all.filter((s) => s.kind === kind); return list.length > 0 && <div key={kind}>
      <h3>{title}</h3>
      <ul className="rx-ag-list">{list.map((s) => <li key={s.id}>
        <label><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /> <b>{s.title}</b></label>
        <span>{s.expect ? `Expect: ${s.expect.type === "text_visible" ? `"${s.expect.text}" visible` : s.expect.type === "element_visible" ? `${s.expect.name} visible` : `URL contains ${s.expect.value}`}` : "Expected result not known yet"}</span>
        <span>Evidence: {s.evidence.entries.map((id) => <button key={id} type="button" className="rx-ag-entry" onClick={() => onPick(id)}>{label(id)}</button>)}</span>
        {s.needs.map((n) => <label key={n.name} className="rx-ag-hint">{n.name} ({n.why}){" "}
          <input type={n.secret ? "password" : "text"} value={inputs[n.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [n.name]: e.target.value })} /></label>)}
      </li>)}</ul>
    </div>; })}
    <button type="button" disabled title="Running selected cases arrives in the next slice">Run selected ({picked.size})</button>
  </section>;
}
