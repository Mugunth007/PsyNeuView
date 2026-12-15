/** Whether the open model can be edited, from the stores (utils/modelAccess.ts, #599). */

import { useCallback, useEffect, useMemo } from "react";
import { useEditLockStore } from "@/stores/editLockStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { usePnlSourceStore } from "@/stores/pnlSourceStore";
import { modelAccess, type ModelAccess } from "@/utils/modelAccess";

export function useModelAccess(): ModelAccess {
  const mode = useEditLockStore((s) => s.mode);
  const rule = useEditLockStore((s) => s.rule);
  const status = usePnlSourceStore((s) => s.status);
  return useMemo(() => modelAccess({ mode, rule }, status), [mode, rule, status]);
}

/**
 * What lets you edit a read-only model, for the model card and the code
 * editor's box (#767). Each says so if it didn't work.
 */
export function useAllowEditing() {
  const setMode = useEditLockStore((s) => s.setMode);
  const setProtected = usePnlSourceStore((s) => s.setProtected);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const unlock = useCallback(async () => {
    if (!(await setMode("editable"))) addNotification("error", "Couldn't unlock this model.");
  }, [setMode, addNotification]);
  const allowCheckoutEdits = useCallback(
    async (allow: boolean) => {
      if (!(await setProtected(!allow))) {
        addNotification("error", "Couldn't change whether your PsyNeuLink checkout can be edited.");
      }
    },
    [setProtected, addNotification],
  );
  return { unlock, allowCheckoutEdits };
}

/** How long after a rule went unanswered to ask again: then twice as long each time, up to the most. */
const ASK_AGAIN_MS = 1000;
const ASK_AGAIN_MOST_MS = 30_000;

/**
 * Asks the server for both rules, for the open file. Run once, by the
 * toolbar's title area, which is there whenever a model is open: the tags
 * that used to ask are hidden by default (#599), and the code editor's banner
 * and autosave read the same answers. A request that failed is made again
 * (#767): one lost answer used to leave the card on "Checking…" for good.
 */
export function useAskModelAccess(filePath: string): void {
  // The text on disk as last loaded or saved: when it changes, a protection
  // line may have come or gone (#1346), so the rule is asked for again.
  const savedSource = useModelStore((s) => s.savedSource);
  const refreshLock = useEditLockStore((s) => s.refresh);
  const recheckLock = useEditLockStore((s) => s.recheck);
  const refreshSource = usePnlSourceStore((s) => s.refresh);
  const recheckSource = usePnlSourceStore((s) => s.recheck);

  useEffect(() => {
    void refreshLock(filePath);
    void refreshSource(filePath);
  }, [filePath, refreshLock, refreshSource]);

  useEffect(() => {
    void recheckLock();
  }, [savedSource, recheckLock]);

  const known = useModelAccess().known;
  useEffect(() => {
    if (known || !filePath) return;
    let wait = ASK_AGAIN_MS;
    let timer = setTimeout(function again() {
      if (useEditLockStore.getState().mode === null) void recheckLock();
      if (usePnlSourceStore.getState().status === null) void recheckSource();
      wait = Math.min(wait * 2, ASK_AGAIN_MOST_MS);
      timer = setTimeout(again, wait);
    }, wait);
    return () => clearTimeout(timer);
  }, [known, filePath, recheckLock, recheckSource]);
}
