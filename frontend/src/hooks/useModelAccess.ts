/** Whether the open model can be edited, from the stores (utils/modelAccess.ts, #599). */

import { useEffect, useMemo } from "react";
import { useEditLockStore } from "@/stores/editLockStore";
import { useModelStore } from "@/stores/modelStore";
import { usePnlSourceStore } from "@/stores/pnlSourceStore";
import { modelAccess, type ModelAccess } from "@/utils/modelAccess";

export function useModelAccess(): ModelAccess {
  const mode = useEditLockStore((s) => s.mode);
  const rule = useEditLockStore((s) => s.rule);
  const status = usePnlSourceStore((s) => s.status);
  return useMemo(() => modelAccess({ mode, rule }, status), [mode, rule, status]);
}

/**
 * Asks the server for both rules, for the open file. Run once, by the
 * toolbar's title area, which is there whenever a model is open: the tags
 * that used to ask are hidden by default (#599), and the code editor's banner
 * and autosave read the same answers.
 */
export function useAskModelAccess(filePath: string): void {
  // The text on disk as last loaded or saved: when it changes, a protection
  // line may have come or gone (#1346), so the rule is asked for again.
  const savedSource = useModelStore((s) => s.savedSource);
  const refreshLock = useEditLockStore((s) => s.refresh);
  const recheckLock = useEditLockStore((s) => s.recheck);
  const refreshSource = usePnlSourceStore((s) => s.refresh);

  useEffect(() => {
    void refreshLock(filePath);
    void refreshSource(filePath);
  }, [filePath, refreshLock, refreshSource]);

  useEffect(() => {
    void recheckLock();
  }, [savedSource, recheckLock]);
}
