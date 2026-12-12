import { describe, expect, it } from "vitest";
import { judgeReply } from "../src/bench/score.js";
import { take, type ChooserState } from "../src/bench/cassette.js";

/** A strict reply is {"a": {...}} with null for each unused key; the scorecard judges it as the loop reads it. */
const tools = ["click", "plan"];
const strict = { a: { action: "click", role: "button", name: "Next", nth: null } };

describe("the bench judges a strict reply", () => {
  it("as valid, with its kind", () => {
    expect(judgeReply(strict, tools, false)).toEqual({ valid: true, kind: "click" });
  });
  it("and a plain reply as before", () => {
    expect(judgeReply({ action: "click", role: "button", name: "Next" }, tools, false)).toEqual({ valid: true, kind: "click" });
    expect(judgeReply({ action: "click", role: "button" }, tools, false)).toEqual({ valid: false, kind: "click" });
    expect(judgeReply({ a: { action: "fly" } }, tools, false)).toEqual({ valid: false, kind: "invalid" });
  });
  it("through take(), the way a recording is replayed", () => {
    const state: ChooserState = { calls: 0, tokens: 0, missing: false, pastEnd: false, threw: false, models: new Set(), log: [] };
    take(state, { content: JSON.stringify(strict), tokens: 3 } as never, tools, false);
    expect(state.log[0]).toMatchObject({ valid: true, kind: "click" });
  });
});
