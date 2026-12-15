/**
 * Custom React Flow edge for projections.
 *
 * Labels sit on the line as drawn, where LineNamePlacer puts them so none
 * overlaps another or covers a node (#508). Visibility is toggleable:
 * always-on (default) or hover-only for dense graphs.
 *
 * Direction arrows render as a small chevron at the midpoint of the
 * path (toggle: graphSettings.showArrowheads). When an edge label is
 * visible alongside the arrow, the chevron shifts off the label by an
 * amount scaled to the actual path length and estimated label width —
 * so wide labels on short edges still clear the chevron. See #285.
 */

import { useEffect, useRef, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  useConnection,
  useStore,
  useReactFlow,
  ViewportPortal,
  type EdgeProps,
} from "@xyflow/react";
import { routeAroundObstacles, renderStyledPathSafe, routeWaypoints, expandedCorners, type Rect } from "@/utils/edgeRouter";
import { useShowGraphCurves, curveFits } from "@/stores/showGraphCurvesStore";
import { piecesPath, curveBends } from "@/utils/showGraphLayout";
import { ovalOf, laneOffsetFor, type Oval } from "@/utils/edgeLanes";
import {
  naturalEnds, pairOffsetOf, spreadEnds, type AttachSettings, type EdgeLike, type NodeEnd,
} from "@/utils/endAttach";
import { nodeShapeFor, onShapeBoundary } from "@/utils/nodeShape";
import { usePortLayout } from "@/stores/portLayoutStore";
import { useEdgeAttach, type EdgeEnd } from "@/stores/edgeAttachStore";
import { useUIStore } from "@/stores/uiStore";
import { useModelStore } from "@/stores/modelStore";
import { arrowShaped, reshapeDescription, startShapingArrow } from "@/utils/arrowShapes";
import { EDGE_LINE_HIGHLIGHT_EXTRA, EDGE_LINE_HOVER_EXTRA, edgeArrowheadScale, useEdgeLineWidth } from "@/stores/edgeLineStore";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { routerClearance, useLineNodeGapStore } from "@/stores/lineNodeGapStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { useNodeBoxes } from "@/hooks/useNodeBoxes";
import {
  SOFT_TENSION, anchorHandles, handlePath, handleTip, hasPinnedHandles, pinFromDrag, type Anchor,
} from "@/utils/curveHandles";
import { targetStatus, useConnectTargets } from "@/stores/connectTargetsStore";
import { loopReachFor, pathPoints, placeSelfLoop, selfLoopGeometry, selfLoopSide } from "@/utils/selfLoop";
import { useSelfLoopDirectionStore } from "@/stores/selfLoopDirectionStore";
import { useEdgeCourses } from "@/stores/edgeCoursesStore";
import { useLineNames } from "@/stores/lineNamesStore";
import { pointOnLine } from "@/utils/lineNamePlacement";
import { linePoints } from "./LineNamePlacer";
import type { Arrowhead } from "@/utils/projectionLook";
import { optionKeyName } from "@/shortcuts/keyLabels";

// #464: no self-loop subscribes to nothing.
const NO_COURSES: Record<string, string> = {};
// The points along each published line, kept while its path is unchanged.
const COURSE_POINTS = new Map<string, { x: number; y: number }[]>();
function coursePoints(d: string): { x: number; y: number }[] {
  let pts = COURSE_POINTS.get(d);
  if (!pts) {
    if (COURSE_POINTS.size > 2000) COURSE_POINTS.clear();
    pts = pathPoints(d, 4);
    COURSE_POINTS.set(d, pts);
  }
  return pts;
}

// Label width estimate: monospace 10px font ≈ 6px per char, plus ~12px
// of horizontal padding from the label badge background.
const LABEL_CHAR_PX = 6;
const LABEL_PAD_PX = 12;
// Extra clearance between the label edge and the chevron tip.
const ARROW_LABEL_GAP_PX = 8;
// Hard cap on the shift fraction so the chevron stays well inside the
// edge even when the path is short relative to the label.
const ARROW_SHIFT_MAX_FRAC = 0.4;
// Tangent-sampling half-window for the arrow angle. Wide enough to straddle
// a short jog the router can inject right at the chevron (a smoothstep corner
// is ~borderRadius px) so the chevron follows the edge's overall direction
// instead of locking onto a 1px corner tangent. See #290.
const ARROW_TANGENT_SPAN_PX = 10;

// Bow a cubic bezier perpendicular to the source→target line by `o` px
// (signed, in the edge's own sideways direction, (-dy, dx)), so arrows
// between the same two nodes follow visibly distinct paths (#278, #388).
function fannedBezierPath(
  sx: number, sy: number,
  tx: number, ty: number,
  o: number,
): string {
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const ox = o * px;
  const oy = o * py;
  const c1x = sx + dx / 3 + ox;
  const c1y = sy + dy / 3 + oy;
  const c2x = sx + 2 * dx / 3 + ox;
  const c2y = sy + 2 * dy / 3 + oy;
  return `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`;
}


// #951: distance from point p to segment a→b, and the index of the closest
// segment in a polyline — where a new bend should be inserted.
function pointSegDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function nearestSegIndex(full: { x: number; y: number }[], p: { x: number; y: number }): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < full.length - 1; i++) {
    const d = pointSegDist(p, full[i], full[i + 1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best; // insert index into the waypoints array
}

// #947 (Alt-drag): persist per-port overrides to the layout sidecar, keyed by
// node varName like node positions — mirrors the #282 save-on-drop so a moved
// port survives reload. Per-edge overrides are session-scoped for now.
function persistPortOverrides(): void {
  const { filePath, nodes } = useModelStore.getState() as any;
  if (!filePath) return;
  const idToVar: Record<string, string> = {};
  for (const n of nodes) idToVar[n.id] = (n.data as any)?.varName || n.id;
  const overrides = usePortLayout.getState().overrides;
  const portPositions: Record<string, Record<string, number>> = {};
  for (const [nid, ports] of Object.entries(overrides)) portPositions[idToVar[nid] || nid] = ports;
  void fetch("/api/model/save-layout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_path: filePath, portPositions }),
  }).catch(() => {});
}

/** How far a press on a connection dot must move to be a drag, not a click (#250). */
export const DOT_DRAG_THRESHOLD_PX = 4;

/**
 * A click on something drawn over a node's rim, handed to the node (#250), so
 * it selects as a click on the node's body would.
 */
export function clickNode(nodeId: string): void {
  const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`);
  el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
}

export function ProjectionEdge({
  id,
  source,
  target,
  sourceHandleId,
  targetHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  selected,
  label,
  style,
}: EdgeProps) {
  const [hovered, setHovered] = useState(false);
  const [hoveredWp, setHoveredWp] = useState<number | null>(null); // #960: which bend handle is hovered
  // #961: which attachment dot is hovered. Bend handles already tracked this
  // per-point; the dots tracked only the *edge*, so hovering one grew both and
  // the two kinds of point answered the pointer differently.
  const [hoveredEnd, setHoveredEnd] = useState<EdgeEnd | null>(null);
  // #902 (DOF b): node-avoiding routing, gated by the `avoidNodes` render setting
  // (#912). `nodeLookup` is updated in place, so it says nothing about when to
  // route again; useNodeBoxes does, whenever any node moves or changes size.
  useNodeBoxes();
  const avoidNodes = useGraphSettings((s) => s.avoidNodes);
  const floatingPorts = useGraphSettings((s) => s.floatingPorts);
  const showPortDots = useGraphSettings((s) => s.showPortDots);
  const bundleEdges = useGraphSettings((s) => s.bundleEdges);
  const edgeLaneGap = useGraphSettings((s) => s.edgeLaneGap);
  // #525: Settings ▸ Appearance ▸ Gap between lines and other nodes.
  const edgeNodeClearance = useLineNodeGapStore((s) => s.gap);
  // #597: Settings ▸ Appearance ▸ Self-loop direction (downward by default).
  const loopDirection = useSelfLoopDirectionStore((s) => s.direction);
  const nodeLookup = useStore((s) => s.nodeLookup);
  // All edges — needed to find the siblings that share this edge's hub so a
  // fan-out can spread its attachment points (lever 2). Reactive to node moves.
  const allEdges = useStore((s) => s.edges);
  // #425: a node's projection to itself is drawn as a loop on the node, apart
  // from the lanes and fans the other arrows share.
  const selfLoop = source === target;
  const rfEdges = allEdges.filter((e) => e.source !== e.target);
  // #464: while the graph has a self-loop, the other lines publish their drawn
  // paths so the loops can keep clear of them. Only a loop subscribes.
  const graphHasLoop = rfEdges.length < allEdges.length;
  const courses = useEdgeCourses((s) => (selfLoop ? s.courses : NO_COURSES));
  const setCourse = useEdgeCourses((s) => s.setCourse);
  // #282: manual per-port placement overrides (Alt-dragged). When present for
  // this edge's source/target port, they win over auto attachment.
  const portOverrides = usePortLayout((s) => s.overrides);
  // #947: per-edge attachment overrides (plain-dragged connection dot). Win over
  // the per-port override for THIS edge's end.
  const edgeAttach = useEdgeAttach((s) => s.overrides);
  // #951: user waypoints this edge routes through (absolute flow coords).
  const waypoints = useEdgeAttach((s) => s.waypoints[id]);
  // #39: the handles pinned at this edge's ends, and the tension it is drawn
  // with (a route saved before the softer default keeps its old one).
  const endHandles = useEdgeAttach((s) => s.handles[id]);
  const edgeTension = useEdgeAttach((s) => s.tension[id]) ?? SOFT_TENSION;
  const { screenToFlowPosition } = useReactFlow();
  const alwaysVisible = useUIStore((s) => s.edgeLabelsAlwaysVisible);
  const cursorHighlightedEdgeId = useModelStore((s) => s.cursorHighlightedEdgeId);
  // #952: the Inspector's selection lives in the app store; React Flow's own
  // `selected` prop flips off when a node grabs selection (e.g. on node drag),
  // which desynced the edge color from the Inspector. Key the highlight off the
  // app store so color stays consistent with what the Inspector shows.
  const selectedEdgeId = useModelStore((s) => s.selectedEdgeId);
  const setSelectedEdgeId = useModelStore((s) => s.setSelectedEdgeId);
  const showArrowheads = useGraphSettings((s) => s.showArrowheads);
  const edgeRouting = useGraphSettings((s) => s.edgeRouting);
  const lineWidth = useEdgeLineWidth(); // #107: Settings ▸ Appearance ▸ Lines between nodes
  const arrowheadSize = useGraphSettings((s) => s.arrowheadSize);
  const arrowheadPosition = useGraphSettings((s) => s.arrowheadPosition);
  // #469: with learning shown, a projection that learns is drawn in two
  // halves through its diamond; each half stands for the whole projection.
  const projectionId = (data as { projectionId?: string } | undefined)?.projectionId ?? id;
  const isSelected = selected || selectedEdgeId === projectionId; // #952
  // #984: a revealed control must stay revealed while the pointer moves onto
  // it. The handle's 24px target extends past the edge's 20px hit band, so
  // gating purely on `hovered` unmounts the handle from under the cursor as
  // you reach for it. The connection dots already avoid this by setting
  // `hovered` themselves (see their onMouseMove below).
  const handlesActive = isSelected || hovered || hoveredWp !== null || hoveredEnd !== null;
  // #41: shaping an edge belongs to a custom layout, like moving a node. In
  // Auto a drag on an arrow (its line, an end, a bend) takes the layout to
  // Custom where it stands and shapes the arrow, rather than panning (#164).
  const autoLayout = useModelStore((s) => s.autoLayout);
  // History's name for a reshape of this arrow (#164).
  const arrowName = typeof label === "string" && label ? label : id;
  const isCursorHighlighted = !isSelected && cursorHighlightedEdgeId === id;
  // #253 stage 3: while a learning mechanism's connection is dragged, the
  // arrows it could train light up and the rest dim; hovered, a dimmed one
  // says why. Arrows are in PsyNeuLink's answer only for a learning sender.
  const arrowVar = (data as { varName?: string } | undefined)?.varName;
  const connecting = useConnection((c) => c.inProgress);
  const connectStatus = useConnectTargets((s) => targetStatus(s.targets, arrowVar));
  const connectReason = useConnectTargets((s) => (s.targets && arrowVar ? s.targets[arrowVar] : undefined));
  const dropStatus = connecting ? connectStatus : null;
  const showLabel = isSelected || hovered || alwaysVisible || isCursorHighlighted;

  // Arrows joining the same two nodes (any ports, either direction) get drawn
  // apart — those overlap along their whole length, so straight lines would
  // collapse onto one another (#278, #388). Edges that merely share a single port
  // (fan-in / fan-out from different nodes) follow the routing preference: as
  // straight lines they already form distinct tree branches that meet only at
  // the shared port pixel (#317).
  const bundleSize = (data as any)?.pairBundleSize ?? 1;
  // #388: this arrow's sideways offset within the arrows joining the same two
  // nodes, either way round. The slot is counted from the alphabetically
  // first node and flipped for an arrow running the other way, so in this
  // arrow's own sideways direction an arrow and its reverse land on opposite
  // sides instead of on one line (utils/endAttach.ts).
  const pairOffset = pairOffsetOf({ id, source, target, data });

  // #944/#946: lateral lane for near-parallel edges sharing a hub. `offset` !=0
  // ⇒ this edge is in a lane group; the router bows its node-safe path apart
  // (#944) AND its shared-hub attachment is spread so lane-mates don't converge
  // at the node (#946). `hub` says which end is the shared one.
  // An arrow sharing its two nodes with another takes its pair offset as its
  // bow (#388), on top of attaching apart from it below.
  // A self-loop keeps out of the lanes (#425).
  const lane = selfLoop
    ? { hubOffset: 0, hub: null as "source" | "target" | null, bowOffset: 0 }
    : bundleSize > 1
    ? { hubOffset: 0, hub: null as "source" | "target" | null, bowOffset: pairOffset }
    : bundleEdges
      ? laneOffsetFor(id, source, sourceHandleId, target, targetHandleId, rfEdges as any, nodeLookup as any, edgeLaneGap)
      : { hubOffset: 0, hub: null as "source" | "target" | null, bowOffset: 0 };
  // #965: the bow (mid-length bend) is driven purely by real proximity — so a
  // divergent fan-out gets a hub spread but no spurious kink, while a genuinely
  // parallel pair still gets bowed apart.
  const bowOffset = lane.bowOffset;

  // #902 (DOF c): effective endpoints. When floating-port attachment is on,
  // attach at each oval's boundary facing the other node; otherwise use the
  // handle coords React Flow provides. Falls back to handles if a node box
  // isn't measured yet.
  // Node boxes a line between `a` and `b` treats as obstacles: every node but
  // its own two, and no composition frame (the same set the router uses).
  const obstaclesBetween = (a: string, b: string): Rect[] => {
    const obstacles: Rect[] = [];
    nodeLookup.forEach((n: any, nid: string) => {
      if (nid === a || nid === b || n.type === "compositionNode") return;
      const pos = n.internals?.positionAbsolute ?? n.position;
      if (!pos) return;
      obstacles.push({ x: pos.x, y: pos.y, w: n.measured?.width ?? 150, h: n.measured?.height ?? 60 });
    });
    return obstacles;
  };
  // #587: every line's end on a node, by the per-line rules, so this line
  // can keep its ends apart from theirs. A line following show_graph's own
  // course (#23) ends where that course does, and is left out.
  const attachSettings: AttachSettings = { bundleEdges, edgeLaneGap, edgeAttach, portOverrides };
  const sgCurves = useShowGraphCurves((st) => st.curves);
  const allWaypoints = useEdgeAttach((s) => s.waypoints);
  const spreadOnNode = (nodeId: string, oval: Oval, key: string) => {
    const ends: NodeEnd[] = [];
    for (const e of rfEdges as EdgeLike[]) {
      if (e.source !== nodeId && e.target !== nodeId) continue;
      const c = sgCurves[e.id];
      const pos = (nid: string) => {
        const n = nodeLookup.get(nid) as any;
        return n?.internals?.positionAbsolute ?? n?.position;
      };
      if (c && !allWaypoints[e.id]?.length && curveFits(c, pos(e.source), pos(e.target), pos)) continue;
      const n = naturalEnds(e, rfEdges as EdgeLike[], nodeLookup as Map<string, unknown>, attachSettings);
      if (!n) continue;
      const isS = e.source === nodeId;
      if (isS ? n.sManual : n.tManual) continue;
      const at = isS ? n.s : n.t;
      ends.push({
        key: `${e.id}|${isS ? "s" : "t"}`,
        at,
        other: isS ? e.target : e.source,
        // Which way the line heads off: its first bend (the user's, or the
        // router's around what is in the way), else its other end.
        heading: () => {
          const wps = allWaypoints[e.id];
          const route = wps?.length
            ? wps
            : avoidNodes
              ? routeWaypoints(n.s, n.t, obstaclesBetween(e.source, e.target), { lateralOffset: n.bowOffset, margin: routerClearance(edgeNodeClearance) })
              : [];
          if (route.length) return isS ? route[0] : route[route.length - 1];
          return isS ? n.t : n.s;
        },
      });
    }
    return spreadEnds(oval, ends).get(key) ?? null;
  };
  let sx = sourceX, sy = sourceY, tx = targetX, ty = targetY;
  // #425: a self-loop leaves the node at one point and comes back at
  // another, on the side the node's other arrows leave free.
  const loopOval = selfLoop ? ovalOf(nodeLookup.get(source) as any) : null;
  const loop = loopOval
    ? (() => {
        const others: { x: number; y: number }[] = [];
        for (const e of rfEdges) {
          if (e.source !== source && e.target !== source) continue;
          const o = ovalOf(nodeLookup.get(e.source === source ? e.target : e.source) as any);
          if (o) others.push({ x: o.cx, y: o.cy });
        }
        const shape = nodeShapeFor(nodeLookup.get(source)?.data as any);
        const onOutline = (p: { x: number; y: number }) => onShapeBoundary(loopOval, shape, p);
        // #464: on a side no drawn line comes near, or failing that the
        // side and size that touch least; before the other lines have been
        // drawn, on the side their nodes leave free.
        // #771: no smaller than its arrowhead (2 × the head size) needs.
        const loopReach = loopReachFor(2 * arrowheadSize * edgeArrowheadScale(lineWidth));
        const live = new Set(rfEdges.map((e) => e.id));
        const lines = Object.entries(courses)
          .filter(([eid]) => live.has(eid))
          .map(([, d]) => coursePoints(d));
        if (!lines.length) return selfLoopGeometry(loopOval, selfLoopSide(loopOval, others), onOutline, 1, loopDirection, loopReach);
        const boxes: { x: number; y: number; w: number; h: number }[] = [];
        nodeLookup.forEach((n: any, nid: string) => {
          if (nid === source || n.type === "compositionNode") return;
          const pos = n.internals?.positionAbsolute ?? n.position;
          // #525: grown by the gap, so the loop keeps it from other nodes too.
          const g = edgeNodeClearance;
          if (pos) boxes.push({ x: pos.x - g, y: pos.y - g, w: (n.measured?.width ?? 150) + 2 * g, h: (n.measured?.height ?? 60) + 2 * g });
        });
        return placeSelfLoop(loopOval, lines, onOutline, boxes, loopDirection, loopReach);
      })()
    : null;
  if (loop) {
    sx = loop.start.x; sy = loop.start.y; tx = loop.end.x; ty = loop.end.y;
  } else if (floatingPorts) {
    // #902/#947/#282/#946/#388: where this line attaches by its own rules
    // (utils/endAttach.ts), then #587: moved apart from any other line's end
    // it would share a point with on either node.
    const ends = naturalEnds(
      { id, source, target, sourceHandle: sourceHandleId, targetHandle: targetHandleId, data },
      rfEdges as EdgeLike[], nodeLookup as Map<string, unknown>, attachSettings,
    );
    if (ends) {
      const spOval = spreadOnNode(source, ends.sOval, `${id}|s`) ?? ends.s;
      const tpOval = spreadOnNode(target, ends.tOval, `${id}|t`) ?? ends.t;
      // #192/#193: a node drawn as an octagon or a rectangle has its outline
      // outside the oval; the edge ends on the outline, along the same ray.
      const sp = onShapeBoundary(ends.sOval, nodeShapeFor(nodeLookup.get(source)?.data as any), spOval);
      const tp = onShapeBoundary(ends.tOval, nodeShapeFor(nodeLookup.get(target)?.data as any), tpOval);
      sx = sp.x; sy = sp.y; tx = tp.x; ty = tp.y;
    }
  }

  // #951: a manually-shaped edge routes through the user's waypoints in the
  // current style, with NO obstacle avoidance (Replace — manual means manual).
  // Node boxes this edge treats as obstacles (excludes its own endpoints and
  // composition frames) — same set the router uses; for manual routing + promote.
  const collectObstacles = (): Rect[] => obstaclesBetween(source, target);

  // #39: a pinned handle shapes the curve, as a bend does.
  // A self-loop keeps its own shape (#425).
  const pinned = !selfLoop && hasPinnedHandles(waypoints, endHandles);
  const manual = !selfLoop && (!!(waypoints && waypoints.length > 0) || pinned);
  // Handles shape a Smooth curve; the other styles draw corners, which have none.
  const handleCurve = pinned && edgeRouting === "spline";
  // #23: in the "Like show_graph" layout, follow show_graph's own course for
  // this edge — while both nodes are where that layout put them. Moving one
  // hands the edge back to normal routing; a hand-shaped edge stays manual.
  const sgCurve = useShowGraphCurves((st) => st.curves[id]);
  const posOf = (nid: string) => {
    const n = nodeLookup.get(nid) as any;
    return n?.internals?.positionAbsolute ?? n?.position;
  };
  const curve = !manual && sgCurve && curveFits(sgCurve, posOf(source), posOf(target), posOf) ? sgCurve : null;
  if (curve) {
    // Attach where the course meets each box, so the dots, label and arrow
    // sit on the drawn line.
    const [first, last] = [curve.points[0], curve.points[curve.points.length - 1]];
    sx = first.x; sy = first.y; tx = last.x; ty = last.y;
  }
  // Editable bends that keep the current shape when the edge is grabbed: the
  // curve's turning points, or the auto-route's corners.
  const autoBends = () =>
    curve
      ? curveBends(curve.points)
      : routeWaypoints({ x: sx, y: sy }, { x: tx, y: ty }, collectObstacles(), { lateralOffset: bowOffset, margin: routerClearance(edgeNodeClearance) });
  let edgePath: string;
  if (loop) {
    edgePath = loop.path;
  } else if (curve) {
    // #416: show_graph's own Bézier pieces, exactly.
    edgePath = piecesPath(curve.pieces);
  } else if (handleCurve) {
    // #39: a curve shaped with handles is drawn exactly as shaped, through
    // the user's bends with the user's tangents.
    edgePath = handlePath([{ x: sx, y: sy }, ...(waypoints ?? []), { x: tx, y: ty }], edgeTension, endHandles);
  } else if (manual) {
    // #963: honor the user's bends but obstacle-avoid between them so no leg
    // passes behind a node.
    edgePath = renderStyledPathSafe(
      [{ x: sx, y: sy }, ...(waypoints ?? []), { x: tx, y: ty }],
      edgeRouting,
      collectObstacles(),
      edgeTension,
    );
  } else if (bundleSize > 1) {
    edgePath = fannedBezierPath(sx, sy, tx, ty, pairOffset);
  } else if (edgeRouting === "straight") {
    edgePath = `M ${sx} ${sy} L ${tx} ${ty}`;
  } else if (edgeRouting === "spline") {
    // #1023: control points along the source->target vector, so a clear edge
    // renders straight.
    //
    // #1006 fixed feedback edges bulging back across their own source by
    // deriving the bezier's handle facing from direction of travel — but it
    // snapped that to a cardinal direction, so a diagonal edge was forced to
    // leave straight up and arrive straight down. The horizontal offset between
    // the endpoints then became an S: the two control points landed on opposite
    // sides of the straight line, which is what an S-curve is. Every diagonal
    // got one; only exactly axis-aligned edges escaped.
    //
    // Placing the control points *on* the line removes the inflection at its
    // source. Spline mode is not "curves everywhere" — it is how bends render:
    // straight draws hard polyline corners, spline draws smooth curves through
    // the same bends. With nothing in the way the two coincide, which is right.
    //
    // Curves that have a reason are unaffected: a lane bow and a node detour
    // both come from routeAroundObstacles below, which overrides this path.
    edgePath = fannedBezierPath(sx, sy, tx, ty, 0);
  } else {
    // #963: node-aware smooth-step. React Flow's getSmoothStepPath draws a
    // port-based orthogonal L that ignores obstacles, so a clear straight line
    // could still route its L behind a node. renderStyledPathSafe picks an elbow
    // that clears nodes (and routes around if the straight line is blocked). The
    // router below still overrides for genuine detours / lane bow.
    edgePath = renderStyledPathSafe(
      [{ x: sx, y: sy }, { x: tx, y: ty }], "smoothstep", collectObstacles(),
    );
  }

  // #914: route around EVERY node the edge would otherwise cross (visibility
  // graph, not just the single worst obstacle). Fan-out lanes (1a) and arrows
  // sharing their two nodes (#388) route through here too, bowed by their
  // offset, so their separate courses still avoid every node (1c — never pass
  // behind a node). Returns null when the straight line is clear and unbowed.
  if (avoidNodes && !manual && !curve && !loop) {
    const obstacles: Rect[] = [];
    nodeLookup.forEach((n, nid) => {
      if (nid === source || nid === target) return;
      // Composition frames are containers, not obstacles — edges legitimately
      // cross their boundary to reach nodes inside (#914).
      if (n.type === "compositionNode") return;
      // Absolute position (nested nodes are positioned relative to their frame;
      // edge endpoints are in absolute flow coords, so we must match).
      const pos = n.internals?.positionAbsolute ?? n.position;
      if (!pos) return;
      obstacles.push({
        x: pos.x, y: pos.y,
        w: n.measured?.width ?? 150,
        h: n.measured?.height ?? 60,
      });
    });
    // #939: render the detour in the *selected* edge style, so a routed edge
    // obeys the dropdown exactly like a clear one (straight = hard polyline,
    // spline = smooth curve, smooth-step = rounded-corner polyline).
    const routed = routeAroundObstacles(
      { x: sx, y: sy }, { x: tx, y: ty }, obstacles,
      { style: edgeRouting, lateralOffset: bowOffset, margin: routerClearance(edgeNodeClearance) },
    );
    if (routed) edgePath = routed;
  }

  // #464: publish this line's course for the self-loops to keep clear of.
  useEffect(() => {
    if (!selfLoop && graphHasLoop) setCourse(id, edgePath);
    else setCourse(id, null);
  }, [id, edgePath, selfLoop, graphHasLoop, setCourse]);
  useEffect(() => () => setCourse(id, null), [id, setCourse]);

  // #508: the name sits on the line as drawn, where LineNamePlacer put it so
  // that it covers no other name and no node: a fraction of the way along,
  // and perhaps just beside it. Until it has been placed, at the middle.
  const nameText = typeof label === "string" && label ? label : null;
  const setNamedLine = useLineNames((s) => s.setLine);
  useEffect(() => {
    setNamedLine(id, nameText ? { d: edgePath, text: nameText } : null);
  }, [id, edgePath, nameText, setNamedLine]);
  useEffect(() => () => setNamedLine(id, null), [id, setNamedLine]);
  const namePlace = useLineNames((s) => (nameText ? s.places[id] : undefined));
  const labelOffset = namePlace?.t ?? 0.5;
  const shownName = namePlace?.short ?? label;
  const namePoint = pointOnLine(linePoints(edgePath), labelOffset, namePlace?.off ?? 0);
  const labelX = namePoint.x;
  const labelY = namePoint.y;

  const tooltip = (data as any)?.tooltip as string | undefined;

  // Sample the rendered path to find midpoint + tangent for the arrow.
  // Using the SVG path's own getPointAtLength handles bezier and
  // smoothstep uniformly, including the L-shaped corner case.
  const pathRef = useRef<SVGPathElement | null>(null);
  const [arrow, setArrow] = useState<{ x: number; y: number; angle: number } | null>(null);

  useEffect(() => {
    if (!showArrowheads) {
      setArrow(null);
      return;
    }
    const el = pathRef.current;
    if (!el) return;
    let total = 0;
    try {
      total = el.getTotalLength();
    } catch {
      return;
    }
    if (!total || !Number.isFinite(total)) return;

    // Where along the path the chevron sits. With no visible label it sits
    // at the user-configured position (#319; default midpoint). With a
    // label, shift by ~half the label width plus a small gap so the chevron
    // clears the badge — scaled to the actual path length (long edges get a
    // small fractional shift, short edges a large one), then clamped to
    // leave room near the endpoints.
    let t = arrowheadPosition;
    if (showLabel && label && arrowheadPosition < 0.999) {
      const labelW = String(label).length * LABEL_CHAR_PX + LABEL_PAD_PX;
      const shiftPx = labelW / 2 + ARROW_LABEL_GAP_PX;
      const shiftFrac = Math.min(ARROW_SHIFT_MAX_FRAC, shiftPx / total);
      const dir = labelOffset >= 0.5 ? -1 : 1;
      t = labelOffset + dir * shiftFrac;
      t = Math.min(0.9, Math.max(0.1, t));
    }

    const want = Math.max(0, Math.min(total, total * t));
    // Sample the tangent over a window scaled to the path (capped), not a
    // fixed ±1px: a near-vertical smoothstep edge between stacked nodes whose
    // centers differ by a pixel injects a degenerate corner right at the
    // midpoint, and a 1px window locked the arrow onto that corner's sideways
    // tangent instead of pointing along the edge (#290).
    const span = Math.min(total / 2, Math.max(ARROW_TANGENT_SPAN_PX, total * 0.08));

    // #948: the requested position can land right on a sudden turn (a smooth-step
    // corner or taut-string kink), where the chevron looks misplaced. Measure the
    // local turn angle at a candidate length (0 = straight) and search a window
    // around the requested spot for the straightest point, tie-breaking toward the
    // requested position — so the arrow sits on a clean stretch, not a corner.
    const turnAt = (L: number): number => {
      const a = Math.max(0, L - span), b = Math.min(total, L + span);
      const ph = el.getPointAtLength(L), pa = el.getPointAtLength(a), pb = el.getPointAtLength(b);
      let d = Math.abs(Math.atan2(pb.y - ph.y, pb.x - ph.x) - Math.atan2(ph.y - pa.y, ph.x - pa.x));
      if (d > Math.PI) d = 2 * Math.PI - d;
      return d;
    };
    const searchR = Math.min(total * 0.25, 60);
    const STEPS = 8;
    let at = want, bestScore = Infinity;
    // At the target (the default, as show_graph draws it): the tip sits where
    // the line meets the receiving node, pointing along its last stretch; no
    // search for a straighter spot, which would pull it back up the line.
    const atEnd = t >= 0.999;
    if (atEnd) bestScore = -1;
    for (let k = -STEPS; k <= STEPS && !atEnd; k++) {
      const L = want + (k / STEPS) * searchR;
      if (L < span || L > total - span) continue;
      const score = turnAt(L) + 0.002 * Math.abs(L - want); // straightest, then nearest
      if (score < bestScore) { bestScore = score; at = L; }
    }

    const ahead = Math.min(total, at + span);
    const behind = Math.max(0, at - span);
    const ptHere = el.getPointAtLength(at);
    const ptAhead = el.getPointAtLength(ahead);
    const ptBehind = el.getPointAtLength(behind);
    const angle = Math.atan2(ptAhead.y - ptBehind.y, ptAhead.x - ptBehind.x);
    setArrow({ x: ptHere.x, y: ptHere.y, angle: (angle * 180) / Math.PI });
  }, [edgePath, showArrowheads, showLabel, label, labelOffset, arrowheadPosition]);

  // #947: drag a connection dot to place this edge's attachment. Plain drag pins
  // just THIS edge (edgeAttachStore); Alt/Option drag moves the whole PORT
  // (portLayoutStore, #282) so every edge on it follows. The angle is the cursor
  // projected onto the node oval (flow coords), same convention as #282.
  const dotDragged = useRef(false);
  const startDotDrag = (end: EdgeEnd) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // A self-loop's ends are placed with the loop (#425); a click still
    // selects the node.
    if (selfLoop) {
      dotDragged.current = false;
      return;
    }
    const alt = e.altKey;
    const nodeId = end === "s" ? source : target;
    const handleId = end === "s" ? sourceHandleId : targetHandleId;
    const startX = e.clientX, startY = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved) {
        // #250: a click is not a drag. Any motion used to count, so a click
        // that wobbled a pixel reshaped the arrow (and, in Auto, made the
        // layout Custom). The same threshold as a drag on the line (#957).
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DOT_DRAG_THRESHOLD_PX) return;
        moved = true;
        startShapingArrow(); // #164: in Auto, the layout becomes Custom
      }
      const oval = ovalOf(nodeLookup.get(nodeId) as any);
      if (!oval) return;
      const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      const angle = Math.atan2((p.y - oval.cy) / oval.b, (p.x - oval.cx) / oval.a);
      if (alt) {
        if (handleId) usePortLayout.getState().setOverride(nodeId, handleId, angle);
      } else {
        useEdgeAttach.getState().setEnd(id, end, angle);
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      // #250: whether the press was a drag, for the click that follows it.
      dotDragged.current = moved;
      if (!moved) return;
      if (alt) persistPortOverrides(); // per-port survives reload (#282)
      // #164: saved on its own (since #1162 the per-edge end is saved with
      // the arrow's route), and one step in History.
      else arrowShaped(reshapeDescription(arrowName));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // #951: drag anywhere on an edge to bend it — creates a waypoint at the press
  // point (inserted on the nearest segment) and drags it; a click without motion
  // just selects the edge. stopPropagation keeps React Flow from panning.
  const startEdgeShape = (e: React.PointerEvent) => {
    if (e.altKey) return;
    e.stopPropagation();
    // A self-loop isn't bent: a press selects it (#425).
    if (selfLoop) {
      setSelectedEdgeId(projectionId);
      return;
    }
    const startX = e.clientX, startY = e.clientY;
    let idx = -1;
    const move = (ev: PointerEvent) => {
      if (idx < 0) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return; // #957: threshold
        startShapingArrow(); // #164: in Auto, the layout becomes Custom
        const p0 = screenToFlowPosition({ x: startX, y: startY });
        let wps = useEdgeAttach.getState().waypoints[id] || [];
        // #951 (promote-on-grab): if this edge has no user waypoints yet but is
        // auto-routed around nodes, materialize those auto corners as editable
        // waypoints first — preserving the shape and making every corner behave
        // the same as a user bend.
        if (wps.length === 0 && (curve || avoidNodes)) {
          const auto = autoBends();
          if (auto.length) {
            useEdgeAttach.getState().setWaypoints(id, auto);
            wps = auto;
          }
        }
        // #957: if the drag starts near an existing bend, MOVE it rather than
        // inserting a new one — so a slight miss on the handle doesn't spawn a
        // duplicate. Otherwise insert a new bend on the nearest segment.
        let near = -1, nearD = 16;
        for (let i = 0; i < wps.length; i++) {
          const d = Math.hypot(wps[i].x - p0.x, wps[i].y - p0.y);
          if (d < nearD) { nearD = d; near = i; }
        }
        if (near >= 0) {
          idx = near;
        } else {
          const full = [{ x: sx, y: sy }, ...wps, { x: tx, y: ty }];
          idx = nearestSegIndex(full, p0);
          useEdgeAttach.getState().insertWaypoint(id, idx, p0);
        }
      }
      const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      useEdgeAttach.getState().moveWaypoint(id, idx, p);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (idx < 0) setSelectedEdgeId(projectionId); // a click, not a bend
      else arrowShaped(reshapeDescription(arrowName)); // #164
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // #951/#961: handles show on every corner of an active edge — the user's
  // waypoints if shaped, else the auto-route corners. Grabbing (or deleting)
  // an auto corner first materializes the whole route as waypoints so the shape
  // is preserved and the index lines up.
  const promoteIfNeeded = () => {
    if (!(useEdgeAttach.getState().waypoints[id]?.length)) {
      const auto = autoBends();
      if (auto.length) useEdgeAttach.getState().setWaypoints(id, auto);
    }
  };
  const startWaypointDrag = (index: number) => (e: React.PointerEvent) => {
    e.stopPropagation();
    // #964: promote on first MOVE, not on pointerdown — a pure click/double-click
    // must not re-render mid-gesture (that swallowed the dblclick-to-delete).
    let promoted = false;
    const move = (ev: PointerEvent) => {
      if (!promoted) { startShapingArrow(); promoteIfNeeded(); promoted = true; }
      const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      useEdgeAttach.getState().moveWaypoint(id, index, p);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (promoted) arrowShaped(reshapeDescription(arrowName)); // #164
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // #965/#966 (C): corners to show as handles on an active edge. User waypoints
  // are freely editable (forced: false); geometry-driven bends (node detour,
  // lane bow) are "forced" — shown as a distinct dot that promotes to a user
  // waypoint on grab, so every bend has a dot and its origin is legible.
  const cornerPts: { x: number; y: number; forced: boolean }[] = selfLoop
    ? []
    : handleCurve
    // #39: a handle-shaped curve goes through the user's bends and nothing else.
    ? (waypoints ?? []).map((p) => ({ x: p.x, y: p.y, forced: false }))
    : manual
    // #1019: take the handles from the same expansion the renderer draws, not
    // from the raw waypoint list. The renderer inserts corners between
    // consecutive waypoints to route around nodes; listing only the user's
    // waypoints left those corners visible in the edge with no dot on them —
    // a bend that appeared as you dragged, at a position you did not pick, and
    // could not then grab. Inserted corners come back forced:true, so they
    // render as the promote-on-grab dot like any other geometry-driven bend.
    ? expandedCorners(
        [{ x: sx, y: sy }, ...(waypoints ?? []), { x: tx, y: ty }],
        collectObstacles(),
      )
    : (handlesActive && (curve || avoidNodes)
        ? autoBends().map((p) => ({ x: p.x, y: p.y, forced: true }))
        : []);

  // #39: tangent handles, like a pen tool's, on a selected Smooth arrow. The
  // anchors are its ends and the bends it is drawn through; each handle's tip
  // is a control point of the curve. Dragging one pins it (the bends the curve
  // goes through become the user's own first, so the shape holds); dragging an
  // anchor moves it, handles and all.
  const curveAnchors: Anchor[] = isSelected && edgeRouting === "spline" && !selfLoop
    ? [
        { x: sx, y: sy },
        ...(handleCurve ? (waypoints ?? []) : cornerPts.map((p) => ({ x: p.x, y: p.y }))),
        { x: tx, y: ty },
      ]
    : [];
  const curveHandleSet = curveAnchors.length ? anchorHandles(curveAnchors, edgeTension, endHandles) : [];
  const handlePinned = (i: number): boolean =>
    i === 0 ? !!endHandles?.s
      : i === curveAnchors.length - 1 ? !!endHandles?.t
      : handleCurve && !!waypoints?.[i - 1]?.h;
  const startTangentDrag = (index: number, side: "in" | "out") => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const anchors = curveAnchors.map((p) => ({ x: p.x, y: p.y }));
    const startX = e.clientX, startY = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DOT_DRAG_THRESHOLD_PX) return;
        moved = true;
        startShapingArrow(); // #164: in Auto, the layout becomes Custom
        // The bends the curve is drawn through become the user's own, so
        // pinning one handle keeps the rest of the shape (promote on grab, #951).
        if (!handleCurve && anchors.length > 2) {
          useEdgeAttach.getState().setWaypoints(id, anchors.slice(1, -1));
        }
      }
      const pin = pinFromDrag(anchors, index, side, screenToFlowPosition({ x: ev.clientX, y: ev.clientY }));
      if ("end" in pin) useEdgeAttach.getState().setEndHandle(id, pin.end, pin.h);
      else useEdgeAttach.getState().setWaypointHandle(id, pin.bend, pin.h);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved) arrowShaped(reshapeDescription(arrowName)); // one History step
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  /** Double-click a pinned handle: the curve picks that tangent again. */
  const releaseHandle = (index: number) => {
    if (!handlePinned(index)) return;
    startShapingArrow();
    if (index === 0) useEdgeAttach.getState().setEndHandle(id, "s", null);
    else if (index === curveAnchors.length - 1) useEdgeAttach.getState().setEndHandle(id, "t", null);
    else useEdgeAttach.getState().setWaypointHandle(id, index - 1, null);
    arrowShaped(reshapeDescription(arrowName));
  };
  /** Every handle to draw: its anchor, which side, and where its tip sits. */
  const tangentKnobs = curveHandleSet.flatMap((hs, i) =>
    (["in", "out"] as const)
      .filter((side) => hs[side])
      .map((side) => ({ i, side, anchor: curveAnchors[i], tip: handleTip(curveAnchors[i], hs[side]!, 22) })),
  );

  const effectiveStroke = isSelected
    ? "var(--pnv-selection-border)" // #335: the one selection blue

    : isCursorHighlighted
    ? "var(--pnv-cursor-highlight)"
    : hovered
    // #961: hover highlight — a light blue that reads on dark edges (the old
    // dark-grey bold was nearly invisible).
    ? "var(--pnv-edge-hover)"
    : (style?.stroke as string | undefined) ?? "var(--pnv-edge-default)";

  // #319: the line width scales each projection's per-type base width
  // (Mapping 2, Inactive 1.5, Dangling 2.5, …) rather than flattening them to
  // one value, so the type distinctions survive. An ordinary (Mapping) line is
  // drawn at exactly the chosen width (#107).
  const baseStrokeWidth = typeof style?.strokeWidth === "number" ? style.strokeWidth : 2;
  const scaledStrokeWidth = baseStrokeWidth * (lineWidth / 2);
  // The arrowhead grows and shrinks with the line (#107); at the default
  // width it is the size chosen in the Style tab.
  const headSize = arrowheadSize * edgeArrowheadScale(lineWidth);
  // #425: what the line ends in, as show_graph draws it: an arrow, or a
  // small box for a control projection.
  const arrowhead: Arrowhead = (data as { arrowhead?: Arrowhead } | undefined)?.arrowhead ?? "normal";
  const lineStyle = (data as { lineStyle?: string } | undefined)?.lineStyle ?? "solid";
  const boxSide = headSize * 1.2;
  return (
    <>
      {/* #253: an arrow a learning mechanism could train: a pulsing teal
          halo under it, steady under the pointer (index.css). */}
      {dropStatus === "valid" && (
        <path
          d={edgePath}
          data-testid="connect-arrow-halo"
          className={`pnv-connect-arrow-halo${hovered ? " pnv-connect-locked" : ""}`}
          strokeWidth={scaledStrokeWidth + 10}
          strokeLinecap="round"
        />
      )}
      <BaseEdge
        id={id}
        path={edgePath}
        // #23: marks an edge drawn along show_graph's own course.
        className={curve ? "pnv-edge-showgraph" : undefined}
        // show_graph's edge it follows, by its ends' names (#73).
        data-showgraph-ends={curve?.ends?.join("\u0000")}
        data-separated={curve?.separated ? "true" : undefined}
        // The nodes the edge is drawn between (#209): a member inside an open
        // frame, where the projection goes through the frame's interface.
        data-ends={`${source}\u0000${target}`}
        // #425: how it is drawn, for the show_graph agreement check.
        data-projection-type={(data as { type?: string } | undefined)?.type}
        data-arrowhead={arrowhead}
        data-line-style={lineStyle}
        data-self-loop={selfLoop ? "true" : undefined}
        interactionWidth={0}
        style={{
          // Spread per-type style first (color, dasharray, base width), then
          // override width + stroke so the dynamic values actually win — the
          // previous order let ...style clobber them, making thickness, hover,
          // and selection-recolor inert (#319).
          ...style,
          strokeWidth: hovered ? scaledStrokeWidth + EDGE_LINE_HOVER_EXTRA : isCursorHighlighted ? scaledStrokeWidth + EDGE_LINE_HIGHLIGHT_EXTRA : scaledStrokeWidth,
          stroke: effectiveStroke,
          opacity: dropStatus === "invalid" ? 0.4 : (style as { opacity?: number } | undefined)?.opacity,
        }}
      />
      {/* Wide invisible hit area ON TOP of BaseEdge — carries hover + the #951
          drag-to-bend. BaseEdge's own interaction path is disabled
          (interactionWidth=0) so this one reliably receives the pointerdown;
          selection is handled in startEdgeShape (click without motion). */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        // #587: hovered once the pointer moves over the line, not when a line
        // is drawn under a pointer standing still. Opening a model from a
        // menu leaves the pointer where the menu item was; the browser then
        // reports the line under it as entered, with no move, and it stayed
        // lit until the pointer next moved.
        onMouseMove={() => { if (!hovered) setHovered(true); }}
        onMouseLeave={() => setHovered(false)}
        onPointerDown={startEdgeShape}
        onDoubleClick={() => {
          if (!manual) return;
          startShapingArrow();
          useEdgeAttach.getState().clearWaypoints(id);
          arrowShaped(reshapeDescription(arrowName, "reset")); // #164
        }}
        // The cursor comes from index.css (#1301): the arrow under the
        // arrow setting, a grab hand under "hand". `nopan`: a drag here shapes
        // the arrow, in Auto too (#164), so the canvas must not take it over
        // (#975 explains why stopPropagation alone does not stop d3-zoom).
        className="projection-edge-hit nopan"
        data-layout={autoLayout ? "auto" : "custom"}
        data-selected={isSelected ? "true" : undefined}
        data-connect-target={dropStatus ?? undefined}
        style={{ pointerEvents: "stroke" }}
        // #662: the app's tooltip, by the pointer, not the browser's <title>.
        data-tip={`${tooltip ? tooltip + "\n" : ""}${autoLayout
          ? "drag: bend (the layout becomes Custom) · double-click: reset route"
          : "drag: bend · double-click: reset route"}`}
      />
      {/* Hidden measurement path — same geometry as the visible edge,
          referenced for getPointAtLength to position the chevron. */}
      <path ref={pathRef} data-testid="edge-measure-path" d={edgePath} fill="none" stroke="none" style={{ pointerEvents: "none" }} />
      {/* #39: the stalks from each anchor to its handles. */}
      {tangentKnobs.map((k) => (
        <line
          key={`tl-${k.i}-${k.side}`}
          data-testid="edge-curve-handle-line"
          x1={k.anchor.x} y1={k.anchor.y} x2={k.tip.x} y2={k.tip.y}
          stroke="var(--pnv-primary)"
          strokeWidth={1}
          style={{ pointerEvents: "none" }}
        />
      ))}
      {showArrowheads && arrow && arrowhead !== "none" && (
        <polygon
          points={arrowhead === "box"
            ? `0,${-boxSide / 2} 0,${boxSide / 2} ${-boxSide},${boxSide / 2} ${-boxSide},${-boxSide / 2}`
            : `0,0 ${-2 * headSize},${-headSize * 0.6} ${-2 * headSize},${headSize * 0.6}`}
          data-testid="edge-arrowhead"
          data-arrowhead-kind={arrowhead}
          data-head-size={headSize}
          fill={effectiveStroke}
          transform={`translate(${arrow.x} ${arrow.y}) rotate(${arrow.angle})`}
          style={{ pointerEvents: "none" }}
        />
      )}
      {/* #945/#953: connection dots at the edge's real floating attachment
          points (output = green at source, input = blue at target). Rendered in
          a ViewportPortal so they sit ABOVE the node layer — otherwise the node's
          DOM covers them and steals the drag (#953). Each is an invisible 16px
          grab target (drag/hover) wrapping the small visible dot. */}
      {floatingPorts && showPortDots && (
        <ViewportPortal>
          {([
            { x: sx, y: sy, color: "var(--pnv-port-output)", end: "s" as EdgeEnd, label: `output — ${source}${sourceHandleId ? " · " + sourceHandleId : ""}` },
            { x: tx, y: ty, color: "var(--pnv-port-input)", end: "t" as EdgeEnd, label: `input — ${target}${targetHandleId ? " · " + targetHandleId : ""}` },
          ]).map((d) => {
            // #961: a dot's own hover grows it, matching how a bend handle
            // answers the pointer. Edge hover still lifts both a little, so the
            // pair stays findable without singling one out.
            const hot = hoveredEnd === d.end;
            const r = hot ? 5 : hovered ? 4 : 3.2;
            return (
              <div key={d.end} data-testid="edge-port-dot" style={{ position: "absolute", transform: `translate(${d.x}px, ${d.y}px)`, pointerEvents: "none" }}>
                <div
                  // #975 — same d3-zoom handoff as the bend handles. #40: a
                  // control point shows the precise pointer, never the hand
                  // (index.css); it has nothing to say under Auto, so it is
                  // left as it is there.
                  className="nodrag nopan graph-control-point"
                  data-tip={`${d.label}\ndrag: move this edge · ${optionKeyName()}-drag: move the whole port${autoLayout ? "\n(the layout becomes Custom)" : ""}`}
                  onPointerDown={startDotDrag(d.end)}
                  // #250: the dot sits on the node's rim, above it, so a click
                  // on it is a click on the node: hand it on, and stop it here.
                  // Left to bubble, it reached the canvas, whose click clears
                  // the selection.
                  onClick={(ev) => {
                    ev.stopPropagation();
                    if (!dotDragged.current) clickNode(d.end === "s" ? source : target);
                  }}
                  // #587: on a move, as the line itself.
                  onMouseMove={() => {
                    if (!hovered) setHovered(true);
                    if (hoveredEnd !== d.end) setHoveredEnd(d.end);
                  }}
                  onMouseLeave={() => {
                    setHovered(false);
                    setHoveredEnd(null);
                  }}
                  style={{ position: "absolute", left: -8, top: -8, width: 16, height: 16, borderRadius: "50%", pointerEvents: "all" }}
                >
                  <div style={{ position: "absolute", left: 8 - r, top: 8 - r, width: 2 * r, height: 2 * r, borderRadius: "50%", background: d.color, border: `${hot ? 1.5 : 1}px solid var(--pnv-surface)`, boxSizing: "border-box", pointerEvents: "none" }} />
                </div>
              </div>
            );
          })}
        </ViewportPortal>
      )}
      {/* #951/#961/#965 (C): bend handles on an active edge, shown on ALL corners.
          User waypoints = solid blue (drag to move, double-click to remove).
          Forced/geometry bends = a distinct dashed-grey ring (auto separation);
          drag to take manual control (promotes), but not double-click-deletable
          (it's rule-driven). Above nodes via ViewportPortal. */}
      {handlesActive && cornerPts.length > 0 && (
        <ViewportPortal>
          {cornerPts.map((wp, i) => {
            const hot = hoveredWp === i; // #960: this handle is hovered
            const r = hot ? 18 : 14;
            const color = wp.forced ? "var(--pnv-edge-bend-forced)" : "var(--pnv-primary)"; // forced = muted grey, user = blue
            return (
              // zIndex keeps bend handles above the connection dots so every one
              // (incl. the outermost near an endpoint) is reachable (#960).
              <div key={`wp-${i}`} style={{ position: "absolute", transform: `translate(${wp.x}px, ${wp.y}px)`, pointerEvents: "none", zIndex: 20 }}>
                {/* 22px invisible grab target (so a slight miss still grabs the
                    bend, not the edge, #957) around the visible handle. */}
                <div
                  // #975: `nopan` is what actually stops the canvas from panning.
                  // stopPropagation on the React synthetic pointerdown doesn't —
                  // React Flow pans via d3-zoom, which listens natively on the
                  // pane and never sees React's synthetic propagation. Without
                  // this the handle tracks the cursor until d3-zoom's own drag
                  // threshold trips, then the canvas takes the gesture over.
                  // #40: `graph-control-point` gives it the precise pointer
                  // (the arrow, or the crosshair or circle), never the hand.
                  className="nodrag nopan graph-control-point"
                  // #1365: stable hook for e2e; a `title*="bend"` lookup also
                  // matches unrelated toolbar tooltips.
                  data-testid="edge-bend-handle"
                  data-bend-kind={wp.forced ? "forced" : "user"}
                  data-tip={wp.forced
                    ? "auto bend (geometry) · drag to take manual control"
                    : "drag: move bend · double-click: remove"}
                  onPointerDown={startWaypointDrag(i)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (!wp.forced) {
                      startShapingArrow();
                      useEdgeAttach.getState().removeWaypoint(id, i);
                      arrowShaped(reshapeDescription(arrowName)); // #164
                      return;
                    }
                    // #964: a forced bend is the router keeping this edge clear
                    // of something, so it cannot be deleted — but silently
                    // ignoring the gesture is the confusing part. Double-click
                    // removes a bend everywhere else, so say why it does not
                    // here, and point at what does work.
                    useNotificationStore
                      .getState()
                      .addNotification(
                        "info",
                        "This bend keeps the edge clear of what's in its way, so it can't be removed. Drag it to take manual control of the route.",
                        6000,
                      );
                  }}
                  onMouseEnter={() => setHoveredWp(i)}
                  onMouseLeave={() => setHoveredWp((v) => (v === i ? null : v))}
                  style={{ position: "absolute", left: -12, top: -12, width: 24, height: 24, borderRadius: "50%", pointerEvents: "all", display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                  <div style={{ width: r, height: r, borderRadius: "50%", background: hot ? color : "var(--pnv-surface)", border: `2px ${wp.forced ? "dashed" : "solid"} ${color}`, boxSizing: "border-box", transition: "width 0.1s, height 0.1s, background 0.1s" }} />
                </div>
              </div>
            );
          })}
        </ViewportPortal>
      )}
      {/* #39: tangent handles, above the nodes like the bend handles. Each is
          an 18px grab target round a small dot: filled once pinned, hollow
          while the curve picks the tangent itself. Shown only on a selected
          arrow, so they never cover a node otherwise. */}
      {tangentKnobs.length > 0 && (
        <ViewportPortal>
          {tangentKnobs.map((k) => {
            const pin = handlePinned(k.i);
            return (
              <div key={`th-${k.i}-${k.side}`} style={{ position: "absolute", transform: `translate(${k.tip.x}px, ${k.tip.y}px)`, pointerEvents: "none", zIndex: 21 }}>
                <div
                  // #975: nopan, or d3-zoom takes the drag over; #40: the precise pointer.
                  className="nodrag nopan graph-control-point pnv-curve-handle"
                  data-testid="edge-curve-handle"
                  data-anchor={k.i}
                  data-side={k.side}
                  data-pinned={pin ? "true" : "false"}
                  data-tip={pin
                    ? "drag: shape the curve · double-click: let the curve choose again"
                    : "drag: shape the curve"}
                  onPointerDown={startTangentDrag(k.i, k.side)}
                  onClick={(ev) => ev.stopPropagation()}
                  onDoubleClick={(ev) => { ev.stopPropagation(); releaseHandle(k.i); }}
                  style={{ position: "absolute", left: -9, top: -9, width: 18, height: 18, borderRadius: "50%", pointerEvents: "all", display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                  <div className="pnv-curve-handle-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: pin ? "var(--pnv-primary)" : "var(--pnv-surface)", border: "1.5px solid var(--pnv-primary)", boxSizing: "border-box" }} />
                </div>
              </div>
            );
          })}
        </ViewportPortal>
      )}
      {dropStatus === "invalid" && hovered && connectReason && (
        <EdgeLabelRenderer>
          <div
            role="status"
            data-testid="connect-refusal-reason"
            style={{
              position: "absolute",
              transform: `translate(-50%, calc(-100% - 10px)) translate(${labelX}px,${labelY}px)`,
              maxWidth: 260,
              width: "max-content",
              padding: "4px 8px",
              borderRadius: 4,
              background: "var(--pnv-surface)",
              border: "1px solid var(--pnv-border-light)",
              boxShadow: "var(--pnv-shadow-popover)",
              color: "var(--pnv-text-body)",
              fontSize: "var(--pnv-fs-12)",
              pointerEvents: "none",
              zIndex: 10,
            }}
          >
            {connectReason}
          </div>
        </EdgeLabelRenderer>
      )}
      {label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              // #250: hidden, the label is only transparent, and it sits on
              // the layer above the nodes. Catching the pointer then, it stole
              // clicks on the node beneath it (with ports shown, at the rim
              // where the arrow meets the node). It shows on hovering the
              // line, so it needs the pointer only while it's showing.
              pointerEvents: showLabel ? "all" : "none",
              fontSize: 10,
              color: isSelected ? "var(--pnv-selection-border)" : isCursorHighlighted ? "var(--pnv-cursor-highlight)" : "var(--pnv-text-secondary)",
              fontFamily: "monospace",
              fontWeight: isSelected || isCursorHighlighted ? 600 : 400,
              background: "var(--pnv-edge-label-bg)",
              padding: "2px 6px",
              borderRadius: 4,
              border: isSelected
                ? "1px solid var(--pnv-selection-border)"
                : isCursorHighlighted
                ? "1px solid var(--pnv-cursor-highlight)"
                : "1px solid var(--pnv-border-light)",
              whiteSpace: "nowrap",
              lineHeight: "14px",
              opacity: showLabel ? 1 : 0,
              transition: "opacity 0.15s",
              boxShadow: showLabel ? "var(--pnv-shadow-chip)" : "none",
            }}
            className="nodrag nopan"
            data-testid="line-name"
            data-edge-id={id}
            data-shortened={namePlace?.short ? "true" : undefined}
            // #508: a name shortened to fit says its whole self on hover.
            data-tip={namePlace?.short ? String(label) : undefined}
            // #587: on a move, as the line itself.
            onMouseMove={() => { if (!hovered) setHovered(true); }}
            onMouseLeave={() => setHovered(false)}
          >
            {shownName}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
