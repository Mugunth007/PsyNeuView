/**
 * "Add learning to this pathway…" (#657): the rules and the calls.
 *
 * In PsyNeuLink, learning is added to a pathway with one call —
 * `comp.add_backpropagation_learning_pathway(pathway=[a, b, c])` and its
 * siblings — and PsyNeuLink builds the TARGET input, the comparator, the
 * learning mechanisms and the learning projections. This module decides which
 * learning types fit what is selected, puts the selected nodes in pathway
 * order along the graph's arrows, and writes or removes the call through the
 * structural-change route, so one Undo takes it back.
 *
 * What PsyNeuLink (0.20.2) accepts, checked against its own API:
 *  - Backpropagation: two or more nodes.
 *  - Reinforcement and TD: exactly two ("only single-layer learning").
 *  - Hebbian: no pathway call; a RecurrentTransferMechanism (or a class built
 *    on it) built with enable_learning=True learns its own recurrent weights.
 *  - Kohonen: likewise enable_learning=True on a KohonenMechanism.
 *  - An AutodiffComposition has learning built in.
 */

import { create } from "zustand";
import type { Edge, Node } from "@xyflow/react";

import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { useStatusStore } from "@/stores/statusStore";
import { editModel } from "@/utils/modelEdit";

export type LearningType = "backpropagation" | "reinforcement" | "td" | "hebbian" | "kohonen";

export const LEARNING_TYPES: { id: LearningType; label: string; call: string; supervised: boolean; about: string }[] = [
  {
    id: "backpropagation",
    label: "Backpropagation",
    call: "add_backpropagation_learning_pathway",
    supervised: true,
    about: "Trains every projection along the pathway from the error at its last node.",
  },
  {
    id: "reinforcement",
    label: "Reinforcement",
    call: "add_reinforcement_learning_pathway",
    supervised: true,
    about: "Trains one projection from a reward. The output should have one active element, for example SoftMax(output=PROB).",
  },
  {
    id: "td",
    label: "TD (temporal difference)",
    call: "add_td_learning_pathway",
    supervised: true,
    about: "Trains one projection to predict a reward over time, from the TD prediction error.",
  },
  {
    id: "hebbian",
    label: "Hebbian",
    call: "enable_learning=True",
    supervised: false,
    about: "A recurrent mechanism learns its own recurrent weights, with no target.",
  },
  {
    id: "kohonen",
    label: "Kohonen",
    call: "enable_learning=True",
    supervised: false,
    about: "A Kohonen mechanism learns a self-organising map of its input, with no target.",
  },
];

/** Mechanism classes built on RecurrentTransferMechanism, which take enable_learning. */
const RECURRENT = new Set([
  "RecurrentTransferMechanism",
  "ContrastiveHebbianMechanism",
  "LCAMechanism",
  "KWTAMechanism",
]);

/** A mechanism that learns by itself once enable_learning=True (Hebbian, Kohonen). */
export function learnsOnItsOwn(type: string): boolean {
  return type === "KohonenMechanism" || RECURRENT.has(type);
}

export interface PathwayNode {
  id: string;
  varName: string;
  label: string;
  type: string;
}

export interface LearningOption {
  id: LearningType;
  valid: boolean;
  /** Why it can't be used here, when it can't. */
  reason: string | null;
}

/** Which learning types fit this pathway in this composition. */
export function learningOptions(pathway: PathwayNode[], compositionType: string | null): LearningOption[] {
  const autodiff = !!compositionType && compositionType.endsWith("AutodiffComposition");
  const n = pathway.length;
  const composite = pathway.some((p) => p.type === "Composition");
  return LEARNING_TYPES.map(({ id }) => {
    let reason: string | null = null;
    if (autodiff) reason = "An AutodiffComposition has learning built in.";
    else if (composite) reason = "A pathway of mechanisms only, not nested compositions.";
    else if (id === "backpropagation" && n < 2) reason = "Needs a pathway of two or more nodes.";
    else if ((id === "reinforcement" || id === "td") && n !== 2) reason = "Needs a pathway of exactly two nodes.";
    else if (id === "hebbian" && !(n === 1 && RECURRENT.has(pathway[0].type)))
      reason = "Needs one recurrent mechanism (RecurrentTransferMechanism or a kind of it).";
    else if (id === "kohonen" && !(n === 1 && pathway[0].type === "KohonenMechanism"))
      reason = "Needs one KohonenMechanism.";
    return { id, valid: reason === null, reason };
  });
}

/** The arrows that carry activity (MappingProjections), not learning, control or scheduling. */
function pathwayEdges(edges: Edge[]): Edge[] {
  return edges.filter((e) => {
    if (e.type && e.type !== "projectionEdge") return false;
    const t = (e.data as { type?: string } | undefined)?.type;
    return !t || t === "MappingProjection";
  });
}

/**
 * The selected nodes in pathway order, following the arrows between them, or
 * null when they don't form one chain (a branch, a gap, a loop).
 */
export function orderAlongEdges(ids: string[], edges: Edge[]): string[] | null {
  if (ids.length < 2) return ids.length === 1 ? [...ids] : null;
  const inSel = new Set(ids);
  const next = new Map<string, Set<string>>();
  const hasIn = new Set<string>();
  for (const e of pathwayEdges(edges)) {
    if (!inSel.has(e.source) || !inSel.has(e.target) || e.source === e.target) continue;
    if (!next.has(e.source)) next.set(e.source, new Set());
    next.get(e.source)!.add(e.target);
    hasIn.add(e.target);
  }
  const starts = ids.filter((id) => !hasIn.has(id));
  if (starts.length !== 1) return null;
  const order = [starts[0]];
  const seen = new Set(order);
  while (order.length < ids.length) {
    const outs = [...(next.get(order[order.length - 1]) ?? [])].filter((t) => !seen.has(t));
    if (outs.length !== 1) return null;
    order.push(outs[0]);
    seen.add(outs[0]);
  }
  return order;
}

/**
 * A composition's main pathway, for when learning is added to the whole
 * composition (the Inspector, the Learn tab): the longest chain of arrows
 * through its mechanisms. Ties go to the first found, in the graph's order.
 */
export function defaultPathway(memberIds: string[], edges: Edge[]): string[] {
  const members = new Set(memberIds);
  const next = new Map<string, string[]>();
  for (const e of pathwayEdges(edges)) {
    if (!members.has(e.source) || !members.has(e.target) || e.source === e.target) continue;
    next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  }
  let best: string[] = [];
  const walk = (path: string[]) => {
    if (path.length > best.length) best = [...path];
    for (const t of next.get(path[path.length - 1]) ?? []) {
      if (!path.includes(t)) walk([...path, t]);
    }
  };
  for (const id of memberIds) walk([id]);
  return best.length >= 2 ? best : [];
}

type AnyNode = Node<Record<string, unknown>>;

/** A node as the dialog needs it, or null for one that isn't a declared mechanism. */
export function pathwayNode(node: AnyNode | undefined): PathwayNode | null {
  if (!node || node.type !== "mechanismNode") return null;
  const d = node.data as { varName?: string; label?: string; type?: string };
  if (!d.varName) return null;
  return { id: node.id, varName: d.varName, label: d.label || d.varName, type: d.type || "" };
}

/** The composition a node is drawn in: its frame's, else the active one. */
export function compositionOf(nodeId: string | null): string | null {
  const { nodes, compositionMeta, activeComposition, compositionNames } = useModelStore.getState();
  let at = nodes.find((n) => n.id === nodeId);
  while (at?.parentId) {
    const frame = nodes.find((n) => n.id === at!.parentId);
    const v = (frame?.data as { varName?: string } | undefined)?.varName;
    if (frame?.type === "compositionNode" && v && compositionMeta[v]) return v;
    at = frame;
  }
  return activeComposition ?? compositionNames[0] ?? null;
}

/** The declared mechanisms drawn in a composition. */
export function compositionMembers(composition: string): string[] {
  const { nodes } = useModelStore.getState();
  return nodes.filter((n) => pathwayNode(n as AnyNode) && compositionOf(n.id) === composition).map((n) => n.id);
}

// ---- What the code already adds ------------------------------------------

export interface LearningCall {
  composition: string;
  method: string;
  kind: string;
  names: string[];
  line: number;
  endLine: number;
  learningRate: number | null;
}

export interface EnabledNode {
  varName: string;
  type: string;
  line: number;
}

interface LearningCallsState {
  source: string | null;
  calls: LearningCall[];
  enabledNodes: EnabledNode[];
  /** Read what the code adds, once per version of the source. */
  refresh: (source: string) => Promise<void>;
}

export const useLearningCalls = create<LearningCallsState>((set, get) => ({
  source: null,
  calls: [],
  enabledNodes: [],
  refresh: async (source) => {
    if (get().source === source) return;
    set({ source });
    try {
      const resp = await fetch("/api/model/learning-calls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
      });
      if (!resp.ok || get().source !== source) return;
      const data = await resp.json();
      set({ calls: data.calls ?? [], enabledNodes: data.enabledNodes ?? [] });
    } catch {
      // Not offered until the next change: nothing is lost.
    }
  },
}));

/** The learning calls that touch these node variables. */
export function learningTouching(varNames: string[], calls: LearningCall[], enabled: EnabledNode[]) {
  const set = new Set(varNames);
  return {
    calls: calls.filter((c) => c.names.some((n) => set.has(n))),
    nodes: enabled.filter((e) => set.has(e.varName)).map((e) => e.varName),
  };
}

// ---- The dialog's request --------------------------------------------------

export interface AddLearningRequest {
  composition: string;
  /** Node ids, in pathway order; empty when none could be found. */
  pathway: string[];
  /** Set when the selection doesn't form one pathway, to say so. */
  problem: string | null;
}

interface AddLearningDialogState {
  request: AddLearningRequest | null;
  show: (request: AddLearningRequest) => void;
  hide: () => void;
}

export const useAddLearningDialog = create<AddLearningDialogState>((set) => ({
  request: null,
  show: (request) => set({ request }),
  hide: () => set({ request: null }),
}));

/**
 * Whether some learning type fits this pathway (node ids, in order) in this
 * composition. "Add learning…" is offered only then: never an action that can
 * only fail (#657). Nodes that already learn by themselves are left out.
 */
export function anyLearningFits(composition: string | null, pathwayIds: string[] | null): boolean {
  if (!composition || !pathwayIds || pathwayIds.length === 0) return false;
  const { nodes, compositionMeta } = useModelStore.getState();
  const meta = compositionMeta[composition];
  if (!meta || meta.isAutodiff) return false;
  const pathway = pathwayIds.map((id) => pathwayNode(nodes.find((n) => n.id === id) as AnyNode | undefined));
  if (pathway.some((p) => p === null)) return false;
  if (pathway.length === 1 && useLearningCalls.getState().enabledNodes.some((e) => e.varName === pathway[0]!.varName)) {
    return false;
  }
  return learningOptions(pathway as PathwayNode[], meta.type).some((o) => o.valid);
}

/** Whether "Add learning…" can do anything for these selected nodes. */
export function canAddLearningToSelection(ids: string[]): boolean {
  const order = orderAlongEdges(ids, useModelStore.getState().edges);
  return anyLearningFits(compositionOf(ids[0] ?? null), order);
}

/** Whether "Add learning…" can do anything for a whole composition. */
export function canAddLearningToComposition(composition: string | null): boolean {
  if (!composition) return false;
  return anyLearningFits(composition, defaultPathway(compositionMembers(composition), useModelStore.getState().edges));
}

/** Open the dialog for these selected nodes (the node menu, the Inspector). */
export function openAddLearningForSelection(ids: string[]) {
  const { edges } = useModelStore.getState();
  const composition = compositionOf(ids[0] ?? null);
  if (!composition) return;
  const order = orderAlongEdges(ids, edges);
  useAddLearningDialog.getState().show({
    composition,
    pathway: order ?? [],
    problem: order
      ? null
      : "The selected nodes don't form one pathway along the arrows (a branch, a gap or a loop). Select the nodes along one path, in a line.",
  });
}

/** Open the dialog for a whole composition (the Inspector, the Learn tab). */
export function openAddLearningForComposition(composition: string) {
  const { edges } = useModelStore.getState();
  const pathway = defaultPathway(compositionMembers(composition), edges);
  useAddLearningDialog.getState().show({
    composition,
    pathway,
    problem: pathway.length
      ? null
      : "No pathway of connected mechanisms was found in this composition. Connect its nodes first, or select the nodes of a pathway on the graph.",
  });
}

// ---- Writing it ------------------------------------------------------------

async function structuralChange(changes: Record<string, unknown>, done: string): Promise<string | null> {
  const { setStatus, clearStatus } = useStatusStore.getState();
  setStatus(`${done}…`);
  try {
    // One step in History: one Undo takes the whole change back.
    const edit = await editModel("/api/model/structural-change", { changes }, { step: done });
    return edit.ok ? null : edit.reason;
  } finally {
    clearStatus();
  }
}

/** Write the learning call. Returns null when done, or the reason it wasn't. */
export async function addLearning(opts: {
  composition: string;
  type: LearningType;
  pathway: PathwayNode[];
  learningRate: string;
}): Promise<string | null> {
  const label = LEARNING_TYPES.find((t) => t.id === opts.type)?.label ?? opts.type;
  const along = opts.pathway.map((p) => p.label).join(" → ");
  const done = `Added ${label.split(" ")[0].toLowerCase()} learning to ${along}`;
  const err = await structuralChange(
    {
      action: "add_learning_pathway",
      composition: opts.composition,
      learning_type: opts.type,
      pathway: opts.pathway.map((p) => p.varName),
      learning_rate: opts.learningRate.trim() === "" ? null : Number(opts.learningRate.trim()),
    },
    done,
  );
  if (!err) useNotificationStore.getState().addNotification("success", `${done}. The Learn tab can train it now.`);
  return err;
}

/** Take learning out: these calls (by their first line) and these nodes' enable_learning. */
export async function removeLearning(calls: LearningCall[], nodes: string[]): Promise<string | null> {
  const what = [...calls.map((c) => c.names.join(" → ")), ...nodes].join(", ");
  const done = `Removed learning from ${what}`;
  const err = await structuralChange(
    { action: "remove_learning_pathway", lines: calls.map((c) => c.line), nodes },
    done,
  );
  const notify = useNotificationStore.getState().addNotification;
  if (err) notify("error", `Couldn't remove learning: ${err}`);
  else notify("success", done);
  return err;
}
