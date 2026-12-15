/**
 * What the Mac app's native menus show (PsyNeuView-MacApp#110): which of the
 * page's commands can run now, which are ticked, their keys as bound in
 * Settings, the recent models and the walkthroughs. The page decides; the app
 * only draws it. Sent to the app as `{ op: "menuState", state }` over the same
 * `pnvSettings` bridge as everything else, whenever it changes and only then.
 *
 * Only inside the Mac app. An app from before this refuses the op, once, and
 * is not asked again; a browser has no bridge, so nothing is kept or sent.
 */

import { hasSettingsBridge } from "./macAppSettings";
import type { MacMenuCommand } from "./macMenuCommands";

export interface MacMenuItemState {
  enabled: boolean;
  /** For an item that ticks on and off. */
  checked?: boolean;
  /** For an item whose words change with the page ("Unlock This Model"). */
  title?: string;
  /** Its key as bound, in the registry's own form: "Mod+Shift+z". */
  keys?: string;
}

/** One row of a list the page supplies; `which` comes back when it is chosen. */
export interface MacMenuEntry {
  which: string;
  title: string;
  /** The rest of what the page's row says: the folder a recent model is in. */
  detail?: string;
  checked?: boolean;
}

export interface MacMenuGroup {
  title: string;
  entries: MacMenuEntry[];
}

export interface MacMenuState {
  /** By command. One that isn't here isn't offered now, and the app hides or greys it. */
  items: Partial<Record<MacMenuCommand, MacMenuItemState>>;
  recent: MacMenuEntry[];
  tutorials: MacMenuGroup[];
  /** Whether the app's own Tutorials menu is shown, as the page's button is (#772). */
  showTutorialsMenu: boolean;
  /** The focus is in a text field: Undo and Redo are the field's own there. */
  textField: boolean;
  /** The open model's file name while it has unsaved changes, else null. */
  unsaved: string | null;
}

const state: MacMenuState = { items: {}, recent: [], tutorials: [], showTutorialsMenu: false, textField: false, unsaved: null };
let modalOpen = false;
let scheduled = false;
let refused = false;
let lastSent = "";

/** Commands that still make sense with a modal dialog open: none of the page's behind it do. */
function offered(): MacMenuState {
  if (!modalOpen) return state;
  const items: MacMenuState["items"] = {};
  for (const [command, item] of Object.entries(state.items)) {
    items[command as MacMenuCommand] = { ...item!, enabled: false };
  }
  return { ...state, items, recent: [], tutorials: [] };
}

/** Whether `command` can run now: a menu drawn a moment ago may be out of date. */
export function macMenuItemEnabled(command: MacMenuCommand): boolean {
  return !modalOpen && !!state.items[command]?.enabled;
}

function send() {
  scheduled = false;
  if (refused || !hasSettingsBridge()) return;
  const now = JSON.stringify(offered());
  if (now === lastSent) return;
  lastSent = now;
  const bridge = (window as any).webkit.messageHandlers.pnvSettings;
  // Never in the page's way: an older app doesn't know the op, and that's fine.
  Promise.resolve()
    .then(() => bridge.postMessage({ op: "menuState", state: JSON.parse(now) }))
    .catch(() => {
      refused = true;
    });
}

/** Send once, after everything this change touches has said so. */
function changed() {
  if (scheduled || refused || !hasSettingsBridge()) return;
  scheduled = true;
  queueMicrotask(send);
}

/** What `command`'s item looks like now; null takes it off the menu. */
export function setMacMenuItem(command: MacMenuCommand, item: MacMenuItemState | null): void {
  if (item) state.items[command] = item;
  else delete state.items[command];
  changed();
}

/** The parts of the state that aren't one command's. */
export function setMacMenuPart(part: Partial<Omit<MacMenuState, "items">>): void {
  Object.assign(state, part);
  changed();
}

/** A modal dialog is open over the page: its commands wait until it closes. */
export function setMacMenuModal(open: boolean): void {
  modalOpen = open;
  changed();
}

/** Test seam only. */
export function resetMacMenuState(): void {
  Object.assign(state, { items: {}, recent: [], tutorials: [], showTutorialsMenu: false, textField: false, unsaved: null });
  modalOpen = scheduled = refused = false;
  lastSent = "";
}
