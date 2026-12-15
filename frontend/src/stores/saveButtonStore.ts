/**
 * Settings ▸ Appearance ▸ Toolbar ▸ Show Save button (#722, #772).
 *
 * Off by default: the toolbar has no Save button, and hidden it takes no room.
 * File ▸ Save, ⌘S and the unsaved ● beside the model name are there in every
 * case, so hiding the button never hides unsaved changes.
 *
 * Until #772 this was Automatic (hidden while autosave is on), Always or
 * Never, and the stored words are still those: someone who chose Always keeps
 * the button, and everything else is off.
 *
 * Remembered per browser; inside the Mac app the app keeps `psyneuview.`
 * keys. Storage can be blocked, so every access is wrapped.
 */
import { create } from "zustand";
import { recordSettingChanged } from "@/utils/activityLog";

export const SAVE_BUTTON_KEY = "psyneuview.toolbar.saveButton";

export function loadSaveButton(): boolean {
  try {
    return localStorage.getItem(SAVE_BUTTON_KEY) === "always";
  } catch {
    return false;
  }
}

interface State {
  /** The toolbar has the Save button. */
  shown: boolean;
  setShown: (shown: boolean) => void;
}

export const useSaveButtonStore = create<State>((set) => ({
  shown: loadSaveButton(),
  setShown: (shown) => {
    const stored = shown ? "always" : "never";
    try {
      localStorage.setItem(SAVE_BUTTON_KEY, stored);
    } catch {
      // Storage blocked: kept for this session only.
    }
    recordSettingChanged("save-button", stored);
    set({ shown });
  },
}));
