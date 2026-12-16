/**
 * A node's Scheduling section (#770): when it runs, its place in the order,
 * what waits for it, and how often it ran in the last run. Every condition it
 * has can be changed here, or says why not.
 */
import { useState } from "react";
import { Button } from "@/components/common/Button";
import { DisclosureDetails } from "@/components/common/Disclosure";
import { OutOfDateNote } from "@/components/common/OutOfDateNote";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { useModelStore } from "@/stores/modelStore";
import { useRunResults } from "@/stores/runResultsStore";
import { STALE_STYLE } from "@/stores/runStaleness";
import { useScheduleFocus } from "@/stores/scheduleFocusStore";
import {
  canRewrite, defaultSentence, graphNodeFor, lines, mentions, ranWords, stepOf, toSpec, waitsFor, withLine,
  type Condition, type ConditionSpec, type NodeCondition, type OrderingCondition, type Schedule,
} from "@/utils/schedule";
import { neverWarning } from "@/utils/scheduleChecks";
import { orNotify, removeLine } from "@/utils/scheduleEdits";
import { addCondition, changeCondition, placeOrdering, type Placed } from "@/utils/placeCondition";
import { ConditionForm } from "./ConditionForm";
import { OrderingCard } from "./OrderingCard";
import { Beneath, Card, faint, Heading, NotHeld, Says, ShowInCode, Warning, type Px } from "./parts";
import { NodeName, ScheduleWords } from "./ScheduleWords";

interface Props {
  schedule: Schedule;
  /** The node's name in it. */
  name: string;
  fontPx: Px;
  title?: string;
}

/** `line` is the one being changed; without it, or `present`, a new one. */
type Editing = null | { use: "node"; line?: number } | { use: "ordering"; present?: OrderingCondition };

export function NodeSchedule({ schedule, name, fontPx: s, title = "Scheduling" }: Props) {
  const catalog = useConditionCatalog();
  const schedules = useModelStore((st) => st.schedules);
  const [editing, setEditing] = useState<Editing>(null);
  const node = schedule.nodes.find((n) => n.name === name)!;
  const own = schedule.conditions.find((c) => c.owner === name);
  const ordering = schedule.ordering.filter((c) => c.owner === name);
  const ignored = schedules.flatMap((x) => x.ignored.filter((c) => c.owner === name).map((c) => ({ ...c, where: x.name })));
  const canAdd = !!schedule.codeVar && !!node.varName;
  const nested = schedule.path.length > 0 || schedules.some((x) => x.path.includes(schedule.name));
  const me = { name, varName: node.varName ?? "" };
  const after = (schedule.after[name] ?? []).map((n) => schedule.nodes.find((x) => x.name === n)!).filter(Boolean);
  const step = stepOf(schedule, name);
  const waiting = waitsFor(schedule, name, catalog);

  const { how, parts } = own ? lines(own.condition) : { how: null, parts: [] };
  const never = neverWarning(schedule, name);

  const changeNumber = (c: NodeCondition, line: Condition, i: number) => {
    if (!c.editable || !canRewrite(line, catalog)) return undefined;
    return (arg: string, n: number) => {
      const spec = toSpec(line) as { type: string; args: Record<string, never> };
      return place(changeCondition(schedule, me, withLine(c.condition, i, { ...spec, args: { ...spec.args, [arg]: n } })));
    };
  };
  /** Close the form when the change was made; keep it, with the reason, when not. */
  const finish = async (placed: Promise<Placed>): Promise<string | null> => {
    const { done, why } = await placed;
    if (done) setEditing(null);
    return why ?? null;
  };

  return (
    <div data-testid="node-schedule" data-schedule="node" style={{ minWidth: 180 }}>
      <DisclosureDetails
        defaultOpen
        summary={<span style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)" }}>{title}</span>}
        summaryTestId="node-schedule-fold"
        summaryStyle={{ borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3, marginBottom: 6, cursor: "pointer" }}
      >
        <div style={{ fontSize: s(12), color: "var(--pnv-text-body)", lineHeight: 1.5 }}>
          <Heading fontPx={s}>When it runs</Heading>
          {own ? (
            <Card testId="node-condition" fontPx={s}>
              {how && (
                <div style={{ marginBottom: 2 }}>
                  Runs when{" "}
                  {own.editable ? (
                    <select
                      aria-label="All or any of these" data-testid="condition-how" value={how}
                      onChange={(e) => void place(changeCondition(schedule, me, { type: e.target.value, args: { conditions: parts.map((_, i) => ({ keep: [i] })) } }))}
                      style={{ font: "inherit", fontWeight: 600, padding: "0 2px", borderRadius: 4, border: "1px solid var(--pnv-border)", background: "var(--pnv-surface)" }}
                    >
                      <option value="All">all</option>
                      <option value="Any">any</option>
                    </select>
                  ) : <strong>{how === "All" ? "all" : "any"}</strong>}{" "}
                  of these {how === "All" ? "are" : "is"} true:
                </div>
              )}
              <ul style={{ listStyle: how ? "disc" : "none", margin: 0, paddingLeft: how ? 16 : 0 }}>
                {parts.map((line, i) => (
                  <li key={i} data-testid="node-condition-line" style={{ marginBottom: how ? 6 : 0 }}>
                    {editing?.use === "node" && editing.line === i ? (
                      <ConditionForm
                        schedule={schedule} nested={nested} use="node" owner={name} lead={`${name} runs`} present={line} saveLabel="Save" fontPx={s}
                        onSave={(spec) => finish(changeCondition(schedule, me, withLine(own.condition, i, how ? within(spec, i) : spec)))}
                        onCancel={() => setEditing(null)}
                      />
                    ) : (
                      <>
                        <div>{!how && "Runs "}<Says condition={line} owner={name} onNumber={changeNumber(own, line, i)} fontPx={s} /></div>
                        <Beneath condition={line} fontPx={s} />
                        <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                          {own.editable && canRewrite(line, catalog) && (
                            <Button kind="small" size="line" data-testid="condition-edit" onClick={() => setEditing({ use: "node", line: i })}>Edit</Button>
                          )}
                          {own.editable && (
                            <Button kind="small" size="line" data-testid="condition-remove" onClick={() => void orNotify(removeLine(schedule, own, i))}>Remove</Button>
                          )}
                          {!how && <ShowInCode line={own.line} label={`the condition on ${name}`} />}
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {how && <ShowInCode line={own.line} label={`the conditions on ${name}`} />}
              <NotHeld schedule={schedule} condition={own.condition} fontPx={s} />
              {own.why && <div style={faint(s)}>{own.why}</div>}
              {own.replaced && (
                <Warning testId="condition-replaced" fontPx={s}>
                  {own.replaced.length === 1 ? `The code also sets one at line ${own.replaced[0]}` : `The code also sets others at lines ${own.replaced.join(", ")}`}; PsyNeuLink keeps only the last.
                </Warning>
              )}
            </Card>
          ) : (
            <div data-testid="node-condition-default">
              Runs <ScheduleWords parts={defaultSentence(schedule, name)} fontPx={s(12)} />.
              <div style={faint(s)}>It has no condition, so PsyNeuLink decides by what it receives.</div>
            </div>
          )}
          {never && <Warning testId="condition-never" fontPx={s}>{never}</Warning>}

          {ignored.map((c, i) => (
            <Card key={i} warning testId="node-condition-ignored" fontPx={s}>
              The code gives it a condition in {c.where}, which has no effect: {c.where} doesn&apos;t hold this node itself.
              <Beneath condition={c.condition} fontPx={s} />
              <ShowInCode line={c.line} label={`the condition on ${name} in ${c.where}`} />
            </Card>
          ))}

          {editing?.use === "node" && editing.line === undefined && (
            <ConditionForm
              schedule={schedule} nested={nested} use="node" owner={name} lead={`${name} runs`} saveLabel="Add" fontPx={s}
              onSave={(spec) => finish(addCondition(schedule, me, spec))}
              onCancel={() => setEditing(null)}
            />
          )}
          {!editing && canAdd && (
            <Button
              kind="small" size="tall" style={{ fontSize: s(11), marginTop: 4 }} data-testid="condition-add"
              disabled={!!own && !own.editable} data-tip={own && !own.editable ? own.why : undefined}
              onClick={() => setEditing({ use: "node" })}
            >
              + Add a condition
            </Button>
          )}
          {!canAdd && (
            <div style={faint(s)}>
              {schedule.codeVar ? "The code makes this node without a name of its own, so a condition can only be added in the code." : `${schedule.name} sets its own schedule.`}
            </div>
          )}

          {step !== null && (
            <>
              <Heading fontPx={s}>Place in the order</Heading>
              <div data-testid="node-schedule-place">
                {schedule.mode === "EXACT_TIME" ? (
                  "In exact time, every node is considered together at each moment."
                ) : (
                  <>
                    Step {step} of {schedule.order.length}
                    {after.length > 0 && <>, after {after.map((n, i) => (
                      <span key={n.name}>{i > 0 && (i === after.length - 1 ? " and " : ", ")}<NodeName name={n.name} varName={n.varName} /></span>
                    ))}</>}
                  </>
                )}
                {node.learning && <div style={faint(s)}>It runs only while the model learns.</div>}
              </div>
            </>
          )}
          {ordering.map((c) =>
            editing?.use === "ordering" && editing.present?.id === c.id ? (
              <ConditionForm
                key={c.id} schedule={schedule} nested={nested} use="ordering" owner={name} lead={`${name} runs`} present={c.condition} saveLabel="Save" fontPx={s}
                onSave={(spec) => finish(placeOrdering(schedule, me, spec, catalog, c))}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <OrderingCard key={c.id} schedule={schedule} c={c} fontPx={s} onEdit={() => setEditing({ use: "ordering", present: c })} />
            ),
          )}
          {editing?.use === "ordering" && !editing.present && (
            <ConditionForm
              schedule={schedule} nested={nested} use="ordering" owner={name} lead={`${name} runs`} saveLabel="Add" fontPx={s}
              onSave={(spec) => finish(placeOrdering(schedule, me, spec, catalog))}
              onCancel={() => setEditing(null)}
            />
          )}
          {!editing && canAdd && (
            <Button
              kind="small" size="tall" style={{ fontSize: s(11), marginTop: 4 }} data-testid="ordering-add"
              data-tip="Say which node it runs before, after or together with"
              onClick={() => setEditing({ use: "ordering" })}
            >
              + Order it
            </Button>
          )}

          <Heading fontPx={s}>What waits for it</Heading>
          {waiting.length === 0 ? (
            <div data-testid="node-schedule-waiting">Nothing.</div>
          ) : (
            <ul data-testid="node-schedule-waiting" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {waiting.map((w, i) => (
                <li key={i}>
                  {w.owner && <><NodeName name={w.owner} varName={w.ownerVar} strong /> runs </>}
                  <ScheduleWords parts={w.text} fontPx={s(12)} />
                </li>
              ))}
            </ul>
          )}

          <LastRun schedule={schedule} name={name} condition={own?.condition} fontPx={s} />

          <div style={{ marginTop: 10 }}>
            <WholeSchedule schedule={schedule} />
          </div>
        </div>
      </DisclosureDetails>
    </div>
  );
}

/** Make a change from a place with nowhere of its own to say why it failed. */
const place = (placed: Promise<Placed>) => orNotify(placed.then((p) => p.why ?? null));

/** A kept part of line `i`, counted from the node's whole condition. */
function within(spec: ConditionSpec, i: number): ConditionSpec {
  if ("keep" in spec) return { keep: [i, ...spec.keep] };
  const { condition, conditions } = spec.args as { condition?: ConditionSpec; conditions?: ConditionSpec[] };
  return { type: spec.type, args: {
    ...spec.args,
    ...(condition ? { condition: within(condition, i) } : {}),
    ...(conditions ? { conditions: conditions.map((c) => within(c, i)) } : {}),
  } };
}

/** To the composition's own Scheduling section: its frame, or the model with nothing selected. */
function WholeSchedule({ schedule }: { schedule: Schedule }) {
  const nodes = useModelStore((s) => s.nodes);
  const frame = schedule.path.length ? graphNodeFor(nodes, schedule.name, schedule.varName) : undefined;
  return (
    <Button kind="link" data-testid="schedule-whole" onClick={() => {
      useModelStore.getState().setSelectedNodeId(frame?.id ?? null);
      useScheduleFocus.getState().show(null);
    }}>
      {schedule.path.length ? `See ${schedule.name}'s whole schedule` : "See the whole model's schedule"}
    </Button>
  );
}

/** Counts PsyNeuLink kept in the last run; none are worked out here. */
function LastRun({ schedule, name, condition, fontPx: s }: { schedule: Schedule; name: string; condition?: Condition; fontPx: Px }) {
  const results = useRunResults((st) => st.results);
  const because = useRunResults((st) => st.staleBecause);
  const runAgain = useRunResults((st) => st.runAgain);
  if (!results) return null;
  const counts = results.runCounts?.find((c) => c.composition === schedule.name);
  const mine = counts?.nodes[name];
  const named = condition ? schedule.nodes.filter((n) => n.name !== name && mentions(condition, n.name) && counts?.nodes[n.name]) : [];
  return (
    <div data-testid="node-schedule-last-run">
      <Heading fontPx={s}>Last run</Heading>
      <OutOfDateNote because={because} onRefresh={runAgain} testId="schedule-out-of-date" />
      {counts && mine ? (
        <div style={because.length ? STALE_STYLE : undefined}>
          Ran {ranWords(mine, counts.trials)}.
          {named.map((n) => <span key={n.name}> {n.name} ran {ranWords(counts.nodes[n.name], counts.trials)}.</span>)}
        </div>
      ) : (
        <div style={faint(s)}>That run kept no count of how often each node ran.</div>
      )}
    </div>
  );
}
