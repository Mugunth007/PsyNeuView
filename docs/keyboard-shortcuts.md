# Keyboard shortcuts: the standard set

This page is the standard for PsyNeuView's keyboard shortcuts
([#292](https://github.com/jonhanke-nam/PsyNeuView/issues/292)). Every
shortcut the app has is listed here, with its default key on the Mac and on
Windows and Linux, and the convention it follows.

**New shortcuts are added here first, in the pull request that adds them.**
`frontend/src/shortcuts/keyboardShortcutsDoc.test.ts` reads the table below
and fails when it and the registry (`frontend/src/shortcuts/registry.ts`)
disagree: a shortcut missing from either, a different default key, or a
different area.

In the app, **Help ▸ Keyboard Shortcuts** (also ⌘/ or Ctrl+/, and **?** when
you are not typing) lists the same set, marks any you have changed with the
default beside it, and links to **Settings ▸ Keyboard shortcuts**, where each
one can be changed.

## The rules

- **⌘ on the Mac, Ctrl on Windows and Linux.** Option on the Mac is Alt
  elsewhere. A binding is written once, as `Mod`, and shown the platform's
  way: ⇧⌘Z on a Mac, Ctrl+Shift+Z elsewhere.
- **Conventions, in order:** Apple's Human Interface Guidelines first; where
  Apple has nothing to say, Preview, then Xcode, then Figma.
- **Never take a key the operating system or the browser keeps.** ⌘Q, ⌘Tab
  and ⌘Space belong to macOS. In a browser, ⌘W, ⌘T, ⌘N, ⌘L, ⌘1–⌘9 and ⌘0
  belong to the browser and never reach the page; inside the Mac app they do.
  Where a shortcut's key cannot reach the page in a browser, a second key that
  can is provided (as ⇧1 does for fitting the graph), or it can be changed in
  Settings, which refuses keys that would never arrive.
- **A shortcut with no ⌘ or Ctrl never fires while you are typing** — not in
  a field, not in the code editor. That covers "?" and ⇧1.
- **Defaults are stored per platform** (`mac` and `other`, the
  `platformDefaults` of a registry entry), so a Windows app needs no rework.
  Today every default is the same on both, written with `Mod`.

## The set

Keys are shown the way the app shows them. "Area" is the heading the
shortcut is listed under in Settings and in Help ▸ Keyboard Shortcuts.
The graph's Fit button shows the fit keys in its tooltip; whether it is drawn
as corner brackets or the word "Fit" is a setting (Settings ▸ Appearance ▸
Canvas controls, #289), not a shortcut.

| Action | Id | Mac | Windows and Linux | Area | Convention |
|---|---|---|---|---|---|
| Save model | `model.save` | ⌘S | Ctrl+S | File | Apple HIG: File ▸ Save |
| Undo | `history.undo` | ⌘Z | Ctrl+Z | Edit | Apple HIG: Edit ▸ Undo. Covers the whole model, so it also wins inside the code editor |
| Redo | `history.redo` | ⇧⌘Z | Ctrl+Shift+Z | Edit | Apple HIG: Edit ▸ Redo |
| Stop the run or the assistant | `app.stop` | ⌘. | Ctrl+. | Edit | Apple HIG: ⌘. cancels an operation in progress. Stops a model run in the Run tab ([#681](https://github.com/jonhanke-nam/PsyNeuView/issues/681)), or else, with the experimental AI assistant on, its answer ([#179](https://github.com/jonhanke-nam/PsyNeuView/issues/179)). Works while typing; passes the key on when nothing is running |
| Start or stop voice input | `voice.dictate` | ⇧⌘D | Ctrl+Shift+D | Edit | macOS keeps its own dictation key (the microphone key, or Fn twice), so this is PsyNeuView's: D for dictate ([#617](https://github.com/jonhanke-nam/PsyNeuView/issues/617)). Works while typing, into the box that has focus; passes the key on when voice input is off (Settings ▸ General ▸ Voice input) |
| Show Inspector | `inspector.focus` | ⌘I | Ctrl+I | View | Apple HIG: Show Inspector (Xcode, Pages, Keynote) |
| Show or hide the graph | `layout.toggleGraph` | ⌘1 | Ctrl+1 | View | Xcode: ⌘1–⌘9 show its navigators ([#191](https://github.com/jonhanke-nam/PsyNeuView/issues/191)). A browser keeps it |
| Show or hide the code editor | `layout.toggleCode` | ⌘2 | Ctrl+2 | View | As above |
| Show or hide the Inspector panel | `layout.toggleBottom` | ⌘3 | Ctrl+3 | View | As above |
| Open or fold the Components panel | `layout.togglePalette` | ⌘4 | Ctrl+4 | View | As above. Does what the panel's edge tab does: opens it, or folds it to the icon strip; it never hides it ([#553](https://github.com/jonhanke-nam/PsyNeuView/issues/553)) |
| Fit the graph to the window | `view.fitGraph` | ⌘9 | Ctrl+9 | View | Preview: View ▸ Zoom to Fit ([#289](https://github.com/jonhanke-nam/PsyNeuView/issues/289)). A browser keeps it |
| Fit the graph to the window (second key) | `view.fitGraphShift` | ⇧1 | Shift+1 | View | Figma, Sketch: the key that reaches the page in a browser. Matches the physical 1 key; never while typing |
| Show the graph at actual size (100%) | `view.actualSize` | ⌘0 | Ctrl+0 | View | Preview: View ▸ Actual Size. A browser keeps it; inside the Mac app it reaches the graph, since the window's own Actual Size is ⌥⌘0 (below) |
| Delete the selected nodes | `graph.deleteSelection` | Backspace | Backspace | Graph | Apple HIG: Delete. Never while typing |
| Cancel the current gesture | `gesture.cancel` | Escape | Escape | Graph | Apple HIG: Escape cancels. Passes on to an open menu or dialog when there is nothing to cancel |
| Show keyboard shortcuts | `help.shortcuts` | ⌘/ | Ctrl+/ | Help | Google's apps, Slack, GitHub |
| Show keyboard shortcuts (second key) | `help.shortcutsQuestion` | ? | ? | Help | Gmail, GitHub, Figma. Never while typing |

## The toolbar's menus

The toolbar's menus show a shortcut beside the row it runs, as a Mac menu
does:

- **File ▸ Save**: ⌘S.
- **Edit ▸ Undo**: ⌘Z. **Edit ▸ Redo**: ⇧⌘Z.
- **View ▸ Graph canvas, Code editor, Inspector / tabs, Components panel
  (open)**: ⌘1 to ⌘4.
- **View ▸ Fit the graph**: ⌘9 and ⇧1. **View ▸ Actual size**: ⌘0.

A shortcut changed in Settings shows its new key there too, and in the Mac
app's own menus. New Model… has no shortcut in a browser, which keeps ⌘N for
a new window; in the Mac app it is ⌘N (below).

The menus work like a menu bar. Click a menu to open it; while one is open,
moving the pointer onto another menu's button opens that one. With the
keyboard: on a menu's button, Enter, Space or Down opens the menu on its
first row. Up and Down move between rows. Right opens a submenu, or, on a
row without one, moves to the next menu. Left closes a submenu, or, at the
top level, moves to the previous menu. Escape closes the innermost open
menu or submenu.


## Keys the Mac app's menus keep

These belong to the Mac app's native menus, so they cannot be changed in
Settings. Help ▸ Keyboard Shortcuts lists them,
inside the Mac app, marked "set by macOS". They are declared in
PsyNeuView-MacApp's `Sources/PsyNeuView/Models/MenuShortcuts.swift`; this table
and `MAC_APP_MENU_KEYS` in `frontend/src/shortcuts/reference.ts` follow it.

| Menu item | Key |
|---|---|
| PsyNeuView ▸ Settings… (opens this app's Settings) | ⌘, |
| PsyNeuView ▸ Hide PsyNeuView, Hide Others | ⌘H, ⌥⌘H |
| PsyNeuView ▸ Quit PsyNeuView | ⌘Q |
| PsyNeuView ▸ Restart PsyNeuView | ⌃⌘R |
| File ▸ New Model…, Open from Path…, Save a Copy as… | ⌘N, ⌘O, ⇧⌘S |
| File ▸ New Window | ⇧⌘N |
| File ▸ Close Window | ⌘W |
| Edit ▸ Cut, Copy, Paste, Select All | ⌘X, ⌘C, ⌘V, ⌘A |
| View ▸ Reset Window Zoom | ⌥⌘0 |
| View ▸ Zoom In, Zoom Out (the whole window) | ⌘+ (and ⌘=), ⌘- |
| Development ▸ Start Server | ⌃⌘S |
| Development ▸ Switch Branch…, View Logs | ⌘B, ⌘L |
| Window ▸ Minimize | ⌘M |
| PsyNeuView ▸ Restart Model Engine; everything in Tutorials (in PsyNeuView, in Help, and its own menu when shown) | none |
| Help ▸ Keyboard Shortcuts, View Logs, Report a Problem… | none |

**⌘0 is the graph's.** The window's View ▸ Reset Window Zoom is ⌥⌘0, so inside the
Mac app ⌘0 shows the graph at 100% (#289). (A browser keeps ⌘0 for its own
page zoom.) The Mac app reserves ⌘9 and ⌘0 for the page, and its test keeps
the menu off them.

The app's own keys in the table above can't be changed: they are shown
read-only.

### Native items that run the page's shortcuts

File ▸ Save, Edit ▸ Undo and Redo, and View's panels, Fit the Graph and Actual
Size are the page's own shortcuts (PsyNeuView-MacApp#110). The native menu
shows each one's key as it is bound in Settings. The page gets the key first,
as it always did, so the rules above (never while typing, and so on) are the
page's alone; only Undo and Redo also answer it when the page passes it on,
so ⌘Z undoes typing in a text field.

| Where the focus is | Edit ▸ Undo, and ⌘Z |
|---|---|
| A text field (a name, a search box, a value) | undoes the field's own typing |
| The code editor | PsyNeuView's Undo, which covers the code as well as the graph |
| Anywhere else | PsyNeuView's Undo |

## When there is a Windows app

- **Alt opens the menus**, with an underlined access key in each menu name.
- **F1 opens Help**, as Windows apps do.
- Ctrl takes ⌘'s place throughout, as the "Windows and Linux" column already
  shows.
