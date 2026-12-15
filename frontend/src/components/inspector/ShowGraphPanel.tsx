/**
 * ShowGraphPanel — renders PsyNeuLink's native show_graph() output as SVG,
 * for visual comparison with the React Flow graph and for views the React
 * Flow renderer doesn't (yet) support — notably show_pytorch=True, the
 * autodiff-flattened view of an AutodiffComposition.
 *
 * Supports zoom/pan via scroll wheel and buttons. The picture is fitted to
 * the panel and centred when it arrives, and re-fitted as the panel changes
 * size, until the user zooms or pans it themselves (#526).
 */

import { EmptyModelNotice, useEmptyModel } from "@/components/common/EmptyModel";
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import { useModelStore, selectExecPath } from "@/stores/modelStore";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { changedInputs, versionOf, type ComputedFrom } from "@/stores/computedFrom";
import { STALE_STYLE } from "@/stores/runStaleness";
import { cachedSourceHash } from "@/utils/sourceHash";
import { OutOfDateNote } from "@/components/common/OutOfDateNote";
import { useOutOfDate } from "@/stores/outOfDateStore";
import { rebuildGraph } from "@/utils/graphView";
import { errorDetail } from "@/utils/errorDetail";
import { Button } from "@/components/common/Button";
import {
  centredPan,
  fitPlacement,
  keepCentre,
  zoomAbout,
  MIN_ZOOM,
  MAX_ZOOM,
  type Size,
} from "@/utils/showGraphFit";

interface ShowGraphOptions {
  show_cim: boolean;
  show_controller: boolean;
  show_learning: boolean;
  show_node_structure: boolean;
  show_types: boolean;
  show_dimensions: boolean;
  show_projection_labels: boolean;
  show_pytorch: boolean;
}

// show_controller and show_learning are not this panel's own: they are the
// graph's Controller and Learning choices, one value for both views (#527).
type OwnOptions = Omit<ShowGraphOptions, "show_controller" | "show_learning">;
const SHARED_OPTIONS = new Set<keyof ShowGraphOptions>(["show_controller", "show_learning"]);

const DEFAULT_OPTIONS: OwnOptions = {
  show_cim: false,
  show_node_structure: false,
  show_types: false,
  show_dimensions: false,
  show_projection_labels: false,
  show_pytorch: false,
};

const OPTION_LABELS: Record<keyof ShowGraphOptions, string> = {
  show_cim: "CIMs",
  show_controller: "Controller",
  show_learning: "Learning",
  show_node_structure: "Node Structure",
  show_types: "Types",
  show_dimensions: "Dimensions",
  show_projection_labels: "Projection Labels",
  show_pytorch: "PyTorch View",
};

type OptionKey = keyof ShowGraphOptions;

/**
 * What the server says about the options with each picture (#773). It asks
 * PsyNeuLink, so nothing here guesses what a model has.
 */
interface OptionReport {
  /** The model and composition it is about. */
  filePath: string;
  composition: string;
  /** Ticked, but not in the picture, each with the reason in one sentence. */
  leftOff: { option: OptionKey; reason: string }[];
  /** Nothing to show for these here, ticked or not, with the reason. */
  cannotApply: Partial<Record<OptionKey, string>>;
  /** Of those, the ones the picture shows anyway (PyTorch View's learning). */
  alwaysShown: OptionKey[];
}

interface ShowGraphPanelProps {
  /** Whether the tab is showing. The panel stays mounted while hidden. */
  active: boolean;
}

export function ShowGraphPanel({ active }: ShowGraphPanelProps) {
  const filePath = useModelStore((s) => s.filePath);
  const emptyModel = useEmptyModel(); // #704: a model with no nodes yet
  const compositionNames = useModelStore((s) => s.compositionNames);
  const activeComposition = useModelStore((s) => s.activeComposition);
  const focusedComposition = useModelStore((s) => s.focusedComposition);
  const nodes = useModelStore((s) => s.nodes);

  const [ownOptions, setOwnOptions] = useState<OwnOptions>(DEFAULT_OPTIONS);
  const showController = useGraphSettings((s) => s.showController);
  const showLearning = useGraphSettings((s) => s.showLearning);
  const options: ShowGraphOptions = useMemo(
    () => ({ ...ownOptions, show_controller: showController, show_learning: showLearning }),
    [ownOptions, showController, showLearning],
  );
  const [svg, setSvg] = useState<string | null>(null);
  const [report, setReport] = useState<OptionReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const fetchIdRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Fitted: the view follows the panel (a new picture, a resize). Cleared the
  // moment the user zooms or pans; then their view is kept (#526).
  const fittedRef = useRef(true);

  // The composition on the canvas: a nested one while it is entered (#773).
  const compositionName =
    focusedComposition || activeComposition || compositionNames[compositionNames.length - 1] || null;

  const about = report && report.filePath === filePath && report.composition === compositionName ? report : null;

  // #674: the version of the code the graph was last built from: hashed once
  // per rebuild (a new `nodes`), never per keystroke. A picture records it,
  // with the composition and its options, and is redrawn when any changes.
  const codeVersion = useMemo(() => cachedSourceHash(useModelStore.getState().source), [nodes]);
  const optionsVersion = useMemo(() => versionOf(options), [options]);
  const [pictureFrom, setPictureFrom] = useState<ComputedFrom | null>(null);
  const pictureStale = useMemo(
    () => changedInputs(pictureFrom, { code: codeVersion, composition: compositionName, viewOptions: optionsVersion }),
    [pictureFrom, codeVersion, compositionName, optionsVersion],
  );

  // #724: how long the last picture took, for Bring up to date's estimate.
  const [lastDrawMs, setLastDrawMs] = useState<number | null>(null);

  const fetchShowGraph = useCallback(async () => {
    if (!filePath || !compositionName) return;

    const fetchId = ++fetchIdRef.current;
    const t0 = performance.now();
    const from: ComputedFrom = { code: codeVersion, composition: compositionName, viewOptions: optionsVersion };
    setLoading(true);
    setError(null);

    try {
      const resp = await fetch("/api/model/show-graph", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // #1029: what the user is looking at. While the buffer has unsaved
          // edits this is the preview file, not the model on disk. Read now:
          // a save since the last render's has no preview any more.
          file_path: selectExecPath(useModelStore.getState()),
          composition_name: compositionName,
          options,
        }),
      });

      if (fetchId !== fetchIdRef.current) return;

      if (!resp.ok) {
        const why = await errorDetail(resp);
        if (fetchId !== fetchIdRef.current) return;
        setError(why);
        setSvg(null);
        setReport(null);
        return;
      }

      const data = await resp.json();
      // Another option pressed while the answer was being read: that one's
      // picture is on its way.
      if (fetchId !== fetchIdRef.current) return;
      // Placed (fitted, or kept as the user left it) once it is laid out:
      // see the layout effect below.
      setSvg(data.svg);
      setReport({
        filePath,
        composition: compositionName,
        leftOff: data.leftOff ?? [],
        cannotApply: data.cannotApply ?? {},
        alwaysShown: data.alwaysShown ?? [],
      });
      setPictureFrom(from);
      setLastDrawMs(performance.now() - t0);
    } catch {
      if (fetchId === fetchIdRef.current) {
        setError("The picture couldn't be fetched: the PsyNeuView server didn't answer. Press Refresh to try again.");
        setSvg(null);
        setReport(null);
      }
    } finally {
      if (fetchId === fetchIdRef.current) {
        setLoading(false);
      }
    }
  }, [filePath, compositionName, options, codeVersion, optionsVersion]);

  // Fetch only while the tab is showing (#22). The panel stays mounted when
  // hidden, and each fetch reloads the model in the model runner, which
  // handles one request at a time: a hidden fetch on every model open made
  // the "Like show_graph" layout wait about 2 s behind it. Opening the tab
  // fetches once, if anything changed since the picture it already has.
  // A model change that adds or removes boxes needs a new picture too.
  const nodeCount = nodes.length;
  const fetchedFor = useRef<{ fetch: typeof fetchShowGraph; nodeCount: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    const last = fetchedFor.current;
    if (last && last.fetch === fetchShowGraph && last.nodeCount === nodeCount) return;
    fetchedFor.current = { fetch: fetchShowGraph, nodeCount };
    fetchShowGraph();
  }, [active, fetchShowGraph, nodeCount]);

  // #724: what the out-of-date summary needs from this view. A picture
  // that is out of date is one drawn while the tab was hidden (showing, it is
  // redrawn at once); Bring up to date redraws it without opening the tab.
  const drawRef = useRef(fetchShowGraph);
  drawRef.current = fetchShowGraph;
  const nodeCountRef = useRef(nodeCount);
  nodeCountRef.current = nodeCount;
  const redraw = useCallback(() => {
    // Opening the tab later needn't draw the same picture again.
    fetchedFor.current = { fetch: drawRef.current, nodeCount: nodeCountRef.current };
    return drawRef.current();
  }, []);
  useEffect(() => {
    useOutOfDate.getState().publish("showgraph", {
      because: svg ? pictureStale : [],
      refresh: redraw,
      ready: !!filePath && !!compositionName && !loading,
      busy: loading,
      lastMs: lastDrawMs,
    });
  }, [svg, pictureStale, redraw, filePath, compositionName, loading, lastDrawMs]);

  // Live zoom/pan for the imperative wheel/drag handlers (avoids stale
  // closures). Pan is a translate offset applied with the scale transform —
  // CSS scale() doesn't grow the layout box, so a scroll container can't pan a
  // zoomed SVG; a transform offset (like React Flow) is the correct approach.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;

  // A new model or composition starts fitted again.
  useEffect(() => {
    fittedRef.current = true;
  }, [filePath, compositionName]);

  /** The panel's size and the picture's own (unzoomed) size, in pixels. */
  const measure = useCallback((): { panel: Size; content: Size } | null => {
    const el = containerRef.current;
    const content = contentRef.current;
    if (!el || !content) return null;
    return {
      panel: { w: el.clientWidth, h: el.clientHeight },
      // offsetWidth/Height are the layout size, which the transform doesn't change.
      content: { w: content.offsetWidth, h: content.offsetHeight },
    };
  }, []);

  const fit = useCallback(() => {
    const m = measure();
    const placed = m && fitPlacement(m.content, m.panel);
    if (!placed) return;
    fittedRef.current = true;
    setZoom(placed.zoom);
    setPan(placed.pan);
  }, [measure]);

  /** Zoom to `z2` about the panel's centre (the +, - and 100% buttons). */
  const zoomAboutCentre = useCallback(
    (z2: number) => {
      const m = measure();
      if (!m) return;
      fittedRef.current = false;
      const placed = zoomAbout({ zoom: zoomRef.current, pan: panRef.current }, z2, {
        x: m.panel.w / 2,
        y: m.panel.h / 2,
      });
      setZoom(placed.zoom);
      setPan(placed.pan);
    },
    [measure],
  );

  // A picture arrives (first load, Refresh, an option toggled): fit it,
  // unless the user has zoomed or panned since the last one; then keep their
  // view. Before the paint, so it never shows in the corner first.
  useLayoutEffect(() => {
    if (svg && fittedRef.current) fit();
  }, [svg, fit]);

  // The panel changes size (the panel dragged, the window resized, the tab
  // shown after being hidden at zero size): re-fit while fitted, otherwise
  // keep the point at the centre where it was.
  const panelSizeRef = useRef<Size | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    panelSizeRef.current = { w: el.clientWidth, h: el.clientHeight };
    const ro = new ResizeObserver(() => {
      const before = panelSizeRef.current;
      const after = { w: el.clientWidth, h: el.clientHeight };
      panelSizeRef.current = after;
      if (after.w <= 0 || after.h <= 0) return; // hidden: wait until shown
      if (fittedRef.current || !before || before.w <= 0 || before.h <= 0) {
        fit();
        return;
      }
      if (before.w === after.w && before.h === after.h) return;
      const kept = keepCentre({ zoom: zoomRef.current, pan: panRef.current }, before, after);
      setPan(kept.pan);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [svg, fit]);

  // Wheel + trackpad-pinch zoom, anchored at the cursor (#703). Pinch arrives
  // as a wheel event with ctrlKey set, so both paths zoom. Depends on `svg`
  // because the container only mounts once an SVG has rendered.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const z = zoomRef.current;
      // A fitted very large picture can sit below the minimum; never jump up to it.
      const lo = Math.min(MIN_ZOOM, z);
      const z2 = Math.min(MAX_ZOOM, Math.max(lo, z - e.deltaY * 0.0015 * z));
      if (z2 === z) return;
      fittedRef.current = false;
      // Keep the content point under the cursor fixed.
      const placed = zoomAbout({ zoom: z, pan: panRef.current }, z2, { x: cx, y: cy });
      setPan(placed.pan);
      setZoom(placed.zoom);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [svg]);

  // Drag to pan (#703) — shifts the translate offset, matching React Flow.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      el.style.cursor = "grabbing";
      e.preventDefault();
    };
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (dx === 0 && dy === 0) return;
      fittedRef.current = false;
      setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      el.style.cursor = "grab";
    };
    el.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      el.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [svg]);

  const toggleOption = (key: keyof ShowGraphOptions) => {
    if (SHARED_OPTIONS.has(key)) {
      // The graph's own choice (#527): set it, and draw the graph again
      // with it, as Advanced Graph View Options does.
      const gs = useGraphSettings.getState();
      if (key === "show_learning") gs.setShowLearning(!gs.showLearning);
      else gs.setShowController(!gs.showController);
      void rebuildGraph();
      return;
    }
    setOwnOptions((prev) => ({ ...prev, [key as keyof OwnOptions]: !prev[key as keyof OwnOptions] }));
  };

  if (!filePath) {
    return (
      <div style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-13)" }}>
        Load a model to see its show_graph output.
      </div>
    );
  }
  if (emptyModel) return <EmptyModelNotice to="draw" />; // #704

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        fontSize: "var(--pnv-fs-13)",
      }}
    >
      {/* Option toggles */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "6px 14px",
          padding: "8px 12px",
          borderBottom: "1px solid var(--pnv-border-faint)",
          flexShrink: 0,
        }}
      >
        {(Object.keys(OPTION_LABELS) as OptionKey[]).map((key) => {
          // Grayed out where there is nothing for it to show, saying why.
          const why = about?.cannotApply[key];
          const tip =
            why ??
            (SHARED_OPTIONS.has(key)
              ? "Shared with the graph's Advanced Graph View Options: changes both views"
              : undefined);
          return (
            <label
              key={key}
              data-testid={`show-graph-option-label-${key}`}
              data-tip={tip}
              style={{
                fontSize: "var(--pnv-fs-11)",
                color: why ? "var(--pnv-text-faint)" : "var(--pnv-text-secondary)",
                cursor: why ? "default" : "pointer",
                display: "flex",
                alignItems: "center",
                gap: 3,
              }}
            >
              <input
                type="checkbox"
                data-testid={`show-graph-option-${key}`}
                checked={why ? !!about?.alwaysShown.includes(key) : options[key]}
                disabled={!!why}
                aria-description={why}
                onChange={() => toggleOption(key)}
                style={{ margin: 0 }}
              />
              {OPTION_LABELS[key]}
            </label>
          );
        })}
        <button
          onClick={fetchShowGraph}
          disabled={loading}
          style={{
            fontSize: "var(--pnv-fs-11)",
            padding: "2px 8px",
            background: "var(--pnv-surface-sunken)",
            border: "1px solid var(--pnv-border-light)",
            borderRadius: 3,
            cursor: loading ? "default" : "pointer",
          }}
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {/* Zoom controls */}
      {svg && (
        <div
          style={{
            display: "flex",
            gap: 6,
            alignItems: "center",
            padding: "4px 12px",
            borderBottom: "1px solid var(--pnv-border-faint)",
            flexShrink: 0,
            fontSize: "var(--pnv-fs-11)",
            color: "var(--pnv-text-muted)",
          }}
        >
          <button
            data-testid="show-graph-zoom-out"
            aria-label="Zoom out"
            onClick={() => zoomAboutCentre(Math.max(Math.min(MIN_ZOOM, zoom), zoom / 1.2))}
            style={zoomBtnStyle}
          >
            -
          </button>
          <span data-testid="show-graph-zoom" style={{ minWidth: 42, textAlign: "center" }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            data-testid="show-graph-zoom-in"
            aria-label="Zoom in"
            onClick={() => zoomAboutCentre(Math.min(MAX_ZOOM, zoom * 1.2))}
            style={zoomBtnStyle}
          >
            +
          </button>
          <button
            data-testid="show-graph-fit"
            onClick={fit}
            style={{ ...zoomBtnStyle, width: "auto", padding: "1px 8px" }}
          >
            Fit
          </button>
          <button
            data-testid="show-graph-actual-size"
            onClick={() => {
              // Actual size, centred.
              const m = measure();
              if (!m) return;
              fittedRef.current = false;
              setZoom(1);
              setPan(centredPan(m.content, m.panel, 1));
            }}
            style={{ ...zoomBtnStyle, width: "auto", padding: "1px 8px" }}
          >
            100%
          </button>
          <span style={{ marginLeft: 8, color: "var(--pnv-text-faint)" }}>
            Scroll/pinch to zoom · drag to pan
          </span>
        </div>
      )}

      {/* Error display */}
      {error && (
        <div
          data-testid="show-graph-error"
          style={{
            padding: 8,
            margin: "8px 12px",
            background: "var(--pnv-danger-tint)",
            color: "var(--pnv-danger)",
            borderRadius: 4,
            fontSize: "var(--pnv-fs-12)",
            flexShrink: 0,
          }}
        >
          {error}
        </div>
      )}

      {/* #773: ticked, but not in the picture: which, why, and the one press
          that settles it. The other options are all drawn. */}
      {about?.leftOff.map(({ option, reason }) => {
        const wantsPytorch = option === "show_learning" && !!about.cannotApply.show_learning;
        return (
          <div
            key={option}
            role="status"
            data-testid={`show-graph-left-off-${option}`}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              margin: "4px 12px",
              padding: "4px 8px",
              border: "1px solid var(--pnv-warning-border)",
              borderRadius: 4,
              background: "var(--pnv-warning-tint)",
              color: "var(--pnv-warning-text-on-tint)",
              fontSize: "var(--pnv-fs-12)",
              flexShrink: 0,
            }}
          >
            <span style={{ flex: 1 }}>
              {OPTION_LABELS[option]} isn't in this picture. {reason}
            </span>
            <Button
              kind="small"
              data-testid={`show-graph-left-off-${option}-action`}
              onClick={() => toggleOption(wantsPytorch ? "show_pytorch" : option)}
            >
              {wantsPytorch ? "Turn on PyTorch View" : `Turn off ${OPTION_LABELS[option]}`}
            </Button>
          </div>
        );
      })}

      {/* SVG display with zoom/pan */}
      {loading && !svg && (
        <div style={{ padding: "12px 16px", color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-12)" }}>
          Rendering show_graph…
        </div>
      )}
      {/* #674: the picture no longer matches the model, the composition or
          the options. It is redrawn while the tab shows; until the new one
          arrives (or if drawing fails) the old one stays, dimmed, marked. */}
      {svg && pictureStale.length > 0 && (
        <div style={{ padding: "0 12px", flexShrink: 0 }}>
          <OutOfDateNote
            because={pictureStale}
            since="this picture"
            onRefresh={fetchShowGraph}
            refreshLabel="Redraw"
            disabled={loading}
            testId="show-graph-out-of-date"
          />
        </div>
      )}
      {svg && (
        <div
          ref={containerRef}
          data-testid="show-graph-viewport"
          data-stale={pictureStale.length > 0 ? "true" : "false"}
          style={{
            ...(pictureStale.length > 0 ? STALE_STYLE : {}),
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
            background: "var(--pnv-surface-muted)",
            cursor: "grab",
            position: "relative",
          }}
        >
          {/* Out of the flow at the top-left corner and as wide as the SVG,
              so its layout size is the picture's own size whatever the
              panel's width; placed only by the transform. */}
          <div
            ref={contentRef}
            data-testid="show-graph-picture"
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: "max-content",
              lineHeight: 0,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "0 0",
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      )}
    </div>
  );
}

const zoomBtnStyle: React.CSSProperties = {
  fontSize: "var(--pnv-fs-13)",
  width: 24,
  height: 22,
  border: "1px solid var(--pnv-border-light)",
  borderRadius: 3,
  background: "var(--pnv-surface)",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};
