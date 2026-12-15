import { useEffect, useState } from "react";
import { loadHealth } from "./identity";

/** HTTP_API_TESTS_ENABLED on the server (health field `httpApiTests`). False until known, so nothing flashes in and out. */
export function useHttpApiTests(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { loadHealth().then((h) => setOn(h.httpApiTests === true)).catch(() => {}); }, []);
  return on;
}
