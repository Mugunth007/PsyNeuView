/** The Inspector for a selected scheduling arrow (#770): the ordering condition it draws. */
import { useState } from "react";
import { useModelStore } from "@/stores/modelStore";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { placeOrdering } from "@/utils/placeCondition";
import { ConditionForm } from "./ConditionForm";
import { OrderingCard } from "./OrderingCard";
import { NodeName } from "./ScheduleWords";
import { faint, type Px } from "./parts";

export function OrderingArrow({ id, fontPx: s }: { id: string; fontPx: Px }) {
  const schedules = useModelStore((st) => st.schedules);
  const catalog = useConditionCatalog();
  const [editing, setEditing] = useState(false);
  const schedule = schedules.find((x) => x.ordering.some((c) => c.id === id));
  const c = schedule?.ordering.find((x) => x.id === id);
  if (!schedule || !c) return <div style={faint(s)}>This condition isn&apos;t in the model any more.</div>;
  return (
    <div data-testid="ordering-arrow">
      <div style={{ marginBottom: 6 }}><NodeName name={c.owner} varName={c.ownerVar} strong /></div>
      {editing ? (
        <ConditionForm
          schedule={schedule} nested={false} use="ordering" owner={c.owner} lead={`${c.owner} runs`} present={c.condition} saveLabel="Save" fontPx={s}
          onSave={async (spec) => {
            const { done, why } = await placeOrdering(schedule, { name: c.owner, varName: c.ownerVar ?? "" }, spec, catalog, c);
            if (done) setEditing(false);
            return why ?? null;
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <OrderingCard schedule={schedule} c={c} fontPx={s} onEdit={() => setEditing(true)} />
      )}
    </div>
  );
}
