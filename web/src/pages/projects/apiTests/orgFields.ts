import { useCallback, useRef, useState } from "react";
import type { DraftAnswer } from "../../../../../src/apiTest/schema";
import { api } from "../../../lib/api";
import { JSON_HEADERS } from "../../../lib/library";
import { mergeAnswer, NO_ORG, type OrgFields } from "./scenarioLogic";

/**
 * The fields of every object a scenario touches, loaded with the ordinary draft route ({ connectionId, object }: no text,
 * so no AI call). `take` records an answer that came another way (a suggestion); `load` asks for one object that is not here yet.
 */
export function useOrgFields(projectId: string, connectionId: string) {
  const ref = useRef<OrgFields>(NO_ORG);
  const [org, setOrg] = useState<OrgFields>(NO_ORG);
  const inflight = useRef(new Map<string, Promise<OrgFields>>());

  const take = useCallback((object: string, a: DraftAnswer, fresh = false): OrgFields => {
    ref.current = mergeAnswer(fresh ? NO_ORG : ref.current, object, a);
    setOrg(ref.current);
    return ref.current;
  }, []);

  /** Resolves with everything known after the answer. Rejects when the org could not be asked. */
  const load = useCallback((object: string): Promise<OrgFields> => {
    if (ref.current.fields[object]?.length) return Promise.resolve(ref.current);
    const key = `${connectionId}|${object}`;
    const going = inflight.current.get(key);
    if (going) return going;
    const p = api<DraftAnswer>(`/api/projects/${encodeURIComponent(projectId)}/api-tests/draft`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ connectionId, object }),
    }).then((a) => take(object, a)).finally(() => { inflight.current.delete(key); });
    inflight.current.set(key, p);
    return p;
  }, [projectId, connectionId, take]);

  return { org, take, load };
}
