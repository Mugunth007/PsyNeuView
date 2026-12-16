/**
 * A schedule in words (#770), with the list of conditions the backend gives:
 * conditionCatalog.json is the installed PsyNeuLink's, kept current by
 * backend/tests/test_condition_catalog.py, which holds each sentence's claim
 * against real runs.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  canRewrite, defaultSentence, everyOtherNode, findInSchedule, partsText, ranWords, sentence, sentenceNote, stopSentence,
  toSpec, waitsFor, withLine, withoutLine, type ArgValue, type Catalog, type Condition, type Schedule,
} from "./schedule";

const catalog = JSON.parse(readFileSync(path.join(__dirname, "__fixtures__", "conditionCatalog.json"), "utf8")) as Catalog;
const CASES = JSON.parse(readFileSync(path.join(__dirname, "__fixtures__", "scheduleCases.json"), "utf8")) as Record<string, { schedule: Schedule }>;
const ref = (node: string) => ({ node, varName: node.toLowerCase() });
const cond = (type: string, args: Record<string, ArgValue> = {}, more: Partial<Condition> = {}): Condition => ({ type, args, code: `pnl.${type}(…)`, ...more });
const says = (c: Condition, owner?: string) => partsText(sentence(c, catalog, { owner }));

describe("sentences", () => {
  it.each([
    [cond("AfterNCalls", { dependency: ref("X"), n: 10 }), "after X has run 10 times"],
    [cond("AfterNCalls", { dependency: ref("X"), n: 1 }), "after X has run 1 time"],
    [cond("EveryNCalls", { dependency: ref("X"), n: 1 }), "each time X has run"],
    [cond("EveryNCalls", { dependency: ref("X"), n: 3 }), "each time X has run 3 more times"],
    [cond("AfterNCalls", { dependency: ref("X"), n: 2, time_scale: "RUN" }), "after X has run 2 times, counting over the whole run"],
    [cond("AfterNCalls", { dependency: ref("X"), n: 2, time_scale: "LIFE" }), "after X has run 2 times, counting over every run so far"],
    [cond("AtPass", { n: 0 }), "on pass 0 of each trial"],
    [cond("AtPass", { n: 4, time_scale: "RUN" }), "on pass 4 of each run"],
    [cond("AllHaveRun", { dependencies: [ref("X"), ref("Y"), ref("Z")] }), "after X, Y and Z have all run"],
    [cond("AllHaveRun", { dependencies: [ref("X")] }), "after X has run"],
    [cond("AllHaveRun", { dependencies: [] }), "when every node has run"],
    [cond("Threshold", { dependency: ref("X"), parameter: "value", threshold: 0.5, comparator: ">=", indices: [0, 1], atol: 0.1 }), "when X's value at [0, 1] is at least 0.5, give or take 0.1"],
    [cond("Threshold", { dependency: ref("X"), parameter: "value", threshold: 0.5, comparator: ">", rtol: 0.2 }), "when X's value is more than 0.5 (with rtol=0.2)"],
    [cond("TimeInterval", { repeat: "2 ms", end: "9 ms" }), "every 2 ms until 9 ms, in model time"],
    [cond("BeforeNodes", { nodes: [ref("X"), ref("Y")] }), "before X and Y in each pass"],
    [cond("WithNode", { node: ref("X") }), "in the same step as X"],
    [cond("All", { conditions: [cond("AtPass", { n: 1 }), cond("AfterNCalls", { dependency: ref("X"), n: 2 })] }), "when both are true: on pass 1 of each trial; and after X has run 2 times"],
    [cond("Not", { condition: cond("AtPass", { n: 1 }) }), "whenever this isn't true: on pass 1 of each trial"],
    [cond("While", {}, { function: "ready" }), "whenever ready(), a function in the code, says yes"],
    [cond("SomethingNew", {}), "by a condition PsyNeuView has no words for: pnl.SomethingNew(…)"],
  ])("%j", (c, expected) => expect(says(c)).toBe(expected));

  it("calls the node itself it", () => {
    expect(says(cond("BeforeNCalls", { dependency: ref("X"), n: 1 }), "X")).toBe("until it has run 1 time");
  });

  it("leaves no part of any offered condition unfilled", () => {
    for (const e of catalog.conditions.filter((c) => c.known && c.type !== "TimeInterval")) {
      const args: Record<string, ArgValue> = {};
      for (const a of e.args) {
        if (a.kind === "node") args[a.name] = ref("X");
        else if (a.kind === "nodes") args[a.name] = [ref("X"), ref("Y")];
        else if (a.kind === "condition") args[a.name] = cond("Always");
        else if (a.kind === "conditions") args[a.name] = [cond("Always"), cond("Never")];
        else if (a.kind === "parameter") args[a.name] = "value";
        else if (a.kind === "count" || (!a.optional && a.kind !== "other")) args[a.name] = 2;
      }
      expect(says(cond(e.type, args)), e.type).not.toMatch(/[{}]|undefined|NaN/);
    }
  });

  it("doesn't say counted in each trial of one counted over the run", () => {
    const over = cond("AfterNCalls", { dependency: ref("X"), n: 2, time_scale: "RUN" });
    expect(sentenceNote(over, catalog)).not.toMatch(/each trial/);
  });
});

describe("a node in its schedule", () => {
  const { schedule } = CASES["no conditions"];
  it("says when it runs by default", () => {
    expect(partsText(defaultSentence(schedule, "A"))).toBe("on every pass");
    expect(partsText(defaultSentence(schedule, "B"))).toBe("each time A has run");
  });
  it("every other node: on every pass only when none waits for a node with a condition", () => {
    expect(everyOtherNode(schedule)).toBe("Every node runs on every pass.");
    expect(everyOtherNode(CASES["first of two trials"].schedule)).toBe("Every other node runs each time the nodes before it have run.");
    expect(everyOtherNode(CASES["a node runs until it has run"].schedule)).toBe("Every other node runs on every pass.");
  });
  it("lists what waits for it: conditions, and the nodes it feeds", () => {
    const { schedule: s } = CASES["counts of two nodes"];
    expect(waitsFor(s, "A", catalog).map((w) => w.owner)).toEqual(["B"]);
    expect(waitsFor(s, "B", catalog)).toMatchObject([{ owner: "C", byDefault: true }]);
    expect(waitsFor(CASES["never, stopping on it"].schedule, "C", catalog).map((w) => w.owner)).toEqual([null]);
  });
  it("keeps names that differ only in a number apart", () => {
    const two = { ...schedule, nodes: [{ name: "hidden-1", varName: "x" }, { name: "hidden-2", varName: "y" }] };
    expect(findInSchedule([two], { label: "hidden-2", varName: "x" })?.name).toBe("hidden-2");
  });
  it("says what ends a trial and a run", () => {
    expect(schedule.stops.map((r) => partsText(stopSentence(r, catalog)))).toEqual(["A trial ends when every node has run", "A run ends after its last trial"]);
  });
});

describe("counts", () => {
  it.each([
    [{ total: 0, least: 0, most: 0 }, 3, "never"],
    [{ total: 1, least: 1, most: 1 }, 1, "1 time in its trial"],
    [{ total: 30, least: 10, most: 10 }, 3, "10 times in each of 3 trials"],
    [{ total: 4, least: 1, most: 2 }, 3, "1 to 2 times in a trial, 4 in all 3"],
  ])("%j", (tally, trials, words) => expect(ranWords(tally, trials)).toBe(words));
});

describe("changing a list of conditions", () => {
  const three = cond("All", { conditions: [cond("AtPass", { n: 1 }), cond("Always"), cond("Never")] });
  it("takes out one line, and leaves a plain condition when one is left", () => {
    expect(withoutLine(three, 1)).toEqual({ type: "All", args: { conditions: [{ keep: [0] }, { keep: [2] }] } });
    const two = cond("Any", { conditions: [cond("AtPass", { n: 1 }), cond("Always")] });
    expect(withoutLine(two, 0)).toEqual({ keep: [1] });
    expect(withoutLine(cond("Always"), 0)).toBeNull();
  });
  it("changes one line and keeps the others as written", () => {
    expect(withLine(three, 2, toSpec(cond("AtPass", { n: 5 })))).toEqual({ type: "All", args: { conditions: [{ keep: [0] }, { keep: [1] }, { type: "AtPass", args: { n: 5 } }] } });
  });
  it("keeps the name the code gives a number", () => {
    expect(toSpec(cond("EveryNCalls", { dependency: ref("X"), n: 10 }, { names: { n: "settling" } }))).toEqual({ type: "EveryNCalls", args: { dependency: "x", n: { name: "settling" } } });
  });
  it("never rewrites a custom function", () => {
    expect(canRewrite(cond("All", { conditions: [cond("While", {}, { function: "f" }), cond("Always")] }), catalog)).toBe(false);
    expect(canRewrite(three, catalog)).toBe(true);
  });
});
