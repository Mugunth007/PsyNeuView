/**
 * Putting a condition on a node (#770), with the questions the rules call for.
 * The Inspector, the node's menu and "Runs when… finishes" come here, and so
 * will a condition dropped from the Components panel.
 *
 * Each resolves to "placed", "cancelled", or why it couldn't be done.
 */
import { useScheduleQuestion, type Choice } from "@/stores/scheduleQuestionStore";
import { againstArrows, contradictions, neverWarning, withCondition, withoutContradiction } from "./scheduleChecks";
import {
  lines, partsText, sentence, specCondition, toSpec,
  type Catalog, type Condition, type ConditionSpec, type OrderingCondition, type Schedule,
} from "./schedule";
import { setCondition, setOrdering, type Dropped } from "./scheduleEdits";

export type Placed = { done: boolean; why?: string };
const CANCELLED: Placed = { done: false };
const result = (why: string | null): Placed => (why ? { done: false, why } : { done: true });

export interface Owner {
  name: string;
  varName: string;
}
export type Join = "All" | "Any" | "replace";

/** The two joined. One already joined the same way takes the new one in, beside its own. */
export function joinedSpec(present: Condition, adding: ConditionSpec, how: Join): ConditionSpec {
  if (how === "replace") return adding;
  const now = lines(present);
  const own = now.how === how ? now.parts.map((_, i) => ({ keep: [i] })) : [{ keep: [] }];
  return { type: how, args: { conditions: [...own, adding] } };
}

const warningFor = (schedule: Schedule, owner: Owner, spec: ConditionSpec, present?: Condition) =>
  neverWarning(withCondition(schedule, owner.name, specCondition(spec, schedule, present)), owner.name);

/** One more condition on when a node runs. */
export async function addCondition(schedule: Schedule, owner: Owner, adding: ConditionSpec): Promise<Placed> {
  const own = schedule.conditions.find((c) => c.owner === owner.name);
  if (!own) return changeCondition(schedule, owner, adding, true);
  if (!own.editable) return { done: false, why: own.why };
  const choice = (id: Join, words: string, code?: string): Choice => ({
    id, words, code, warning: warningFor(schedule, owner, joinedSpec(own.condition, adding, id), own.condition),
  });
  const how = await useScheduleQuestion.getState().ask({
    title: `${owner.name} already has a condition`,
    cards: [
      { label: "Now", owner: owner.name, condition: own.condition },
      { label: "New", owner: owner.name, condition: specCondition(adding, schedule) },
    ],
    lead: `Run ${owner.name} when:`,
    choices: [
      choice("All", "Both are true", "All(…)"),
      choice("Any", "Either is true", "Any(…)"),
      choice("replace", "Replace the one it has now"),
    ],
    action: "Add",
  });
  if (!how) return CANCELLED;
  return result(await setCondition(schedule, owner, joinedSpec(own.condition, adding, how as Join), true));
}

/** Put `spec` in place of what the node has, warning first when it could then never run. */
export async function changeCondition(schedule: Schedule, owner: Owner, spec: ConditionSpec, adding = false): Promise<Placed> {
  const present = schedule.conditions.find((c) => c.owner === owner.name)?.condition;
  const warning = warningFor(schedule, owner, spec, present);
  // Said already of the condition it has: changing a part of it isn't news.
  if (warning && warning !== neverWarning(schedule, owner.name)) {
    const answer = await useScheduleQuestion.getState().ask({
      title: `${owner.name} could never run`,
      cards: [{ label: "New", owner: owner.name, condition: specCondition(spec, schedule, present) }],
      choices: [{ id: "go", words: "", warning }],
      action: adding ? "Add" : "Change",
    });
    if (!answer) return CANCELLED;
  }
  return result(await setCondition(schedule, owner, spec, adding));
}

/** An ordering condition, new or changed (`present`). Two that contradict: the user says which to keep. */
export async function placeOrdering(
  schedule: Schedule, owner: Owner, spec: ConditionSpec, catalog: Catalog | null, present?: OrderingCondition,
): Promise<Placed> {
  const added = { owner: owner.name, condition: specCondition(spec, schedule, present?.condition) };
  const says = (c: { owner: string; condition: Condition }) => `${c.owner} runs ${partsText(sentence(c.condition, catalog, { owner: c.owner }))}`;
  const { direct, circle } = contradictions(schedule, added, present?.id);
  const others = direct.length ? direct : circle;
  if (others.length === 0) return result(await setOrdering(schedule, owner, spec, present));

  const fixed = (c: OrderingCondition) => (c.editable ? undefined : c.why ?? "Only its code can change it.");
  const instead: Choice = {
    id: "new",
    words: `The new one: ${says(added)}`,
    blocked: others.map(fixed).find(Boolean),
  };
  const choices: Choice[] = direct.length
    ? [{ id: "now", words: `What it has now: ${others.map(says).join("; ")}` }, instead]
    : [{ id: "now", words: `Leave out the new one: ${says(added)}` },
       ...circle.map((c) => ({ id: c.id, words: `Leave out: ${says(c)}`, blocked: fixed(c) }))];
  const kept = await useScheduleQuestion.getState().ask({
    title: direct.length ? "These orders contradict each other" : "These orders go round in a circle",
    cards: [
      ...others.map((c) => ({ label: "Now", owner: c.owner, condition: c.condition })),
      { label: "New", owner: owner.name, condition: added.condition },
    ],
    text: "They can't all hold, and PsyNeuLink would follow the last one without saying so.",
    lead: direct.length ? "Keep:" : "One has to go:",
    choices,
    action: direct.length ? "Keep" : "Leave out",
  });
  if (!kept || kept === "now") return CANCELLED;
  const out = kept === "new" ? direct : circle.filter((c) => c.id === kept);
  const drop: Dropped[] = out.map((c) => {
    const rest = withoutContradiction(c, added);
    return { c, rest: direct.length && rest ? toSpec(rest) : null };
  });
  return result(await setOrdering(schedule, owner, spec, present, drop));
}

/** What an ordering condition does to the model's arrows, in words; null when they agree. */
export function arrowNote(schedule: Schedule, owner: string, condition: Condition): string | null {
  const arrow = againstArrows(schedule, { owner, condition });
  return arrow && `This goes against the model's arrow: ${arrow.from} feeds ${arrow.to}. This order comes first, so ${arrow.to} uses the value ${arrow.from} had before.`;
}
