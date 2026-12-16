/**
 * Custom React Flow edge for GraphStructureConditions.
 *
 * Renders a dashed, colored line with a label badge showing the condition type.
 * Visually distinct from projection edges (solid lines).
 *
 * GSC edges express scheduler *ordering* (e.g. "EM before CONTEXT"), which is
 * orthogonal to data flow, so they routinely point "backwards" relative to the
 * layout. They carry no port, so React Flow anchors them to the node's first
 * port handle (`bounds[0]`) on that port's fixed side; when that side faces
 * away from the other node, smoothstep routing loops far out into empty canvas
 * and the line reads as dangling (#651). We instead compute *floating*
 * endpoints on each node's boundary facing the other node, so the edge always
 * takes the short, direct route between the two nodes regardless of ports.
 */

import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  useStore,
  type EdgeProps,
  type InternalNode,
} from "@xyflow/react";
import { useEffect, useState } from "react";
import { routeAroundObstacles, type Rect } from "@/utils/edgeRouter";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { routerClearance, useLineNodeGapStore } from "@/stores/lineNodeGapStore";
import { ORDERING_ARROWS } from "@/utils/gscEdgeId";
import { useModelStore } from "@/stores/modelStore";
import { useNodeBoxes } from "@/hooks/useNodeBoxes";
import { useLineNames } from "@/stores/lineNamesStore";
import { pointOnLine } from "@/utils/lineNamePlacement";
import { linePoints } from "./LineNamePlacer";

/** A secondary click on a scheduling arrow's label opens the arrow's menu (#261). */
export const EDGE_MENU_EVENT = "pnv:edge-menu";

/** Point on `node`'s bounding box where the ray toward (tx, ty) exits it. */
function boundaryPoint(node: InternalNode, tx: number, ty: number) {
  const pos = node.internals.positionAbsolute;
  const w = node.measured?.width ?? 0;
  const h = node.measured?.height ?? 0;
  const cx = pos.x + w / 2;
  const cy = pos.y + h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scale = Math.min(
    dx !== 0 ? w / 2 / Math.abs(dx) : Infinity,
    dy !== 0 ? h / 2 / Math.abs(dy) : Infinity,
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function nodeCenter(node: InternalNode) {
  const pos = node.internals.positionAbsolute;
  return {
    x: pos.x + (node.measured?.width ?? 0) / 2,
    y: pos.y + (node.measured?.height ?? 0) / 2,
  };
}

export function GSCEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
}: EdgeProps) {
  const gscType = (data as any)?.gscType || "unknown";
  const color = ORDERING_ARROWS[gscType]?.color ?? "var(--pnv-gsc-other)";
  const label = ORDERING_ARROWS[gscType]?.label ?? gscType;

  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  // #919: same obstacle-avoiding router as projections, so the dotted-blue
  // scheduler lines also weave around nodes instead of cutting through them.
  const avoidNodes = useGraphSettings((s) => s.avoidNodes);
  // #525: Settings ▸ Appearance ▸ Gap between lines and other nodes.
  const edgeNodeClearance = useLineNodeGapStore((s) => s.gap);
  const nodeLookup = useStore((s) => s.nodeLookup);
  useNodeBoxes(); // nodeLookup is updated in place: route again when a node moves

  // Floating endpoints on the node boundaries facing each other. Falls back to
  // React Flow's port-anchored coords if a node hasn't been measured yet.
  let sx = sourceX, sy = sourceY, tx = targetX, ty = targetY;
  if (sourceNode && targetNode) {
    const sc = nodeCenter(sourceNode);
    const tc = nodeCenter(targetNode);
    const sp = boundaryPoint(sourceNode, tc.x, tc.y);
    const tp = boundaryPoint(targetNode, sc.x, sc.y);
    sx = sp.x; sy = sp.y; tx = tp.x; ty = tp.y;
  }

  let edgePath = `M ${sx} ${sy} L ${tx} ${ty}`;
  if (avoidNodes) {
    const obstacles: Rect[] = [];
    nodeLookup.forEach((n, nid) => {
      if (nid === source || nid === target) return;
      if (n.type === "compositionNode") return; // frames are containers
      const pos = n.internals?.positionAbsolute ?? n.position;
      if (!pos) return;
      obstacles.push({
        x: pos.x, y: pos.y,
        w: n.measured?.width ?? 150,
        h: n.measured?.height ?? 60,
      });
    });
    // Scheduler edges have no routing mode and read as straight ordering marks;
    // keep hard taut-string corners on the detour (#939 style API).
    const routed = routeAroundObstacles(
      { x: sx, y: sy }, { x: tx, y: ty }, obstacles, { style: "straight", margin: routerClearance(edgeNodeClearance) },
    );
    if (routed) edgePath = routed;
  }
  const isRemove = gscType === "RemoveEdgeFrom";
  // #508: the badge is placed with the line names, clear of every other name
  // and every node, on this line as drawn.
  const badgeText = `${isRemove ? "✕ " : ""}${label ?? ""}`;
  const setNamedLine = useLineNames((s) => s.setLine);
  useEffect(() => {
    setNamedLine(id, { d: edgePath, text: badgeText, badge: true });
  }, [id, edgePath, badgeText, setNamedLine]);
  useEffect(() => () => setNamedLine(id, null), [id, setNamedLine]);
  const place = useLineNames((s) => s.places[id]);
  const at = pointOnLine(linePoints(edgePath), place?.t ?? 0.5, place?.off ?? 0);
  const labelX = at.x;
  const labelY = at.y;

  // #984: the label is clickable (pointerEvents: "all", cursor: pointer) but
  // is a div, so it misses the global `button:hover` rule and had no hover
  // feedback at all — it only changed once already selected.
  const [hovered, setHovered] = useState(false);
  // React Flow's `selected` covers a click on the edge itself; a condition
  // row in the Inspector selects through the app store
  // (#1370), as ProjectionEdge does (#952).
  const selectedEdgeId = useModelStore((s) => s.selectedEdgeId);
  const isSelected = selected || selectedEdgeId === id;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={`url(#gsc-arrow-${id})`}
        style={{
          stroke: color,
          strokeWidth: isSelected || hovered ? 3 : 2,
          strokeDasharray: isRemove ? "4 4" : "6 3",
          opacity: isRemove ? 0.7 : 1,
        }}
      />
      {/* Arrowhead marker */}
      <defs>
        <marker
          id={`gsc-arrow-${id}`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          orient="auto-start-reverse"
        >
          {/* A style, not the fill attribute: an SVG attribute cannot read var(). */}
          <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: color }} />
        </marker>
      </defs>
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
            fontSize: "var(--pnv-fs-10)",
            fontWeight: 600,
            fontFamily: "monospace",
            color: "var(--pnv-on-primary)",
            background: color,
            padding: "1px 6px",
            borderRadius: 8,
            border: isSelected ? "2px solid var(--pnv-text-body)" : "1px solid var(--pnv-gsc-badge-edge)",
            boxShadow: hovered && !isSelected ? "var(--pnv-gsc-badge-hover-ring)" : undefined,
            whiteSpace: "nowrap",
            lineHeight: "16px",
            cursor: "pointer",
          }}
          className="nodrag nopan"
          data-testid="gsc-edge-badge"
          data-edge-id={id}
          data-selected={isSelected ? "true" : "false"}
          data-shortened={place?.short ? "true" : undefined}
          data-tip={place?.short ? badgeText : undefined}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          // #261: the label is the arrow too: its menu, from a secondary click.
          // The label is drawn outside the edge, so the graph's own edge menu
          // never hears it; the canvas listens for this instead.
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent(EDGE_MENU_EVENT, { detail: { edgeId: id, x: e.clientX, y: e.clientY } }));
          }}
        >
          {place?.short ?? badgeText}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
