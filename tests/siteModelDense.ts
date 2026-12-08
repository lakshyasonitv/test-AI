import type { SiteModel } from "../src/explore/siteModel.js";

/** Throws naming the first id that breaks the dense-id invariant: entries s1..sN, transitions t1..tN, frontier items i1..iN, in array order. */
export function assertDense(model: SiteModel): void {
  const check = (prefix: string, ids: string[]) => {
    const bad = ids.findIndex((id, n) => id !== prefix + (n + 1));
    if (bad >= 0) throw new Error(`id ${ids[bad]} at position ${bad + 1} should be ${prefix}${bad + 1}`);
  };
  check("s", model.map.entries.map((e) => e.id));
  check("t", model.map.transitions.map((t) => t.id));
  check("i", model.map.frontier.map((i) => i.id));
}
