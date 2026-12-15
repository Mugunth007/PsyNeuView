/**
 * Settings ▸ Appearance ▸ Toolbar ▸ Show tags beside the model name (#599).
 *
 * The toolbar says which model is open in two quiet lines, and the model card
 * (a click on the name) has the rest. Off, the default, that is all: the
 * file's format, where its PsyNeuLink comes from and the normal autosave
 * states are information, not alerts. On, they are tags beside the name, as
 * they were before.
 *
 * Whatever this says, what needs attention is on the bar: unsaved changes,
 * "read only" in the title's second line (or its tag), autosave that isn't
 * saving, and editing your own PsyNeuLink checkout.
 *
 * Remembered per browser; inside the Mac app the app keeps `psyneuview.`
 * keys. Storage can be blocked, so every access is wrapped.
 */
import { create } from "zustand";
import { recordSettingChanged } from "@/utils/activityLog";

export const MODEL_TAGS_KEY = "psyneuview.toolbar.modelTags";

export function loadModelTags(): boolean {
  try {
    return localStorage.getItem(MODEL_TAGS_KEY) === "shown";
  } catch {
    return false;
  }
}

interface State {
  /** The tags are shown beside the model's name. */
  shown: boolean;
  setShown: (shown: boolean) => void;
}

export const useModelTagsStore = create<State>((set) => ({
  shown: loadModelTags(),
  setShown: (shown) => {
    try {
      localStorage.setItem(MODEL_TAGS_KEY, shown ? "shown" : "hidden");
    } catch {
      // Storage blocked: kept for this session only.
    }
    recordSettingChanged("model-tags", shown ? "shown" : "hidden");
    set({ shown });
  },
}));
