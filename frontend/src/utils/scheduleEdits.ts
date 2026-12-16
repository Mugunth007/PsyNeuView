/**
 * Changes to a model's schedule (#770): each is one change to its code, through
 * `editModel`, and one Undo. The menus and the Inspector all come here.
 */
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { editModel } from "@/utils/modelEdit";
import { withoutLine, type ConditionSpec, type NodeCondition, type OrderingCondition, type Schedule } from "@/utils/schedule";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Null when it was made, else why not.
 *
 * A change is worked out from the conditions shown. Another change, or code
 * typed meanwhile, can be ahead of it in the queue; writing it then would undo
 * that one without a word. So when its turn comes, what it changes has to be
 * as it was shown. `about`: the node it is for, or null for a stopping rule.
 */
async function change(schedule: Schedule, about: string | null, changes: Record<string, unknown>, step: string): Promise<string | null> {
  const shown = (s: Schedule) => (about === null
    ? s.stops
    : [s.conditions.filter((c) => c.owner === about).map((c) => c.condition), s.ordering.filter((c) => c.owner === about).map((c) => c.condition)]);
  const edit = await editModel("/api/model/structural-change", {}, {
    step,
    ready: () => {
      const now = useModelStore.getState().schedules.find((s) => s.name === schedule.name && same(s.path, schedule.path));
      const moved = `The conditions${about ? ` on ${about}` : ""} changed while this was being made. Look at them again, then try again.`;
      if (!now?.codeVar || !same(shown(now), shown(schedule))) return moved;
      // Typing above an ordering condition moves it down without changing it.
      const orders = (s: Schedule, owner: string) => s.ordering.filter((c) => c.owner === owner);
      const lineNow = new Map(schedule.ordering.map((c) => {
        const i = orders(schedule, c.owner).indexOf(c);
        const c2 = orders(now, c.owner)[i];
        return [c.line, c2 && same(c2.condition, c.condition) ? c2.line : undefined];
      }));
      const drop = (changes.drop as { line: number | null }[] | undefined)?.map((d) => ({ ...d, line: lineNow.get(d.line) }));
      const line = changes.line == null ? null : lineNow.get(changes.line as number);
      if (line === undefined || drop?.some((d) => d.line === undefined)) return moved;
      return { changes: { composition: now.codeVar, ...changes, ...("line" in changes ? { line } : {}), ...(drop ? { drop } : {}) } };
    },
  });
  return edit.ok ? null : edit.reason;
}

/** Make a change from a place with nowhere of its own to say why it failed. */
export async function orNotify(made: Promise<string | null>): Promise<boolean> {
  const why = await made;
  if (why) useNotificationStore.getState().addNotification("error", why);
  return !why;
}

export const setCondition = (schedule: Schedule, owner: { name: string; varName: string }, condition: ConditionSpec, adding: boolean) =>
  change(
    schedule, owner.name,
    { action: "set_condition", owner_var: owner.varName, condition },
    `${adding ? "Added a condition to" : "Changed when to run"} ${owner.name}`,
  );

/** Take one line out of the conditions a node has; the last one takes the condition with it. */
export const removeLine = (schedule: Schedule, c: NodeCondition, i: number) => {
  const left = withoutLine(c.condition, i);
  if (!left) return removeCondition(schedule, c);
  return change(schedule, c.owner, { action: "set_condition", owner_var: c.ownerVar, condition: left }, `Removed a condition on ${c.owner}`);
};

export const removeCondition = (schedule: Schedule, c: NodeCondition) =>
  change(schedule, c.owner, { action: "remove_condition", owner_var: c.ownerVar }, `Removed the condition on ${c.owner}`);

/** An ordering condition that goes with a change: out, or left with the nodes in `rest`. */
export interface Dropped {
  c: OrderingCondition;
  rest: ConditionSpec | null;
}

export const setOrdering = (
  schedule: Schedule, owner: { name: string; varName: string }, condition: ConditionSpec, present?: OrderingCondition, drop: Dropped[] = [],
) =>
  change(
    schedule, owner.name,
    { action: "set_ordering", owner_var: owner.varName, condition, line: present?.line ?? null, drop: drop.map(({ c, rest }) => ({ owner_var: c.ownerVar, line: c.line, condition: rest })) },
    present ? `Changed the order of ${owner.name}` : `Ordered ${owner.name}`,
  );

export const removeOrdering = (schedule: Schedule, c: OrderingCondition) =>
  change(schedule, c.owner, { action: "remove_ordering", owner_var: c.ownerVar, line: c.line }, `Removed an ordering condition on ${c.owner}`);

export const setStop = (schedule: Schedule, scale: string, condition: ConditionSpec | null) =>
  change(
    schedule, null,
    { action: "set_stop", scale, condition },
    condition ? `Changed when a ${scale.toLowerCase()} ends` : `A ${scale.toLowerCase()} ends by itself again`,
  );

export const setMode = (schedule: Schedule, mode: string) =>
  change(schedule, null, { action: "set_scheduler_mode", mode }, mode === "EXACT_TIME" ? "Scheduling mode: exact time" : "Scheduling mode: standard");

/** Put the cursor on a line of the code. */
export function showInCode(line: number): void {
  const { setCursorTargetLine, setActiveParamLine } = useModelStore.getState();
  setCursorTargetLine(line);
  setActiveParamLine(line);
}
