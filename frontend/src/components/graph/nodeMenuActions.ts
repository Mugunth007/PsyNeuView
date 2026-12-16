/**
 * Model actions in the node context menu, kept in one list (#657).
 *
 * The node menu (NodeContextMenu.tsx) has its own view items — Expand,
 * Inspect, Rename, Delete. Actions that change the model around the selected
 * nodes ("Add a controller to this composition…" (#658), "Add port ▸" (#656),
 * "Add learning to this pathway…" (#657)) go here instead, each one saying for itself whether it
 * applies to what was clicked, so the menu doesn't grow a special case per
 * feature. They show for one node and for a multi-selection alike.
 *
 * To add one: write a `NodeMenuAction` and put it in `NODE_MENU_ACTIONS`. If
 * its `label` reads a store, list that store's hook in `useNodeMenuActions`
 * so the menu redraws when the store changes.
 */

import { useEffect } from "react";

import { useModelStore } from "@/stores/modelStore";
import { PORT_KIND_LABELS, portKindsFor, portTarget, useAddPortDialog } from "@/utils/addPort";
import { useConditionCatalog } from "@/stores/conditionCatalogStore";
import { removableConditions } from "@/utils/nodeConditions";
import { controllerItemsFor } from "./controllerMenuItems";
import {
  learningTouching,
  canAddLearningToSelection,
  openAddLearningForSelection,
  pathwayNode,
  removeLearning,
  useLearningCalls,
} from "@/utils/learningPathway";

/** What the menu was opened on. */
export interface NodeMenuContext {
  /** The node clicked. */
  nodeId: string;
  /** Every selected node, the clicked one included (just it, for one node). */
  selectionIds: string[];
}

export interface NodeMenuAction {
  id: string;
  /** The item's text, or null when it doesn't apply here. */
  label: (ctx: NodeMenuContext) => string | null;
  run: (ctx: NodeMenuContext) => void;
  /**
   * A submenu instead (#656): the item opens these, and `run` isn't used.
   * Each child's id is appended to the parent's for its test id.
   */
  children?: (ctx: NodeMenuContext) => { id: string; label: string; run: (ctx: NodeMenuContext) => void }[];
}

function declaredMechanisms(ids: string[]) {
  const { nodes } = useModelStore.getState();
  return ids.map((id) => pathwayNode(nodes.find((n) => n.id === id) as never)).filter((p) => p !== null);
}

/**
 * The composition a lone composition frame stands for (its variable name), or
 * null: the controller items are offered on a composition's frame only, for
 * that one composition (#658).
 */
function frameComposition(ctx: NodeMenuContext): string | null {
  if (ctx.selectionIds.length !== 1) return null;
  const node = useModelStore.getState().nodes.find((n) => n.id === ctx.nodeId);
  if (!node || node.type !== "compositionNode") return null;
  const data = node.data as { varName?: string; label?: string } | undefined;
  return data?.varName ?? data?.label ?? node.id;
}

const controllerAction: NodeMenuAction = {
  // "Add a controller to this composition…", or "Edit controller…" when it has one.
  id: "controller",
  label: (ctx) => controllerItemsFor(frameComposition(ctx) ?? undefined)?.openLabel ?? null,
  run: (ctx) => controllerItemsFor(frameComposition(ctx) ?? undefined)?.onOpen(),
};

const removeControllerAction: NodeMenuAction = {
  id: "remove-controller",
  label: (ctx) => (controllerItemsFor(frameComposition(ctx) ?? undefined)?.onRemove ? "Remove controller" : null),
  run: (ctx) => controllerItemsFor(frameComposition(ctx) ?? undefined)?.onRemove?.(),
};

const addLearning: NodeMenuAction = {
  id: "add-learning",
  // Offered only when some learning type fits: never an action that can only fail.
  label: (ctx) => {
    if (!canAddLearningToSelection(ctx.selectionIds)) return null;
    return ctx.selectionIds.length === 1 ? "Add learning to this node…" : "Add learning to this pathway…";
  },
  run: (ctx) => openAddLearningForSelection(ctx.selectionIds),
};

const removeLearningAction: NodeMenuAction = {
  id: "remove-learning",
  label: (ctx) => {
    const vars = declaredMechanisms(ctx.selectionIds).map((m) => m!.varName);
    const { calls, enabledNodes } = useLearningCalls.getState();
    const t = learningTouching(vars, calls, enabledNodes);
    if (t.calls.length === 0 && t.nodes.length === 0) return null;
    return t.calls.length > 0 ? "Remove learning from this pathway" : "Remove learning from this node";
  },
  run: (ctx) => {
    const vars = declaredMechanisms(ctx.selectionIds).map((m) => m!.varName);
    const { calls, enabledNodes } = useLearningCalls.getState();
    const t = learningTouching(vars, calls, enabledNodes);
    void removeLearning(t.calls, t.nodes);
  },
};

// #656: Add port ▸ Input port / Output port, plus Control signal on a control
// mechanism and Gating signal on a gating mechanism. One mechanism at a time:
// offered when the menu is on one node the code makes.
const addPortAction: NodeMenuAction = {
  id: "add-port",
  label: (ctx) => (ctx.selectionIds.length === 1 && portTarget(ctx.nodeId) ? "Add port" : null),
  run: () => {},
  children: (ctx) => {
    const target = portTarget(ctx.nodeId);
    if (!target) return [];
    return portKindsFor(target.type).map((kind) => ({
      id: kind,
      label: `${PORT_KIND_LABELS[kind]}…`,
      run: (c: NodeMenuContext) => useAddPortDialog.getState().show({ nodeId: c.nodeId, kind }),
    }));
  },
};

// #770: Remove condition ▸ each of the node's conditions, in words, so it is
// clear which one goes. The Delete key never removes one.
const removeConditionAction: NodeMenuAction = {
  id: "remove-condition",
  label: (ctx) => (ctx.selectionIds.length === 1 && removableConditions(ctx.nodeId).length > 0 ? "Remove condition" : null),
  run: () => {},
  children: (ctx) => removableConditions(ctx.nodeId),
};

export const NODE_MENU_ACTIONS: NodeMenuAction[] = [
  removeConditionAction,
  controllerAction,
  removeControllerAction,
  addPortAction,
  addLearning,
  removeLearningAction,
];

/** The actions that apply to this context, with their labels. */
export function useNodeMenuActions(ctx: NodeMenuContext): { action: NodeMenuAction; label: string }[] {
  // What the code already adds, for "Remove learning" (read once per change).
  const source = useModelStore((s) => s.source);
  useEffect(() => {
    if (source) void useLearningCalls.getState().refresh(source);
  }, [source]);
  // Redraw when what the labels read changes.
  useLearningCalls((s) => s.calls);
  useLearningCalls((s) => s.enabledNodes);
  useModelStore((s) => s.nodes);
  useModelStore((s) => s.lineMap);
  useModelStore((s) => s.compositionControl);
  useModelStore((s) => s.schedules);
  useConditionCatalog(); // the words for the conditions
  const out: { action: NodeMenuAction; label: string }[] = [];
  for (const action of NODE_MENU_ACTIONS) {
    const label = action.label(ctx);
    if (label) out.push({ action, label });
  }
  return out;
}
