/**
 * Menu items of the Mac app that run the page's own commands (#729,
 * PsyNeuView-MacApp#121): the native PsyNeuView menu's Restart PsyNeuView
 * and Restart model engine, and the native Help and Tutorials menus'
 * Tutorials and walkthroughs. The app sends a window event, as ⌘, sends
 * `pnv:open-settings`.
 *
 * Delivered like ⌘,: the app also sets `window.__pnvMenuRequests[event]`, so
 * a request made while the page was still starting is picked up when the
 * listener attaches. The page marks each one it handles in
 * `window.__pnvMenuHandles[event]`, and the app's script reads that back: a
 * page from before this doesn't, and the app does the native thing instead
 * (Restart PsyNeuView then restarts directly, as its menu item always did).
 *
 * `restartToUpdate` comes the same way (PsyNeuView-MacApp#130): the update the
 * person chose to install is ready, and the page asks about unsaved changes
 * before the app restarts.
 */

export const MAC_MENU_COMMANDS = {
  restartPsyNeuView: "pnv:restart-psyneuview",
  restartEngine: "pnv:restart-engine",
  openTutorials: "pnv:open-tutorials",
  restartToUpdate: "pnv:restart-to-update",
} as const;

export type MacMenuCommand = (typeof MAC_MENU_COMMANDS)[keyof typeof MAC_MENU_COMMANDS];

type MenuWindow = Window & {
  __pnvMenuRequests?: Record<string, boolean>;
  __pnvMenuHandles?: Record<string, boolean>;
};

/** Run `run` whenever the Mac app's menu sends `event`. Returns the unsubscribe. */
export function onMacMenuCommand(event: MacMenuCommand, run: () => void): () => void {
  const w = window as MenuWindow;
  const handle = () => {
    if (!w.__pnvMenuRequests?.[event]) return;
    w.__pnvMenuRequests[event] = false;
    run();
  };
  window.addEventListener(event, handle);
  (w.__pnvMenuHandles ??= {})[event] = true;
  handle();
  return () => {
    window.removeEventListener(event, handle);
    if (w.__pnvMenuHandles) w.__pnvMenuHandles[event] = false;
  };
}
