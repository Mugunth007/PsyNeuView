/**
 * Property inspector panel.
 * Shows editable properties for the currently selected node.
 * Edits are sent to the backend, which updates the .py file and re-introspects.
 */

import { ControllerSection } from "./ControllerSection";
import { canvasComposition } from "@/utils/controllerActions";
import { TrialSetsCard } from "./TrialSetsCard";
import { DisclosureDetails } from "@/components/common/Disclosure";
import { useCallback, useState, useEffect, useRef } from "react";
import { useModelStore } from "@/stores/modelStore";
import type { MechanismData, ParamMeta } from "@/stores/modelStore";
import { useRunResults, type RunResults } from "@/stores/runResultsStore";
import { OutOfDateNote } from "@/components/common/OutOfDateNote";
import { outOfDateText } from "@/stores/computedFrom";
import { STALE_STYLE } from "@/stores/runStaleness";
import { useNotificationStore } from "@/stores/notificationStore";
import { useStatusStore } from "@/stores/statusStore";
import { useLoadTimingStore } from "@/stores/loadTimingStore";
import { useUIStore } from "@/stores/uiStore";
import { useTextScale } from "@/stores/textSizeStore";
import { editModel } from "@/utils/modelEdit";
import { findInSchedule, findSchedule } from "@/utils/schedule";
import { NodeSchedule } from "./scheduling/NodeSchedule";
import { OrderingArrow } from "./scheduling/OrderingArrow";
import { ScheduleOverview } from "./scheduling/ScheduleOverview";
import { useScrollToSchedule } from "./scheduling/useScrollToSchedule";
import { renameProjection, renameNode, setNodeSize } from "@/utils/nodeActions";
import { nodeNameProblem, sizeProblem, sizeText } from "@/utils/nodeNameSize";
import { formatTraceValue } from "@/utils/traceValues";
import {
  resolveOutputLabels,
  resolveInputLabels,
  labeledValueLines,
  expandMultiPort,
  formatLabeledValue,
  resolvePortDisplayName,
  type ModelLabels,
} from "@/utils/labels";
import { getEnumChoices, matchEnumChoice } from "@/constants/paramEnums";
import type { EnumChoiceSet } from "@/constants/paramEnums";
import { edgeOrigin, nodeOrigin, originHint, originLabel, type LayoutOrigin } from "@/utils/layoutOrigin";
import { useEdgeAttach } from "@/stores/edgeAttachStore";
import { Button } from "@/components/common/Button";
import { LearningSection } from "./LearningSection";
import { compositionOf } from "@/utils/learningPathway";
import { declaredKind, removePort, useAddPortDialog, useDeclaredPorts, type AddPortKind } from "@/utils/addPort";
import { LabelsDictsSection } from "./LabelsDictsSection";
import type { EditGroup, LabelKind } from "@/utils/labelEdits";
import { logSeries } from "@/utils/logSeries";

/**
 * Scroll the code editor to the line where a parameter is defined.
 */
/** Find the line number for a param and set both scroll target and active highlight. */
function scrollToParam(varName: string, paramName: string, context: string) {
  const { source, lineMap, setCursorTargetLine, setActiveParamLine } = useModelStore.getState();
  const declLine = lineMap[varName];
  if (!declLine) return;

  const lines = source.split("\n");
  const startIdx = declLine - 1;
  const paramPattern = new RegExp(`\\b${paramName}\\s*=`);
  const funcPattern = /function\s*=\s*pnl\.\w+\(/;

  const goToLine = (line: number) => {
    setCursorTargetLine(line);
    setActiveParamLine(line);
  };

  if (context === "function") {
    let funcLine = -1;
    for (let i = startIdx; i < Math.min(startIdx + 20, lines.length); i++) {
      if (funcPattern.test(lines[i])) { funcLine = i; break; }
    }
    if (funcLine >= 0) {
      for (let i = funcLine; i < Math.min(funcLine + 10, lines.length); i++) {
        if (paramPattern.test(lines[i])) { goToLine(i + 1); return; }
      }
      goToLine(funcLine + 1);
      return;
    }
  }

  for (let i = startIdx; i < Math.min(startIdx + 30, lines.length); i++) {
    if (paramPattern.test(lines[i])) { goToLine(i + 1); return; }
  }
  goToLine(declLine);
}

/** Clear the param-level highlight in the code editor. */
/**
 * A projection's function parameters, less the ones the projection itself
 * shows (#570). A MappingProjection's `matrix` is its MatrixTransform's
 * `matrix`: shown twice, the function's box couldn't be edited (the code
 * declares it on the projection) and went stale after the other was edited.
 */
export function functionParamsWithoutProjections(
  functionParams: Record<string, unknown> | undefined,
  projectionParams: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const own = projectionParams ?? {};
  return Object.fromEntries(Object.entries(functionParams ?? {}).filter(([key]) => !(key in own)));
}

function clearParamHighlight() {
  useModelStore.getState().setActiveParamLine(null);
}

/** Type guard: is this a rich ParamMeta object? */
function isParamMeta(val: unknown): val is ParamMeta {
  return val !== null && typeof val === "object" && "value" in (val as any) && "editable" in (val as any);
}

/**
 * Optimistic source update: apply the param change to the source string
 * in the frontend immediately, without waiting for the backend.
 * Returns the updated source, or null if we can't compute it.
 */
export function applyOptimisticUpdate(
  source: string,
  varName: string,
  paramName: string,
  newValue: string,
  context: string,
  isDefault: boolean,
): string | null {
  const lines = source.split("\n");
  // Find the variable declaration
  let declStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (new RegExp(`^${varName}\\s*=\\s*pnl\\.\\w+\\(`).test(lines[i])) {
      declStart = i;
      break;
    }
  }
  if (declStart < 0) return null;

  // Where the declaration ends: its parentheses balance (code only, not a
  // comment). Every search below stays inside it. Searching on past it, a
  // function parameter for `output = …(function=pnl.Logistic)` — the class
  // with no call — found the next mechanism's `function=pnl.Logistic(` and
  // gave WORD HIDDEN OUTPUT's gain (#9).
  let declEnd = declStart;
  for (let i = declStart, depth = 0; i < lines.length; i++) {
    const code = lines[i].replace(/#.*$/, "");
    for (const ch of code) depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
    declEnd = i;
    if (depth <= 0) break;
  }
  const lastLine = declEnd + 1;

  // For function context, find the function=pnl.XXX(...) line. A bare
  // `function=pnl.Logistic` has nothing to insert into: the backend handles it.
  const searchStart = context === "function"
    ? lines.findIndex((l, i) => i >= declStart && i < lastLine && /function\s*=\s*pnl\.\w+\(/.test(l))
    : declStart;
  if (searchStart < 0) return null;

  const paramPattern = new RegExp(`(\\b${paramName}\\s*=\\s*)`);

  if (isDefault) {
    // Remove the param — find and delete it
    for (let i = searchStart; i < lastLine; i++) {
      if (paramPattern.test(lines[i])) {
        // Simple removal: delete the line or the param from the line
        const line = lines[i];
        // If param is the only thing on this line (indented), remove the whole line
        const stripped = line.trim();
        if (stripped.startsWith(paramName + "=") || stripped.startsWith(paramName + " =")) {
          // Remove this line and any trailing comma from previous line
          lines.splice(i, 1);
          if (i > 0) {
            lines[i - 1] = lines[i - 1].replace(/,\s*$/, "");
          }
          return lines.join("\n");
        }
        // Param is inline — remove it with surrounding comma
        const replaced = line
          .replace(new RegExp(`,\\s*${paramName}\\s*=\\s*[^,)]+`), "")
          .replace(new RegExp(`${paramName}\\s*=\\s*[^,)]+,?\\s*`), "");
        lines[i] = replaced;
        return lines.join("\n");
      }
    }
    return null;
  }

  // Replace existing param value
  for (let i = searchStart; i < lastLine; i++) {
    if (paramPattern.test(lines[i])) {
      // A list, tuple or dict value (a projection's matrix) can hold commas
      // and run over several lines, which the one-line replace below can't
      // see the end of: it replaced `[[1` and left `, 4], [2, 5]]` behind,
      // and the buffer flush saved that broken file before the backend's
      // edit ran (#45). Leave those to the backend, which tracks brackets.
      const after = lines[i].slice(lines[i].search(paramPattern)).replace(paramPattern, "");
      if (/^[[({]/.test(after.trimStart()) || /^[[({]/.test(newValue.trimStart())) return null;
      lines[i] = lines[i].replace(
        new RegExp(`(\\b${paramName}\\s*=\\s*)[^,)\\n]+`),
        `$1${newValue}`
      );
      return lines.join("\n");
    }
  }

  // Param not in source yet — insert it
  if (context === "function") {
    // Insert into the function call: pnl.XXX(existing) → pnl.XXX(existing, param=val),
    // before the call's own closing paren — not the line's last one, which on
    // a one-line declaration is the mechanism's: `Logistic(bias=-4), gain=2)`
    // made gain the mechanism's argument. A call that runs on past this line
    // is left to the backend.
    const line = lines[searchStart];
    const call = /function\s*=\s*pnl\.\w+\(/.exec(line);
    if (call) {
      let depth = 1;
      let j = call.index + call[0].length;
      for (; j < line.length && depth > 0; j++) depth += line[j] === "(" ? 1 : line[j] === ")" ? -1 : 0;
      if (depth === 0) {
        const closingIdx = j - 1;
        const before = line.substring(0, closingIdx);
        const separator = before.trim().endsWith("(") ? "" : ", ";
        lines[searchStart] = before + separator + paramName + "=" + newValue + line.substring(closingIdx);
        return lines.join("\n");
      }
    }
  }

  return null; // couldn't compute — fall back to backend
}

type PortKind = "input" | "output";

// ─── Main Component ──────────────────────────────────────────────

export function InspectorPanel() {
  const selectedNodeId = useModelStore((s) => s.selectedNodeId);
  // #1163: what the sidecar holds, so the panel can say whether this node's
  // position is recorded or computed.
  const lastLayoutPositions = useModelStore((s) => s.lastLayoutPositions);
  // #1163: which edges the user shaped, as opposed to merely grabbed.
  const shapedEdges = useEdgeAttach((s) => s.shaped);
  const selectedEdgeId = useModelStore((s) => s.selectedEdgeId);
  const loadTiming = useLoadTimingStore((s) => s.last);
  const nodes = useModelStore((s) => s.nodes);
  const edges = useModelStore((s) => s.edges);
  // Inline node rename in the header (#612).
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  // Leaving a node cancels an in-progress rename.
  useEffect(() => {
    setEditingName(false);
    setRenameError(null);
  }, [selectedNodeId]);
  // #336 gap 2: when a trace is active, the Mechanism Inspector renders
  // a "Value at this step" section for the selected node — so a user
  // who clicked into a node for its config also sees its dynamic state
  // without leaving the tab.
  const traceStep = useModelStore((s) => s.traceStep);
  const traceStepValues = useModelStore((s) => s.traceStepValues);
  const modelLabels = useModelStore((s) => s.modelLabels);
  const filePath = useModelStore((s) => s.filePath);
  // #656: which ports the code writes, so × is offered for exactly those.
  const modelSource = useModelStore((s) => s.source);
  const declaredPorts = useDeclaredPorts((s) => s.ports);
  useEffect(() => {
    if (modelSource) void useDeclaredPorts.getState().refresh(modelSource);
  }, [modelSource]);
  const addNotification = useNotificationStore((s) => s.addNotification);
  // #111: the app's text size multiplies the Inspector's own A− A+ scale.
  const fontScale = useUIStore((s) => s.inspectorFontScale) * useTextScale();
  const zoomIn = useUIStore((s) => s.zoomIn);
  const zoomOut = useUIStore((s) => s.zoomOut);

  const s = (base: number) => Math.round(base * fontScale);

  const handleParamChange = useCallback(
    async (
      varName: string,
      paramName: string,
      newValue: string,
      context: string | "projection" | "projection_function",
      defaultValue?: unknown,
    ) => {
      if (!filePath) return;

      // Numeric-aware default comparison: "0" matches "0.0", "1" matches "1.0", etc.
      const isDefault = (() => {
        if (defaultValue === null || defaultValue === undefined) return false;
        const defaultStr = typeof defaultValue === "object" ? JSON.stringify(defaultValue) : String(defaultValue);
        if (newValue === defaultStr) return true;
        // Try numeric comparison
        const numNew = Number(newValue);
        const numDef = Number(defaultStr);
        if (!isNaN(numNew) && !isNaN(numDef)) return numNew === numDef;
        return false;
      })();

      // Which function class this mechanism uses, for the case where the
      // declaration has no `function=` yet (#1200): a palette-added mechanism is
      // bare, while the Inspector still shows its inherited parameters. Read
      // from the model rather than threaded through every caller, since the
      // node already carries it.
      const owner = useModelStore
        .getState()
        .nodes.find((n) => (n.data as { varName?: string } | undefined)?.varName === varName);
      const functionClass = (owner?.data as { function?: { type?: string } | null } | undefined)?.function?.type;

      const edit = await editModel(
        "/api/model/update-param",
        {
          var_name: varName,
          param_name: paramName,
          new_value: newValue,
          context,
          is_default: isDefault,
          skip_introspect: false,
          function_class: context === "function" ? functionClass : undefined,
        },
        {
          step: `Modified ${paramName} in ${varName}`,
          // The same value set again while one is waiting: only the newest is written.
          replaces: `${varName}.${context}.${paramName}`,
          // Shown in the code editor at once; the reply's code takes its place.
          meanwhile: (source) => {
            const optimistic = applyOptimisticUpdate(source, varName, paramName, newValue, context, isDefault);
            if (optimistic && !isDefault) setTimeout(() => scrollToParam(varName, paramName, context), 10);
            return optimistic;
          },
        },
      );
      if (!edit.ok && !edit.replaced) addNotification("error", `Parameter update failed: ${edit.reason}`);
    },
    [filePath, addNotification]
  );

  const handleFunctionTypeChange = useCallback(
    async (varName: string, newFunctionClass: string) => {
      if (!filePath) return;

      const edit = await editModel(
        "/api/model/update-function-type",
        { var_name: varName, new_function_class: newFunctionClass },
        { step: `Changed function of ${varName} to ${newFunctionClass}`, replaces: `${varName}.function` },
      );
      if (!edit.ok && !edit.replaced) addNotification("error", `Function change failed: ${edit.reason}`);
    },
    [filePath, addNotification]
  );

  const handlePortRename = useCallback(
    async (varName: string, portKind: PortKind, currentNames: string[], oldName: string, newName: string) => {
      const step = `Renamed ${portKind} port ${oldName} → ${newName} on ${varName}`;
      const edit = await editModel(
        "/api/model/rename-port",
        { var_name: varName, port_kind: portKind, current_names: currentNames, old_name: oldName, new_name: newName },
        { step },
      );
      if (!edit.ok) addNotification("error", `${step} failed: ${edit.reason}`);
    },
    [addNotification]
  );

  // Rename a node's display name (#612). Renames the PNL `name=`; collisions
  // against existing node names come back as a 400 shown inline in the header.
  const handleNodeRename = useCallback(
    async (varName: string, currentName: string, newName: string) => {
      if (!newName.trim() || newName.trim() === currentName) {
        setEditingName(false);
        return;
      }
      const err = await renameNode(varName, currentName, newName, { renameVariable: varName === currentName });
      if (err) {
        setRenameError(err);
      } else {
        setEditingName(false);
        setRenameError(null);
      }
    },
    [],
  );

  // #459, step 4: one label edit, one Undo step.
  const handleLabelsEdit = useCallback(
    async (varName: string, kind: LabelKind, groups: EditGroup[], description: string, portNames: string[]) => {
      if (!filePath) return "No model is open.";
      // #459, step 4: the whole new set for the kind is sent; the backend keeps
      // the form the user wrote and refuses an edit after which the model
      // wouldn't build.
      const edit = await editModel(
        "/api/model/update-labels",
        { var_name: varName, kind, groups, port_names: portNames },
        { step: description },
      );
      if (!edit.ok) {
        addNotification("error", `${description} failed: ${edit.reason}`);
        return edit.reason;
      }
      if (edit.reply.note) addNotification("info", edit.reply.note, 8000);
      return null;
    },
    [filePath, addNotification]
  );

  // #404: persist a port display-name override into the sidecar
  // `<model>.elements.yaml` (or an older `.labels.yaml`). Sidecar-only — never touches model.py. Empty
  // `newLabel` clears the override (removes the field, and the row from
  // the YAML if nothing else remains).
  const setModelLabels = useModelStore((s) => s.setModelLabels);
  // #409: scroll-intent setter — Inspector tells the editor to jump
  // to the line for a port we just edited.
  const setYamlScrollIntent = useModelStore((s) => s.setYamlScrollIntent);
  const handlePortDisplayName = useCallback(
    async (varName: string, portKind: PortKind, portName: string, newLabel: string) => {
      if (!filePath) return;
      const current = useModelStore.getState().modelLabels ?? {};
      // Deep-ish copy so we don't mutate the store directly before the
      // network round-trip confirms the new state.
      const next: Record<string, any> = JSON.parse(JSON.stringify(current));
      const portsKey = portKind === "input" ? "input_ports" : "output_ports";
      next[varName] = next[varName] ?? {};
      next[varName][portsKey] = next[varName][portsKey] ?? {};
      const trimmed = newLabel.trim();
      if (trimmed) {
        next[varName][portsKey][portName] = next[varName][portsKey][portName] ?? {};
        next[varName][portsKey][portName].display_name = trimmed;
      } else {
        // Remove just the display_name; preserve any element_names that
        // were set alongside it.
        if (next[varName][portsKey][portName]) {
          delete next[varName][portsKey][portName].display_name;
          if (Object.keys(next[varName][portsKey][portName]).length === 0) {
            delete next[varName][portsKey][portName];
          }
          if (Object.keys(next[varName][portsKey]).length === 0) {
            delete next[varName][portsKey];
          }
          if (Object.keys(next[varName]).length === 0) {
            delete next[varName];
          }
        }
      }
      try {
        const resp = await fetch("/api/model/save-labels", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file_path: filePath, labels: next }),
        });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          addNotification(
            "error",
            `Failed to save display name: ${err.detail ?? resp.statusText}`,
          );
          return;
        }
        const data = await resp.json();
        setModelLabels(data.labels ?? null);
        // #409: if the user is viewing the element-names file in the code editor,
        // scroll + flash the line that was just edited. The editor
        // refetches the file when modelLabels changes, so the intent
        // resolves AFTER the new content lands. ts forces useEffect
        // re-firing when the same (node, port) is edited twice in a row.
        setYamlScrollIntent({ node: varName, port: portName, kind: portKind, ts: Date.now() });
      } catch (e: any) {
        addNotification("error", `Failed to save display name: ${e.message}`);
      }
    },
    [filePath, setModelLabels, setYamlScrollIntent, addNotification],
  );

  const schedules = useModelStore((s) => s.schedules);
  const setSelectedNodeId = useModelStore((s) => s.setSelectedNodeId);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId);

  useScrollToSchedule();

  if (!selectedNode && !selectedEdge) {
    // With nothing selected: the model, and the schedule of the composition
    // shown (#770, which replaced the Scheduler tab).
    const diagnostics = useModelStore.getState().diagnostics;
    const compNames = useModelStore.getState().compositionNames;
    const activeComp = useModelStore.getState().activeComposition;
    const shown = activeComp || compNames[0];
    const schedule = schedules.find((x) => x.varName === shown) ?? schedules.find((x) => x.name === shown) ?? schedules[0];
    if (diagnostics && filePath) {
        return (
          <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
              <span style={{ fontSize: s(17), fontWeight: 600 }}>
                {activeComp || compNames[0] || "Model Overview"}
              </span>
              {diagnostics.pnlVersion && (
                <span style={{ fontSize: s(11), color: "var(--pnv-text-faint)" }}>PsyNeuLink {diagnostics.pnlVersion}</span>
              )}
              <span style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
                <Button kind="small" onClick={zoomOut} data-tip="Decrease font size">A-</Button>
                <Button kind="small" onClick={zoomIn} data-tip="Increase font size">A+</Button>
              </span>
            </div>
            <div style={{ fontSize: s(12), color: "var(--pnv-text-secondary)", lineHeight: 2 }}>
              <div><strong>Compositions:</strong> {diagnostics.compositionCount}</div>
              <div><strong>Mechanisms:</strong> {diagnostics.mechanismCount}</div>
              <div><strong>Projections:</strong> {diagnostics.projectionCount}</div>
              <div><strong>Edges:</strong> {edges.length}</div>
              {diagnostics.editableVars?.length > 0 && (
                <div><strong>Editable:</strong> {diagnostics.editableVars.length} variables</div>
              )}
              {diagnostics.readOnlyVars?.length > 0 && (
                <div style={{ color: "var(--pnv-warning)" }}><strong>View-only:</strong> {diagnostics.readOnlyVars.length} variables</div>
              )}
              {diagnostics.importStyle && (
                <div><strong>Import style:</strong> {diagnostics.importStyle}</div>
              )}
              {diagnostics.isStandardized !== undefined && (
                <div><strong>Format:</strong> {diagnostics.isStandardized ? "Standard format" : "Python script"}</div>
              )}
            </div>
            {schedule && <ScheduleOverview schedule={schedule} fontPx={s} />}
            {/* #658: the shown composition's controller, or a way to add one */}
            <div style={{ marginTop: 10 }}>
              <ControllerSection composition={canvasComposition()} fontPx={s} />
            </div>
            {diagnostics.lineage && (
              <div style={{ marginTop: 10, fontSize: s(11), color: "var(--pnv-text-faint)", borderTop: "1px solid var(--pnv-border-faint)", paddingTop: 8 }}>
                <div style={{ fontWeight: 600, color: "var(--pnv-text-hint)", marginBottom: 4 }} data-tip="Which upstream source this model was vendored from — the exact code being run">
                  Lineage
                </div>
                {diagnostics.lineage.repo && (
                  <div>Vendored from <strong>{diagnostics.lineage.repo}</strong></div>
                )}
                {diagnostics.lineage.sourcePath && (
                  <div>
                    {diagnostics.lineage.url ? (
                      <a
                        href={diagnostics.lineage.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--pnv-primary)", wordBreak: "break-all" }}
                        data-tip="Open the exact upstream source at this commit on GitHub"
                      >
                        {diagnostics.lineage.sourcePath}
                      </a>
                    ) : (
                      <span style={{ wordBreak: "break-all" }}>{diagnostics.lineage.sourcePath}</span>
                    )}
                    {diagnostics.lineage.commit && (
                      <span data-tip={diagnostics.lineage.commitTag || undefined}>
                        {" @ "}{diagnostics.lineage.commit.slice(0, 10)}
                      </span>
                    )}
                  </div>
                )}
                {diagnostics.lineage.vendoredDate && (
                  <div>Vendored {diagnostics.lineage.vendoredDate}</div>
                )}
              </div>
            )}
            {diagnostics.complexity && (
              <div style={{ marginTop: 10, fontSize: s(11), color: "var(--pnv-text-faint)", borderTop: "1px solid var(--pnv-border-faint)", paddingTop: 8 }}>
                <div style={{ fontWeight: 600, color: "var(--pnv-text-hint)", marginBottom: 4 }}>Complexity</div>
                <div>Parameters: {diagnostics.complexity.totalParams}</div>
                <div>Max fan-in: {diagnostics.complexity.maxFanIn} | fan-out: {diagnostics.complexity.maxFanOut}</div>
                {diagnostics.complexity.nestingDepth > 0 && (
                  <div>Nesting depth: {diagnostics.complexity.nestingDepth}</div>
                )}
                {loadTiming && (
                  <div style={{ fontVariantNumeric: "tabular-nums" }}>
                    Load time: {(loadTiming.total / 1000).toFixed(loadTiming.total < 10000 ? 1 : 0)}s
                  </div>
                )}
              </div>
            )}
            {/* #657: the composition's learning, and Add learning… */}
            <div style={{ marginTop: 12 }}>
              <LearningSection composition={activeComp || compNames[0] || null} scale={s} />
            </div>
            <div style={{ marginTop: 12, fontSize: s(11), color: "var(--pnv-text-faint)" }}>
              Select a node or connection to inspect its properties.
            </div>
          </div>
        );
      }
    return (
      <div style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize: s(13) }}>
        Select a node or connection to inspect its properties.
      </div>
    );
  }

  // Shared header with font scale controls
  const renderHeader = (
    label: string,
    type: string,
    line?: number,
    onRename?: (newName: string) => void,
    // #699: what's wrong with the name typed so far, shown as it is typed.
    validate?: (newName: string) => string | null,
  ) => {
    const problem = onRename && editingName && validate ? validate(nameInput) : null;
    return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
        {onRename && editingName ? (
          <input
            autoFocus
            data-testid="inspector-name-input"
            value={nameInput}
            aria-invalid={!!problem}
            onChange={(e) => {
              setNameInput(e.target.value);
              setRenameError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (!problem) onRename(nameInput);
              } else if (e.key === "Escape") {
                setEditingName(false);
                setRenameError(null);
              }
            }}
            onBlur={() => {
              if (problem) setEditingName(false);
              else onRename(nameInput);
            }}
            style={{
              fontSize: s(17), fontWeight: 600, fontFamily: "inherit",
              padding: "0 2px", borderRadius: 3, minWidth: 80,
              border: `1px solid ${problem ? "var(--pnv-danger)" : "var(--pnv-primary)"}`,
            }}
          />
        ) : onRename ? (
          // #699: the name is a field, and looks like one: a click (or the
          // double-click #612 used) edits it.
          <button
            type="button"
            data-testid="inspector-name"
            className="pnv-inspector-name"
            style={{
              fontSize: s(17), fontWeight: 600, fontFamily: "inherit", color: "inherit",
              padding: "0 2px", borderRadius: 3, border: "1px solid var(--pnv-border-light)",
              background: "transparent", cursor: "text", textAlign: "left",
            }}
            data-tip="Click to rename"
            onClick={() => {
              setNameInput(label);
              setRenameError(null);
              setEditingName(true);
            }}
          >
            {label}
          </button>
        ) : (
          <span style={{ fontSize: s(17), fontWeight: 600, cursor: "default" }}>{label}</span>
        )}
        <span style={{ fontSize: s(12), color: "var(--pnv-text-hint)" }}>{type}</span>
        {line && (
          <span style={{ fontSize: s(11), color: "var(--pnv-text-faint)" }}>line {line}</span>
        )}
        {/* #1163: which parts of the layout are yours and which adapt. */}
        {selectedNode && (
          <LayoutOriginChip
            origin={nodeOrigin(selectedNode, lastLayoutPositions)}
            kind="node"
            scale={s}
          />
        )}
        <span style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
          <Button kind="small" onClick={zoomOut} data-tip="Decrease font size">A-</Button>
          <Button kind="small" onClick={zoomIn} data-tip="Increase font size">A+</Button>
        </span>
      </div>

      {onRename && (problem || renameError) && (
        <div data-testid="inspector-name-error" style={{ color: "var(--pnv-danger)", fontSize: s(11), marginTop: -6, marginBottom: 8 }}>
          {problem || renameError}
        </div>
      )}

      {/* Legend. #109: shown only while a row on screen is customized (its
          purple bar is what the legend explains); index.css shows it when
          the Inspector holds a row with data-pnv-customized. */}
      <div className="pnv-inspector-legend" data-testid="inspector-legend" style={{ gap: 12, marginBottom: 10, fontSize: s(11), color: "var(--pnv-text-faint)" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ display: "inline-block", width: 10, height: 10, borderLeft: "3px solid var(--pnv-customized)", background: "var(--pnv-customized-tint)", borderRadius: 1 }} />
          customized
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ display: "inline-block", width: 10, height: 10, background: "var(--pnv-surface-muted)", border: "1px solid var(--pnv-border-light)", borderRadius: 1 }} />
          at default
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          ↺ reset on hover
        </span>
      </div>
    </>
    );
  };

  // ─── Composition Inspector ───
  if (selectedNode && selectedNode.type === "compositionNode") {
    const compData = selectedNode.data as any;
    const schedule = findSchedule(schedules, compData);
    const outer = findInSchedule(schedules, compData); // the composition it is a node of
    return (
      <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: s(17), fontWeight: 600 }}>{compData.label || compData.varName}</span>
          <span style={{ fontSize: s(12), color: "var(--pnv-text-hint)" }}>Composition</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
            <Button kind="small" onClick={zoomOut} data-tip="Decrease font size">A-</Button>
            <Button kind="small" onClick={zoomIn} data-tip="Increase font size">A+</Button>
          </span>
        </div>

        {/* #658: its controller, or a way to add one */}
        <ControllerSection composition={compData.varName} fontPx={s} />
        {/* #657: the composition's learning, and Add learning… */}
        <LearningSection composition={compData.varName || null} scale={s} />

        {outer && (
          <NodeSchedule
            key={`${outer.schedule.name}/${outer.name}`} schedule={outer.schedule} name={outer.name} fontPx={s}
            title={`Scheduling in ${outer.schedule.name}`}
          />
        )}
        {schedule && (
          <ScheduleOverview key={schedule.name} schedule={schedule} fontPx={s} title={outer ? `Scheduling inside ${schedule.name}` : undefined} />
        )}
      </div>
    );
  }

  // ─── GSC Edge Inspector ───
  if (selectedEdge && (selectedEdge.data as any)?.gscType) {
    const ed = selectedEdge.data as any;
    const gscType = ed.gscType as string;
    const color = ed.color || "var(--pnv-gsc-other)";

    return (
      <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
          <span
            style={{
              fontSize: s(11), fontWeight: 600, fontFamily: "var(--pnv-font-mono)",
              color: "var(--pnv-on-primary)", background: color, padding: "1px 8px",
              borderRadius: 8,
            }}
          >
            {gscType}
          </span>
          <span style={{ fontSize: s(14), fontWeight: 600 }}>Scheduling Condition</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
            <Button kind="small" onClick={zoomOut} data-tip="Decrease font size">A-</Button>
            <Button kind="small" onClick={zoomIn} data-tip="Increase font size">A+</Button>
          </span>
        </div>

        <OrderingArrow key={ed.gscId} id={ed.gscId} fontPx={s} />
      </div>
    );
  }

  // ─── Projection Inspector ───
  if (selectedEdge) {
    const ed = selectedEdge.data as any;
    if (!ed) {
      return (
        <div style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize: s(13) }}>
          No projection data available.
        </div>
      );
    }

    return (
      <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
        {renderHeader(
          ed.label || selectedEdge.id,
          ed.type || "Projection",
          ed.line,
          // #261: an arrow declared in the file can be renamed here, as from its menu.
          ed.varName && ed.varName in useModelStore.getState().lineMap
            ? (nn: string) => renameProjection(ed.varName, ed.label || selectedEdge.id, nn).then((err) => {
                if (err) setRenameError(err);
                else setEditingName(false);
              })
            : undefined,
        )}

        {/* Connection info */}
        <div style={{ marginBottom: 12, fontSize: s(12), color: "var(--pnv-text-muted)" }}>
          <span style={{ fontWeight: 500 }}>{ed.sender?.mechanism}</span>
          <span style={{ color: "var(--pnv-text-faint)" }}> → </span>
          <span style={{ fontWeight: 500 }}>{ed.receiver?.mechanism}</span>
        </div>

        {/* #1163: shaped by hand, or routed automatically — the edge half of the
            question the node header answers. */}
        <div style={{ marginBottom: 12 }}>
          <LayoutOriginChip
            origin={edgeOrigin(selectedEdge.id, shapedEdges)}
            kind="edge"
            scale={s}
          />
        </div>

        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          {ed.function && (
            <ParamSection
              title={`Function: ${ed.function.type}`}
              params={functionParamsWithoutProjections(ed.function.params, ed.params)}
              ownerType={ed.function.type}
              onCommit={(key, newVal, defaultValue) =>
                handleParamChange(ed.varName, key, newVal, "function", defaultValue)
              }
              onFocusParam={(key) => scrollToParam(ed.varName, key, "function")}
              fontScale={fontScale}
            />
          )}

          {Object.keys(ed.params || {}).length > 0 && (
            // The projection's own rows: the ones that edit its declaration.
            // A walkthrough edits a matrix here (#45); the function's section
            // leaves out what is shown here, so `matrix` has one box (#570).
            <div data-testid="projection-params">
              <ParamSection
                title="Projection Parameters"
                params={ed.params}
                ownerType={ed.type}
                onCommit={(key, newVal, defaultValue) =>
                  handleParamChange(ed.varName, key, newVal, "mechanism", defaultValue)
                }
                onFocusParam={(key) => scrollToParam(ed.varName, key, "mechanism")}
                fontScale={fontScale}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ─── CIM Inspector ───
  if (selectedNode!.type === "cimNode") {
    const cimData = selectedNode!.data as any;
    const cimEdges = edges.filter(
      (e) => e.source === selectedNode!.id || e.target === selectedNode!.id
    );
    const isInput = cimData.cimType === "INPUT_CIM";
    const isOutput = cimData.cimType === "OUTPUT_CIM";

    // Parse port names to extract the mechanism and port they route to/from.
    // PNL format: "INPUT_CIM_outer_a_InputPort-0" → routes to outer_a's InputPort-0
    //             "OUTPUT_CIM_inner_y_RESULT"      → routes from inner_y's RESULT
    const parsePortRoute = (portName: string) => {
      // Strip the CIM prefix (INPUT_CIM_ or OUTPUT_CIM_)
      const stripped = portName
        .replace(/^INPUT_CIM_/, "")
        .replace(/^OUTPUT_CIM_/, "");
      // Split on the last underscore-separated segment that looks like a port name
      const match = stripped.match(/^(.+?)[-_](\d+)[-_](.+)$/) ||
                    stripped.match(/^(.+?)[-_]([A-Z_]+)$/);
      if (match) {
        const mechName = match[1].replace(/-\d+$/, "");
        const portLabel = match[match.length - 1];
        return { mechanism: mechName, port: portLabel };
      }
      return { mechanism: stripped.replace(/-\d+$/, ""), port: "" };
    };

    return (
      <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: s(17), fontWeight: 600 }}>{cimData.label}</span>
          <span style={{ fontSize: s(12), color: "var(--pnv-text-hint)" }}>CompositionInterfaceMechanism</span>
        </div>

        {/* Port Routes — the key information */}
        {(cimData.inputPorts?.length > 0 || cimData.outputPorts?.length > 0) && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
              {isInput ? "Input Routes" : isOutput ? "Output Routes" : "Routes"}
            </div>
            {(isInput ? cimData.inputPorts : cimData.outputPorts || []).map((port: any, i: number) => {
              const route = parsePortRoute(port.name);
              return (
                <div key={i} style={{ fontSize: s(12), color: "var(--pnv-text-secondary)", marginBottom: 6, paddingLeft: 4 }}>
                  {isInput ? (
                    <span>
                      <strong>{route.mechanism}</strong>
                      {route.port && <span style={{ color: "var(--pnv-text-faint)" }}> .{route.port}</span>}
                      <span style={{ color: "var(--pnv-text-faint)" }}> [{port.shape?.join(",")}]</span>
                      <span style={{ color: "var(--pnv-text-faint)" }}> → into composition</span>
                    </span>
                  ) : (
                    <span>
                      <span style={{ color: "var(--pnv-text-faint)" }}>from composition → </span>
                      <strong>{route.mechanism}</strong>
                      {route.port && <span style={{ color: "var(--pnv-text-faint)" }}> .{route.port}</span>}
                      <span style={{ color: "var(--pnv-text-faint)" }}> [{port.shape?.join(",")}]</span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Function */}
        {cimData.function && (
          <div style={{ fontSize: s(12), color: "var(--pnv-text-muted)", marginBottom: 8 }}>
            <strong>Function:</strong> {cimData.function.type}
          </div>
        )}

        {/* Connections */}
        {cimEdges.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
              Connections
            </div>
            {cimEdges.map((e) => {
              const ed = e.data as any;
              const isOutgoing = e.source === selectedNode!.id;
              return (
                <div key={e.id} style={{ fontSize: s(12), color: "var(--pnv-text-secondary)", marginBottom: 4, paddingLeft: 4 }}>
                  {isOutgoing ? "→" : "←"} {isOutgoing ? e.target : e.source}
                  {ed?.type && <span style={{ color: "var(--pnv-text-faint)" }}> ({ed.type})</span>}
                </div>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: 12, fontSize: s(11), color: "var(--pnv-text-faint)", fontStyle: "italic" }}>
          CIMs are internal routing nodes managed by PsyNeuLink that formalize
          a composition&apos;s interface — which data enters through which mechanism
          (Input CIM) and which results exit through which mechanism (Output CIM).
          They are not directly editable.
        </div>
      </div>
    );
  }

  // ─── Composition Inspector ───
  if (selectedNode!.type === "compositionNode") {
    const compData = selectedNode!.data as any;
    const compEdges = edges.filter(
      (e) => e.source === selectedNode!.id || e.target === selectedNode!.id
    );
    const childNodes = nodes.filter((n) => n.parentId === selectedNode!.id);
    // Find CIM nodes associated with this composition
    const cimNodes = nodes.filter(
      (n) => n.type === "cimNode"
    );

    return (
      <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: s(17), fontWeight: 600 }}>{compData.label}</span>
          <span style={{ fontSize: s(12), color: "var(--pnv-text-hint)" }}>Composition</span>
          {compData.line && <span style={{ fontSize: s(11), color: "var(--pnv-text-faint)" }}>line {compData.line}</span>}
        </div>

        <div style={{ fontSize: s(12), color: "var(--pnv-text-muted)", marginBottom: 8 }}>
          <strong>Nodes:</strong> {compData.childCount || childNodes.length}
        </div>

        {childNodes.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
              Child Nodes
            </div>
            {childNodes.map((n) => (
              <div
                key={n.id}
                style={{ fontSize: s(12), color: "var(--pnv-text-secondary)", marginBottom: 3, paddingLeft: 4, cursor: "pointer" }}
                onClick={() => useModelStore.getState().setSelectedNodeId(n.id)}
              >
                {(n.data as any)?.label || n.id}
                <span style={{ color: "var(--pnv-text-faint)", marginLeft: 6 }}>{(n.data as any)?.type}</span>
              </div>
            ))}
          </div>
        )}

        {compEdges.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
              Cross-Composition Projections
            </div>
            {compEdges.map((e) => {
              const ed = e.data as any;
              const isOutgoing = e.source === selectedNode!.id;
              return (
                <div key={e.id} style={{ fontSize: s(12), color: "var(--pnv-text-secondary)", marginBottom: 3, paddingLeft: 4 }}>
                  {isOutgoing ? "→" : "←"} {isOutgoing ? e.target : e.source}
                  {ed?.label && <span style={{ color: "var(--pnv-text-faint)", marginLeft: 6 }}>{ed.label}</span>}
                </div>
              );
            })}
          </div>
        )}

        {cimNodes.length > 0 && (
          <div>
            <div style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
              Interface Mechanisms (CIMs)
            </div>
            {cimNodes.map((n) => (
              <div
                key={n.id}
                style={{ fontSize: s(12), color: "var(--pnv-text-secondary)", marginBottom: 3, paddingLeft: 4, cursor: "pointer" }}
                onClick={() => useModelStore.getState().setSelectedNodeId(n.id)}
              >
                {(n.data as any)?.label || n.id}
                <span style={{ color: "var(--pnv-text-faint)", marginLeft: 6 }}>{(n.data as any)?.cimType?.replace(/_/g, " ")}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ─── Mechanism Inspector ───
  const data = selectedNode!.data as unknown as MechanismData;
  const currentLineMap = useModelStore.getState().lineMap;
  // #770: where it runs, and, for a folded composition, its own schedule.
  const scheduled = findInSchedule(schedules, data);
  const ownSchedule = data.type?.endsWith("Composition") ? findSchedule(schedules, data) : undefined;
  const isViewOnly = data.varName ? !(data.varName in currentLineMap) : false;
  // A view-only node generated by a learning pathway (objective/target) is
  // view-only by design, not because its declaration is non-standard (#822).
  const generatedVars: string[] =
    useModelStore.getState().diagnostics?.generatedVars ?? [];
  const isGenerated = !!data.varName && generatedVars.includes(data.varName);

  // #336 gap 2: dynamic state at the active trace step. Renders only
  // when (a) the user is in a trace, (b) this node has a snapshot at
  // the active step, and (c) the snapshot has a value. The label
  // resolver from #361 Layer 3 makes the values self-describing.
  const stepEntry =
    traceStep !== null
      ? traceStepValues.get(traceStep)?.[data.varName] ??
        traceStepValues.get(traceStep)?.[data.label]
      : undefined;
  const stepLabels = stepEntry
    ? resolveOutputLabels(modelLabels, data.varName, undefined, data.outputPorts) ??
      resolveOutputLabels(modelLabels, data.label, undefined, data.outputPorts)
    : null;
  const stepLabeledLines = stepEntry
    ? labeledValueLines(stepEntry.value, stepLabels)
    : null;
  // #401: detect multi-port values so a mechanism like LC (one output
  // port per modulated target) renders per-port rather than as one
  // ellipsized blob. Null when single-port; existing rendering applies.
  const stepPorts = stepEntry
    ? expandMultiPort(stepEntry.value, data.outputPorts, data.varName, modelLabels) ??
      expandMultiPort(stepEntry.value, data.outputPorts, data.label, modelLabels)
    : null;

  return (
    <div style={{ padding: "12px 16px", overflow: "auto", height: "100%", fontSize: s(13) }}>
      {renderHeader(
        data.label,
        data.type,
        data.line,
        data.varName && !isViewOnly
          ? (nn: string) => handleNodeRename(data.varName, data.label, nn)
          : undefined,
        // #699: checked as it is typed; a node whose variable is its name
        // (one put down from the Components panel) is renamed in both.
        (nn: string) => nodeNameProblem(nn, {
          varName: data.varName,
          currentName: data.label,
          renameVariable: data.varName === data.label,
          source: useModelStore.getState().source,
          otherNames: nodes
            .filter((n) => n.id !== selectedNode!.id && (n.type === "mechanismNode" || n.type === "compositionNode"))
            .map((n) => (n.data as { label?: string } | undefined)?.label)
            .filter((l): l is string => !!l),
        }),
      )}

      {/* #660: provenance — in flat view, show which nested composition this
          node was hoisted out of (outermost › innermost). Hidden for
          top-level nodes and in the per-composition (nested) view. */}
      {data.compPath && data.compPath.length > 0 && (
        <div
          data-testid="flat-provenance"
          style={{
            marginBottom: 12,
            padding: "6px 10px",
            background: "var(--pnv-primary-tint)",
            border: "1px solid var(--pnv-primary-tint-border)",
            borderRadius: 4,
            fontSize: s(11),
            color: "var(--pnv-text-secondary)",
          }}
          data-tip="The nested composition this node was inlined from"
        >
          <span style={{ color: "var(--pnv-text-hint)", letterSpacing: 0.3 }}>FROM </span>
          {data.compPath.map((c) => c.replace(/-\d+$/, "")).join("  ›  ")}
        </div>
      )}

      {/* #230: PyTorch view — flag nodes the autodiff machinery runs but
          excludes from the gradient calculation (PNL's brown dotted style). */}
      {data.excludeFromGradientCalc && (
        <div
          data-testid="exclude-from-gradient-calc"
          style={{
            marginBottom: 12,
            padding: "6px 10px",
            background: "var(--pnv-role-no-gradient-tint)",
            border: "1px dashed var(--pnv-role-no-gradient-border)",
            borderRadius: 4,
            fontSize: s(11),
            color: "var(--pnv-role-no-gradient)",
          }}
          data-tip="This node executes but is excluded from the autodiff gradient calculation"
        >
          excluded from gradient calculation
        </div>
      )}

      {stepEntry && (
        <div
          data-testid="inspector-step-value"
          className="pnv-step-active"
          style={{
            marginBottom: 12,
            padding: "8px 10px",
            // #365: this node is active at the current step: the step blue.
            background: "var(--pnv-step-active-fill)",
            border: "1px solid var(--pnv-step-active-ring)",
            borderRadius: 4,
            fontSize: s(12),
            fontFamily: "var(--pnv-font-mono)",
            lineHeight: 1.5,
          }}
        >
          <div style={{ fontSize: s(10), color: "var(--pnv-text-muted)", marginBottom: 4, letterSpacing: 0.3 }}>
            VALUE AT THIS STEP
            {stepEntry.trial !== null && (
              <span style={{ color: "var(--pnv-text-faint)", fontWeight: 400 }}>
                {"  ·  trial "}{stepEntry.trial + 1}
              </span>
            )}
          </div>
          {/* Single-port: show the one port name + shape header. For
              multi-port values (#401) each port gets its own labeled row
              below, so the header just notes the port count. */}
          {stepPorts ? (
            <div style={{ color: "var(--pnv-text-hint)", fontSize: s(11) }}>
              {stepPorts.length} output ports
            </div>
          ) : (data.outputPorts || []).length > 0 ? (
            <div style={{ color: "var(--pnv-text-hint)", fontSize: s(11) }}>
              {data.outputPorts![0].name || "OutputPort-0"} · shape ({(data.outputPorts![0].shape || []).join(",") || "scalar"})
            </div>
          ) : null}
          {stepPorts ? (
            <div style={{ marginTop: 4, color: "var(--pnv-trace-value)", wordBreak: "break-all" }}>
              {stepPorts.map((p) => {
                const lines = labeledValueLines(p.value, p.labels);
                return (
                  <div key={p.portName} style={{ marginTop: 2 }}>
                    {/* #404: render display_name (sidecar) in place of the
                        technical port.name when present; technical name on
                        hover for developer cross-reference. */}
                    <div
                      style={{ color: "var(--pnv-text-hint)", fontSize: s(11) }}
                      data-tip={p.displayName ? `port.name = ${p.portName}` : ""}
                    >
                      {p.displayName ?? p.portName}
                    </div>
                    {lines ? (
                      lines.map((line, i) => (
                        <div key={i} style={{ paddingLeft: 8 }}>
                          {line}
                        </div>
                      ))
                    ) : (
                      <div style={{ paddingLeft: 8 }}>
                        {formatLabeledValue(p.value, p.labels, { maxLen: 1000 })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : stepLabeledLines ? (
            <div style={{ marginTop: 4, color: "var(--pnv-trace-value)" }}>
              {stepLabeledLines.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          ) : (
            <div style={{ marginTop: 4, color: "var(--pnv-trace-value)", wordBreak: "break-all" }}>
              {formatTraceValue(stepEntry.value, 1000)}
            </div>
          )}
        </div>
      )}

      {/* #465: per-node Trajectory — one row per element with an inline
          sparkline of its value across all trials. Renders only when a run's
          results are loaded and this node was exercised by the run. */}
      <TrajectoryCard
        varName={data.varName}
        label={data.label}
        outputPorts={data.outputPorts}
        sFn={s}
      />

      {/* #673: the trial sets in the code that give this node values. */}
      <TrialSetsCard label={data.label} roles={(data as { roles?: string[] }).roles ?? []} sFn={s} />

      {isViewOnly && (
        <div style={{
          padding: "6px 10px", marginBottom: 10, borderRadius: 4,
          background: "var(--pnv-surface-muted)", border: "1px solid var(--pnv-border-faint)",
          fontSize: s(11), color: "var(--pnv-text-hint)", lineHeight: 1.5,
        }}>
          {isGenerated ? (
            <>
              This node is <strong>generated by a learning pathway</strong> (e.g. an
              objective or target mechanism created by <code style={{ background: "var(--pnv-surface-sunken)", padding: "0 3px", borderRadius: 2 }}>add_&hellip;_learning_pathway</code>).
              It has no source constructor, so it&rsquo;s <strong>view-only by design</strong> and its
              parameters can&rsquo;t be edited from the GUI.
            </>
          ) : (
            <>
              This node is <strong>view-only</strong>. Its declaration doesn&rsquo;t follow the
              <code style={{ background: "var(--pnv-surface-sunken)", padding: "0 3px", borderRadius: 2 }}>
                var = pnl.Type(...)
              </code> pattern, so parameters can&rsquo;t be edited from the GUI. Edit the code directly.
            </>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
        {data.function && (
          <ParamSection
            titleNode={
              <FunctionHeader
                currentType={data.function.type}
                validTypes={data.function.validTypes}
                readOnly={isViewOnly}
                onChange={(newType) => handleFunctionTypeChange(data.varName, newType)}
                fontScale={fontScale}
              />
            }
            params={data.function.params || {}}
            ownerType={data.function.type}
            onCommit={isViewOnly ? undefined : (key, newVal, defaultValue) =>
              handleParamChange(data.varName, key, newVal, "function", defaultValue)
            }
            onFocusParam={(key) => scrollToParam(data.varName, key, "function")}
            fontScale={fontScale}
            readOnly={isViewOnly}
          />
        )}

        <ParamSection
          title="Mechanism Parameters"
          params={data.params || {}}
          ownerType={data.type}
          onCommit={isViewOnly ? undefined : (key, newVal, defaultValue) =>
            handleParamChange(data.varName, key, newVal, "mechanism", defaultValue)
          }
          onFocusParam={(key) => scrollToParam(data.varName, key, "mechanism")}
          fontScale={fontScale}
          readOnly={isViewOnly}
        />

        {/* Ports */}
        <PortsSection
          varName={data.varName}
          nodeId={selectedNode!.id}
          inputPorts={data.inputPorts || []}
          outputPorts={data.outputPorts || []}
          parameterPorts={data.parameterPorts || []}
          edges={edges}
          readOnly={isViewOnly}
          fontScale={fontScale}
          modelLabels={modelLabels}
          onRename={handlePortRename}
          // #656: + opens the Add port dialog; × removes a port the code writes.
          onOpenAdd={(kind) => useAddPortDialog.getState().show({ nodeId: selectedNode!.id, kind })}
          declaredKind={(shownAs, name) => declaredKind(declaredPorts, data.varName, shownAs, name)}
          onRemoveDeclared={(kind, name) =>
            void removePort({ varName: data.varName, label: data.label || data.varName, kind, name })
          }
          onSetDisplayName={handlePortDisplayName}
          onSetSize={isViewOnly ? undefined : (value) => setNodeSize(data.varName, data.label || data.varName, value)}
        />

        {/* #459: PsyNeuLink's input/output labels per port; editable (step 4)
            unless the node is view-only. */}
        <LabelsDictsSection
          labelsDicts={data.labelsDicts}
          fontScale={fontScale}
          edit={
            isViewOnly || !data.varName
              ? null
              : {
                  node: data.varName,
                  inputPorts: data.inputPorts || [],
                  outputPorts: data.outputPorts || [],
                  onEdit: (kind, groups, description) =>
                    handleLabelsEdit(
                      data.varName,
                      kind,
                      groups,
                      description,
                      (kind === "input" ? data.inputPorts || [] : data.outputPorts || []).map((p) => p.name),
                    ),
                }
          }
        />

        {scheduled && (
          <NodeSchedule
            key={`${scheduled.schedule.name}/${scheduled.name}`} schedule={scheduled.schedule} name={scheduled.name} fontPx={s}
            title={ownSchedule ? `Scheduling in ${scheduled.schedule.name}` : undefined}
          />
        )}
        {ownSchedule && <ScheduleOverview schedule={ownSchedule} fontPx={s} title={`Scheduling inside ${ownSchedule.name}`} />}

        {/* #657: learning on this node, or on the selected pathway. */}
        {!isViewOnly && data.varName && (
          <LearningSection
            composition={compositionOf(selectedNode!.id)}
            selectionIds={
              nodes.filter((n) => n.selected).length > 1
                ? nodes.filter((n) => n.selected).map((n) => n.id)
                : [selectedNode!.id]
            }
            scale={s}
          />
        )}
      </div>
    </div>
  );
}

// ─── TrajectoryCard (#465) ────────────────────────────────────────
//
// Per-node value-across-trials view: one row per element with an inline SVG
// sparkline + first/last value, scoped to the selected mechanism node. Reads
// from the runResultsStore (populated by RunPanel on successful run).
//
// Why inline SVG: matches the panel's lightweight feel and keeps the trajectory
// view independent of Plotly (which the global Run-panel chart uses). Each row
// is small enough that a chart library would be overkill, and several rows
// together stay fast.

function TrajectoryCard({
  varName,
  label,
  outputPorts,
  sFn,
}: {
  varName: string;
  label: string;
  outputPorts?: MechanismData["outputPorts"];
  sFn: (n: number) => number;
}) {
  const results = useRunResults((s) => s.results);
  // #337, #674: the run is out of date: dim, with the same note as the Run panel.
  const stale = useRunResults((s) => s.stale);
  const staleBecause = useRunResults((s) => s.staleBecause);
  const runAgain = useRunResults((s) => s.runAgain);
  const modelLabels = useModelStore((s) => s.modelLabels);
  if (!results) return null;

  // Find this node's log. Backend keys logs by varName but may emit a
  // PNL-internal "-N" suffix on some nodes; strip and match as a fallback.
  const log = findLog(results, varName, label);
  // #514: a trial with no value is left out, never drawn as 0 or read as
  // null[0]; a log with no values at all is "not exercised".
  const traj = logSeries(log?.values);
  if (!log || !traj) {
    return (
      <div
        style={{
          marginBottom: 12,
          padding: "6px 10px",
          background: "var(--pnv-surface-muted)",
          border: "1px solid var(--pnv-border-faint)",
          borderRadius: 4,
          fontSize: sFn(11),
          color: "var(--pnv-text-faint)",
        }}
      >
        <div style={{ fontSize: sFn(10), color: "var(--pnv-text-muted)", marginBottom: 2, letterSpacing: 0.3 }}>
          TRAJECTORY
        </div>
        This node was not exercised by the most recent run.
      </div>
    );
  }

  // Per-dim series — same shape logic as ResultsChart so multi-row values
  // ([[x,y]]) and flat ([x,y]) both work.
  const series: number[][] = traj.series.map((vals) => vals.filter((v): v is number => v !== null));

  // Element labels via #361 Layer 3 resolver (same source as the value pill).
  const labels =
    resolveOutputLabels(modelLabels, varName, undefined, outputPorts) ??
    resolveOutputLabels(modelLabels, label, undefined, outputPorts);

  return (
    <>
    {stale && <OutOfDateNote because={staleBecause} onRefresh={runAgain} testId="trajectory-out-of-date" />}
    <div
      data-testid="trajectory-card"
      data-stale={stale ? "true" : "false"}
      data-tip={stale ? outOfDateText(staleBecause) : undefined}
      style={{
        marginBottom: 12,
        padding: "8px 10px",
        background: "var(--pnv-surface-muted)",
        border: "1px solid var(--pnv-border-faint)",
        borderRadius: 4,
        ...(stale ? STALE_STYLE : {}),
      }}
    >
      <div style={{ fontSize: sFn(10), color: "var(--pnv-text-muted)", marginBottom: 6, letterSpacing: 0.3 }}>
        TRAJECTORY
        <span style={{ color: "var(--pnv-text-faint)", fontWeight: 400 }}>
          {"  ·  "}{traj.withValues} trial{traj.withValues === 1 ? "" : "s"}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {series.map((vals, dim) => (
          <TrajectoryRow
            key={dim}
            label={labels?.[dim] ?? `[${dim}]`}
            values={vals}
            sFn={sFn}
          />
        ))}
      </div>
    </div>
    </>
  );
}

function TrajectoryRow({
  label,
  values,
  sFn,
}: {
  label: string;
  values: number[];
  sFn: (n: number) => number;
}) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const W = 120;
  const H = 18;
  const pad = 2;
  const stepX = (W - 2 * pad) / Math.max(values.length - 1, 1);
  const points = values
    .map((v, i) => {
      const x = pad + i * stepX;
      const y = pad + (H - 2 * pad) * (1 - (v - min) / range);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(3));

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div
        style={{
          minWidth: 100,
          maxWidth: 140,
          fontSize: sFn(11),
          color: "var(--pnv-text-body)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        data-tip={label}
      >
        {label}
      </div>
      <svg width={W} height={H} style={{ flexShrink: 0 }}>
        <polyline points={points} fill="none" strokeWidth={1.5} style={{ stroke: "var(--pnv-trace-value)" }} />
        {values.map((v, i) => {
          const x = pad + i * stepX;
          const y = pad + (H - 2 * pad) * (1 - (v - min) / range);
          return <circle key={i} cx={x} cy={y} r={1.5} style={{ fill: "var(--pnv-trace-value)" }} />;
        })}
      </svg>
      <div
        style={{
          fontFamily: "var(--pnv-font-mono)",
          fontSize: sFn(10),
          color: "var(--pnv-text-muted)",
          whiteSpace: "nowrap",
        }}
      >
        {fmt(values[0])} → {fmt(values[values.length - 1])}
      </div>
    </div>
  );
}

// Resolve a node's log entry: try the exact varName, then the label, then a
// PNL "-N" suffix strip (some nodes get an internal renumbering on the
// backend that the label resolver and the log emitter occasionally disagree
// on, e.g. `color_input-4`).
function findLog(results: RunResults, varName: string, label: string) {
  if (results.logs[varName]) return results.logs[varName];
  if (results.logs[label]) return results.logs[label];
  for (const [k, v] of Object.entries(results.logs)) {
    if (k.replace(/-\d+$/, "") === varName) return v;
    if (k.replace(/-\d+$/, "") === label) return v;
  }
  return null;
}

// ─── PortsSection ────────────────────────────────────────────────

const PORT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_\-]*$/;
/**
 * The mechanism's size, its input_shapes= (#699). Shown with the ports and
 * labelled, so it can be found: before, the only way to set it was an
 * unlabelled field on the input port's row. Written into the code, and kept
 * only when PsyNeuLink builds the result.
 */
function SizeField({ inputPorts, fontScale, onSetSize }: {
  inputPorts: { shape: number[] }[];
  fontScale: number;
  onSetSize: (value: string) => Promise<string | null>;
}) {
  const s = (base: number) => Math.round(base * fontScale);
  const shown = sizeText(inputPorts);
  const [draft, setDraft] = useState(shown);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!editing) setDraft(shown);
  }, [shown, editing]);
  const problem = editing ? sizeProblem(draft) : null;
  const commit = async () => {
    setEditing(false);
    const t = draft.trim();
    if (t === shown || sizeProblem(t)) {
      setDraft(shown);
      return;
    }
    setBusy(true);
    const err = await onSetSize(t);
    setBusy(false);
    setError(err);
    if (err) setDraft(shown);
  };
  return (
    <div style={{ marginBottom: 6 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: s(11), fontWeight: 600, color: "var(--pnv-text-muted)" }}>Size</span>
        <input
          type="text"
          data-testid="inspector-size"
          value={draft}
          disabled={busy}
          onChange={(e) => { setDraft(e.target.value); setEditing(true); setError(null); }}
          onFocus={() => setEditing(true)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !sizeProblem(draft)) (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") { setDraft(shown); setEditing(false); setError(null); (e.target as HTMLInputElement).blur(); }
          }}
          aria-invalid={!!problem}
          data-tip="How many units each input has: a number, or one per input, like [3, 2]. Written as input_shapes= in the code."
          style={{
            fontSize: s(12), fontFamily: "inherit", padding: "1px 4px", borderRadius: 3,
            border: `1px solid ${problem ? "var(--pnv-danger)" : "var(--pnv-border-light)"}`,
            background: "transparent", width: Math.max(56, draft.length * 7 + 16),
          }}
        />
        <span style={{ fontSize: s(11), color: "var(--pnv-text-faint)" }}>input_shapes</span>
      </label>
      {(problem || error) && (
        <div data-testid="inspector-size-error" style={{ color: "var(--pnv-danger)", fontSize: s(11), marginTop: 2 }}>
          {problem || error}
        </div>
      )}
    </div>
  );
}

function countAttachedProjections(
  nodeId: string,
  portKind: PortKind,
  portName: string,
  edges: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }[],
): number {
  return edges.filter((e) => {
    if (portKind === "output") {
      return e.source === nodeId && e.sourceHandle === portName;
    }
    return e.target === nodeId && e.targetHandle === portName;
  }).length;
}

/** Says whether the selected thing was placed by the user or computed (#1163).
 *
 * Deliberately quiet: automatic placement is the normal case and usually right,
 * so this is a label, not a warning. The tooltip carries the consequence — that
 * a computed position can move when the model changes, and that dragging it is
 * what makes it stay.
 */
function LayoutOriginChip({
  origin,
  kind,
  scale,
}: {
  origin: LayoutOrigin;
  kind: "node" | "edge";
  scale: (n: number) => number;
}) {
  const placed = origin === "placed";
  return (
    <span
      data-tip={originHint(origin, kind)}
      style={{
        fontSize: scale(10),
        padding: "1px 6px",
        borderRadius: 999,
        border: `1px solid ${placed ? "var(--pnv-success-border)" : "var(--pnv-border-light)"}`,
        background: placed ? "var(--pnv-success-tint)" : "var(--pnv-surface-muted)",
        color: placed ? "var(--pnv-success)" : "var(--pnv-text-faint)",
        whiteSpace: "nowrap",
        cursor: "help",
      }}
    >
      {originLabel(origin, kind)}
    </span>
  );
}

function PortsSection({
  varName,
  nodeId,
  inputPorts,
  outputPorts,
  parameterPorts,
  edges,
  readOnly,
  fontScale,
  modelLabels,
  onRename,
  onOpenAdd,
  declaredKind: kindInCode,
  onRemoveDeclared,
  onSetDisplayName,
  onSetSize,
}: {
  varName: string;
  nodeId: string;
  // #431: thread ``element_names`` through so PortRow can render
  // model-intrinsic labels (Layer 1) alongside the sidecar overrides.
  inputPorts: { name: string; shape: number[]; element_names?: string[] | null }[];
  outputPorts: { name: string; shape: number[]; element_names?: string[] | null }[];
  parameterPorts: { name: string; shape: number[] }[];
  edges: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }[];
  readOnly: boolean;
  fontScale: number;
  // #404: sidecar labels, threaded so each PortRow can resolve its
  // own display_name and offer inline editing.
  modelLabels: ModelLabels | null;
  onRename: (varName: string, kind: PortKind, names: string[], oldName: string, newName: string) => void;
  /** Open the Add port dialog (#656): with a kind, or null to choose one there. */
  onOpenAdd: (kind: AddPortKind | null) => void;
  /** The kind a shown port is written under in the code, or null when the code doesn't write it. */
  declaredKind: (shownAs: PortKind, name: string) => AddPortKind | null;
  onRemoveDeclared: (kind: AddPortKind, name: string) => void;
  onSetDisplayName: (varName: string, kind: PortKind, portName: string, newLabel: string) => void;
  /** #699: write the mechanism's size (input_shapes=); null, or what went wrong. */
  onSetSize?: (value: string) => Promise<string | null>;
}) {
  const s = (base: number) => Math.round(base * fontScale);
  // #409: cursor context from the YAML editor. Read directly from the
  // store here rather than threading as a prop — it's a UI-effect
  // detail that doesn't belong in InspectorPanel's signature.
  const yamlCursorContext = useModelStore((s) => s.yamlCursorContext);
  const inputNames = inputPorts.map((p) => p.name);
  const outputNames = outputPorts.map((p) => p.name);

  const renderList = (
    kind: PortKind,
    ports: { name: string; shape: number[]; element_names?: string[] | null }[],
    names: string[],
  ) => (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: kind === "output" ? 8 : 0, marginBottom: 2 }}>
        <span style={{ fontSize: s(11), fontWeight: 600, color: "var(--pnv-text-muted)" }}>
          {kind === "input" ? "Inputs" : "Outputs"}
        </span>
        {!readOnly && (
          <Button
            kind="small" size="icon"
            style={{ fontSize: s(11) }}
            onClick={() => onOpenAdd(kind)}
            data-tip={`Add ${kind} port`}
            aria-label={`Add ${kind} port`}
          >
            +
          </Button>
        )}
      </div>
      {ports.map((p) => (
        <PortRow
          key={p.name}
          name={p.name}
          shape={p.shape}
          kind={kind}
          // #404: resolve display label from the sidecar (null if unset).
          // PortRow is only used for input/output ports; parameter ports
          // have their own renderer.
          displayName={resolvePortDisplayName(modelLabels, varName, p.name, kind)}
          // #431: resolve element labels with the same three-layer
          // precedence (model-intrinsic first, then sidecar). Null when
          // unset; PortRow hides the row in that case.
          elementNames={
            kind === "input"
              ? resolveInputLabels(modelLabels, varName, p.name, ports)
              : resolveOutputLabels(modelLabels, varName, p.name, ports)
          }
          onSetDisplayName={(newLabel) => onSetDisplayName(varName, kind, p.name, newLabel)}
          // #409: light up this row when the YAML cursor is parked on it.
          // Reading the store at render is fine since cursor changes are
          // throttled by CodeMirror's update batching.
          isYamlCursorTarget={
            yamlCursorContext?.node === varName &&
            yamlCursorContext?.port === p.name &&
            yamlCursorContext?.kind === kind
          }
          attachedProjections={countAttachedProjections(nodeId, kind, p.name, edges)}
          // #656: only a port the code writes can be taken out of it.
          canRemove={kindInCode(kind, p.name) !== null}
          readOnly={readOnly}
          shapeTitle={
            kind === "output"
              ? "Output port shape is fixed by the mechanism's function (it indexes into owner.value) — not editable independently."
              : onSetSize
                ? "Set by the mechanism's Size, above."
                : "Shape is derived from the source; edit it there."
          }
          fontScale={fontScale}
          onRename={(newName) => {
            if (newName === p.name) return;
            if (!PORT_NAME_PATTERN.test(newName)) {
              window.alert(
                `Invalid port name "${newName}". Must start with a letter or underscore and contain only letters, digits, underscores, or hyphens.`
              );
              return;
            }
            if (names.includes(newName)) {
              window.alert(`Port "${newName}" already exists on ${varName}.`);
              return;
            }
            onRename(varName, kind, names, p.name, newName);
          }}
          onRemove={() => {
            const inCode = kindInCode(kind, p.name);
            if (inCode) onRemoveDeclared(inCode, p.name);
          }}
        />
      ))}
    </>
  );

  return (
    <div style={{ minWidth: 200 }}>
      <div style={{ display: "flex", alignItems: "center", fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
        Ports
        {!readOnly && (
          // #656: every kind this mechanism takes, chosen in the dialog.
          <Button
            kind="small"
            data-testid="inspector-add-port"
            style={{ marginLeft: "auto", fontSize: s(11) }}
            onClick={() => onOpenAdd(null)}
            data-tip="Add a port to this mechanism: input, output, or a control or gating signal"
          >
            + Add port…
          </Button>
        )}
      </div>
      {onSetSize && !readOnly && inputPorts.length > 0 && (
        <SizeField inputPorts={inputPorts} fontScale={fontScale} onSetSize={onSetSize} />
      )}
      {renderList("input", inputPorts, inputNames)}
      {renderList("output", outputPorts, outputNames)}
      {parameterPorts.length > 0 && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, marginBottom: 2 }}>
            <span style={{ fontSize: s(11), fontWeight: 600, color: "var(--pnv-text-muted)" }}>
              Parameters
            </span>
          </div>
          {parameterPorts.map((p) => (
            <div
              key={p.name}
              style={{ display: "flex", alignItems: "center", gap: 4, paddingLeft: 4, marginBottom: 2 }}
            >
              <span style={{ fontSize: s(13) }}>{p.name}</span>
              {p.shape.length > 0 && (
                <span style={{ color: "var(--pnv-text-faint)", fontSize: s(12) }}>
                  [{p.shape.join(", ")}]
                </span>
              )}
            </div>
          ))}
          <div style={{ fontSize: s(11), color: "var(--pnv-text-hint)", marginTop: 4, fontStyle: "italic", lineHeight: 1.4 }}>
            Parameter ports are auto-derived from the Mechanism Parameters above; edit those rows to change values.
          </div>
        </>
      )}
    </div>
  );
}

function PortRow({
  name,
  shape,
  kind,
  displayName,
  elementNames,
  attachedProjections,
  canRemove,
  readOnly,
  shapeTitle,
  fontScale,
  onRename,
  onRemove,
  onSetDisplayName,
  isYamlCursorTarget,
}: {
  name: string;
  shape: number[];
  kind: PortKind;
  // #404: optional sidecar display-name. Null = use technical port.name.
  displayName: string | null;
  // #431: per-element labels resolved via the three-layer precedence
  // (model-intrinsic > sidecar). Null = unset; row is hidden.
  elementNames: string[] | null;
  attachedProjections: number;
  canRemove: boolean;
  readOnly: boolean;
  shapeTitle: string;
  fontScale: number;
  onRename: (newName: string) => void;
  onRemove: () => void;
  // #404: write-back path for the display name. Undefined for kinds
  // we don't expose this affordance on (parameter ports).
  onSetDisplayName?: (newLabel: string) => void;
  // #409: when true, the YAML editor's cursor is parked on this port's
  // entry. Render a subtle outline so the user can see the bidirectional
  // sync working as they navigate.
  isYamlCursorTarget?: boolean;
}) {
  const s = (base: number) => Math.round(base * fontScale);
  const [draft, setDraft] = useState(name);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(name);
  }, [name, editing]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed || trimmed === name) {
      setDraft(name);
      return;
    }
    onRename(trimmed);
  };

  // #404: separate draft state for the sidecar display name. Sync with
  // upstream `displayName` whenever it changes externally (e.g., after
  // /api/model/save-labels returns).
  const [labelDraft, setLabelDraft] = useState(displayName ?? "");
  const [labelEditing, setLabelEditing] = useState(false);
  useEffect(() => {
    if (!labelEditing) setLabelDraft(displayName ?? "");
  }, [displayName, labelEditing]);
  const commitLabel = () => {
    setLabelEditing(false);
    const trimmed = labelDraft.trim();
    const current = displayName ?? "";
    if (trimmed === current) return;
    onSetDisplayName?.(trimmed);
  };


  return (
    <div
      style={{
        paddingLeft: 4,
        marginBottom: 4,
        // #409: subtle outline when the YAML cursor is on this port's
        // entry. Same orange tone as the existing cursor-highlight
        // pattern in MechanismNode (~#06b6d4 cyan would also work, but
        // orange/warning ties it to "this is a sidecar artifact, not
        // a source-code edit").
        borderLeft: isYamlCursorTarget
          ? "3px solid var(--pnv-warning)"
          : "3px solid transparent",
        background: isYamlCursorTarget ? "var(--pnv-warning-tint)" : "transparent",
        borderRadius: 3,
        transition: "background 0.15s ease, border-color 0.15s ease",
      }}
    >
    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
      {readOnly ? (
        <span style={{ fontSize: s(13) }}>{name}</span>
      ) : (
        <input
          type="text"
          // Stable handle per port, as port-shape-<name> (#431).
          data-testid={`port-name-${name}`}
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setEditing(true); }}
          onFocus={() => setEditing(true)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); }
            if (e.key === "Escape") { setDraft(name); setEditing(false); (e.target as HTMLInputElement).blur(); }
          }}
          style={{
            fontSize: s(13), fontFamily: "inherit",
            padding: "1px 4px", border: "1px solid transparent",
            borderRadius: 3, background: "transparent",
            width: Math.max(80, draft.length * 7 + 14),
          }}
          onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--pnv-border-light)"; }}
          onMouseLeave={(e) => { if (!editing) e.currentTarget.style.borderColor = "transparent"; }}
        />
      )}
      {shape.length > 0 && (
        <span data-tip={shapeTitle} style={{ color: "var(--pnv-text-faint)", fontSize: s(12), cursor: "help" }}>
          [{shape.join(", ")}]
        </span>
      )}
      {!readOnly && (
        <Button
          kind="small" size="icon" className="pnv-remove-x"
          disabled={!canRemove}
          data-tip={
            !canRemove
              ? "One of the mechanism's own ports, not written in its code, so it can't be removed here."
              : attachedProjections > 0
                ? `Remove (${attachedProjections} attached projection${attachedProjections === 1 ? "" : "s"} will be orphaned)`
                : "Remove port"
          }
          aria-label={
            !canRemove
              ? "One of the mechanism's own ports, not written in its code, so it can't be removed here."
              : attachedProjections > 0
                ? `Remove (${attachedProjections} attached projection${attachedProjections === 1 ? "" : "s"} will be orphaned)`
                : "Remove port"
          }
          onClick={() => {
            if (attachedProjections > 0) {
              const ok = window.confirm(
                `Port "${name}" has ${attachedProjections} attached projection${attachedProjections === 1 ? "" : "s"}.\n\n` +
                `Removing it will leave ${attachedProjections === 1 ? "that projection" : "those projections"} referencing a port that no longer exists.\n\nProceed?`
              );
              if (!ok) return;
            }
            onRemove();
          }}
          style={{ marginLeft: "auto", fontSize: s(11), cursor: canRemove ? "pointer" : "not-allowed" }}
        >
          ×
        </Button>
      )}
    </div>
    {/* #431: model-intrinsic element labels (resolved with three-layer
        precedence). Read-only row — sidecar override + source-edit are
        the writeback paths. Hidden when the port has no labels. */}
    {elementNames && elementNames.length > 0 && (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          marginTop: 1,
          marginLeft: 8,
          flexWrap: "wrap",
        }}
        data-tip="Element labels (from PsyNeuLink element_names; sidecar overrides if set)"
        data-testid="port-element-names"
      >
        <span style={{ fontSize: s(10), color: "var(--pnv-text-faint)" }}>elements:</span>
        {elementNames.map((label, i) => (
          <span
            key={`${label}-${i}`}
            style={{
              fontSize: s(10),
              fontFamily: "var(--pnv-font-mono)",
              color: "var(--pnv-text-secondary)",
              background: "var(--pnv-surface-sunken)",
              padding: "0 4px",
              borderRadius: 2,
            }}
          >
            {label}
          </span>
        ))}
      </div>
    )}
    {/* #404: optional display-name input (called "label:" before #459). Sidecar-only — saves to
        `<model>.elements.yaml` (or an older `.labels.yaml`), never touches model.py. Empty clears the
        override. Hidden for parameter ports (no save-back wired). */}
    {onSetDisplayName && (
      <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 1, marginLeft: 8 }}>
        <span style={{ fontSize: s(10), color: "var(--pnv-text-faint)" }}>display name:</span>
        <input
          type="text"
          data-testid={`port-display-name-${name}`}
          aria-label={`Display name for port ${name}`}
          value={labelDraft}
          placeholder="(none)"
          onChange={(e) => { setLabelDraft(e.target.value); setLabelEditing(true); }}
          onFocus={() => setLabelEditing(true)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); }
            if (e.key === "Escape") {
              setLabelDraft(displayName ?? "");
              setLabelEditing(false);
              (e.target as HTMLInputElement).blur();
            }
          }}
          data-tip="Display name for this port, kept in the sidecar file beside the model, never in the code. Empty uses PsyNeuLink's port name."
          style={{
            fontSize: s(11), fontFamily: "inherit", color: "var(--pnv-primary)",
            padding: "1px 4px", border: "1px solid transparent",
            borderRadius: 3, background: "transparent",
            width: Math.max(120, labelDraft.length * 7 + 14),
          }}
          onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--pnv-border-light)"; }}
          onMouseLeave={(e) => { if (!labelEditing) e.currentTarget.style.borderColor = "transparent"; }}
        />
      </div>
    )}
    </div>
  );
}

// ─── FunctionHeader ──────────────────────────────────────────────

function FunctionHeader({
  currentType,
  validTypes,
  readOnly,
  onChange,
  fontScale,
}: {
  currentType: string;
  validTypes?: string[];
  readOnly: boolean;
  onChange: (newType: string) => void;
  fontScale: number;
}) {
  const s = (base: number) => Math.round(base * fontScale);

  // If discovery turned up nothing (or just the current type alone), fall back
  // to plain text so we don't show a one-option dropdown.
  const options = validTypes ?? [];
  const hasChoices = options.length > 1;
  if (!hasChoices || readOnly) {
    return <span>Function: {currentType}</span>;
  }

  const ensureCurrent = options.includes(currentType) ? options : [currentType, ...options];
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span>Function:</span>
      <select
        value={currentType}
        onChange={(e) => {
          const next = e.target.value;
          if (next !== currentType) onChange(next);
        }}
        data-tip="Change function class. Function-specific parameters reset to the new class's defaults."
        aria-label="Change function class. Function-specific parameters reset to the new class's defaults."
        style={{
          fontSize: s(12),
          fontFamily: "inherit",
          fontWeight: 600,
          padding: "1px 4px",
          border: "1px solid var(--pnv-border)",
          borderRadius: 3,
          background: "var(--pnv-surface)",
          color: "var(--pnv-text-body)",
          cursor: "pointer",
        }}
      >
        {ensureCurrent.map((opt) => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </select>
    </span>
  );
}

// ─── ParamSection ────────────────────────────────────────────────

function ParamSection({
  title,
  titleNode,
  params,
  ownerType,
  onCommit,
  onFocusParam,
  fontScale,
  readOnly = false,
}: {
  title?: string;
  titleNode?: React.ReactNode;
  params: Record<string, ParamMeta | unknown>;
  /** Class name of the object that owns these params (e.g. "MappingProjection",
   *  "TransferMechanism", "Linear"). Used to look up enum dropdowns from the
   *  paramEnums registry — see #217. */
  ownerType?: string;
  onCommit?: (key: string, newVal: string, defaultValue?: unknown) => void;
  onFocusParam: (key: string) => void;
  fontScale: number;
  readOnly?: boolean;
}) {
  const s = (base: number) => Math.round(base * fontScale);

  const editable: [string, ParamMeta][] = [];
  const inherited: [string, ParamMeta][] = [];
  const legacy: [string, unknown][] = [];

  for (const [key, val] of Object.entries(params)) {
    if (isParamMeta(val)) {
      if (val.editable) editable.push([key, val]);
      else inherited.push([key, val]);
    } else {
      legacy.push([key, val]);
    }
  }

  return (
    <div style={{ minWidth: 180 }}>
      <div style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)", marginBottom: 6, borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3 }}>
        {titleNode ?? title}
      </div>

      {editable.map(([key, meta]) => {
        const enumSet = getEnumChoices(ownerType, key);
        if (enumSet) {
          return (
            <EnumParamRow
              key={key}
              label={key}
              value={meta.value}
              defaultValue={meta.default}
              isDefault={meta.isDefault}
              choiceSet={enumSet}
              onCommit={readOnly ? undefined : (newVal) => onCommit?.(key, newVal, meta.default)}
              onFocus={() => onFocusParam(key)}
              fontScale={fontScale}
              readOnly={readOnly}
            />
          );
        }
        return (
          <FieldRow
            key={key}
            label={key}
            value={meta.value}
            defaultValue={meta.default}
            isDefault={meta.isDefault}
            onCommit={readOnly ? undefined : (newVal) => onCommit?.(key, newVal, meta.default)}
            onFocus={() => onFocusParam(key)}
            fontScale={fontScale}
            readOnly={readOnly}
          />
        );
      })}

      {legacy.map(([key, val]) => {
        const enumSet = getEnumChoices(ownerType, key);
        if (enumSet) {
          return (
            <EnumParamRow
              key={key}
              label={key}
              value={val}
              choiceSet={enumSet}
              onCommit={readOnly ? undefined : (newVal) => onCommit?.(key, newVal)}
              onFocus={() => onFocusParam(key)}
              fontScale={fontScale}
              readOnly={readOnly}
            />
          );
        }
        return (
          <FieldRow
            key={key}
            label={key}
            value={val}
            onCommit={readOnly ? undefined : (newVal) => onCommit?.(key, newVal)}
            onFocus={() => onFocusParam(key)}
            fontScale={fontScale}
            readOnly={readOnly}
          />
        );
      })}

      {editable.length === 0 && legacy.length === 0 && inherited.length === 0 && (
        <div style={{ color: "var(--pnv-text-faint)", fontSize: s(13) }}>No parameters</div>
      )}

      {inherited.length > 0 && (
        <DisclosureDetails
          style={{ marginTop: 6 }}
          summaryStyle={{ fontSize: s(11), color: "var(--pnv-text-faint)", cursor: "pointer", userSelect: "none", padding: "2px 0" }}
          summary={<>Inherited ({inherited.length})</>}
        >
          <div style={{ marginTop: 4 }}>
            {inherited.map(([key, meta]) => (
              <div
                key={key}
                style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  padding: "2px 0", gap: 12, opacity: 0.5,
                }}
                data-tip="Inherited — not a constructor parameter"
              >
                <span style={{ color: "var(--pnv-text-faint)", fontSize: s(12), flexShrink: 0 }}>{key}</span>
                <span style={{ fontSize: s(12), fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text-faint)", textAlign: "right" }}>
                  {meta.value === null || meta.value === undefined ? ""
                    : typeof meta.value === "object" ? JSON.stringify(meta.value)
                    : String(meta.value)}
                </span>
              </div>
            ))}
          </div>
        </DisclosureDetails>
      )}
    </div>
  );
}

// ─── FieldRow ────────────────────────────────────────────────────

function inferType(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "string") return "str";
  if (Array.isArray(value)) return "list";
  if (typeof value === "object") return "dict";
  return "";
}

function FieldRow({
  label,
  value,
  defaultValue,
  isDefault,
  onCommit,
  onFocus,
  fontScale = 1,
  readOnly = false,
}: {
  label: string;
  value: unknown;
  defaultValue?: unknown;
  isDefault?: boolean;
  onCommit?: (newValue: string) => void;
  onFocus?: () => void;
  fontScale?: number;
  readOnly?: boolean;
}) {
  const s = (base: number) => Math.round(base * fontScale);

  const displayValue =
    value === null || value === undefined ? ""
      : typeof value === "object" ? JSON.stringify(value)
      : String(value);

  const defaultStr =
    defaultValue === null || defaultValue === undefined ? undefined
      : typeof defaultValue === "object" ? JSON.stringify(defaultValue)
      : String(defaultValue);

  const [localValue, setLocalValue] = useState(displayValue);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommitted = useRef(displayValue);

  useEffect(() => {
    setLocalValue(displayValue);
    lastCommitted.current = displayValue;
  }, [displayValue]);

  const commitNow = useCallback(
    (val: string) => {
      if (val !== lastCommitted.current && onCommit) {
        lastCommitted.current = val;
        onCommit(val);
      }
    },
    [onCommit]
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setLocalValue(val);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => commitNow(val), 200);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      if (timerRef.current) clearTimeout(timerRef.current);
      commitNow(localValue);
    }
  };

  const handleBlur = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    commitNow(localValue);
  };

  const handleReset = () => {
    if (defaultStr !== undefined && onCommit) {
      setLocalValue(defaultStr);
      lastCommitted.current = defaultStr;
      onCommit(defaultStr);
    }
  };

  // Compute modified status locally from current input vs default — instant,
  // no need to wait for backend re-introspection
  const modified = (() => {
    if (defaultStr === undefined) return isDefault === false; // fallback to backend
    if (localValue === defaultStr) return false;
    // Numeric comparison: "0" == "0.0", "1" == "1.0"
    const numLocal = Number(localValue);
    const numDefault = Number(defaultStr);
    if (!isNaN(numLocal) && !isNaN(numDefault) && numLocal === numDefault) return false;
    return true;
  })();

  return (
    <div
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      // #109: the legend above shows while any row carries this.
      data-pnv-customized={modified ? "true" : undefined}
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "3px 0",
        gap: 8,
        borderLeft: focused ? "3px solid var(--pnv-primary)" : modified ? "3px solid var(--pnv-customized)" : "3px solid transparent",
        paddingLeft: 6,
        background: focused ? "var(--pnv-primary-tint)" : modified ? "var(--pnv-customized-tint)" : "transparent",
        borderRadius: modified ? 2 : 0,
        marginBottom: 1,
        transition: "background 0.15s, border-color 0.15s",
      }}
    >
      {/* Reset button — visible on hover for non-default params */}
      <span
        onClick={modified ? handleReset : undefined}
        data-tip={modified ? "Reset to default" : undefined}
        style={{
          width: 16,
          fontSize: s(13),
          color: "var(--pnv-text-faint)",
          cursor: modified && hovering ? "pointer" : "default",
          opacity: modified && hovering ? 1 : 0,
          transition: "opacity 0.15s",
          flexShrink: 0,
          userSelect: "none",
        }}
      >
        {modified ? "↺" : ""}
      </span>

      {/* Label + type hint */}
      <span
        onClick={onFocus}
        data-tip={isDefault ? `${label} — at default value, not written to code` : "Click to show in code"}
        style={{
          color: modified ? "var(--pnv-text-body)" : "var(--pnv-text-muted)",
          fontSize: s(13),
          flexShrink: 0,
          cursor: onFocus ? "pointer" : "default",
          borderBottom: onFocus ? "1px dotted var(--pnv-border)" : "none",
          fontWeight: modified ? 500 : 400,
          display: "flex",
          alignItems: "center",
          gap: 3,
        }}
      >
        {label}
        {defaultValue !== undefined && (
          <span style={{ fontSize: s(9), color: "var(--pnv-text-faint)", fontFamily: "var(--pnv-font-mono)" }}>
            {inferType(defaultValue)}
          </span>
        )}
      </span>

      {/* Value input */}
      <input
        type="text"
        // Stable handle per parameter: param-gain, param-threshold. Guided
        // walkthroughs and specs both need to set a named parameter without
        // hunting for an input by its current value (#1181).
        data-testid={`param-${label}`}
        value={localValue}
        onChange={readOnly ? undefined : handleChange}
        onKeyDown={readOnly ? undefined : handleKeyDown}
        onBlur={() => { setFocused(false); if (!readOnly) handleBlur(); clearParamHighlight(); }}
        onFocus={() => { setFocused(true); onFocus?.(); }}
        readOnly={readOnly}
        disabled={readOnly}
        style={{
          minWidth: 80,
          flex: 1,
          maxWidth: 180,
          padding: "2px 6px",
          border: focused
            ? "1.5px solid var(--pnv-primary)"
            : modified ? "1px solid var(--pnv-customized-border)" : "1px solid var(--pnv-border-light)",
          borderRadius: 3,
          fontSize: s(13),
          textAlign: "right",
          fontFamily: "var(--pnv-font-mono)",
          background: modified ? "var(--pnv-surface)" : "var(--pnv-surface-muted)",
          color: modified ? "var(--pnv-text)" : "var(--pnv-text-hint)",
          outline: focused ? "none" : undefined,
          boxShadow: focused ? "0 0 0 2px var(--pnv-primary-ring)" : "none",
        }}
      />
    </div>
  );
}

// ─── EnumParamRow ───────────────────────────────────────────────
//
// Dropdown variant of FieldRow used when (ownerType, paramName) is in the
// paramEnums registry — see #217. Shows a `<select>` of the registered
// keyword choices plus a "(custom — edit source)" sentinel that switches
// the row into free-text mode for literal values the keyword set doesn't
// cover. The "(custom)" branch reuses FieldRow so editing semantics
// (debounce, default-suppression, focus-to-source jump) match plain rows.

function EnumParamRow({
  label,
  value,
  defaultValue,
  isDefault,
  choiceSet,
  onCommit,
  onFocus,
  fontScale = 1,
  readOnly = false,
}: {
  label: string;
  value: unknown;
  defaultValue?: unknown;
  isDefault?: boolean;
  choiceSet: EnumChoiceSet;
  onCommit?: (newValue: string) => void;
  onFocus?: () => void;
  fontScale?: number;
  readOnly?: boolean;
}) {
  const s = (base: number) => Math.round(base * fontScale);

  const matchedValue = matchEnumChoice(value, choiceSet);
  // "Custom" means the current value doesn't match any keyword choice — fall
  // back to FieldRow so the user can still see and edit the literal.
  const [customMode, setCustomMode] = useState(matchedValue === undefined);

  // If the underlying value changes (e.g. via re-introspection after a source
  // edit) to something that DOES match a keyword, snap back out of custom mode.
  useEffect(() => {
    if (matchedValue !== undefined && customMode) setCustomMode(false);
  }, [matchedValue, customMode]);

  if (customMode || readOnly) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <FieldRow
          label={label}
          value={value}
          defaultValue={defaultValue}
          isDefault={isDefault}
          onCommit={onCommit}
          onFocus={onFocus}
          fontScale={fontScale}
          readOnly={readOnly}
        />
        {!readOnly && (
          <Button
            kind="small"
            style={{ alignSelf: "flex-end", fontSize: s(11) }}
            onClick={() => setCustomMode(false)}
            data-tip={choiceSet.help ?? "Switch to keyword dropdown"}
          >
            ▾ Use keyword
          </Button>
        )}
      </div>
    );
  }

  const CUSTOM_SENTINEL = "__custom__";
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "2px 0", gap: 12 }}>
      <span
        onClick={onFocus}
        data-tip={isDefault ? `${label} — at default value, not written to code` : "Click to show in code"}
        style={{
          color: "var(--pnv-text-body)",
          fontSize: s(13),
          flexShrink: 0,
          cursor: onFocus ? "pointer" : "default",
          borderBottom: onFocus ? "1px dotted var(--pnv-border)" : "none",
          display: "flex",
          alignItems: "center",
          gap: 3,
        }}
      >
        {label}
      </span>
      <select
        value={matchedValue ?? ""}
        data-tip={choiceSet.help}
        aria-label={choiceSet.help}
        onFocus={() => onFocus?.()}
        onChange={(e) => {
          const next = e.target.value;
          if (next === CUSTOM_SENTINEL) {
            setCustomMode(true);
            return;
          }
          if (next && next !== matchedValue) {
            onCommit?.(next);
          }
        }}
        style={{
          flex: 1,
          maxWidth: 220,
          fontSize: s(12),
          fontFamily: "var(--pnv-font-mono)",
          padding: "2px 4px",
          border: "1px solid var(--pnv-border-light)",
          borderRadius: 3,
          background: "var(--pnv-surface)",
          cursor: "pointer",
        }}
      >
        {choiceSet.choices.map((c) => (
          <option key={c.value} value={c.value}>{c.label}</option>
        ))}
        <option value={CUSTOM_SENTINEL}>Custom (edit as text)…</option>
      </select>
    </div>
  );
}
