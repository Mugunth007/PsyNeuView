/**
 * The one way a page action changes the model's code (#784).
 *
 * The server makes these changes to the file on disk and sends the new text
 * back, which replaces the text in the editor. So code typed and not saved has
 * to be in the file first, or it is lost from both. Deleting a node, drawing a
 * connection, adding a condition or a node each posted to the server on their
 * own, and left that out.
 *
 * Every edit made on the graph, in a menu or in the Inspector goes through
 * `editModel`:
 *
 * 1. Edits run one at a time, in the order they were made.
 * 2. Code that isn't saved has to build. If it doesn't, the edit is refused
 *    with the reason, and nothing is written.
 * 3. That code becomes its own step in History and is written to the file; if
 *    it can't be, the edit is refused and the code stays in the editor.
 * 4. The edit is made and loaded as one step, so one Undo takes back the edit
 *    and leaves what was typed.
 *    Undo pressed before it is loaded waits for it (editQueue.ts).
 * 5. Code typed while the edit was out is kept, on top of the edit.
 *
 * modelEditGuard.test.ts fails when a request that changes the code is sent
 * any other way.
 */

import { recordPendingCodeEdit } from "@/hooks/useUndoRedo";
import { useHistoryStore } from "@/stores/historyStore";
import { useModelStore } from "@/stores/modelStore";
import { inTurn } from "@/utils/editQueue";
import { rebuildGraph } from "@/utils/graphView";
import { recordAction } from "@/utils/history";
import { diffLines } from "@/utils/lineDiff";
import { modelViewOptions } from "@/utils/showGraphLoadRequest";

/** The requests that change the model's code in its file. */
export type ModelEditRoute =
  | "/api/model/structural-change"
  | "/api/model/update-param"
  | "/api/model/update-function-type"
  | "/api/model/update-labels"
  | "/api/model/rename-port"
  | "/api/model/rename-node"
  | "/api/model/add-port"
  | "/api/model/remove-port"
  | "/api/model/convert";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = any;

export interface ModelEditOptions {
  /** What History calls the edit, and what Undo says it takes back. */
  step: string;
  /** Runs just before the reply is loaded; a layout it returns is used instead of the reply's. */
  beforeLoad?: (reply: Reply) => unknown;
  /** The code as it should look while the edit is out, or null to leave it as it is. */
  meanwhile?: (source: string) => string | null;
  /**
   * Asked once it is this edit's turn and typed code is in the file, so the
   * page shows the model the edit will change: why it can no longer be made as
   * it was worked out, or what to add to the request (#770).
   */
  ready?: () => string | Record<string, unknown>;
  /** A newer edit with the same key takes the place of one still waiting its turn. */
  replaces?: string;
}

export type ModelEditResult =
  | { ok: true; reply: Reply }
  /** `replaced`: a newer edit took its place, so there is nothing to say. */
  | { ok: false; reason: string; replaced?: boolean };

const NO_MODEL = "No model is open.";

/**
 * Put code that isn't saved in the file, so an edit is made to what the user
 * sees. Null when the edit can go ahead, else why it can't; the code in the
 * editor is never changed. Exported for an edit made of several requests.
 */
export async function saveTypedCode(): Promise<string | null> {
  for (;;) {
    const { filePath, source, savedSource, lastGoodSource } = useModelStore.getState();
    if (!filePath) return NO_MODEL;
    if (source === savedSource) return null;
    // Usually the live preview has already built it, and there is nothing to wait for.
    if (lastGoodSource === source) break;
    const why = await rebuildGraph();
    if (why) {
      return `The code in the editor isn't saved and can't be built as it stands: ${why.trim().replace(/[.:]$/, "")}. Fix it, then try again.`;
    }
    // Typed while it was being built: that has to build too.
    if (useModelStore.getState().source === source) break;
  }
  recordPendingCodeEdit();
  if (!(await useModelStore.getState().flushBuffer())) {
    return "The code in the editor isn't saved, and it couldn't be saved first. It is still in the editor.";
  }
  return null;
}

/**
 * `edited` with what was typed since: both started from `base`. Lines typed
 * over win; lines the edit added beside them stay.
 */
export function withTypedSince(base: string, typed: string, edited: string): string {
  if (typed === base) return edited;
  const from = base.split("\n");
  const to = typed.split("\n");
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let tail = 0;
  while (tail < from.length - start && tail < to.length - start && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  const end = from.length - tail;
  const before: string[] = [];
  const after: string[] = [];
  let line = 0; // lines of `base` passed so far
  for (const row of diffLines(base, edited)) {
    const typedOver = row.kind === "same" && line >= start && line < end;
    if (row.kind !== "removed" && !typedOver) {
      (line < start || (row.kind === "added" && line === start) ? before : after).push(row.text);
    }
    if (row.kind !== "added") line++;
  }
  return [...before, ...to.slice(start, to.length - tail), ...after].join("\n");
}

/** The edit as a step, also in the pause after an Undo, which is for the app's own rebuild (#391). */
function recordStep(step: string) {
  const history = useHistoryStore.getState();
  const holding = history.isRestoring;
  if (holding) history.setRestoring(false);
  try {
    recordAction(step);
  } finally {
    if (holding) history.setRestoring(true);
  }
}

const newest = new Map<string, number>();
let count = 0;

/** Change the model's code: see the top of this file. `body` is the request, without the file and the view. */
export function editModel(
  route: ModelEditRoute,
  body: Record<string, unknown>,
  options: ModelEditOptions,
): Promise<ModelEditResult> {
  const { filePath } = useModelStore.getState();
  if (!filePath) return Promise.resolve({ ok: false, reason: NO_MODEL });
  const number = ++count;
  if (options.replaces) newest.set(options.replaces, number);
  return inTurn(async (): Promise<ModelEditResult> => {
    if (options.replaces) {
      if (newest.get(options.replaces) !== number) return { ok: false, reason: "", replaced: true };
      newest.delete(options.replaces);
    }
    try {
      return await makeEdit(filePath, route, body, options);
    } catch (e) {
      return { ok: false, reason: (e as Error).message || String(e) };
    }
  });
}

async function makeEdit(
  filePath: string,
  route: ModelEditRoute,
  body: Record<string, unknown>,
  { step, beforeLoad, meanwhile, ready }: ModelEditOptions,
): Promise<ModelEditResult> {
  const another = { ok: false as const, reason: "Another model was opened first." };
  if (useModelStore.getState().filePath !== filePath) return another;
  const refused = await saveTypedCode();
  if (refused) return { ok: false, reason: refused };
  if (useModelStore.getState().filePath !== filePath) return another;
  const added = ready?.();
  if (typeof added === "string") return { ok: false, reason: added };
  // Typed while that code was being saved: the edit is made to what was
  // saved, and the rest is put back on top of it below.
  const base = useModelStore.getState().savedSource ?? useModelStore.getState().source;
  const shown = useModelStore.getState().source === base ? meanwhile?.(base) ?? base : base;
  if (shown !== base) useModelStore.getState().setSource(shown);
  const putBack = () => {
    const now = useModelStore.getState();
    if (shown !== base && now.filePath === filePath) now.setSource(withTypedSince(shown, now.source, base));
  };

  let reply: Reply;
  try {
    const resp = await fetch(route, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The model sent back is in the view shown (#252, #431).
      body: JSON.stringify({ file_path: filePath, ...modelViewOptions(), ...body, ...added }),
    });
    reply = await resp.json().catch(() => null);
    if (!resp.ok || !reply) {
      putBack();
      const detail = reply?.detail;
      const reason = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : `The server gave no answer it could use (${resp.status}).`;
      return { ok: false, reason };
    }
  } catch (e) {
    putBack();
    throw e;
  }

  const store = useModelStore.getState();
  const ownLayout = store.filePath === filePath ? await beforeLoad?.(reply) : undefined;
  // Another model opened meanwhile: this one's file has the edit, and its graph isn't wanted.
  if (useModelStore.getState().filePath !== filePath) return { ok: true, reply };
  const typed = useModelStore.getState().source;
  const typedSince = typed !== shown && typeof reply.source === "string";
  if (typeof reply.source === "string") store.setSource(reply.source);
  if (reply.model) {
    store.loadModelFromServer(reply.model, ownLayout ?? reply.layout, undefined, undefined, undefined, {
      step: typedSince ? "Edited the code" : step,
    });
  }
  recordStep(step);
  if (typedSince) {
    useModelStore.getState().setSource(withTypedSince(shown, typed, reply.source));
    void rebuildGraph();
  }
  return { ok: true, reply };
}

/**
 * Draw the graph again from what the page holds, after an edit was refused:
 * the canvas has already taken the node off, or drawn the arrow. The code
 * isn't read again, so nothing typed can be lost to it.
 */
export function putGraphBack(): void {
  const { nodes, edges, setNodes, setEdges } = useModelStore.getState();
  setNodes([...nodes]);
  setEdges([...edges]);
}
