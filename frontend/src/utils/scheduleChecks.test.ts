/**
 * The schedule warnings (#770) against what PsyNeuLink did with each model:
 * scheduleCases.json is written by backend/tests/test_schedule_checks.py from
 * real runs. A warning must never be wrong; saying nothing is always allowed.
 */
import { existsSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { againstArrows, contradictions, mightNotStop, neverRuns, neverWarning, overruled, withCondition, withoutContradiction } from "./scheduleChecks";
import { type Condition, type OrderingCondition, type Schedule } from "./schedule";

interface Case {
  schedule: Schedule;
  neverRan?: string[];
  stillGoing?: boolean;
  fails?: string;
}
const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Record<string, Case>;
const CASES = read(path.join(__dirname, "__fixtures__", "scheduleCases.json"));

/** Every warning about nodes that can't run, held against the run. */
function held(cases: Record<string, Case>) {
  const wrong: string[] = [];
  let warned = 0;
  let missed = 0;
  for (const [name, c] of Object.entries(cases)) {
    if (c.fails) continue;
    const never = neverRuns(c.schedule);
    warned += never.length;
    missed += c.neverRan!.filter((n) => !never.includes(n)).length;
    if (never.some((n) => !c.neverRan!.includes(n))) wrong.push(`${name}: said ${never} could never run; only ${c.neverRan} didn't`);
    if (mightNotStop(c.schedule) && !c.stillGoing) wrong.push(`${name}: said it might not stop; it did`);
  }
  return { wrong, warned, missed };
}

describe("nodes that can never run", () => {
  it("is never said of a node that ran, or of a model that stopped", () => {
    const { wrong, warned } = held(CASES);
    expect(wrong).toEqual([]);
    expect(warned).toBeGreaterThan(20);
  });

  // More models than are kept: PNV_CASES=1500 PNV_WRITE_CASES=<file> on the backend test.
  const more = process.env.PNV_CASES_FILE;
  it.skipIf(!more || !existsSync(more))("holds for many more put together by chance", () => {
    const { wrong, warned, missed } = held(read(more!));
    console.log(`warned of ${warned} nodes; ${missed} more never ran without a warning`);
    expect(wrong).toEqual([]);
  });

  it.each([
    ["two different passes", "B"],
    ["two passes, nested", "B"],
    ["a pass before and after", "B"],
    ["odd and even", "B"],
    ["two counts of one node", "B"],
    ["each waits for the other", "A"],
    ["three in a ring", "A"],
    ["a node waits for itself", "D"],
    ["every node has run", "B"],
    ["never", "B"],
    ["only the first never", "B"],
    ["two trials at once", "B"],
  ])("sees it in %s", (name, node) => expect(neverRuns(CASES[name].schedule)).toContain(node));

  it.each(["no conditions", "two passes, either", "every second and every third", "passes of a trial and of a run",
    "counts of two nodes", "one may start without the other", "a node runs until it has run", "first of two trials", "finished"])(
    "says nothing of %s", (name) => expect(neverWarning(CASES[name].schedule)).toBeNull());

  it("says it plainly", () => {
    expect(neverWarning(CASES["two different passes"].schedule, "B")).toBe("B could never run, and the model might not stop.");
    expect(neverWarning(CASES["each waits for the other"].schedule, "A")).toBe("A and D each wait for the other, so neither could run, and the model might not stop.");
    // With a stopping rule of its own, Never only switches the node off.
    expect(neverWarning(CASES["never, with a stopping rule"].schedule, "B")).toBeNull();
    expect(neverWarning(CASES["never, stopping on it"].schedule, "B")).toBe("B could never run, and the model might not stop.");
  });

  it("tells before it is written", () => {
    const never: Condition = { type: "Never", args: {}, code: "" };
    const { schedule } = CASES["no conditions"];
    expect(neverWarning(withCondition(schedule, "B", never), "B")).toMatch(/B could never run/);
    expect(neverWarning(schedule, "B")).toBeNull();
  });
});

describe("the order", () => {
  const last = (name: string): [Schedule, OrderingCondition] => {
    const { schedule } = CASES[name];
    const c = schedule.ordering[schedule.ordering.length - 1];
    return [{ ...schedule, ordering: schedule.ordering.slice(0, -1) }, c];
  };

  it.each(["before and after", "after and before", "each before the other", "with and before", "before and with", "after and free of"])(
    "%s contradict, and PsyNeuLink follows one", (name) => {
      const [before, added] = last(name);
      expect(contradictions(before, added).direct.map((c) => c.id)).toEqual([before.ordering[0].id]);
      const { schedule } = CASES[name];
      expect(schedule.ordering.filter((c) => overruled(schedule, c))).toHaveLength(1);
    });

  it("a circle of three names the others in it", () => {
    const [before, added] = last("round in a circle");
    const found = contradictions(before, added);
    expect(found.direct).toEqual([]);
    expect(found.circle.map((c) => c.owner)).toEqual(["A", "B"].sort());
  });

  it("orders that agree do not", () => {
    const [before, added] = last("orders that agree");
    expect(contradictions(before, added)).toEqual({ direct: [], circle: [] });
  });

  it("every order that isn't followed contradicts another", () => {
    for (const { schedule } of Object.values(CASES)) {
      for (const c of schedule.ordering.filter((x) => overruled(schedule, x))) {
        const { direct, circle } = contradictions(schedule, c, c.id);
        expect(direct.length + circle.length).toBeGreaterThan(0);
      }
    }
  });

  it.each([["against an arrow", { from: "A", to: "B" }], ["against two arrows", { from: "A", to: "C" }], ["with the node it feeds", { from: "A", to: "B" }]])(
    "%s says which arrow", (name, arrow) => {
      const { schedule } = CASES[name];
      expect(againstArrows(schedule, schedule.ordering[0])).toEqual(arrow);
      // and the order does win, as the note says
      expect(overruled(schedule, schedule.ordering[0])).toBe(false);
    });

  it("along an arrow isn't against it", () => {
    const { schedule } = CASES["along an arrow"];
    expect(againstArrows(schedule, schedule.ordering[0])).toBeNull();
  });

  it("keeps the nodes the two don't disagree about", () => {
    const ref = (node: string) => ({ node, varName: node });
    const present = { ...CASES["before and after"].schedule.ordering[0], owner: "A", condition: { type: "BeforeNodes", args: { nodes: [ref("B"), ref("D")] }, code: "" } };
    const added = { owner: "A", condition: { type: "AfterNode", args: { nodes: [ref("D")] }, code: "" } };
    expect(withoutContradiction(present, added)).toMatchObject({ type: "BeforeNode", args: { nodes: [ref("B")] } });
    expect(withoutContradiction({ ...present, condition: { ...added.condition, type: "BeforeNode" } }, added)).toBeNull();
  });
});
