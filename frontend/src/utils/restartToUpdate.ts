/**
 * Installing an app update from the page (PsyNeuView-MacApp#130): Install and
 * restart, Restart to update, Cancel and Try again, the same from the notice,
 * Settings and the PsyNeuView menu.
 *
 * Restart to update asks about unsaved edits first: Save, Don't save, or
 * Cancel. Always, even with Versions on: the restart can come minutes after
 * the click, in the middle of other work. For the same reason it lets an
 * export finish first, its save panel included, and waits for a diary note
 * that isn't added yet.
 */

import { useAppUpdateProgressStore } from "@/stores/appUpdateProgressStore";
import { useDiaryStore } from "@/stores/diaryStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { cancelUpdateRestart, dismissUpdateFailure, installAndRelaunch, installMacAppUpdate, retryUpdate } from "./macAppSettings";
import type { UpdateStep } from "./appUpdateNotice";
import { useModelStore } from "@/stores/modelStore";
import { settled, underWay } from "./pendingWork";
import { diaryNoteUnsent, diarySettled, hasUnsavedEdits, hasUnsavedSidecar, useRestartPromptStore } from "./restartPsyNeuView";

const say = (what: string) => (e: unknown) =>
  useNotificationStore.getState().addNotification("error", `${what}: ${(e as Error)?.message ?? e}`);

/** How long a layout or labels file may take to save itself (it does so 0.8 s after the last key). */
const SIDECAR_SAVE_MS = 3000;

/** Wait for a layout or labels file being edited to save itself. */
function sidecarSaved(): Promise<void> {
  if (!hasUnsavedSidecar()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      stop();
      clearTimeout(timer);
      resolve();
    };
    const stop = useModelStore.subscribe(() => {
      if (!hasUnsavedSidecar()) finish();
    });
    const timer = setTimeout(finish, SIDECAR_SAVE_MS);
  });
}

let waiting = false;

/** Restart to update: at once with nothing unsaved, otherwise ask first. */
export async function restartToUpdate(): Promise<void> {
  // A second click while the first waits for an export is the same request.
  if (waiting) return;
  waiting = true;
  try {
    // Everything that takes time comes first, so nothing typed meanwhile is
    // missed by the checks below.
    do {
      await settled("export");
      await sidecarSaved();
      await diarySettled();
    } while (underWay("export"));
  } finally {
    waiting = false;
  }
  if (diaryNoteUnsent()) return;
  if (hasUnsavedEdits() || hasUnsavedSidecar()) {
    useRestartPromptStore.getState().show("update");
    return;
  }
  await installAndRelaunch().catch(say("Couldn't restart"));
}

/**
 * Install and restart. The app downloads the update if it isn't here yet and
 * answers with its progress. An app from before #130 doesn't, so the page
 * says what that app will do.
 */
export async function installUpdate(version: string | undefined, autoInstall: boolean): Promise<void> {
  const store = useAppUpdateProgressStore.getState();
  // With automatic install on, the older app is downloading what it found;
  // with it off, its own window opens.
  if (!store.progress && autoInstall && version) store.setOlderAppAsked(version);
  await installMacAppUpdate().catch((e) => {
    store.setOlderAppAsked(null);
    say("Couldn't start the update")(e);
  });
}

/** Do what a button or menu item offers. */
export function runUpdateStep(step: UpdateStep, version: string | undefined, autoInstall: boolean): void {
  switch (step) {
    case "restart":
      void restartToUpdate();
      break;
    case "install":
    case "restartWhenReady":
      void installUpdate(version, autoInstall);
      break;
    case "cancelRestart":
      cancelUpdateRestart().catch(say("Couldn't cancel"));
      break;
    case "retry":
      retryUpdate().catch(say("Couldn't try again"));
      break;
    case "dismiss":
      dismissUpdateFailure().catch(() => {});
      break;
  }
}

/** Tell the Mac app, for its other windows, whether a restart would lose edits. */
export function reportUnsavedWork(): () => void {
  const w = window as Window & { __pnvHasUnsavedWork?: () => boolean };
  w.__pnvHasUnsavedWork = () =>
    hasUnsavedEdits() || hasUnsavedSidecar() || useDiaryStore.getState().noteUnsent || underWay("export");
  return () => {
    delete w.__pnvHasUnsavedWork;
  };
}
