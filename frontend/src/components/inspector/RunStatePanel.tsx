/**
 * Run State panel — unified "what's happening right now" view for the active
 * trace step (#355).
 *
 * Joins data that used to live in three or four scattered surfaces (canvas
 * pill, trace bar, collapsed snapshot table) into one place:
 *  - traceStep / executionTrace      (active step + active nodes)
 *  - executionTrialBoundaries        (trial-relative formatting)
 *  - debuggerSnapshots               (category + raw snapshot row)
 *  - traceStepValues                 (per-node value map)
 *
 * Semantic labels for vector dimensions will render here once #356 / #361
 * lands — the per-node values table is the primary consumer.
 *
 * PsyNeuLink labels (#540), as the Run tab's trial cards show them: a value
 * that matches one of its port's output labels has the label beside it, and
 * an input node shows the label its trial was given in the Run tab.
 */

import { DisclosureDetails } from "@/components/common/Disclosure";
import { useMemo, useState, type CSSProperties } from "react";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { partsText, sentence, type Schedule } from "@/utils/schedule";
import { useModelStore, type MechanismData } from "@/stores/modelStore";
import { formatTraceValue } from "@/utils/traceValues";
import {
  resolveOutputLabels,
  formatLabeledValue,
  expandMultiPort,
} from "@/utils/labels";
import { GridLegend, ValueGrid, ValueViewToggle, poolValues, useNodeGrid } from "@/components/common/ValueGrid";
import { MIN_GRID_SIZE, numericVector } from "@/utils/valueGrid";
import { useRunResults } from "@/stores/runResultsStore";
import { OutOfDateNote } from "@/components/common/OutOfDateNote";
import { stepInputLabels, stepOutputLabels } from "@/utils/resultLabels";
import { InputLabelTag, OutputLabelTag } from "@/components/inspector/OutputLabelTag";

interface QueueNode {
  name: string;
  /** What the trace may call it. */
  known: string[];
}

function queueNode(schedule: Schedule, name: string): QueueNode {
  const varName = schedule.nodes.find((n) => n.name === name)?.varName;
  return { name, known: [name, name.replace(/-\d+$/, ""), ...(varName ? [varName] : [])] };
}

export function RunStatePanel() {
  const traceStep = useModelStore((s) => s.traceStep);
  const executionTrace = useModelStore((s) => s.executionTrace);
  const trialBoundaries = useModelStore((s) => s.executionTrialBoundaries);
  const snapshots = useModelStore((s) => s.debuggerSnapshots);
  const traceStepValues = useModelStore((s) => s.traceStepValues);
  // #387: the order PsyNeuLink works out, with each node's condition in words,
  // so the queue can show which have run and why a node waits.
  const schedules = useModelStore((s) => s.schedules);
  const catalog = useConditionCatalog();
  // #361 Layer 3: sidecar labels resolved per-row in the values table.
  const modelLabels = useModelStore((s) => s.modelLabels);
  // #401: need each node's outputPorts metadata to render multi-port
  // values per-port instead of as one ellipsized string.
  const nodes = useModelStore((s) => s.nodes);
  const nodesByName = useMemo(() => {
    const map = new Map<string, MechanismData>();
    for (const n of nodes) {
      const d = n.data as unknown as MechanismData;
      if (d?.varName) map.set(d.varName, d);
      if (d?.label) map.set(d.label, d);
    }
    return map;
  }, [nodes]);

  // #540: the inputs the run was sent, for the label each trial was given.
  const trialInputs = useRunResults((s) => s.results?.trialInputs);
  // #674: the run behind this trace is out of date: dim, with the note.
  const staleBecause = useRunResults((s) => s.staleBecause);
  const runAgain = useRunResults((s) => s.runAgain);
  const outOfDate = staleBecause.length > 0;

  const totalSteps = executionTrace.length;
  const hasTrialNav = trialBoundaries.length > 1;

  // Mirrors TraceControls' currentTrial computation.
  const currentTrial = useMemo(() => {
    if (traceStep === null || trialBoundaries.length === 0) return null;
    let t = 0;
    for (let i = 0; i < trialBoundaries.length; i++) {
      if (trialBoundaries[i] <= traceStep) t = i;
      else break;
    }
    return t;
  }, [traceStep, trialBoundaries]);

  const trialStart =
    currentTrial !== null ? trialBoundaries[currentTrial] : 0;
  const trialEnd =
    currentTrial !== null && currentTrial < trialBoundaries.length - 1
      ? trialBoundaries[currentTrial + 1]
      : totalSteps;
  const stepInTrial =
    traceStep !== null ? traceStep - trialStart : null;
  const stepsThisTrial = trialEnd - trialStart;

  // Walk snapshots once to recover the step-mapping for each entry, then find
  // the EXECUTION_SET (or first NODE_EXECUTION) at the current step — that
  // gives us the category to show.
  const snapshotsAtStep = useMemo(() => {
    if (traceStep === null) return [];
    const out: typeof snapshots = [];
    let step = -1;
    for (const snap of snapshots) {
      if (snap.category === "EXECUTION_SET") {
        step += 1;
        if (step === traceStep) out.push(snap);
      } else if (snap.category === "NODE_EXECUTION") {
        if (step === traceStep) out.push(snap);
      }
    }
    return out;
  }, [snapshots, traceStep]);

  const activeNodes =
    traceStep !== null && executionTrace[traceStep]
      ? executionTrace[traceStep]
      : [];

  // #770: a row for each step of each composition; a nested one's are its own.
  const queue = useMemo(
    () => schedules.flatMap((schedule) => schedule.order.map((phase, i) => ({ schedule, i, phase: phase.map((n) => queueNode(schedule, n)) }))),
    [schedules],
  );
  // The trace names a node by its variable, or by its name without PsyNeuLink's number.
  const isIn = (names: Iterable<string>, node: QueueNode) => [...names].some((n) => node.known.includes(n));

  // #533: the row with a node running now, so the summary line can still say
  // "phase X firing now" with the section folded. -1 when nothing is.
  const activePhaseIdx = useMemo(
    () => queue.findIndex(({ phase }) => phase.some((n) => isIn(activeNodes, n))),
    [queue, activeNodes],
  );

  // #533: foldable Consideration queue. Defaults to open so first-use feels
  // unchanged; the user can fold it on busy compositions where it dominates
  // the panel. Local state — collapsed state doesn't need cross-session
  // persistence today (issue notes this as nice-to-have, not required).
  const [queueOpen, setQueueOpen] = useState(true);

  // #387: every node that has already fired at or before the current step,
  // so the queue view can grey out spent nodes and distinguish them from
  // the ones still pending in this trial's remaining phases.
  const firedNodes = useMemo(() => {
    const set = new Set<string>();
    if (traceStep === null) return set;
    for (let i = 0; i <= traceStep && i < executionTrace.length; i++) {
      for (const n of executionTrace[i]) set.add(n);
    }
    return set;
  }, [executionTrace, traceStep]);

  const valuesAtStep =
    traceStep !== null ? traceStepValues.get(traceStep) : undefined;

  // #1387: every value each node takes across the run's steps, so a grid's
  // shading stays put as the trace steps and only the cells change.
  const pooledByNode = useMemo(() => {
    const all = new Map<string, unknown[]>();
    for (const byNode of traceStepValues.values()) {
      for (const [node, entry] of Object.entries(byNode)) {
        all.set(node, [...(all.get(node) ?? []), entry.value]);
      }
    }
    const out = new Map<string, number[]>();
    for (const [node, values] of all) out.set(node, poolValues(values));
    return out;
  }, [traceStepValues]);

  if (totalSteps === 0) {
    return (
      <div style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-13)" }}>
        Run a model and step through the trace to see what's happening at
        each scheduler step.
      </div>
    );
  }

  if (traceStep === null) {
    return (
      <div style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-13)" }}>
        No active trace step. Use the trace bar's ▶ to step forward.
      </div>
    );
  }

  const setSnap = snapshotsAtStep.find((s) => s.category === "EXECUTION_SET");
  const nodeExecSnaps = snapshotsAtStep.filter(
    (s) => s.category === "NODE_EXECUTION",
  );

  return (
    <div
      data-testid="run-state-body"
      data-stale={outOfDate ? "true" : "false"}
      className={outOfDate ? "pnv-out-of-date" : undefined}
      style={{ padding: "12px 16px", fontSize: "var(--pnv-fs-13)", lineHeight: 1.5 }}
    >
      {outOfDate && (
        <OutOfDateNote because={staleBecause} onRefresh={runAgain} testId="run-state-out-of-date" />
      )}
      <div
        style={{
          fontSize: "var(--pnv-fs-12)",
          fontWeight: 700,
          color: "var(--pnv-text-body)",
          marginBottom: 8,
          letterSpacing: 0.3,
        }}
      >
        RUN STATE — CURRENT STEP
      </div>

      {/* Step + trial position */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text-body)" }}>
          Step <b>{traceStep + 1}</b> of {totalSteps}
        </div>
        {hasTrialNav && currentTrial !== null && stepInTrial !== null && (
          <div style={{ fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)" }}>
            Trial <b>{currentTrial + 1}</b> of {trialBoundaries.length}
            {" · "}step {stepInTrial + 1} of {stepsThisTrial}
          </div>
        )}
      </div>

      {/* Category */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-11)", textTransform: "uppercase", letterSpacing: 0.3 }}>
          Category
        </span>
        <div style={{ fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-primary)", fontWeight: 600 }}>
          {setSnap ? setSnap.category : nodeExecSnaps.length > 0 ? "NODE_EXECUTION" : "—"}
        </div>
      </div>

      {/* Active nodes */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-11)", textTransform: "uppercase", letterSpacing: 0.3 }}>
          Active nodes
        </span>
        <div style={{ fontFamily: "var(--pnv-font-mono)", color: "var(--pnv-text-body)" }}>
          {activeNodes.length > 0 ? activeNodes.join(", ") : "—"}
        </div>
      </div>

      {/* Per-node values */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-11)", textTransform: "uppercase", letterSpacing: 0.3 }}>
          Values at this step
        </span>
        {valuesAtStep && Object.keys(valuesAtStep).length > 0 ? (
          <table
            style={{
              width: "100%",
              fontFamily: "var(--pnv-font-mono)",
              fontSize: "var(--pnv-fs-12)",
              borderCollapse: "collapse",
              marginTop: 4,
            }}
          >
            <tbody>
              {Object.entries(valuesAtStep).map(([node, entry]) => {
                const meta = nodesByName.get(node);
                const key = node.replace(/-\d+$/, "");
                // #540: a port's output label for the value at this step, and
                // the input label this trial was given (input nodes).
                const outLabels = (value: unknown, port: number) => stepOutputLabels(meta, value, port);
                const typed = stepInputLabels(meta, key, trialInputs, currentTrial ?? 0);
                // #401: split multi-port values into per-port rows so a
                // mechanism like LC (one output port per modulated target)
                // doesn't get smashed into one ellipsized string. Single-port
                // values render as one row, identical to the prior behavior.
                const ports = expandMultiPort(
                  entry.value,
                  meta?.outputPorts,
                  node,
                  modelLabels,
                );
                if (ports) {
                  return (
                    <tr key={node} style={{ borderBottom: "1px solid var(--pnv-border-faint)", verticalAlign: "top" }}>
                      <td style={{ padding: "3px 6px", color: "var(--pnv-text-body)", width: "30%" }}>
                        {node}
                      </td>
                      <td style={{ padding: "3px 6px", color: "var(--pnv-trace-value)", wordBreak: "break-all" }}>
                        {ports.map((p, pi) => (
                          <div key={p.portName} style={{ display: "flex", gap: 8, lineHeight: 1.5 }}>
                            {/* #404: when a sidecar display_name is set,
                                surface it as the port row's label and put
                                the technical PNL name in the hover so
                                developers can still cross-reference. */}
                            <span
                              style={{ color: "var(--pnv-text-hint)", flexShrink: 0, minWidth: 90 }}
                              data-tip={p.displayName ? `port.name = ${p.portName}` : ""}
                            >
                              {p.displayName ?? p.portName}
                            </span>
                            <span data-tip={formatTraceValue(p.value, 1000)}>
                              {formatLabeledValue(p.value, p.labels, { maxLen: 1000 })}
                            </span>
                            <OutputLabelTag labels={outLabels(p.value, pi)} testId={`runstate-label-${key}-${pi}`} />
                            {typed && typed.length === ports.length && (
                              <InputLabelTag label={typed[pi]} testId={`runstate-input-label-${key}-${pi}`} />
                            )}
                          </div>
                        ))}
                      </td>
                    </tr>
                  );
                }
                // #11: prefer model-intrinsic element_names on the
                // node's outputPorts before falling through to sidecar.
                const labels = resolveOutputLabels(
                  modelLabels,
                  node,
                  undefined,
                  meta?.outputPorts,
                );
                return (
                  <SingleValueRow
                    key={node}
                    node={node}
                    meta={meta}
                    value={entry.value}
                    text={formatLabeledValue(entry.value, labels, { maxLen: 1000 })}
                    scaleFrom={pooledByNode.get(node)}
                    outputLabels={outLabels(entry.value, 0)}
                    inputLabel={typed?.[0] ?? null}
                  />
                );
              })}
            </tbody>
          </table>
        ) : (
          <div style={{ color: "var(--pnv-text-faint)", fontSize: "var(--pnv-fs-12)", fontStyle: "italic" }}>
            No per-node values captured. Either the PsyNeuLink build lacks
            the <code>_debugger</code> hook, or this step boundary doesn't
            include <code>NODE_EXECUTION</code> snapshots.
          </div>
        )}
      </div>

      {/* #387: Consideration queue with per-step status. Each phase is a
          concurrent consideration set; nodes are colored by whether they're
          firing now (the selection blue the graph's step ring uses, #365),
          already spent (grey), or still pending (outline).
          The hover ties a node back to the condition that gates it.
          #533: foldable — defaults to open so the section keeps the same
          first-use feel, but lets the user collapse it on busy compositions
          where it dominates the panel. Matches the fold pattern used
          by the Raw snapshots section below.
          Rendered below the values table so the per-step values stay near
          the top of the panel where vertical space is scarce. */}
      {queue.length > 0 && (
        <DisclosureDetails
          open={queueOpen}
          onToggle={setQueueOpen}
          style={{ marginBottom: 12 }}
          summaryStyle={{ cursor: "pointer", color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-11)", textTransform: "uppercase", letterSpacing: 0.3 }}
          summary={
            <>
              Consideration queue ({queue.length} phase{queue.length === 1 ? "" : "s"}
              {activePhaseIdx !== -1 ? ` — phase ${activePhaseIdx + 1} firing now` : ""})
            </>
          }
        >
          <div style={{ marginTop: 4, display: "flex", flexDirection: "column", gap: 4 }}>
            {queue.map(({ schedule, i, phase }, phaseIdx) => (
              <div key={phaseIdx} style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                <span
                  style={{
                    fontFamily: "var(--pnv-font-mono)",
                    fontSize: "var(--pnv-fs-11)",
                    color: "var(--pnv-text-faint)",
                    flexShrink: 0,
                    minWidth: 28,
                  }}
                >
                  #{phaseIdx + 1}
                </span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {schedules.length > 1 && i === 0 && (
                    <span style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)" }}>{schedule.name}:</span>
                  )}
                  {phase.map((placed) => {
                    const node = placed.name;
                    const isActive = isIn(activeNodes, placed);
                    const isFired = isIn(firedNodes, placed);
                    const own = schedule.conditions.find((c) => c.owner === node);
                    const expl = own && `runs ${partsText(sentence(own.condition, catalog, { owner: node }))}`;
                    // Active beats fired (the current step's nodes are also in
                    // firedNodes since the walk is inclusive of traceStep).
                    const status = isActive
                      ? "active"
                      : isFired
                        ? "fired"
                        : "pending";
                    const style: CSSProperties = {
                      fontFamily: "var(--pnv-font-mono)",
                      fontSize: "var(--pnv-fs-11)",
                      padding: "1px 6px",
                      borderRadius: 3,
                      ...(status === "active"
                        ? {
                            background: "var(--pnv-step-active-fill)",
                            color: "var(--pnv-step-active-text)",
                            boxShadow: "inset 0 0 0 1px var(--pnv-step-active-ring)",
                            fontWeight: 600,
                          }
                        : status === "fired"
                          ? { background: "var(--pnv-surface-sunken)", color: "var(--pnv-text-faint)" }
                          : { border: "1px solid var(--pnv-border)", color: "var(--pnv-text-secondary)" }),
                    };
                    return (
                      <span
                        key={node}
                        style={style}
                        data-testid="run-state-queue-node"
                        data-node={node}
                        data-step={status}
                        className={status === "active" ? "pnv-step-active" : undefined}
                        data-tip={expl ? `${node} — ${expl}` : node}
                      >
                        {node}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 6, display: "flex", gap: 12, fontSize: "var(--pnv-fs-10)", color: "var(--pnv-text-hint)" }}>
            <span><span style={{ display: "inline-block", width: 8, height: 8, background: "var(--pnv-step-active-fill)", boxShadow: "inset 0 0 0 1px var(--pnv-step-active-ring)", borderRadius: 2, marginRight: 4 }} />firing now</span>
            <span><span style={{ display: "inline-block", width: 8, height: 8, background: "var(--pnv-surface-sunken)", border: "1px solid var(--pnv-border-light)", borderRadius: 2, marginRight: 4 }} />fired</span>
            <span><span style={{ display: "inline-block", width: 8, height: 8, border: "1px solid var(--pnv-border)", borderRadius: 2, marginRight: 4 }} />pending</span>
          </div>
        </DisclosureDetails>
      )}

      {/* Raw snapshot rows — fallback for everything not yet labeled */}
      {snapshotsAtStep.length > 0 && (
        <DisclosureDetails
          style={{ marginTop: 8 }}
          summaryStyle={{ cursor: "pointer", color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-11)", textTransform: "uppercase", letterSpacing: 0.3 }}
          summary={<>Raw snapshots at this step ({snapshotsAtStep.length})</>}
        >
          <pre
            style={{
              fontSize: "var(--pnv-fs-11)",
              fontFamily: "var(--pnv-font-mono)",
              background: "var(--pnv-surface-muted)",
              border: "1px solid var(--pnv-border-faint)",
              borderRadius: 3,
              padding: 6,
              marginTop: 6,
              overflow: "auto",
              maxHeight: 180,
            }}
          >
            {JSON.stringify(snapshotsAtStep, null, 2)}
          </pre>
        </DisclosureDetails>
      )}
    </div>
  );
}

/**
 * One node's row in "Values at this step": its name, and its value as text
 * or (#1387) as a grid, with the "list | grid" toggle under the name when the
 * value is a vector big enough to draw.
 */
function SingleValueRow({
  node,
  meta,
  value,
  text,
  scaleFrom,
  outputLabels,
  inputLabel,
}: {
  node: string;
  meta: MechanismData | undefined;
  value: unknown;
  text: string;
  scaleFrom?: number[];
  /** #540: the PsyNeuLink output labels the value matches. */
  outputLabels?: string[];
  /** #540: the input label this trial was given, for an input node. */
  inputLabel?: string | null;
}) {
  const declared = meta?.outputPorts?.[0]?.shape;
  const { view, grid, size } = useNodeGrid([node, meta?.label, meta?.varName], value, declared, scaleFrom);
  const key = node.replace(/-\d+$/, "");
  return (
    <tr style={{ borderBottom: "1px solid var(--pnv-border-faint)", verticalAlign: "top" }}>
      <td style={{ padding: "3px 6px", color: "var(--pnv-text-body)", width: "30%" }}>
        {node}
        {size >= MIN_GRID_SIZE && numericVector(value) && (
          <div style={{ marginTop: 2 }}>
            <ValueViewToggle
              node={key}
              size={size}
              view={view}
              shape={grid?.shape}
              testId={`runstate-value-view-${key}`}
            />
          </div>
        )}
      </td>
      <td
        style={{ padding: "3px 6px", color: "var(--pnv-trace-value)", wordBreak: "break-all" }}
        data-tip={grid ? undefined : formatTraceValue(value, 1000)}
      >
        {grid ? (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
            <ValueGrid grid={grid} cell={14} node={key} testId={`runstate-value-grid-${key}`} />
            <GridLegend scale={grid.scale} testId={`runstate-value-legend-${key}`} />
            <OutputLabelTag labels={outputLabels} testId={`runstate-label-${key}`} />
            <InputLabelTag label={inputLabel} testId={`runstate-input-label-${key}`} />
          </div>
        ) : (
          /* #401: no hard char cap — let the cell wrap. The title attribute
             still carries the full string for a quick hover-copy if needed. */
          <>
            {text}
            <OutputLabelTag labels={outputLabels} testId={`runstate-label-${key}`} />
            <InputLabelTag label={inputLabel} testId={`runstate-input-label-${key}`} />
          </>
        )}
      </td>
    </tr>
  );
}
