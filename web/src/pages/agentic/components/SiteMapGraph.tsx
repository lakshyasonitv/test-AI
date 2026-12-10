import { useEffect, useMemo, useRef, useState } from "react";
import type { ExploreMap } from "../../../../../src/explore/map";
import { siteGraph, type GraphNode } from "../../../../../src/explore/siteGraph";

/**
 * The site map as a picture (SITE_MAP_GRAPH_ENABLED): a box per screen with its screenshot, a line per way between screens. It fits the
 * panel on load and on resize until the person moves it; drag to move, Ctrl + scroll or the buttons to zoom. Hovering or focusing a box
 * lights it and its neighbours and dims the rest. A click picks the screen (ExploreView shows its evidence below).
 */
type View = { k: number; tx: number; ty: number };
const WORD = { ok: "Explored", attention: "Needs you", broken: "Broken link" } as const;
const ICON = { ok: "✓", attention: "!", broken: "✕" } as const;

export function SiteMapGraph({ map, sel, onPick, stale }: { map: ExploreMap; sel: string; onPick: (id: string, force?: boolean) => void; stale?: Set<string> }) {
  const g = useMemo(() => siteGraph(map), [map]);
  const wrap = useRef<HTMLDivElement>(null);
  const port = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ k: 1, tx: 0, ty: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const moved = useRef(false);
  const [hot, setHot] = useState("");
  const [menu, setMenu] = useState(true);
  const [q, setQ] = useState("");
  // The state or view box last clicked. A state box shares its screen's entry id, so the screen alone cannot say which box is picked.
  const [kid, setKid] = useState("");
  useEffect(() => { setKid((k) => (k && sel && g.nodes.find((x) => x.id === k)?.entries[0] === sel ? k : "")); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const byId = useMemo(() => new Map(g.nodes.map((n) => [n.id, n])), [g]);
  const tops = useMemo(() => g.nodes.filter((n) => !n.parent), [g]);
  const selNode = tops.find((n) => n.entries.includes(sel));
  const edges = menu ? g.edges : g.edges.filter((e) => e.kind !== "menu");
  const hasMenu = g.edges.some((e) => e.kind === "menu");

  const fitBox = (x0: number, y0: number, x1: number, y1: number, w = size.w, h = size.h) => {
    if (!w || !h) return;
    const pad = 32;
    const k = Math.min(1.25, Math.max(0.2, Math.min((w - pad) / (x1 - x0), (h - pad) / (y1 - y0))));
    setView({ k, tx: (w - (x1 - x0) * k) / 2 - x0 * k, ty: (h - (y1 - y0) * k) / 2 - y0 * k });
  };
  const fitAll = (w?: number, h?: number) => fitBox(0, 0, g.width, g.height, w, h);
  /** Zoom to a screen and the screens it links with. */
  const focus = (n: GraphNode) => {
    const near = [n, ...g.nodes.filter((c) => c.parent === n.id), ...g.edges.filter((e) => e.from === n.id || e.to === n.id).map((e) => byId.get(e.from === n.id ? e.to : e.from)!)];
    moved.current = true;
    fitBox(Math.min(...near.map((x) => x.x)) - 24, Math.min(...near.map((x) => x.y)) - 24,
      Math.max(...near.map((x) => x.x + x.w)) + 24, Math.max(...near.map((x) => x.y + x.h)) + 24);
  };

  useEffect(() => {
    const el = port.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = e.contentRect.width, h = e.contentRect.height;
      setSize({ w, h });
      if (!moved.current) fitAll(w, h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [g]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!moved.current) fitAll(); }, [g.width, g.height]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = (f: number, cx: number, cy: number) => {
    moved.current = true;
    setView((v) => { const k = Math.min(2.5, Math.max(0.15, v.k * f)); return { k, tx: cx - ((cx - v.tx) * k) / v.k, ty: cy - ((cy - v.ty) * k) / v.k }; });
  };
  // React's onWheel is passive, so preventDefault needs a native listener. Plain scrolling still scrolls the page.
  useEffect(() => {
    const el = port.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // What is lit: a hovered or focused box and its neighbours, else the search hits.
  const needle = q.trim().toLowerCase();
  const hits = needle ? tops.filter((n) => `${n.label} ${n.path} ${n.views.map((v) => v.label).join(" ")}`.toLowerCase().includes(needle)) : [];
  const litEdges = hot ? edges.filter((e) => e.from === hot || e.to === hot) : [];
  const litNodes = hot ? new Set([hot, ...litEdges.flatMap((e) => [e.from, e.to])]) : needle ? new Set(hits.map((n) => n.id)) : null;
  const litEdgeIds = new Set(litEdges.map((e) => e.id));

  const attention = tops.filter((n) => n.status !== "ok");
  const shot = (n: GraphNode) => `/runs/${encodeURIComponent(n.shotRun ?? map.runId)}/explore/${n.shot}`;
  const btn = (f: number) => zoomAt(f, size.w / 2, size.h / 2);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : wrap.current?.requestFullscreen())?.catch(() => {});

  return <div className="rx-ag-gwrap" ref={wrap}>
    <div className="rx-ag-gbar">
      <input type="search" className="rx-ag-gsearch" placeholder="Find a screen" aria-label="Find a screen" value={q}
        onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { onPick(hits[0].id); focus(hits[0]); } }} />
      {needle && <span className="rx-ag-hint">{hits.length ? `${hits.length} found, Enter opens the first` : "No screen matches"}</span>}
      <span className="rx-ag-gspace" />
      {hasMenu && <button type="button" className="dl-btn-inline" aria-pressed={menu} onClick={() => setMenu(!menu)}>Menu links</button>}
      <button type="button" className="dl-btn-inline" aria-label="Zoom out" onClick={() => btn(1 / 1.25)}>−</button>
      <button type="button" className="dl-btn-inline" aria-label="Zoom in" onClick={() => btn(1.25)}>+</button>
      <button type="button" className="dl-btn-inline" onClick={() => { moved.current = false; fitAll(); }}>Fit</button>
      <button type="button" className="dl-btn-inline" onClick={full}>Full screen</button>
    </div>
    <div className="rx-ag-gview" ref={port} role="group" aria-label={`Site map: ${tops.length} screens, ${g.edges.length} links`}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        drag.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        moved.current = true;
        setView((v) => ({ ...v, tx: d.tx + e.clientX - d.x, ty: d.ty + e.clientY - d.y }));
      }}
      onPointerUp={() => { drag.current = null; }}>
      <div className={`rx-ag-gworld${litNodes ? " rx-ag-gdim" : ""}`}
        style={{ width: g.width, height: g.height, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.k})` }}>
        <svg width={g.width} height={g.height} aria-hidden="true">
          <defs>{(["page", "menu", "signin", "state"] as const).map((k) =>
            <marker key={k} id={`rx-ag-ar-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className={`rx-ag-garrow-${k}`} /></marker>)}</defs>
          {edges.map((e) => <path key={e.id} d={e.d} markerEnd={`url(#rx-ag-ar-${e.kind})`}
            className={`rx-ag-gedge rx-ag-gedge-${e.kind}${e.inferred ? " rx-ag-gguess" : ""}${litEdgeIds.has(e.id) ? " rx-ag-gon" : ""}`} />)}
          {edges.filter((e) => e.label && e.kind !== "state" && (e.kind !== "menu" || litEdgeIds.has(e.id))).map((e) =>
            <text key={e.id} x={e.lx} y={e.ly + 4} textAnchor={e.anchor} className={`rx-ag-glabel${litEdgeIds.has(e.id) ? " rx-ag-gon" : ""}`}>
              {e.label.length > 22 ? e.label.slice(0, 21) + "…" : e.label}</text>)}
        </svg>
        {g.nodes.map((n) => {
          if (n.parent) return <button key={n.id} type="button" data-kind={n.child} aria-pressed={kid === n.id}
            className={`rx-ag-gnode rx-ag-gchild${litNodes?.has(n.id) ? " rx-ag-gon" : ""}`}
            style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
            aria-label={`${n.child === "view" ? "View" : "State"}: ${n.label}${n.via ? `, after ${n.via}` : ""}`}
            onClick={() => { setKid(n.id); onPick(n.entries[0], true); }} onMouseEnter={() => setHot(n.id)} onMouseLeave={() => setHot("")}
            onFocus={() => setHot(n.id)} onBlur={() => setHot("")}>
            <span className="rx-ag-gshot">{n.shot && <img src={shot(n)} alt="" loading="lazy" draggable={false} />}</span>
            <span className="rx-ag-gtext">
              <span className="rx-ag-gname" title={n.label}>{n.label}</span>
              <span className="rx-ag-gpath" title={n.via}>{n.via ? `after ${n.via}` : n.child === "view" ? "view" : "state"}</span>
            </span>
          </button>;
          const isStale = !!stale && n.entries.some((id) => stale.has(id));
          const outN = g.edges.filter((e) => e.from === n.id).length, inN = g.edges.filter((e) => e.to === n.id).length;
          return <button key={n.id} type="button" data-status={n.status} aria-pressed={selNode?.id === n.id}
            className={`rx-ag-gnode${litNodes?.has(n.id) ? " rx-ag-gon" : ""}`}
            style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
            aria-label={`${n.label}, ${n.signIn ? "sign-in page" : WORD[n.status]}, ${inN} links in, ${outN} links out`}
            onClick={() => { setKid(""); onPick(n.id); }} onMouseEnter={() => setHot(n.id)} onMouseLeave={() => setHot("")}
            onFocus={() => setHot(n.id)} onBlur={() => setHot("")}>
            <span className="rx-ag-gshot">{n.shot && <img src={shot(n)} alt="" loading="lazy" draggable={false} />}</span>
            <span className="rx-ag-gname" title={n.label}>{n.label}</span>
            <span className="rx-ag-gpath" title={n.path}>{decodeURIComponent(n.path)}</span>
            <span className="rx-ag-gtags">
              <span className="rx-ag-gstatus">{n.signIn ? "→ Sign-in page" : `${ICON[n.status]} ${WORD[n.status]}${n.code ? ` (${n.code})` : n.attention.length > 1 ? ` (${n.attention.length})` : ""}`}</span>
              {n.more > 0 && <span>+{n.more} more</span>}
              {n.similar > 0 && <span>+{n.similar} similar</span>}
              {isStale && <span className="rx-ag-unmet">stale</span>}
            </span>
          </button>;
        })}
      </div>
    </div>
    <div className="rx-ag-glegend rx-ag-hint">
      <span><i className="rx-ag-gkey rx-ag-gkey-page" /> a click on the page</span>
      {hasMenu && <span><i className="rx-ag-gkey rx-ag-gkey-menu" /> the site's menu (on every screen; shown from where the run clicked it)</span>}
      {g.edges.some((e) => e.kind === "state") && <span><i className="rx-ag-gkey rx-ag-gkey-state" /> something this screen showed (a pop-up, a tab)</span>}
      {g.edges.some((e) => e.kind === "signin") && <span><i className="rx-ag-gkey rx-ag-gkey-signin" /> signing in</span>}
      {g.edges.some((e) => e.inferred) && <span><i className="rx-ag-gkey rx-ag-gkey-guess" /> a link seen, not clicked</span>}
      <span>Drag to move · Ctrl + scroll to zoom</span>
    </div>
    {selNode && selNode.views.length > 0 && <div className="rx-ag-gviews">
      <span className="rx-ag-hint">Views on this screen:</span>
      {[{ id: selNode.id, label: map.entries.find((e) => e.id === selNode.id)?.label ?? selNode.label }, ...selNode.views].map((v) =>
        <button key={v.id} type="button" className="dl-btn-inline" aria-pressed={sel === v.id} onClick={() => onPick(v.id)}>{v.label}</button>)}
    </div>}
    {attention.length > 0 && <div className="rx-ag-gattn">
      <h3 className="rx-ag-sub">Screens to look at ({attention.length})</h3>
      <ul className="rx-ag-list">{attention.map((n) => <li key={n.id}>
        <button type="button" className="rx-ag-entry" aria-pressed={selNode?.id === n.id} onClick={() => { setKid(""); onPick(n.id); focus(n); }}>
          <b>{n.label}</b>{" "}
          <small>{n.status === "broken" ? `the link here loaded with an error (${n.code})` : n.attention.map((a) => `${a.label}: ${a.why}`).join("; ")}</small>
        </button></li>)}</ul>
    </div>}
  </div>;
}
