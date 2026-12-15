import { useState, useCallback, useEffect, useRef } from "react";
import { AppTooltip } from "@/components/common/AppTooltip";
import { ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { useGraphSettings } from "./stores/graphSettingsStore";
import { useNodeOutlineStore } from "./stores/nodeOutlineStore";
import { useEdgeLineStore } from "./stores/edgeLineStore";
import { loadRuntimeRenderingDefaults } from "./config/renderingDefaults";
import { GraphCanvas } from "./components/graph/GraphCanvas";
import { CodeEditor } from "./components/editor/CodeEditor";
import { InspectorPanel } from "./components/inspector/InspectorPanel";
import { RunPanel } from "./components/inspector/RunPanel";
import { LearnPanel } from "./components/inspector/LearnPanel";
import { useTrialSetRequest } from "./utils/trialSets";
import { ShowGraphPanel } from "./components/inspector/ShowGraphPanel";
import { RunStatePanel } from "./components/inspector/RunStatePanel";
import { TraceControls } from "./components/graph/TraceControls";
import { GraphStylePanel } from "./components/graph/GraphStylePanel";
import { SchedulerPanel } from "./components/scheduler/SchedulerPanel";
import { AssistantPanel } from "./components/assistant/AssistantPanel";
import { useAssistantStore } from "./stores/assistantStore";
import { Toolbar } from "./components/layout/Toolbar";
import { BlankScreen } from "./components/layout/BlankScreen";
import { SplitPane } from "./components/layout/SplitPane";
import { PanelDockGrip } from "./components/layout/PanelDockDrag";
import { BusyIndicator, BusyStatus } from "./components/common/BusyIndicator";
import { NotificationBar } from "./components/common/NotificationBar";
import { StatusBar } from "./components/common/StatusBar";
import { TourBar } from "./components/common/TourBar";
import { OrientationOffer } from "./components/common/OrientationOffer";
import { DiagnosticPanel } from "./components/common/DiagnosticPanel";
import { useFileWatcher } from "./hooks/useFileWatcher";
import { useShowGraphLayout } from "./hooks/useShowGraphLayout";
import { useLayeredLayoutFit } from "./hooks/useLayeredLayoutFit";
import { useFrameFit } from "./hooks/useFrameFit";
import { ExternalChangeModal } from "./components/common/ExternalChangeModal";
import { ChangesSinceSaveDialog } from "./components/common/ChangesSinceSaveDialog";
import { RevertToSaveDialog } from "./components/common/RevertToSaveDialog";
import { RestartPsyNeuViewDialog } from "./components/common/RestartPsyNeuViewDialog";
import { ServerLogDialog } from "./components/common/ServerLogDialog";
import { SaveVersionDialog } from "./components/common/SaveVersionDialog";
import { VersionsPanel } from "./components/common/VersionsPanel";
import { VersionsPrompts } from "./components/common/VersionsPrompts";
import { DiaryPanel } from "./components/common/DiaryPanel";
import { installDiaryDictation } from "./components/common/diaryDictation";
import { HandInDialog } from "./components/common/HandInDialog";
import { StartCourseDialog } from "./components/common/StartCourseDialog";
import { StartDiaryDialog } from "./components/common/StartDiaryDialog";
import { useDiaryStore } from "./stores/diaryStore";
import { installDiaryRecorder } from "./utils/diaryRecorder";
import { AddLearningDialog } from "./components/graph/AddLearningDialog";
import { AddPortDialog } from "./components/graph/AddPortDialog";
import { ControllerDialog } from "./components/common/ControllerDialog";
import { KeyboardShortcutsReference } from "./components/common/KeyboardShortcutsReference";
import { TutorialChoiceDialog } from "./components/common/TutorialChoiceDialog";
import { registerCommand } from "./shortcuts/commands";
import { setPanelVisibleOrExplain } from "./shortcuts/lastPanel";
import { useAppShortcuts } from "./shortcuts/useAppShortcuts";
import { useModelStore } from "./stores/modelStore";
import { useOutOfDate } from "./stores/outOfDateStore";
import { installAutoRerun, useOutOfDateTabs } from "./utils/autoRerun";
import { useNotificationStore } from "./stores/notificationStore";
import { DEFAULT_INNER_SIZES, DEFAULT_OUTER_SIZES, useLayoutStore, type BottomDock } from "./stores/layoutStore";
import { importModelFiles } from "./utils/importModelFiles";
import { installDiagnostics, noteUiFact } from "./utils/diagnostics";
// #111: loading the store puts the remembered text size on <html> at startup.
import "./stores/textSizeStore";
import "./stores/reduceMotionStore";

type BottomTab = "inspector" | "scheduler" | "run" | "learn" | "runstate" | "showgraph" | "style" | "assistant";

export default function App() {
  const [bottomTab, setBottomTab] = useState<BottomTab>("inspector");
  const [dragOver, setDragOver] = useState(false);
  const codeVisible = useLayoutStore((s) => s.codeVisible);
  const graphVisible = useLayoutStore((s) => s.graphVisible);
  const bottomVisible = useLayoutStore((s) => s.bottomVisible);
  const outerSizes = useLayoutStore((s) => s.outerSizes);
  const innerSizes = useLayoutStore((s) => s.innerSizes);
  const setOuterSizes = useLayoutStore((s) => s.setOuterSizes);
  const setInnerSizes = useLayoutStore((s) => s.setInnerSizes);
  // #533: the trace bar's height while it is docked in the bottom panel; the
  // panel grows by it, so its own content keeps the room it had.
  const [traceBarHeight, setTraceBarHeight] = useState(0);
  // #533: the bottom panel can dock on the right instead (Settings ▸
  // Appearance ▸ Panels, or the dock button on its tab bar).
  const bottomDock = useLayoutStore((s) => s.bottomDock);
  const rightSizes = useLayoutStore((s) => s.rightSizes);
  const setRightSizes = useLayoutStore((s) => s.setRightSizes);
  const setBottomDock = useLayoutStore((s) => s.setBottomDock);
  const dockedRight = bottomDock === "right";
  const { pendingChange, acceptPendingChange, dismissPendingChange } = useFileWatcher();
  useShowGraphLayout();
  useLayeredLayoutFit();
  useFrameFit();
  useAppShortcuts();

  // The Assistant tab (#179) exists only while the assistant is on; the
  // backend holds the setting, so ask it once at startup.
  const assistantOn = useAssistantStore((s) => s.available === true && s.settings.enabled);
  const loadAssistant = useAssistantStore((s) => s.load);
  useEffect(() => void loadAssistant(), [loadAssistant]);
  useEffect(() => {
    if (!assistantOn && bottomTab === "assistant") setBottomTab("inspector");
  }, [assistantOn, bottomTab]);

  // #1112: Cmd+I shows the Inspector, the Mac convention for Show Inspector.
  // Registered here because App owns which bottom tab is selected. The bottom
  // panel starts hidden now (#189), so this shows it too.
  useEffect(
    () =>
      registerCommand("inspector.focus", () => {
        useLayoutStore.getState().setPanelVisible("bottom", true);
        setBottomTab("inspector");
      }),
    []
  );

  // #1287: once the app has loaded, `window.__pnvDiagnostics` answers with a
  // snapshot of the page's state and the activity log, for Report a Problem
  // in the Mac app and Settings ▸ About ▸ Download diagnostics in a browser.
  useEffect(() => installDiagnostics(), []);
  // The diary (#616): whether a session is being recorded (it survives a
  // reload, and the pill must show), and the recorder that sends its entries.
  useEffect(() => {
    void useDiaryStore.getState().load();
    return installDiaryRecorder();
  }, []);
  // #617's microphone button, in the diary's note box.
  useEffect(() => installDiaryDictation(), []);
  useEffect(() => noteUiFact({ activeBottomTab: bottomTab }), [bottomTab]);

  // #724: the out-of-date summary needs to know which tab is showing (a view
  // on another tab, or in a folded panel, is hidden) and to open one.
  useEffect(() => useOutOfDate.getState().setShown(bottomTab, bottomVisible), [bottomTab, bottomVisible]);
  useEffect(() => {
    useOutOfDate.getState().setOpenTab((tab) => {
      useLayoutStore.getState().setPanelVisible("bottom", true);
      setBottomTab(tab);
    });
    return () => useOutOfDate.getState().setOpenTab(null);
  }, []);
  useEffect(() => installAutoRerun(), []);
  const outOfDateTabs = useOutOfDateTabs();

  // #673: the Inspector's "Open in the Run tab" shows that tab; the tab
  // itself takes the request and chooses the set.
  const trialSetRequest = useTrialSetRequest((s) => s.request);
  useEffect(() => {
    if (!trialSetRequest) return;
    useLayoutStore.getState().setPanelVisible("bottom", true);
    setBottomTab(trialSetRequest.kind);
  }, [trialSetRequest]);

  const handleFileDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    // Shared with the Open menu's "Import model or project…" (#1068), so the
    // two entry points cannot drift apart.
    await importModelFiles(Array.from(e.dataTransfer.files), "drop");
  }, []);

  // Listen for file drops forwarded from CodeMirror (which intercepts drops)
  // #912: apply an optional runtime rendering-defaults override at startup
  // (/rendering-defaults.json) so the look can be retuned without a rebuild.
  useEffect(() => {
    void loadRuntimeRenderingDefaults().then((o) => {
      const s = useGraphSettings.getState();
      if (typeof o.arrowheadSize === "number") s.setArrowheadSize(o.arrowheadSize);
      if (typeof o.arrowheadPosition === "number") s.setArrowheadPosition(o.arrowheadPosition);
      // The node outline retunes only the default: a width chosen in Settings wins (#42).
      useNodeOutlineStore.getState().setDefault(o.nodeBorderWidth);
      // Likewise the line width between nodes (#107).
      useEdgeLineStore.getState().setDefault(o.arrowLineThickness);
    });
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const files = (e as CustomEvent).detail?.files as File[];
      if (!files?.length) return;
      const fakeEvent = {
        preventDefault: () => {},
        dataTransfer: { files },
      } as unknown as React.DragEvent;
      handleFileDrop(fakeEvent);
    };
    window.addEventListener("psyneuview:file-drop", handler);
    return () => window.removeEventListener("psyneuview:file-drop", handler);
  }, [handleFileDrop]);

  return (
    <ReactFlowProvider>
      {/* #662: the one in-window tooltip, for every control with a data-tip. */}
      <AppTooltip />
      <div
        style={{ height: "100%", display: "flex", flexDirection: "column", position: "relative" }}
        onDragOver={(e) => {
          // Only intercept OS file drags — palette drags use a custom MIME
          // type and have their own drop target on the canvas.
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
      >
        {/* Drop overlay — captures the actual drop event */}
        {dragOver && (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleFileDrop}
            style={{
              position: "absolute",
              inset: 0,
              background: "color-mix(in srgb, var(--pnv-primary) 8%, transparent)",
              border: "3px dashed var(--pnv-primary)",
              borderRadius: 8,
              zIndex: 10000,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div style={{ fontSize: "var(--pnv-fs-18)", fontWeight: 600, color: "var(--pnv-primary)", pointerEvents: "none" }}>
              Drop .py or .pnlproject file to import
            </div>
          </div>
        )}
        <BusyStatus />
        <Toolbar />
        <DiagnosticPanel />
        <NotificationBar />
        <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
          {/* #533: the status strip ("Saving…", "Running…") lies over the top
              of the workspace, where the panels' own headers are, and takes no
              room: as a row it shrank the canvas for the length of every save
              or run, and the graph moved under the person each time. */}
          <StatusBar />
          {/* #215: with every panel hidden (a choice in Settings), the hint
              covers the pane area; the panels below stay mounted. */}
          <BlankScreen />
          {/* #418: the splitters are PanelEdgeHandles: drag the line to resize, click
              its arrow tab (or Enter on the focused line) to collapse or restore.
              A collapsed pane keeps its handle on the edge. Hiding is refused for
              the last visible pane, and the shared notice says why (#213). */}
          <SplitPane
            direction="row"
            testId="split-outer"
            sizes={outerSizes ?? DEFAULT_OUTER_SIZES}
            onSizesChange={setOuterSizes}
            firstVisible={codeVisible}
            secondVisible
            firstMin={200}
            secondMin={300}
            collapsible="first"
            paneId="pnv-pane-code"
            paneName="the code editor"
            onToggle={() => setPanelVisibleOrExplain("code", !codeVisible)}
            handleTestId="code-pane-handle"
            // Its tab hangs off the editor's right edge, centred top to bottom (#530).
            tabTestId="code-pane-toggle"
            first={
              /* Stable handle for the editor pane: the guided walkthroughs point at it (#1310). */
              <div data-testid="code-editor-pane" style={{ height: "100%" }}>
                <CodeEditor />
              </div>
            }
            second={
              <SplitPane
                // #533: docked on the right, the panel sits beside the graph,
                // which keeps the full height; its edge tab moves to the
                // panel's left edge. Each dock keeps its own split. (No key:
                // switching must not remount the graph or the panel's tabs.)
                direction={dockedRight ? "row" : "column"}
                testId="split-inner"
                sizes={dockedRight ? rightSizes : innerSizes ?? DEFAULT_INNER_SIZES}
                onSizesChange={dockedRight ? setRightSizes : setInnerSizes}
                firstVisible={graphVisible}
                secondVisible={bottomVisible}
                firstMin={200}
                secondMin={dockedRight ? 300 : 100}
                collapsible="second"
                paneId="pnv-pane-bottom"
                paneName="the Inspector panel"
                onToggle={() => setPanelVisibleOrExplain("bottom", !bottomVisible)}
                handleTestId="bottom-panel-handle"
                // Its tab hangs off the panel's top edge, centred left to right
                // (its left edge, centred top to bottom, when docked on the
                // right); collapsed, a 16px gutter at the foot (or the right
                // side) holds it (#418, #530, #533).
                collapsedGutter={16}
                // Only at the bottom: on the right the panel has the full height.
                secondExtra={bottomVisible && !dockedRight ? traceBarHeight : 0}
                tabTestId="bottom-panel-collapse"
                first={
                  /* #533: with the bottom panel collapsed, the trace bar is a
                     strip at the graph pane's foot (the canvas ends above it);
                     open, it docks to the top of the panel's frame instead. */
                  <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
                    <div style={{ flex: 1, minHeight: 0 }}>
                      <GraphCanvas />
                    </div>
                    {!bottomVisible && <TraceControls dock="canvas" />}
                  </div>
                }
                second={
                        <div
                          style={{
                            height: "100%",
                            display: "flex",
                            flexDirection: "column",
                          }}
                        >
                          {/* #533: the trace bar, docked to the top of the
                              panel's frame, under its edge tab. */}
                          {bottomVisible && <TraceControls dock="panel" onHeight={setTraceBarHeight} />}
                          {/* Tab bar */}
                          <div
                            data-pnv-where="Bottom tabs"
                            style={{
                              display: "flex",
                              // Docked on the right the panel is narrower: the tabs wrap.
                              flexWrap: "wrap",
                              alignItems: "center",
                              borderBottom: "1px solid var(--pnv-border-faint)",
                              background: "var(--pnv-surface-muted)",
                            }}
                          >
                            <TabButton
                              label="Inspector"
                              active={bottomTab === "inspector"}
                              onClick={() => setBottomTab("inspector")}
                            />
                            {/* Composition-wide scheduler workspace (#380): mode,
                                derived execution order, condition roster, termination. */}
                            <TabButton
                              label="Scheduler"
                              active={bottomTab === "scheduler"}
                              onClick={() => setBottomTab("scheduler")}
                            />
                            <TabButton
                              label="Run"
                              active={bottomTab === "run"}
                              outOfDate={outOfDateTabs.has("run")}
                              onClick={() => setBottomTab("run")}
                            />
                            {/* Async training jobs (#534/#536): kept as its own tab
                                until the Run|Learn mode merge into RunPanel (#534
                                follow-up) can land without colliding with in-flight
                                RunPanel work. */}
                            <TabButton
                              label="Learn"
                              active={bottomTab === "learn"}
                              outOfDate={outOfDateTabs.has("learn")}
                              onClick={() => setBottomTab("learn")}
                            />
                            {/* Run State tab — the unified "what's happening at
                                the active step" view (#355). Picks up traceStep
                                + snapshot data + per-node values so the user has
                                one place to look during stepping. */}
                            <TabButton
                              label="Run State"
                              active={bottomTab === "runstate"}
                              outOfDate={outOfDateTabs.has("runstate")}
                              onClick={() => setBottomTab("runstate")}
                            />
                            {/* TODO: show_graph tab is slated for future deprecation.
                                Keeping for now as a comparison view against the main graph. */}
                            <TabButton
                              label="show_graph"
                              active={bottomTab === "showgraph"}
                              outOfDate={outOfDateTabs.has("showgraph")}
                              onClick={() => setBottomTab("showgraph")}
                            />
                            <TabButton
                              label="Style"
                              active={bottomTab === "style"}
                              onClick={() => setBottomTab("style")}
                            />
                            {/* The AI assistant (#179): only while it is turned on in Settings. */}
                            {assistantOn && (
                              <TabButton
                                label="Assistant"
                                active={bottomTab === "assistant"}
                                onClick={() => setBottomTab("assistant")}
                              />
                            )}
                            {/* #533: the empty part of the tab bar is a grip: drag it to
                                the right or bottom edge to dock the panel there. */}
                            <PanelDockGrip dock={bottomDock} onDock={setBottomDock} areaTestId="split-inner" />
                            <PanelDockButton dock={bottomDock} onDock={setBottomDock} />
                          </div>
                          {/* Tab content — both panels stay mounted to preserve state */}
                          <div style={{ flex: 1, overflow: "auto", position: "relative" }}>
                            <div data-testid="panel-inspector" style={{ display: bottomTab === "inspector" ? "block" : "none", height: "100%" }}>
                              <InspectorPanel />
                            </div>
                            <div data-testid="panel-scheduler" style={{ display: bottomTab === "scheduler" ? "block" : "none", height: "100%" }}>
                              <SchedulerPanel />
                            </div>
                            <div data-testid="panel-run" style={{ display: bottomTab === "run" ? "block" : "none", height: "100%" }}>
                              <RunPanel />
                            </div>
                            <div data-testid="panel-learn" style={{ display: bottomTab === "learn" ? "block" : "none", height: "100%" }}>
                              <LearnPanel />
                            </div>
                            <div data-testid="panel-run-state" style={{ display: bottomTab === "runstate" ? "block" : "none", height: "100%" }}>
                              <RunStatePanel />
                            </div>
                            <div style={{ display: bottomTab === "showgraph" ? "block" : "none", height: "100%" }}>
                              <ShowGraphPanel active={bottomTab === "showgraph"} />
                            </div>
                            <div style={{ display: bottomTab === "style" ? "block" : "none", height: "100%" }}>
                              <GraphStylePanel />
                            </div>
                            {assistantOn && (
                              <div data-testid="panel-assistant" style={{ display: bottomTab === "assistant" ? "block" : "none", height: "100%" }}>
                                <AssistantPanel />
                              </div>
                            )}
                          </div>
                        </div>
                }
              />
            }
          />
          {/* #220: the one wheel, centred over the whole workspace. */}
          <BusyIndicator />
        </div>

        {/* What the unsaved changes are, against the file on disk (#1348). */}
        <ChangesSinceSaveDialog />
        <RevertToSaveDialog />
        {/* Help ▸ Restart PsyNeuView's question, and a browser's View Logs (#729). */}
        <RestartPsyNeuViewDialog />
        <ServerLogDialog />
        {/* Checkpoints (#722): File ▸ Versions…, Save a version…, and the two questions. */}
        <VersionsPanel />
        <SaveVersionDialog />
        <VersionsPrompts />
        {/* The diary (#616): File ▸ Start diary session…, File ▸ Diary… */}
        <StartDiaryDialog />
        {/* Course sessions (#741): File ▸ Start course session…, Review and hand in… */}
        <StartCourseDialog />
        <HandInDialog />
        <DiaryPanel />
        <AddLearningDialog />
        <AddPortDialog />
        <ControllerDialog />
        <TutorialChoiceDialog />
        {/* Help ▸ Keyboard Shortcuts, ⌘/ and "?" (#292). After Settings in the
            page, so opened from Settings it draws on top. */}
        <KeyboardShortcutsReference />
        {/* The file changed underneath unsaved edits — ask, never guess (#926). */}
        {pendingChange && (
          <ExternalChangeModal
            filePath={pendingChange.filePath}
            onLoadFromDisk={acceptPendingChange}
            onKeepMyEdits={dismissPendingChange}
          />
        )}
        {/* Reserved region for a running walkthrough (#1181): a real row,
            so the app shrinks to make space instead of being covered. Renders
            nothing when no walkthrough is running. */}
        <TourBar />
        {/* The one-time offer of the orientation walkthroughs (#1310). */}
        <OrientationOffer />
      </div>
    </ReactFlowProvider>
  );
}

/**
 * The panel's dock button (#533): moves the panel to the other dock, Bottom
 * or Right. A shortcut to Settings ▸ Appearance ▸ Panels ▸ Inspector panel
 * position, the same setting. Its picture is the window with the panel where
 * the press will put it.
 */
function PanelDockButton({ dock, onDock }: { dock: BottomDock; onDock: (d: BottomDock) => void }) {
  const to: BottomDock = dock === "right" ? "bottom" : "right";
  const label = to === "right" ? "Dock this panel on the right" : "Dock this panel at the bottom";
  return (
    <button
      data-testid="bottom-panel-dock"
      data-dock={dock}
      onClick={() => onDock(to)}
      data-tip={`${label} (Settings ▸ Appearance ▸ Panels)`}
      aria-label={label}
      style={{
        marginRight: 6,
        padding: "3px 6px",
        display: "inline-flex",
        alignItems: "center",
        background: "none",
        border: "1px solid transparent",
        borderRadius: 4,
        color: "var(--pnv-text-muted)",
        cursor: "pointer",
      }}
    >
      <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
        <rect x="0.5" y="0.5" width="15" height="11" rx="1.5" fill="none" stroke="currentColor" />
        {to === "right" ? (
          <rect x="10" y="1" width="5" height="10" fill="currentColor" opacity="0.55" />
        ) : (
          <rect x="1" y="7" width="14" height="4" fill="currentColor" opacity="0.55" />
        )}
      </svg>
    </button>
  );
}

function TabButton({
  label,
  active,
  onClick,
  outOfDate = false,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  /** #724: something on this tab is out of date: a small dot, no movement. */
  outOfDate?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      // A description, not the name: the tab is still called "Run".
      aria-description={outOfDate ? "Out of date" : undefined}
      data-out-of-date={outOfDate ? "true" : undefined}
      data-tip={outOfDate ? `${label}: out of date. The status bar lists what changed.` : undefined}
      // Stable handle for the tabs: "Run State" -> tab-run-state. Tests and
      // guided walkthroughs both need to point at a tab without matching on
      // its visible label, which is free to be reworded.
      data-testid={`tab-${label.toLowerCase().replace(/\s+/g, "-")}`}
      style={{
        padding: "6px 16px",
        fontSize: "var(--pnv-fs-12)",
        fontWeight: active ? 600 : 400,
        color: active ? "var(--pnv-primary-text)" : "var(--pnv-text-muted)",
        background: "none",
        border: "none",
        borderBottom: active ? "2px solid var(--pnv-primary)" : "2px solid transparent",
        cursor: "pointer",
        // Room for the dot is kept always, so a dot coming or going moves nothing.
        position: "relative",
      }}
    >
      {label}
      <span
        aria-hidden
        data-testid={outOfDate ? `tab-${label.toLowerCase().replace(/\s+/g, "-")}-out-of-date` : undefined}
        style={{
          position: "absolute",
          top: 5,
          right: 6,
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: outOfDate ? "var(--pnv-warning)" : "transparent",
        }}
      />
    </button>
  );
}
