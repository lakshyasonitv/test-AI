import { useEffect, useState } from "react";
import { loadHealth } from "./identity";

/** API_TESTS_ENABLED on the server (health field `apiTests`). False until known, so nothing flashes in and out. */
export function useApiTests(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { loadHealth().then((h) => setOn(h.apiTests === true)).catch(() => {}); }, []);
  return on;
}
