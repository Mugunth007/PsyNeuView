import { Button } from "@/components/common/Button";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { useModelStore } from "@/stores/modelStore";
import { findGscEdgeId } from "@/utils/gscEdgeId";
import { arrowNote } from "@/utils/placeCondition";
import { canRewrite, type OrderingCondition, type Schedule } from "@/utils/schedule";
import { overruled } from "@/utils/scheduleChecks";
import { orNotify, removeOrdering } from "@/utils/scheduleEdits";
import { Beneath, Card, faint, NotHeld, Says, ShowInCode, Warning, type Px } from "./parts";
import { NodeName } from "./ScheduleWords";

/** An ordering condition, with what it contradicts or goes against. */
export function OrderingCard({ schedule, c, fontPx: s, onEdit, named = false }: {
  schedule: Schedule;
  c: OrderingCondition;
  fontPx: Px;
  onEdit?: () => void;
  /** In a list of every node's: say whose it is. */
  named?: boolean;
}) {
  const edge = useModelStore((st) => findGscEdgeId(st.edges, c.id));
  const selected = useModelStore((st) => st.selectedEdgeId === edge);
  const catalog = useConditionCatalog();
  const lost = overruled(schedule, c);
  const note = lost ? null : arrowNote(schedule, c.owner, c.condition);
  return (
    <Card testId="node-ordering" fontPx={s}>
      <div>{named ? <><NodeName name={c.owner} varName={c.ownerVar} strong /> runs</> : "Runs"} <Says condition={c.condition} owner={c.owner} fontPx={s} /></div>
      <Beneath condition={c.condition} fontPx={s} />
      <NotHeld schedule={schedule} condition={c.condition} fontPx={s} />
      {lost && <Warning testId="ordering-overruled" fontPx={s}>Another ordering condition contradicts this one, and PsyNeuLink follows that one.</Warning>}
      {note && <div data-testid="ordering-against-arrow" style={faint(s)}>{note}</div>}
      {c.options && <div style={faint(s)}>It has settings of its own, shown only in its code.</div>}
      {c.why && <div style={faint(s)}>{c.why}</div>}
      <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
        {onEdit && c.editable && !c.options && canRewrite(c.condition, catalog) && (
          <Button kind="small" size="line" data-testid="ordering-edit" onClick={onEdit}>Edit</Button>
        )}
        {c.editable && (
          <Button kind="small" size="line" data-testid="ordering-remove" onClick={() => void orNotify(removeOrdering(schedule, c))}>Remove</Button>
        )}
        {edge && !selected && (
          <Button kind="small" size="line" data-testid="ordering-show-arrow" onClick={() => useModelStore.getState().setSelectedEdgeId(edge)}>Show its arrow</Button>
        )}
        <ShowInCode line={c.line} label={`the ordering condition on ${c.owner}`} />
      </div>
    </Card>
  );
}
