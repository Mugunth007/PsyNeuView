/**
 * Shared actions for adding nodes to the model.
 * Used by both PaletteSidebar (click) and GraphCanvas (drag-drop).
 */

import { ASKS_BEFORE_ADDING, useParameterEstimationStore } from "@/stores/parameterEstimationStore";
import { visibleCentre } from "@/utils/graphViewport";
import { keepAutoLayoutAcrossFold, NODE_HEIGHT, NODE_WIDTH, useModelStore, usesFlatPositions } from "@/stores/modelStore";
import { shapedBoxFor } from "@/utils/nodeBox";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { useStatusStore } from "@/stores/statusStore";
import { editModel } from "@/utils/modelEdit";
import { assignedNames, generateDefaultVarName } from "@/utils/defaultNaming";
import { useNotificationStore } from "@/stores/notificationStore";
import { withBusy } from "@/stores/busyStore";
import { blameGraphEdit } from "@/utils/graphEditBlame";
import {
  applyView,
  captureView,
  getViewBeforeEntering,
  rebuildGraph,
  setViewBeforeEntering,
} from "@/utils/graphView";

/**
 * Change how a composition is shown and rebuild the graph (#194).
 *
 * `apply` makes the change to the stores; `what` names it for the status bar,
 * the busy wheel and the notice, and `done` is what the History step is
 * called once it has happened, in the Undo and Redo tooltips (#204). A
 * rebuild that fails shows the reason and puts every setting back, so the
 * canvas and the settings still agree: before, the setting stayed changed
 * while the graph showed nothing of it, and the next unrelated rebuild
 * applied it by surprise.
 */
async function changeCompositionView(what: string, done: string, apply: () => void): Promise<void> {
  const before = captureView();
  const { setStatus, clearStatus } = useStatusStore.getState();
  apply();
  setStatus(`${what}…`);
  try {
    const failure = await withBusy(what, rebuildGraph(done));
    if (failure !== null) {
      applyView(before);
      useNotificationStore.getState().addNotification(
        "error",
        `${what} failed: ${failure}. The graph is as it was.`,
      );
    }
  } finally {
    clearStatus();
  }
}

// The flattened and PyTorch views draw every composition as a frame of its
// own, so there is nothing there to fold; folding one shows the model nested,
// with that composition as a single node. The view menu says so.
// An automatic layout stays automatic across that switch (#323).
function leaveFlattenedViews() {
  const gs = useGraphSettings.getState();
  if (gs.flat || gs.pytorch) keepAutoLayoutAcrossFold(true);
  if (gs.flat) gs.setFlat(false);
  if (gs.pytorch) gs.setPytorch(false);
}

/**
 * Fold a composition to a single node, or open a folded one (#395).
 *
 * `want` is what the pressed control does, read from what is drawn: Collapse
 * on a frame folds, Expand on a folded node opens (#428). Without it, the
 * settings decide: in a flattened view the frame is open whatever the setting
 * says (the nested view folds compositions on first sight, #395, and that can
 * already be on record), so a press there folds. Deciding from the settings
 * alone turned Expand into a second fold whenever a folded node was drawn
 * under a flattened view.
 */
export async function toggleCompositionCollapse(label: string, want?: "fold" | "open") {
  const gs = useGraphSettings.getState();
  const folding = want ? want === "fold" : gs.flat || gs.pytorch || !gs.collapsedCompositions.has(label);
  try {
    await changeCompositionView(
      folding ? `Collapsing ${label}` : `Expanding ${label}`,
      folding ? `Collapsed ${label}` : `Expanded ${label}`,
      () => {
        if (folding) leaveFlattenedViews();
        if (folding === !useGraphSettings.getState().collapsedCompositions.has(label)) {
          useGraphSettings.getState().toggleCollapsedComposition(label);
        }
      },
    );
  } finally {
    // Only for this fold's own build, even when it failed before building.
    keepAutoLayoutAcrossFold(false);
  }
}

// #427 INSET mode: render a nested composition as a framed inset (internals
// laid out independently, treated as one unit by the parent). Pressed again,
// the composition is shown nested as before.
export async function toggleCompositionInset(label: string) {
  const insetting = !useGraphSettings.getState().insetCompositions.has(label);
  await changeCompositionView(
    insetting ? `Insetting ${label}` : `Un-insetting ${label}`,
    insetting ? `Inset ${label}` : `Un-inset ${label}`,
    () => {
      useGraphSettings.getState().toggleInsetComposition(label);
    },
  );
}

// #426 Focus mode, now "Enter" (#194): show a single nested composition on its
// own as the graph root (pass its cleaned label), or leave it (pass null) and
// return to the view that was showing before it was entered.
export async function focusComposition(label: string | null) {
  // The step is named for the composition entered, or the one being left.
  const leaving = useModelStore.getState().focusedComposition;
  await changeCompositionView(
    label ? `Entering ${label}` : "Leaving the composition",
    label ? `Entered ${label}` : leaving ? `Left ${leaving}` : "Left the composition",
    () => {
      const gs = useGraphSettings.getState();
      const model = useModelStore.getState();
      const from = getViewBeforeEntering();
      if (label) {
        if (!model.focusedComposition) setViewBeforeEntering({ flat: gs.flat, pytorch: gs.pytorch });
        leaveFlattenedViews();
      } else if (from) {
        gs.setFlat(from.flat);
        gs.setPytorch(from.pytorch);
        setViewBeforeEntering(null);
      }
      model.setFocusedComposition(label);
    },
  );
}

// #612/#737: rename a node's display name (the PsyNeuLink `name=`) via the
// backend and apply the result. Shared by the Inspector header (#612) and the
// graph context menu (#737) so both surfaces use one implementation. Returns
// null on success, or an error message (e.g. a collision) on failure.
//
// #699: a node whose variable and name are the same (one put down from the
// Components panel) keeps them the same: `renameVariable` renames the variable
// too, everywhere the code uses it, in the same write. One Undo step.
export async function renameNode(
  varName: string,
  currentName: string,
  newName: string,
  opts?: { renameVariable?: boolean },
): Promise<string | null> {
  const existing = useModelStore.getState().nodes
    .filter((n) => n.type === "mechanismNode" || n.type === "compositionNode")
    .map((n) => (n.data as { label?: string } | undefined)?.label)
    .filter((l): l is string => !!l && l !== currentName);
  return renameDeclaration(varName, currentName, newName, existing, !!opts?.renameVariable);
}

/**
 * #699: set a mechanism's size, its `input_shapes=`: a number (one input of
 * that size) or one per input port ("3, 2"). Kept only when PsyNeuLink builds
 * the result; otherwise the code is left as it was and the reason comes back.
 */
export async function setNodeSize(varName: string, label: string, value: string): Promise<string | null> {
  return structuralChange({ action: "set_input_shapes", var_name: varName, value }, `Set the size of ${label} to ${value}`);
}

/**
 * #261: rename an arrow (a projection's `name=`), from its menu or the
 * Inspector's header. The same rename as a node's; its name must differ from
 * the other projections'.
 */
export async function renameProjection(
  varName: string,
  currentName: string,
  newName: string,
): Promise<string | null> {
  const existing = useModelStore.getState().edges
    .filter((e) => e.type === "projectionEdge")
    .map((e) => (e.data as { label?: string } | undefined)?.label)
    .filter((l): l is string => !!l);
  return renameDeclaration(varName, currentName, newName, existing);
}

/** Apply a structural change and load the result as the step `done`; null, or what went wrong. */
async function structuralChange(changes: Record<string, unknown>, done: string): Promise<string | null> {
  const edit = await editModel("/api/model/structural-change", { changes }, { step: done });
  return edit.ok ? null : edit.reason;
}

/** #261: delete an arrow (a projection) from the file. */
export async function deleteProjection(varName: string, label: string): Promise<string | null> {
  return structuralChange({ action: "remove_projection", var_name: varName }, `Deleted projection ${label}`);
}

/** #261: delete a scheduling arrow: the condition it draws. */
export async function deleteSchedulingCondition(owner: string, gscType: string, target: string): Promise<string | null> {
  return structuralChange(
    { action: "remove_gsc", owner_var: owner, gsc_type: gscType, target_var: target },
    `Removed ${gscType} condition on ${owner}`,
  );
}

async function renameDeclaration(
  varName: string,
  currentName: string,
  newName: string,
  existing: string[],
  renameVariable = false,
): Promise<string | null> {
  const trimmed = newName.trim();
  if (!useModelStore.getState().filePath || !trimmed || trimmed === currentName) return null;
  const edit = await editModel(
    "/api/model/rename-node",
    {
      var_name: varName,
      new_name: trimmed,
      existing_names: existing,
      current_name: currentName,
      rename_variable: renameVariable,
    },
    { step: `Renamed ${currentName} to ${trimmed}` },
  );
  return edit.ok ? null : edit.reason;
}

/**
 * The model's outermost composition: the one no other contains. Not simply the
 * first listed: with the compositions shown flattened, an inner one comes
 * first, and a node added "at the top level" went into it (#252). One is
 * inside another when the other lists it as a node (nested view), or lists
 * all of its nodes as its own (flattened view).
 */
export function outermostComposition(
  comps: { varName?: string; name?: string; nodes?: { name?: string; varName?: string }[] }[],
): string | undefined {
  const names = (c: (typeof comps)[number]) => new Set((c.nodes ?? []).flatMap((n) => [n.name, n.varName]).filter(Boolean) as string[]);
  const inside = (c: (typeof comps)[number], other: (typeof comps)[number]) => {
    if (c === other) return false;
    const theirs = names(other);
    if ((c.varName && theirs.has(c.varName)) || (c.name && theirs.has(c.name))) return true;
    const mine = [...names(c)];
    return mine.length > 0 && mine.length < theirs.size && mine.every((n) => theirs.has(n));
  };
  const outer = comps.find((c) => !comps.some((o) => inside(c, o)));
  return (outer ?? comps[0])?.varName;
}

/**
 * Add a component to the model. Resolves true only when it was added and the
 * model still runs (#625: Recently Used records only those).
 */
export async function addNodeToModel(
  filePath: string,
  mechType: string,
  defaults: Record<string, string>,
  addNotification: (type: any, msg: string) => void,
  // #1159: where the user dropped it, in flow coordinates. Dragging from the
  // palette is the one moment they say exactly where a node goes, and without
  // this the coordinates were discarded and the node appeared wherever the
  // layout engine put it.
  dropPosition?: { x: number; y: number },
  // #252: the composition to add it to (its variable name), when the user
  // put it inside one; otherwise the model's top-level composition. With
  // one, dropPosition is relative to that composition's frame.
  composition?: string,
): Promise<boolean> {
  // #620: a ParameterEstimationComposition can't be made without three
  // values, so it asks for them first; cancelled, nothing is added.
  if (mechType === ASKS_BEFORE_ADDING) {
    const answers = await useParameterEstimationStore.getState().ask();
    if (!answers) return false;
    defaults = { ...defaults, ...answers };
  }
  // #698: one placement at a time. Each picks its name from the names the
  // file has, and the page learns a new node's name only when its write comes
  // back: two placements made together (Option-clicks, a drop and a click)
  // both picked New_<Type>_1, and the second write was declared twice.
  const placementId = newPlacementId();
  return oneAtATime(() => placeNode(filePath, mechType, defaults, addNotification, placementId, dropPosition, composition));
}

let placing: Promise<unknown> = Promise.resolve();

/** Run placements one after another, in the order they were asked for (#698). */
function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const next = placing.then(run, run);
  placing = next.catch(() => undefined);
  return next;
}

/** An id for one placement, so a retried write can't add it twice (#698). */
function newPlacementId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

async function placeNode(
  filePath: string,
  mechType: string,
  defaults: Record<string, string>,
  addNotification: (type: any, msg: string) => void,
  placementId: string,
  dropPosition?: { x: number; y: number },
  composition?: string,
): Promise<boolean> {
  // #181: auto-generate `New_<Type>_<n>` against names already in the active
  // file. User renames afterwards via the inspector. #698: the code's own
  // assignments count too, so a name is never reused while the graph (built
  // from lineMap) is behind the code, or holding the last good graph.
  const { lineMap, source } = useModelStore.getState();
  const varName = generateDefaultVarName(mechType, [...Object.keys(lineMap), ...assignedNames(source)]);
  // #252: nothing the user creates appears off-screen. With no point chosen
  // (a menu, a shortcut, the assistant), it goes in the middle of the graph
  // as it is showing, not wherever the layout would put it.
  dropPosition = dropPosition ?? visibleCentre() ?? undefined;
  // #346: the point chosen is where the node's centre goes. A node's position
  // is its top-left corner, so step back by half the size it is expected to
  // be drawn at; once drawn, centreOnceDrawn corrects for its measured size.
  const centre = dropPosition;
  const expected = expectedNodeSize(varName);
  if (dropPosition) dropPosition = { x: dropPosition.x - expected.width / 2, y: dropPosition.y - expected.height / 2 };

  const { setStatus, clearStatus } = useStatusStore.getState();
  setStatus(`Adding ${mechType}: ${varName}…`);

  const compVarName = composition ?? outermostComposition(useModelStore.getState().compositionList);

  try {
    const edit = await editModel(
      "/api/model/structural-change",
      {
        changes: {
          action: "add_node",
          var_name: varName,
          type: mechType,
          params: defaults,
          composition: compVarName,
          placement_id: placementId,
        },
      },
      {
        step: `Added ${mechType} "${varName}"`,
        beforeLoad: async (data) => {
          // #353: if what this wrote doesn't run, the warning names this add.
          useModelStore.getState().noteGraphEdit("add", varName);
          if (!dropPosition) return undefined;
          // #252: putting a node down where you chose, like dragging one, makes the
          // layout Custom where it stands. In Auto, the reload would lay everything
          // out again and the new node would go wherever the layout engine put it.
          if (useModelStore.getState().autoLayout) useModelStore.getState().setAutoLayout(false);
          // Record the drop position before the model loads, so the rebuild finds it
          // already saved and the node is not treated as one we have never placed
          // (#1159). varName is generated above, so we know the key without having to
          // discover what the new node ended up being called.
          await saveDroppedPosition(filePath, varName, dropPosition);
          // The reply's layout was read before the drop position was saved, so it
          // doesn't have the new node: loaded as it is, the node counted as never
          // placed and went wherever the layout put it (in Like show_graph, a
          // column to the right of the graph). Load it with the position (#252).
          const key = usesFlatPositions() ? "flatPositions" : "positions";
          return { ...(data.layout ?? {}), [key]: { ...(data.layout?.[key] ?? {}), [varName]: dropPosition } };
        },
      },
    );
    if (!edit.ok) {
      addNotification("error", `Failed to add node: ${edit.reason}`);
      return false;
    }
    if (centre && dropPosition) centreOnceDrawn(filePath, varName, dropPosition, expected);
    // A model it broke says so instead (#353).
    if (editBroke(edit.reply.model)) return false;
    // #699: say where it is named and sized.
    addNotification("success", `Added ${mechType} "${varName}". ${/Mechanism$/.test(mechType) ? "Name it and set its size" : "Name it"} in the Inspector.`);
    return true;
  } catch (e) {
    addNotification("error", `Failed to add node: ${e}`);
    return false;
  } finally {
    clearStatus();
  }
}

/**
 * Persist a just-dropped node's position (#1159).
 *
 * Merged over what is already saved rather than sent alone: save-layout takes
 * a whole map per view, so posting one entry would drop every other node's
 * position.
 *
 * Written even in auto-layout mode. The position is the user's answer to
 * "where does this go", and discarding it because a view setting happens to be
 * on would lose it silently the moment they switch to custom.
 */
/**
 * The size a new node is expected to be drawn at (#346): the roomy slot with
 * the type and role tags on, otherwise the oval its name needs (#210).
 */
export function expectedNodeSize(varName: string): { width: number; height: number } {
  if (useGraphSettings.getState().showNodeElements) return { width: NODE_WIDTH, height: NODE_HEIGHT };
  return shapedBoxFor(varName, "oval");
}

/** How many frames to wait for a new node to be drawn. */
const DRAW_FRAMES = 60;

/**
 * Once the new node is drawn, put its centre exactly on the point chosen
 * (#346): its outline can make it a little bigger than expected. Moves it by
 * half the difference, in the store and in the saved layout.
 */
function centreOnceDrawn(
  filePath: string,
  varName: string,
  placed: { x: number; y: number },
  expected: { width: number; height: number },
) {
  if (typeof requestAnimationFrame === "undefined" || typeof document === "undefined") return;
  let frames = 0;
  const check = () => {
    const { nodes, setNodes } = useModelStore.getState();
    const node = nodes.find((n) => (n.data as { varName?: string } | undefined)?.varName === varName || n.id === varName);
    const el = node ? document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`) : null;
    if (!node || !el || el.offsetWidth === 0) {
      if (++frames < DRAW_FRAMES) requestAnimationFrame(check);
      return;
    }
    const dx = (expected.width - el.offsetWidth) / 2;
    const dy = (expected.height - el.offsetHeight) / 2;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const at = { x: placed.x + dx, y: placed.y + dy };
    setNodes(nodes.map((n) => (n.id === node.id ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)));
    void saveDroppedPosition(filePath, varName, at);
  };
  requestAnimationFrame(check);
}

async function saveDroppedPosition(
  filePath: string,
  varName: string,
  position: { x: number; y: number },
) {
  // The namespace the store reads (#719): the flat one only when the view is
  // flat AND the model nests something (#48). Keyed by the view setting
  // alone, a drop on a model with no nesting was saved where it's never read.
  const flat = usesFlatPositions();
  const merged = {
    ...useModelStore.getState().lastLayoutPositions,
    [varName]: { x: position.x, y: position.y },
  };
  useModelStore.setState({ lastLayoutPositions: merged });
  try {
    await fetch("/api/model/save-layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        flat
          ? { file_path: filePath, flatPositions: merged }
          : { file_path: filePath, positions: merged },
      ),
    });
  } catch {
    // A lost position is not worth failing the add over — the node still
    // arrives, just where the engine puts it.
  }
}


/**
 * #353: whether the graph edit just loaded broke the model on a line it
 * wrote, in which case its warning says so and "done" would contradict it.
 * A model that already failed elsewhere doesn't count.
 */
export function editBroke(model: { error?: string; errorLine?: number } | undefined): boolean {
  if (!model?.error) return false;
  const { lastGraphEdit, source } = useModelStore.getState();
  return blameGraphEdit(lastGraphEdit, source, model.errorLine) !== null;
}

/** #348: clicking empty canvas (or a non-mechanism) while a function is picked up. */
export const FUNCTION_NEEDS_MECHANISM =
  "A function belongs to a mechanism. Click one of the highlighted mechanisms, or press Esc.";

/**
 * #348: may this mechanism take function `fnType`? Answers PsyNeuLink's own
 * list (the Inspector's function dropdown, `_valid_function_types`). Returns
 * null when it may, or the reason it may not, in plain words.
 */
export function functionRefusal(
  data: { label?: string; varName?: string; function?: { type: string; validTypes?: string[] } | null } | undefined,
  fnType: string,
): string | null {
  const name = data?.label || data?.varName || "This node";
  const fn = data?.function;
  if (!fn) return `${name} has no function to replace.`;
  const valid = fn.validTypes ?? [];
  if (valid.includes(fnType)) return null;
  return `${name} can't use ${fnType}: its function must be one of ${valid.length ? valid.join(", ") : fn.type}.`;
}

/**
 * #348: give a mechanism a new function, the same change as the Inspector's
 * function dropdown (/model/update-function-type), so it is one Undo step.
 */
/** Resolves true only when the function was set and the model still runs (#625). */
export async function setMechanismFunction(
  filePath: string,
  varName: string,
  label: string,
  fnType: string,
  addNotification: (type: any, msg: string) => void,
): Promise<boolean> {
  const edit = await editModel(
    "/api/model/update-function-type",
    { var_name: varName, new_function_class: fnType },
    {
      step: `Changed function of ${varName} to ${fnType}`,
      // #353: if what this wrote doesn't run, the warning names this change.
      beforeLoad: () => useModelStore.getState().noteGraphEdit("function", `${label}'s function to ${fnType}`),
    },
  );
  if (!edit.ok) {
    addNotification("error", `Function change failed: ${edit.reason}`);
    return false;
  }
  if (editBroke(edit.reply.model)) return false;
  addNotification("success", `${label} now uses ${fnType}`);
  return true;
}
