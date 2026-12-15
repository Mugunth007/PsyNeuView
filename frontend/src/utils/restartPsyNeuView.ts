/**
 * Help ▸ Restart PsyNeuView (#729): restart the server and reload the page,
 * through the Mac app (its Services ▸ Restart; PsyNeuView-MacApp#121).
 *
 * Never loses unsaved edits. With none, it restarts at once. With some:
 *
 * - Versions on (#722): the edits are kept as a version first, the way
 *   closing the window keeps them, and PsyNeuView offers them back when the
 *   model opens again. Then it restarts.
 * - Otherwise it asks: Save, Don't save, or Cancel (RestartPsyNeuViewDialog).
 *
 * A version that can't be kept falls back to asking.
 *
 * Before that, a file being exported is finished, and a diary note that isn't
 * added yet stops the restart and says so (#616).
 *
 * The same question stands before a restart to update the app
 * (utils/restartToUpdate.ts, PsyNeuView-MacApp#130), which always asks.
 */

import { create } from "zustand";
import { useCheckpointsStore } from "@/stores/checkpointsStore";
import { useDiaryStore } from "@/stores/diaryStore";
import { useEditLockStore } from "@/stores/editLockStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { isProtected, usePnlSourceStore } from "@/stores/pnlSourceStore";
import { record } from "./activityLog";
import { createCheckpoint, editorBuilt } from "./checkpoints";
import { installAndRelaunch, runMacAppAction } from "./macAppSettings";
import { settled } from "./pendingWork";
import { requestSave } from "./saveRequest";

export type RestartPlan = "restart" | "keep-version" | "ask";

/** What Restart PsyNeuView does first, given the editor and the Versions setting. */
export function restartPlan(f: { unsaved: boolean; versionsOn: boolean }): RestartPlan {
  if (!f.unsaved) return "restart";
  return f.versionsOn ? "keep-version" : "ask";
}

/** Unsaved edits that are the user's to keep (not a view-only or protected file). */
export function hasUnsavedEdits(): boolean {
  const m = useModelStore.getState();
  if (!m.filePath || m.source === m.savedSource) return false;
  if (useEditLockStore.getState().mode === "viewOnly") return false;
  if (isProtected(usePnlSourceStore.getState().status)) return false;
  return true;
}

/** What the restart is for: the server and this page, or an app update. */
export type RestartPurpose = "restart" | "update";

/** A layout or labels file edited in the editor and not saved yet. */
export function hasUnsavedSidecar(): boolean {
  const m = useModelStore.getState();
  return m.sidecarContent !== null && m.sidecarContent !== m.sidecarSavedContent;
}

/** Anything a restart to update would lose. The server restart keeps its own, narrower question. */
const unsavedFor = (purpose: RestartPurpose) => hasUnsavedEdits() || (purpose === "update" && hasUnsavedSidecar());

interface PromptState {
  open: boolean;
  purpose: RestartPurpose;
  busy: boolean;
  error: string | null;
  show: (purpose?: RestartPurpose) => void;
  hide: () => void;
  set: (patch: Partial<Pick<PromptState, "busy" | "error">>) => void;
}

/** The Save / Don't save / Cancel question. */
export const useRestartPromptStore = create<PromptState>((set) => ({
  open: false,
  purpose: "restart",
  busy: false,
  error: null,
  // A Save under way finishes what it was asked for: its question isn't replaced.
  show: (purpose = "restart") => set((s) => (s.open && s.busy ? s : { open: true, purpose, busy: false, error: null })),
  hide: () => set({ open: false, busy: false, error: null }),
  set: (patch) => set(patch),
}));

/** A diary note typed and not added: say so. True when the restart has to wait for it. */
export function diaryNoteUnsent(): boolean {
  if (!useDiaryStore.getState().noteUnsent) return false;
  useNotificationStore
    .getState()
    .addNotification("warning", "Your diary note isn't added yet. Add it or clear it, then restart.", 10_000);
  return true;
}

/** The save just made is still on its way to the diary: give it this long. */
const DIARY_MS = 2000;

/** Let the diary's last entries arrive before the server stops. */
export const diarySettled = () => settled("diary", DIARY_MS);

async function restartNow(purpose: RestartPurpose = "restart"): Promise<boolean> {
  try {
    if (purpose === "update") await installAndRelaunch();
    else await runMacAppAction("restartPsyNeuView");
    return true;
  } catch (e) {
    useNotificationStore.getState().addNotification("error", `PsyNeuView couldn't restart: ${(e as Error).message}`);
    return false;
  }
}

/** Help ▸ Restart PsyNeuView. */
export async function restartPsyNeuView(): Promise<void> {
  record("menu", "Restart PsyNeuView");
  // Waits first, so nothing typed meanwhile is missed by what follows.
  await settled("export");
  await diarySettled();
  if (diaryNoteUnsent()) return;
  const cp = useCheckpointsStore.getState();
  const plan = restartPlan({ unsaved: hasUnsavedEdits(), versionsOn: cp.enabled && cp.available });
  if (plan === "restart") {
    await restartNow();
    return;
  }
  if (plan === "keep-version") {
    const { filePath, source } = useModelStore.getState();
    try {
      await createCheckpoint(filePath!, source, "closing", { built: editorBuilt() });
      record("model", "Kept the unsaved edits as a version before restarting PsyNeuView");
      await restartNow();
      return;
    } catch {
      // Couldn't keep them: ask instead.
    }
  }
  useRestartPromptStore.getState().show();
}

/** The dialog's answers. */
export async function answerRestartPrompt(answer: "save" | "dont-save" | "cancel"): Promise<void> {
  const prompt = useRestartPromptStore.getState();
  record("menu", `${prompt.purpose === "update" ? "Restart to update" : "Restart PsyNeuView"}: ${answer === "save" ? "Save" : answer === "dont-save" ? "Don't save" : "Cancel"}`);
  if (answer === "cancel") {
    prompt.hide();
    return;
  }
  if (answer === "save") {
    prompt.set({ busy: true, error: null });
    const heard = await requestSave();
    if (!heard || unsavedFor(prompt.purpose)) {
      // Not saved (refused, or changed on disk and the user is deciding): stay.
      prompt.set({ busy: false, error: "Your changes weren't saved, so PsyNeuView didn't restart." });
      return;
    }
  }
  prompt.set({ busy: true });
  await diarySettled();
  const ok = await restartNow(prompt.purpose);
  if (ok) prompt.hide();
  else prompt.set({ busy: false });
}
