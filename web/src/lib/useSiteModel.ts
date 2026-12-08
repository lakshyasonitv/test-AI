import { useEffect, useState } from "react";
import { loadHealth } from "./identity";

/** SITE_MODEL_ENABLED on the server (health field `siteModel`). False until known, so nothing flashes in and out. */
export function useSiteModel(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { loadHealth().then((h) => setOn(h.siteModel === true)).catch(() => {}); }, []);
  return on;
}
