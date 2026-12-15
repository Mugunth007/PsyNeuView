/**
 * Run panel — configure inputs, execute the model, view results.
 * Shows input fields for each input node, a Run button, and Plotly charts.
 */

import { EmptyModelNotice, useEmptyModel } from "@/components/common/EmptyModel";
import { ErrorDetailsToggle } from "@/components/common/ErrorDetailsToggle";
import { ERROR_ID_HEADER } from "@/utils/errorDetails";
import { DisclosureArrow, DisclosureDetails } from "@/components/common/Disclosure";
import { readOutputNames } from "@/utils/outputNames";
import { nodeTrialLabels, resultVectorLabels, resultsCsv } from "@/utils/resultLabels";
import { OutputLabelTag } from "./OutputLabelTag";
import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { preloadable, setsFor, textsFromSet } from "@/utils/inputSets";
import { motionReduced } from "@/stores/reduceMotionStore";
import { inputsKey, useTrialSetRequest, type ParsedTrials, type TrialSetNode, type TrialsPayload } from "@/utils/trialSets";
import { TrialSetBar, TrialSetHint, TYPED } from "./TrialSetBar";
import {
  defaultPortText,
  formatTensor,
  isNumberCell,
  joinElements,
  pastedPortRows,
  portShape,
  portValues,
  splitElements,
  zeros,
  wholeTrialText,
  type Tensor,
} from "@/utils/tensorInput";
import {
  inputText,
  labelValueText,
  nodePortLabels,
  parseLabeledPortInput,
  portSendValue,
  resolveTrialLabels,
  unfinishedLabel,
  type LabeledParse,
  type PortLabel,
  type TrialInput,
} from "@/utils/pnlLabels";
import { realInputNodes } from "@/utils/learnPlan";
import { useT } from "@/i18n/language";
import { namedSinglePort } from "@/utils/portWording";
import { useLayoutStore } from "@/stores/layoutStore";
import { useModelStore, type DebuggerSnapshot, selectExecPath } from "@/stores/modelStore";
import { useStatusStore } from "@/stores/statusStore";
import { useRunRecords, type RunRecord } from "@/stores/runRecordsStore";
import { formatRunProgress, newRunId, pollRunProgress, type RunProgress } from "@/utils/runProgress";
import { nextTrialTexts, stopRun, stoppedRun, type PartialTrial } from "@/utils/runStop";
import { registerCommand } from "@/shortcuts/commands";
import { useShortcutKeys } from "@/shortcuts/useAppShortcuts";
import { useRunResults } from "@/stores/runResultsStore";
import { CHECK_DELAY_MS, STALE_STYLE, recheckRunStaleness, watchRunStaleness } from "@/stores/runStaleness";
import { cachedSourceHash } from "@/utils/sourceHash";
import { useInputVersions, versionOf } from "@/stores/computedFrom";
import { OutOfDateNote } from "@/components/common/OutOfDateNote";
import { useOutOfDate } from "@/stores/outOfDateStore";
import { recordVersion } from "@/utils/recordVersion";
import { useRunTimingStore } from "@/stores/runTimingStore";
import yaml from "js-yaml";
import { useUIStore, type InputGrouping } from "@/stores/uiStore";
import { ResultsChart } from "./ResultsChart";
import {
  resolveInputLabels,
  resolveOutputLabels,
  formatLabeledValue,
  formatDelta,
  expandMultiPort,
  portElementLabels,
} from "@/utils/labels";
import { formatTraceValue } from "@/utils/traceValues";
import { echoesSubmitted } from "@/utils/runEcho";
import { record as recordActivity } from "@/utils/activityLog";
import type { ExecutionModeInfo, LabelsDicts } from "@/types/model";
import { PnlCallLine } from "./PnlCallLine";
import { TrainedWeightsLine } from "./TrainedWeightsLine";
import { useTrainedWeights, weightsVersion } from "@/stores/trainedWeightsStore";
import { Button } from "@/components/common/Button";
import { GridLegend, ValueGrid, ValueViewToggle, poolValues, useNodeGrid } from "@/components/common/ValueGrid";
import { MIN_GRID_SIZE, numericVector } from "@/utils/valueGrid";
import { roleColorFor, roleNameFor } from "@/constants/pnlTypes";
import { classifyStepRow, type StepStatus } from "@/utils/stepHighlight";
import { exportAndTell } from "@/utils/exportAndTell";
import { useGraphSettings } from "@/stores/graphSettingsStore";

interface InputPortInfo {
  name: string;
  shape: number[];
  element_names?: string[] | null;
}

interface InputNodeInfo {
  name: string;
  varName: string;
  shape: number[];
  inputPorts: InputPortInfo[];
  /** PsyNeuLink's labels for whole port values (#459), per port. */
  labelsDicts?: LabelsDicts;
}

// Per-element labels for an input node's first port: model-intrinsic /
// sidecar names when available, else positional [0], [1], … so unlabeled
// models still get usable slot headers (#461).
function inputElementLabels(
  node: InputNodeInfo,
  modelLabels: Parameters<typeof resolveInputLabels>[0],
): string[] {
  const size = node.shape[0] || node.inputPorts[0]?.shape?.[0] || 1;
  const portName = node.inputPorts[0]?.name;
  const resolved = portName
    ? resolveInputLabels(modelLabels, node.name, portName, node.inputPorts)
    : null;
  if (resolved && resolved.length === size) return resolved;
  return Array.from({ length: size }, (_, i) => `[${i}]`);
}

/**
 * Normalize a trial's `output` into a list of numeric output vectors so the
 * results table can always render "one labeled row per output vector" (#632),
 * whatever shape PsyNeuLink emits: a 2-D list of vectors (multi-output, e.g.
 * EGO), a single 1-D vector, or a bare scalar. Without this, a non-2-D output
 * (e.g. Cohen & Huston 1994) makes `row.map` throw and — with no ErrorBoundary
 * — unmounts the entire app (white screen, #818).
 */
function toOutputVectors(output: unknown): number[][] {
  if (!Array.isArray(output)) return [[output as number]];
  if (output.length > 0 && output.every((el) => Array.isArray(el)))
    return output as number[][];
  return [output as number[]];
}

/**
 * The shapes of the input ports a node's trial input is written for: one
 * array per port (#330). A node with several input ports (#332) gets one
 * field per port, and a trial sends one array per port.
 */
function inputPortShapes(node: InputNodeInfo): number[][] {
  if (node.inputPorts.length > 1) return node.inputPorts.map((p) => p.shape || []);
  return [node.shape];
}

/** Each input port's PsyNeuLink labels, in port order (#459). */
function inputLabelsOf(node: InputNodeInfo): PortLabel[][] {
  return nodePortLabels(node.labelsDicts, "input", inputPortShapes(node).length);
}

/** Each trial's one-hot default input, one text per port. */
function defaultTexts(nodes: InputNodeInfo[], numTrials: number): Record<string, string[][]> {
  const out: Record<string, string[][]> = {};
  for (const node of nodes) {
    out[node.varName] = Array.from({ length: numTrials }, (_, t) =>
      inputPortShapes(node).map((sh) => defaultPortText(sh, t)),
    );
  }
  return out;
}

/** #674: do typed inputs still fit these input nodes (same nodes, same ports)? */
function cellsFit(cells: Record<string, string[][]>, nodes: InputNodeInfo[]): boolean {
  if (nodes.length === 0 || Object.keys(cells).length !== nodes.length) return false;
  return nodes.every((node) => {
    const rows = cells[node.varName];
    const ports = inputPortShapes(node).length;
    return !!rows && rows.length > 0 && rows.every((row) => row.length === ports);
  });
}

/** A trial of zeros for a node, one text per port. */
function zeroTexts(node: InputNodeInfo | undefined): string[] {
  if (!node) return ["[0]"];
  return inputPortShapes(node).map((sh) => formatTensor(zeros(portShape(sh))));
}

/**
 * #674: the versions of what a run sends, published by the panel and recorded
 * by each run, so `runStaleness` can tell when they change. The inputs are
 * hashed as sent (numbers or labels), so retyping a value the same way is not
 * a change; the run settings are the execution mode and the number of trials.
 */
function inputsVersion(inputs: Record<string, TrialInput[]>): string {
  return versionOf(inputs);
}
function runSettingsVersion(executionMode: string, inputs: Record<string, TrialInput[]>): string {
  const trials = Math.max(0, ...Object.values(inputs).map((t) => t.length));
  return versionOf({ executionMode, trials });
}

interface TrialResult {
  trial: number;
  output: number[][];
  // #459: per output vector, the PsyNeuLink output labels its value matches
  // (the first is PsyNeuLink's own reading). Absent when nothing has labels.
  labels?: string[][];
}

interface RunResults {
  results: TrialResult[];
  // One name per output vector (output_CIM port), same across trials (#632).
  outputNames?: string[];
  // #459: each labelled node's output labels, per trial and output port.
  nodeOutputLabels?: Record<string, string[][][]>;
  logs: Record<string, { trials: number[]; values: number[][][] }>;
  numTrials: number;
  // #337: the version of the model this run ran (see runResultsStore).
  sourceHash?: string;
  compositionName?: string;
  // #334: seconds each trial took, aligned with `results`; absent on older
  // saved runs and empty when a compiled mode skips the per-trial hooks.
  trial_seconds?: number[];
  // #658: the value each of the controller's control signals chose, per
  // trial; absent with no controller, or when the run couldn't record them.
  controlAllocations?: {
    signals: { name: string; node: string | null; parameter: string | null }[];
    values: (number | number[] | null)[][];
  } | null;
}

// Snapshot of the inputs that actually produced a run's results, taken at
// submit time so later textarea edits don't retroactively change the per-trial
// cards (#463). `trials[t]` is the value submitted for trial t: `[0, 1]`, or
// one array per port for a node with several (#330).
interface SubmittedInput {
  name: string;
  varName: string;
  trials: Tensor[];
}

/**
 * A label still being typed isn't flagged as wrong (#542). The field being
 * typed in is "typing" until it loses focus or the typing pauses for
 * LABEL_PAUSE_MS; while it is, text that some label of its port begins with
 * (`co`, on the way to `color naming`) shows those labels as a hint instead
 * of an error. Text no label begins with is flagged at once. Run stays off
 * until every input is valid, with the reason shown either way.
 */
const LABEL_PAUSE_MS = 1000;

interface LabelTyping {
  /** The field being typed in, as `cellKey` gives it, or null. */
  cell: string | null;
  /** Mark a field as being typed in (restarting the pause), or null on blur. */
  typing: (cell: string | null) => void;
}

const LabelTypingContext = createContext<LabelTyping>({ cell: null, typing: () => {} });

function cellKey(varName: string, trial: number, port: number): string {
  return `${varName}|${trial}|${port}`;
}

/** True when this field's text may be a label still being typed. */
function heldWhileTyping(parsed: LabeledParse | undefined, key: string, typingCell: string | null): boolean {
  return typingCell === key && unfinishedLabel(parsed).length > 0;
}

export function RunPanel() {
  const dockedRight = useLayoutStore((s) => s.bottomDock === "right");
  const filePath = useModelStore((s) => s.filePath);
  const emptyModel = useEmptyModel(); // #704: a model with no nodes yet
  // #1029: run what the user is looking at. While the buffer has unsaved
  // edits this is the preview file, not the model on disk.
  const execPath = useModelStore(selectExecPath);
  const compositionNames = useModelStore((s) => s.compositionNames);
  const activeComposition = useModelStore((s) => s.activeComposition);
  // Run inputs the model declares itself (#1216); "" = the synthesized defaults.
  const inputSets = useModelStore((s) => s.inputSets);
  const [inputSetName, setInputSetName] = useState("");
  // The file the grid was last filled for, and the set chosen for it, read by
  // the effect below without re-running it: a same-file reload keeps the
  // learner's chosen set (#57).
  const gridFileRef = useRef<string | null>(null);
  const inputSetNameRef = useRef("");
  inputSetNameRef.current = inputSetName;
  // #673: the set to show once the code is re-read after a trial-set edit
  // (a set just written, or TYPED to keep the typed trials); null otherwise.
  const pendingSetRef = useRef<string | null>(null);
  // The typed trials, for keeping them across a same-file reload (#673).
  const inputCellsRef = useRef<Record<string, string[][]>>({});
  // True once the trials shown are the learner's own (typed, pasted, loaded
  // from a file or a record), not a set or the defaults: only those are kept
  // across a reload as "Typed trials" (#673).
  const typedRef = useRef(false);
  const markTyped = useCallback(() => {
    typedRef.current = true;
    setInputSetName(TYPED);
  }, []);
  const storeNodes = useModelStore((s) => s.nodes);
  const storeEdges = useModelStore((s) => s.edges);
  const modelLabels = useModelStore((s) => s.modelLabels);
  // #475: hook status of the last run — drives the degraded-support note.
  const debuggerHookAvailable = useModelStore((s) => s.debuggerHookAvailable);
  const steppingSupport = useModelStore((s) => s.steppingSupport);
  const inputGrouping = useUIStore((s) => s.inputGrouping);
  const setInputGrouping = useUIStore((s) => s.setInputGrouping);
  const [inputNodes, setInputNodes] = useState<InputNodeInfo[]>([]);
  const [numTrials, setNumTrials] = useState(5);
  // Trial inputs as text (#330): varName -> trials[] -> one text per input
  // port, in bracket notation (`[0, 1]`). Text, not numbers, so partial or
  // invalid edits survive and validation can flag them (#461); the
  // per-element grid (a setting) edits the same text a cell at a time. All
  // nodes share the trial count (numTrials), matching PsyNeuLink's single
  // input dict.
  const [inputCells, setInputCells] = useState<Record<string, string[][]>>({});
  inputCellsRef.current = inputCells;
  const inputCellGrid = useUIStore((s) => s.inputCellGrid);
  // Undo stack for trial deletion (#528): each ✕ pushes the removed trial's
  // index + per-node values so a mis-click can be reversed. Cleared whenever
  // the grid is rebuilt wholesale (model change, CSV paste).
  const [removedTrials, setRemovedTrials] = useState<
    Array<{ trial: number; values: Record<string, string[]> }>
  >([]);
  const [results, setResults] = useState<RunResults | null>(null);
  // #337: the results ran an earlier version of the open model.
  const resultsStale = useRunResults((s) => s.stale);
  const staleBecause = useRunResults((s) => s.staleBecause);
  useEffect(() => {
    watchRunStaleness();
  }, []);
  const [submitted, setSubmitted] = useState<SubmittedInput[] | null>(null);
  // #542: the field being typed in, for holding a half-typed label's error.
  const [typingCell, setTypingCell] = useState<string | null>(null);
  const pauseTimer = useRef<number | undefined>(undefined);
  const typing = useCallback((cell: string | null) => {
    window.clearTimeout(pauseTimer.current);
    setTypingCell(cell);
    if (cell) pauseTimer.current = window.setTimeout(() => setTypingCell(null), LABEL_PAUSE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(pauseTimer.current), []);
  const labelTyping = useMemo(() => ({ cell: typingCell, typing }), [typingCell, typing]);
  const [running, setRunning] = useState(false);
  // #681: Stop has been asked for the run in flight.
  const stopping = useStatusStore((s) => s.running && s.stopping);
  // #681: the trials that finished before a run was stopped.
  const [partial, setPartial] = useState<PartialTrial[] | null>(null);
  // A page that goes away (reload, close) during a run stops it (#681):
  // nobody is waiting for it, and a run that never ends would hold the model
  // engine until its time limit. A beacon still goes out as the page unloads.
  useEffect(() => {
    if (!running) return;
    const leave = () => {
      try {
        navigator.sendBeacon?.("/api/model/stop-run");
      } catch {
        // at worst the time limit ends it
      }
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [running]);
  // The Stop shortcut (⌘. on a Mac) stops the run (#681); it declines when none
  // is going, so the key goes on. Its tooltip names this platform's key.
  const stopKeys = useShortcutKeys("app.stop");
  useEffect(
    () =>
      registerCommand("run.stop", () => {
        if (!running) return false;
        void stopRun();
      }),
    [running],
  );
  // #764: execution backend for the forward run. Mirrors the Learn panel's
  // selector, but gates on `available` only — every available backend can
  // execute a forward pass; `learnable` is a training-only constraint.
  const [installModes, setInstallModes] = useState<ExecutionModeInfo[]>([]);
  const [executionMode, setExecutionMode] = useState("Python");
  const [error, setError] = useState<string | null>(null);
  // #633: the id of the failed run's full traceback, for Show details.
  const [errorId, setErrorId] = useState<string | null>(null);
  // #1101: warnings the worker reported alongside a failure. Kept out of the
  // error text so they cannot bury it, but reachable — several are substantive.
  const [runWarnings, setRunWarnings] = useState<
    { text: string; count: number } | null
  >(null);
  const [warningsOpen, setWarningsOpen] = useState(false);
  // #1101: warnings from a run that SUCCEEDED. PsyNeuLink addresses the
  // modeller through UserWarning — a scheduler condition it reinterpreted, a
  // learning target it cannot reach — and those were previously visible only
  // when something else failed. Library deprecations are counted, not shown:
  // on one real model that is 6 worth reading out of 35.
  const [modelWarnings, setModelWarnings] = useState<
    { shown: { category: string; message: string }[]; others: number } | null
  >(null);
  const [otherWarningsOpen, setOtherWarningsOpen] = useState(false);
  const [compositionName, setCompositionName] = useState<string | null>(null);
  // #763: prefer the loaded composition's own matrix (structure x install) over
  // the install-level list, which can't know that a plain Composition has no
  // PyTorch representation to execute. Falls back when a model isn't loaded yet
  // or an older backend didn't send it.
  const compositionMeta = useModelStore((s) => s.compositionMeta);
  // A per-composition entry carries `runnable`; the install-level list only has
  // `available`. Read whichever is present so one selector serves both.
  const runnableOf = (m: ExecutionModeInfo & { runnable?: boolean }) =>
    m.runnable ?? m.available;
  const executionModes = useMemo(() => {
    const perComp = compositionName ? compositionMeta[compositionName]?.executionModes : undefined;
    return perComp ?? installModes;
  }, [compositionName, compositionMeta, installModes]);

  // #894: live "Running… Xs" counter — ticks while a run is in flight so the
  // user has active feedback right at the button. Starts from the run's status
  // timestamp (set when executeRun calls setStatus). Mirrors the load-timing
  // counter the StatusBar shows for loads.
  const runStartedAt = useStatusStore((s) => s.startedAt);
  const [runTick, setRunTick] = useState(0);
  useEffect(() => {
    let active = true;
    fetch("/api/execution-modes")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setInstallModes(data.modes ?? []);
        if (data.defaultRun) setExecutionMode(data.defaultRun);
      })
      .catch(() => {
        // Selector stays hidden; runs still work on the backend default.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    setRunTick(Date.now());
    const id = window.setInterval(() => setRunTick(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);
  const runElapsedS =
    running && runStartedAt ? Math.max(0, (runTick - runStartedAt) / 1000) : 0;
  // #357: the sticky Run row's height, which grows when its controls wrap,
  // kept as the panel's scroll padding so nothing scrolls in under it.
  const [stickyRowHeight, setStickyRowHeight] = useState(0);
  const stickyRowObserver = useRef<ResizeObserver | null>(null);
  const stickyRowRef = useCallback((el: HTMLDivElement | null) => {
    stickyRowObserver.current?.disconnect();
    stickyRowObserver.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setStickyRowHeight(el.getBoundingClientRect().height));
    ro.observe(el);
    stickyRowObserver.current = ro;
  }, []);
  // The panel's own height: in a short panel (the dock dragged low, a small
  // window) a pinned Run row would leave no room to scroll the inputs into,
  // so a control there could be neither seen nor clicked. The row pins only
  // while it leaves room below it for a node's header, a trial and its Paste
  // CSV toggle; otherwise it scrolls with the rest.
  const [panelHeight, setPanelHeight] = useState(0);
  const panelObserver = useRef<ResizeObserver | null>(null);
  const panelRef = useCallback((el: HTMLDivElement | null) => {
    panelObserver.current?.disconnect();
    panelObserver.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setPanelHeight(el.clientHeight));
    ro.observe(el);
    panelObserver.current = ro;
  }, []);
  const pinRunRow = panelHeight === 0 || panelHeight - stickyRowHeight >= RUN_ROW_ROOM_BELOW;
  const runRowOffset = pinRunRow ? stickyRowHeight : 0;
  // #357: how far the run in flight has got — trials finished of the total and
  // how long the last one took — polled from the backend while it runs.
  const [runProgress, setRunProgress] = useState<RunProgress | null>(null);
  // #894: the last completed run's timing, for the "· ran in X.Xs" record.
  const lastRunTiming = useRunTimingStore((s) => s.last);

  // "Reset run state" clears every visible artifact of the previous run in a
  // single click: the local results (chart + table) and the trace stepper bar
  // (clearTrace). The canvas ✕ on TraceControls is a sibling — it only clears
  // the overlay, not the results in this panel. Issue #293.
  const resetRunState = useCallback(() => {
    setResults(null);
    setSubmitted(null);
    setError(null);
    setRunWarnings(null);
    setModelWarnings(null);
    useModelStore.getState().clearTrace();
    useRunResults.getState().clearResults();
  }, []);

  // A new model (filePath change) must start the panel clean: drop the prior
  // model's results chart/table and error. The store clears its own execution
  // trace + highlights in setFilePath; this resets the panel-local state the
  // store can't reach. Keyed on filePath alone so same-file reloads (edits,
  // collapse toggles) keep an existing run's results visible (#433).
  // Also clears the hoisted results store so the Inspector's per-node
  // Trajectory card (#465) doesn't render stale data after a model swap.
  useEffect(() => {
    setResults(null);
    setSubmitted(null);
    setError(null);
    setRunWarnings(null);
    setModelWarnings(null);
    useRunResults.getState().clearResults();
  }, [filePath]);

  // Derive input nodes from the store — no backend call needed.
  // Input nodes carry the INPUT role (serialized from get_nodes_by_role on the
  // backend, #366). We must NOT infer them from "no incoming edges": BIAS nodes
  // also have no incoming projections but are not INPUT nodes, so run() rejects
  // them (the EGO `CONTEXT [BIAS]` failure, #420).
  useEffect(() => {
    if (!filePath || compositionNames.length === 0 || storeNodes.length === 0) return;

    setCompositionName(activeComposition || compositionNames[compositionNames.length - 1]);

    // Consider top-level nodes only: skip composition group nodes and nested
    // children (parentId set).
    const candidates = storeNodes.filter(
      (node) => node.type !== "compositionNode" && !node.parentId
    );
    const collect = (node: (typeof candidates)[number]): InputNodeInfo => {
      const data = node.data as any;
      const inputPorts: InputPortInfo[] = data?.inputPorts || [];
      const shape = inputPorts[0]?.shape || [];
      return {
        name: data?.label || node.id,
        varName: data?.varName || node.id,
        shape,
        inputPorts,
        labelsDicts: data?.labelsDicts,
      };
    };

    // #1383: less a learning pathway's generated nodes. PsyNeuLink gives its
    // TARGET the INPUT role, but a run doesn't learn and takes no targets
    // (PsyNeuLink fills the TARGET with its default).
    const comp = activeComposition || compositionNames[compositionNames.length - 1];
    const profile = useModelStore.getState().compositionMeta[comp]?.learningProfile;
    const roleInputs = realInputNodes(
      candidates.map((node) => ({
        node,
        name: (node.data as any)?.label || node.id,
        roles: ((node.data as any)?.roles || []) as string[],
      })),
      profile,
    ).map((c) => c.node);

    // Fall back to the no-incoming-edges heuristic only if no node carries roles
    // (e.g. a model whose JSON predates role serialization), so the panel never
    // ends up empty.
    let inputs: InputNodeInfo[];
    if (roleInputs.length > 0) {
      inputs = roleInputs.map(collect);
    } else {
      const targetNodeIds = new Set(storeEdges.map((e) => e.target));
      inputs = candidates.filter((node) => !targetNodeIds.has(node.id)).map(collect);
    }

    setInputNodes(inputs);
    const defaults = defaultTexts(inputs, numTrials);
    // #1216: a model that declares its own run inputs opens with the first of
    // them, rather than the synthesized 1-per-trial defaults, unless that set is
    // a whole experiment (then it's in the picker, not preloaded).
    const sets = setsFor(inputSets, "run", comp, compositionNames.length);
    // A same-file reload (a parameter edited in the Inspector, a code save)
    // keeps the set the learner chose. Refilling with the first set or the
    // defaults here silently swapped the inputs under them: the Conflict
    // Monitoring walkthrough picked "incongruent", the reload from its gain
    // edit landed a moment later, and the run used the 1-per-trial defaults
    // (#57).
    const sameFile = gridFileRef.current === filePath;
    gridFileRef.current = filePath;
    const pending = pendingSetRef.current;
    const want = pending ?? inputSetNameRef.current;
    const kept = sameFile && want ? sets.find((s) => s.name === want) : undefined;
    // #673: typed trials ("Typed trials (not saved)") are kept too, node by
    // node: a reload doesn't replace what the learner typed with a set.
    const prev = inputCellsRef.current;
    // Taken once the set it names is here (or it asks to keep the typed trials).
    if (kept || pending === TYPED || !sameFile) pendingSetRef.current = null;
    const keepTyped = typedRef.current || pending === TYPED;
    if (!kept && sameFile && want === TYPED && keepTyped && inputs.some((n) => prev[n.varName])) {
      const trials = Math.max(1, ...inputs.map((n) => prev[n.varName]?.length ?? 0));
      const cells: Record<string, string[][]> = {};
      for (const n of inputs) {
        cells[n.varName] = prev[n.varName]?.length === trials
          ? prev[n.varName]
          : Array.from({ length: trials }, (_, t) => prev[n.varName]?.[t] ?? zeroTexts(n));
      }
      setInputCells(cells);
      setNumTrials(trials);
      setInputSetName(TYPED);
      return;
    }
    const declared = kept ?? preloadable(sets);
    const fromSet = declared
      ? textsFromSet(declared.inputs, inputs, (n) => inputPortShapes(n as InputNodeInfo).length)
      : null;
    if (declared && fromSet) {
      setInputCells(fromSet.texts);
      setNumTrials(fromSet.trials);
      setInputSetName(declared.name);
      typedRef.current = false;
    } else {
      // #674: a same-file reload (a code edit, a fold toggle) keeps the inputs
      // typed in, while they still fit the model's input nodes and ports.
      // Resetting them swapped the inputs under the learner and made their
      // run look out of date for a change they never made.
      setInputCells((prev) => (sameFile && cellsFit(prev, inputs) ? prev : defaults));
      setInputSetName("");
      typedRef.current = false;
    }
    setRemovedTrials([]);
  }, [filePath, compositionNames, storeNodes, storeEdges, inputSets]);

  const runSets = useMemo(
    () => setsFor(inputSets, "run", compositionName, compositionNames.length),
    [inputSets, compositionName, compositionNames.length],
  );

  // Switch the grid to a declared set. "Typed trials (not saved)" keeps the
  // trials shown, to change without changing the set in the code (#673).
  const applyInputSet = useCallback(
    (name: string) => {
      const chosen = runSets.find((s) => s.name === name);
      const fromSet = chosen
        ? textsFromSet(chosen.inputs, inputNodes, (n) => inputPortShapes(n as InputNodeInfo).length)
        : null;
      if (fromSet) {
        setInputCells(fromSet.texts);
        setNumTrials(fromSet.trials);
        setInputSetName(name);
        typedRef.current = false;
        setRemovedTrials([]);
      } else {
        markTyped();
      }
    },
    [runSets, inputNodes],
  );

  // Submit a concrete inputs dict to the backend and wire up the results. Split
  // out from handleRun so a saved run record can be re-submitted with its own
  // frozen inputs (one-click re-run, #468) without going through the live form.
  const executeRun = useCallback(
    async (inputs: Record<string, TrialInput[]>) => {
      if (!filePath || !compositionName) return;
      const { setStatus, clearStatus } = useStatusStore.getState();
      setRunning(true);
      setError(null);
      setPartial(null);
      setErrorId(null);
      setRunWarnings(null);
    setModelWarnings(null);
      setResults(null);
      setSubmitted(null);
      // A run can be stopped: after a while the bar says it is still running
      // and offers Cancel (#681).
      setStatus("Running model (this may take a few seconds)…");
      useStatusStore.getState().beginRun();
      // #337: tag the run with the source it runs, hashed once, here.
      const sourceHash = cachedSourceHash(useModelStore.getState().source);

      // #357: name the run so its progress can be asked for while it goes.
      const progressId = newRunId();
      setRunProgress(null);
      const stopPolling = pollRunProgress(progressId, setRunProgress);

      const t0 = performance.now();
      // For the activity log (#1287): started now, finished in `finally` with
      // how it went and how long it took.
      let outcome: "ok" | "failed" = "failed";
      let reason: string | null = null;
      recordActivity("run", `Run started: ${compositionName}`, { composition: compositionName, executionMode });
      try {
        const resp = await fetch("/api/model/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            file_path: execPath,
            composition_name: compositionName,
            inputs,
            execution_mode: executionMode,
            progress_id: progressId,
          }),
        });

        if (!resp.ok) {
          setErrorId(resp.headers.get(ERROR_ID_HEADER));
          const err = await resp.json();
          // #1101: detail is a plain string unless the worker also emitted
          // warnings, in which case it carries them separately so they can be
          // shown without burying the reason the run stopped.
          const detail = err?.detail;
          // #681: Stop or the run's time limit ended it; say which trial
          // and why, and keep what finished.
          const stopped = stoppedRun(detail);
          if (stopped) {
            reason = stopped.message;
            setError(reason);
            setPartial(stopped.partial);
            setRunWarnings(null);
            return;
          }
          if (detail && typeof detail === "object") {
            reason = detail.message || "Run failed";
            setError(reason);
            setRunWarnings(
              detail.warnings
                ? { text: detail.warnings, count: detail.warnings_suppressed || 0 }
                : null
            );
          } else {
            reason = detail || "Run failed";
            setError(reason);
            setRunWarnings(null);
    setModelWarnings(null);
          }
          return;
        }

        const data = await resp.json();
        // #459: also reads the pre-rename `outputLabels` key.
        data.outputNames = readOutputNames(data);
        data.sourceHash = sourceHash;
        data.compositionName = compositionName;
        data.chosenComposition = useModelStore.getState().activeComposition;
        // #674: everything this run was computed from, for the one check.
        data.computedFrom = {
          code: sourceHash,
          composition: data.chosenComposition ?? null,
          inputs: inputsVersion(inputs),
          runSettings: runSettingsVersion(executionMode, inputs),
          // #724: the weights it ran with (a later Learn or Reset changes them).
          weights: weightsVersion(data.weights),
        };
        // #540: what each trial was given, labels as typed, for Run State.
        data.trialInputs = inputs;
        outcome = "ok";
        // #672: say which weights this run used.
        const openPath = useModelStore.getState().filePath;
        if (openPath) useTrainedWeights.getState().set(openPath, data.weights);
        setResults(data);
        setModelWarnings(data.model_warnings ?? null);
        // #894: record how long the run took — client round-trip + the backend's
        // server-side run_ms — so the Run panel can show "ran in X.Xs" and each
        // pinned record below preserves its own duration across reruns.
        const runMs = performance.now() - t0;
        const serverRunMs = data.timings?.run_ms;
        useRunTimingStore.getState().setLast({
          total: runMs,
          backend: data.timings ?? null,
        });
        // Hoist results into the runResultsStore so the Inspector's per-node
        // Trajectory card (#465) and any future cross-panel views can read them
        // without prop-drilling through the panel tree.
        useRunResults.getState().setResults(data);
        // An edit made while the run was in flight already makes it stale.
        recheckRunStaleness();
        // Freeze the inputs that produced this run so later textarea edits don't
        // retroactively rewrite the per-trial cards (#463).
        // A trial given as a label (#459) shows the numbers it stood for.
        const frozen = inputNodes.map((n) => ({
          name: n.name,
          varName: n.varName,
          trials: (inputs[n.varName] || []).map((v) => resolveTrialLabels(v, inputLabelsOf(n))),
        }));
        setSubmitted(frozen);
        // Capture execution trace for graph visualization
        if (data.executionTrace && data.executionTrace.length > 0) {
          useModelStore.getState().setExecutionTrace(
            data.executionTrace,
            data.executionCounts || {},
            data.executionTrialBoundaries || [],
            // #470: pass trial count so trial nav can derive boundaries on
            // hook-less builds where the backend can't supply them.
            data.numTrials,
          );
        }
        // Capture live debugger snapshots (Phase 2A wire-up — array may be
        // empty if the PsyNeuLink build doesn't include the `_debugger` hook).
        useModelStore.getState().setDebuggerSnapshots(data.debuggerSnapshots || []);
        // #475: record whether the build that ran exposes the `_debugger` hook
        // so the run panel + trace bar can explain degraded support. Older
        // backends omit the field — treat that as unknown (null), not hook-less.
        useModelStore
          .getState()
          .setDebuggerHookAvailable(
            typeof data.debuggerHookAvailable === "boolean"
              ? data.debuggerHookAvailable
              : null,
          );
        // #767: record which mode produced this trace, so the stepping UI can
        // say what it means rather than presenting every trace as equivalent.
        useModelStore.getState().setSteppingSupport(data.steppingSupport ?? null);

        // Pin the completed run as a stable, shareable record (#468): inputs
        // are frozen above, paired with the outputs/trace they produced.
        const record: RunRecord = {
          id:
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          timestamp: new Date().toISOString(),
          modelPath: filePath,
          compositionName,
          numTrials: data.numTrials ?? frozen[0]?.trials.length ?? 0,
          inputs: inputNodes.map((n) => ({
            name: n.name,
            varName: n.varName,
            labels: inputElementLabels(n, modelLabels),
            trials: inputs[n.varName] || [],
          })),
          results: data,
          runMs, // #894: preserve this run's duration in its record
          serverRunMs,
          pnlVersion: useModelStore.getState().diagnostics?.pnlVersion,
          sourceHash,
          executionTrace: data.executionTrace || [],
          debuggerSnapshots: data.debuggerSnapshots || [],
        };
        useRunRecords.getState().addRecord(record);
      } catch (e: any) {
        reason = e.message || "Run failed";
        setError(reason);
      } finally {
        recordActivity("run", outcome === "ok" ? `Run finished: ${compositionName}` : `Run failed: ${compositionName}`, {
          composition: compositionName,
          outcome,
          durationMs: Math.round(performance.now() - t0),
          ...(reason ? { reason: String(reason).slice(0, 300) } : {}),
        });
        stopPolling();
        setRunProgress(null);
        setRunning(false);
        clearStatus();
        useStatusStore.getState().endRun();
      }
    },
    [filePath, compositionName, inputNodes, modelLabels, executionMode],
  );

  // Every trial's text checked against its port's shape (#330): what Run
  // sends, and what the editors highlight. varName -> trial -> port.
  const parsedInputs = useMemo(() => {
    const out: Record<string, LabeledParse[][]> = {};
    for (const node of inputNodes) {
      const shapes = inputPortShapes(node);
      // A port with PsyNeuLink labels also takes one of them (#459), checked
      // against the port and its shape here, before anything runs.
      const labels = inputLabelsOf(node);
      out[node.varName] = (inputCells[node.varName] || []).map((trial) =>
        shapes.map((sh, p) => parseLabeledPortInput(trial[p] ?? "", sh, labels[p] ?? [])),
      );
    }
    return out;
  }, [inputNodes, inputCells]);

  // What Run sends. Run is disabled while any input is invalid, so every
  // trial parses when it is sent. A port holding a label sends the label's
  // text (#459), so PsyNeuLink swaps it for the value itself; the node's
  // trials are always a list.
  const sentInputs = useMemo(() => {
    const inputs: Record<string, TrialInput[]> = {};
    for (const node of inputNodes) {
      inputs[node.varName] = (parsedInputs[node.varName] || []).map((ports) => {
        const sent = ports.map((r) => portSendValue(r));
        return sent.length === 1 ? sent[0] : sent;
      });
    }
    return inputs;
  }, [inputNodes, parsedInputs]);

  // #674: publish the versions of the inputs and run settings now on screen;
  // results computed from others are marked out of date. Hashing a trial set
  // takes microseconds, and the check itself waits for edits to pause.
  useEffect(() => {
    if (inputNodes.length === 0) return;
    const { setVersion } = useInputVersions.getState();
    setVersion("inputs", inputsVersion(sentInputs));
    setVersion("runSettings", runSettingsVersion(executionMode, sentInputs));
  }, [sentInputs, executionMode, inputNodes.length]);

  const handleRun = useCallback(() => {
    void executeRun(sentInputs);
  }, [sentInputs, executeRun]);

  // Load a record's frozen inputs back into the live form (so the editor
  // reflects them) without running. Shared by re-run and file import (#468).
  // Each saved trial is written back as bracket text, one per port (#330);
  // records saved before #330 hold the same 1-D vectors, so they load as is.
  const loadRecordIntoForm = useCallback((record: RunRecord) => {
    const cells: Record<string, string[][]> = {};
    for (const inp of record.inputs) {
      const node = inputNodes.find((n) => n.varName === inp.varName);
      const nPorts = node ? inputPortShapes(node).length : 1;
      cells[inp.varName] = inp.trials.map((value) =>
        portValues(value, nPorts).map((v) => inputText(v)),
      );
    }
    setInputCells(cells);
    setNumTrials(record.numTrials || record.inputs[0]?.trials.length || 1);
    markTyped();
  }, [inputNodes]);

  // Re-run a saved record: reflect its inputs in the form and submit them
  // as-is, so the result is reproduced from the frozen inputs (#468).
  const rerunRecord = useCallback(
    (record: RunRecord) => {
      loadRecordIntoForm(record);
      const inputs: Record<string, TrialInput[]> = {};
      for (const inp of record.inputs) {
        inputs[inp.varName] = inp.trials.slice();
      }
      void executeRun(inputs);
    },
    [executeRun, loadRecordIntoForm],
  );

  // Import a run file (JSON or YAML, #525) and load its inputs into the form
  // for review / re-run. Surfaces a parse error inline rather than throwing (#468).
  const importRunFile = useCallback(
    async (file: File) => {
      try {
        const record = parseRunFile(await file.text());
        loadRecordIntoForm(record);
        setError(null);
        setRunWarnings(null);
    setModelWarnings(null);
      } catch (e: any) {
        setError(e?.message || "Could not read run file");
      }
    },
    [loadRecordIntoForm],
  );

  // One port's text for one trial: the bracket field, or the grid's cells
  // joined back into it.
  const setCell = useCallback(
    (varName: string, trial: number, port: number, value: string) => {
      setInputCells((prev) => {
        const node = prev[varName];
        if (!node) return prev;
        const next = node.map((row) => row.slice());
        next[trial][port] = value;
        return { ...prev, [varName]: next };
      });
      // #673: once a trial is changed, the trials are no longer the set's.
      if (inputCellsRef.current[varName]?.[trial]?.[port] !== value) markTyped();
    },
    [],
  );

  // Trial count is shared across all input nodes (PsyNeuLink runs one input
  // dict with a consistent trial length), so add/remove operate on every node.
  const addTrial = useCallback(() => {
    setInputCells((prev) => {
      const next: Record<string, string[][]> = {};
      for (const [varName, rows] of Object.entries(prev)) {
        const node = inputNodes.find((n) => n.varName === varName);
        // #681: a copy of the last trial, not zeros: an all-zero trial can
        // leave a decision with no drift, so the run never ends.
        next[varName] = [...rows.map((r) => r.slice()), nextTrialTexts(rows, zeroTexts(node))];
      }
      return next;
    });
    setNumTrials((n) => n + 1);
    markTyped();
  }, [inputNodes]);

  const removeTrial = useCallback(
    (trial: number) => {
      const values: Record<string, string[]> = {};
      for (const [varName, rows] of Object.entries(inputCells)) {
        if (rows[trial]) values[varName] = rows[trial].slice();
      }
      setRemovedTrials((stack) => [...stack, { trial, values }]);
      setInputCells((prev) => {
        const next: Record<string, string[][]> = {};
        for (const [varName, rows] of Object.entries(prev)) {
          next[varName] = rows.filter((_, i) => i !== trial).map((r) => r.slice());
        }
        return next;
      });
      setNumTrials((n) => Math.max(1, n - 1));
      markTyped();
    },
    [inputCells],
  );

  // Reverse the most recent trial deletion: re-insert the saved row at its
  // original index in every node (clamped in case rows were added/removed
  // since). Trial count is re-derived from the grid so the floor-at-1 case in
  // removeTrial can't drift it out of sync.
  const undoRemoveTrial = useCallback(() => {
    const last = removedTrials[removedTrials.length - 1];
    if (!last) return;
    const restoredLength = (Object.values(inputCells)[0]?.length ?? 0) + 1;
    setInputCells((prev) => {
      const next: Record<string, string[][]> = {};
      for (const [varName, rows] of Object.entries(prev)) {
        const node = inputNodes.find((n) => n.varName === varName);
        const restored = (last.values[varName] ?? zeroTexts(node)).slice();
        const at = Math.min(last.trial, rows.length);
        next[varName] = [
          ...rows.slice(0, at).map((r) => r.slice()),
          restored,
          ...rows.slice(at).map((r) => r.slice()),
        ];
      }
      return next;
    });
    setNumTrials(restoredLength);
    setRemovedTrials((stack) => stack.slice(0, -1));
    markTyped();
  }, [removedTrials, inputCells, inputNodes]);

  // CSV escape hatch: parse a pasted block (newline = trial, comma = element,
  // or one array per line in bracket notation, #330) into one node's trials.
  // Comma rows are padded/truncated to the node's element width. The pasted row count
  // becomes the shared trial count, so every other node is padded (zero-filled)
  // or truncated to match — otherwise the input dict would carry mismatched
  // lengths and PsyNeuLink rejects the run.
  const applyCsv = useCallback(
    (varName: string, text: string, width: number) => {
      const node = inputNodes.find((n) => n.varName === varName);
      const shapes = node ? inputPortShapes(node) : [[width]];
      const widths = shapes.length > 1 ? shapes.map((sh) => portShape(sh)[0]) : [width];
      const rows = pastedPortRows(text, widths);
      if (rows.length === 0) return;
      const trials = rows.length;
      setInputCells((prev) => {
        const next: Record<string, string[][]> = {};
        for (const [k, prevRows] of Object.entries(prev)) {
          if (k === varName) {
            next[k] = rows;
            continue;
          }
          const node = inputNodes.find((n) => n.varName === k);
          next[k] = Array.from({ length: trials }, (_, t) =>
            prevRows[t] ? prevRows[t].slice() : zeroTexts(node),
          );
        }
        return next;
      });
      setNumTrials(trials);
      markTyped();
      // A pasted block reshapes every node's grid; stale snapshots from before
      // the paste would restore rows that no longer fit.
      setRemovedTrials([]);
    },
    [inputNodes],
  );

  // Any input that doesn't fit its port blocks the run and surfaces inline.
  const hasInvalid = useMemo(
    () => Object.values(parsedInputs).some((rows) => rows.some((ports) => ports.some((r) => !r.ok))),
    [parsedInputs],
  );
  // #674: lend "Run again" to the out-of-date notes on other views (the trace
  // bar, Run State). Stable, so registering it costs nothing per keystroke.
  const runAgainRef = useRef<() => void>(() => {});
  runAgainRef.current = () => {
    if (!running && !hasInvalid) handleRun();
  };
  useEffect(() => {
    const { setRunAgain } = useRunResults.getState();
    setRunAgain(() => runAgainRef.current());
    return () => setRunAgain(null);
  }, []);
  // #724: what the out-of-date summary in the status bar needs from this
  // view: whether it is out of date (the one check's answer, kept by
  // runStaleness), its one action, and how long the last run took.
  const lastRunMs = useRunTimingStore((s) => s.last?.total ?? null);
  const refreshRun = useCallback(() => runAgainRef.current(), []);
  useEffect(() => {
    useOutOfDate.getState().publish("run", {
      because: results && resultsStale ? staleBecause : [],
      refresh: refreshRun,
      ready: !running && !hasInvalid,
      busy: running,
      lastMs: lastRunMs,
    });
  }, [results, resultsStale, staleBecause, running, hasInvalid, lastRunMs, refreshRun]);

  // #542: an invalid input that is flagged, as opposed to a label still being
  // typed. When the only invalid input is one being typed, Run says why it is
  // off without anything showing as wrong.
  const hasFlagged = useMemo(
    () =>
      Object.entries(parsedInputs).some(([varName, rows]) =>
        rows.some((ports, t) =>
          ports.some((r, p) => !r.ok && !heldWhileTyping(r, cellKey(varName, t, p), typingCell)),
        ),
      ),
    [parsedInputs, typingCell],
  );

  // #673: what the trial-set menu needs from this tab.
  const trialSetNodes = useMemo<TrialSetNode[]>(
    () =>
      inputNodes.map((n) => {
        const labels = inputLabelsOf(n);
        return {
          varName: n.varName,
          name: n.name,
          role: "input",
          ports: inputPortShapes(n).map((sh, p) => ({
            name: n.inputPorts[p]?.name,
            size: portShape(sh).reduce((a, b) => a * b, 1),
            labels: Object.fromEntries(
              (labels[p] ?? []).filter((l) => l.value !== null).map((l) => [l.label, (l.value as number[]).flat(Infinity) as number[]]),
            ),
          })),
        };
      }),
    [inputNodes],
  );
  const typedTrials = useCallback(
    (): TrialsPayload | string =>
      hasInvalid ? "Some trials aren't valid yet: fix the inputs marked in red first." : { inputs: sentInputs },
    [hasInvalid, sentInputs],
  );
  const blankTrials = useCallback((): TrialsPayload => {
    const inputs: Record<string, TrialInput[]> = {};
    for (const n of inputNodes) {
      const ports = inputPortShapes(n).map((sh) => zeros(portShape(sh)) as TrialInput);
      inputs[n.varName] = [ports.length === 1 ? ports[0] : ports];
    }
    return { inputs };
  }, [inputNodes]);
  // Trials read from a file go into the grid as typed trials, not saved.
  const loadParsed = useCallback(
    (parsed: ParsedTrials) => {
      const cells: Record<string, string[][]> = {};
      for (const n of inputNodes) {
        const nPorts = inputPortShapes(n).length;
        cells[n.varName] = (parsed.inputs[n.varName] ?? []).map((v) => portValues(v, nPorts).map((x) => inputText(x)));
      }
      setInputCells(cells);
      setNumTrials(parsed.trials);
      markTyped();
      setRemovedTrials([]);
    },
    [inputNodes],
  );
  // The Inspector's "Open in the Run tab" (#673).
  const setRequest = useTrialSetRequest((s) => s.request);
  useEffect(() => {
    if (setRequest?.kind !== "run" || !runSets.some((s) => s.name === setRequest.name)) return;
    applyInputSet(setRequest.name);
    useTrialSetRequest.getState().done();
  }, [setRequest, runSets, applyInputSet]);

  if (!filePath) {
    return (
      <div style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-13)" }}>
        Load a model to run it.
      </div>
    );
  }

  if (emptyModel) return <EmptyModelNotice to="run" />; // #704

  return (
    <LabelTypingContext.Provider value={labelTyping}>
    <div
      ref={panelRef}
      data-testid="run-panel"
      data-run-row-pinned={pinRunRow ? "true" : "false"}
      style={{
        // No vertical padding on the scroll container: the sticky Inputs
        // header pins to top:0 of this box, so any top padding here would
        // leave a band above the header where input content shows through
        // (#498). Vertical spacing lives on the inner wrapper instead.
        padding: "0 16px",
        overflow: "auto",
        height: "100%",
        fontSize: "var(--pnv-fs-13)",
      }}
    >
      {/* #533: docked on the right, the inputs and the results stack in one column. */}
      <div
        data-testid="run-columns"
        data-stacked={dockedRight ? "true" : "false"}
        style={{ display: "flex", flexDirection: dockedRight ? "column" : "row", gap: 16, flexWrap: "wrap", padding: "12px 0" }}
      >
        {/* Input configuration. #357: anything in it scrolled into view — a
            node's header, a focused trial input — stops below the sticky Run
            row, not under it. Only this column: the row is sticky inside it,
            so it never covers the results, and a trial card scrolled into
            view while stepping should not stop short of it. */}
        <div
          className="pnv-run-inputs"
          // #533: stacked, each column takes the panel's width and no more.
          style={{ minWidth: dockedRight ? 0 : 250, ...(dockedRight ? { width: "100%" } : {}), ["--run-sticky-row-h" as string]: `${runRowOffset}px` }}
        >
          {/* Header + Run Model button live in a sticky strip at the top of
              the Run panel so the button is always reachable without scrolling
              past a tall list of input textareas. */}
          <div
            ref={stickyRowRef}
            data-testid="run-sticky-row"
            style={{
              position: pinRunRow ? "sticky" : "static",
              top: 0,
              background: "var(--pnv-surface)",
              zIndex: 2,
              paddingBottom: 6,
              borderBottom: "1px solid var(--pnv-border-faint)",
              marginBottom: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                // #533: in the narrower right-hand dock the controls wrap;
                // #673: and wherever the trial-set controls don't fit.
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 6,
              }}
            >
              {/* #109: the row's controls stand as tall as Reset and Run Model
                  (the compact size): each group stretches to the row, the
                  text keeping its size. */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, alignSelf: "stretch" }}>
                <span style={{ fontSize: "var(--pnv-fs-12)", fontWeight: 600, color: "var(--pnv-text-body)" }}>
                  Inputs
                </span>
                {inputNodes.length > 0 && (
                  <GroupingToggle value={inputGrouping} onChange={setInputGrouping} />
                )}
                {/* #673: always shown, with the sets in the code and the typed trials. */}
                <TrialSetBar
                  kind="run"
                  testId="run-input-set"
                  sets={runSets}
                  value={inputSetName}
                  onChoose={applyInputSet}
                  onExpect={(name) => {
                    pendingSetRef.current = name;
                  }}
                  composition={compositionName}
                  nodes={trialSetNodes}
                  typed={typedTrials}
                  blank={blankTrials}
                  onLoad={loadParsed}
                  disabled={running}
                  labelStyle={RUN_ROW_LABEL}
                  selectStyle={{ ...RUN_ROW_SELECT, fontSize: "var(--pnv-fs-12)" }}
                />
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", alignSelf: "stretch" }}>
                {executionModes.length > 0 && (
                  <label
                    data-testid="run-backend"
                    style={{ ...RUN_ROW_LABEL }}
                    data-tip={
                      executionModes.find((m) => m.id === executionMode)?.reason ??
                      "Execution mode used for this run"
                    }
                  >
                    Execution mode
                    <select
                      value={executionMode}
                      onChange={(e) => setExecutionMode(e.target.value)}
                      disabled={running}
                      style={RUN_ROW_SELECT}
                    >
                      {executionModes.map((m) => (
                        <option
                          key={m.id}
                          value={m.id}
                          disabled={!runnableOf(m)}
                          title={m.reason ?? undefined}
                        >
                          {m.label}
                          {runnableOf(m) ? "" : !m.available ? " — unavailable" : " — not supported"}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Button
                  kind="secondary" size="compact"
                  onClick={resetRunState}
                  disabled={running || !results}
                  style={{ whiteSpace: "nowrap" }}
                  data-tip="Clear results, trace bar, and per-trial highlight"
                >
                  Reset
                </Button>
                <Button
                  kind="primary" size="compact"
                  onClick={handleRun}
                  disabled={running || hasInvalid}
                  data-tip={
                    hasFlagged
                      ? "Fix the highlighted inputs first"
                      : hasInvalid
                        ? "Finish typing the label first"
                        : undefined
                  }
                  style={{ whiteSpace: "nowrap" }}
                >
                  {running
                    ? `Running… ${runElapsedS.toFixed(1)}s`
                    : "Run Model"}
                </Button>
                {/* #681: a run that never ends can be stopped (also ⌘.). */}
                {running && (
                  <Button
                    kind="secondary" size="compact"
                    data-testid="run-stop"
                    onClick={() => void stopRun()}
                    disabled={stopping}
                    data-tip={`Stop the run (${stopKeys})`}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {stopping ? "Stopping…" : "Stop"}
                  </Button>
                )}
                {/* #357: live trial progress beside the running counter. */}
                {running && runProgress && runProgress.trial > 0 && (
                  <span
                    data-testid="run-trial-progress"
                    data-tip={`Trial ${runProgress.trial} of ${runProgress.total} finished${
                      runProgress.seconds != null ? ` in ${runProgress.seconds.toFixed(2)} s` : ""
                    }`}
                    style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-secondary)", whiteSpace: "nowrap" }}
                  >
                    {formatRunProgress(runProgress)}
                  </span>
                )}
                {/* Screen readers hear the trial count as it changes (the
                    visible text above is not a live region: it comes and
                    goes, and its seconds change too often to read out). */}
                <span role="status" data-testid="run-trial-progress-live" className="pnv-sr-only">
                  {running && runProgress && runProgress.trial > 0
                    ? `Trial ${runProgress.trial} of ${runProgress.total} finished`
                    : ""}
                </span>
              </div>
            </div>
            <div style={{ marginTop: -4, marginBottom: 4 }}>
              <TrialSetHint kind="run" />
            </div>
            {/* #672: which weights this Run uses, for a model that can learn. */}
            <TrainedWeightsLine tab="run" />
            {error && (
              <div
                role="alert"
                style={{
                  padding: 8,
                  background: "var(--pnv-danger-tint)",
                  color: "var(--pnv-danger)",
                  borderRadius: 4,
                  fontSize: "var(--pnv-fs-12)",
                }}
              >
                {error}
                {partial && (
                  <PartialResults partial={partial} />
                )}
                <ErrorDetailsToggle key={errorId ?? ""} errorId={errorId} />
              </div>
            )}
            {runWarnings && (
              <div style={{ marginTop: 6 }}>
                <button
                  onClick={() => setWarningsOpen((v) => !v)}
                  aria-expanded={warningsOpen}
                  style={{
                    fontSize: "var(--pnv-fs-11)",
                    padding: "2px 8px",
                    border: "1px solid var(--pnv-warning-border)",
                    borderRadius: 3,
                    background: "var(--pnv-warning-tint)",
                    color: "var(--pnv-warning-text)",
                    cursor: "pointer",
                  }}
                >
                  {warningsOpen ? "Hide" : "Show"} {runWarnings.count}{" "}
                  {runWarnings.count === 1 ? "warning" : "warnings"}
                </button>
                {warningsOpen && (
                  <pre
                    style={{
                      marginTop: 4,
                      padding: 8,
                      background: "var(--pnv-warning-tint)",
                      border: "1px solid var(--pnv-warning-border)",
                      borderRadius: 4,
                      fontSize: "var(--pnv-fs-11)",
                      color: "var(--pnv-warning-text)",
                      maxHeight: 220,
                      overflow: "auto",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    {runWarnings.text}
                  </pre>
                )}
            {modelWarnings && modelWarnings.shown.length > 0 && (
              <div style={{ marginTop: 6 }}>
                {modelWarnings.shown.map((w, i) => (
                  <div
                    key={i}
                    style={{
                      display: "flex",
                      gap: 6,
                      padding: "4px 8px",
                      marginBottom: 2,
                      background: "var(--pnv-warning-tint)",
                      border: "1px solid var(--pnv-warning-border)",
                      borderRadius: 3,
                      fontSize: "var(--pnv-fs-11)",
                      color: "var(--pnv-warning-text)",
                      lineHeight: 1.45,
                    }}
                  >
                    <span aria-hidden="true">&#9888;</span>
                    <span>{w.message}</span>
                  </div>
                ))}
                {modelWarnings.others > 0 && (
                  <div style={{ marginTop: 2 }}>
                    <Button
                      kind="small"
                      onClick={() => setOtherWarningsOpen((v) => !v)}
                      aria-expanded={otherWarningsOpen}
                    >
                      {otherWarningsOpen ? "Hide" : "Show"} {modelWarnings.others}{" "}
                      library {modelWarnings.others === 1 ? "warning" : "warnings"}
                    </Button>
                    {otherWarningsOpen && (
                      <div style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", marginTop: 3, paddingLeft: 4 }}>
                        Deprecation and future-version notices from PsyNeuLink's
                        dependencies. Nothing in your model causes these.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
              </div>
            )}
            {hasFlagged && !error && (
              <div style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-danger)", marginTop: 2 }}>
                Some inputs don't fit their node: fix the highlighted ones to run.
              </div>
            )}
            {hasInvalid && !hasFlagged && !error && (
              <div
                data-testid="run-inputs-unfinished"
                style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-muted)", marginTop: 2 }}
              >
                Finish typing the label to run.
              </div>
            )}
            {removedTrials.length > 0 && (
              <div
                role="status"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 4,
                  padding: "4px 8px",
                  background: "var(--pnv-primary-tint)",
                  border: "1px solid var(--pnv-primary-tint-border)",
                  borderRadius: 4,
                  fontSize: "var(--pnv-fs-11)",
                  color: "var(--pnv-text-body)",
                }}
              >
                <span>
                  Trial {removedTrials[removedTrials.length - 1].trial + 1} removed
                  {removedTrials.length > 1 ? ` (+${removedTrials.length - 1} earlier)` : ""}
                </span>
                <Button
                  kind="small"
                  onClick={undoRemoveTrial}
                  data-tip="Restore the removed trial's values in every input node"
                >
                  Undo
                </Button>
              </div>
            )}
          </div>

          {inputGrouping === "byNode" ? (
            inputNodes.map((node) => (
              <InputNodeEditor
                key={node.varName}
                node={node}
                labels={inputElementLabels(node, modelLabels)}
                cells={inputCells[node.varName] || []}
                parsed={parsedInputs[node.varName] || []}
                cellGrid={inputCellGrid}
                onCell={setCell}
                onRemoveTrial={removeTrial}
                onApplyCsv={applyCsv}
                stickyTop={runRowOffset}
              />
            ))
          ) : (
            <TrialGroupedEditor
              nodes={inputNodes}
              labelsByVar={Object.fromEntries(
                inputNodes.map((n) => [n.varName, inputElementLabels(n, modelLabels)]),
              )}
              cells={inputCells}
              parsed={parsedInputs}
              cellGrid={inputCellGrid}
              onCell={setCell}
              onRemoveTrial={removeTrial}
            />
          )}
          {inputNodes.length > 0 && (
            <Button
              kind="small" size="tall"
              onClick={addTrial}
              style={{ marginTop: 2 }}
              data-tip="Append a trial row to every input node"
            >
              + Add trial
            </Button>
          )}
        </div>

        {/* Results */}
        {results && (
          <div style={dockedRight ? { width: "100%", minWidth: 0 } : { flex: 1, minWidth: 300 }}>
            <div
              style={{
                fontSize: "var(--pnv-fs-12)",
                fontWeight: 600,
                color: "var(--pnv-text-body)",
                marginBottom: 6,
                borderBottom: "1px solid var(--pnv-border-faint)",
                paddingBottom: 3,
              }}
            >
              Results ({results.numTrials} trials)
              {/* #894: a muted record of how long the last run took, mirroring
                  the "loaded in X.Xs" figure the load path shows. */}
              {lastRunTiming && (
                <span
                  style={{ fontWeight: 400, color: "var(--pnv-text-faint)", marginLeft: 6 }}
                  data-tip={
                    lastRunTiming.backend?.run_ms != null
                      ? `server run ${(lastRunTiming.backend.run_ms / 1000).toFixed(1)}s`
                      : undefined
                  }
                >
                  · ran in {(lastRunTiming.total / 1000).toFixed(1)}s
                </span>
              )}
            </div>

            {/* #337, #674: something this run was computed from changed (the
                code, the composition, the inputs or the run settings). The
                results stay, dimmed, until a re-run, or Undo back to the
                state that ran. */}
            {resultsStale && (
              <OutOfDateNote
                because={staleBecause}
                onRefresh={handleRun}
                disabled={running || hasInvalid}
                testId="stale-results-warning"
              />
            )}
            <div
              data-testid="run-results-body"
              data-stale={resultsStale ? "true" : "false"}
              style={resultsStale ? STALE_STYLE : undefined}
            >
            {/* #766: the concrete PsyNeuLink call this run made. */}
            <PnlCallLine
              call={(results as { pnlCall?: string }).pnlCall}
              reason={(results as { executionModeReason?: string | null }).executionModeReason}
            />

            {/* #462/#463: per-trial IN→OUT cards are the default post-run view.
                Each card pairs the inputs submitted for a trial with every
                node's value for that trial, labeled per element. Clicking a
                card jumps the trace stepper to that trial's first step. */}
            {/* #475: explain degraded support when the run came from a build
                without the `_debugger` hook, so the missing per-node value
                pill / snapshots read as "unsupported on this build" rather
                than broken. */}
            {debuggerHookAvailable === false && <HookSupportNote />}
            {steppingSupport && steppingSupport.level !== "full" && (
              <SteppingSupportNote level={steppingSupport.level} reason={steppingSupport.reason} />
            )}
            {(results as { capture?: CaptureInfo }).capture && (
              <CaptureNote capture={(results as { capture?: CaptureInfo }).capture!} />
            )}
            <TrialOutputs results={results} submitted={submitted} />

            {/* #467: Plotly trial-by-trial line charts are no longer the
                default view. They conflate every (node × element) onto a
                single axis and answer "value as a function of trial number,"
                which isn't the question most users are asking after a run.
                Until the new defaults (#462 per-trial labeled outputs,
                #465 per-node trajectories) land, the line charts remain
                reachable behind this collapsed section so existing users
                aren't cut off. */}
            <DisclosureDetails
              style={{ marginTop: 12 }}
              summaryStyle={{
                fontSize: "var(--pnv-fs-12)",
                color: "var(--pnv-text-muted)",
                cursor: "pointer",
                fontWeight: 500,
              }}
              summary="Trial-by-trial line charts"
            >
              <ResultsChart results={results} />
            </DisclosureDetails>

            {/* Live debugger snapshots (Phase 2B of #247). Visible only when
                the run actually captured any — keeps the UI clean for older
                PsyNeuLink builds that don't ship the `_debugger` hook. */}
            <DebuggerSnapshotTable />

            {/* Collapsible table of the results (#335: was "Raw data", then "Results") */}
            <DisclosureDetails
              style={{ marginTop: 12 }}
              summaryTestId="run-results-table-toggle"
              summaryStyle={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", cursor: "pointer" }}
              summary="Results table"
            >
              <table
                style={{
                  fontSize: "var(--pnv-fs-11)",
                  borderCollapse: "collapse",
                  marginTop: 4,
                  width: "100%",
                  fontFamily: "var(--pnv-font-mono)",
                }}
              >
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: "3px 6px", borderBottom: "1px solid var(--pnv-border-light)", color: "var(--pnv-text-muted)" }}>
                      Trial
                    </th>
                    <th style={{ textAlign: "left", padding: "3px 6px", borderBottom: "1px solid var(--pnv-border-light)", color: "var(--pnv-text-muted)" }}>
                      Output
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.results.map((r) => (
                    <tr key={r.trial}>
                      {/* 1-indexed for display, raw on hover. #336 gap 5. */}
                      <td
                        style={{ padding: "2px 6px", color: "var(--pnv-text-secondary)" }}
                        data-tip={`trial_num=${r.trial}`}
                      >
                        {r.trial + 1}
                      </td>
                      {/* One labeled row per output vector (output_CIM port),
                          so multi-output models (e.g. EGO) read clearly instead
                          of as one anonymous nested array. #632. */}
                      <td style={{ padding: "2px 6px" }}>
                        {toOutputVectors(r.output).map((row, i) => (
                          <div key={i} style={{ whiteSpace: "nowrap" }}>
                            <span style={{ color: "var(--pnv-text-hint)" }}>
                              {results.outputNames?.[i] ?? `output[${i}]`}:
                            </span>{" "}
                            {formatTensor(row, 4)}
                            {/* #459: the value's PsyNeuLink output label. */}
                            <OutputLabelTag
                              labels={resultVectorLabels(r, i)}
                              testId={`run-results-label-${r.trial + 1}-${i}`}
                            />
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DisclosureDetails>
            </div>
          </div>
        )}
      </div>

      <RecentRunsList onRerun={rerunRecord} onImport={importRunFile} running={running} />
    </div>
    </LabelTypingContext.Provider>
  );
}

/**
 * #475: shown after a run on a PsyNeuLink build without the `_debugger` hook.
 * The per-node value pill and debugger snapshots need the hook; trial nav
 * falls back to an even split (#470). Points the user at Settings to switch
 * to the jonhanke-nam fork for full support.
 */
// #768: what the run actually captured. Only rendered when it differs from
// "everything" — a note that always says "nothing was dropped" is noise.
interface CaptureInfo {
  nodesLogged: number;
  nodesAvailable: number;
  snapshots: number;
  snapshotsDropped: { parameterSetting: number; global: number };
  truncated: boolean;
  /** #768: autodiff runs synthesize values from the torch wrappers rather than
   *  logging them via the scheduler, so "not captured" would be the wrong word
   *  for whatever the wrappers don't expose. */
  synthesized?: boolean;
  caps: { parameterSetting: number; global: number };
}

function CaptureNote({ capture }: { capture: CaptureInfo }) {
  const partialNodes = capture.nodesLogged < capture.nodesAvailable;
  if (!capture.truncated && !partialNodes) return null;

  const dropped =
    capture.snapshotsDropped.parameterSetting + capture.snapshotsDropped.global;
  const kept = capture.snapshots;
  const pct = dropped > 0 ? Math.round((kept / (kept + dropped)) * 100) : 100;

  return (
    <div
      style={{
        margin: "0 0 8px",
        padding: "6px 9px",
        fontSize: "var(--pnv-fs-11)",
        lineHeight: 1.4,
        color: "var(--pnv-warning-text)",
        background: "var(--pnv-warning-tint)",
        border: "1px solid var(--pnv-warning-border)",
        borderRadius: 4,
      }}
    >
      {capture.truncated && (
        <div>
          <strong>Trace truncated</strong> — kept {kept.toLocaleString()} of{" "}
          {(kept + dropped).toLocaleString()} snapshots ({pct}%).{" "}
          {capture.snapshotsDropped.parameterSetting > 0 && (
            <>
              {capture.snapshotsDropped.parameterSetting.toLocaleString()} parameter-setting
              snapshots were dropped at the {capture.caps.parameterSetting.toLocaleString()} cap,
              which protects trial and execution-set capture from being crowded out.
            </>
          )}
        </div>
      )}
      {partialNodes && (
        <div style={{ marginTop: capture.truncated ? 4 : 0 }}>
          {capture.synthesized ? (
            <>
              Values for {capture.nodesLogged} of {capture.nodesAvailable} nodes — the rest
              aren't exposed by the PyTorch wrappers this run was reconstructed from.
            </>
          ) : (
            <>
              Logging {capture.nodesLogged} of {capture.nodesAvailable} nodes — values for the
              rest were not captured.
            </>
          )}
        </div>
      )}
    </div>
  );
}

// #767: stepping means different things per execution mode — reconstructed on
// the torch path, absent under LLVM. A trace that doesn't say which it is
// invites reading a reconstruction as a recording.
function SteppingSupportNote({ level, reason }: { level: string; reason: string | null }) {
  const degraded = level === "degraded";
  return (
    <div
      style={{
        margin: "0 0 8px",
        padding: "6px 9px",
        fontSize: "var(--pnv-fs-11)",
        lineHeight: 1.4,
        color: degraded ? "var(--pnv-warning-text)" : "var(--pnv-primary-text-on-tint)",
        background: degraded ? "var(--pnv-warning-tint)" : "var(--pnv-primary-tint)",
        border: `1px solid ${degraded ? "var(--pnv-warning-border)" : "var(--pnv-primary-tint-border)"}`,
        borderRadius: 4,
      }}
    >
      <strong>{degraded ? "Stepping unavailable" : "Stepping is reconstructed"}</strong>
      {reason ? ` — ${reason}` : null}
    </div>
  );
}

function HookSupportNote() {
  return (
    <div
      style={{
        margin: "0 0 8px",
        padding: "6px 9px",
        fontSize: "var(--pnv-fs-11)",
        lineHeight: 1.4,
        color: "var(--pnv-warning-text)",
        background: "var(--pnv-warning-tint)",
        border: "1px solid var(--pnv-warning-border)",
        borderRadius: 4,
      }}
    >
      Basic debugging support: this PsyNeuLink build has no <code>_debugger</code>{" "}
      hook, so per-node values and execution snapshots are unavailable and trial
      stepping uses an estimated split. Switch the install to the{" "}
      <code>jonhanke-nam</code> fork (Settings ▸ Developer ▸ PsyNeuLink details) for full support.
    </div>
  );
}

// Export a run record as a sidecar (#468). JSON is the default because the
// record is meant to be read back in (re-run, and eventually parameter-fitting
// ingestion, #512); YAML is offered as a human-readable variant for hand-editing
// or diffing a tuning run (#525). Both carry the same `psyneuview-run/v1` payload.
// Filename: <model>.run.<timestamp>.{json,yaml}.
function downloadRunRecord(record: RunRecord, format: "json" | "yaml" = "json") {
  const payload = { format: "psyneuview-run/v1", ...record };
  const base =
    record.modelPath.split("/").pop()?.replace(/\.py$/, "") || "model";
  const ts = record.timestamp.replace(/[:.]/g, "-");
  if (format === "yaml") {
    void exportAndTell(
      "the run",
      `${base}.run.${ts}.yaml`,
      yaml.dump(payload),
      "application/yaml",
    );
  } else {
    void exportAndTell(
      "the run",
      `${base}.run.${ts}.json`,
      JSON.stringify(payload, null, 2),
      "application/json",
    );
  }
}

// The run's results as CSV, with each value's PsyNeuLink output label (#459).
function downloadResultsCsv(record: RunRecord) {
  const base = record.modelPath.split("/").pop()?.replace(/\.py$/, "") || "model";
  const ts = record.timestamp.replace(/[:.]/g, "-");
  const results = record.results as RunResults | null;
  if (!results?.results) return;
  void exportAndTell("the results", `${base}.results.${ts}.csv`, resultsCsv(results), "text/csv");
}

// Parse an imported run file back into a record. Accepts both JSON and YAML
// (#525): JSON is a strict subset of YAML, so a single YAML parse handles both
// — but we try JSON first to keep its sharper error for malformed JSON. Validates
// the minimum shape (labeled inputs with numeric trial vectors) so a stray file
// fails loudly rather than silently loading nothing (#468).
function parseRunFile(text: string): RunRecord {
  let obj: any;
  try {
    obj = JSON.parse(text);
  } catch {
    try {
      obj = yaml.load(text);
    } catch {
      throw new Error("Run file is not valid JSON or YAML");
    }
  }
  if (
    !obj ||
    !Array.isArray(obj.inputs) ||
    obj.inputs.some((i: any) => !Array.isArray(i?.trials))
  ) {
    throw new Error("Not a PsyNeuView run file (no inputs found)");
  }
  return obj as RunRecord;
}

// Recent-runs history (#468). Each completed run is pinned here with its frozen
// inputs; rows re-run (reproduce from those inputs), export a JSON sidecar, or
// drop off. An Import affordance loads a shared run file's inputs into the form.
/**
 * The open model's source hash, recomputed only after edits pause (#357), and
 * not at all while there are no saved runs to compare with: typing must not
 * pay for it (the #337 rule).
 */
function useOpenSourceHash(enabled: boolean): string | null {
  const source = useModelStore((s) => s.source);
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(() => setHash(cachedSourceHash(source)), CHECK_DELAY_MS);
    return () => clearTimeout(id);
  }, [enabled, source]);
  return enabled ? hash : null;
}

/** One saved run's line saying whether it ran the model as it is now (#357). */
function RecordVersionNote({
  record,
  openPath,
  openSourceHash,
}: {
  record: RunRecord;
  openPath: string | null;
  openSourceHash: string | null;
}) {
  const v = recordVersion(record, openPath, openSourceHash);
  if (!v) return null;
  const text =
    v === "matches" ? "Matches the open file"
      : v === "earlier" ? "From an earlier version"
        : "From another file";
  const title =
    v === "matches" ? "This run ran the model exactly as it is open now"
      : v === "earlier" ? "The model has been edited since this run; re-running uses the current version"
        : `This run ran ${record.modelPath}`;
  return (
    <div
      data-testid="run-record-version"
      data-version={v}
      data-tip={title}
      style={{
        fontSize: "var(--pnv-fs-10)",
        color: v === "matches" ? "var(--pnv-text-faint)" : "var(--pnv-warning-text)",
      }}
    >
      {text}
    </div>
  );
}

function RecentRunsList({
  onRerun,
  onImport,
  running,
}: {
  onRerun: (record: RunRecord) => void;
  onImport: (file: File) => void;
  running: boolean;
}) {
  const records = useRunRecords((s) => s.records);
  const removeRecord = useRunRecords((s) => s.removeRecord);
  const clearRecords = useRunRecords((s) => s.clear);
  const openSourceHash = useOpenSourceHash(records.length > 0);
  const openPath = useModelStore((s) => s.filePath);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div style={{ marginTop: 16, paddingTop: 8, borderTop: "1px solid var(--pnv-border-faint)" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 6,
        }}
      >
        <span style={{ fontSize: "var(--pnv-fs-12)", fontWeight: 600, color: "var(--pnv-text-body)" }}>
          Recent runs{records.length ? ` (${records.length})` : ""}
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          <Button
            kind="small" size="tall"
            onClick={() => fileRef.current?.click()}
            data-tip="Load inputs from an exported run file (JSON or YAML)"
          >
            Import
          </Button>
          {records.length > 0 && (
            <Button kind="small" size="tall" onClick={clearRecords} data-tip="Clear the recent-runs history">
              Clear
            </Button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".json,.yaml,.yml,application/json,application/yaml"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImport(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {records.length === 0 ? (
        <div style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)" }}>
          No runs yet — run the model to pin a record here.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {records.map((r) => {
            const when = new Date(r.timestamp);
            const inputSummary = r.inputs
              .map((i) => i.name)
              .slice(0, 3)
              .join(", ");
            return (
              <div
                key={r.id}
                data-tip={`Saved run — ${r.compositionName}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  border: "1px solid var(--pnv-border-faint)",
                  borderRadius: 4,
                  padding: "5px 8px",
                  background: "var(--pnv-surface-muted)",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-body)" }}>
                    {r.compositionName}{" "}
                    <span style={{ color: "var(--pnv-text-faint)" }}>
                      · {r.numTrials} trial{r.numTrials === 1 ? "" : "s"}
                      {/* #894: per-run duration, preserved across reruns. */}
                      {typeof r.runMs === "number" && (
                        <span
                          data-tip={
                            typeof r.serverRunMs === "number"
                              ? `server run ${(r.serverRunMs / 1000).toFixed(1)}s`
                              : undefined
                          }
                        >
                          {" "}
                          · {(r.runMs / 1000).toFixed(1)}s
                        </span>
                      )}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: "var(--pnv-fs-10)",
                      color: "var(--pnv-text-faint)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {when.toLocaleTimeString()} · {inputSummary}
                  </div>
                  <RecordVersionNote
                    record={r}
                    openPath={openPath}
                    openSourceHash={openSourceHash}
                  />
                </div>
                <Button
                  kind="small" size="tall"
                  onClick={() => onRerun(r)}
                  disabled={running}
                  data-tip="Re-run this saved input set"
                  style={{ whiteSpace: "nowrap" }}
                >
                  Re-run
                </Button>
                <div
                  data-tip="Export this run — JSON (re-import / fitting ingestion) or YAML (human-readable)"
                  style={{
                    display: "inline-flex",
                    border: "1px solid var(--pnv-border-light)",
                    borderRadius: 4,
                    overflow: "hidden",
                  }}
                >
                  <span
                    style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", padding: "3px 6px", alignSelf: "center" }}
                  >
                    Export
                  </span>
                  <button
                    onClick={() => downloadRunRecord(r, "json")}
                    data-tip="Export this run as JSON"
                    style={{
                      fontSize: "var(--pnv-fs-11)",
                      padding: "3px 8px",
                      border: "none",
                      borderLeft: "1px solid var(--pnv-border-faint)",
                      background: "var(--pnv-surface)",
                      color: "var(--pnv-text-secondary)",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    JSON
                  </button>
                  <button
                    onClick={() => downloadRunRecord(r, "yaml")}
                    data-tip="Export this run as YAML"
                    style={{
                      fontSize: "var(--pnv-fs-11)",
                      padding: "3px 8px",
                      border: "none",
                      borderLeft: "1px solid var(--pnv-border-faint)",
                      background: "var(--pnv-surface)",
                      color: "var(--pnv-text-secondary)",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    YAML
                  </button>
                  <button
                    onClick={() => downloadResultsCsv(r)}
                    data-tip="Export this run's results as CSV: one row per trial and output, with its label"
                    style={{
                      fontSize: "var(--pnv-fs-11)",
                      padding: "3px 8px",
                      border: "none",
                      borderLeft: "1px solid var(--pnv-border-faint)",
                      background: "var(--pnv-surface)",
                      color: "var(--pnv-text-secondary)",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    CSV
                  </button>
                </div>
                <Button
                  kind="small" size="icon"
                  className="pnv-remove-x"
                  onClick={() => removeRecord(r.id)}
                  data-tip="Remove this run from history"
                  aria-label="Remove this run from history"
                >
                  ✕
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Per-trial input editor for one input node (#461, #330): each trial is a
// row holding the trial's input in bracket notation, `[0, 1]`, one field per
// input port, validated against the port's shape. With the per-element grid
// setting on, each element has its own labelled box instead, as before #330.
// Paste CSV fills every trial at once. Add-trial lives in the parent (shared
// trial count).
/** Room the pinned Run row must leave below it: a node's header, one trial
 * row and the Paste CSV toggle. The default dock leaves about 80 px. */
const RUN_ROW_ROOM_BELOW = 64;

function InputNodeEditor({
  node,
  labels,
  cells,
  parsed,
  cellGrid,
  onCell,
  onRemoveTrial,
  onApplyCsv,
  stickyTop,
}: {
  node: InputNodeInfo;
  labels: string[];
  cells: string[][];
  parsed: LabeledParse[][];
  cellGrid: boolean;
  onCell: (varName: string, trial: number, port: number, value: string) => void;
  onRemoveTrial: (trial: number) => void;
  onApplyCsv: (varName: string, text: string, width: number) => void;
  /** The sticky Run row's height: the header pins just below it (#363). */
  stickyTop: number;
}) {
  const [csvText, setCsvText] = useState("");
  const width = labels.length;
  // The sticky header's height, which grows when its text wraps: anything
  // in this node's box scrolled into view (Paste CSV, a trial's boxes)
  // stops below the header as well as the Run row, never under it.
  const [headerHeight, setHeaderHeight] = useState(0);
  const headerObserver = useRef<ResizeObserver | null>(null);
  const headerRef = useCallback((el: HTMLLabelElement | null) => {
    headerObserver.current?.disconnect();
    headerObserver.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeaderHeight(el.getBoundingClientRect().height));
    ro.observe(el);
    headerObserver.current = ro;
  }, []);
  return (
    <div
      className="pnv-run-node"
      style={{ marginBottom: 12, ["--run-node-header-h" as string]: `${headerHeight}px` }}
      data-testid={`run-input-${node.name}`}
    >
      {/* #363: the header sticks just below the sticky Run row while this
          node's trials scroll past; it stays inside this node's box, so the
          next node's header pushes it up. A solid background keeps rows from
          showing through, and padding (not margin) below it keeps the
          layout the same while covering the gap under the text. */}
      <label
        ref={headerRef}
        className="pnv-run-node-header"
        data-testid={`run-input-header-${node.name}`}
        style={{
          fontSize: "var(--pnv-fs-12)",
          color: "var(--pnv-text-secondary)",
          display: "block",
          paddingBottom: 3,
          position: "sticky",
          top: stickyTop,
          background: "var(--pnv-surface)",
          zIndex: 1,
        }}
      >
        {node.name}
        <PortNameTag node={node} />{" "}
        <span style={{ color: "var(--pnv-text-faint)" }}>
          {node.inputPorts.length > 1
            ? `[${node.inputPorts.length} ports: ${node.inputPorts
                .map((p) => `${p.name} ${portShape(p.shape).join("×")}`)
                .join(", ")}]`
            : `[${width} element${width === 1 ? "" : "s"}${elementNames(labels, cellGrid)}]`}
        </span>
      </label>
      {cells.map((row, t) => (
        <div
          key={t}
          style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}
        >
          <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", minWidth: 42 }}>
            Trial {t + 1}
          </span>
          <TrialPorts
            node={node}
            trial={t}
            labels={labels}
            texts={row}
            parsed={parsed[t] || []}
            cellGrid={cellGrid}
            onCell={onCell}
          />
          <Button
            kind="small" size="icon"
            className="pnv-remove-x"
            onClick={() => onRemoveTrial(t)}
            disabled={cells.length <= 1}
            data-tip="Remove this trial"
            aria-label={`Remove trial ${t + 1}`}
          >
            ✕
          </Button>
        </div>
      ))}
      <DisclosureDetails
        style={{ marginTop: 2 }}
        summaryStyle={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-hint)", cursor: "pointer" }}
        summary="Paste CSV"
      >
        <textarea
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          rows={3}
          placeholder={node.inputPorts.length > 1 ? "1, 0, 1\n[[0, 1], [0]]" : "1, 0\n[0, 1]"}
          data-tip={
            node.inputPorts.length > 1
              ? "One trial per line: the trial's whole input in bracket notation, one array per port, or comma-separated numbers dealt out across the ports in order"
              : "One trial per line: comma-separated numbers, or an array in bracket notation"
          }
          aria-label={
            node.inputPorts.length > 1
              ? "One trial per line: the trial's whole input in bracket notation, one array per port, or comma-separated numbers dealt out across the ports in order"
              : "One trial per line: comma-separated numbers, or an array in bracket notation"
          }
          style={{
            width: "100%",
            fontFamily: "var(--pnv-font-mono)",
            fontSize: "var(--pnv-fs-11)",
            padding: 4,
            border: "1px solid var(--pnv-border-light)",
            borderRadius: 3,
            marginTop: 2,
            resize: "vertical",
          }}
        />
        <Button
          kind="small"
          onClick={() => {
            onApplyCsv(node.varName, csvText, width);
            setCsvText("");
          }}
          disabled={!csvText.trim()}
          style={{ marginTop: 2 }}
        >
          Apply to cells
        </Button>
      </DisclosureDetails>
    </div>
  );
}

/**
 * ": red_ink, green_ink" after a node's element count, when the model names
 * its elements: in bracket notation the names aren't on the boxes, so the
 * header says which position is which. Positional names ([0], [1]) add
 * nothing and are left out, as is the grid, which labels every box.
 */
function elementNames(labels: string[], cellGrid: boolean): string {
  if (cellGrid || labels.length === 0 || labels.every((l, i) => l === `[${i}]`)) return "";
  return `: ${labels.join(", ")}`;
}

/**
 * ` · COLOR`: the model's name for a node's one input port, shown after the
 * node's name in the Run tab (#544). Nothing for PsyNeuLink's default port
 * names, or for a node with several ports, whose fields are named by port.
 */
function PortNameTag({ node }: { node: InputNodeInfo }) {
  const port = namedSinglePort(node.inputPorts, node.name);
  if (!port) return null;
  return (
    <span
      data-testid={`run-input-port-name-${node.name}`}
      data-tip={`${node.name}'s input port is called ${port}`}
      style={{ color: "var(--pnv-text-faint)" }}
    >
      {" · "}
      {port}
    </span>
  );
}

/** `[_, _]`: the shape a port expects, as a placeholder (#330, #332). */
function shapePlaceholder(shape: number[]): string {
  const sh = portShape(shape);
  const build = (dims: number[]): string =>
    dims.length === 0 ? "_" : `[${Array.from({ length: dims[0] }, () => build(dims.slice(1))).join(", ")}]`;
  return build(sh);
}

// One trial's input for one node: a bracket field per input port, or, with
// the per-element grid setting on, a labelled box per element. Shared by the
// by-node and by-trial layouts so editing and validation can't drift
// between them (#570).
function TrialPorts({
  node,
  trial,
  labels,
  texts,
  parsed,
  cellGrid,
  onCell,
}: {
  node: InputNodeInfo;
  trial: number;
  labels: string[];
  texts: string[];
  parsed: LabeledParse[];
  cellGrid: boolean;
  onCell: (varName: string, trial: number, port: number, value: string) => void;
}) {
  const shapes = inputPortShapes(node);
  // Several input ports (#332): one labelled field per port, stacked, and
  // under them the node's whole input as Composition.run takes it.
  const multi = shapes.length > 1;
  const portName = (p: number) => node.inputPorts[p]?.name ?? `port ${p}`;
  // The grid labels a multi-port node's boxes by element name, per port (#358).
  const modelLabels = useModelStore((s) => s.modelLabels);
  const portLabels = multi ? portElementLabels(modelLabels, node.name, node.inputPorts, "input") : null;
  // PsyNeuLink's labels for each port's whole value (#459).
  const valueLabels = inputLabelsOf(node);
  const { cell: typingCell, typing } = useContext(LabelTypingContext);
  const fields = shapes.map((shape, p) => {
        const text = texts[p] ?? "";
        const check = parsed[p];
        // #542: a label still being typed shows the labels it may become,
        // not an error, until the field loses focus or the typing pauses.
        const key = cellKey(node.varName, trial, p);
        const held = heldWhileTyping(check, key, typingCell);
        const error = check && !check.ok && !held ? check.error : null;
        const hint = held ? unfinishedLabel(check) : [];
        const id = multi ? `${node.name}-${trial + 1}-${portName(p)}` : `${node.name}-${trial + 1}`;
        const what = multi ? `${node.name} ${portName(p)}` : node.name;
        // The error message's element id: no spaces, so aria-describedby reads it as one id.
        const errorId = `run-trial-input-error-${id}`.replace(/\s+/g, "_");
        const choices = valueLabels[p] ?? [];
        const listId = choices.length > 0 ? labelListId(node.name, p) : undefined;
        const chosen = check && check.ok ? check.label : undefined;
        const stands = labelValueText(check);
        // The grid edits one element per box, so it serves a 1-D port; a
        // deeper one keeps its bracket field even with the setting on.
        if (cellGrid && portShape(shape).length === 1) {
          const width = portShape(shape)[0];
          // A label fills the boxes with its value, read-only; "numbers"
          // turns them back into editable numbers (#459).
          const elems = chosen !== undefined && check?.ok ? (check.value as Tensor[]).map((v) => String(v)) : splitElements(text);
          const shown = Array.from({ length: Math.max(width, elems.length) }, (_, i) => elems[i] ?? "");
          return (
            <div key={p} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              {choices.length > 0 && (
                <select
                  data-testid={`run-trial-label-select-${id}`}
                  aria-label={`${what}, trial ${trial + 1}: label`}
                  data-tip="One of this port's PsyNeuLink labels, or numbers"
                  value={chosen ?? ""}
                  onChange={(ev) => {
                    const v = ev.target.value;
                    if (v) onCell(node.varName, trial, p, v);
                    else if (check?.ok) onCell(node.varName, trial, p, formatTensor(check.value));
                  }}
                  style={{ fontFamily: "var(--pnv-font-mono)", fontSize: "var(--pnv-fs-11)" }}
                >
                  <option value="">numbers</option>
                  {choices.map((c) => (
                    <option key={c.label} value={c.label}>
                      {c.label}
                    </option>
                  ))}
                </select>
              )}
              {shown.map((val, e) => (
                <InputCell
                  key={e}
                  label={(multi ? portLabels?.[p]?.[e] : labels[e]) ?? `[${e}]`}
                  value={val}
                  extra={e >= width}
                  readOnly={chosen !== undefined}
                  onChange={(v) => {
                    const next = shown.slice();
                    next[e] = v;
                    onCell(node.varName, trial, p, joinElements(next));
                  }}
                />
              ))}
              {error && chosen === undefined && !isWordless(text) && (
                <span
                  data-testid={`run-trial-input-error-${id}`}
                  style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-danger)", whiteSpace: "nowrap" }}
                >
                  {error}
                </span>
              )}
            </div>
          );
        }
        const placeholder = choices.length > 0 ? `${choices[0].label} or ${shapePlaceholder(shape)}` : shapePlaceholder(shape);
        return (
          <span key={p} style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            {/* One suggestion list per node and port, shared by its trials. */}
            {listId && trial === 0 && (
              <datalist id={listId} data-testid={`run-label-list-${node.name}-${p}`}>
                {choices.map((c) => (
                  <option key={c.label} value={c.label} label={c.value === null ? undefined : formatTensor(c.value)} />
                ))}
              </datalist>
            )}
            <input
              value={text}
              list={listId}
              data-testid={`run-trial-input-${id}`}
              aria-label={`${what}, trial ${trial + 1}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              placeholder={placeholder}
              spellCheck={false}
              autoComplete="off"
              onChange={(ev) => {
                typing(key);
                onCell(node.varName, trial, p, ev.target.value);
              }}
              onBlur={() => {
                if (typingCell === key) typing(null);
              }}
              data-tip={error ?? `${what}, trial ${trial + 1}: ${placeholder.replace(/_/g, "number")}`}
              style={{
                // Sized to its text in the monospace font, so a short vector
                // stays compact and a long one isn't cut off.
                width: `${Math.max(text.length, placeholder.length, 6) + 2}ch`,
                maxWidth: "100%",
                fontFamily: "var(--pnv-font-mono)",
                fontSize: "var(--pnv-fs-11)",
                padding: "2px 4px",
                border: `1px solid ${error ? "var(--pnv-danger)" : "var(--pnv-border-light)"}`,
                background: error ? "var(--pnv-danger-tint)" : "var(--pnv-surface)",
                borderRadius: 3,
              }}
            />
            {stands && (
              <span
                data-testid={`run-trial-label-value-${id}`}
                data-tip={`The label ${chosen} stands for this value`}
                style={{ fontFamily: "var(--pnv-font-mono)", fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-muted)", whiteSpace: "nowrap" }}
              >
                = {stands}
              </span>
            )}
            {hint.length > 0 && (
              <span
                data-testid={`run-trial-input-hint-${id}`}
                data-tip="Labels of this port that begin with what you've typed"
                style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-muted)", whiteSpace: "nowrap" }}
              >
                … {hint.join(", ")}
              </span>
            )}
            {error && (
              <span
                data-testid={`run-trial-input-error-${id}`}
                id={errorId}
                style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-danger)", whiteSpace: "nowrap" }}
              >
                {error}
              </span>
            )}
          </span>
        );
  });
  if (!multi) {
    return (
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
        {fields}
      </div>
    );
  }
  const nameWidth = `${Math.max(...shapes.map((_, p) => portName(p).length)) + 1}ch`;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, flex: 1, minWidth: 0 }}>
      {fields.map((field, p) => (
        <div key={p} style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span
            style={{
              fontFamily: "var(--pnv-font-mono)",
              fontSize: "var(--pnv-fs-10)",
              color: "var(--pnv-text-muted)",
              minWidth: nameWidth,
            }}
          >
            {portName(p)}
          </span>
          {field}
        </div>
      ))}
      <span
        data-testid={`run-trial-whole-${node.name}-${trial + 1}`}
        data-tip="The node's whole input for this trial, one array per port, as Composition.run takes it"
        style={{ fontFamily: "var(--pnv-font-mono)", fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)" }}
      >
        = {wholeTrialText(texts, parsed)}
      </span>
    </div>
  );
}

/** The id of a port's suggestion list of labels (#459): one per node and port. */
function labelListId(nodeName: string, port: number): string {
  return `run-labels-${nodeName}-${port}`.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** True for text that is only brackets, commas and numbers: the grid shows its own cell errors. */
function isWordless(text: string): boolean {
  return /^[\s\d.,+eE[\]-]*$/.test(text);
}

// One labeled numeric cell of the per-element grid (Settings ▸ General ▸
// Run inputs). `extra` marks a box beyond the port's length: there to be
// cleared, flagged like any other wrong entry. `readOnly` shows the value a
// chosen PsyNeuLink label stands for (#459).
function InputCell({
  label,
  value,
  extra,
  readOnly,
  onChange,
}: {
  label: string;
  value: string;
  extra?: boolean;
  readOnly?: boolean;
  onChange: (value: string) => void;
}) {
  const invalid = !readOnly && (extra || !isNumberCell(value));
  return (
    <label
      style={{ display: "flex", alignItems: "center", gap: 3, fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-muted)" }}
    >
      <span style={{ fontFamily: "var(--pnv-font-mono)" }}>{label}</span>
      <input
        value={value}
        inputMode="decimal"
        readOnly={readOnly}
        aria-invalid={invalid ? true : undefined}
        onChange={(ev) => onChange(ev.target.value)}
        data-tip={extra ? "More elements than the node takes" : invalid ? "Not a number" : undefined}
        style={{
          width: 48,
          fontFamily: "var(--pnv-font-mono)",
          fontSize: "var(--pnv-fs-11)",
          padding: "2px 4px",
          border: `1px solid ${invalid ? "var(--pnv-danger)" : "var(--pnv-border-light)"}`,
          background: invalid ? "var(--pnv-danger-tint)" : "var(--pnv-surface)",
          color: readOnly ? "var(--pnv-text-muted)" : undefined,
          borderRadius: 3,
        }}
      />
    </label>
  );
}

/**
 * The Run row's labelled selects (Backend, From), #109: the label beside its
 * select, both as tall as Reset and Run Model (the row's compact buttons),
 * the select drawn on the palette like an input so it can take that height.
 */
const RUN_ROW_LABEL: CSSProperties = {
  fontSize: "var(--pnv-fs-12)",
  color: "var(--pnv-text-secondary)",
  whiteSpace: "nowrap",
  display: "flex",
  alignItems: "center",
  alignSelf: "stretch",
  gap: 4,
};
const RUN_ROW_SELECT: CSSProperties = {
  alignSelf: "stretch",
  padding: "0 6px",
  border: "1px solid var(--pnv-border)",
  borderRadius: 4,
  background: "var(--pnv-surface)",
  color: "var(--pnv-text-body)",
};

// Segmented control choosing how the inputs are arranged (#570): by trial,
// the default (#331), or by node. A view switch only: what runs is the same.
function GroupingToggle({
  value,
  onChange,
}: {
  value: InputGrouping;
  onChange: (grouping: InputGrouping) => void;
}) {
  const options: Array<{ key: InputGrouping; label: string }> = [
    { key: "byTrial", label: "By trial" },
    { key: "byNode", label: "By node" },
  ];
  return (
    <div
      data-tip={
        "By trial: each trial's inputs together, one line per input node. " +
        "By node: each node's inputs across all trials, as in PsyNeuLink's inputs dictionary. " +
        "Only the view changes; the run is the same."
      }
      data-testid="run-grouping"
      role="group"
      aria-label="Arrange inputs"
      style={{
        display: "inline-flex",
        // #109: as tall as Reset and Run Model beside it; the segments
        // stretch with it, their text unchanged.
        alignItems: "stretch",
        alignSelf: "stretch",
        border: "1px solid var(--pnv-border-light)",
        borderRadius: 4,
        overflow: "hidden",
      }}
    >
      <span style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", padding: "2px 6px", display: "flex", alignItems: "center" }}>Arrange inputs:</span>
      {options.map((o) => (
        <button
          key={o.key}
          onClick={() => onChange(o.key)}
          aria-pressed={value === o.key}
          style={{
            fontSize: "var(--pnv-fs-11)",
            padding: "2px 8px",
            border: "none",
            borderLeft: "1px solid var(--pnv-border-faint)",
            background: value === o.key ? "var(--pnv-primary)" : "var(--pnv-surface)",
            color: value === o.key ? "var(--pnv-on-primary)" : "var(--pnv-text-secondary)",
            cursor: "pointer",
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// By-trial layout: outer group is the trial, inner rows are the nodes (#570).
// Reads the same `cells[varName][trial][port]` texts as the by-node editor —
// purely a render inversion, no separate data path. Trial count is the max
// across nodes (add/remove keep them aligned, but max is defensive).
function TrialGroupedEditor({
  nodes,
  labelsByVar,
  cells,
  parsed,
  cellGrid,
  onCell,
  onRemoveTrial,
}: {
  nodes: InputNodeInfo[];
  labelsByVar: Record<string, string[]>;
  cells: Record<string, string[][]>;
  parsed: Record<string, LabeledParse[][]>;
  cellGrid: boolean;
  onCell: (varName: string, trial: number, port: number, value: string) => void;
  onRemoveTrial: (trial: number) => void;
}) {
  const trialCount = Math.max(0, ...nodes.map((n) => (cells[n.varName] || []).length));
  if (trialCount === 0) return null;
  return (
    <div>
      {Array.from({ length: trialCount }, (_, t) => (
        <div
          key={t}
          data-testid={`run-trial-group-${t + 1}`}
          style={{
            marginBottom: 10,
            border: "1px solid var(--pnv-border-faint)",
            borderRadius: 4,
            padding: "6px 8px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 4,
            }}
          >
            <span style={{ fontSize: "var(--pnv-fs-11)", fontWeight: 600, color: "var(--pnv-text-secondary)" }}>
              Trial {t + 1}
            </span>
            <Button
              kind="small" size="icon"
              className="pnv-remove-x"
              onClick={() => onRemoveTrial(t)}
              disabled={trialCount <= 1}
              data-tip="Remove this trial"
              aria-label={`Remove trial ${t + 1}`}
            >
              ✕
            </Button>
          </div>
          {/* #544: names and fields in two columns, so the fields line up
              however long a node's name and its port's name are. */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "max-content minmax(0, 1fr)",
              columnGap: 6,
              rowGap: 3,
              alignItems: "center",
              marginBottom: 3,
            }}
          >
          {nodes.map((node) => {
            const labels = labelsByVar[node.varName] || [];
            const names = elementNames(labels, cellGrid);
            return (
              <div key={node.varName} style={{ display: "contents" }}>
                <span
                  style={{ fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-faint)", minWidth: 70 }}
                  data-tip={names ? `${node.name}${names}` : undefined}
                >
                  {node.name}
                  <PortNameTag node={node} />
                </span>
                <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
                  <TrialPorts
                    node={node}
                    trial={t}
                    labels={labels}
                    texts={(cells[node.varName] || [])[t] || []}
                    parsed={(parsed[node.varName] || [])[t] || []}
                    cellGrid={cellGrid}
                    onCell={onCell}
                  />
                </div>
              </div>
            );
          })}
          </div>
        </div>
      ))}
    </div>
  );
}

// Per-trial IN→OUT cards (#462/#463). One card per trial: the inputs that were
// submitted for that trial on top, every node's recorded value for that trial
// below, each element labeled. The card matching the trace stepper's current
// position is highlighted; clicking any card jumps the stepper to that trial.
function TrialOutputs({
  results,
  submitted,
}: {
  results: RunResults;
  submitted: SubmittedInput[] | null;
}) {
  const storeNodes = useModelStore((s) => s.nodes);
  const modelLabels = useModelStore((s) => s.modelLabels);
  const boundaries = useModelStore((s) => s.executionTrialBoundaries);
  const traceStep = useModelStore((s) => s.traceStep);
  const setTraceStep = useModelStore((s) => s.setTraceStep);
  const traceStepValues = useModelStore((s) => s.traceStepValues);
  // #365: the trace step's active nodes, the one source of truth the graph
  // also reads, so the card's highlighted rows match the graph's step ring.
  const executionTrace = useModelStore((s) => s.executionTrace);
  // #786: trial-to-trial Δ diff is opt-in (off by default).
  const showTrialDeltas = useUIStore((s) => s.showTrialDeltas);
  const toggleTrialDeltas = useUIStore((s) => s.toggleTrialDeltas);
  // #335: each node's rows carry its role colour, as the graph draws it.
  const customRoleColors = useGraphSettings((s) => s.customRoleColors);
  // (Called while rendering the cards, after nodeMeta below is set.)
  const bandFor = (name: string) => roleColorFor(nodeMeta.get(name)?.roles, customRoleColors);
  // #365: the band is the role colour, never the step: its tooltip says so.
  const bandRole = (name: string) => roleNameFor(nodeMeta.get(name)?.roles);

  // #524: group the debugger-captured per-step values by trial and node so a
  // card can show how a node's value evolved *within* its trial. Empty on
  // hook-less PsyNeuLink builds (no snapshots), which hides the feature.
  const withinTrial = useMemo(() => {
    const byTrial = new Map<number, Map<string, { step: number; value: unknown }[]>>();
    const steps = Array.from(traceStepValues.keys()).sort((a, b) => a - b);
    for (const step of steps) {
      const byNode = traceStepValues.get(step);
      if (!byNode) continue;
      for (const [node, entry] of Object.entries(byNode)) {
        if (entry.trial === null) continue;
        let nodes = byTrial.get(entry.trial);
        if (!nodes) {
          nodes = new Map();
          byTrial.set(entry.trial, nodes);
        }
        const key = node.replace(/-\d+$/, "");
        let series = nodes.get(key);
        if (!series) {
          series = [];
          nodes.set(key, series);
        }
        series.push({ step, value: entry.value });
      }
    }
    return byTrial;
  }, [traceStepValues]);

  // Look up a node's port metadata by its log/display name. Logs are keyed by
  // the PsyNeuLink node name; store nodes carry label + varName. Index by both
  // (plus a `-N` suffix-stripped form) so multi-composition name munging still
  // resolves.
  const nodeMeta = useMemo(() => {
    const m = new Map<string, any>();
    for (const node of storeNodes) {
      const d = node.data as any;
      if (!d) continue;
      for (const key of [d.label, d.varName]) {
        if (typeof key === "string") {
          m.set(key, d);
          m.set(key.replace(/-\d+$/, ""), d);
        }
      }
    }
    return m;
  }, [storeNodes]);

  // Which card is "live" given the trace stepper's current step: the trial
  // whose first scheduler step is the greatest boundary <= traceStep.
  const activeTrialIdx = useMemo(() => {
    if (traceStep === null || boundaries.length === 0) return null;
    let idx = -1;
    for (let i = 0; i < boundaries.length; i++) {
      if (boundaries[i] <= traceStep) idx = i;
      else break;
    }
    return idx;
  }, [traceStep, boundaries]);

  // #497: keep the live card in view as the trace steps across trial
  // boundaries (the column can run taller than the panel on long runs).
  const activeCardRef = useRef<HTMLDivElement | null>(null);
  // A card that is already wholly in view stays put; otherwise its top comes
  // to the top of the panel, so the card's header is what shows (#418: with
  // the panes now resizing in the same frame, "nearest" could leave a card
  // bottom-aligned a few px under the tab bar instead).
  useEffect(() => {
    if (activeTrialIdx === null) return;
    const card = activeCardRef.current;
    if (!card) return;
    const panel = card.closest('[data-testid="run-panel"]');
    if (panel) {
      const c = card.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      if (c.top >= p.top && c.bottom <= p.bottom) return;
    }
    card.scrollIntoView({ block: "start", behavior: motionReduced() ? "auto" : "smooth" }); // #637
  }, [activeTrialIdx]);

  // #413: the cards' "Trial N" buttons are one tab stop (roving tabindex):
  // Tab lands on the last one focused, else the current trial's, else the
  // first; the arrow keys, Home and End move between them; Enter or Space
  // jumps the trace there, as a click on the card does.
  const jumpRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [rovingIdx, setRovingIdx] = useState<number | null>(null);
  const trialCount = results.results.length;
  const tabStop = Math.min(rovingIdx ?? activeTrialIdx ?? 0, Math.max(trialCount - 1, 0));
  const onJumpKey = useCallback(
    (e: ReactKeyboardEvent<HTMLButtonElement>, pos: number) => {
      const jumpable = (i: number) => boundaries[i] !== undefined && i >= 0 && i < trialCount;
      let to: number | null = null;
      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        for (let i = pos + 1; i < trialCount && to === null; i++) if (jumpable(i)) to = i;
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        for (let i = pos - 1; i >= 0 && to === null; i--) if (jumpable(i)) to = i;
      } else if (e.key === "Home") {
        for (let i = 0; i < trialCount && to === null; i++) if (jumpable(i)) to = i;
      } else if (e.key === "End") {
        for (let i = trialCount - 1; i >= 0 && to === null; i--) if (jumpable(i)) to = i;
      } else return;
      e.preventDefault();
      if (to === null || to === pos) return;
      setRovingIdx(to);
      jumpRefs.current[to]?.focus();
    },
    [boundaries, trialCount],
  );

  // Input nodes already get a labeled IN row from the frozen `submitted`
  // snapshot, so we drop them from the OUT list to avoid showing each input
  // twice (#463 review note). Match on every name form the log key might take.
  const inputNames = useMemo(() => {
    const s = new Set<string>();
    for (const inp of submitted || []) {
      for (const key of [inp.name, inp.varName]) {
        s.add(key);
        s.add(key.replace(/-\d+$/, ""));
      }
    }
    return s;
  }, [submitted]);

  // ...but only when the OUT row would repeat the IN row. A node that is both
  // input and output gives back something else: a Hopfield layer's answer is
  // not its cue, and a Linear input with slope 2 doubles what it passes on.
  // Dropping those hid the model's whole result (#49).
  const logEntries = useMemo(
    () =>
      Object.entries(results.logs).filter(([name, log]) => {
        if (!inputNames.has(name) && !inputNames.has(name.replace(/-\d+$/, ""))) return true;
        return !echoesSubmitted(name, log, submitted);
      }),
    [results.logs, inputNames, submitted],
  );

  // #1387: every number a node shows in these cards, its outputs and its
  // inputs, so a grid's shading means the same in every trial. Keyed by the
  // node's name without its session suffix.
  const pooled = useMemo(() => {
    const m = new Map<string, number[]>();
    const add = (name: string, values: unknown[]) => {
      const key = name.replace(/-\d+$/, "");
      m.set(key, [...(m.get(key) ?? []), ...poolValues(values)]);
    };
    for (const [name, log] of Object.entries(results.logs)) add(name, log.values);
    for (const s of submitted || []) add(s.name, s.trials);
    return m;
  }, [results.logs, submitted]);

  // #1387: the nodes whose value is a vector big enough to draw as a grid,
  // each offered "list | grid" once, above the cards.
  const gridNodes = useMemo(() => {
    const out: { name: string; size: number; first: unknown; declared?: number[] }[] = [];
    const seen = new Set<string>();
    const consider = (name: string, first: unknown, declared?: number[]) => {
      const key = name.replace(/-\d+$/, "");
      if (seen.has(key)) return;
      const size = numericVector(first)?.values.length ?? 0;
      if (size < MIN_GRID_SIZE) return;
      seen.add(key);
      out.push({ name: key, size, first, declared });
    };
    for (const s of submitted || []) consider(s.name, s.trials[0], nodeMeta.get(s.name)?.inputPorts?.[0]?.shape);
    for (const [name, log] of logEntries) {
      const meta = nodeMeta.get(name);
      // The first trial with a value: a trial can have none (#514).
      const first = (log.values ?? []).find((v) => v !== null && v !== undefined);
      if (expandMultiPort(first, meta?.outputPorts, name, modelLabels)) continue;
      consider(name, first, meta?.outputPorts?.[0]?.shape);
    }
    return out;
  }, [submitted, logEntries, nodeMeta, modelLabels]);

  return (
    <div style={{ marginTop: 12 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: "var(--pnv-fs-12)",
          fontWeight: 600,
          color: "var(--pnv-text-body)",
          marginBottom: 6,
        }}
      >
        <span>Per-trial values</span>
        {/* #786: trial-to-trial Δ diff (#466) is opt-in — only meaningful for
            sequential/converging runs, so off by default to avoid noise on
            unrelated trials. */}
        <button
          data-testid="run-trial-deltas"
          onClick={toggleTrialDeltas}
          data-tip={
            showTrialDeltas
              ? "Hide trial-to-trial Δ (change from the previous trial)"
              : "Show trial-to-trial Δ (change from the previous trial)"
          }
          style={{
            padding: "2px 8px",
            fontSize: "var(--pnv-fs-11)",
            fontWeight: 500,
            cursor: "pointer",
            borderRadius: 4,
            border: showTrialDeltas ? "1px solid var(--pnv-selection-border)" : "1px solid var(--pnv-border-light)",
            background: showTrialDeltas ? "var(--pnv-selection-fill)" : "var(--pnv-surface)",
            // Off: the secondary text, which reads at WCAG AA on white (the
            // hint grey did not).
            color: showTrialDeltas ? "var(--pnv-selection-text)" : "var(--pnv-text-secondary)",
          }}
          aria-pressed={showTrialDeltas}
        >
          Show Δ
        </button>
      </div>
      {gridNodes.length > 0 && (
        <div
          data-testid="run-value-views"
          style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 8, fontSize: "var(--pnv-fs-11)" }}
        >
          {gridNodes.map((g) => (
            <GridNodeControls
              key={g.name}
              node={g.name}
              size={g.size}
              first={g.first}
              declared={g.declared}
              scaleFrom={pooled.get(g.name)}
            />
          ))}
        </div>
      )}
      {/* #497: one full-width card per trial, stacked vertically. A wrapping
          row forced each card narrow (maxWidth 320), which wrapped the labeled
          element values awkwardly; a single column lets them breathe and keeps
          all trials visible for cross-trial comparison. */}
      <div role="list" aria-label="Trials" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {results.results.map((r, trialPos) => {
          const active = activeTrialIdx === trialPos;
          const stepTarget = boundaries[trialPos];
          // #365: within the current trial card only, each node's rows say
          // where it stands at the step: active (blue), done, or pending (dim).
          const stepOf = (...names: (string | undefined)[]): StepStatus | undefined =>
            active && traceStep !== null
              ? classifyStepRow(executionTrace, traceStep, stepTarget ?? 0, names)
              : undefined;
          const clickable = stepTarget !== undefined;
          return (
            <div
              key={r.trial}
              ref={active ? activeCardRef : undefined}
              role="listitem"
              className="pnv-trial-card"
              data-testid={`run-trial-card-${trialPos + 1}`}
              data-active={active ? "true" : "false"}
              aria-current={active ? "true" : undefined}
              onClick={clickable ? () => setTraceStep(stepTarget) : undefined}
              data-tip={
                clickable
                  ? `Jump trace to trial ${r.trial + 1} (step ${stepTarget + 1})`
                  : `trial_num=${r.trial}`
              }
              style={{
                // #335: the current trial is the one selection blue, not the
                // trace green (which read as an input node's green).
                border: `1px solid ${active ? "var(--pnv-selection-border)" : "var(--pnv-border-faint)"}`,
                borderRadius: 6,
                background: active ? "var(--pnv-selection-fill)" : "var(--pnv-surface-muted)",
                padding: "8px 10px",
                cursor: clickable ? "pointer" : "default",
                fontSize: "var(--pnv-fs-11)",
              }}
            >
              {/* 1-indexed for display, raw trial_num on hover. #336 gap 5. */}
              <div
                style={{
                  fontWeight: 600,
                  color: "var(--pnv-text-body)",
                  marginBottom: 4,
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                {clickable ? (
                  // #413: the trial number is the card's keyboard handle. A
                  // button inside the card, not the card itself, so the
                  // card's own controls aren't nested in a button. Its click
                  // bubbles to the card's, so mouse and keyboard jump alike.
                  <button
                    type="button"
                    ref={(el) => {
                      jumpRefs.current[trialPos] = el;
                    }}
                    className="pnv-trial-jump"
                    data-testid="run-trial-header"
                    tabIndex={trialPos === tabStop ? 0 : -1}
                    aria-label={`Trial ${r.trial + 1}: jump the trace to step ${stepTarget + 1}`}
                    onFocus={() => setRovingIdx(trialPos)}
                    onKeyDown={(e) => onJumpKey(e, trialPos)}
                  >
                    Trial {r.trial + 1}
                    {results.trial_seconds?.[trialPos] !== undefined &&
                      ` · ${results.trial_seconds[trialPos].toFixed(2)} s`}
                  </button>
                ) : (
                  <span data-testid="run-trial-header">
                    Trial {r.trial + 1}
                    {results.trial_seconds?.[trialPos] !== undefined &&
                      ` · ${results.trial_seconds[trialPos].toFixed(2)} s`}
                  </span>
                )}
                {active && (
                  <span style={{ color: "var(--pnv-selection-text)", fontSize: "var(--pnv-fs-10)" }}>● stepping</span>
                )}
              </div>

              {/* Inputs submitted for this trial */}
              {submitted && submitted.length > 0 && (
                <div style={{ marginBottom: 4 }}>
                  {submitted.map((s) => {
                    const meta = nodeMeta.get(s.name);
                    const value = s.trials[trialPos];
                    if (value === undefined) return null;
                    const portName = meta?.inputPorts?.[0]?.name;
                    const labels = portName
                      ? resolveInputLabels(modelLabels, s.name, portName, meta?.inputPorts)
                      : null;
                    return (
                      <NodeBand key={`in-${s.varName}`} color={bandFor(s.name)} role={bandRole(s.name)} node={s.name} step={stepOf(s.name, s.varName, meta?.label, meta?.varName)}>
                      <ValueRow
                        kind="in"
                        node={s.name}
                        text={formatLabeledValue(value, labels, { maxLen: 1000 })}
                        grid={
                          <TrialGrid
                            names={[s.name, s.varName]}
                            value={value}
                            declared={meta?.inputPorts?.[0]?.shape}
                            scaleFrom={pooled.get(s.name.replace(/-\d+$/, ""))}
                            text={formatLabeledValue(value, labels, { maxLen: 1000 })}
                            testId={`run-trial-${trialPos + 1}-in-grid-${s.name.replace(/-\d+$/, "")}`}
                          />
                        }
                      />
                      </NodeBand>
                    );
                  })}
                </div>
              )}

              {/* #658: what the controller chose for this trial */}
              {results.controlAllocations?.values[trialPos] && (
                <div data-testid={`run-trial-${trialPos + 1}-control`} style={{ marginBottom: 4 }}>
                  {results.controlAllocations.signals.map((sig, si) => {
                    const v = results.controlAllocations!.values[trialPos][si];
                    const text = v === null ? "?" : Array.isArray(v) ? `[${v.map((x) => +x.toPrecision(4)).join(", ")}]` : String(+v.toPrecision(4));
                    return (
                      <div
                        key={sig.name + si}
                        data-tip={`The controller set ${sig.parameter} on ${sig.node} to ${text} for this trial (control signal ${sig.name})`}
                        style={{ display: "flex", gap: 6, color: "var(--pnv-text-secondary)", fontFamily: "var(--pnv-font-mono)" }}
                      >
                        <span style={{ color: "var(--pnv-role-controller)" }}>controller</span>
                        <span>{(sig.node ?? "").replace(/-\d+$/, "")} {sig.parameter}</span>
                        <span style={{ marginLeft: "auto", color: "var(--pnv-text-body)" }}>{text}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ borderTop: "1px dashed var(--pnv-border-light)", margin: "4px 0" }} />

              {/* Every node's recorded value for this trial */}
              {logEntries.map(([nodeName, log]) => {
                const idx = log.trials.indexOf(r.trial);
                if (idx < 0) return null;
                const value = log.values[idx];
                const meta = nodeMeta.get(nodeName);
                // #524: a node that executed at more than one scheduler step
                // within this trial gets an expandable step-by-step detail.
                const series = withinTrial.get(r.trial)?.get(nodeName.replace(/-\d+$/, ""));
                const detail =
                  series && series.length > 1 ? (
                    <WithinTrialSteps series={series} onJump={setTraceStep} />
                  ) : null;
                // #466: the same node's value in the previous displayed trial,
                // for the consecutive-Δ annotation. null on the first trial.
                const prevTrialNum =
                  trialPos > 0 ? results.results[trialPos - 1].trial : null;
                const prevIdx =
                  prevTrialNum !== null ? log.trials.indexOf(prevTrialNum) : -1;
                const prevValue = prevIdx >= 0 ? log.values[prevIdx] : undefined;
                const ports = expandMultiPort(value, meta?.outputPorts, nodeName, modelLabels);
                if (ports) {
                  const prevPorts = prevValue
                    ? expandMultiPort(prevValue, meta?.outputPorts, nodeName, modelLabels)
                    : null;
                  const portLabels = nodeTrialLabels(results, nodeName, trialPos);
                  return (
                    <NodeBand key={`out-${nodeName}`} color={bandFor(nodeName)} role={bandRole(nodeName)} node={nodeName} step={stepOf(nodeName, meta?.label, meta?.varName)} style={{ marginBottom: 2 }}>
                      <div style={{ color: "var(--pnv-text-hint)", fontFamily: "var(--pnv-font-mono)" }}>
                        {nodeName.replace(/-\d+$/, "")}
                      </div>
                      {ports.map((p, pi) => (
                        <ValueRow
                          key={`out-${nodeName}-${p.portName}`}
                          kind="out"
                          node={p.displayName || p.portName}
                          indent
                          text={formatLabeledValue(p.value, p.labels, { maxLen: 1000 })}
                          delta={showTrialDeltas ? formatDelta(prevPorts?.[pi]?.value, p.value, p.labels) : null}
                          labels={portLabels?.[pi]}
                          labelTestId={`run-trial-${trialPos + 1}-label-${nodeName.replace(/-\d+$/, "")}-${pi}`}
                        />
                      ))}
                      {detail}
                    </NodeBand>
                  );
                }
                const labels = resolveOutputLabels(modelLabels, nodeName, undefined, meta?.outputPorts);
                // #459: one output port, one row: its PsyNeuLink output label.
                const outLabels = nodeTrialLabels(results, nodeName, trialPos);
                return (
                  <NodeBand key={`out-${nodeName}`} color={bandFor(nodeName)} role={bandRole(nodeName)} node={nodeName} step={stepOf(nodeName, meta?.label, meta?.varName)}>
                    <ValueRow
                      kind="out"
                      node={nodeName.replace(/-\d+$/, "")}
                      text={formatLabeledValue(value, labels, { maxLen: 1000 })}
                      delta={showTrialDeltas ? formatDelta(prevValue, value, labels) : null}
                      labels={outLabels && outLabels.length === 1 ? outLabels[0] : null}
                      labelTestId={`run-trial-${trialPos + 1}-label-${nodeName.replace(/-\d+$/, "")}`}
                      grid={
                        <TrialGrid
                          names={[nodeName, meta?.label, meta?.varName]}
                          value={value}
                          declared={meta?.outputPorts?.[0]?.shape}
                          scaleFrom={pooled.get(nodeName.replace(/-\d+$/, ""))}
                          text={formatLabeledValue(value, labels, { maxLen: 1000 })}
                          testId={`run-trial-${trialPos + 1}-grid-${nodeName.replace(/-\d+$/, "")}`}
                        />
                      }
                    />
                    {detail}
                  </NodeBand>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// A value that is (possibly nested arrays around) exactly one finite number,
// e.g. 0.48 or [[0.48]] — the shape DDM/integrator outputs take. Non-scalar
// payloads return null and skip the sparkline.
function scalarOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (Array.isArray(v) && v.length === 1) return scalarOf(v[0]);
  return null;
}

// Tiny inline trend line for a within-trial scalar series (#524).
function Sparkline({ values }: { values: number[] }) {
  const w = 56;
  const h = 14;
  const pad = 1.5;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = pad + (i * (w - 2 * pad)) / Math.max(values.length - 1, 1);
      const y = h - pad - ((v - min) / span) * (h - 2 * pad);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      width={w}
      height={h}
      style={{ verticalAlign: "middle", marginLeft: 6 }}
      aria-label="Within-trial value trend"
    >
      <polyline points={pts} fill="none" strokeWidth="1.2" style={{ stroke: "var(--pnv-trace-value)" }} />
    </svg>
  );
}

// Expandable step-by-step values for one node within one trial (#524). Only
// rendered when the node executed at >1 scheduler steps in the trial — i.e.
// the card's single per-trial value hides real within-trial evolution.
// Clicking a step jumps the trace stepper (and value pill) to that step.
function WithinTrialSteps({
  series,
  onJump,
}: {
  series: { step: number; value: unknown }[];
  onJump: (step: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const scalars = useMemo(() => {
    const out: number[] = [];
    for (const { value } of series) {
      const n = scalarOf(value);
      if (n === null) return null;
      out.push(n);
    }
    return out;
  }, [series]);
  return (
    <div style={{ marginLeft: 14, marginBottom: 2 }}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        data-tip="This value evolved across scheduler steps within the trial — expand the step-by-step values"
        aria-expanded={open}
        style={{
          border: "none",
          background: "none",
          padding: 0,
          fontSize: "var(--pnv-fs-10)",
          color: "var(--pnv-trace-value)",
          cursor: "pointer",
          fontFamily: "var(--pnv-font-mono)",
        }}
      >
        <DisclosureArrow open={open} small />×{series.length} steps
      </button>
      {scalars && <Sparkline values={scalars} />}
      {open && (
        <div>
          {series.map((s, i) => (
            <div
              key={s.step}
              className="trace-step-row"
              onClick={(e) => {
                e.stopPropagation();
                onJump(s.step);
              }}
              data-tip={`Jump trace to scheduler step ${s.step + 1}`}
              style={{
                fontSize: "var(--pnv-fs-10)",
                fontFamily: "var(--pnv-font-mono)",
                color: "var(--pnv-trace-value)",
                cursor: "pointer",
                padding: "1px 0 1px 10px",
              }}
            >
              step {i + 1}/{series.length}: {formatTraceValue(s.value, 60)}{" "}
              <span style={{ color: "var(--pnv-text-faint)" }}>→</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// #1387: one node's "list | grid" choice above the trial cards, with the
// grid's width and the shading's legend while it is a grid.
function GridNodeControls({
  node,
  size,
  first,
  declared,
  scaleFrom,
}: {
  node: string;
  size: number;
  first: unknown;
  declared?: number[];
  scaleFrom?: number[];
}) {
  const { view, grid } = useNodeGrid([node], first, declared, scaleFrom);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", lineHeight: 1.5 }}>
      <span style={{ color: "var(--pnv-trace-value)", fontFamily: "var(--pnv-font-mono)" }}>{node}</span>
      <span style={{ color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-10)" }}>{size} values, as</span>
      <ValueViewToggle node={node} size={size} view={view} shape={grid?.shape} testId={`run-value-view-${node}`} />
      {grid && <GridLegend scale={grid.scale} testId={`run-value-legend-${node}`} />}
    </div>
  );
}

// #1387: a node's value in a trial card: a grid when the node is shown as
// one, else its text as before.
function TrialGrid({
  names,
  value,
  declared,
  scaleFrom,
  text,
  testId,
}: {
  names: (string | undefined)[];
  value: unknown;
  declared?: number[];
  scaleFrom?: number[];
  text: string;
  testId: string;
}) {
  const { grid } = useNodeGrid(names, value, declared, scaleFrom);
  if (!grid) return <ValueText text={text} />;
  return <ValueGrid grid={grid} cell={10} node={names[0] ?? ""} testId={testId} />;
}

function ValueText({ text }: { text: string }) {
  return (
    <span style={{ color: "var(--pnv-text-body)", fontFamily: "var(--pnv-font-mono)", wordBreak: "break-all" }}>
      {text}
    </span>
  );
}

// One labeled value line inside a trial card. `kind` tints the node name so
// inputs and outputs read apart at a glance. `delta` (#466), when present,
// renders a small amber "Δ …" line naming the elements that moved since the
// previous trial; converged values pass null and show nothing.
// #335: a node's rows in a Per-trial values card, with a left band in the
// node's role colour so it can be followed from trial to trial. The band sits
// in the card's padding (negative margin), so the rows don't move.
// #365: in the current trial card, `step` says where the node stands at the
// trace step: "active" rows get the selection-blue highlight the graph's step
// ring uses, "pending" rows (not reached yet this trial) are in a grey that still
// reads at AA (.pnv-step-pending, #412), "done"
// rows read normally. The highlight is a background and an inset ring, so the
// rows don't move. The band itself stays the role colour, and says so.
function NodeBand({
  color,
  role,
  node,
  step,
  style,
  children,
}: {
  color: string;
  role: string;
  node: string;
  step?: StepStatus;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div
      data-testid="run-trial-node-band"
      data-node={node.replace(/-\d+$/, "")}
      data-step={step}
      // The active row is told apart by more than its blue: the inset ring
      // marks it on screen, and aria-current names it to assistive tech.
      aria-current={step === "active" ? "step" : undefined}
      className={step === "active" ? "pnv-step-active" : step === "pending" ? "pnv-step-pending" : undefined}
      data-tip={t(`Band: role color (${role}), as on the graph. The current step is shown in blue.`)}
      style={{
        ...style,
        borderLeft: `3px solid ${color}`,
        marginLeft: -7,
        paddingLeft: 4,
        ...(step === "active"
          ? {
              background: "var(--pnv-step-active-row)",
              boxShadow: "inset 0 0 0 1px var(--pnv-step-active-ring)",
              borderRadius: "0 3px 3px 0",
            }
          : {}),
      }}
    >
      {children}
    </div>
  );
}

function ValueRow({
  kind,
  node,
  text,
  indent,
  delta,
  grid,
  labels,
  labelTestId,
}: {
  kind: "in" | "out";
  node: string;
  text: string;
  indent?: boolean;
  delta?: string | null;
  /** #459: the value's PsyNeuLink output labels, shown beside it. */
  labels?: string[] | null;
  labelTestId?: string;
  /** #1387: drawn in place of the text: a TrialGrid, which falls back to
      the text itself when the node is shown as a list. */
  grid?: ReactNode;
}) {
  return (
    <div style={{ paddingLeft: indent ? 10 : 0 }}>
      <div style={{ display: "flex", gap: 6, lineHeight: 1.5 }}>
        <span
          style={{
            color: kind === "in" ? "var(--pnv-primary-text)" : "var(--pnv-trace-value)",
            fontFamily: "var(--pnv-font-mono)",
            flexShrink: 0,
          }}
        >
          {node}
        </span>
        {grid ?? <ValueText text={text} />}
        <OutputLabelTag labels={labels} testId={labelTestId} />
      </div>
      {delta && (
        <div
          style={{
            color: "var(--pnv-warning-text)",
            fontFamily: "var(--pnv-font-mono)",
            fontSize: "var(--pnv-fs-10)",
            lineHeight: 1.4,
            paddingLeft: 12,
          }}
          data-tip="Change from the previous trial"
          data-testid="run-trial-delta"
        >
          Δ {delta}
        </div>
      )}
    </div>
  );
}

function DebuggerSnapshotTable() {
  const snapshots = useModelStore((s) => s.debuggerSnapshots);
  const traceStep = useModelStore((s) => s.traceStep);
  const setTraceStep = useModelStore((s) => s.setTraceStep);
  const traceLength = useModelStore((s) => s.executionTrace.length);

  // Map each snapshot to its corresponding scheduler step (index into
  // executionTrace). EXECUTION_SET bumps the running counter; NODE_EXECUTION
  // inherits it. Trial-boundary categories are not steppable -> null.
  const snapshotToStep = useMemo<(number | null)[]>(() => {
    const out: (number | null)[] = [];
    let step = -1;
    for (const snap of snapshots) {
      if (snap.category === "EXECUTION_SET") {
        step += 1;
        out.push(step);
      } else if (
        // These all fire within the current execution set (#460): INPUTS_TO_NODE
        // and NODE_EXECUTION per node, END_OF_EXECUTION_SET to close it out.
        snap.category === "NODE_EXECUTION" ||
        snap.category === "INPUTS_TO_NODE" ||
        snap.category === "END_OF_EXECUTION_SET"
      ) {
        out.push(step >= 0 ? step : null);
      } else {
        out.push(null);
      }
    }
    return out;
  }, [snapshots]);

  // --- Visual filters (Phase 2D) -----------------------------------------
  // Filter only what's *shown*; the snapshots array and snapshotToStep
  // mapping stay computed over the full data so Phase 2C linkage is intact.
  const [hiddenCats, setHiddenCats] = useState<Set<string>>(new Set());
  const [trialFilter, setTrialFilter] = useState<number | "all">("all");

  // Reset filters on each new run (snapshots array is replaced).
  useEffect(() => {
    setHiddenCats(new Set());
    setTrialFilter("all");
  }, [snapshots]);

  // Categories in order of first appearance (execution order).
  const categories = useMemo<string[]>(() => {
    const seen: string[] = [];
    for (const snap of snapshots) {
      if (!seen.includes(snap.category)) seen.push(snap.category);
    }
    return seen;
  }, [snapshots]);

  // Trial numbers present, ascending.
  const trials = useMemo<number[]>(() => {
    const set = new Set<number>();
    for (const snap of snapshots) {
      if (typeof snap.trial_num === "number") set.add(snap.trial_num);
    }
    return [...set].sort((a, b) => a - b);
  }, [snapshots]);

  const isVisible = useCallback(
    (snap: DebuggerSnapshot) =>
      !hiddenCats.has(snap.category) &&
      (trialFilter === "all" || snap.trial_num === trialFilter),
    [hiddenCats, trialFilter],
  );

  const toggleCat = useCallback((cat: string) => {
    setHiddenCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  const visibleCount = useMemo(
    () => snapshots.filter(isVisible).length,
    [snapshots, isVisible],
  );
  const filterActive = hiddenCats.size > 0 || trialFilter !== "all";

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());

  // When traceStep changes from elsewhere (TraceControls ◀/▶), scroll the
  // first matching row into view inside the snapshot scroll container.
  useEffect(() => {
    if (traceStep === null) return;
    const firstMatch = snapshotToStep.findIndex((s) => s === traceStep);
    if (firstMatch < 0) return;
    const row = rowRefs.current.get(firstMatch);
    if (row) row.scrollIntoView({ block: "nearest" });
  }, [traceStep, snapshotToStep]);

  return (
    <DisclosureDetails
      style={{ marginTop: 12 }}
      summaryStyle={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", cursor: "pointer" }}
      summary={
        <>
          Debugger snapshots {snapshots.length > 0 && (
            <span style={{ color: "var(--pnv-text-faint)" }}>
              ({filterActive ? `${visibleCount} of ${snapshots.length} shown` : snapshots.length})
            </span>
          )}
        </>
      }
    >
      {snapshots.length === 0 ? (
        <div style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)", padding: "6px 0" }}>
          No snapshots captured. The PsyNeuLink build in use does not include
          the <code>_debugger</code> hook yet.
        </div>
      ) : (
        <>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            marginTop: 6,
            marginBottom: 2,
          }}
        >
          {categories.map((cat) => {
            const on = !hiddenCats.has(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => toggleCat(cat)}
                data-tip={on ? `Hide ${cat} rows` : `Show ${cat} rows`}
                style={{
                  fontSize: "var(--pnv-fs-10)",
                  fontFamily: "var(--pnv-font-mono)",
                  padding: "1px 7px",
                  borderRadius: 10,
                  cursor: "pointer",
                  border: `1px solid ${on ? "var(--pnv-primary-tint-border)" : "var(--pnv-border-light)"}`,
                  background: on ? "var(--pnv-primary-tint)" : "var(--pnv-surface-muted)",
                  color: on ? "var(--pnv-primary-text-on-tint)" : "var(--pnv-text-faint)",
                  textDecoration: on ? "none" : "line-through",
                }}
              >
                {cat}
              </button>
            );
          })}
          {trials.length > 1 && (
            <select
              value={trialFilter === "all" ? "all" : String(trialFilter)}
              onChange={(e) =>
                setTrialFilter(e.target.value === "all" ? "all" : Number(e.target.value))
              }
              style={{
                fontSize: "var(--pnv-fs-10)",
                marginLeft: "auto",
                padding: "1px 4px",
                border: "1px solid var(--pnv-border-light)",
                borderRadius: 3,
              }}
            >
              <option value="all">All trials</option>
              {trials.map((t) => (
                <option key={t} value={String(t)}>
                  Trial {t}
                </option>
              ))}
            </select>
          )}
        </div>
        <div
          ref={scrollContainerRef}
          style={{
            marginTop: 4,
            maxHeight: 280,
            overflow: "auto",
            border: "1px solid var(--pnv-border-faint)",
            borderRadius: 3,
          }}
        >
          <table
            style={{
              fontSize: "var(--pnv-fs-11)",
              borderCollapse: "collapse",
              width: "100%",
              fontFamily: "var(--pnv-font-mono)",
            }}
          >
            <thead>
              <tr style={{ position: "sticky", top: 0, background: "var(--pnv-surface-muted)" }}>
                {["#", "category", "trial", "node", "output", "step"].map((h) => (
                  <th
                    key={h}
                    style={{
                      textAlign: "left",
                      padding: "3px 6px",
                      borderBottom: "1px solid var(--pnv-border-light)",
                      color: "var(--pnv-text-muted)",
                      fontWeight: 600,
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {snapshots.map((snap, i) => {
                if (!isVisible(snap)) return null;
                const step = snapshotToStep[i];
                const clickable = step !== null && step < traceLength;
                const active = step !== null && step === traceStep;
                return (
                  <tr
                    key={i}
                    ref={(el) => {
                      if (el) rowRefs.current.set(i, el);
                      else rowRefs.current.delete(i);
                    }}
                    onClick={
                      clickable ? () => setTraceStep(step) : undefined
                    }
                    data-tip={
                      clickable
                        ? `Jump to scheduler step ${step! + 1}`
                        : "Not associated with a scheduler step"
                    }
                    style={{
                      borderBottom: "1px solid var(--pnv-border-faint)",
                      cursor: clickable ? "pointer" : "default",
                      background: active ? "var(--pnv-trace-tint)" : undefined,
                    }}
                  >
                    <td style={{ padding: "2px 6px", color: "var(--pnv-text-faint)" }}>{i}</td>
                    <td style={{ padding: "2px 6px", color: "var(--pnv-text-body)" }}>{snap.category}</td>
                    {/* 1-indexed for display, raw on hover. #336 gap 5. */}
                    <td
                      style={{ padding: "2px 6px", color: "var(--pnv-text-secondary)" }}
                      data-tip={
                        typeof snap.trial_num === "number"
                          ? `trial_num=${snap.trial_num}`
                          : ""
                      }
                    >
                      {typeof snap.trial_num === "number" ? snap.trial_num + 1 : "—"}
                    </td>
                    <td style={{ padding: "2px 6px", color: "var(--pnv-text-secondary)" }}>
                      {snap.node || (snap.execution_set ? snap.execution_set.join(", ") : "—")}
                    </td>
                    <td
                      style={{
                        padding: "2px 6px",
                        color: "var(--pnv-text-secondary)",
                        maxWidth: 260,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      data-tip={snapshotOutputFull(snap)}
                    >
                      {snapshotOutputSnippet(snap)}
                    </td>
                    {/* 1-indexed for display, raw on hover. #336 gap 5. */}
                    <td
                      style={{ padding: "2px 6px", color: "var(--pnv-text-hint)" }}
                      data-tip={step !== null ? `step index ${step}` : ""}
                    >
                      {step === null ? "—" : step + 1}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </DisclosureDetails>
  );
}

// Compact one-line preview of whichever payload field the snapshot carries.
// Per-category logic stays in the producer (`_build_snapshot`); the UI just
// renders whatever lands on `output` / `outputs`.
function snapshotOutputSnippet(snap: DebuggerSnapshot): string {
  const v = snap.output !== undefined ? snap.output : snap.outputs;
  if (v === undefined || v === null) return "";
  const full = JSON.stringify(v);
  return full.length > 80 ? full.slice(0, 77) + "…" : full;
}

function snapshotOutputFull(snap: DebuggerSnapshot): string {
  const v = snap.output !== undefined ? snap.output : snap.outputs;
  return v === undefined || v === null ? "" : JSON.stringify(v);
}

/**
 * The trials that finished before a run was stopped (#681): each one's
 * output, as the run gave it. None finished says so.
 */
function PartialResults({ partial }: { partial: PartialTrial[] }) {
  return (
    <div data-testid="run-partial-results" style={{ marginTop: 6, color: "var(--pnv-text-secondary)" }}>
      {partial.length === 0 ? (
        "No trial finished before it stopped."
      ) : (
        <>
          <div>
            {partial.length === 1 ? "1 trial" : `${partial.length} trials`} finished before it stopped:
          </div>
          <ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>
            {partial.map((p) => (
              <li key={p.trial} style={{ fontFamily: "var(--pnv-font-mono)" }}>
                Trial {p.trial + 1}: {JSON.stringify(p.output)}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
