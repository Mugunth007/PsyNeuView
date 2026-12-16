/**
 * A composition's Scheduling section (#770): its mode, the order PsyNeuLink
 * works out, every condition, and when it stops. Shown with nothing selected
 * and for a selected composition, nested ones too.
 */
import { useState } from "react";
import { Button } from "@/components/common/Button";
import { DisclosureDetails } from "@/components/common/Disclosure";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { useModelStore } from "@/stores/modelStore";
import { everyOtherNode, stopSentence, stopStart, partsText, type Schedule, type StopRule } from "@/utils/schedule";
import { neverWarning } from "@/utils/scheduleChecks";
import { orNotify, setMode, setStop } from "@/utils/scheduleEdits";
import { ConditionForm } from "./ConditionForm";
import { OrderingCard } from "./OrderingCard";
import { Beneath, Card, faint, Heading, NotHeld, Says, ShowInCode, Warning, type Px } from "./parts";
import { NodeName, ScheduleWords } from "./ScheduleWords";

export function ScheduleOverview({ schedule, fontPx: s, title = "Scheduling" }: { schedule: Schedule; fontPx: Px; title?: string }) {
  const nested = useModelStore((st) => schedule.path.length > 0 || st.schedules.some((x) => x.path.includes(schedule.name)));
  const { conditions, ordering, ignored, nodes, controller } = schedule;
  const exact = schedule.mode === "EXACT_TIME";
  const varOf = (name: string) => nodes.find((n) => n.name === name)?.varName ?? null;
  const learning = new Set(nodes.filter((n) => n.learning).map((n) => n.name));
  const others = everyOtherNode(schedule);
  const never = neverWarning(schedule);
  if (nodes.length === 0) return <div data-testid="schedule-empty" style={faint(s)}>With no nodes yet, there is nothing to schedule.</div>;
  return (
    <div data-testid="schedule-overview" data-schedule="overview" style={{ marginTop: 10 }}>
      <DisclosureDetails
        defaultOpen
        summary={<span style={{ fontSize: s(13), fontWeight: 600, color: "var(--pnv-text-body)" }}>{title}</span>}
        summaryTestId="schedule-overview-fold"
        summaryStyle={{ borderBottom: "1px solid var(--pnv-border-faint)", paddingBottom: 3, marginBottom: 6, cursor: "pointer" }}
      >
        <div style={{ fontSize: s(12), color: "var(--pnv-text-body)", lineHeight: 1.5 }}>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }} data-tip="Exact time lets a condition name a moment in model time, such as every 2 ms">
            Mode:
            <select
              data-testid="schedule-mode" value={schedule.mode} disabled={!schedule.codeVar}
              onChange={(e) => void orNotify(setMode(schedule, e.target.value))}
              style={{ font: "inherit", padding: "1px 4px", borderRadius: 4, border: "1px solid var(--pnv-border)", background: "var(--pnv-surface)" }}
            >
              <option value="STANDARD">Standard</option>
              <option value="EXACT_TIME">Exact time</option>
            </select>
          </label>

          <Heading fontPx={s}>{exact ? "Order" : "Order within each pass — worked out for you"}</Heading>
          {schedule.problem ? (
            <Warning testId="schedule-problem" fontPx={s}>{schedule.problem}</Warning>
          ) : exact ? (
            <div data-testid="schedule-order">In exact time, every node is considered together at each moment, so there is no order.</div>
          ) : (
            <ol data-testid="schedule-order" style={{ margin: 0, paddingLeft: 22 }}>
              {schedule.order.map((step, i) => (
                <li key={i} style={{ padding: "1px 0" }}>
                  {step.map((n, j) => (
                    <span key={n}>
                      {j > 0 && ", "}<NodeName name={n} varName={varOf(n)} />
                      {learning.has(n) && <span style={faint(s)}> (while learning)</span>}
                    </span>
                  ))}
                </li>
              ))}
            </ol>
          )}
          {controller && (
            <div data-testid="schedule-controller" style={faint(s)}>
              <NodeName name={controller.name} varName={varOf(controller.name)} />, its controller, runs {controller.when} each {controller.scale.toLowerCase().replace("_", " ")}.
            </div>
          )}

          <Heading fontPx={s}>
            Conditions — {conditions.length} of {nodes.length - learning.size} nodes {conditions.length === 1 ? "has" : "have"} one
          </Heading>
          {conditions.map((c) => (
            <Card key={c.owner} testId="schedule-condition" fontPx={s}>
              <div><NodeName name={c.owner} varName={c.ownerVar} strong /> runs <Says condition={c.condition} owner={c.owner} fontPx={s} /></div>
              <Beneath condition={c.condition} fontPx={s} />
              <NotHeld schedule={schedule} condition={c.condition} fontPx={s} />
              {c.source === "psyneulink" && <div style={faint(s)}>Set by PsyNeuLink, not by this model&apos;s code.</div>}
            </Card>
          ))}
          {others && <div data-testid="schedule-others">{others}</div>}
          {never && <Warning testId="schedule-never" fontPx={s}>{never}</Warning>}

          {ordering.length > 0 && <Heading fontPx={s}>Ordering conditions</Heading>}
          {ordering.map((c) => <OrderingCard key={c.id} schedule={schedule} c={c} fontPx={s} named />)}

          {ignored.map((c, i) => (
            <Card key={i} warning testId="schedule-ignored" fontPx={s}>
              The code puts a condition on {c.owner}, which has no effect:{" "}
              {c.ownerKind === "projection" ? "PsyNeuLink runs a projection when the node it goes to runs." : `it isn't a node of ${schedule.name} itself.`}
              <Beneath condition={c.condition} fontPx={s} />
              <ShowInCode line={c.line} label={`the condition on ${c.owner}`} />
            </Card>
          ))}

          <Heading fontPx={s}>When it stops</Heading>
          {schedule.stops.map((rule) => <Stop key={rule.scale} schedule={schedule} rule={rule} nested={nested} fontPx={s} />)}
        </div>
      </DisclosureDetails>
    </div>
  );
}

/** "A trial ends when every node has run", and Change…. */
function Stop({ schedule, rule, nested, fontPx: s }: { schedule: Schedule; rule: StopRule; nested: boolean; fontPx: Px }) {
  const catalog = useConditionCatalog();
  const [editing, setEditing] = useState(false);
  const start = partsText(stopStart(rule.scale)).trim();
  if (editing) {
    return (
      <ConditionForm
        schedule={schedule} nested={nested} use="stop" owner={null} lead={start} present={rule.default ? undefined : rule.condition} saveLabel="Save" fontPx={s}
        onSave={async (spec) => {
          const why = await setStop(schedule, rule.scale, spec);
          if (!why) setEditing(false);
          return why;
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }
  const editable = schedule.stopsEditable;
  return (
    <div data-testid={`schedule-stop-${rule.scale.toLowerCase()}`} style={{ marginBottom: 4 }}>
      <ScheduleWords parts={stopSentence(rule, catalog)} fontPx={s(12)} />{" "}
      {rule.default ? <span style={faint(s)}>default</span> : <Beneath condition={rule.condition} fontPx={s} />}
      <div style={{ display: "flex", gap: 6 }}>
        {editable && <Button kind="link" data-testid="schedule-stop-change" aria-label={`Change when a ${rule.scale.toLowerCase()} ends`} style={{ fontSize: s(11) }} onClick={() => setEditing(true)}>Change…</Button>}
        {editable && !rule.default && (
          <Button kind="link" data-testid="schedule-stop-default" style={{ fontSize: s(11) }} onClick={() => void orNotify(setStop(schedule, rule.scale, null))}>Use the default</Button>
        )}
        {!editable && !rule.default && <ShowInCode line={schedule.stopsLine} label="when it stops" />}
      </div>
    </div>
  );
}
