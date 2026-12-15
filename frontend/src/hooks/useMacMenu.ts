/**
 * The page's half of one native Mac menu item (PsyNeuView-MacApp#110): the
 * command it runs, and what it looks like. Used beside the page's own menu
 * row, with the same state and the same function, so the two can't disagree.
 */

import { useEffect, useRef } from "react";

import { useResolvedShortcuts } from "@/shortcuts/useAppShortcuts";
import { formatBinding } from "@/shortcuts/binding";
import { hasSettingsBridge } from "@/utils/macAppSettings";
import { onOpenDialogsChanged } from "@/components/common/dialog/dialogFocus";
import { record } from "@/utils/activityLog";
import { MAC_MENU_COMMANDS, onMacMenuCommand, type MacMenuCommand } from "@/utils/macMenuCommands";
import { macMenuItemEnabled, setMacMenuItem, setMacMenuModal, setMacMenuPart, type MacMenuItemState } from "@/utils/macMenuState";

/** `item` null: not offered now (the page's own row isn't shown either). */
export function useMacMenuCommand(
  command: MacMenuCommand,
  item: MacMenuItemState | null,
  run: (which?: string) => unknown,
): void {
  const latest = useRef(run);
  latest.current = run;
  // Before the listener below, which may find a request already waiting.
  const key = JSON.stringify(item);
  useEffect(() => setMacMenuItem(command, JSON.parse(key) as MacMenuItemState | null), [command, key]);
  useEffect(() => () => setMacMenuItem(command, null), [command]);
  useEffect(
    () =>
      onMacMenuCommand(command, (which) => {
        if (!macMenuItemEnabled(command)) return;
        record("menu", `Mac app menu: ${command.replace("pnv:menu-", "").replace(/-/g, " ")}`);
        latest.current(which);
      }),
    [command],
  );
}

/** A shortcut's key as bound now, for the app to show beside the item. */
export function useMacMenuKeys(): (id: string) => string | undefined {
  const resolved = useResolvedShortcuts();
  return (id) => {
    const s = resolved.find((r) => r.id === id);
    return s ? formatBinding(s.binding) : undefined;
  };
}

/** Input types that hold no text to undo: Undo there is the model's, as beside them. */
const NOT_TEXT = /^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/;

/**
 * Whether `el` is a field whose text has its own undo. The code editor isn't
 * one: PsyNeuView's Undo covers the code too, and the key does the same there
 * (shortcuts/registry.ts, history.undo).
 */
export function hasItsOwnUndo(el: Element | null): boolean {
  if (!el || el.closest(".cm-editor")) return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") return !NOT_TEXT.test((el as HTMLInputElement).type);
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * Native Edit ▸ Undo and Redo. In a text field the page declines, and the app
 * has the field undo its own typing; anywhere else they run the page's.
 */
export function useMacUndoCommands(undo: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void }): void {
  const keys = useMacMenuKeys();
  const latest = useRef(undo);
  latest.current = undo;
  const undoKeys = keys("history.undo");
  const redoKeys = keys("history.redo");
  useEffect(
    () => setMacMenuItem(MAC_MENU_COMMANDS.undo, { enabled: undo.canUndo, keys: undoKeys }),
    [undo.canUndo, undoKeys],
  );
  useEffect(
    () => setMacMenuItem(MAC_MENU_COMMANDS.redo, { enabled: undo.canRedo, keys: redoKeys }),
    [undo.canRedo, redoKeys],
  );
  useEffect(() => {
    const step = (command: MacMenuCommand, run: () => void) =>
      onMacMenuCommand(command, () => {
        if (hasItsOwnUndo(document.activeElement)) return false;
        if (macMenuItemEnabled(command)) run();
      });
    const offs = [
      step(MAC_MENU_COMMANDS.undo, () => latest.current.undo()),
      step(MAC_MENU_COMMANDS.redo, () => latest.current.redo()),
    ];
    return () => offs.forEach((off) => off());
  }, []);
}

/**
 * The web view has one list of typing to undo for the whole page. A text
 * field with nothing left of its own would go on to the code editor's, and
 * could bring back another model's code there, so an undo that reaches the
 * code while the focus is elsewhere is stopped.
 */
function keepUndoOutOfTheCode(e: InputEvent): void {
  if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
  const editor = (e.target as Element | null)?.closest?.(".cm-editor");
  if (!editor || editor.contains(document.activeElement)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

/** The parts every menu shares: where the focus is, and whether a dialog is in the way. */
export function useMacMenuSurroundings(unsaved: string | null): void {
  useEffect(() => setMacMenuPart({ unsaved }), [unsaved]);
  useEffect(() => {
    if (!hasSettingsBridge()) return;
    window.addEventListener("beforeinput", keepUndoOutOfTheCode, true);
    return () => window.removeEventListener("beforeinput", keepUndoOutOfTheCode, true);
  }, []);
  useEffect(() => {
    const look = () => setMacMenuPart({ textField: hasItsOwnUndo(document.activeElement) });
    // focusout comes before the new element has the focus; look once it has.
    const lookSoon = () => queueMicrotask(look);
    document.addEventListener("focusin", look);
    document.addEventListener("focusout", lookSoon);
    look();
    const off = onOpenDialogsChanged((modal) => setMacMenuModal(modal));
    return () => {
      document.removeEventListener("focusin", look);
      document.removeEventListener("focusout", lookSoon);
      off();
    };
  }, []);
}
