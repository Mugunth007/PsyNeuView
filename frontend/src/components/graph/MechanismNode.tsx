/**
 * Custom React Flow node for PsyNeuLink Mechanisms.
 * Supports role-based coloring (show_graph parity) and execution trace highlighting.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Handle, Position, useConnection, useStore, type NodeProps } from "@xyflow/react";
import { CONNECT_HANDLE, NODE_TARGET_HANDLE } from "./connectHandles";
import { targetStatus, useConnectTargets } from "@/stores/connectTargetsStore";
import { useSafeUpdateNodeInternals } from "@/hooks/useSafeUpdateNodeInternals";
import { usePortLayout } from "@/stores/portLayoutStore";
import type { MechanismData } from "@/stores/modelStore";
import { useGraphSettings, type GraphDirection } from "@/stores/graphSettingsStore";
import { findInSchedule, stepOf } from "@/utils/schedule";
import { useModelStore, NODE_HEIGHT, NODE_WIDTH } from "@/stores/modelStore";
import { expandedBoxFor, outlineThickness, shapedBoxFor } from "@/utils/nodeBox";
import { TYPE_COLORS, ROLE_COLORS, ROLE_TEXT_COLORS, ROLE_PRIORITY, roleColorFor, isFunctionType } from "@/constants/pnlTypes";
import { functionRefusal, toggleCompositionCollapse } from "@/utils/nodeActions";
import { usePaletteStore } from "@/stores/paletteStore";
import { formatTraceValue } from "@/utils/traceValues";
import { STALE_STYLE } from "@/stores/runStaleness";
import { useRunResults } from "@/stores/runResultsStore";
import { outputLabelText, outputLabelTitle, pillLabels as pnlPillLabels } from "@/utils/resultLabels";
import { ranAtStep } from "@/utils/stepHighlight";
import { ValueGrid, poolValues, useNodeGrid } from "@/components/common/ValueGrid";
import { useValueViews, valueViewFor } from "@/stores/valueViewStore";
import { NODE_OUTLINE_EMPHASIS_EXTRA, NODE_OUTLINE_EMPHASIS_ROOM, NODE_OUTLINE_SELECTED_EXTRA, useNodeOutlineWidth } from "@/stores/nodeOutlineStore";
import { useViewOnlyTagsStore } from "@/stores/viewOnlyTagsStore";
import {
  resolveOutputLabels,
  formatLabeledValue,
  labeledValueLines,
} from "@/utils/labels";
import { boundaryDir, boundaryInward, isCircle, isDrawnOutline, nodeShapeFor, shapeTooltip, type NodeShape } from "@/utils/nodeShape";
import { NodeShapeOutline } from "./NodeShapeOutline";
import { optionKeyName } from "@/shortcuts/keyLabels";
import {
  EXPAND_INSET,
  expandCounterScale,
  useCompositionButtonDims,
  type CompositionButtonDims,
} from "@/stores/compositionButtonSizeStore";

/** #409: Option-drag on a Mac, Alt-drag elsewhere — the same key (`altKey`). */
const PORT_DRAG_TIP = `${optionKeyName()}-drag to move this port around the node`;

/**
 * The room a collapsed composition keeps for its Expand button at its right
 * edge (and the same on its left, so the name stays centred): the frame
 * buttons' 28 px (#194) and a gap either side. The button's size is a setting
 * now (#594) but the room is not, so no size changes the node or moves
 * anything: a larger button keeps its gap from the edge and reaches to the
 * left, no wider than COMPOSITION_EXPAND_MAX_WIDTH, so it stops short of the
 * name.
 */
const EXPAND_BUTTON_WIDTH = 28;
const EXPAND_BUTTON_GAP = EXPAND_INSET;
const EXPAND_BUTTON_ROOM = EXPAND_BUTTON_WIDTH + 2 * EXPAND_BUTTON_GAP;

/**
 * A collapsed composition's Expand button, the size of the frame's buttons
 * (#194, #594), so it is as easy to find and press as the Collapse it undoes.
 * Zoomed out it stops shrinking at the frame buttons' floor (18, 20 or 24 px
 * on screen, by size), drawn larger by `scale` from its right edge, growing
 * into the node, never past its edges where lines end (expandCounterScale).
 * Then it may cover part of the name, which shortens with an ellipsis; the
 * node's tooltip has it in full.
 */
function ExpandButton({
  label,
  onExpand,
  dims,
  scale,
}: {
  label: string;
  onExpand: (e: React.MouseEvent) => void;
  dims: CompositionButtonDims;
  scale: number;
}) {
  return (
    <button
      onClick={onExpand}
      data-tip="Expand this composition to show its contents"
      aria-label={`Expand composition ${label}`}
      // #418: + stays its own symbol, but says the composition is collapsed.
      aria-expanded={false}
      data-testid="composition-expand"
      data-enlarged={scale > 1 ? "true" : undefined}
      style={{
        position: "absolute",
        right: EXPAND_BUTTON_GAP,
        top: "50%",
        transform: `translateY(-50%)${scale > 1 ? ` scale(${scale})` : ""}`,
        transformOrigin: "100% 50%",
        zIndex: scale > 1 ? 1 : undefined,
        cursor: "pointer",
        fontSize: dims.glyph,
        lineHeight: 1,
        minWidth: dims.width,
        height: dims.height,
        boxSizing: "border-box",
        padding: "0 6px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        border: "1px solid var(--pnv-composition-control-border)",
        borderRadius: 4,
        background: "var(--pnv-surface)",
        color: "var(--pnv-composition-control-text)",
        fontWeight: 600,
      }}
    >
      +
    </button>
  );
}

/** How tall the value pill's grid is (#1387): its 10px line of text. */
const PILL_GRID_HEIGHT = 10;

/** Map graph direction to handle positions for inputs (target) and outputs (source). */
function getHandlePositions(dir: GraphDirection): { input: Position; output: Position } {
  switch (dir) {
    case "BT": return { input: Position.Bottom, output: Position.Top };
    case "LR": return { input: Position.Left, output: Position.Right };
    case "RL": return { input: Position.Right, output: Position.Left };
    default:   return { input: Position.Top, output: Position.Bottom };
  }
}

// Okabe-Ito palette — distinguishable for the most common color-vision deficiencies.
// https://jfly.uni-koeln.de/color/
const PORT_COLORS = {
  input: "var(--pnv-port-input)",          // blue
  output: "var(--pnv-port-output)",        // bluish green
  parameter: "var(--pnv-port-parameter)",  // orange
} as const;

// Spread N ports evenly along the node edge, using ~80% of the edge so
// endpoints don't crowd the node's corners. Single port sits centered.
// Returns a unitless percent (0–100) for use in ellipse-boundary math.
function getPortOffsetPct(index: number, count: number): number {
  if (count <= 1) return 50;
  return 10 + (index * 80) / (count - 1);
}

type EllipseArc = "top" | "bottom" | "left" | "right";

// Project a linear edge offset onto the boundary of the ellipse inscribed
// in the node's bounding box. `pct` (0–100) is the linear position along
// the bounding-box edge; the returned (left, top) percentages place the
// port directly on the visible oval curve.
//   For top/bottom arcs: pct walks the horizontal axis 0%→100%, the result
//     pulls vertically toward the center as you approach the corners.
//   For left/right arcs: pct walks the vertical axis 0%→100%, the result
//     pulls horizontally inward at the top and bottom.
// A node of another shape (#192, #193) pulls in by that shape's outline
// instead: not at all for a rectangle, down the cut corners for an octagon.
function ellipseBoundaryStyle(shape: NodeShape, arc: EllipseArc, pct: number): React.CSSProperties {
  const t = (pct - 50) / 50;            // -1..1
  const inward = boundaryInward(shape, t) * 50; // distance from edge toward center, in %
  switch (arc) {
    case "top":    return { left: `${pct}%`, top: `${inward}%`,         right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" };
    case "bottom": return { left: `${pct}%`, top: `${100 - inward}%`,   right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" };
    case "left":   return { top: `${pct}%`, left: `${inward}%`,         right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" };
    case "right":  return { top: `${pct}%`, left: `${100 - inward}%`,   right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" };
  }
}

// #282: place a port at an arbitrary angle around the node oval (the ellipse
// parameter, radians). Point on the inscribed ellipse in box-percent units,
// or on the node's own outline for another shape.
function anglePortStyle(shape: NodeShape, angle: number): React.CSSProperties {
  const [x, y] = boundaryDir(shape, Math.cos(angle), Math.sin(angle));
  return {
    left: `${50 + 50 * x}%`,
    top: `${50 + 50 * y}%`,
    right: "auto",
    bottom: "auto",
    transform: "translate(-50%, -50%)",
  };
}

// Map graph direction → which arc each port role sits on.
function arcsForDirection(dir: GraphDirection): { input: EllipseArc; output: EllipseArc; parameter: EllipseArc } {
  switch (dir) {
    case "BT": return { input: "bottom", output: "top",    parameter: "left" };
    case "LR": return { input: "left",   output: "right",  parameter: "top" };
    case "RL": return { input: "right",  output: "left",   parameter: "top" };
    default:   return { input: "top",    output: "bottom", parameter: "left" }; // TB
  }
}

function getRoleColor(roles: string[], custom: Record<string, string> | null): string {
  return roleColorFor(roles, custom);
}

// The role's colour as text or behind white text: darker than the outline
// for the roles whose outline colour is too light to read (#190). A colour
// chosen in Graph ▸ Style is the user's, and is used as it is.
function getRoleTextColor(roles: string[], custom: Record<string, string> | null): string {
  if (custom) return getRoleColor(roles, custom);
  if (roles.includes("INPUT") && roles.includes("OUTPUT")) return ROLE_COLORS.SINGLETON;
  const role = ROLE_PRIORITY.find((r) => roles.includes(r));
  return (role && (ROLE_TEXT_COLORS[role] || ROLE_COLORS[role])) || ROLE_COLORS.INTERNAL;
}

const BOLD_ROLES = ["INPUT", "OUTPUT", "PROBE", "CONTROL", "CONTROLLER", "CONTROLLER_OBJECTIVE"];

/** Whether a node's outline is drawn heavier for its role (INPUT, OUTPUT, CONTROL…). */
function hasBoldRole(roles: string[] | undefined): boolean {
  return !!roles && roles.some((r) => BOLD_ROLES.includes(r));
}

/** A child of the node laid out with its text, not pinned at an edge (badges, ports, outline). */
function inFlow(child: Element): boolean {
  return child instanceof HTMLElement && getComputedStyle(child).position !== "absolute";
}

/**
 * The box round the node's text (#333): the union of its children that are
 * laid out in the column, in the node's own pixels, so the canvas's zoom
 * doesn't enter into it. Null when there is none.
 */
function textExtent(el: HTMLElement): { width: number; height: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const child of Array.from(el.children)) {
    if (!inFlow(child)) continue;
    const c = child as HTMLElement;
    x0 = Math.min(x0, c.offsetLeft);
    y0 = Math.min(y0, c.offsetTop);
    x1 = Math.max(x1, c.offsetLeft + c.offsetWidth);
    y1 = Math.max(y1, c.offsetTop + c.offsetHeight);
  }
  return x1 > x0 && y1 > y0 ? { width: x1 - x0, height: y1 - y0 } : null;
}

export const MechanismNode = memo(function MechanismNode({
  id,
  data,
  selected,
}: NodeProps) {
  const d = data as unknown as MechanismData;
  const [hoveredPort, setHoveredPort] = useState<{
    name: string;
    role: "input" | "output" | "parameter";
    shape: number[];
  } | null>(null);
  // #336: hover on the trace-step value pill reveals a richer tooltip with
  // the output-port name + shape, snapshot category, trial number, and
  // full-precision value.
  const [pillHovered, setPillHovered] = useState(false);
  const colorByRole = useGraphSettings((s) => s.colorByRole);
  const showDimensions = useGraphSettings((s) => s.showDimensions);
  const showFullTypes = useGraphSettings((s) => s.showFullTypes);
  const showPortDots = useGraphSettings((s) => s.showPortDots);
  // #945: under floating attachment, each edge draws its own connection dot at
  // its real attachment point (ProjectionEdge). The single fixed input/output
  // dot would then sit where no edge lands, so hide it; parameter ports (which
  // carry no projection) keep their fixed dot.
  const floatingPorts = useGraphSettings((s) => s.floatingPorts);
  const showConnDots = showPortDots && !floatingPorts;
  // #656: a port no projection uses has no edge to draw its dot, so under
  // floating attachment it keeps its fixed dot: every port shows with Show
  // ports on, a newly added one included. Read as one string, so the node
  // redraws only when its own unused ports change.
  const unusedPorts = useModelStore((s) => {
    if (!showPortDots || !floatingPorts) return "";
    const d = data as { inputPorts?: { name: string }[]; outputPorts?: { name: string }[] };
    const used = new Set<string>();
    for (const e of s.edges) {
      if (e.target === id) used.add(`in:${e.targetHandle ?? d.inputPorts?.[0]?.name ?? ""}`);
      if (e.source === id) used.add(`out:${e.sourceHandle ?? d.outputPorts?.[0]?.name ?? ""}`);
    }
    return [
      ...(d.inputPorts ?? []).map((p) => `in:${p.name}`),
      ...(d.outputPorts ?? []).map((p) => `out:${p.name}`),
    ].filter((k) => !used.has(k)).join("\n");
  });
  const portDotShown = (role: "in" | "out", name: string) =>
    showConnDots || (unusedPorts !== "" && unusedPorts.split("\n").includes(`${role}:${name}`));
  const showNodeNames = useGraphSettings((s) => s.showNodeNames);
  const showNodeElements = useGraphSettings((s) => s.showNodeElements);
  const showExecutionOrder = useGraphSettings((s) => s.showExecutionOrder);
  const direction = useGraphSettings((s) => s.direction);
  // Settings ▸ Appearance ▸ Node outlines (#42).
  const nodeBorderWidth = useNodeOutlineWidth();
  // #253: a connection is being dragged, so this node accepts the drop.
  const connecting = useConnection((c) => c.inProgress);
  // #253: PsyNeuLink's answer for this node while a connection is dragged
  // from another node: a valid target lights up, an invalid one dims and,
  // under the pointer, says why. The node being dragged from stays as it is.
  const dragFromHere = useConnection((c) => c.inProgress && c.fromNode?.id === id);
  const pointerOnHere = useConnection((c) => c.inProgress && c.toNode?.id === id);
  const connectReason = useConnectTargets((s) => (s.targets ? s.targets[d.varName || ""] : undefined));
  const connectStatus = useConnectTargets((s) => targetStatus(s.targets, d.varName));
  // #348: a function picked up in the Components panel goes onto a
  // mechanism. Those that can take it glow like a connection's drop targets
  // (#253); one that can't shows a not-allowed pointer and says why. The
  // same while one is dragged from the panel (#354).
  const armedFunction = usePaletteStore((s) =>
    s.armed && isFunctionType(s.armed.type) ? s.armed.type : s.draggingFunction,
  );
  const functionReason = armedFunction ? functionRefusal(d, armedFunction) : null;
  const dropStatus = connecting && !dragFromHere
    ? connectStatus
    : armedFunction ? (functionReason ? "invalid" : "valid") : null;
  const nodeBorderWidthEmphasis = nodeBorderWidth + NODE_OUTLINE_EMPHASIS_EXTRA;
  const expanded = useGraphSettings((s) => s.expandedNodes.has(d.label || ""));

  // #282: draggable ports. `portOverrides` holds this node's per-port angular
  // placements around the oval; Alt-dragging a port dot updates it, and we ask
  // React Flow to remeasure so edges re-anchor to the moved handle.
  // Not React Flow's own: that one crashes on a name with a newline (#1236).
  const updateNodeInternals = useSafeUpdateNodeInternals();
  const portOverrides = usePortLayout((s) => s.overrides[id]);
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, portOverrides, updateNodeInternals]);
  const startPortDrag = useCallback(
    (portKey: string) => (e: React.PointerEvent) => {
      // Plain drag on a handle starts a connection (React Flow); Alt-drag
      // repositions the port around the oval instead.
      if (!e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      const nodeEl = (e.currentTarget as HTMLElement).closest(
        ".react-flow__node",
      ) as HTMLElement | null;
      if (!nodeEl) return;
      const setOverride = usePortLayout.getState().setOverride;
      const move = (ev: PointerEvent) => {
        const r = nodeEl.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const a = r.width / 2 || 1, b = r.height / 2 || 1;
        // Project the cursor onto the ellipse → its parameter angle.
        setOverride(id, portKey, Math.atan2((ev.clientY - cy) / b, (ev.clientX - cx) / a));
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        // #282: persist the override to the sidecar, keyed by node varName (like
        // node positions) so it survives reload. View-independent, so one save
        // regardless of nested/flat view.
        const { filePath, nodes } = useModelStore.getState();
        if (!filePath) return;
        const idToVar: Record<string, string> = {};
        for (const n of nodes) idToVar[n.id] = (n.data as any)?.varName || n.id;
        const overrides = usePortLayout.getState().overrides;
        const portPositions: Record<string, Record<string, number>> = {};
        for (const [nid, ports] of Object.entries(overrides)) {
          portPositions[idToVar[nid] || nid] = ports;
        }
        void fetch("/api/model/save-layout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file_path: filePath, portPositions }),
        }).catch(() => {});
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [id],
  );
  // show_graph's shape for this node (#192, #193): an oval, or an octagon
  // for a feedback sender, a double octagon for a controller, a double
  // outline for a node on a cycle, a rectangle for a collapsed composition;
  // where the backend asked show_graph, the shape show_graph itself gives it
  // (#385). The oval, circle and rectangle are CSS borders; the rest are drawn.
  const shape = nodeShapeFor(d);
  const drawnOutline = isDrawnOutline(shape);
  // #385: show_graph's circles are circles, as wide as they are tall.
  const circle = isCircle(shape);

  const portStyle = (arc: EllipseArc, pct: number, portKey: string): React.CSSProperties => {
    const ov = portOverrides?.[portKey];
    return ov != null ? anglePortStyle(shape, ov) : ellipseBoundaryStyle(shape, arc, pct);
  };

  const isCollapsedComposition = d.type === "Composition";

  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (isCollapsedComposition) {
      void toggleCompositionCollapse(d.label || "", "open");
    } else {
      useGraphSettings.getState().toggleExpandedNode(d.label || "");
    }
  }, [d.label, isCollapsedComposition]);

  const onExpandComposition = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    void toggleCompositionCollapse(d.label || "", "open");
  }, [d.label]);

  // #594: Expand's size, and how much larger than the zoom it is drawn when
  // zoomed out. Read for a collapsed composition only, so other nodes never
  // redraw as the canvas zooms.
  const expandDims = useCompositionButtonDims();
  const expandScale = useStore((s) => {
    if (!isCollapsedComposition) return 1;
    const m = s.nodeLookup.get(id)?.measured;
    return expandCounterScale(expandDims, s.transform[2], { width: m?.width, height: m?.height });
  });
  const expandEnlarged = expandScale > 1;
  // Its width, and whether it then reaches past the room the node keeps for
  // it into the name's (only then is the name shortened, below).
  const expandWidth = expandDims.width * expandScale;
  const nameShortened = expandEnlarged && EXPAND_BUTTON_GAP + expandWidth + 2 > EXPAND_BUTTON_ROOM;

  // #594: Enter on a collapsed composition that has the keyboard focus expands
  // it, as a double-click does. React Flow puts the focus on the node's
  // wrapper, around this component, so listen there.
  useEffect(() => {
    if (!isCollapsedComposition) return;
    const wrapper = bodyRef.current?.closest<HTMLElement>(".react-flow__node");
    if (!wrapper) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.target !== wrapper || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      void toggleCompositionCollapse(d.label || "", "open");
    };
    wrapper.addEventListener("keydown", onKey);
    return () => wrapper.removeEventListener("keydown", onKey);
  }, [isCollapsedComposition, d.label]);

  // Check if this node is view-only (not in lineMap, so params can't be edited)
  const lineMap = useModelStore((s) => s.lineMap);
  const isViewOnly = d.varName ? !(d.varName in lineMap) : false;
  // #211: its "view only" tag is hidden by default, as show_graph draws no
  // such tag (Settings ▸ Appearance ▸ Node tags); the hover text below and
  // the Inspector's notice say it either way.
  const showViewOnlyTag = useViewOnlyTagsStore((s) => s.tags === "shown") && isViewOnly;
  const viewOnlyNote = "View only: this node's declaration can't be edited from the GUI.";
  // #662: every node says what it is (its name and PsyNeuLink type) on hover
  // and keyboard focus; then its shape's meaning, and view only, below.
  const identity = [d.label, d.type].filter(Boolean).join(" · ");
  const nodeNotes = [shapeTooltip(shape), isViewOnly ? viewOnlyNote : undefined].filter(Boolean).join(" ");
  const nodeTooltip = [identity, nodeNotes].filter(Boolean).join("\n") || undefined;

  const typeColor = TYPE_COLORS[d.type] || "var(--pnv-role-internal)";
  const customRoleColors = useGraphSettings((s) => s.customRoleColors);
  const roleColor = getRoleColor(d.roles || [], customRoleColors);
  const accentColor = colorByRole ? roleColor : typeColor;
  const accentTextColor = colorByRole ? getRoleTextColor(d.roles || [], customRoleColors) : typeColor;
  const bold = colorByRole && hasBoldRole(d.roles);
  const borderWidth = bold ? nodeBorderWidthEmphasis : nodeBorderWidth;
  // The heaviest outline the box allows for: an emphasis outline keeps the
  // room it had before #589 thinned it, so no node changes size.
  const roomWidth = bold ? nodeBorderWidth + NODE_OUTLINE_EMPHASIS_ROOM : nodeBorderWidth;

  // A feedback sender, a cycle node and a controller now carry their meaning
  // in their shape (#192); the objective mechanism keeps its double oval.
  const borderStyle = d.isObjectiveMechanism && shape === "oval" ? "double" : "solid";

  // Role label for role-coloring mode
  const roleLabel = colorByRole && d.roles?.length
    ? (d.roles.includes("INPUT") && d.roles.includes("OUTPUT")
        ? "INPUT/OUTPUT"
        : d.roles.find((r) => ROLE_PRIORITY.includes(r)) || d.roles[0])
    : null;

  // Execution trace state
  const executionCounts = useModelStore((s) => s.executionCounts);
  // #674: the run behind the badge and value pill is out of date: both stay,
  // dimmed, and say so on hover. Undo back makes them current again.
  const runOutOfDate = useRunResults((s) => s.stale);
  const executionTrace = useModelStore((s) => s.executionTrace);
  const traceStep = useModelStore((s) => s.traceStep);

  // Lifetime total for the run (static; populated once when the run returns).
  const totalExecCount = executionCounts[d.varName] || executionCounts[d.label] || 0;

  // Live count: when the user is stepping (traceStep !== null), count how many
  // times this node has fired up to and including the current step. When no
  // step is active, fall back to the lifetime total — so the badge reads as
  // a final tally before stepping starts (or after Clear), and turns into a
  // live counter the moment the user begins stepping.
  let execCount = totalExecCount;
  if (traceStep !== null) {
    execCount = 0;
    const upto = Math.min(traceStep, executionTrace.length - 1);
    for (let i = 0; i <= upto; i++) {
      const step = executionTrace[i];
      if (step && (step.includes(d.varName) || step.includes(d.label))) {
        execCount++;
      }
    }
  }

  // #365: the same test the current trial card uses, so the two agree.
  // A collapsed composition is active when any node inside it runs.
  const isActiveStep = ranAtStep(executionTrace, traceStep, [d.varName, d.label, ...(d.memberNames ?? [])]);

  // #312: while stepping, show the value this node produced at the active
  // step. Joined from debugger snapshots (which carry per-node output) by
  // scheduler step in the store. Undefined when the snapshot lacks a value
  // or the PsyNeuLink build has no `_debugger` hook — render nothing then.
  const traceStepValues = useModelStore((s) => s.traceStepValues);
  const modelLabels = useModelStore((s) => s.modelLabels);
  let activeValue: unknown;
  let activeTrial: number | null = null;
  if (isActiveStep && traceStep !== null) {
    const byNode = traceStepValues.get(traceStep);
    if (byNode) {
      const entry = byNode[d.varName] ?? byNode[d.label];
      if (entry) {
        activeValue = entry.value;
        activeTrial = entry.trial;
      }
    }
  }
  // #361 Layer 3: resolve sidecar labels for the default output port.
  // Looked up by varName first (matches the YAML's top-level keys), then
  // by label as fallback for nodes whose display label differs.
  // #11: pass the node's outputPorts so the resolver can pick up
  // model-intrinsic element_names (Layer 1) before falling through to
  // the sidecar (Layer 3).
  const pillLabels =
    activeValue !== undefined
      ? resolveOutputLabels(modelLabels, d.varName, undefined, d.outputPorts) ??
        resolveOutputLabels(modelLabels, d.label, undefined, d.outputPorts)
      : null;
  const pillLabeledLines =
    activeValue !== undefined ? labeledValueLines(activeValue, pillLabels) : null;
  // #588: PsyNeuLink labels in the pill, as Run State shows them (#540): the
  // output label the value matches exactly, or the label an input node's
  // trial was given. `red [[1,0]]`.
  const trialInputs = useRunResults((s) => s.results?.trialInputs);
  const pnlLabels =
    activeValue !== undefined
      ? pnlPillLabels(d, d.label.replace(/-\d+$/, ""), activeValue, trialInputs, activeTrial)
      : null;
  const pillOutputLabel = outputLabelText(pnlLabels?.output);
  const pillInputLabel = pnlLabels?.input ?? null;
  const pillLabelText = pillOutputLabel ?? pillInputLabel;
  const pillLabelTitle = pillOutputLabel
    ? outputLabelTitle(pnlLabels!.output)
    : pillInputLabel
      ? `PsyNeuLink input label: this trial was given "${pillInputLabel}"`
      : null;

  // #1387: a node shown as a grid (chosen in the Run panel or Run State)
  // draws its value in the pill as a tiny grid, one text line tall so the
  // pill, and the node, keep their size; the hover shows it larger. The
  // shading covers every step's value, so only the cells change as you step.
  const asGrid = useValueViews((s) => valueViewFor(s.views, d.label, d.varName)?.as === "grid");
  const pillScaleFrom = useMemo(() => {
    if (!asGrid) return undefined;
    const all: unknown[] = [];
    for (const byNode of traceStepValues.values()) {
      const e = byNode[d.varName] ?? byNode[d.label];
      if (e) all.push(e.value);
    }
    return poolValues(all);
  }, [asGrid, traceStepValues, d.varName, d.label]);
  const { grid: pillGrid } = useNodeGrid(
    [d.label, d.varName],
    activeValue,
    d.outputPorts?.[0]?.shape,
    pillScaleFrom,
  );
  // One text line is 10px of grid: at most 10 rows, a pixel or more each.
  const pillCell = pillGrid && pillGrid.shape.rows <= PILL_GRID_HEIGHT
    ? Math.max(1, Math.floor(PILL_GRID_HEIGHT / pillGrid.shape.rows))
    : null;

  // Cursor-driven highlight (code editor cursor inside this node's decl block).
  // Distinct from selection — preserves the user's Inspector context while
  // showing the code-to-canvas correspondence.
  const cursorHighlightedNodeId = useModelStore((s) => s.cursorHighlightedNodeId);
  const isCursorHighlighted = !selected && !isActiveStep && cursorHighlightedNodeId === id;

  // #386: this node's execution phase, derived from the scheduler's
  // consideration queue (each step is a set of nodes that fire concurrently).
  // Read-only — it shows the consequence of the conditions, not an edit surface.
  // #770: its own composition's, so a nested node's number is its place there.
  const executionPhase = useModelStore((s) => {
    const at = findInSchedule(s.schedules, d);
    return at && at.schedule.mode !== "EXACT_TIME" ? stepOf(at.schedule, at.name) : null;
  });

  // #318: one uniform border on all four sides. The previous code forced the
  // top border to min 3px (and a different color), which read as a thicker
  // top/bottom edge on the oval — a user flagged it as a rendering bug.
  // #365: a node active at the current step keeps its role outline; the step
  // shows as the selection-blue fill, ring and glow instead (never green).
  const ovalBorderColor = selected ? accentColor : (colorByRole ? accentColor : "var(--pnv-node-border)");
  // Heavier than its own outline at any width, so selection always shows (#42).
  const ovalBorderWidth = isActiveStep || selected ? borderWidth + NODE_OUTLINE_SELECTED_EXTRA : borderWidth;
  const ovalBorderStyle = isActiveStep || selected ? "solid" : borderStyle;

  // A drawn outline (octagon, double octagon, double outline) takes the
  // border's place: the box itself has none, and the SVG below draws the
  // shape in the border's colour and width with the ring and shadow the oval
  // would have. The cut corners of an octagon, and the second line of a
  // double outline, need more room round the name.
  const background = isActiveStep ? "var(--pnv-step-active-fill)" : "var(--pnv-surface)";
  const ring = isActiveStep
    ? "var(--pnv-step-active-ring)"
    : selected
    // #335: the ring is the one selection blue, the same as a selected edge
    // and the current trial; the outline itself keeps the node's role colour.
    ? "color-mix(in srgb, var(--pnv-selection-border) 40%, transparent)"
    : isCursorHighlighted
    ? "var(--pnv-cursor-highlight)"
    : undefined;
  // #210, #385: a node showing just its name has show_graph's shape and
  // proportions, by Graphviz's rule (utils/nodeBox.ts shapedBoxFor), at
  // PsyNeuView's scale: the name fits inside the outline. Its outline is
  // inside the box, so the box allows for it at its heaviest, selected, and so
  // doesn't change size when selected. With the type and role tags on, it is
  // the roomier slot of #122.
  const double = shape === "doublecircle" || shape === "doubleoctagon";
  const outline = outlineThickness(double, roomWidth + NODE_OUTLINE_SELECTED_EXTRA);
  // #211: a collapsed composition's Expand button sits at the node's right
  // edge, out of its middle, so a click on the node selects it rather than
  // opening it. The same room on the left keeps the name centred.
  const expandRoom = isCollapsedComposition ? EXPAND_BUTTON_ROOM : 0;
  const nameBox = useMemo(
    () => shapedBoxFor(d.label || "", shape, outline, 2 * expandRoom),
    [d.label, shape, outline, expandRoom],
  );
  // A circle with the tags on is sized by its text, measured below (#385);
  // the roomy slot is wider than tall.
  const minBox = showNodeElements && !circle ? { width: NODE_WIDTH, height: NODE_HEIGHT } : nameBox;
  // Just the name: the box already rings it with room. Otherwise an octagon's
  // cut corners, and a heavy or double line, need room round the text.
  const [padY, padX] =
    circle || (!showNodeElements && !expanded)
      ? [0, 0]
      : shape === "doubleoctagon"
      ? [Math.max(16, outline + 4), 37 + outline]
      : shape === "octagon"
      ? [Math.max(12, outline + 4), 36 + outline]
      : showNodeElements
      ? [10, 24]
      : [4, 8];
  const padding = `${padY}px ${padX + expandRoom}px`;

  // #333: an expanded node is as big as its shape needs to be to hold its
  // text. The text's box, measured once it is laid out, is enlarged to the
  // shape that holds it (utils/nodeBox.ts). Measured before paint, so the
  // node never shows at the smaller size; and again when the text's size
  // changes on its own (a font arriving). A collapsed node is untouched.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [expandedFit, setExpandedFit] = useState<{ width: number; height: number } | null>(null);
  const fitExpanded = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return;
    const content = textExtent(el);
    const box = content ? expandedBoxFor(content, shape, outline) : null;
    setExpandedFit((was) =>
      was && box && Math.abs(was.width - box.width) < 1 && Math.abs(was.height - box.height) < 1 ? was : box,
    );
  }, [shape, outline]);
  // #385: a circle is fitted to its text this way too, collapsed or not, so
  // the tags (or a long function name) never stretch it into an oval.
  const fitted = expanded || circle;
  useLayoutEffect(() => {
    if (fitted) fitExpanded();
    else if (expandedFit) setExpandedFit(null);
  });
  useEffect(() => {
    const el = bodyRef.current;
    if (!fitted || !el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fitExpanded());
    for (const child of Array.from(el.children)) if (inFlow(child)) ro.observe(child);
    return () => ro.disconnect();
  }, [fitted, fitExpanded]);
  const fit = fitted ? expandedFit : null;
  // A circle's box is square: the larger of what its name and its text need.
  const side = circle ? Math.max(minBox.width, minBox.height, fit?.width ?? 0, fit?.height ?? 0) : 0;

  return (
    <>
      {/* Outside the node's box, so it isn't dimmed with it. */}
        {dropStatus === "invalid" && pointerOnHere && connectReason && (
          <div
            role="status"
            data-testid="connect-refusal-reason"
            style={{
              position: "absolute",
              bottom: "calc(100% + 8px)",
              left: "50%",
              transform: "translateX(-50%)",
              width: "max-content",
              maxWidth: 260,
              padding: "4px 8px",
              borderRadius: 4,
              background: "var(--pnv-surface)",
              border: "1px solid var(--pnv-border-light)",
              boxShadow: "var(--pnv-shadow-popover)",
              color: "var(--pnv-text-body)",
              fontSize: "var(--pnv-fs-12)",
              textAlign: "left",
              pointerEvents: "none",
              zIndex: 10,
            }}
          >
            {connectReason}
          </div>
        )}
    <div
      ref={bodyRef}
      // #333: caught on the way down, not on the way back up. Where nodes
      // can't be dragged (an automatic layout), React Flow's double-click zoom
      // on the pane stops the event before React's own handler sees it, so
      // the node zoomed the canvas instead of expanding.
      onDoubleClickCapture={onDoubleClick}
      data-node-shape={shape}
      data-connect-target={dropStatus ?? undefined}
      data-function-target={armedFunction ? (functionReason ? "invalid" : "valid") : undefined}
      // #253: a valid drop target pulses a teal halo (index.css), held steady
      // under the pointer; a halo, so it doesn't read as the selection ring,
      // and nothing moves or resizes.
      className={
        [
          dropStatus === "valid" ? `pnv-connect-target${pointerOnHere ? " pnv-connect-locked" : ""}` : "",
          isActiveStep ? "pnv-step-active" : "",
        ].filter(Boolean).join(" ") || undefined
      }
      data-step-active={isActiveStep ? "true" : undefined}
      data-testid="mechanism-node-body"
      // #348: with a function picked up, the pointer says why it can't go here.
      data-tip={functionReason ?? nodeTooltip}
      style={{
        opacity: dropStatus === "invalid" ? 0.4 : undefined,
        padding,
        borderRadius: shape === "rectangle" ? 0 : "50%",
        border: drawnOutline ? "none" : `${ovalBorderWidth}px ${ovalBorderStyle} ${ovalBorderColor}`,
        background: drawnOutline ? "transparent" : background,
        boxShadow: drawnOutline
          ? "none"
          : isActiveStep
          ? "0 0 0 2px var(--pnv-step-active-ring), var(--pnv-step-active-glow), var(--pnv-shadow-node-raised)"
          : selected
          ? "0 0 0 2px color-mix(in srgb, var(--pnv-selection-border) 40%, transparent), var(--pnv-shadow-node-raised)"
          : isCursorHighlighted
          ? "0 0 0 2px var(--pnv-cursor-highlight), var(--pnv-cursor-glow)"
          : "var(--pnv-shadow-node)",
        boxSizing: "border-box",
        minWidth: circle ? side : fit ? Math.max(minBox.width, fit.width) : minBox.width,
        minHeight: circle ? side : fit ? Math.max(minBox.height, fit.height) : minBox.height,
        textAlign: "center" as const,
        display: "flex",
        flexDirection: "column" as const,
        alignItems: "center",
        justifyContent: "center",
        transition: "box-shadow 0.2s ease, border-color 0.2s ease, background 0.2s ease",
        position: "relative",
      }}
    >
      {drawnOutline && (
        <NodeShapeOutline
          shape={shape}
          stroke={ovalBorderColor}
          strokeWidth={ovalBorderWidth}
          fill={background}
          ring={ring}
          shadow={
            isActiveStep
              ? "drop-shadow(var(--pnv-step-active-glow))"
              : selected
              ? "drop-shadow(var(--pnv-shadow-node-raised))"
              : isCursorHighlighted
              ? "drop-shadow(var(--pnv-cursor-glow))"
              : "drop-shadow(var(--pnv-shadow-node))"
          }
        />
      )}

      {/* Port hover tooltip — name, role, shape */}
      {hoveredPort && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% + 8px)",
            left: "50%",
            transform: "translateX(-50%)",
            background: "var(--pnv-tooltip-bg)",
            color: "var(--pnv-on-primary)",
            padding: "5px 9px",
            borderRadius: 4,
            fontSize: 11,
            fontFamily: "monospace",
            whiteSpace: "nowrap",
            pointerEvents: "none",
            zIndex: 1000,
            boxShadow: "var(--pnv-shadow-tooltip)",
          }}
        >
          <span style={{ color: PORT_COLORS[hoveredPort.role], fontWeight: 700, marginRight: 6 }}>
            {hoveredPort.role.toUpperCase()}
          </span>
          {hoveredPort.name}
          {hoveredPort.shape.length > 0 && (
            <span style={{ color: "var(--pnv-tooltip-text-muted)", marginLeft: 6 }}>
              [{hoveredPort.shape.join(",")}]
            </span>
          )}
        </div>
      )}

      {/* Execution count badge.
          While stepping (traceStep !== null), shows "N/total" so the user sees
          both the running tally and the eventual lifetime count at a glance.
          Stationary, shows just the lifetime total. Visible whenever the node
          will fire at all in this run — so during stepping, nodes that haven't
          yet executed read "0/total" as a lookahead hint. */}
      {totalExecCount > 0 && (
        <div
          style={{
            position: "absolute",
            top: -8,
            right: -8,
            background: isActiveStep ? "var(--pnv-step-active-ring)" : "var(--pnv-count-badge)",
            color: "var(--pnv-on-primary)",
            fontSize: 10,
            fontWeight: 700,
            fontFamily: "monospace",
            padding: "1px 5px",
            borderRadius: 10,
            minWidth: 18,
            textAlign: "center",
            lineHeight: "16px",
            border: "2px solid var(--pnv-surface)",
            boxShadow: "var(--pnv-shadow-badge)",
            ...(runOutOfDate ? STALE_STYLE : {}),
          }}
          data-testid={`run-badge-${d.label}`}
          data-stale={runOutOfDate ? "true" : "false"}
          data-tip={
            (traceStep !== null
              ? `Fired ${execCount} of ${totalExecCount} time${totalExecCount > 1 ? "s" : ""} so far`
              : `Executed ${totalExecCount} time${totalExecCount > 1 ? "s" : ""}`) +
            (runOutOfDate ? ". Out of date: from an earlier run." : "")
          }
        >
          {traceStep !== null ? `${execCount}/${totalExecCount}` : execCount}
        </div>
      )}

      {/* Execution-order badge (#386). Top-left so it never collides with the
          execution-count badge at top-right. Slate tone keeps it visually
          distinct from the green active-step / count badges and from the
          color-coded GSC edge badges. */}
      {showExecutionOrder && executionPhase !== null && (
        <div
          data-testid="node-order-badge"
          style={{
            position: "absolute",
            top: -8,
            left: -8,
            background: "var(--pnv-order-badge)",
            color: "var(--pnv-on-primary)",
            fontSize: 10,
            fontWeight: 700,
            fontFamily: "monospace",
            padding: "1px 5px",
            borderRadius: 10,
            minWidth: 18,
            textAlign: "center",
            lineHeight: "16px",
            border: "2px solid var(--pnv-surface)",
            boxShadow: "var(--pnv-shadow-badge)",
          }}
          data-tip={`Execution phase ${executionPhase} — nodes sharing a phase run concurrently`}
        >
          {executionPhase}
        </div>
      )}

      {/* Type + Role badges. With Elements off (the default, #122) and no
          other tag, the row is left out so the name sits centred in the oval,
          as show_graph() draws it. */}
      {(showNodeElements || showViewOnlyTag) && (
      <div data-testid="node-tags" style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 3 }}>
        {showNodeElements && (
          <span
            data-testid="node-type-tag"
            style={{
              fontSize: 10,
              color: accentTextColor,
              fontWeight: 600,
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            {showFullTypes ? d.type : d.type.replace("Mechanism", "")}
          </span>
        )}
        {showNodeElements && roleLabel && (
          <span
            data-testid="node-role-tag"
            style={{
              fontSize: 9,
              color: "var(--pnv-on-primary)",
              background: accentTextColor,
              padding: "0px 5px",
              borderRadius: 3,
              fontWeight: 600,
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            {roleLabel}
          </span>
        )}
        {showViewOnlyTag && (
          <span
            data-testid="node-view-only-tag"
            style={{
              fontSize: 8,
              color: "var(--pnv-text-faint)",
              background: "var(--pnv-node-tag-bg)",
              padding: "0px 4px",
              borderRadius: 2,
              border: "1px solid var(--pnv-border-light)",
            }}
            data-tip={viewOnlyNote}
          >
            view only
          </span>
        )}
      </div>
      )}
      {showNodeNames && (
        <div
          data-testid={nameShortened ? undefined : "node-name"}
          // #594: with Expand enlarged (zoomed out) past its room, the name is
          // shown instead clear of it, shortened with an ellipsis (below); this
          // one keeps its place so the node keeps its size.
          style={{ fontSize: 14, fontWeight: 600, color: "var(--pnv-text)", visibility: nameShortened ? "hidden" : undefined }}
        >
          {d.label}
        </div>
      )}
      {showNodeNames && nameShortened && (
        // Centred in the node as before, clear of Expand on both sides; where
        // that leaves under 24 px, from the left edge instead, so at least an
        // ellipsis shows.
        <div
          data-testid="node-name"
          style={{
            position: "absolute",
            left: `max(${EXPAND_INSET}px, min(${EXPAND_BUTTON_GAP + expandWidth + 2}px, calc(100% - ${EXPAND_BUTTON_GAP + expandWidth + 2 + 24}px)))`,
            right: EXPAND_BUTTON_GAP + expandWidth + 2,
            top: "50%",
            transform: "translateY(-50%)",
            fontSize: 14,
            fontWeight: 600,
            color: "var(--pnv-text)",
            textAlign: "center",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {d.label}
        </div>
      )}
      {isCollapsedComposition && (
        <ExpandButton label={d.label} onExpand={onExpandComposition} dims={expandDims} scale={expandScale} />
      )}
      {showNodeElements && d.function && (
        <div
          data-testid="node-function-line"
          style={{
            fontSize: 10,
            color: "var(--pnv-text-hint)",
            marginTop: 3,
            background: "var(--pnv-surface-sunken)",
            padding: "1px 6px",
            borderRadius: 3,
            display: "inline-block",
          }}
        >
          f: {d.function.type}
        </div>
      )}

      {/* #312: active-step value. Shown only on the node firing at the
          current trace step, styled to match the green active highlight so
          the eye lands on it. Hover reveals a richer tooltip (#336) with
          the output-port name + shape, the snapshot category, trial number,
          and the full-precision value — labels the pill so a reader knows
          what the bare array means. */}
      {activeValue !== undefined && (
        // #210: a node showing just its name is only tall enough for that, so
        // the pill hangs just below it, and stepping doesn't resize the node.
        <div
          // #662: the pill shows its own detail on hover; an empty data-tip
          // keeps the node's tooltip from showing over it.
          data-tip=""
          data-stale={runOutOfDate ? "true" : "false"}
          style={{
            ...(showNodeElements
              ? { position: "relative", marginTop: 4 }
              : { position: "absolute", top: "calc(100% + 2px)", left: "50%", transform: "translateX(-50%)", zIndex: 5 }),
            ...(runOutOfDate ? STALE_STYLE : {}),
          }}
        >
          <div
            data-testid={`value-pill-${d.label}`}
            onMouseEnter={() => setPillHovered(true)}
            onMouseLeave={() => setPillHovered(false)}
            style={{
              fontSize: 10,
              fontFamily: "monospace",
              color: "var(--pnv-step-active-text)",
              background: "var(--pnv-step-active-fill)",
              border: "1px solid var(--pnv-step-active-ring)",
              borderRadius: 3,
              padding: "1px 6px",
              maxWidth: 180,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              cursor: "help",
            }}
          >
            {/* When sidecar element_names exist (#361 Layer 3) render as
                `{red_word:0.27, green_word:0.00}` instead of a bare array.
                Falls back to the raw rendering if labels don't match the
                value's length. */}
            {/* #588: the PsyNeuLink label first, so a long value is what the
                pill's ellipsis cuts; the hover below says which label it is. */}
            {pillLabelText && (
              <span
                data-testid={`value-pill-label-${d.label}`}
                data-label-kind={pillOutputLabel ? "output" : "input"}
                style={{ fontWeight: 700, marginRight: 4 }}
              >
                {pillLabelText}
              </span>
            )}
            {pillGrid && pillCell ? (
              <>
                {/* A zero-width space holds the text line, so the pill is
                    exactly as tall as with numbers in it. */}
                {"\u200b"}
                <ValueGrid
                  grid={pillGrid}
                  cell={pillCell}
                  gap={0}
                  inLine
                  node={d.label}
                  testId={`value-pill-grid-${d.label}`}
                />
                {/* The numbers, unseen and no height: the pill is as wide as
                    with numbers in it, so the node keeps its width when the
                    tags don't set it (#122). */}
                <span
                  aria-hidden
                  style={{ display: "block", height: 0, overflow: "hidden", visibility: "hidden" }}
                >
                  {formatLabeledValue(activeValue, pillLabels, { maxLen: 40 })}
                </span>
              </>
            ) : (
              formatLabeledValue(activeValue, pillLabels, { maxLen: 40 })
            )}
          </div>
          {pillHovered && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: "50%",
                transform: "translateX(-50%)",
                background: "var(--pnv-tooltip-bg)",
                color: "var(--pnv-on-primary)",
                padding: "6px 10px",
                borderRadius: 4,
                fontSize: 11,
                fontFamily: "monospace",
                whiteSpace: "nowrap",
                pointerEvents: "none",
                zIndex: 1000,
                boxShadow: "var(--pnv-shadow-tooltip)",
                lineHeight: 1.5,
              }}
            >
              <div>
                <span style={{ color: "var(--pnv-tooltip-accent)", fontWeight: 700 }}>NODE_EXECUTION</span>
                {activeTrial !== null && (
                  <span style={{ color: "var(--pnv-tooltip-text-muted)" }}> · trial {activeTrial + 1}</span>
                )}
              </div>
              <div style={{ color: "var(--pnv-tooltip-text-muted)" }}>
                {(d.outputPorts || []).length > 0
                  ? `${d.outputPorts![0].name || "OutputPort-0"} · shape (${(d.outputPorts![0].shape || []).join(",") || "scalar"})`
                  : "OutputPort-0"}
              </div>
              {pillLabelTitle && (
                <div data-testid={`value-pill-label-title-${d.label}`} style={{ whiteSpace: "normal", maxWidth: 320 }}>
                  {pillLabelTitle}
                </div>
              )}
              {/* If labels exist + match the value shape, show one row per
                  element so the reader can read off `red_word: 0.2689`
                  directly. Otherwise fall back to the full array. */}
              {pillGrid ? (
                <div style={{ marginTop: 4 }}>
                  <ValueGrid grid={pillGrid} cell={8} node={d.label} />
                </div>
              ) : pillLabeledLines ? (
                pillLabeledLines.map((line, i) => <div key={i}>{line}</div>)
              ) : (
                <div>{formatTraceValue(activeValue, 1000)}</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Dimension annotations */}
      {showDimensions && (
        <div style={{ marginTop: 4, fontSize: 9, color: "var(--pnv-text-faint)", fontFamily: "monospace" }}>
          {(d.inputPorts || []).length > 0 && (
            <div>in: {(d.inputPorts || []).map((p) => `[${p.shape.join(",")}]`).join(" ")}</div>
          )}
          {(d.outputPorts || []).length > 0 && (
            <div>out: {(d.outputPorts || []).map((p) => `[${p.shape.join(",")}]`).join(" ")}</div>
          )}
        </div>
      )}

      {/* Expanded node structure (double-click to toggle) */}
      {expanded && (
        <div
          style={{
            marginTop: 6,
            paddingTop: 6,
            borderTop: "1px solid var(--pnv-node-divider)",
            fontSize: 10,
            color: "var(--pnv-text-secondary)",
          }}
        >
          {/* Input Ports */}
          {(d.inputPorts || []).length > 0 && (
            <div style={{ marginBottom: 4 }}>
              <div style={{ fontWeight: 600, color: "var(--pnv-text-hint)", marginBottom: 2 }}>Input Ports</div>
              {(d.inputPorts || []).map((p) => (
                <div key={p.name} style={{ paddingLeft: 6, fontFamily: "monospace", fontSize: 9 }}>
                  {p.name} <span style={{ color: "var(--pnv-node-text-dim)" }}>[{p.shape.join(",")}]</span>
                </div>
              ))}
            </div>
          )}
          {/* Output Ports */}
          {(d.outputPorts || []).length > 0 && (
            <div style={{ marginBottom: 4 }}>
              <div style={{ fontWeight: 600, color: "var(--pnv-text-hint)", marginBottom: 2 }}>Output Ports</div>
              {(d.outputPorts || []).map((p) => (
                <div key={p.name} style={{ paddingLeft: 6, fontFamily: "monospace", fontSize: 9 }}>
                  {p.name} <span style={{ color: "var(--pnv-node-text-dim)" }}>[{p.shape.join(",")}]</span>
                </div>
              ))}
            </div>
          )}
          {/* Function */}
          {d.function && (
            <div style={{ marginBottom: 4 }}>
              <div style={{ fontWeight: 600, color: "var(--pnv-text-hint)", marginBottom: 2 }}>Function</div>
              <div style={{ paddingLeft: 6, fontFamily: "monospace", fontSize: 9 }}>
                {d.function.type}
                {Object.entries(d.function.params || {}).map(([k, v]) => {
                  const meta = v as any;
                  if (meta?.isDefault) return null;
                  return (
                    <div key={k} style={{ paddingLeft: 8, color: "var(--pnv-node-text-detail)" }}>
                      {k}: {JSON.stringify(meta?.value ?? v)}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {/* Roles */}
          {(d.roles || []).length > 0 && (
            <div>
              <div style={{ fontWeight: 600, color: "var(--pnv-text-hint)", marginBottom: 2 }}>Roles</div>
              <div style={{ paddingLeft: 6, fontFamily: "monospace", fontSize: 9 }}>
                {(d.roles || []).join(", ")}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Input port handles */}
      {(() => {
        const { input: inputPos, output: outputPos } = getHandlePositions(direction);
        const arcs = arcsForDirection(direction);
        const arcToPosition: Record<EllipseArc, Position> = {
          top: Position.Top,
          bottom: Position.Bottom,
          left: Position.Left,
          right: Position.Right,
        };
        const paramPos = arcToPosition[arcs.parameter];
        const isHorizontal = direction === "LR" || direction === "RL";
        // Port label positioning relative to handle
        const inputLabelStyle: React.CSSProperties = isHorizontal
          ? { position: "absolute", right: "100%", marginRight: 4, whiteSpace: "nowrap" }
          : { position: "absolute", bottom: "100%", marginBottom: 2, whiteSpace: "nowrap", left: "50%", transform: "translateX(-50%)" };
        const outputLabelStyle: React.CSSProperties = isHorizontal
          ? { position: "absolute", left: "100%", marginLeft: 4, whiteSpace: "nowrap" }
          : { position: "absolute", top: "100%", marginTop: 2, whiteSpace: "nowrap", left: "50%", transform: "translateX(-50%)" };
        return (
          <>
            {(d.inputPorts || []).map((port, i) => {
              const count = (d.inputPorts || []).length;
              const pct = getPortOffsetPct(i, count);
              return (
                <Handle
                  key={`in-${port.name}`}
                  type="target"
                  position={inputPos}
                  id={port.name}
                  data-tip={PORT_DRAG_TIP}
                  onPointerDownCapture={startPortDrag(port.name)}
                  onMouseEnter={() => setHoveredPort({ name: port.name, role: "input", shape: port.shape })}
                  onMouseLeave={() => setHoveredPort(null)}
                  style={{
                    ...portStyle(arcs.input, pct, port.name),
                    background: PORT_COLORS.input,
                    width: 8,
                    height: 8,
                    border: "2px solid var(--pnv-surface)",
                    visibility: portDotShown("in", port.name) ? "visible" : "hidden",
                    cursor: "help",
                  }}
                >
                  {showPortDots && expanded && count > 1 && (
                    <span style={{ ...inputLabelStyle, fontSize: 7, color: "var(--pnv-text-hint)", fontFamily: "monospace", pointerEvents: "none" }}>
                      {port.name}
                    </span>
                  )}
                </Handle>
              );
            })}
            {/* Output port handles */}
            {(d.outputPorts || []).map((port, i) => {
              const count = (d.outputPorts || []).length;
              const pct = getPortOffsetPct(i, count);
              return (
                <Handle
                  key={`out-${port.name}`}
                  type="source"
                  position={outputPos}
                  id={port.name}
                  data-tip={PORT_DRAG_TIP}
                  onPointerDownCapture={startPortDrag(port.name)}
                  onMouseEnter={() => setHoveredPort({ name: port.name, role: "output", shape: port.shape })}
                  onMouseLeave={() => setHoveredPort(null)}
                  style={{
                    ...portStyle(arcs.output, pct, port.name),
                    background: PORT_COLORS.output,
                    width: 8,
                    height: 8,
                    border: "2px solid var(--pnv-surface)",
                    visibility: portDotShown("out", port.name) ? "visible" : "hidden",
                    cursor: "help",
                  }}
                >
                  {showPortDots && expanded && count > 1 && (
                    <span style={{ ...outputLabelStyle, fontSize: 7, color: "var(--pnv-text-hint)", fontFamily: "monospace", pointerEvents: "none" }}>
                      {port.name}
                    </span>
                  )}
                </Handle>
              );
            })}
            {/* Parameter port handles — connectable targets so modulatory
                projections (ControlProjection / LearningProjection to a
                parameter, e.g. LC→gain) can attach (#616). Rendered as orange
                diamonds on the perpendicular arc so they don't collide with the
                in/out handles. Always present (visibility toggled) so edges
                resolve even when port dots are hidden, matching the in/out
                handles. */}
            {(d.parameterPorts || []).map((port, i) => {
              const count = (d.parameterPorts || []).length;
              const pct = getPortOffsetPct(i, count);
              const base = portStyle(arcs.parameter, pct, port.name);
              return (
                <Handle
                  key={`param-${port.name}`}
                  type="target"
                  position={paramPos}
                  id={port.name}
                  data-tip={PORT_DRAG_TIP}
                  onPointerDownCapture={startPortDrag(port.name)}
                  onMouseEnter={() => setHoveredPort({ name: port.name, role: "parameter", shape: port.shape })}
                  onMouseLeave={() => setHoveredPort(null)}
                  style={{
                    ...base,
                    width: 8,
                    height: 8,
                    background: PORT_COLORS.parameter,
                    border: "2px solid var(--pnv-surface)",
                    boxSizing: "content-box",
                    borderRadius: 0,
                    transform: `${base.transform ?? ""} rotate(45deg)`.trim(),
                    transformOrigin: "center center",
                    visibility: showPortDots ? "visible" : "hidden",
                    cursor: "help",
                  }}
                />
              );
            })}
          </>
        );
      })()}
      {/* #253: drag from the connector (shown on hover, on the output side)
          to another node to connect them, ports shown or not. While a
          connection is being dragged, the whole node is the drop target;
          otherwise that target takes no pointer at all, so a click anywhere
          on the node still selects it (#250). */}
      <Handle
        type="source"
        id={CONNECT_HANDLE}
        position={Position.Top}
        className="pnv-connector"
        data-testid="node-connector"
        data-tip="Drag to another node to connect them"
      />
      <Handle
        type="target"
        id={NODE_TARGET_HANDLE}
        position={Position.Top}
        isConnectableStart={false}
        data-testid="node-drop-target"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          transform: "none",
          left: 0,
          top: 0,
          borderRadius: shape === "rectangle" ? 0 : "50%",
          border: "none",
          background: "transparent",
          opacity: 0,
          pointerEvents: connecting ? "all" : "none",
        }}
      />
    </div>
    </>
  );
});
