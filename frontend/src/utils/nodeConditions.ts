/** The graph's way to a node's conditions (#770): its menu, a scheduling arrow's menu, and "Runs when… finishes". */
import { currentCatalog } from "@/stores/conditionCatalogStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { findInSchedule, lines, partsText, sentence, type NodeNames } from "./schedule";
import { addCondition } from "./placeCondition";
import { orNotify, removeLine, removeOrdering } from "./scheduleEdits";

/** Where a node on the graph is in its schedule. */
function placed(nodeId: string) {
  const { nodes, schedules } = useModelStore.getState();
  const data = nodes.find((n) => n.id === nodeId)?.data as NodeNames | undefined;
  return data ? findInSchedule(schedules, data) : null;
}

/** "runs after COLOR HIDDEN has run 10 times", each with what takes it out. */
export function removableConditions(nodeId: string): { id: string; label: string; run: () => void }[] {
  const at = placed(nodeId);
  if (!at) return [];
  const { schedule, name } = at;
  const says = (c: Parameters<typeof sentence>[0]) => `Runs ${partsText(sentence(c, currentCatalog(), { owner: name }))}`;
  const own = schedule.conditions.find((c) => c.owner === name && c.editable);
  return [
    ...(own ? lines(own.condition).parts.map((c, i) => ({ id: `${i}`, label: says(c), run: () => void orNotify(removeLine(schedule, own, i)) })) : []),
    ...schedule.ordering.filter((c) => c.owner === name && c.editable).map((c) => ({
      id: c.id, label: says(c.condition), run: () => void orNotify(removeOrdering(schedule, c)),
    })),
  ];
}

export async function removeOrderingById(id: string): Promise<void> {
  const { schedules } = useModelStore.getState();
  const schedule = schedules.find((s) => s.ordering.some((c) => c.id === id));
  const c = schedule?.ordering.find((x) => x.id === id);
  if (!schedule || !c) return;
  await orNotify(c.editable ? removeOrdering(schedule, c) : Promise.resolve(c.why ?? "Only its code can change it."));
}

/** "Runs when… finishes" (#385): `owner` waits for `other`. */
export async function runsWhenFinished(ownerId: string, otherId: string): Promise<void> {
  const owner = placed(ownerId);
  const other = placed(otherId);
  const refuse = (why: string) => useNotificationStore.getState().addNotification("error", `Couldn't add the condition: ${why}`);
  if (!owner || !other) return refuse("that isn't a node PsyNeuLink schedules.");
  if (owner.schedule !== other.schedule) return refuse(`${owner.name} and ${other.name} are in different compositions, and a node can only wait for one in its own.`);
  const varOf = (at: typeof owner) => at.schedule.nodes.find((n) => n.name === at.name)?.varName;
  const [mine, theirs] = [varOf(owner), varOf(other)];
  if (!mine || !theirs || !owner.schedule.codeVar) return refuse("the code gives no name to write it with.");
  const { why } = await addCondition(owner.schedule, { name: owner.name, varName: mine }, { type: "WhenFinished", args: { dependency: theirs } });
  if (why) refuse(why);
}
