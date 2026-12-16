/**
 * What is wrong with a schedule, or would be (#770): ordering conditions that
 * contradict, ones that go against the model's arrows, and nodes that can
 * never run. For the Inspector, the right-click menu, and dropping a condition
 * from the Components panel.
 *
 * A warning is never a guess. "Could never run" is said only where it follows
 * from what PsyNeuLink does; anything else is left unsaid, and Stop still
 * works. Each claim is tried on real runs in test_schedule_checks.py.
 */
import { isNodeRef, stepOf, type ArgValue, type Condition, type OrderingCondition, type Schedule } from "./schedule";

// ── The order nodes run in ──────────────────────────────────────────────

type Link = { kind: "first" | "with" | "free"; a: string; b: string };

interface Order {
  owner: string;
  condition: Condition;
}

/** What an ordering condition asks: a before b, a with b, or b free of a. */
function links({ owner, condition }: Order): Link[] {
  const targets = [condition.args.nodes, condition.args.node].flat().filter(isNodeRef).map((r) => r.node);
  switch (condition.type) {
    case "BeforeNode":
    case "BeforeNodes":
    case "AddEdgeTo":
      return targets.map((t) => ({ kind: "first", a: owner, b: t }));
    case "AfterNode":
    case "AfterNodes":
      return targets.map((t) => ({ kind: "first", a: t, b: owner }));
    case "WithNode":
      return targets.map((t) => ({ kind: "with", a: owner, b: t }));
    case "RemoveEdgeFrom":
      return targets.map((t) => ({ kind: "free", a: t, b: owner }));
    default:
      return []; // a custom one: only its code knows
  }
}

function opposed(x: Link, y: Link): boolean {
  const same = x.a === y.a && x.b === y.b;
  const turned = x.a === y.b && x.b === y.a;
  if (x.kind === "first" && y.kind === "first") return turned;
  if (x.kind === "with" || y.kind === "with") return x.kind !== y.kind && x.kind !== "free" && y.kind !== "free" && (same || turned);
  return x.kind !== y.kind && same; // "b after a" and "b free of a"
}

export interface Contradictions {
  /** Each says the opposite of the new one. */
  direct: OrderingCondition[];
  /** With no direct one: these and the new one go round in a circle, so one has to go. */
  circle: OrderingCondition[];
}

/** The ordering conditions that can't all hold with `added`. `instead` is the one it replaces. */
export function contradictions(schedule: Schedule, added: Order, instead?: string): Contradictions {
  const others = schedule.ordering.filter((c) => c.id !== instead);
  const mine = links(added);
  const direct = others.filter((c) => links(c).some((l) => mine.some((m) => opposed(l, m))));
  if (direct.length) return { direct, circle: [] };
  const edges = others.flatMap((c) => links(c).filter((l) => l.kind === "first").map((l) => ({ ...l, by: c })));
  for (const m of mine) {
    if (m.kind !== "first") continue;
    const path = route(m.b, m.a, edges);
    if (path) return { direct: [], circle: [...new Set(path.map((e) => e.by))] };
  }
  return { direct: [], circle: [] };
}

/** The links leading from `from` to `to`, or null. */
function route<E extends { a: string; b: string }>(from: string, to: string, edges: E[]): E[] | null {
  const came = new Map<string, E | null>([[from, null]]);
  const todo = [from];
  while (todo.length) {
    const at = todo.shift()!;
    if (at === to) {
      const path: E[] = [];
      for (let e = came.get(at); e; e = came.get(e.a)) path.unshift(e);
      return path;
    }
    for (const e of edges) {
      if (e.a === at && !came.has(e.b)) {
        came.set(e.b, e);
        todo.push(e.b);
      }
    }
  }
  return null;
}

/**
 * The present condition without what contradicts `added`: the other nodes it
 * names stay. Null when nothing is left of it.
 */
export function withoutContradiction(present: OrderingCondition, added: Order): Condition | null {
  const mine = links(added);
  const key = "nodes" in present.condition.args ? "nodes" : "node";
  const nodes = [present.condition.args[key]].flat().filter(isNodeRef);
  const left = nodes.filter((n) => !links({ owner: present.owner, condition: { ...present.condition, args: { [key]: [n] } } }).some((l) => mine.some((m) => opposed(l, m))));
  if (left.length === 0 || left.length === nodes.length) return null;
  const single = left.length === 1 ? { BeforeNodes: "BeforeNode", AfterNodes: "AfterNode" }[present.condition.type] : undefined;
  return { ...present.condition, type: single ?? present.condition.type, args: { ...present.condition.args, [key]: left } };
}

/** Two nodes an order puts the other way round from the model's arrows: `from` feeds `to`. */
export function againstArrows(schedule: Schedule, order: Order): { from: string; to: string } | null {
  const arrows = schedule.arrows ?? schedule.after;
  const edges = Object.entries(arrows).flatMap(([b, senders]) => senders.map((a) => ({ a, b })));
  if (order.condition.type === "AddEdgeTo") return null; // PsyNeuLink can't order that at all, and says so
  for (const l of links(order)) {
    if (l.kind === "first" && route(l.b, l.a, edges)) return { from: l.b, to: l.a };
    if (l.kind === "with") {
      const fed = edges.find((e) => (e.a === l.a && e.b === l.b) || (e.a === l.b && e.b === l.a));
      if (fed) return { from: fed.a, to: fed.b };
    }
  }
  return null;
}

/** An ordering condition the order PsyNeuLink worked out doesn't follow: another one won. */
export function overruled(schedule: Schedule, c: OrderingCondition): boolean {
  if (schedule.problem || schedule.mode === "EXACT_TIME") return false;
  return links(c).some((l) => {
    const a = stepOf(schedule, l.a);
    const b = stepOf(schedule, l.b);
    if (a === null || b === null) return false;
    return l.kind === "first" ? a >= b : l.kind === "with" ? a !== b : false;
  });
}

// ── Whether a node can ever run ─────────────────────────────────────────

/** A condition on one counter: which of its values satisfy it. */
interface Test {
  counter: string;
  ok: (n: number) => boolean;
  /** Past this it repeats every `every` values. */
  upTo: number;
  every: number;
}

const COUNTS: Record<string, [counter: string, test: (n: number, x: number) => boolean, scale: string]> = {
  AtPass: ["pass", (n, x) => x === n, "TRIAL"],
  BeforePass: ["pass", (n, x) => x < n, "TRIAL"],
  AfterPass: ["pass", (n, x) => x > n, "TRIAL"],
  AfterNPasses: ["pass", (n, x) => x >= n, "TRIAL"],
  EveryNPasses: ["pass", (n, x) => x % n === 0, "TRIAL"],
  AtTimeStep: ["step", (n, x) => x === n, "TRIAL"],
  BeforeTimeStep: ["step", (n, x) => x < n, "TRIAL"],
  AfterTimeStep: ["step", (n, x) => x > n, "TRIAL"],
  AfterNTimeSteps: ["step", (n, x) => x >= n, "TRIAL"],
  AtTrial: ["trial", (n, x) => x === n, "RUN"],
  BeforeTrial: ["trial", (n, x) => x < n, "RUN"],
  AfterTrial: ["trial", (n, x) => x > n, "RUN"],
  AfterNTrials: ["trial", (n, x) => x >= n, "RUN"],
  AtRun: ["run", (n, x) => x === n, "LIFE"],
  AfterRun: ["run", (n, x) => x > n, "LIFE"],
  AfterNRuns: ["run", (n, x) => x >= n, "LIFE"],
  AtNCalls: ["calls", (n, x) => x === n, "TRIAL"],
  BeforeNCalls: ["calls", (n, x) => x < n, "TRIAL"],
  AfterNCalls: ["calls", (n, x) => x >= n, "TRIAL"],
  AfterCall: ["calls", (n, x) => x > n, "TRIAL"],
};

const leaf = (type: string, n: number): Condition => ({ type, args: { n }, code: "" });
/** The ones PsyNeuLink itself builds from others. */
function opened(c: Condition): Condition {
  const n = c.args.n as number;
  const both = (...conditions: Condition[]): Condition => ({ type: "All", args: { conditions }, code: "" });
  if (c.type === "AtTrialStart") return leaf("AtPass", 0);
  if (c.type === "AtRunStart") return leaf("AtTrial", 0);
  if (c.type === "AtTrialNStart") return both(leaf("AtPass", 0), leaf("AtTrial", n));
  if (c.type === "AtRunNStart") return both(leaf("AtTrial", 0), leaf("AtRun", n));
  return c;
}

const parts = (c: Condition): Condition[] => (c.args.conditions ?? [c.args.condition]) as Condition[];
const isAll = (c: Condition) => c.type === "All" || c.type === "And";
const isAny = (c: Condition) => c.type === "Any" || c.type === "Or";
const MOST = 5000;

/** The condition as a test of one counter, or null when it looks at more, or at something else. */
function testOf(given: Condition): Test | null {
  const c = opened(given);
  const rule = COUNTS[c.type];
  if (rule) {
    const n = c.args.n;
    if (typeof n !== "number" || !Number.isInteger(n) || (c.type === "EveryNPasses" && n < 1)) return null;
    const of = isNodeRef(c.args.dependency) ? c.args.dependency.node : "";
    const every = c.type === "EveryNPasses" ? n : 1;
    return { counter: [rule[0], of, (c.args.time_scale as string) ?? rule[2]].join("|"), ok: (x) => rule[1](n, x), upTo: n + 1, every };
  }
  if (!isAll(c) && !isAny(c) && c.type !== "Not") return null;
  const tests = parts(c).map(testOf);
  if (tests.length === 0 || tests.some((t) => !t || t.counter !== tests[0]!.counter)) return null;
  return joined(tests as Test[], c.type === "Not" ? (oks) => !oks[0] : isAll(c) ? (oks) => oks.every(Boolean) : (oks) => oks.some(Boolean));
}

function joined(tests: Test[], how: (oks: boolean[]) => boolean): Test {
  return {
    counter: tests[0].counter,
    ok: (x) => how(tests.map((t) => t.ok(x))),
    upTo: Math.max(...tests.map((t) => t.upTo)),
    every: tests.reduce((m, t) => m * t.every, 1),
  };
}

/** No value of its counter satisfies it. Too many to try: not known, so false. */
function unsatisfiable(t: Test): boolean {
  const last = t.upTo + t.every;
  if (last > MOST) return false;
  for (let x = 0; x <= last; x++) if (t.ok(x)) return false;
  return true;
}

/** Whether `c` might ever hold when only the nodes in `runs` ever run. True when it can't be told. */
function possible(given: Condition, runs: Set<string>, known: Set<string>): boolean {
  const c = opened(given);
  const may = (v: ArgValue | undefined) => !isNodeRef(v) || !known.has(v.node) || runs.has(v.node);
  const many = (c.args.dependencies ?? []) as ArgValue[];
  const own = testOf(c);
  if (own && unsatisfiable(own)) return false;
  switch (c.type) {
    case "Never":
      return false;
    case "AfterNCalls":
    case "AtNCalls":
    case "EveryNCalls":
      return c.args.n === 0 || may(c.args.dependency);
    case "AfterCall":
    case "JustRan":
      return may(c.args.dependency);
    case "AfterNCallsCombined":
      return c.args.n === 0 || many.length === 0 || many.some(may);
    case "AllHaveRun":
      return many.length ? many.every(may) : [...known].every((n) => runs.has(n));
    case "NWhen":
      return possible(c.args.condition as Condition, runs, known);
    case "Any":
    case "Or":
      return parts(c).length === 0 || parts(c).some((x) => possible(x, runs, known));
    case "All":
    case "And": {
      if (!parts(c).every((x) => possible(x, runs, known))) return false;
      // Two tests of one counter that no value passes: pass 1 and pass 3.
      const by = new Map<string, Test[]>();
      for (const t of flat(c).map(testOf)) if (t) by.set(t.counter, [...(by.get(t.counter) ?? []), t]);
      return ![...by.values()].some((ts) => ts.length > 1 && unsatisfiable(joined(ts, (oks) => oks.every(Boolean))));
    }
    default:
      return true;
  }
}

/** The conditions that all have to hold, through any All inside it. */
const flat = (c: Condition): Condition[] => (isAll(opened(c)) ? parts(opened(c)).flatMap(flat) : [c]);

/** The nodes that can run: start with none, and add each one those before it allow. */
function able(schedule: Schedule): Set<string> {
  const known = new Set(schedule.nodes.filter((n) => !n.learning).map((n) => n.name));
  const own = new Map(schedule.conditions.map((c) => [c.owner, c.condition]));
  const runs = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const name of known) {
      if (runs.has(name)) continue;
      const condition = own.get(name);
      const can = condition
        ? possible(condition, runs, known)
        : (schedule.after[name] ?? []).every((n) => !known.has(n) || runs.has(n));
      if (can) {
        runs.add(name);
        grew = true;
      }
    }
  }
  return runs;
}

/** The nodes that can never run, whatever the inputs. */
export function neverRuns(schedule: Schedule): string[] {
  const runs = able(schedule);
  return schedule.nodes.filter((n) => !n.learning && !runs.has(n.name)).map((n) => n.name);
}

/** Whether a trial can't end: its stopping rule can never be met. */
export function mightNotStop(schedule: Schedule): boolean {
  const rule = schedule.stops.find((s) => s.scale === "TRIAL");
  if (!rule) return false;
  return !possible(rule.condition, able(schedule), new Set(schedule.nodes.filter((n) => !n.learning).map((n) => n.name)));
}

/** The schedule with `condition` on `owner`, to check before writing it. */
export function withCondition(schedule: Schedule, owner: string, condition: Condition): Schedule {
  const placed = { owner, ownerVar: null, source: "code" as const, line: null, editable: true, condition };
  return { ...schedule, conditions: [...schedule.conditions.filter((c) => c.owner !== owner), placed] };
}

const and = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * "RESPONSE could never run, and the model might not stop." About `owner`, or
 * about the whole schedule without one. Null when there is nothing certain to say.
 */
export function neverWarning(schedule: Schedule, owner?: string): string | null {
  const never = neverRuns(schedule);
  const stuck = mightNotStop(schedule);
  const own = new Map(schedule.conditions.map((c) => [c.owner, c.condition]));
  if (owner && !never.includes(owner)) return null;
  if (never.length === 0) return stuck ? "A trial might never end: its stopping rule can't be met." : null;
  // `Never` with a stopping rule of its own is a way to switch a node off.
  const off = (n: string) => own.get(n)?.type === "Never";
  if (!stuck && (owner ? off(owner) : never.every(off))) return null;
  const end = stuck ? ", and the model might not stop." : ".";
  if (owner) {
    const other = never.find((n) => n !== owner && needs(own.get(n), owner) && needs(own.get(owner), n));
    if (other) return `${owner} and ${other} each wait for the other, so neither could run${end}`;
    return `${owner} could never run${end}`;
  }
  return `${and(never)} could never run${end}`;
}

/** Whether a condition names `node`, in any part of it. */
function needs(c: Condition | undefined, node: string): boolean {
  const inside = (v: ArgValue | undefined): boolean =>
    isNodeRef(v) ? v.node === node : Array.isArray(v) ? v.some(inside) : !!v && typeof v === "object" && "args" in v && needs(v, node);
  return !!c && Object.values(c.args).some(inside);
}

/** The nodes a condition names that its composition doesn't hold: the code has changed around it. */
export function notHeld(schedule: Schedule, c: Condition): string[] {
  const held = new Set(schedule.nodes.map((n) => n.name));
  const out = new Set<string>();
  const look = (v: ArgValue | undefined): void => {
    if (isNodeRef(v)) {
      if (!held.has(v.node)) out.add(v.node);
    } else if (Array.isArray(v)) v.forEach(look);
    else if (v && typeof v === "object" && "args" in v) Object.values(v.args).forEach(look);
  };
  Object.values(c.args).forEach(look);
  return [...out];
}
