/**
 * A model's schedule in plain words (#770).
 *
 * The backend reads each composition's schedule from the built model
 * (`schedules`, backend/app/services/schedule_reader.py) and the list of
 * conditions from the PsyNeuLink in use (condition_catalog.py). This turns
 * them into sentences: the one place that does, for the Inspector, the mark
 * on a node, Run State and, later, the Components panel. What each sentence
 * claims is checked against real runs in test_condition_catalog.py.
 */

import type { Node } from "@xyflow/react";

export interface NodeRef {
  node: string;
  varName: string | null;
}

export type ArgValue = number | string | boolean | null | NodeRef | Condition | ArgValue[];

export interface Condition {
  type: string;
  args: Record<string, ArgValue>;
  /** As the code has it, on one line. */
  code: string;
  /** Arguments the code gives by name: `{ n: "settling_time" }`. */
  names?: Record<string, string>;
  /** A custom condition's function. */
  function?: string;
}

interface Placed {
  owner: string;
  ownerVar: string | null;
  source: "code" | "psyneulink";
  line: number | null;
  editable: boolean;
  /** Why it can't be changed here. */
  why?: string;
  condition: Condition;
}

export interface NodeCondition extends Placed {
  /** Lines with earlier conditions on this node, which PsyNeuLink dropped. */
  replaced?: number[];
}

export interface OrderingCondition extends Placed {
  /** The id its arrows on the graph carry (gscEdgeId). */
  id: string;
  /** It has settings beyond its nodes, which PsyNeuView shows as code. */
  options: boolean;
}

/** A condition PsyNeuLink takes and never looks at. */
export interface IgnoredCondition extends Placed {
  ownerKind: "projection" | "other";
}

export interface StopRule {
  scale: string;
  condition: Condition;
  default: boolean;
}

export interface Schedule {
  name: string;
  varName: string | null;
  /** What a change is written with; null: PsyNeuView can't add to it. */
  codeVar: string | null;
  /** The compositions it is inside, outermost first. */
  path: string[];
  type: string;
  mode: string;
  nodes: { name: string; varName: string | null; learning?: boolean }[];
  /** The steps of a pass, each the nodes that run together. */
  order: string[][];
  /** Each node's senders, as PsyNeuLink orders them. */
  after: Record<string, string[]>;
  /** The same from the model's own arrows alone; left out when no ordering condition changes it. */
  arrows?: Record<string, string[]>;
  problem?: string;
  conditions: NodeCondition[];
  ignored: IgnoredCondition[];
  ordering: OrderingCondition[];
  stops: StopRule[];
  stopsEditable: boolean;
  stopsLine: number | null;
  controller?: { name: string; when: string; scale: string };
}

// ── The list of conditions ──────────────────────────────────────────────

export interface CatalogArg {
  name: string;
  kind: string;
  variadic?: boolean;
  optional?: boolean;
  single?: boolean;
  default?: string;
}

export interface CatalogEntry {
  type: string;
  kind: "condition" | "ordering";
  known: boolean;
  group: string;
  label: string;
  args: CatalogArg[];
  node: boolean;
  stop: boolean;
  sentence?: string;
  /** When its number is 1. */
  one?: string;
  /** When it names one node, or none. */
  one_of?: string;
  none?: string;
  /** When it joins exactly two. */
  pair?: string;
  note?: string;
  least?: number;
  start?: number;
}

export interface Catalog {
  groups: { id: string; label: string }[];
  conditions: CatalogEntry[];
  pnlVersion: string;
}

export function catalogEntry(catalog: Catalog | null, type: string): CatalogEntry | undefined {
  return catalog?.conditions.find((c) => c.type === type);
}

// ── Sentences ───────────────────────────────────────────────────────────

/** A piece of a sentence: words, a node's name, or a number that can be changed. */
export type Part =
  | { kind: "text"; text: string }
  | { kind: "node"; text: string; varName: string | null }
  | { kind: "number"; text: string; arg: string; value: number; name?: string; least: number };

const text = (t: string): Part => ({ kind: "text", text: t });
const isCondition = (v: unknown): v is Condition => !!v && typeof v === "object" && "type" in v;
export const isNodeRef = (v: unknown): v is NodeRef => !!v && typeof v === "object" && "node" in v;

const SCALE_WORDS: Record<string, string> = {
  TIME_STEP: "step", PASS: "pass", TRIAL: "trial", RUN: "run",
};
const COMPARISONS: Record<string, string> = {
  ">": "more than", ">=": "at least", "<": "less than", "<=": "at most", "==": "equal to", "!=": "not equal to",
};
/** The conditions whose arguments are other conditions. */
export const JOINED = ["All", "Any", "And", "Or"];

/** A list of nodes: A, B and C. */
function nodeList(refs: NodeRef[], self?: string): Part[] {
  return refs.flatMap((r, i) => [
    ...(i === 0 ? [] : [text(i === refs.length - 1 ? " and " : ", ")]),
    nodePart(r, self),
  ]);
}

function nodePart(ref: NodeRef, self?: string): Part {
  return ref.node === self ? text("it") : { kind: "node", text: ref.node, varName: ref.varName };
}

export interface SentenceOptions {
  /** The node it is about: named "it" where it names itself. */
  owner?: string;
  /** For a card with a number field: the number always shows as a number. */
  withNumber?: boolean;
}

/**
 * What a condition says, as words that follow "Runs" or "A trial ends".
 * One the list doesn't know says so, with its code.
 */
export function sentence(cond: Condition, catalog: Catalog | null, options: SentenceOptions = {}): Part[] {
  const entry = catalogEntry(catalog, cond.type);
  if (cond.function !== undefined) {
    const what = cond.function === "<lambda>" ? "a function in the code" : `${cond.function}(), a function in the code,`;
    return [text(cond.type === "WhileNot" ? `whenever ${what} says no` : `whenever ${what} says yes`)];
  }
  if (!catalog) return [text(cond.code)]; // the list hasn't come yet
  if (!entry?.sentence) return [text("by a condition PsyNeuView has no words for: "), text(cond.code)];
  const { args } = cond;
  const many = args.dependencies ?? args.nodes;
  let template = entry.sentence;
  if (Array.isArray(many) && many.length === 0 && entry.none) template = entry.none;
  else if (Array.isArray(many) && many.length === 1 && entry.one_of) template = entry.one_of;
  else if (Array.isArray(args.conditions) && args.conditions.length === 2 && entry.pair) template = entry.pair;
  else if (args.n === 1 && entry.one && !options.withNumber && !cond.names?.n) template = entry.one;

  const scale = args.time_scale as string | undefined;
  const out: Part[] = [];
  if (scale && !SCALE_WORDS[scale]) template = template.replace(" of each {time_scale}", "");
  for (const piece of template.split(/(\{[^}]+\})/)) {
    if (!piece) continue;
    if (!piece.startsWith("{")) out.push(text(piece));
    else out.push(...fill(piece.slice(1, -1), cond, entry, catalog, options));
  }
  if (scale && (!entry.sentence.includes("{time_scale}") || !SCALE_WORDS[scale])) {
    out.push(text(SCALE_WORDS[scale] ? `, counting over the whole ${SCALE_WORDS[scale]}` : ", counting over every run so far"));
  }
  const unsaid = entry.args.filter((a) => a.name in args && !says(entry, a.name));
  if (unsaid.length) out.push(text(" (with "), text(unsaid.map((a) => `${a.name}=${String(args[a.name])}`).join(", ")), text(")"));
  return out;
}

function says(entry: CatalogEntry, arg: string): boolean {
  return arg === "time_scale" || ["repeat", "start", "end"].includes(arg) || new RegExp(`\\{${arg === "node" ? "nodes" : arg}[|}]`).test(entry.sentence!);
}

function fill(slot: string, cond: Condition, entry: CatalogEntry, catalog: Catalog | null, options: SentenceOptions): Part[] {
  const [name, one, several] = slot.split("|");
  const { args } = cond;
  const value = name === "nodes" ? (args.nodes ?? args.node) : args[name];
  switch (name) {
    case "n": {
      const n = Number(value);
      const number: Part = { kind: "number", text: String(value), arg: "n", value: n, name: cond.names?.n, least: entry.least ?? 1 };
      return one ? [number, text(` ${n === 1 ? one : several}`)] : [number];
    }
    case "dependency":
      return [isNodeRef(value) ? nodePart(value, options.owner) : text(String(value))];
    case "dependencies":
    case "nodes":
      return nodeList((Array.isArray(value) ? value : [value]).filter(isNodeRef), options.owner);
    case "condition":
      return isCondition(value) ? sentence(value, catalog, { owner: options.owner }) : [text(String(value))];
    case "conditions":
      return ((value as ArgValue[]) ?? []).filter(isCondition).flatMap((c, i, all) => [
        ...(i === 0 ? [] : [text(i === all.length - 1 ? "; and " : "; ")]),
        ...sentence(c, catalog, { owner: options.owner }),
      ]);
    case "time_scale": {
      const scale = (value as string | undefined) ?? entry.args.find((a) => a.name === "time_scale")?.default ?? "TRIAL";
      return [text(SCALE_WORDS[scale] ?? scale.toLowerCase())];
    }
    case "comparator":
      return [text(COMPARISONS[String(value)] ?? String(value))];
    case "indices":
      return value === undefined || value === null ? [] : [text(` at [${(Array.isArray(value) ? value : [value]).join(", ")}]`)];
    case "atol":
      return value ? [text(`, give or take ${value}`)] : [];
    case "interval": {
      const bits = [
        args.repeat != null ? `every ${args.repeat}` : "at any time",
        args.start != null ? `from ${args.start}` : "",
        args.end != null ? `until ${args.end}` : "",
      ].filter(Boolean);
      return [text(`${bits.join(" ")}, in model time`)];
    }
    default:
      return [text(String(value))];
  }
}

export const partsText = (parts: Part[]): string => parts.map((p) => p.text).join("");

/** What a note adds that the sentence leaves unclear; none when it would contradict the code's own scale. */
export function sentenceNote(cond: Condition, catalog: Catalog | null): string | null {
  const entry = catalogEntry(catalog, cond.type);
  if (!entry?.note) return null;
  return cond.args.time_scale ? entry.note.replace("Counted afresh in each trial.", "").trim() || null : entry.note;
}

// ── A node in its schedule ──────────────────────────────────────────────

export interface NodeNames {
  label?: string;
  varName?: string | null;
}

/** The schedule a node is in, and its own name there. A node on the graph is found by its name, else its variable. */
export function findInSchedule(schedules: Schedule[], node: NodeNames): { schedule: Schedule; name: string } | null {
  for (const test of [
    (n: Schedule["nodes"][number]) => !!node.label && n.name === node.label,
    (n: Schedule["nodes"][number]) => !!node.varName && n.varName === node.varName,
  ]) {
    for (const schedule of schedules) {
      const found = schedule.nodes.find(test);
      if (found) return { schedule, name: found.name };
    }
  }
  return null;
}

export function findSchedule(schedules: Schedule[], names: NodeNames): Schedule | undefined {
  return schedules.find((s) => names.varName && s.varName === names.varName) ?? schedules.find((s) => s.name === names.label);
}

/** The node on the graph a name in a schedule stands for; undefined when it isn't drawn. */
export function graphNodeFor(all: Node[], name: string, varName: string | null): Node | undefined {
  const nodes = all.filter((n) => n.type === "mechanismNode" || n.type === "compositionNode");
  const data = (n: Node) => n.data as { label?: string; varName?: string };
  return nodes.find((n) => data(n).label === name || n.id === name) ?? nodes.find((n) => !!varName && data(n).varName === varName);
}

/** The senders `name` waits for when it has no condition of its own. */
const senders = (schedule: Schedule, name: string): NodeRef[] =>
  (schedule.after[name] ?? []).map((n) => ({ node: n, varName: schedule.nodes.find((x) => x.name === n)?.varName ?? null }));

/** When a node with no condition runs: PsyNeuLink gives it one at run time. */
export function defaultSentence(schedule: Schedule, name: string): Part[] {
  const from = senders(schedule, name);
  if (from.length === 0) return [text("on every pass")];
  if (from.length === 1) return [text("each time "), ...nodeList(from), text(" has run")];
  return [text("each time "), ...nodeList(from), text(from.length === 2 ? " have both run" : " have all run")];
}

/**
 * The line for every node without a condition. They run on every pass unless
 * one of them waits, however indirectly, for a node that has a condition.
 */
export function everyOtherNode(schedule: Schedule): string | null {
  const own = new Set(schedule.conditions.map((c) => c.owner));
  const others = schedule.nodes.filter((n) => !own.has(n.name) && !n.learning);
  if (others.length === 0) return null;
  const held = (name: string, seen: Set<string>): boolean => {
    if (own.has(name)) return true;
    if (seen.has(name)) return false;
    seen.add(name);
    return (schedule.after[name] ?? []).some((n) => held(n, seen));
  };
  const all = own.size === 0 ? "Every node" : others.length === 1 ? others[0].name : "Every other node";
  return others.some((n) => held(n.name, new Set()))
    ? `${all} runs each time the nodes before it have run.`
    : `${all} runs on every pass.`;
}

/** A node's step in a pass, counting from 1; null when it has none. */
export function stepOf(schedule: Schedule, name: string): number | null {
  const i = schedule.order.findIndex((step) => step.includes(name));
  return i < 0 ? null : i + 1;
}

function names(value: ArgValue | undefined, node: string): boolean {
  if (isNodeRef(value)) return value.node === node;
  if (Array.isArray(value)) return value.some((v) => names(v, node));
  if (isCondition(value)) return Object.values(value.args).some((v) => names(v, node));
  return false;
}

/** Whether a condition names `node`. */
export const mentions = (cond: Condition, node: string): boolean => names(cond, node);

export interface Waiting {
  /** Who waits: a node, or null for a stopping rule. */
  owner: string | null;
  ownerVar: string | null;
  text: Part[];
  /** PsyNeuLink's own doing, not a condition in the model. */
  byDefault?: boolean;
}

/** What waits for `name`: conditions and stopping rules that name it, and the nodes it feeds. */
export function waitsFor(schedule: Schedule, name: string, catalog: Catalog | null): Waiting[] {
  const out: Waiting[] = [];
  const own = new Set(schedule.conditions.map((c) => c.owner));
  for (const c of schedule.conditions) {
    if (c.owner !== name && mentions(c.condition, name)) {
      out.push({ owner: c.owner, ownerVar: c.ownerVar, text: sentence(c.condition, catalog, { owner: c.owner }) });
    }
  }
  for (const c of schedule.ordering) {
    if (c.owner !== name && mentions(c.condition, name)) {
      out.push({ owner: c.owner, ownerVar: c.ownerVar, text: sentence(c.condition, catalog, { owner: c.owner }) });
    }
  }
  for (const n of schedule.nodes) {
    if (!own.has(n.name) && n.name !== name && schedule.after[n.name]?.includes(name)) {
      out.push({ owner: n.name, ownerVar: n.varName, text: defaultSentence(schedule, n.name), byDefault: true });
    }
  }
  for (const rule of schedule.stops) {
    if (mentions(rule.condition, name)) out.push({ owner: null, ownerVar: null, text: [...stopStart(rule.scale), ...sentence(rule.condition, catalog)] });
  }
  return out;
}

/** "A trial ends …". */
export function stopStart(scale: string): Part[] {
  return [text(`A ${SCALE_WORDS[scale] ?? scale.toLowerCase()} ends `)];
}

/** A stopping rule as a sentence; PsyNeuLink's own for a run is that nothing ends it early. */
export function stopSentence(rule: StopRule, catalog: Catalog | null): Part[] {
  if (rule.scale === "RUN" && rule.default) return [text("A run ends after its last trial")];
  if (rule.scale === "RUN") return [...stopStart("RUN"), ...sentence(rule.condition, catalog), text(", or after its last trial")];
  return [...stopStart(rule.scale), ...sentence(rule.condition, catalog)];
}

// ── Counts from the last run ────────────────────────────────────────────

export interface RunTally {
  total: number;
  least: number;
  most: number;
}

export interface RunCounts {
  composition: string;
  trials: number;
  nodes: Record<string, RunTally>;
}

const times = (n: number) => `${n} ${n === 1 ? "time" : "times"}`;

/** "1 time in each trial", "3 to 5 times in a trial", "never". */
export function ranWords(tally: RunTally, trials: number): string {
  if (tally.total === 0) return "never";
  if (trials === 1) return `${times(tally.total)} in its trial`;
  if (tally.least === tally.most) return `${times(tally.least)} in each of ${trials} trials`;
  return `${tally.least} to ${times(tally.most)} in a trial, ${tally.total} in all ${trials}`;
}

// ── Changing it ─────────────────────────────────────────────────────────

/** A condition as the backend writes it (schedule_writer.py). */
export type ConditionSpec =
  | { keep: number[] }
  | { type: string; args: Record<string, SpecValue> };
export type SpecValue = number | string | { name: string } | ConditionSpec | SpecValue[];

/** The condition as it stands, ready to change one thing and write back. */
export function toSpec(cond: Condition): ConditionSpec {
  const value = (v: ArgValue): SpecValue => {
    if (isNodeRef(v)) return v.varName ?? v.node;
    if (Array.isArray(v)) return v.map(value);
    if (isCondition(v)) return toSpec(v);
    return v as number | string;
  };
  const args = Object.fromEntries(Object.entries(cond.args).filter(([, v]) => v !== null).map(([k, v]) => [k, value(v)]));
  for (const [arg, name] of Object.entries(cond.names ?? {})) {
    if (/^[A-Za-z_]\w*$/.test(name)) args[arg] = { name };
  }
  return { type: cond.type, args };
}

/** The part of a condition a `keep` names. */
function partAt(cond: Condition, path: number[]): Condition {
  return path.reduce<Condition>((c, i) => (c.args.conditions as Condition[] | undefined)?.[i] ?? (c.args.condition as Condition), cond);
}

/** What a spec will say once it is written, for showing and checking it first. */
export function specCondition(spec: ConditionSpec, schedule: Schedule, present?: Condition): Condition {
  if ("keep" in spec) return present ? partAt(present, spec.keep) : { type: "", args: {}, code: "" };
  const ref = (v: SpecValue): NodeRef => ({ node: schedule.nodes.find((n) => n.varName === v)?.name ?? String(v), varName: String(v) });
  const args: Record<string, ArgValue> = {};
  const given: Record<string, string> = {};
  for (const [k, v] of Object.entries(spec.args)) {
    if (k === "dependency" || k === "node") args[k] = ref(v);
    else if (k === "dependencies" || k === "nodes") args[k] = (v as SpecValue[]).map(ref);
    else if (k === "condition") args[k] = specCondition(v as ConditionSpec, schedule, present);
    else if (k === "conditions") args[k] = (v as ConditionSpec[]).map((x) => specCondition(x, schedule, present));
    else if (v && typeof v === "object" && "name" in v) args[k] = given[k] = v.name;
    else args[k] = v as ArgValue;
  }
  return { type: spec.type, args, names: given, code: spec.type };
}

/** The conditions a node has, each on its own line: the parts of an All or Any, or the one. */
export function lines(cond: Condition): { how: "All" | "Any" | null; parts: Condition[] } {
  const parts = JOINED.includes(cond.type) ? (cond.args.conditions as Condition[]) : [];
  if (parts.length < 2) return { how: null, parts: [cond] };
  return { how: cond.type === "All" || cond.type === "And" ? "All" : "Any", parts };
}

/** Without line `i`; null when none is left. One left is a plain condition again. */
export function withoutLine(cond: Condition, i: number): ConditionSpec | null {
  const { how, parts } = lines(cond);
  if (!how) return null;
  const left = parts.map((_, j) => ({ keep: [j] })).filter((_, j) => j !== i);
  return left.length === 1 ? left[0] : { type: how, args: { conditions: left } };
}

/** With line `i` changed. */
export function withLine(cond: Condition, i: number, line: ConditionSpec): ConditionSpec {
  const { how, parts } = lines(cond);
  return how ? { type: how, args: { conditions: parts.map((_, j) => (j === i ? line : { keep: [j] })) } } : line;
}

/** Whether PsyNeuView can write every part of it back: a custom function it can only show. */
export function canRewrite(cond: Condition, catalog: Catalog | null): boolean {
  if (cond.function !== undefined || !catalogEntry(catalog, cond.type)?.known) return false;
  return Object.values(cond.args).flat().every((v) => (isCondition(v) ? canRewrite(v, catalog) : !isNodeRef(v) || !!v.varName));
}
