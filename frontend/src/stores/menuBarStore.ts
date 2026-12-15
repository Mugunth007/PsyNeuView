/**
 * Which menu of the toolbar's menu bar is open (#712).
 *
 * The toolbar reads like an app's menu bar: PsyNeuView ▾ (the app menu, #729)
 * · ⚙ · File ▾ · Edit ▾ · View ▾ · Tutorials ▾ (hidden unless Settings shows it, #772), and Help ▾ at the
 * right-hand end. At most one of them is open at a time, so their open state lives here rather than in each menu: a click
 * opens one; while one is open, hovering another's button opens that one
 * instead; the left and right arrow keys move along the bar.
 *
 * Also here: whether the History panel (Edit ▸ History…) and the model's
 * diagnostics bar (View ▸ Model diagnostics) are open, since a menu item and
 * the thing it opens now live in different components.
 */
import { create } from "zustand";

/** The menus of the bar, left to right; Tutorials only while its button is shown (#772). */
export const MENU_BAR_ORDER = ["app", "file", "edit", "view", "tutorials", "help"] as const;
export type MenuBarId = (typeof MENU_BAR_ORDER)[number];

/** The menu `step` places along the bar from `id`, wrapping at either end. */
export function neighbourMenu(id: MenuBarId, step: 1 | -1): MenuBarId {
  const i = MENU_BAR_ORDER.indexOf(id);
  const n = MENU_BAR_ORDER.length;
  return MENU_BAR_ORDER[(i + step + n) % n];
}

interface MenuBarState {
  /** The open menu, or null when none is. */
  open: MenuBarId | null;
  /** The submenu the open menu starts with, when it was opened for one (#772). */
  startSubmenu: string | null;
  /** Open `id`, closing whichever was open; null closes the bar. `submenu` opens with it. */
  setOpen: (id: MenuBarId | null, submenu?: string) => void;
  /** Close `id` if it is the open one (a late close never shuts the next menu). */
  close: (id: MenuBarId) => void;
  /** The History panel, opened from Edit ▸ History… */
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  /** The model's diagnostics bar, opened (unfolded) or folded. */
  diagnosticsOpen: boolean;
  setDiagnosticsOpen: (open: boolean) => void;
}

export const useMenuBarStore = create<MenuBarState>((set, get) => ({
  open: null,
  startSubmenu: null,
  setOpen: (id, submenu) => set({ open: id, startSubmenu: submenu ?? null }),
  close: (id) => {
    if (get().open === id) set({ open: null, startSubmenu: null });
  },
  historyOpen: false,
  setHistoryOpen: (historyOpen) => set({ historyOpen }),
  diagnosticsOpen: false,
  setDiagnosticsOpen: (diagnosticsOpen) => set({ diagnosticsOpen }),
}));
