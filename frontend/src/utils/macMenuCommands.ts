/**
 * Menu items of the Mac app that run the page's own commands (#729,
 * PsyNeuView-MacApp#121, #110): the native PsyNeuView, File, Edit, View,
 * Tutorials and Help menus. The app sends a window event, as ⌘, sends
 * `pnv:open-settings`.
 *
 * Delivered like ⌘,: the app also sets `window.__pnvMenuRequests[event]`, so
 * a request made while the page was still starting is picked up when the
 * listener attaches. The flag is `true`, or, for an item that stands for one
 * of a list (a recent model, a walkthrough, a layout), the string saying which.
 * The page marks each one it handles in `window.__pnvMenuHandles[event]`, and
 * the app's script reads that back: a page from before this doesn't, and the
 * app does the native thing instead (Restart PsyNeuView then restarts
 * directly, as its menu item always did). A command that wants the native
 * thing this once says so in `window.__pnvMenuDeclined[event]`: Undo, while
 * the focus is in a text field.
 *
 * What each item looks like (greyed out, ticked, its key) goes the other way,
 * in utils/macMenuState.ts.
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
  // File (PsyNeuView-MacApp#110)
  newModel: "pnv:menu-new-model",
  openFromPath: "pnv:menu-open-from-path",
  openCatalogs: "pnv:menu-open-catalogs",
  openRecent: "pnv:menu-open-recent",
  importModel: "pnv:menu-import-model",
  importMdf: "pnv:menu-import-mdf",
  importGithub: "pnv:menu-import-github",
  developerTests: "pnv:menu-developer-tests",
  save: "pnv:menu-save",
  saveCopy: "pnv:menu-save-copy",
  saveVersion: "pnv:menu-save-version",
  versions: "pnv:menu-versions",
  diaryStart: "pnv:menu-diary-start",
  diaryStop: "pnv:menu-diary-stop",
  diary: "pnv:menu-diary",
  resetModel: "pnv:menu-reset-model",
  lockModel: "pnv:menu-lock-model",
  pauseWatching: "pnv:menu-pause-watching",
  // Edit
  undo: "pnv:menu-undo",
  redo: "pnv:menu-redo",
  history: "pnv:menu-history",
  addComponent: "pnv:menu-add-component",
  // View
  toggleGraph: "pnv:menu-toggle-graph",
  toggleCode: "pnv:menu-toggle-code",
  toggleBottom: "pnv:menu-toggle-bottom",
  togglePalette: "pnv:menu-toggle-palette",
  applyLayout: "pnv:menu-apply-layout",
  resetPanels: "pnv:menu-reset-panels",
  fitGraph: "pnv:menu-fit-graph",
  actualSize: "pnv:menu-actual-size",
  tidyIoRows: "pnv:menu-tidy-io-rows",
  diagnostics: "pnv:menu-diagnostics",
  // Tutorials
  startWalkthrough: "pnv:menu-start-walkthrough",
  stopWalkthrough: "pnv:menu-stop-walkthrough",
} as const;

export type MacMenuCommand = (typeof MAC_MENU_COMMANDS)[keyof typeof MAC_MENU_COMMANDS];

type MenuWindow = Window & {
  __pnvMenuRequests?: Record<string, boolean | string>;
  __pnvMenuHandles?: Record<string, boolean>;
  __pnvMenuDeclined?: Record<string, boolean>;
};

/**
 * Run `run` whenever the Mac app's menu sends `event`, with which one of a
 * list it was for, if it was. `run` returns false to have the app do the
 * native thing instead. Returns the unsubscribe.
 */
export function onMacMenuCommand(event: MacMenuCommand, run: (which?: string) => unknown): () => void {
  const w = window as MenuWindow;
  const handle = () => {
    const request = w.__pnvMenuRequests?.[event];
    if (!request) return;
    w.__pnvMenuRequests![event] = false;
    const declined = run(typeof request === "string" ? request : undefined) === false;
    (w.__pnvMenuDeclined ??= {})[event] = declined;
  };
  window.addEventListener(event, handle);
  (w.__pnvMenuHandles ??= {})[event] = true;
  handle();
  return () => {
    window.removeEventListener(event, handle);
    if (w.__pnvMenuHandles) w.__pnvMenuHandles[event] = false;
  };
}
