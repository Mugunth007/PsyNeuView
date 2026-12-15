/**
 * What the last Check for Updates found (#739, PsyNeuView-MacApp#120), for
 * the update notice and Settings ▸ General ▸ Updates ▸ Check now.
 *
 * The Mac app sends each result as a window event (`pnv:app-update-check`):
 * "checking" first, then "upToDate", "found" or "error". "You're up to date"
 * goes away by itself after a while; the others stay until OK (or Restart).
 * A check the app never answers stops saying "Checking…" after a minute and
 * says so, so the notice never spins forever.
 */

import { create } from "zustand";
import { runMacAppAction, type UpdateCheckResult } from "@/utils/macAppSettings";
import { CHECK_TIMEOUT_MS, UP_TO_DATE_SHOWN_MS, NO_ANSWER_MESSAGE } from "@/utils/appUpdateNotice";

interface AppUpdateCheckState {
  result: UpdateCheckResult | null;
  receive: (r: UpdateCheckResult) => void;
  clear: () => void;
}

let timer: ReturnType<typeof setTimeout> | null = null;
const stopTimer = () => {
  if (timer) clearTimeout(timer);
  timer = null;
};

export const useAppUpdateCheckStore = create<AppUpdateCheckState>((set) => ({
  result: null,
  receive: (result) => {
    stopTimer();
    set({ result });
    if (result.state === "checking") {
      timer = setTimeout(() => {
        timer = null;
        set({ result: { state: "error", running: result.running, message: NO_ANSWER_MESSAGE } });
      }, CHECK_TIMEOUT_MS);
    } else if (result.state === "upToDate") {
      timer = setTimeout(() => {
        timer = null;
        set({ result: null });
      }, UP_TO_DATE_SHOWN_MS);
    }
  },
  clear: () => {
    stopTimer();
    set({ result: null });
  },
}));

/**
 * PsyNeuView ▸ Check for Updates… and Settings ▸ Updates ▸ Check now. The app
 * answers with "Checking…" and then the result; when it refuses ("GitHub is
 * turned off"), its reason shows in the same place.
 */
export async function checkForAppUpdatesNow(): Promise<void> {
  try {
    await runMacAppAction("checkNow");
  } catch (e) {
    useAppUpdateCheckStore.getState().receive({ state: "error", message: String((e as Error)?.message ?? e) });
  }
}
