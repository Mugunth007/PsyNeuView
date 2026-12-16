/**
 * Settings ▸ Appearance: how the app looks and feels. (#1301)
 *
 * The first two settings are the pointer in the graph view — the arrow, the
 * hand, the crosshair or the circle (#40) — and its size, which covers them
 * all and the grabbing hand (#40). Both are remembered per browser
 * (stores/graphPointerStore.ts). A preview shows the pointer at the chosen
 * size, since the real pointer is only seen over the canvas; hovering the
 * preview shows the real thing too. Look-and-feel settings belong here
 * (docs/settings-etiquette.md §1). The graph legend's opening state (#7)
 * is here too: collapsed by default. So is the automatic layout the graph
 * view opens with (#19): Like show_graph by default (#24), or Layered.
 * And how heavy node outlines are (#42): one width, remembered per browser
 * (stores/nodeOutlineStore.ts), that the heavier outlines follow. And
 * whether scheduling-condition arrows are drawn (#53): hidden by default (#123).
 * And how the Components panel starts (#113): the icon strip by default, or
 * the word list. Only on a new install or after Reset panel layout; after
 * that it opens however it was left (#553). The Panels group has the Reset
 * panel layout button, the same action as View ▸ Reset panel layout.
 * And the app's text size (#111): Small, Default or Large, remembered per
 * browser (stores/textSizeStore.ts). And whether a node shows its "view
 * only" tag (#211): hidden by default, as show_graph draws no such tag
 * (stores/viewOnlyTagsStore.ts). And the panels (#215): whether every
 * panel may be hidden, and which ones a model opens onto a blank screen,
 * the second only available while the first is on (stores/layoutStore.ts).
 * And whether inputs are kept on the bottom and outputs on top (#219): in
 * automatic layouts by default, or also while dragging, or off
 * (stores/ioRowsStore.ts), with a word when the open model's layout is one
 * it doesn't apply to. And what the busy wheel looks like (#169): the
 * classic wheel by default, or a PsyNeuLink-style network and others, each
 * shown moving beside its name (stores/busyStore.ts). And the gap a line
 * keeps from nodes it doesn't connect (#525; stores/lineNodeGapStore.ts).
 * And how big the buttons on a composition are (#594): Medium by default
 * (stores/compositionButtonSizeStore.ts).
 * And whether anything moves (#637): Reduce motion follows the system by
 * default, or is On or Off whatever the system says
 * (stores/reduceMotionStore.ts). It sits beside the busy wheel, whose Text
 * only style is the other choice for someone who wants nothing moving.
 */

import { DEFAULT_SAVE_BUTTON, SAVE_BUTTON_MODES, isSaveButtonMode, useSaveButtonStore } from "@/stores/saveButtonStore";
import { useModelTagsStore } from "@/stores/modelTagsStore";
import { LEGEND_STARTS, isLegendStart, useGraphLegendStore } from "@/stores/graphLegendStore";
import { DEFAULT_LEGEND_START_CORNER, LEGEND_START_CORNERS, useLegendAnchorStore } from "@/stores/legendAnchorStore";
import { isCorner } from "@/utils/legendAnchor";
import {
  COMPONENTS_STARTS,
  DEFAULT_COMPONENTS_START,
  isComponentsStart,
  useComponentsStartStore,
} from "@/stores/componentsPanelStartStore";
import { usePaletteStore } from "@/stores/paletteStore";
import { RECENT_DEFAULT, RECENT_MAX, RECENT_MIN } from "@/utils/menuSections";
import { DEFAULT_RECENT_RULE, RECENT_WITHIN_MAX, isRecentMode, isRecentUnit, type RecentMode } from "@/utils/recents";
import { resetPanelLayout } from "@/utils/resetPanelLayout";
import { Button } from "../Button";
import { BLANK_LOAD_PANEL_OPTIONS, isBottomDock, isLayoutPanel, useLayoutStore } from "@/stores/layoutStore";
import {
  DEFAULT_SCHEDULING_ARROWS,
  SCHEDULING_ARROWS,
  isSchedulingArrows,
  useSchedulingArrowsStore,
} from "@/stores/schedulingArrowsStore";
import { useScheduleMarksStore } from "@/stores/scheduleMarksStore";
import {
  DEFAULT_VIEW_ONLY_TAGS,
  VIEW_ONLY_TAGS,
  isViewOnlyTags,
  useViewOnlyTagsStore,
} from "@/stores/viewOnlyTagsStore";
import {
  DEFAULT_LAYOUT_STYLE,
  LAYOUT_STYLES,
  isLayoutStyle,
  useGraphLayoutDefaultStore,
} from "@/stores/graphLayoutDefaultStore";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { DEFAULT_IO_ROWS, IO_ROWS, isIoRows, ioRowsNotApplying, useIoRowsStore } from "@/stores/ioRowsStore";
import { DEFAULT_LAYOUT_SPACING, LAYOUT_SPACINGS, isLayoutSpacing, useLayoutSpacingStore } from "@/stores/layoutSpacingStore";
import { useModelStore } from "@/stores/modelStore";
import { applyLayout } from "@/utils/layout";
import { applyShowGraphLayoutNow } from "@/hooks/useShowGraphLayout";
import { useGraphPointerStore } from "@/stores/graphPointerStore";
import {
  DEFAULT_FIT_BUTTON_STYLE,
  FIT_BUTTON_STYLES,
  isFitButtonStyle,
  useFitButtonStyleStore,
} from "@/stores/fitButtonStyleStore";
import {
  COMPOSITION_BUTTON_SIZES,
  DEFAULT_COMPOSITION_BUTTON_SIZE,
  isCompositionButtonSize,
  useCompositionButtonSizeStore,
} from "@/stores/compositionButtonSizeStore";
import {
  NODE_OUTLINE_EMPHASIS_EXTRA,
  NODE_OUTLINE_SELECTED_EXTRA,
  NODE_OUTLINE_WIDTHS,
  useNodeOutlineStore,
  useNodeOutlineWidth,
} from "@/stores/nodeOutlineStore";
import {
  EDGE_LINE_HOVER_EXTRA,
  EDGE_LINE_WIDTHS,
  useEdgeLineStore,
  useEdgeLineWidth,
} from "@/stores/edgeLineStore";
import { DEFAULT_LINE_NODE_GAP, LINE_NODE_GAPS, useLineNodeGapStore } from "@/stores/lineNodeGapStore";
import { SELF_LOOP_DIRECTIONS, useSelfLoopDirectionStore } from "@/stores/selfLoopDirectionStore";
import { DEFAULT_LOOP_DIRECTION, type LoopDirection } from "@/utils/selfLoop";
import {
  GRAPH_POINTERS,
  POINTER_SIZES,
  isGraphPointer,
  pointerCursorImage,
  pointerCursorValue,
  isPointerSize,
  isSystemPointer,
} from "@/utils/graphCursor";
import { TEXT_SIZES, TEXT_SIZE_LABELS, DEFAULT_TEXT_SIZE, isTextSize, useTextSizeStore } from "@/stores/textSizeStore";
import { BUSY_STYLES, BUSY_TIMER_PLACES, DEFAULT_BUSY_STYLE, DEFAULT_BUSY_TIMER_PLACE, useBusyStore } from "@/stores/busyStore";
import { BusyGraphic } from "@/components/common/BusyIndicator";
import { useReduceMotionStore } from "@/stores/reduceMotionStore";
import { DEFAULT_REDUCE_MOTION, REDUCE_MOTION_CHOICES, isReduceMotion } from "@/utils/reduceMotion";
import { Group, SettingLabel, mutedStyle } from "./shared";
import { useT } from "@/i18n/language";
import { useShortcutKeys } from "@/shortcuts/useAppShortcuts";
import { windowZoomKeys } from "@/shortcuts/keyLabels";

export function AppearanceSection() {
  return (
    <>
      <Group id="text-size" title="Text size">
        <TextSizeRow />
      </Group>
      <Group id="toolbar" title="Toolbar">
        <SaveButtonRow />
        <div style={{ marginTop: 14 }}>
          <ModelTagsRow />
        </div>
      </Group>
      <Group id="pointer" title="Pointer">
        <GraphPointerRow />
        <div style={{ marginTop: 14 }}>
          <PointerSizeRow />
        </div>
      </Group>
      <Group id="node-outlines" title="Node outlines">
        <NodeOutlineRow />
      </Group>
      <Group id="node-tags" title="Node tags">
        <ViewOnlyTagsRow />
      </Group>
      <Group id="lines-between-nodes" title="Lines between nodes">
        <EdgeLineRow />
        <div style={{ marginTop: 14 }}>
          <LineNodeGapRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <SelfLoopDirectionRow />
        </div>
      </Group>
      <Group id="canvas-controls" title="Canvas controls">
        <FitButtonStyleRow />
        <div style={{ marginTop: 14 }}>
          <LegendStartCornerRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <CompositionButtonSizeRow />
        </div>
      </Group>
      <Group id="automatic-layout" title="Automatic layout">
        <AutomaticLayoutRow />
        <div style={{ marginTop: 14 }}>
          <LayoutSpacingRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <IoRowsRow />
        </div>
      </Group>
      <Group id="graph-legend" title="Graph legend">
        <GraphLegendRow />
      </Group>
      <Group id="motion" title="Motion">
        <ReduceMotionRow />
      </Group>
      <Group id="busy-wheel" title="Busy wheel">
        <BusyStyleRow />
        <div style={{ marginTop: 14 }}>
          <BusyTimerRow />
        </div>
      </Group>
      <Group id="scheduling-arrows" title="Scheduling">
        <ScheduleMarksRow />
        <div style={{ marginTop: 14 }}>
          <SchedulingArrowsRow />
        </div>
      </Group>
      <Group id="components-panel" title="Components panel">
        <ComponentsStartRow />
        <div style={{ marginTop: 14 }}>
          <ShowAdvancedRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <ShowRecentRow />
        </div>
        <RecentDetails />
        <div style={{ marginTop: 14 }}>
          <StripShortcutsRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <StripLabelsRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <NameModeRow />
        </div>
      </Group>
      <Group id="panels" title="Panels">
        <BottomDockRow />
        <div style={{ marginTop: 14 }}>
          <AllowBlankScreenRow />
        </div>
        {/* Indented under the setting it depends on, in line with that setting's words. */}
        <div style={{ marginTop: 14, marginLeft: 21 }}>
          <BlankLoadPanelsRow />
        </div>
        <div style={{ marginTop: 14 }}>
          <ResetPanelLayoutRow />
        </div>
      </Group>
    </>
  );
}

// Switching the setting also re-arranges the model you have open, if its
// layout is automatic; a custom layout you arranged yourself is left alone.
function applyToOpenModel(style: (typeof LAYOUT_STYLES)[number]["id"]) {
  useGraphSettings.getState().setLayoutStyle(style);
  if (!useModelStore.getState().autoLayout) return;
  if (style === "showgraph") {
    // show_graph flows bottom-to-top; turn the ports to match.
    useGraphSettings.getState().setDirection("BT");
    void applyShowGraphLayoutNow();
    return;
  }
  const { nodes, edges, setNodes } = useModelStore.getState();
  const { direction } = useGraphSettings.getState();
  setNodes(applyLayout(style, nodes, edges, { direction }));
}

function AutomaticLayoutRow() {
  const style = useGraphLayoutDefaultStore((s) => s.style);
  const setStyle = useGraphLayoutDefaultStore((s) => s.setStyle);
  const hint = LAYOUT_STYLES.find((o) => o.id === style)?.hint;
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="How models are arranged" htmlFor="setting-graph-layout-default">
        The arrangement a model gets when you open it without a layout of your
        own. Like show_graph places every node where PsyNeuLink's show_graph()
        draws it, at the size it draws it. The layout menu on the graph
        toolbar switches the model you have open without changing this.
      </SettingLabel>
      <select
        id="setting-graph-layout-default"
        data-testid="setting-graph-layout-default"
        value={style}
        onChange={(e) => {
          if (!isLayoutStyle(e.target.value)) return;
          setStyle(e.target.value);
          applyToOpenModel(e.target.value);
        }}
        style={selectStyle}
      >
        {LAYOUT_STYLES.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_LAYOUT_STYLE ? " (default)" : ""}
          </option>
        ))}
      </select>
      {hint && <div style={{ ...mutedStyle, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

// #278: how far apart an automatic layout puts nodes. Changing it re-arranges
// the open model if its layout is automatic, like the settings around it.
function LayoutSpacingRow() {
  const spacing = useLayoutSpacingStore((s) => s.spacing);
  const setSpacing = useLayoutSpacingStore((s) => s.setSpacing);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Spacing between nodes" htmlFor="setting-graph-layout-spacing">
        How far apart an automatic layout puts nodes, so how long the lines
        between them are. By default Layered is compact, and Like show_graph
        keeps show_graph's own spacing so its picture matches show_graph's.
        Nodes never overlap at any spacing. Radial and Force are left alone.
      </SettingLabel>
      <select
        id="setting-graph-layout-spacing"
        data-testid="setting-graph-layout-spacing"
        value={spacing}
        onChange={(e) => {
          if (!isLayoutSpacing(e.target.value)) return;
          setSpacing(e.target.value);
          applyToOpenModel(useGraphSettings.getState().layoutStyle);
        }}
        style={selectStyle}
      >
        {LAYOUT_SPACINGS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_LAYOUT_SPACING ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

// #219: inputs on the bottom, outputs on top. Changing it re-arranges the
// open model if its layout is automatic, like the layout setting above.
function IoRowsRow() {
  const ioRows = useIoRowsStore((s) => s.ioRows);
  const setIoRows = useIoRowsStore((s) => s.setIoRows);
  const style = useGraphSettings((s) => s.layoutStyle);
  const direction = useGraphSettings((s) => s.direction);
  const notApplying = ioRows === "off" ? null : ioRowsNotApplying(style, direction);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Keep inputs on the bottom and outputs on top" htmlFor="setting-graph-io-rows">
        Inside each composition, its input nodes sit on the lowest row and
        its output nodes on the highest, as show_graph draws them; learning
        and control nodes may sit above the outputs. While dragging, an input
        or output slides along its row, and other nodes stay between the two
        rows. A layout you saved never moves by itself: the View menu's
        Tidy inputs and outputs does it, and can be undone. Radial and Force
        have no direction, and a top-down Layered layout wins, so it doesn't
        apply to them.
      </SettingLabel>
      <select
        id="setting-graph-io-rows"
        data-testid="setting-graph-io-rows"
        value={ioRows}
        onChange={(e) => {
          if (!isIoRows(e.target.value)) return;
          setIoRows(e.target.value);
          applyToOpenModel(useGraphSettings.getState().layoutStyle);
        }}
        style={selectStyle}
      >
        {IO_ROWS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_IO_ROWS ? " (default)" : ""}
          </option>
        ))}
      </select>
      {notApplying && (
        <div data-testid="io-rows-not-applying" style={{ ...mutedStyle, marginTop: 4 }}>
          Doesn't apply to the layout in use: {notApplying}
        </div>
      )}
    </div>
  );
}

function GraphLegendRow() {
  const start = useGraphLegendStore((s) => s.start);
  const setStart = useGraphLegendStore((s) => s.setStart);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="How the legend opens" htmlFor="setting-graph-legend-start">
        The legend in the graph view explains the edge types of graph-structure
        conditions. Collapsed, it is a small Legend button in the corner of the
        canvas. Either way, the legend's own Show and Hide fold it for the
        model you have open.
      </SettingLabel>
      <select
        id="setting-graph-legend-start"
        data-testid="setting-graph-legend-start"
        value={start}
        onChange={(e) => isLegendStart(e.target.value) && setStart(e.target.value)}
        style={selectStyle}
      >
        {LEGEND_STARTS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === "collapsed" ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function ComponentsStartRow() {
  const start = useComponentsStartStore((s) => s.start);
  const setStart = useComponentsStartStore((s) => s.setStart);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="How the panel starts" htmlFor="setting-components-start">
        The Components panel on the left of the graph view. Open, it shows the
        search box and the list of sections; as the icon strip, it is a narrow
        column of icons. The arrow tab on the panel's right edge (‹ when open,
        › in the strip) switches it, as do ⌘4 and View ▸
        Components panel. After that it opens however you left it. This is how
        it starts the first time, and after Reset panel layout (under Panels
        below, or in the View menu).
      </SettingLabel>
      <select
        id="setting-components-start"
        data-testid="setting-components-start"
        value={start}
        onChange={(e) => {
          if (!isComponentsStart(e.target.value)) return;
          setStart(e.target.value);
          // Show the choice now, too.
          usePaletteStore.getState().setCompact(e.target.value === "strip");
        }}
        style={selectStyle}
      >
        {COMPONENTS_STARTS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_COMPONENTS_START ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

// #620: the Advanced group, off by default.
function ShowAdvancedRow() {
  const show = usePaletteStore((s) => s.showAdvanced);
  const setShow = usePaletteStore((s) => s.setShowAdvanced);
  return (
    <label style={{ fontSize: "var(--pnv-fs-13)", display: "flex", gap: 8, alignItems: "flex-start" }}>
      <input
        type="checkbox"
        data-testid="setting-components-show-advanced"
        checked={show}
        onChange={(e) => setShow(e.target.checked)}
        style={{ marginTop: 3 }}
      />
      <span>
        Show advanced components (parts PsyNeuLink usually builds for you)
        <span style={{ ...mutedStyle, display: "block" }}>
          An Advanced group under Mechanisms: learning mechanisms, the
          optimization controller and EM storage. PsyNeuLink usually makes
          these itself, when you add learning or a controller, or inside an EM
          Composition, so one added on its own may not work. Each one&rsquo;s
          tooltip says what usually creates it.
        </span>
      </span>
    </label>
  );
}

// #372: Favorites and Recent in the icon strip, off by default.
function StripShortcutsRow() {
  const t = useT();
  const show = usePaletteStore((s) => s.showStripShortcuts);
  const setShow = usePaletteStore((s) => s.setShowStripShortcuts);
  return (
    <label style={{ fontSize: "var(--pnv-fs-13)", display: "flex", gap: 8, alignItems: "flex-start" }}>
      <input
        type="checkbox"
        data-testid="setting-components-strip-shortcuts"
        checked={show}
        onChange={(e) => setShow(e.target.checked)}
        style={{ marginTop: 3 }}
      />
      <span>
        {/* #608 decision 11: "Favorites" and "Recent", as in the panel. */}
        {t("Show Favorites and Recent components in the icon strip")}
        {/* #619: Ports left the panel, so it is always four. */}
        <span style={{ ...mutedStyle, display: "block" }}>
          They sit at the bottom of the strip, under the category menus, set
          apart by a thin line. Off, the strip shows just the four category
          menus.
        </span>
      </span>
    </label>
  );
}

// #706: the Recent section, off by default. Recents are recorded either way.
function ShowRecentRow() {
  const on = usePaletteStore((s) => s.showRecent);
  const setOn = usePaletteStore((s) => s.setShowRecent);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Show recently used components" htmlFor="setting-components-show-recent">
        On, a Recent section sits at the top of the panel and of each icon
        strip menu (that category&rsquo;s components), with a line below it.
        Components you add are remembered either way, so turning this on shows
        them straight away.
      </SettingLabel>
      <select
        id="setting-components-show-recent"
        data-testid="setting-components-show-recent"
        value={on ? "on" : "off"}
        onChange={(e) => setOn(e.target.value === "on")}
        style={selectStyle}
      >
        <option value="off">Off (default)</option>
        <option value="on">On</option>
      </select>
    </div>
  );
}

// #706: only with Show recently used components on: what Recent means, its
// own field, and Clear; nested beneath the switch, in line with its words.
function RecentDetails() {
  const on = usePaletteStore((s) => s.showRecent);
  if (!on) return null;
  return (
    <div data-testid="components-recent-details" style={{ marginLeft: 21 }}>
      <div style={{ marginTop: 14 }}>
        <RecentMeansRow />
      </div>
      <div style={{ marginTop: 14 }}>
        <ClearRecentRow />
      </div>
    </div>
  );
}

const RECENT_MEANS: { id: RecentMode; label: string }[] = [
  { id: "count", label: "The last N used" },
  { id: "time", label: "Used in the last …" },
  { id: "session", label: "Used this session" },
];

// #706: the last N used (default), those used in the last k minutes or
// hours, or those used this session. Only the chosen one's field shows.
function RecentMeansRow() {
  const rule = usePaletteStore((s) => s.recentRule);
  const setRule = usePaletteStore((s) => s.setRecentRule);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Recent means" htmlFor="setting-components-recent-means">
        Which components Recent lists, newest first and never more than{" "}
        {RECENT_MAX}. This session means since PsyNeuView was opened or reloaded.
      </SettingLabel>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select
          id="setting-components-recent-means"
          data-testid="setting-components-recent-means"
          value={rule.mode}
          onChange={(e) => { if (isRecentMode(e.target.value)) setRule({ mode: e.target.value }); }}
          style={selectStyle}
        >
          {RECENT_MEANS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
              {o.id === DEFAULT_RECENT_RULE.mode ? " (default)" : ""}
            </option>
          ))}
        </select>
        {rule.mode === "count" && (
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            N
            <select
              aria-label="How many recent components"
              data-testid="setting-components-recent-count"
              value={rule.count}
              onChange={(e) => setRule({ count: Number(e.target.value) })}
              style={selectStyle}
            >
              {Array.from({ length: RECENT_MAX - RECENT_MIN + 1 }, (_, i) => RECENT_MIN + i).map((n) => (
                <option key={n} value={n}>
                  {n}
                  {n === RECENT_DEFAULT ? " (default)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {rule.mode === "time" && (
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="number"
              min={1}
              max={RECENT_WITHIN_MAX}
              aria-label="How many minutes or hours"
              data-testid="setting-components-recent-within"
              value={rule.within}
              onChange={(e) => { if (e.target.value !== "") setRule({ within: Number(e.target.value) }); }}
              style={{ ...selectStyle, width: 64 }}
            />
            <select
              aria-label="Minutes or hours"
              data-testid="setting-components-recent-unit"
              value={rule.unit}
              onChange={(e) => { if (isRecentUnit(e.target.value)) setRule({ unit: e.target.value }); }}
              style={selectStyle}
            >
              <option value="minutes">minutes</option>
              <option value="hours">hours (default)</option>
            </select>
          </span>
        )}
      </div>
    </div>
  );
}

// #706: forget the recently used components; enabled only when there are some.
function ClearRecentRow() {
  const some = usePaletteStore((s) => s.recentlyUsed.length > 0);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <Button
        kind="small"
        data-testid="setting-components-clear-recent"
        disabled={!some}
        onClick={() => usePaletteStore.getState().clearRecent()}
      >
        Clear recent components
      </Button>
    </div>
  );
}

// #608 decision 1: tooltips only (default), or labels under the strip's icons.
function StripLabelsRow() {
  const on = usePaletteStore((s) => s.stripLabels);
  const setOn = usePaletteStore((s) => s.setStripLabels);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Icon strip labels" htmlFor="setting-components-strip-labels">
        The folded panel&rsquo;s icons say what they are in a tooltip. On, the
        strip is a little wider, with each category&rsquo;s name under its icon;
        the graph gives up the room.
      </SettingLabel>
      <select
        id="setting-components-strip-labels"
        data-testid="setting-components-strip-labels"
        value={on ? "on" : "off"}
        onChange={(e) => setOn(e.target.value === "on")}
        style={selectStyle}
      >
        <option value="off">Off (tooltips only) (default)</option>
        <option value="on">On</option>
      </select>
    </div>
  );
}

// #608 decision 3: class names, or short names within a group. Cosmetic only.
function NameModeRow() {
  const mode = usePaletteStore((s) => s.nameMode);
  const setMode = usePaletteStore((s) => s.setNameMode);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Names in the panel" htmlFor="setting-components-names">
        Full class names are the names in the code (TransferMechanism,
        ControlProjection). Short names drop the group&rsquo;s word within a
        group (Transfer under Mechanisms ▸ Processing). Search finds the same
        components either way, and the tooltip always gives the class name.
      </SettingLabel>
      <select
        id="setting-components-names"
        data-testid="setting-components-names"
        value={mode}
        onChange={(e) => { if (e.target.value === "full" || e.target.value === "short") setMode(e.target.value); }}
        style={selectStyle}
      >
        <option value="full">Full class names (default)</option>
        <option value="short">Short names within a group</option>
      </select>
    </div>
  );
}

// #533: where the Inspector panel (Inspector, Run, Run State…) docks. The
// small dock button on the panel's tab bar changes the same setting.
function BottomDockRow() {
  const dock = useLayoutStore((s) => s.bottomDock);
  const setDock = useLayoutStore((s) => s.setBottomDock);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Inspector panel position" htmlFor="setting-bottom-panel-dock">
        Where the panel with the Inspector, Run and Run State tabs sits. On
        the right, the graph keeps the window's full height and Run's inputs
        and results stack in one column, which suits a wide screen and
        stepping through a run. Drag the line between them to resize. The dock
        button on the panel's tab bar switches it too, and so does dragging
        the empty part of the tab bar to the right or bottom edge.
      </SettingLabel>
      <select
        id="setting-bottom-panel-dock"
        data-testid="setting-bottom-panel-dock"
        value={dock}
        onChange={(e) => {
          if (isBottomDock(e.target.value)) setDock(e.target.value);
        }}
        style={selectStyle}
      >
        <option value="bottom">Bottom (default)</option>
        <option value="right">Right</option>
      </select>
    </div>
  );
}

// Every panel back as on a new install: the same action as View ▸ Reset
// panel layout (utils/resetPanelLayout.ts). An action, not a setting.
function ResetPanelLayoutRow() {
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)", display: "flex", gap: 12, alignItems: "flex-start" }}>
      <span style={{ flex: 1 }}>
        Reset panel layout
        <span style={{ ...mutedStyle, display: "block" }}>
          Puts every panel back as on a new install: the graph alone, the code editor and the Inspector
          panel hidden at their default sizes with the Inspector panel at the bottom, and the
          Components panel as its starting setting says.
          Also in the View menu.
        </span>
      </span>
      <Button kind="small" data-testid="setting-reset-panel-layout" onClick={resetPanelLayout}>
        Reset panel layout
      </Button>
    </div>
  );
}

// #215: whether every panel may be hidden. Off, one of the graph, the code
// editor and the Inspector panel always stays (the store refuses, #213).
function AllowBlankScreenRow() {
  const allowBlank = useLayoutStore((s) => s.allowBlank);
  const setAllowBlank = useLayoutStore((s) => s.setAllowBlank);
  return (
    <label style={{ fontSize: "var(--pnv-fs-13)", display: "flex", gap: 8, alignItems: "flex-start" }}>
      <input
        type="checkbox"
        data-testid="setting-allow-blank-screen"
        checked={allowBlank}
        onChange={(e) => setAllowBlank(e.target.checked)}
        style={{ marginTop: 3 }}
      />
      <span>
        Allow a blank screen
        <span style={{ ...mutedStyle, display: "block" }}>
          Normally one of the graph, the code editor and the Inspector panel always stays on screen. With
          this on, you can hide them all; the toolbar stays, and a short hint says how to bring a panel
          back. Turning it off while the screen is blank brings the graph back.
        </span>
      </span>
    </label>
  );
}

// #215: the panels a model opens onto a blank screen. Only available while a
// blank screen is allowed (greyed out otherwise: there is no blank screen to
// load onto). One of the graph, the code editor and the Inspector panel stays
// ticked, since a model needs one of them to show in.
function BlankLoadPanelsRow() {
  const allowBlank = useLayoutStore((s) => s.allowBlank);
  const panels = useLayoutStore((s) => s.blankLoadPanels);
  const setPanels = useLayoutStore((s) => s.setBlankLoadPanels);
  const lastTopLevel = panels.filter((p) => isLayoutPanel(p)).length === 1;
  return (
    <fieldset
      data-testid="setting-blank-load-panels"
      disabled={!allowBlank}
      aria-disabled={!allowBlank || undefined}
      style={{ border: "none", margin: 0, padding: 0, fontSize: "var(--pnv-fs-13)", opacity: allowBlank ? 1 : 0.5 }}
    >
      <legend style={{ padding: 0 }}>
        <SettingLabel title="Panels to open when a model loads on a blank screen">
          Only when the screen is blank at the moment a model loads; with any panel showing, loading
          changes nothing. One of the graph, the code editor and the Inspector panel stays ticked.
          {!allowBlank && " Available while Allow a blank screen is on."}
        </SettingLabel>
      </legend>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
        {BLANK_LOAD_PANEL_OPTIONS.map((o) => {
          const chosen = panels.includes(o.id);
          // The last of the three can't be unticked; the row says why.
          const keeps = chosen && lastTopLevel && isLayoutPanel(o.id);
          return (
            <label
              key={o.id}
              data-tip={keeps ? "One of the graph, the code editor and the Inspector panel has to stay ticked" : undefined}
              style={{ display: "flex", gap: 8, alignItems: "center", cursor: keeps || !allowBlank ? "default" : "pointer" }}
            >
              <input
                type="checkbox"
                data-testid={`blank-load-panel-${o.id}`}
                checked={chosen}
                disabled={!allowBlank || keeps}
                onChange={(e) =>
                  setPanels(e.target.checked ? [...panels, o.id] : panels.filter((p) => p !== o.id))
                }
              />
              <span>
                {o.label}
                {o.id === "graph" ? <span style={mutedStyle}> (default)</span> : null}
                {/* It is drawn inside the graph, so it can't show on its own. */}
                {o.id === "palette" ? <span style={mutedStyle}> (shows inside the graph, so tick the graph too)</span> : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ScheduleMarksRow() {
  const marks = useScheduleMarksStore((s) => s.marks);
  const setMarks = useScheduleMarksStore((s) => s.setMarks);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Clock on nodes with a condition" htmlFor="setting-graph-schedule-marks">
        A small clock by each node whose schedule has a condition on it. Hover
        it to read the condition; click it to open the node's schedule in the
        Inspector. PsyNeuLink's show_graph doesn't draw it.
      </SettingLabel>
      <select
        id="setting-graph-schedule-marks"
        data-testid="setting-graph-schedule-marks"
        value={marks}
        onChange={(e) => setMarks(e.target.value === "hidden" ? "hidden" : "shown")}
        style={selectStyle}
      >
        <option value="shown">Shown (default)</option>
        <option value="hidden">Hidden, as in show_graph</option>
      </select>
    </div>
  );
}

function SchedulingArrowsRow() {
  const arrows = useSchedulingArrowsStore((s) => s.arrows);
  const setArrows = useSchedulingArrowsStore((s) => s.setArrows);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Scheduling-condition arrows" htmlFor="setting-graph-scheduling-arrows">
        The dashed arrows on the canvas show a model's graph-structure
        conditions (before, after and the like). PsyNeuLink's show_graph
        doesn't draw them, so hide them to match its picture. The Inspector
        lists the conditions either way.
      </SettingLabel>
      <select
        id="setting-graph-scheduling-arrows"
        data-testid="setting-graph-scheduling-arrows"
        value={arrows}
        onChange={(e) => isSchedulingArrows(e.target.value) && setArrows(e.target.value)}
        style={selectStyle}
      >
        {SCHEDULING_ARROWS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_SCHEDULING_ARROWS ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function ReduceMotionRow() {
  const choice = useReduceMotionStore((s) => s.choice);
  const systemAsks = useReduceMotionStore((s) => s.systemAsks);
  const setChoice = useReduceMotionStore((s) => s.setChoice);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Reduce motion" htmlFor="setting-reduce-motion">
        With it on, nothing in PsyNeuView animates: the busy wheel and the
        status line stand still, notices appear without sliding in, the
        walkthrough's pointer jumps instead of gliding, and the graph and lists
        move to a new place at once. By default it follows your computer's own
        reduce-motion setting. For a busy sign with no picture at all, choose
        Text only under Busy wheel below.
      </SettingLabel>
      <select
        id="setting-reduce-motion"
        data-testid="setting-reduce-motion"
        value={choice}
        onChange={(e) => isReduceMotion(e.target.value) && setChoice(e.target.value)}
        style={selectStyle}
      >
        {REDUCE_MOTION_CHOICES.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_REDUCE_MOTION ? " (default)" : ""}
          </option>
        ))}
      </select>
      {choice === "system" && (
        <div data-testid="reduce-motion-system-note" style={{ ...mutedStyle, marginTop: 4 }}>
          {systemAsks ? "Your computer asks for less motion, so it is on." : "Your computer doesn't ask for less motion, so it is off."}
        </div>
      )}
    </div>
  );
}

/** Show Save button: Automatic (hidden while autosave is on), Always, Never (#722). */
function SaveButtonRow() {
  const mode = useSaveButtonStore((s) => s.mode);
  const setMode = useSaveButtonStore((s) => s.setMode);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Show Save button" htmlFor="setting-save-button">
        The Save button in the toolbar. Automatic hides it while autosave is on, since your model is saved for you.
        File ▸ Save, ⌘S and the unsaved ● beside the model name are there whatever this says.
      </SettingLabel>
      <select
        id="setting-save-button"
        data-testid="setting-save-button"
        value={mode}
        onChange={(e) => isSaveButtonMode(e.target.value) && setMode(e.target.value)}
        style={selectStyle}
      >
        {SAVE_BUTTON_MODES.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_SAVE_BUTTON ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Show tags beside the model name, off by default (#599). */
function ModelTagsRow() {
  const shown = useModelTagsStore((s) => s.shown);
  const setShown = useModelTagsStore((s) => s.setShown);
  return (
    <label style={{ fontSize: "var(--pnv-fs-13)", display: "flex", gap: 8, alignItems: "flex-start" }}>
      <input
        type="checkbox"
        data-testid="setting-model-tags"
        checked={shown}
        onChange={(e) => setShown(e.target.checked)}
        style={{ marginTop: 3 }}
      />
      <span>
        Show tags beside the model name
        <span style={{ ...mutedStyle, display: "block" }}>
          The file&rsquo;s format, which PsyNeuLink it comes from, whether it is locked, and autosave, as tags in
          the toolbar. A click on the model&rsquo;s name shows all of it either way, and what needs your attention
          is always in the toolbar.
        </span>
      </span>
    </label>
  );
}

function ViewOnlyTagsRow() {
  const tags = useViewOnlyTagsStore((s) => s.tags);
  const setTags = useViewOnlyTagsStore((s) => s.setTags);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Read-only tags" htmlFor="setting-graph-view-only-tags">
        A node whose declaration can't be edited from PsyNeuView (one built in
        a loop, say, or made by a learning pathway) can carry a small "view
        only" tag above its name. PsyNeuLink's show_graph doesn't draw it, so
        it is hidden to match its picture; the node's hover text and the
        Inspector say it either way. The type and role tags have their own
        switch in the graph's Advanced Graph View Options.
      </SettingLabel>
      <select
        id="setting-graph-view-only-tags"
        data-testid="setting-graph-view-only-tags"
        value={tags}
        onChange={(e) => isViewOnlyTags(e.target.value) && setTags(e.target.value)}
        style={selectStyle}
      >
        {VIEW_ONLY_TAGS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_VIEW_ONLY_TAGS ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Which corner of the canvas the Legend starts in (#593). */
function LegendStartCornerRow() {
  const corner = useLegendAnchorStore((s) => s.startCorner);
  const setCorner = useLegendAnchorStore((s) => s.setStartCorner);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Legend starts in" htmlFor="setting-graph-legend-start-corner">
        The corner of the canvas where the graph legend and its button sit when
        a model first opens and after View ▸ Reset panel layout. A legend you
        have dragged somewhere else stays there until you reset the layout.
      </SettingLabel>
      <select
        id="setting-graph-legend-start-corner"
        data-testid="setting-graph-legend-start-corner"
        value={corner}
        onChange={(e) => isCorner(e.target.value) && setCorner(e.target.value)}
        style={selectStyle}
      >
        {LEGEND_START_CORNERS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_LEGEND_START_CORNER ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function FitButtonStyleRow() {
  const style = useFitButtonStyleStore((s) => s.style);
  // #409: this platform's keys, as rebound (⌘9 or ⇧1 on a Mac).
  const fitKeys = useShortcutKeys("view.fitGraph", "view.fitGraphShift");
  const setStyle = useFitButtonStyleStore((s) => s.setStyle);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Fit button" htmlFor="setting-graph-fit-button-style">
        The button under + and − that fits the whole graph into the window
        (also {fitKeys}). The icon needs no translation; the word is easier to
        spot. Same size either way.
      </SettingLabel>
      <select
        id="setting-graph-fit-button-style"
        data-testid="setting-graph-fit-button-style"
        value={style}
        onChange={(e) => isFitButtonStyle(e.target.value) && setStyle(e.target.value)}
        style={selectStyle}
      >
        {FIT_BUTTON_STYLES.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_FIT_BUTTON_STYLE ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

// #594: the buttons on a composition (Enter, Inset, Collapse, and Expand on a
// collapsed one). Applies at once: the buttons read the store.
function CompositionButtonSizeRow() {
  const size = useCompositionButtonSizeStore((s) => s.size);
  const setSize = useCompositionButtonSizeStore((s) => s.setSize);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Composition button size" htmlFor="setting-graph-composition-button-size">
        The buttons on a composition in the graph: Enter, Inset and Collapse on
        an open one, Expand on a collapsed one. They grow and shrink with the
        zoom; this is their size at 100%, and zoomed out they stop shrinking at
        18, 20 or 24 px on screen (Expand as far as its collapsed composition
        allows). No size moves anything or changes a composition's size.
      </SettingLabel>
      <select
        id="setting-graph-composition-button-size"
        data-testid="setting-graph-composition-button-size"
        value={size}
        onChange={(e) => isCompositionButtonSize(e.target.value) && setSize(e.target.value)}
        style={selectStyle}
      >
        {COMPOSITION_BUTTON_SIZES.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label} ({o.dims.width} × {o.dims.height} px)
            {o.id === DEFAULT_COMPOSITION_BUTTON_SIZE ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

const selectStyle = { marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" } as const;

function GraphPointerRow() {
  const t = useT();
  const pointer = useGraphPointerStore((s) => s.pointer);
  const setPointer = useGraphPointerStore((s) => s.setPointer);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Pointer in the graph view" htmlFor="setting-graph-pointer">
        {t(
          "The arrow's tip is the exact point that clicks, so small ports, edge " +
            "labels and the edges themselves are easy to aim at. The hand is the grab " +
            "hand over the canvas and nodes. Either way, a grabbing hand shows while " +
            "you drag the canvas, a bend handle or an attachment dot shows the arrow " +
            "rather than the hand so the exact point is clear, and text fields and " +
            "dividers keep their own cursors. The crosshair and the circle click at " +
            "their center, drawn as a dot, turn heavier while the button is held over " +
            "a node or edge, and show over handles and dots too. System arrow and " +
            "hand uses your computer's own pointers and none of PsyNeuView's: the " +
            "arrow over the canvas, the pointing hand over what you can click, the " +
            "closed hand while you drag, and an arrow with a plus while a component " +
            "waits to be placed.",
        )}
      </SettingLabel>
      <select
        id="setting-graph-pointer"
        data-testid="setting-graph-pointer"
        value={pointer}
        onChange={(e) => isGraphPointer(e.target.value) && setPointer(e.target.value)}
        style={selectStyle}
      >
        {GRAPH_POINTERS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
            {p.id === "arrow" ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function PointerSizeRow() {
  const size = useGraphPointerStore((s) => s.size);
  const setSize = useGraphPointerStore((s) => s.setSize);
  const pointer = useGraphPointerStore((s) => s.pointer);
  // #640: the system's own pointers have no image of ours to size, so the
  // control is held at its value and switched off, and the preview shows the
  // computer's own pointer.
  const system = isSystemPointer(pointer);
  const image = system ? null : pointerCursorImage(pointer, size);
  // The arrow has one look; the others change while the button is held (the hand closes).
  const pressed = system || pointer === "arrow" ? null : pointerCursorImage(pointer, size, true);
  const name = GRAPH_POINTERS.find((p) => p.id === pointer)!.label.toLowerCase();
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Pointer size" htmlFor="setting-graph-pointer-size">
        The size of the pointer in the graph view — the arrow, the hand, the
        crosshair or the circle, and the grabbing hand while you drag. Window
        zoom ({windowZoomKeys()}) doesn't change it; this does.
        {system && (
          <>
            {" "}The system's own pointers are the size your computer gives them
            (on a Mac, System Settings ▸ Accessibility ▸ Display ▸ Pointer
            size), so this applies again only if you choose one of
            PsyNeuView's pointers.
          </>
        )}
      </SettingLabel>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 16 }}>
        <select
          id="setting-graph-pointer-size"
          data-testid="setting-graph-pointer-size"
          value={size}
          disabled={system}
          onChange={(e) => isPointerSize(e.target.value) && setSize(e.target.value)}
          style={selectStyle}
        >
          {POINTER_SIZES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
              {s.id === "medium" ? " (default)" : ""}
            </option>
          ))}
        </select>
        {/* The pointer as it will show (and, for #40's, its pressed look), and the real pointer over this box. */}
        <div
          data-testid="graph-pointer-preview"
          data-tip="Move the pointer here to see it"
          style={{
            marginTop: 6,
            minWidth: 128,
            minHeight: 48,
            padding: 8,
            display: "flex",
            alignItems: "center",
            gap: 10,
            background: "var(--pnv-surface-muted)",
            border: "1px dashed var(--pnv-border-light)",
            borderRadius: 6,
            cursor: pointerCursorValue(pointer, size),
          }}
        >
          {image ? (
            <img src={image.url} width={image.px} height={image.px} alt={`The ${name} at ${image.px} pixels`} draggable={false} />
          ) : (
            <span style={mutedStyle}>Your computer's pointer</span>
          )}
          {pressed && (
            <img
              data-testid="graph-pointer-preview-pressed"
              src={pressed.url}
              width={pressed.px}
              height={pressed.px}
              alt={`The ${name} while the button is held`}
              data-tip={pointer === "hand" ? "While you drag" : "While the button is held"}
              draggable={false}
            />
          )}
          {image && <span style={mutedStyle}>{image.px} px</span>}
        </div>
      </div>
    </div>
  );
}

function NodeOutlineRow() {
  const width = useNodeOutlineWidth();
  const defaultWidth = useNodeOutlineStore((s) => s.defaultWidth);
  const setWidth = useNodeOutlineStore((s) => s.setWidth);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Outline width" htmlFor="setting-node-outline">
        How heavy a node's outline is in the graph view. INPUT, OUTPUT and
        CONTROL nodes are drawn {NODE_OUTLINE_EMPHASIS_EXTRA} px heavier, and a
        selected or running node {NODE_OUTLINE_SELECTED_EXTRA} px heavier
        again, so they stand out at every width.
      </SettingLabel>
      <select
        id="setting-node-outline"
        data-testid="setting-node-outline"
        value={String(width)}
        onChange={(e) => setWidth(Number(e.target.value))}
        style={selectStyle}
      >
        {NODE_OUTLINE_WIDTHS.map((w) => (
          <option key={w} value={String(w)}>
            {w} px{w === defaultWidth ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function EdgeLineRow() {
  const width = useEdgeLineWidth();
  const defaultWidth = useEdgeLineStore((s) => s.defaultWidth);
  const setWidth = useEdgeLineStore((s) => s.setWidth);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Line width" htmlFor="setting-edge-line-width">
        How heavy the lines between nodes (projections) are in the graph view.
        Arrowheads grow with the line, other kinds of projection keep their
        weight relative to it, and the line under the pointer is drawn{" "}
        {EDGE_LINE_HOVER_EXTRA} px heavier.
      </SettingLabel>
      <select
        id="setting-edge-line-width"
        data-testid="setting-edge-line-width"
        value={String(width)}
        onChange={(e) => setWidth(Number(e.target.value))}
        style={selectStyle}
      >
        {EDGE_LINE_WIDTHS.map((w) => (
          <option key={w} value={String(w)}>
            {w} px{w === defaultWidth ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

// #525: the gap a line keeps from nodes it doesn't connect. The router reads
// it live; Like show_graph works its courses out once per layout, so an
// automatic Like show_graph layout is laid out again.
function LineNodeGapRow() {
  const gap = useLineNodeGapStore((s) => s.gap);
  const setGap = useLineNodeGapStore((s) => s.setGap);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Gap between lines and other nodes" htmlFor="setting-line-node-gap">
        How close a line may pass to a node it doesn't connect. Routed lines in
        Auto Layered and Custom keep at least their usual spacing, more if this
        is larger; in Like show_graph, a line that comes this close is bent
        away in one smooth curve, or routed around the node.
      </SettingLabel>
      <select
        id="setting-line-node-gap"
        data-testid="setting-line-node-gap"
        value={String(gap)}
        onChange={(e) => {
          setGap(Number(e.target.value));
          if (useGraphSettings.getState().layoutStyle === "showgraph" && useModelStore.getState().autoLayout) {
            void applyShowGraphLayoutNow();
          }
        }}
        style={selectStyle}
      >
        {LINE_NODE_GAPS.map((g) => (
          <option key={g} value={String(g)}>
            {g} px{g === DEFAULT_LINE_NODE_GAP ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

// #597: which way a self-loop travels round its node. Where it sits follows
// show_graph; the canvas redraws its loops at once.
function SelfLoopDirectionRow() {
  const direction = useSelfLoopDirectionStore((s) => s.direction);
  const setDirection = useSelfLoopDirectionStore((s) => s.setDirection);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Self-loop direction" htmlFor="setting-self-loop-direction">
        Which way a projection from a node to itself travels round its loop.
        Downward leaves the node at the loop's higher end and comes back at
        the lower one, so the arrowhead points down. Where the loop sits
        follows show_graph's own placement, usually the node's right, in
        every layout; it moves only where that spot would hide another line
        or node.
      </SettingLabel>
      <select
        id="setting-self-loop-direction"
        data-testid="setting-self-loop-direction"
        value={direction}
        onChange={(e) => setDirection(e.target.value as LoopDirection)}
        style={selectStyle}
      >
        {SELF_LOOP_DIRECTIONS.map((d) => (
          <option key={d.value} value={d.value}>
            {d.label}{d.value === DEFAULT_LOOP_DIRECTION ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function TextSizeRow() {
  const size = useTextSizeStore((s) => s.size);
  const setSize = useTextSizeStore((s) => s.setSize);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Text size" htmlFor="setting-text-size">
        How big the app's text is: menus, panels, dialogs and the code editor.
        The editor's and Inspector's own A− A+ still adjust them from here.
        The graph's node labels follow the canvas zoom instead.
      </SettingLabel>
      <select
        id="setting-text-size"
        data-testid="setting-text-size"
        value={size}
        onChange={(e) => {
          if (isTextSize(e.target.value)) setSize(e.target.value);
        }}
        style={selectStyle}
      >
        {TEXT_SIZES.map((t) => (
          <option key={t} value={t}>
            {TEXT_SIZE_LABELS[t]}{t === DEFAULT_TEXT_SIZE ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * What the busy wheel looks like (#169). Each choice shows its picture,
 * moving, beside its name, so it can be seen before it is chosen.
 */
function BusyStyleRow() {
  const style = useBusyStore((s) => s.style);
  const setStyle = useBusyStore((s) => s.setStyle);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Style">
        What shows while PsyNeuView is working. Every style takes the same
        space; with reduced motion turned on, it stands still.
      </SettingLabel>
      <div
        data-testid="setting-busy-style"
        role="radiogroup"
        aria-label="Busy wheel style"
        style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 6 }}
      >
        {BUSY_STYLES.map((choice) => (
          <label
            key={choice.style}
            style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0", cursor: "pointer" }}
          >
            <input
              type="radio"
              name="busy-style"
              value={choice.style}
              data-testid={`busy-style-${choice.style}`}
              checked={style === choice.style}
              onChange={() => setStyle(choice.style)}
            />
            <span
              data-testid={`busy-style-preview-${choice.style}`}
              style={{ display: "inline-flex", color: "var(--pnv-text-secondary)", flexShrink: 0 }}
            >
              <BusyGraphic style={choice.style} size={20} />
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 500 }}>{choice.label}</span>
              {choice.style === DEFAULT_BUSY_STYLE && <span style={mutedStyle}> (default)</span>}
              <span style={{ ...mutedStyle, display: "block" }}>{choice.description}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** Whether the busy wheel shows how long it has been spinning, and where (#176, #220). */
function BusyTimerRow() {
  const t = useT();
  const place = useBusyStore((s) => s.timerPlace);
  const setPlace = useBusyStore((s) => s.setTimerPlace);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Show how long it has been spinning" htmlFor="setting-busy-timer">
        Shows the time so far with the busy wheel, once a second has passed.
        Problem reports record how long each wait took either way.
      </SettingLabel>
      <select
        id="setting-busy-timer"
        data-testid="setting-busy-timer"
        value={place}
        onChange={(e) => {
          const chosen = BUSY_TIMER_PLACES.find((p) => p.place === e.target.value);
          if (chosen) setPlace(chosen.place);
        }}
        style={selectStyle}
      >
        {BUSY_TIMER_PLACES.map((p) => (
          <option key={p.place} value={p.place}>
            {t(p.label)}
            {p.place === DEFAULT_BUSY_TIMER_PLACE ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}
