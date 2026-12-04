/** PURE: case suggestions built from map evidence. No model, no disk, never stored. */
import type { ExploreMap, FrontierItem, MapEntry, Transition } from "./map.js";

export interface Suggestion {
  id: string;
  kind: "normal" | "validation" | "edge";
  title: string;
  evidence: { entries: string[]; transitions: string[]; states: string[]; shots: string[] };
  path: string;
  steps: { fill?: { field: string; value: string | { input: string } }; click?: string; check?: string }[];
  expect: { type: "text_visible"; text: string } | { type: "element_visible"; role: string; name: string } | { type: "url_contains"; value: string } | null;
  needs: { name: string; why: string; secret: boolean }[];
}

const COUPON = /coupon|promo|voucher|discount code|gift card/i;

export function suggest(map: ExploreMap): Suggestion[] {
  const out: Suggestion[] = [];
  const entry = (id: string) => map.entries.find((e) => e.id === id);
  const trans = (id: string) => map.transitions.find((t) => t.id === id);
  const clicks = (t?: Transition) => (t?.actions ?? []).map((click) => ({ click }));
  const add = (s: Omit<Suggestion, "evidence"> & { entries: string[]; transitions?: string[]; states?: string[] }) => {
    const { entries, transitions = [], states = [], ...rest } = s;
    out.push({ ...rest, evidence: { entries, transitions, states, shots: entries.flatMap((id) => entry(id)?.shot ?? []) } });
  };
  const head = (e?: MapEntry) => (e?.heads[0] ? { type: "text_visible" as const, text: e.heads[0] } : null);
  const needsText = [{ name: "expected result text", why: "no outcome was observed for this case", secret: false }];

  for (const e of map.entries) {
    const t = trans(e.from ?? "");
    const item = map.frontier.find((i) => i.id === t?.item);
    if (t && item?.via.length && !t.commits) {
      add({ id: `reach:${e.id}`, kind: "normal", title: `Reach ${e.label}`, entries: [t.from, e.id], transitions: [t.id], path: t.from, steps: clicks(t), expect: head(e), needs: head(e) ? [] : needsText });
    }
    if (t?.commits) {
      add({ id: `flow:${e.id}`, kind: "normal", title: `Complete the flow to ${e.label}`, entries: [t.from, e.id], transitions: [t.id], path: t.from, steps: clicks(t), expect: head(e), needs: head(e) ? [] : needsText });
    }
    const coupon = e.fields.filter((f) => COUPON.test(f.name));
    for (const s of e.states) {
      const by = trans(s.by);
      const hit = (f: string) => by?.actions.join(" ").toLowerCase().includes(f.toLowerCase());
      const cf = coupon.find((f) => hit(f.name));
      if (s.kind === "validation" && !cf && s.errors.length) {
        add({ id: `required:${s.id}`, kind: "validation", title: `Submit ${e.label} with problems`, entries: [e.id], transitions: by ? [by.id] : [], states: [s.id], path: e.id,
          steps: clicks(by), expect: { type: "text_visible", text: s.errors[0] }, needs: [] });
      }
      if (s.kind === "reveal") {
        const f = e.fields.find((x) => x.revealedBy === s.id);
        if (f) add({ id: `reveal:${s.id}`, kind: "normal", title: `${f.name} appears on ${e.label}`, entries: [e.id], transitions: by ? [by.id] : [], states: [s.id], path: e.id,
          steps: clicks(by), expect: { type: "element_visible", role: f.role, name: f.name }, needs: [] });
      }
    }
    for (const f of coupon) {
      const apply = e.controls.find((c) => /apply|redeem/i.test(c.name))?.name;
      const bad = e.states.find((s) => s.kind === "validation" && s.errors.length && trans(s.by)?.actions.join(" ").toLowerCase().includes(f.name.toLowerCase()));
      const stepsWith = (value: { input: string } | string) => [{ fill: { field: f.name, value } }, ...(apply ? [{ click: apply }] : [])];
      add({ id: `coupon-invalid:${e.id}:${f.name}`, kind: "edge", title: `Invalid ${f.name}`, entries: [e.id], transitions: bad ? [bad.by] : [], states: bad ? [bad.id] : [], path: e.id,
        steps: stepsWith("INVALID-CODE"), expect: bad ? { type: "text_visible", text: bad.errors[0] } : null,
        needs: bad ? [] : [{ name: "message for an invalid code", why: "no rejection message was observed", secret: false }] });
      add({ id: `coupon-valid:${e.id}:${f.name}`, kind: "edge", title: `Valid ${f.name}`, entries: [e.id], path: e.id, steps: stepsWith({ input: "valid coupon code" }), expect: null,
        needs: [{ name: "valid coupon code", why: "the exploration could not know a working code", secret: true },
          { name: "expected discount text", why: "the discount shown is the pass condition", secret: false }] });
    }
  }
  for (const i of map.frontier.filter((x): x is FrontierItem => x.status === "blocked" && !!x.unlock)) {
    const target = entry(i.into ?? "");
    const label = i.label ?? i.control?.name ?? i.fields?.join(", ") ?? i.key;
    add({ id: `blocked:${i.id}`, kind: "normal", title: `${label} on ${entry(i.entry)?.label ?? i.entry}`, entries: [i.entry, ...(target ? [target.id] : [])], path: i.entry,
      steps: i.choices?.length ? [...i.choices.map((c) => ({ check: c })), { fill: { field: i.unlock!, value: { input: i.unlock! } } }] : [{ click: label }], expect: head(target), needs: [{ name: i.unlock!, why: i.why ?? "needed to get past this step", secret: /card|cvv|password|otp/i.test(i.unlock!) }, ...(head(target) ? [] : needsText)] });
  }
  return out;
}
