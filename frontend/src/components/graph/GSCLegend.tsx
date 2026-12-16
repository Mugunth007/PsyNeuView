/**
 * Toggleable legend for GraphStructureCondition edge types, and for the node
 * shapes the open model uses (#192, #193: show_graph's octagon for a feedback
 * sender, rectangle for a collapsed composition, and so on). It opens when
 * the model has either.
 *
 * Where it sits (#593): one anchor, a corner of the graph area and an offset
 * from it (utils/legendAnchor.ts, stores/legendAnchorStore.ts), shared by the
 * folded Legend button and the open panel. So the panel opens where its
 * button is and grows away from the corner.
 *
 * - It stays wholly on screen: on every change to the graph area (a panel
 *   opened or resized, the window resized, the Inspector docked right) it is
 *   kept inside it, at its corner. Only when the area is smaller than the
 *   panel does it fold to its button, opening again when there is room.
 * - Drag it by its title anywhere in the graph area; on drop it snaps to the
 *   nearest corner, keeping its offset from that corner. From the keyboard,
 *   the title is a button the arrow keys send to another corner. The place
 *   is remembered; View ▸ Reset panel layout puts it back.
 * - It is an overlay Fit keeps the graph clear of (#533, #567), and a move
 *   re-fits a view the app placed so nothing ends up under it.
 */

import { useT } from "@/i18n/language";
import { useState, useRef, useCallback, useEffect, useMemo, useLayoutEffect } from "react";
import { useSchedulingArrowsStore } from "@/stores/schedulingArrowsStore";
import { useGraphLegendStore } from "@/stores/graphLegendStore";
import { useLegendAnchorStore } from "@/stores/legendAnchorStore";
import { useModelStore } from "@/stores/modelStore";
import { useFitGraph } from "@/hooks/useFitGraph";
import { isViewUsers } from "@/utils/viewFit";
import { DialogCloseButton } from "@/components/common/dialog/DialogHeader";
import { isCircle, nodeShapeFor, polygonPoints, shapeTooltip, SHAPE_INFO, SHAPE_ORDER, type NodeShape } from "@/utils/nodeShape";
import { PROJECTION_KIND_INFO, PROJECTION_KIND_ORDER, projectionKindsPresent, type ProjectionKind } from "@/utils/projectionLook";
import {
  clampOffset,
  cornerFloor,
  cornerToward,
  fitsIn,
  passedThreshold,
  snapToCorner,
  type Floor,
  type LegendAnchor,
  type Size,
} from "@/utils/legendAnchor";

const LEGEND_ITEMS = [
  { color: "var(--pnv-gsc-before)", label: "before", dash: "6 3", description: "BeforeNode — must execute before target" },
  { color: "var(--pnv-gsc-after)", label: "after", dash: "6 3", description: "AfterNode — must execute after target" },
  { color: "var(--pnv-gsc-add-edge)", label: "+edge", dash: "6 3", description: "AddEdgeTo — adds dependency edge" },
  { color: "var(--pnv-gsc-remove-edge)", label: "−edge", dash: "4 4", description: "RemoveEdgeFrom — removes dependency edge" },
  { color: "var(--pnv-gsc-with)", label: "with", dash: "6 3", description: "WithNode — co-scheduled (same dependencies)" },
];

const PROJECTION_ITEM = {
  color: "var(--pnv-edge-legend)",
  label: "projection",
  dash: "",
  description: "Data projection — actual data flow between nodes",
};

/**
 * CSS for something of `size` at `anchor`, clear of the controls (`floor`)
 * and kept inside `area` once both are known.
 */
function anchoredStyle(anchor: LegendAnchor, size: Size | null, area: Size | null, floor: Floor): React.CSSProperties {
  const { dx, dy } = size && area
    ? clampOffset(anchor, size, area, floor)
    : { dx: Math.max(anchor.dx, floor.dx), dy: Math.max(anchor.dy, floor.dy) };
  const left = anchor.corner.endsWith("l");
  const top = anchor.corner.startsWith("t");
  return {
    left: left ? dx : undefined,
    right: left ? undefined : dx,
    top: top ? dy : undefined,
    bottom: top ? undefined : dy,
  };
}

const sameSize = (a: Size | null, b: Size) => !!a && a.w === b.w && a.h === b.h;

export function GSCLegend() {
  const schedules = useModelStore((s) => s.schedules);
  const ordering = schedules.flatMap((x) => x.ordering);
  const schedulingArrows = useSchedulingArrowsStore((s) => s.arrows);
  const hasModel = useModelStore((s) => s.filePath) !== null;
  const filePath = useModelStore((s) => s.filePath);
  const legendStart = useGraphLegendStore((s) => s.start);
  const anchor = useLegendAnchorStore((s) => s.anchor);
  const setAnchor = useLegendAnchorStore((s) => s.setAnchor);
  // Whether it is open, as the person left it. How it opens is the setting
  // (#7): on every model opened, and right away when the setting changes.
  // Show/Hide only folds it for this view.
  const [visible, setVisible] = useState(legendStart === "expanded");
  useEffect(() => {
    setVisible(legendStart === "expanded");
  }, [filePath, legendStart]);

  // The graph area, and the Legend's own size open and folded, measured as
  // they change (#593): what keeps it on screen.
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [area, setArea] = useState<Size | null>(null);
  const [panelSize, setPanelSize] = useState<Size | null>(null);
  const [buttonSize, setButtonSize] = useState<Size | null>(null);
  // The zoom and fit controls' box, from the area's top left: the Legend
  // keeps clear of them in the bottom-left (#55).
  const [controls, setControls] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  // While dragged: where its top left is, from the area's top left.
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const isPanel = el?.dataset.testid === "gsc-legend";

  useLayoutEffect(() => {
    const parent = el?.parentElement;
    if (!el || !parent) return;
    // The controls come and go with the canvas, so they are looked for each time.
    let watchedControls: Element | null = null;
    const measure = () => {
      const controlsEl = parent.querySelector(".react-flow__controls");
      if (controlsEl && controlsEl !== watchedControls) {
        watchedControls = controlsEl;
        ro.observe(controlsEl);
      }
      const a = { w: parent.clientWidth, h: parent.clientHeight };
      setArea((old) => (sameSize(old, a) ? old : a));
      if (controlsEl) {
        const pr = parent.getBoundingClientRect();
        const r = controlsEl.getBoundingClientRect();
        const c = { x0: r.left - pr.left, y0: r.top - pr.top, x1: r.right - pr.left, y1: r.bottom - pr.top };
        setControls((old) =>
          old && old.x0 === c.x0 && old.y0 === c.y0 && old.x1 === c.x1 && old.y1 === c.y1 ? old : c,
        );
      }
      const own = { w: el.offsetWidth, h: el.offsetHeight };
      if (own.w === 0 && own.h === 0) return;
      (isPanel ? setPanelSize : setButtonSize)((old) => (sameSize(old, own) ? old : own));
    };
    const ro = new ResizeObserver(measure);
    measure();
    ro.observe(parent);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, isPanel]);

  // Too small to hold the panel: folded to its button until there is room.
  const foldedForSpace = visible && !!panelSize && !!area && !fitsIn(panelSize, area);
  const showPanel = visible && !foldedForSpace;
  const floor = cornerFloor(anchor.corner, controls);

  // A move re-fits a view the app placed, so the fit keeps clear of the
  // Legend where it now is (#593 point 4). A view the person moved is theirs.
  const fitGraph = useFitGraph();
  const refitAfterMove = useCallback(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!isViewUsers()) fitGraph();
      }),
    );
  }, [fitGraph]);
  const moveTo = useCallback(
    (next: LegendAnchor) => {
      setAnchor(next);
      refitAfterMove();
    },
    [setAnchor, refitAfterMove],
  );

  // Drag by the title bar: a press becomes a drag once the pointer has moved
  // a few px, so a click on the title stays a click.
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanup.current?.(), []);
  const onHeaderPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0 || !el) return;
      if ((e.target as HTMLElement).closest('[data-testid="gsc-legend-hide"]')) return;
      const parent = el.parentElement;
      if (!parent) return;
      const pr = parent.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const start = { px: e.clientX, py: e.clientY, x: r.left - pr.left, y: r.top - pr.top };
      const size = { w: r.width, h: r.height };
      let moving = false;
      let last = { x: start.x, y: start.y };
      const room = () => ({ w: parent.clientWidth, h: parent.clientHeight });
      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - start.px;
        const dy = ev.clientY - start.py;
        if (!moving && !passedThreshold(dx, dy)) return;
        moving = true;
        const a = room();
        last = {
          x: Math.min(Math.max(0, start.x + dx), Math.max(0, a.w - size.w)),
          y: Math.min(Math.max(0, start.y + dy), Math.max(0, a.h - size.h)),
        };
        setDrag(last);
      };
      const end = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        dragCleanup.current = null;
      };
      const onUp = () => {
        end();
        if (!moving) return;
        setDrag(null);
        moveTo(snapToCorner({ x0: last.x, y0: last.y, x1: last.x + size.w, y1: last.y + size.h }, room()));
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      dragCleanup.current = end;
    },
    [el, moveTo],
  );

  // The keyboard's way (#411): the arrow keys send it to the corner that way.
  const onHandleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const next = cornerToward(anchor.corner, e.key);
      if (!e.key.startsWith("Arrow")) return;
      e.preventDefault();
      if (next) moveTo({ ...anchor, corner: next });
    },
    [anchor, moveTo],
  );

  const show = useCallback(() => setVisible(true), []);
  const hide = useCallback(() => setVisible(false), []);

  // The node shapes other than the oval that the open model draws (#192, #193).
  const modelNodes = useModelStore((s) => s.nodes);
  const shapesPresent = useMemo(() => {
    const present = new Set<NodeShape>();
    for (const n of modelNodes) {
      if (n.type !== "mechanismNode" && n.type !== "learnedProjectionNode") continue;
      const shape = nodeShapeFor(n.data as any);
      if (shape !== "oval") present.add(shape);
    }
    return present;
  }, [modelNodes]);
  // The kinds of projection other than the plain arrow that the open model
  // draws (#425): show_graph's box-ended control projections, self-loops.
  const modelEdges = useModelStore((s) => s.edges);
  const kindsPresent = useMemo(() => {
    const kinds = projectionKindsPresent(modelEdges as any);
    kinds.delete("mapping");
    return kinds;
  }, [modelEdges]);

  // The condition rows explain the scheduling arrows, so they go when the
  // arrows are hidden (#53). With no arrows to explain and no node shape to
  // name, there is nothing to show.
  const showConditions = ordering.length > 0 && schedulingArrows !== "hidden";
  if (!hasModel || (!showConditions && shapesPresent.size === 0 && kindsPresent.size === 0)) return null;

  // Toggle button (always visible), at the same anchor as the panel.
  if (!showPanel) {
    return (
      <button
        ref={setEl}
        onClick={show}
        data-tip={foldedForSpace ? "Show legend (folded: the graph area is too small for it)" : "Show legend"}
        data-testid="gsc-legend-show"
        data-legend-corner={anchor.corner}
        data-legend-folded-for-space={foldedForSpace ? "true" : undefined}
        // Fit keeps the graph clear of it (#533, utils/canvasFreeSpace.ts).
        data-pnv-canvas-overlay="legend"
        style={{
          position: "absolute",
          ...anchoredStyle(anchor, buttonSize, area, floor),
          zIndex: 10,
          background: "var(--pnv-surface)",
          border: "1px solid var(--pnv-border-light)",
          borderRadius: 6,
          padding: "4px 10px",
          fontSize: "var(--pnv-fs-11)",
          fontWeight: 600,
          color: "var(--pnv-text-secondary)",
          cursor: "pointer",
          boxShadow: "var(--pnv-shadow-chip)",
          whiteSpace: "nowrap",
        }}
      >
        Legend
      </button>
    );
  }

  // Determine which GSC types are active in the current model
  const activeTypes = new Set(ordering.map((c) => c.condition.type));
  const hasProjections = useModelStore.getState().edges.some(
    (e) => !(e.data as any)?.gscType
  );

  return (
    <div
      ref={setEl}
      data-testid="gsc-legend"
      data-legend-corner={anchor.corner}
      className={drag ? "pnv-legend-dragging" : undefined}
      // Fit keeps the graph clear of it (#533, utils/canvasFreeSpace.ts).
      data-pnv-canvas-overlay="legend"
      style={{
        position: "absolute",
        ...(drag ? { left: drag.x, top: drag.y } : anchoredStyle(anchor, panelSize, area, floor)),
        zIndex: 10,
        background: "var(--pnv-surface)",
        border: "1px solid var(--pnv-border-light)",
        borderRadius: 8,
        boxShadow: "var(--pnv-shadow-node-raised)",
        minWidth: 180,
        // Its own width wherever it sits, so a corner near an edge can't squeeze it.
        width: "max-content",
        userSelect: "none",
      }}
    >
      {/* Header: the title is the handle it is dragged by (#593). */}
      <div
        data-testid="gsc-legend-header"
        onPointerDown={onHeaderPointerDown}
        className="pnv-legend-header"
        style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          padding: "6px 10px 4px",
          borderBottom: "1px solid var(--pnv-border-faint)",
          borderRadius: "8px 8px 0 0",
        }}
      >
        <button
          type="button"
          className="pnv-legend-handle"
          data-testid="gsc-legend-handle"
          data-tip="Drag to move the legend"
          aria-label="Move the legend: drag it, or press an arrow key to send it to another corner"
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
          onKeyDown={onHandleKeyDown}
          style={{
            flex: 1,
            display: "flex", alignItems: "center", gap: 4,
            background: "none", border: "none", padding: 0, margin: 0,
            textAlign: "left", font: "inherit",
          }}
        >
          <span aria-hidden style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)", lineHeight: 1 }}>⠿</span>
          <span style={{ fontSize: "var(--pnv-fs-11)", fontWeight: 700, color: "var(--pnv-node-text-strong)", letterSpacing: 0.5 }}>
            LEGEND
          </span>
        </button>
        <DialogCloseButton onClick={hide} label="Hide legend" title="Hide legend" color="var(--pnv-text-faint)" inline testId="gsc-legend-hide" />
      </div>

      {/* Body */}
      <div data-legend-body style={{ padding: "6px 10px 8px", cursor: "default" }}>
        {/* Projection line */}
        {showConditions && hasProjections && (
          <LegendRow
            color={PROJECTION_ITEM.color}
            dash=""
            label={PROJECTION_ITEM.label}
            description={PROJECTION_ITEM.description}
            active={true}
          />
        )}

        {/* GSC lines */}
        {showConditions && LEGEND_ITEMS.map((item) => {
          // Map label to types
          const typeMap: Record<string, string[]> = {
            before: ["BeforeNode", "BeforeNodes"],
            after: ["AfterNode", "AfterNodes"],
            "+edge": ["AddEdgeTo"],
            "−edge": ["RemoveEdgeFrom"],
            with: ["WithNode"],
          };
          const types = typeMap[item.label] || [];
          const active = types.some((t) => activeTypes.has(t));

          return (
            <LegendRow
              key={item.label}
              color={item.color}
              dash={item.dash}
              label={item.label}
              description={item.description}
              active={active}
            />
          );
        })}

        {/* Projection kinds (#425): the plain arrow for comparison, then each
            other kind the model draws, as show_graph draws it. */}
        {kindsPresent.size > 0 && (
          <div
            data-testid="legend-projection-kinds"
            style={showConditions ? { marginTop: 6, paddingTop: 6, borderTop: "1px solid var(--pnv-border-faint)" } : undefined}
          >
            {PROJECTION_KIND_ORDER.filter((k) => k === "mapping" || kindsPresent.has(k)).map((k) => (
              <ProjectionKindRow key={k} kind={k} />
            ))}
          </div>
        )}

        {/* Node shapes (#192, #193): the oval for comparison, then each other
            shape the model draws, with what it means on hover. */}
        {shapesPresent.size > 0 && (
          <div
            data-testid="legend-node-shapes"
            style={showConditions || kindsPresent.size > 0 ? { marginTop: 6, paddingTop: 6, borderTop: "1px solid var(--pnv-border-faint)" } : undefined}
          >
            {SHAPE_ORDER.filter((shape) => shape === "oval" || shapesPresent.has(shape)).map((shape) => (
              <ShapeRow key={shape} shape={shape} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A small drawing of the projection kind beside its name; the tooltip says what it means (#425). */
function ProjectionKindRow({ kind }: { kind: ProjectionKind }) {
  const t = useT();
  const info = PROJECTION_KIND_INFO[kind];
  const w = 28, h = 14;
  const stroke = { stroke: info.color, fill: "none" } as const;
  const head = info.arrowhead === "box"
    ? <rect x={w - 5} y={h / 2 - 2.5} width={5} height={5} style={{ fill: info.color }} />
    : <polygon points={`${w},${h / 2} ${w - 7},${h / 2 - 3} ${w - 7},${h / 2 + 3}`} style={{ fill: info.color }} />;
  return (
    <div
      data-testid={`legend-projection-${kind}`}
      data-tip={t(info.meaning)}
      style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}
    >
      <svg width={w} height={h} style={{ flexShrink: 0 }}>
        {kind === "selfloop" ? (
          <>
            <ellipse cx={9} cy={h / 2} rx={8} ry={6} style={{ stroke: "var(--pnv-node-text-detail)", fill: "none" }} strokeWidth={1} />
            <path d={`M 16 ${h / 2 - 3} C 27 ${h / 2 - 9} 27 ${h / 2 + 9} 16.5 ${h / 2 + 3}`} style={stroke} strokeWidth={1.5} />
            <polygon points={`16,${h / 2 + 3} 21,${h / 2 + 1} 20,${h / 2 + 6}`} style={{ fill: info.color }} />
          </>
        ) : (
          <>
            <line x1={0} y1={h / 2} x2={w - 2} y2={h / 2} style={stroke} strokeWidth={1.5} />
            {head}
          </>
        )}
      </svg>
      <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-node-text-detail)", whiteSpace: "nowrap" }}>
        {info.label}
      </span>
    </div>
  );
}

/** A small drawing of the shape beside its name; the tooltip says what it means. */
function ShapeRow({ shape }: { shape: NodeShape }) {
  const w = 28, h = 14, inset = 1;
  const round = shape === "oval" || isCircle(shape);
  const double = shape === "doubleoctagon" || shape === "doublecircle";
  const line: React.CSSProperties = { fill: "none", stroke: "var(--pnv-node-text-detail)" };
  // #385: a circle is drawn as one, as show_graph draws it.
  const rx = (ins: number) => (isCircle(shape) ? h / 2 - ins : w / 2 - ins);
  const sample = (ins: number, key: string) =>
    round ? (
      <ellipse key={key} cx={w / 2} cy={h / 2} rx={rx(ins)} ry={h / 2 - ins} style={line} strokeWidth={1} />
    ) : (
      <polygon key={key} points={polygonPoints(shape, w, h, ins)} style={line} strokeWidth={1} />
    );
  return (
    <div
      data-testid={`legend-shape-${shape}`}
      data-tip={shapeTooltip(shape) ?? SHAPE_INFO.oval.meaning}
      style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}
    >
      <svg width={w} height={h} style={{ flexShrink: 0 }}>
        {sample(inset, "outer")}
        {double && sample(inset + 3, "inner")}
      </svg>
      <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-node-text-detail)", whiteSpace: "nowrap" }}>
        {SHAPE_INFO[shape].label}
      </span>
    </div>
  );
}

function LegendRow({
  color,
  dash,
  label,
  description,
  active,
}: {
  color: string;
  dash: string;
  label: string;
  description: string;
  active: boolean;
}) {
  return (
    <div
      data-tip={description}
      style={{
        display: "flex", alignItems: "center", gap: 8,
        padding: "3px 0",
        opacity: active ? 1 : 0.35,
      }}
    >
      {/* Line sample */}
      <svg width={28} height={10} style={{ flexShrink: 0 }}>
        <line
          x1={0} y1={5} x2={28} y2={5}
          style={{ stroke: color }}
          strokeWidth={2}
          strokeDasharray={dash}
        />
      </svg>
      {/* Label badge */}
      <span style={{
        fontSize: "var(--pnv-fs-10)", fontWeight: 600, fontFamily: "var(--pnv-font-mono)",
        color: "var(--pnv-on-primary)", background: color,
        padding: "0 5px", borderRadius: 6, lineHeight: "15px",
        whiteSpace: "nowrap",
      }}>
        {label}
      </span>
      {/* Type name */}
      <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-node-text-detail)", whiteSpace: "nowrap" }}>
        {description.split(" — ")[0]}
      </span>
    </div>
  );
}
