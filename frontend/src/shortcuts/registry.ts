/**
 * Every app-level keyboard shortcut, in one place. (#1112)
 *
 * Before this there was no system: undo listened on `window`, save was a
 * CodeMirror keymap, delete was React Flow's own handler, and Escape was six
 * separate listeners. Nothing knew what anything else had claimed, which is how
 * the Mac menu came to bind Cmd+X to "Stop Services" (PsyNeuView-MacApp#123)
 * without anyone noticing it had taken Cut.
 */

import type { Binding } from "./binding";
import { isMac, parseBinding } from "./binding";

/**
 * Where a shortcut is allowed to fire.
 *
 * This is the part that actually needs care. Typing must win almost always —
 * but not quite always, and the exception is deliberate: undo is model-wide
 * here, so it takes over Cmd+Z inside the code editor too. That asymmetry
 * existed before as a comment; now it is a property.
 */
export type Scope =
  /** Never while typing, in any field or editor. */
  | "outsideText"
  /** Also inside the code editor, but not in ordinary inputs. */
  | "codeEditorToo"
  /** Everywhere, including inputs. For Escape and the like. */
  | "always";

/**
 * The areas shortcuts are listed under, in Settings and in Help ▸ Keyboard
 * Shortcuts, in this order (#292). Named after the menus they would sit in.
 */
export const SHORTCUT_GROUPS = ["File", "Edit", "View", "Graph", "Help"] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

/** Which platform's defaults apply: macOS, or everything else (#292). */
export type Platform = "mac" | "other";

export interface Shortcut {
  /** Stable across renames — overrides are stored against this. */
  id: string;
  label: string;
  group: ShortcutGroup;
  /**
   * The default on every platform. `Mod` is Cmd on macOS and Ctrl elsewhere,
   * so most shortcuts need nothing more.
   */
  defaultBinding: string;
  /**
   * A different default on one platform (#292). Stored per platform from the
   * start, so a Windows build that needs another key changes data, not code.
   * Every entry must also be listed in docs/keyboard-shortcuts.md.
   */
  platformDefaults?: Partial<Record<Platform, string>>;
  scope: Scope;
  /**
   * Set at registration; the registry is a description, not a dispatcher.
   *
   * Return `false` to **decline** the key: the shortcut matched, but had
   * nothing to do, so the event should carry on to whatever else is listening.
   * Anything else (including `undefined`) means it was handled and the event is
   * consumed.
   *
   * This exists for keys that are shared rather than owned. Escape is the case:
   * it cancels a pending gesture when there is one, and otherwise has to reach
   * the menu, popover or modal that is open — all of which handle it
   * themselves. Without a way to decline, claiming Escape here silently breaks
   * every one of them (#1263).
   */
  run?: () => boolean | void;
  /** Listed and bound only while the experimental AI assistant is on (#200). */
  needsAssistant?: boolean;
}

let assistantShortcutsShown = false;

/** Whether the AI assistant's shortcuts are listed and bound (#200): only while it is on. */
export function setAssistantShortcutsShown(shown: boolean): void {
  assistantShortcutsShown = shown;
}

export interface ResolvedShortcut extends Shortcut {
  binding: Binding;
}

/**
 * The declared set.
 *
 * Bindings here are defaults. A user override replaces the binding but never
 * the id, so improving a default still reaches anyone who has not customised
 * that particular key.
 */
export const SHORTCUTS: Shortcut[] = [
  {
    id: "model.save",
    label: "Save model",
    group: "File",
    defaultBinding: "Mod+s",
    // The editor is exactly where you press Cmd+S.
    scope: "codeEditorToo",
  },
  {
    id: "history.undo",
    label: "Undo",
    group: "Edit",
    defaultBinding: "Mod+z",
    // Deliberate: PsyNeuView's undo covers source, nodes, edges and layout, so
    // it takes precedence over CodeMirror's text-only undo.
    scope: "codeEditorToo",
  },
  {
    id: "history.redo",
    label: "Redo",
    group: "Edit",
    defaultBinding: "Mod+Shift+z",
    scope: "codeEditorToo",
  },
  {
    id: "graph.deleteSelection",
    label: "Delete the selected nodes",
    group: "Graph",
    defaultBinding: "Backspace",
    // Never while typing — Backspace is Backspace in a text field.
    scope: "outsideText",
  },
  {
    id: "inspector.focus",
    label: "Show Inspector",
    group: "View",
    defaultBinding: "Mod+i",
    // Works from the code editor too — reading source is exactly when you want
    // the Inspector — but not from a rename box, where it would be a surprise.
    scope: "codeEditorToo",
  },
  // #191: one key per panel, in the order they appear across the window. The
  // graph-only default (#189) makes these the quick way to bring a panel back.
  // Hiding the last visible panel is refused, and the shortcut says so, unless
  // Settings allows a blank screen (#215).
  // A browser keeps Cmd+1..9 for its tabs, so there they can be rebound in
  // Settings; inside the Mac app they reach the page.
  {
    id: "layout.toggleGraph",
    label: "Show or hide the graph",
    group: "View",
    defaultBinding: "Mod+1",
    scope: "codeEditorToo",
  },
  {
    id: "layout.toggleCode",
    label: "Show or hide the code editor",
    group: "View",
    defaultBinding: "Mod+2",
    scope: "codeEditorToo",
  },
  {
    id: "layout.toggleBottom",
    label: "Show or hide the Inspector panel",
    group: "View",
    defaultBinding: "Mod+3",
    scope: "codeEditorToo",
  },
  {
    id: "layout.togglePalette",
    label: "Open or fold the Components panel",
    group: "View",
    defaultBinding: "Mod+4",
    scope: "codeEditorToo",
  },
  // #289: recentring the graph, with Preview's keys. A browser keeps Cmd+9 and
  // Cmd+0 for its tabs and page zoom, so Shift+1 (as in Figma and Sketch) also
  // fits; inside the Mac app all three reach the page.
  {
    id: "view.fitGraph",
    label: "Fit the graph to the window",
    group: "View",
    defaultBinding: "Mod+9",
    scope: "codeEditorToo",
  },
  {
    id: "view.fitGraphShift",
    label: "Fit the graph to the window (second key)",
    group: "View",
    defaultBinding: "Shift+1",
    // It types "!": never while typing, in the editor or anywhere else.
    scope: "outsideText",
  },
  {
    id: "view.actualSize",
    label: "Show the graph at actual size (100%)",
    group: "View",
    defaultBinding: "Mod+0",
    scope: "codeEditorToo",
  },
  {
    // One Stop for whatever is running (#681): a model run, or, with the
    // experimental assistant on, its answer (#179). Two shortcuts on one key
    // would conflict, so it is one; the run is stopped first.
    id: "app.stop",
    label: "Stop the run or the assistant",
    // There is no Run menu among the areas (#292); Edit is where Stop sits in
    // most editors' menus beside Undo and Redo.
    group: "Edit",
    defaultBinding: "Mod+.",
    // Stop has to be reachable while typing (a run's inputs, the assistant's
    // text box), so it fires everywhere; it declines when nothing is running.
    scope: "always",
  },
  {
    // #617: press-to-talk from the keyboard. macOS's own dictation key (the
    // microphone key, or Fn twice) is the system's, so this is ours: D for
    // dictate. It fires while typing, since the box being typed in is where
    // the words go, and passes the key on when voice input is off.
    id: "voice.dictate",
    label: "Start or stop voice input",
    group: "Edit",
    defaultBinding: "Mod+Shift+d",
    scope: "always",
  },
  {
    id: "gesture.cancel",
    label: "Cancel the current gesture",
    group: "Graph",
    defaultBinding: "Escape",
    // Escape closes a menu or abandons a gesture wherever you are, including
    // out of a field.
    scope: "always",
  },
  // #292: Help ▸ Keyboard Shortcuts. Cmd+/ is the convention in Google's apps,
  // Slack and GitHub; nothing in the browser or the Mac app's menu takes it,
  // and the code editor binds no comment toggle. A typed "?" also opens it,
  // but only away from typing.
  {
    id: "help.shortcuts",
    label: "Show keyboard shortcuts",
    group: "Help",
    defaultBinding: "Mod+/",
    scope: "always",
  },
  {
    id: "help.shortcutsQuestion",
    label: "Show keyboard shortcuts (second key)",
    group: "Help",
    defaultBinding: "?",
    // It types "?": never while typing, in the editor or anywhere else.
    scope: "outsideText",
  },
];

/** This platform, for choosing defaults. */
export function currentPlatform(): Platform {
  return isMac() ? "mac" : "other";
}

/** A shortcut's default on `platform`: its own entry for it, or the shared one. */
export function defaultBindingFor(shortcut: Shortcut, platform: Platform = currentPlatform()): string {
  return shortcut.platformDefaults?.[platform] ?? shortcut.defaultBinding;
}

/** Parse the declared set, applying any user overrides. */
export function resolveShortcuts(
  overrides: Record<string, string> = {},
  shortcuts: Shortcut[] = SHORTCUTS,
  platform: Platform = currentPlatform()
): { resolved: ResolvedShortcut[]; errors: string[] } {
  const resolved: ResolvedShortcut[] = [];
  const errors: string[] = [];
  for (const shortcut of shortcuts) {
    if (shortcut.needsAssistant && !assistantShortcutsShown) continue;
    const fallbackSpec = defaultBindingFor(shortcut, platform);
    const spec = overrides[shortcut.id] ?? fallbackSpec;
    const parsed = parseBinding(spec);
    if (!parsed.ok) {
      // A bad override must not take the shortcut down with it: fall back to
      // the default and say so, rather than leaving the action unreachable.
      errors.push(`${shortcut.id}: ${parsed.reason}`);
      const fallback = parseBinding(fallbackSpec);
      if (fallback.ok) resolved.push({ ...shortcut, binding: fallback.binding });
      continue;
    }
    resolved.push({ ...shortcut, binding: parsed.binding });
  }
  return { resolved, errors };
}

/**
 * Bindings claimed by more than one shortcut.
 *
 * Returned rather than thrown: the rebinding UI needs to report a conflict at
 * the moment of capture, and startup needs to not explode over a stored
 * override that has since collided with a new default.
 */
export function findConflicts(resolved: ResolvedShortcut[]): string[] {
  const seen = new Map<string, string>();
  const conflicts: string[] = [];
  for (const shortcut of resolved) {
    const key = JSON.stringify(shortcut.binding);
    const owner = seen.get(key);
    if (owner && owner !== shortcut.id) {
      conflicts.push(`${shortcut.id} and ${owner} both want ${shortcut.defaultBinding}`);
      continue;
    }
    seen.set(key, shortcut.id);
  }
  return conflicts;
}
