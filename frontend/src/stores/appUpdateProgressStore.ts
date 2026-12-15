/**
 * Where an app update's download is (PsyNeuView-MacApp#130), for the update
 * notice, Settings ▸ General ▸ Updates and the PsyNeuView menu, which all show
 * and offer the same thing.
 *
 * The Mac app says: in its settings snapshot when the page loads, and as a
 * window event (`pnv:app-update-progress`) while a download moves. `null`
 * means an app from before #130, which says nothing while it downloads: a
 * click on Install and restart then gets the page's own words
 * (`olderAppAsked`), because that app drops a click made during a download.
 */

import { create } from "zustand";
import { getMacAppSettings, hasSettingsBridge, onMacAppSettingsChanged, onUpdateProgress, type UpdateProgress } from "@/utils/macAppSettings";

interface AppUpdateProgressState {
  progress: UpdateProgress | null;
  /** Install and restart was clicked in an app from before #130, for this version. */
  olderAppAsked: string | null;
  receive: (p: UpdateProgress | null) => void;
  setOlderAppAsked: (version: string | null) => void;
}

export const useAppUpdateProgressStore = create<AppUpdateProgressState>((set) => ({
  progress: null,
  olderAppAsked: null,
  // An app that says its progress isn't an older one, whatever was assumed
  // before it answered.
  receive: (progress) => set(progress ? { progress, olderAppAsked: null } : { progress }),
  setOlderAppAsked: (olderAppAsked) => set({ olderAppAsked }),
}));

/** Keep the store in step with the app. Returns the unsubscribe. */
export function followAppUpdateProgress(): () => void {
  if (!hasSettingsBridge()) return () => {};
  let live = true;
  let heard = false;
  const receive = (p: UpdateProgress | null) => useAppUpdateProgressStore.getState().receive(p);
  const stop = onUpdateProgress((p) => {
    heard = true;
    receive(p);
  });
  const stopSettings = onMacAppSettingsChanged((s) => {
    heard = true;
    receive(s.updateProgress ?? null);
  });
  getMacAppSettings()
    // An event that came first is newer than this answer.
    .then((s) => live && !heard && receive(s.updateProgress ?? null))
    .catch(() => {});
  return () => {
    live = false;
    stop();
    stopSettings();
  };
}
