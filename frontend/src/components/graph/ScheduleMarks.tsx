/**
 * A small clock by each node whose schedule has a condition on it (#770).
 * Hover or focus reads the condition in words; a click selects the node and
 * opens its Scheduling section. Settings ▸ Appearance ▸ Scheduling hides them.
 *
 * Placed, like the line names (LineNamePlacer), once the picture has settled,
 * and after them, so a mark covers nothing and nothing covers it
 * (utils/scheduleMarkPlacement.ts). A dragged node carries its mark with it.
 */
import { useEffect, useMemo, useState } from "react";
import { useStore, useStoreApi, ViewportPortal } from "@xyflow/react";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { useLineNames } from "@/stores/lineNamesStore";
import { useModelStore } from "@/stores/modelStore";
import { useScheduleFocus } from "@/stores/scheduleFocusStore";
import { useScheduleMarksStore } from "@/stores/scheduleMarksStore";
import type { Box, P } from "@/utils/lineNamePlacement";
import { graphNodeFor, partsText, sentence } from "@/utils/schedule";
import { MARK_SIZE, placeScheduleMarks, type Drawn, type NodeToMark } from "@/utils/scheduleMarkPlacement";
import { linePoints } from "./LineNamePlacer";
import { NODE_LAYER_Z } from "./canvasLayers";

/** A little longer than the line names take to settle, as the marks keep clear of them. */
const SETTLE_MS = 120;
/** The User Timing measure each placement records, for the e2e checks. */
export const MARKS_MEASURE = "pnv-place-schedule-marks";
/** A frame's name and buttons: its top strip. */
const FRAME_HEADER = 38;
/** What is drawn by a node or a line and isn't its outline or its course. */
const SMALL_THINGS = [
  '[data-testid="line-name"]', '[data-testid="gsc-edge-badge"]', '[data-testid="edge-arrowhead"]', '[data-testid="edge-port-dot"]',
  '[data-testid^="run-badge-"]', '[data-testid^="value-pill-"]', '[data-testid="node-order-badge"]',
  ".react-flow__handle:not([data-testid='node-drop-target'])",
].join(", ");

interface Mark { nodeId: string; name: string; words: string }

/** Every node on the graph with a condition, and what its conditions say. */
function useMarks(): Mark[] {
  const schedules = useModelStore((s) => s.schedules);
  const nodes = useModelStore((s) => s.nodes);
  const catalog = useConditionCatalog();
  return useMemo(() => {
    const out: Mark[] = [];
    for (const schedule of schedules) {
      const said = new Map<string, { varName: string | null; words: string[] }>();
      for (const c of [...schedule.conditions, ...schedule.ordering]) {
        const own = said.get(c.owner) ?? { varName: c.ownerVar, words: [] };
        own.words.push(partsText(sentence(c.condition, catalog, { owner: c.owner })));
        said.set(c.owner, own);
      }
      for (const [name, { varName, words }] of said) {
        const node = graphNodeFor(nodes, name, varName);
        if (node && !out.some((m) => m.nodeId === node.id)) out.push({ nodeId: node.id, name, words: `${name} runs ${words.join(". It runs ")}` });
      }
    }
    return out;
  }, [schedules, nodes, catalog]);
}

export function ScheduleMarks() {
  const shown = useScheduleMarksStore((s) => s.marks === "shown");
  const marks = useMarks();
  return shown && marks.length > 0 ? <Placed marks={marks} /> : null;
}

function Placed({ marks }: { marks: Mark[] }) {
  const rf = useStoreApi();
  const nodes = useStore((s) => s.nodes); // moves with a dragged node
  const ids = marks.map((m) => m.nodeId).join("\n");
  const [places, setPlaces] = useState<Record<string, P>>({});
  const [changes, setChanges] = useState(0);
  const names = useLineNames((s) => s.places);

  // Lines, names, badges and ports drawn or moved without a node moving.
  useEffect(() => {
    const pane = rf.getState().domNode;
    if (!pane) return;
    const seen = new MutationObserver(() => setChanges((n) => n + 1));
    for (const part of pane.querySelectorAll(".react-flow__edges, .react-flow__nodes, .react-flow__edgelabel-renderer")) {
      seen.observe(part, { subtree: true, childList: true, attributes: true, attributeFilter: ["d", "transform", "visibility"] });
    }
    return () => seen.disconnect();
  }, [rf]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = read(rf.getState(), new Set(ids.split("\n")));
      if (next) setPlaces((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [rf, ids, nodes, names, changes]);

  const lookup = rf.getState().nodeLookup;
  return (
    <ViewportPortal>
      {marks.map((m) => {
        const node = lookup.get(m.nodeId);
        const at = places[m.nodeId];
        if (!node || node.hidden || !at) return null;
        const pos = node.internals.positionAbsolute;
        return <Clock key={m.nodeId} mark={m} x={pos.x + at.x} y={pos.y + at.y} />;
      })}
    </ViewportPortal>
  );
}

function Clock({ mark, x, y }: { mark: Mark; x: number; y: number }) {
  return (
    <button
      type="button"
      className="nodrag nopan"
      data-testid="schedule-mark"
      data-node-id={mark.nodeId}
      aria-label={`${mark.words}. Open its schedule.`}
      data-tip={mark.words}
      onClick={(e) => {
        e.stopPropagation();
        useModelStore.getState().setSelectedNodeId(mark.nodeId);
        useScheduleFocus.getState().show(mark.name);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      // A right-click is for the node it belongs to: its menu has Remove condition.
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        document.querySelector(`.react-flow__node[data-id="${CSS.escape(mark.nodeId)}"]`)
          ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: e.clientX, clientY: e.clientY }));
      }}
      style={{
        position: "absolute", left: x - MARK_SIZE / 2, top: y - MARK_SIZE / 2, width: MARK_SIZE, height: MARK_SIZE,
        padding: 0, border: "none", borderRadius: "50%", background: "var(--pnv-surface)", color: "var(--pnv-text-secondary)",
        cursor: "pointer", pointerEvents: "all", zIndex: NODE_LAYER_Z + 2, display: "block",
      }}
    >
      <svg viewBox="0 0 16 16" width={MARK_SIZE} height={MARK_SIZE} aria-hidden style={{ display: "block" }}>
        <circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 4.2V8l2.6 1.7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/** The picture as it is drawn now, and each mark's place in it. Null while the pointer drags a node. */
function read(state: ReturnType<ReturnType<typeof useStoreApi>["getState"]>, marked: Set<string>): Record<string, P> | null {
  const pane = state.domNode;
  if (!pane || state.nodes.some((n) => n.dragging)) return null;
  const start = performance.now();
  const toMark: NodeToMark[] = [];
  const drawn: Drawn = { solids: [], lines: [] };
  const shapes = new Map<string, string>();
  pane.querySelectorAll<HTMLElement>("[data-node-shape]").forEach((el) => {
    shapes.set(el.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? "", el.dataset.nodeShape ?? "");
  });
  state.nodeLookup.forEach((n) => {
    const w = n.measured?.width, h = n.measured?.height;
    if (n.hidden || !w || !h) return;
    const { x, y } = n.internals.positionAbsolute;
    const box: Box = { x0: x, y0: y, x1: x + w, y1: y + h };
    const frame = n.type === "compositionNode";
    const oval = /circle|oval/.test(shapes.get(n.id) ?? "");
    if (marked.has(n.id)) toMark.push({ id: n.id, box, square: !oval });
    if (frame) {
      // Its inside belongs to what is in it: only its border and header are drawn.
      const corners = [{ x, y }, { x: box.x1, y }, { x: box.x1, y: box.y1 }, { x, y: box.y1 }, { x, y }];
      drawn.lines.push({ pts: corners, half: 1 });
      drawn.solids.push({ box: { ...box, y1: y + FRAME_HEADER }, oval: false });
    } else drawn.solids.push({ box, oval });
  });
  pane.querySelectorAll<SVGPathElement>("path.react-flow__edge-path").forEach((path) => {
    const cs = getComputedStyle(path);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    drawn.lines.push({ pts: linePoints(path.getAttribute("d") ?? ""), half: parseFloat(cs.strokeWidth) / 2 || 1 });
  });
  const origin = pane.getBoundingClientRect();
  const [tx, ty, zoom] = state.transform;
  pane.querySelectorAll<HTMLElement>(SMALL_THINGS).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5 || getComputedStyle(el).visibility === "hidden") return;
    const x0 = (r.left - origin.left - tx) / zoom, y0 = (r.top - origin.top - ty) / zoom;
    drawn.solids.push({ box: { x0, y0, x1: x0 + r.width / zoom, y1: y0 + r.height / zoom }, oval: false });
  });
  const places = placeScheduleMarks(toMark, drawn);
  // Whole tenths, so a place read again at another zoom is the same place.
  for (const p of Object.values(places)) { p.x = Math.round(p.x * 10) / 10; p.y = Math.round(p.y * 10) / 10; }
  try {
    performance.measure(MARKS_MEASURE, { start, duration: performance.now() - start });
  } catch {
    // No User Timing here.
  }
  return places;
}
