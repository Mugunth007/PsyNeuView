# Dialog inventory

Every dialog, panel and pop-up menu in PsyNeuView closes the same ways
([#1289](https://github.com/jonhanke-nam/PsyNeuView/issues/1289); the first
case was Settings, [#1288](https://github.com/jonhanke-nam/PsyNeuView/issues/1288)):

1. **A × that is always visible**, in the fixed header (`DialogHeader`),
   never inside the scrolling content, so it cannot scroll out of view.
2. **Escape**, which closes the innermost open thing: a menu inside a dialog
   closes first, then the dialog. `useDismiss` keeps the stack; no overlay
   handles Escape on its own. Where Escape already means something — the
   shortcut recorder in Settings, cancelling a canvas gesture — that handler
   runs first and stops the event, and the dialog stays open.
3. **A click outside**, where that was already the behaviour.

Both pieces live in `frontend/src/components/common/dialog/`. A new dialog
uses them and is added to the table below;
`frontend/src/dialogInventory.test.ts` fails when a component draws an
overlay (a fixed layer, a `role="dialog"`/`menu`/`listbox`, an absolutely
positioned box with a shadow and a z-index) that is listed in neither table,
when a listed dialog or menu does not use the shared pieces or still handles
Escape itself, or when a listed test id is not in its file. The end-to-end
sweep (`frontend/e2e/dialog-sweep.spec.ts`) opens each one, checks the × is
in view and that Escape closes it and nothing else.

**Kinds.** A *dialog* has the shared header with the ×. A *menu* is a pop-up
anchored to the button that opens it: that button toggles it, Escape and a
click outside close it, and there is no × (a × inside a menu would be odd;
the button is in view by construction). A *notice* has the shared × and takes
no Escape: it asks nothing, and it must never take the key from whatever
dialog is open. Two do close on Escape as well as on their ×, through
`useDismiss`, so a dialog opened after them still gets Escape first: the code
editor's read-only box (#767), which answers the key just pressed, and the
failed-open strip (#401). The strip is one in the layout rather than a layer
on top, so nothing on the graph is hidden under it; the guard test lets a
notice be either.

**Size of the ×.** A dialog's × is the full-size one in its header. A small
box that is one line of text — a toast, the graph legend, File ▸ Open's
note — uses the `inline` ×, the small one those boxes always had, so it stays
centred on the line. Where a box already had a × that looked right, keep its
size; the full-size × is for places that had none.

**Keyboard focus** ([#415](https://github.com/jonhanke-nam/PsyNeuView/issues/415)).
`DialogHeader` looks after it for the dialog around it
(`dialog/dialogFocus.ts`), so no dialog needs focus code of its own. When a
dialog opens, the focus moves in: to a control the dialog focused itself (a
search box), else one marked `data-autofocus`, else its first text field,
else the dialog itself — a dialog of buttons starts on itself, labelled by
its title, so Enter never answers it by accident. When it closes, the focus
goes back to the control that opened it, or, if that has gone (a menu item),
to what was focused before it (the menu's button); a click outside that put
the focus somewhere else leaves it there. The Focus column says what else
each one does:

- **trap** — a modal dialog (`role="dialog"`, `aria-modal="true"`, over a
  scrim): Tab and Shift+Tab go round its controls and never reach the page
  behind. Only the one opened last traps; a dialog over Settings has the keys
  until it closes, then Settings has them again.
- **no trap** — a panel anchored to its button (`role="dialog"`, not modal):
  it takes the focus and gives it back, but Tab may leave it, because the page
  beside it stays usable.
- **takes focus** — a menu that moves the focus into itself when it opens and
  moves with the arrow keys (the PsyNeuLink list; the variant list's search,
  when it has more than five). The toolbar's menu bar (File, Edit, View,
  Tutorials, Help; #712) does this when a menu is opened from the keyboard
  (Enter, Space or Down on its button); opened with a click, the focus stays
  on the button until an arrow key moves it in. Left and Right move along the
  bar and in and out of submenus.
- **leaves focus** — a menu that leaves the focus on its button or field.
- **none** — a notice: it never takes the focus.

`dialogInventory.test.ts` fails when a row has no Focus, when a **trap**
dialog is not `aria-modal="true"`, when a **no trap** one is, or when a
dialog has no `aria-labelledby`. `e2e/dialog-focus.spec.ts` opens the modal
dialogs by keyboard and checks the focus goes in, stays in, and comes back.

## Dialogs and menus

Paths are under `frontend/src/components/`. "Closes by" lists the ways beyond
Escape, which every row has.

| Name | Kind | File | Test id | Opens from | Closes by | Focus |
|---|---|---|---|---|---|---|
| Settings | dialog | `common/SettingsPanel.tsx` | `settings-panel` | the gear; ⌘, in the Mac app | ×, click outside, Close | trap |
| Move My Project Folder | dialog | `common/settings/FoldersSection.tsx` | `project-folder-move-dialog` | Settings ▸ Folders ▸ Move… | ×, click outside, Cancel (Settings stays open) | trap |
| Switch to (the PsyNeuLink list) | menu | `common/settings/SwitchListbox.tsx` | `pnl-switch-listbox` | Settings ▸ Developer ▸ Which PsyNeuLink is installed ▸ Switch to | click outside, a pick (Settings stays open) | takes focus |
| New to PsyNeuView? (the orientation offer) | dialog | `common/OrientationOffer.tsx` | `orientation-offer` | the first launch in a browser | ×, click outside, any of its three answers | trap |
| Install updates automatically? (the one-time offer) | dialog | `common/AutoInstallOffer.tsx` | `auto-install-offer` | the first launch of the Mac app after PsyNeuView-MacApp#79, until answered | ×, click outside (both: asked again next launch), either answer | trap |
| File menu (the Open menu until #712) | menu | `layout/Toolbar.tsx` | `open-menu-list` | File ▾; hovering File ▾ while another menu of the bar is open | the File button, click outside, a pick, Escape (an open submenu, File ▸ Open, Open Recent or Import, first) | takes focus |
| Edit menu | menu | `layout/Toolbar.tsx` | `edit-menu-list` | Edit ▾ (#712), or hovering it while another menu of the bar is open | the Edit button, click outside, a pick | takes focus |
| New model | dialog | `common/PromptModal.tsx` | `prompt-modal` | Open ▾ New Model | ×, click outside, Cancel, OK | trap |
| Open a model | dialog | `common/FileBrowserModal.tsx` | `file-browser-modal` | Open ▾ Open from path… (in a browser) | ×, click outside, Cancel, a pick | trap |
| Open file from GitHub | dialog | `common/GithubFileLoaderModal.tsx` | `github-file-loader-modal` | Open ▾ From GitHub… | ×, click outside, Cancel, Open | trap |
| A combobox's list (repo, branch) | menu | `common/Combobox.tsx` | `combobox-list` | the ▼ in a combobox, or typing | click outside, a pick, Tab (the dialog around it stays open) | leaves focus |
| Open PsyNeuLink test as model | dialog | `common/DeveloperTestsModal.tsx` | `developer-tests-modal` | Open ▾ Developer / Tests… (developer mode) | ×, click outside, Cancel, Open | trap |
| Save a copy as… | dialog | `layout/Toolbar.tsx` | `save-copy-dialog` | the toolbar's Save a copy as… | ×, click outside, Cancel, Save (not while saving) | trap |
| Why this file is read only | dialog | `layout/Toolbar.tsx` | `pnl-read-only-note` | the "PsyNeuLink from … · read only" tag beside the model name (a managed PsyNeuLink), with Show tags beside the model name on (#599) | ×, click outside, the tag again, Save a copy as… | no trap |
| Python script / Standard format (the file's format) | dialog | `layout/Toolbar.tsx` | `format-note` | the format tag beside the model name, "Python script · not standard format" or "Standard format" (#523), with Show tags beside the model name on (#599) | ×, Escape, click outside, the tag again, Convert to Standard Format | no trap |
| This model (the model card) | dialog | `layout/ModelCard.tsx` | `model-card` | the model title in the toolbar (#422), or "Editing PsyNeuLink" or an autosave warning beside it (#599) | ×, Escape, click outside, the title or the mark again, Save a copy as…, Autosave settings… | no trap |
| View menu (the Layout menu until #712) | menu | `layout/Toolbar.tsx` | `layout-menu-list` | View ▾, or hovering it while another menu of the bar is open | the View button, click outside, a pick, Escape (View ▸ Layouts first) | takes focus |
| Tutorials menu | menu | `layout/Toolbar.tsx` | `walkthrough-menu-list` | Tutorials ▾; Help ▸ Tutorials and walkthroughs; hovering it while another menu of the bar is open | the Tutorials button, click outside, a pick | takes focus |
| PsyNeuView menu (the app menu, #729) | menu | `layout/HelpMenu.tsx` | `app-menu-list` | PsyNeuView ▾ at the toolbar's left end, or hovering it while another menu of the bar is open | the PsyNeuView button, click outside, a pick | takes focus |
| Help menu | menu | `layout/HelpMenu.tsx` | `help-menu-list` | Help ▾, or hovering it while another menu of the bar is open | the Help button, click outside, a pick | takes focus |
| Trial set menu | menu | `inspector/TrialSetBar.tsx` | `trial-set-menu` | Set ▾ beside the Trial set selector in the Run and Learn tabs (#673) | the Set button, click outside, a pick | leaves focus |
| Name a trial set | dialog | `inspector/TrialSetDialogs.tsx` | `trial-set-name-dialog` | Set ▾ New set…, Save these trials as a set…, Duplicate…, Rename… (#673) | ×, click outside, Cancel, the action | trap |
| Import trials | dialog | `inspector/TrialSetDialogs.tsx` | `trial-import-dialog` | Set ▾ Import trials from a file… (#673) | ×, click outside, Cancel, Load, Save as a set | trap |
| Keyboard Shortcuts | dialog | `common/KeyboardShortcutsReference.tsx` | `shortcuts-reference` | Help ▸ Keyboard Shortcuts; ⌘/ (Ctrl+/); ? away from typing; Settings ▸ Keyboard shortcuts; the Mac app's Help ▸ Keyboard Shortcuts | ×, click outside, Close, Change shortcuts… | trap |
| Developer-mode menu | menu | `layout/DeveloperModeIndicator.tsx` | `developer-mode-menu` | the Developer badge (developer mode) | the badge, click outside, a pick | leaves focus |
| History | dialog | `common/HistoryPanel.tsx` | `history-panel` | Edit ▸ History… (#712; it had a button of its own) | ×, click outside | no trap |
| Advanced Graph View Options | dialog | `graph/GraphViewOptionsMenu.tsx` | `graph-view-options-menu` | Advanced Graph View Options ▾ in the graph toolbar (it took in the More menu, #123) | ×, its button, click outside; stays open while you change options | no trap |
| Node context menu | menu | `graph/NodeContextMenu.tsx` | `node-context-menu` | a secondary click (Control-click, right-click) on a node | click outside, a pick | leaves focus |
| Add a ParameterEstimationComposition | dialog | `graph/ParameterEstimationDialog.tsx` | `pec-dialog` | adding a ParameterEstimationComposition from the Components panel (#620): it asks for `parameters`, `outcome_variables` and `optimization_function` first | ×, click outside, Cancel, Add | trap |
| Which way does the projection go? | menu | `graph/ProjectionDirectionChooser.tsx` | `projection-direction-chooser` | a projection from the Components panel with Settings ▸ General ▸ Connecting with a projection set to Either order, when PsyNeuLink can connect the two nodes both ways (#618) | click outside, a pick | leaves focus |
| Port chooser | menu | `graph/PortChooser.tsx` | `port-chooser` | dragging a connection onto a node with several input ports; from a control mechanism, which parameter; from a gating mechanism, which port (#253) | click outside, a pick | leaves focus |
| Arrow context menu | menu | `graph/GraphMenus.tsx` | `edge-context-menu` | a secondary click on an arrow (#261) | click outside, a pick | leaves focus |
| Canvas context menu | menu | `graph/GraphMenus.tsx` | `canvas-context-menu` | a secondary click on empty canvas (#261) | click outside, a pick | leaves focus |
| Palette's compact flyout | menu | `graph/PaletteSidebar.tsx` | `palette-compact-flyout` | a category in the compact palette | click outside, the category again, its ‹ | leaves focus |
| Watching for changes (the file-watch status) | dialog | `common/SyncIndicator.tsx` | `sync-popover` | the ● status at the right end of the diagnostics bar (#103) | ×, click outside, the status again | no trap |
| What is out of date | dialog | `common/OutOfDateSummary.tsx` | `out-of-date-popover` | "N out of date" in the diagnostics bar, shown while something is out of date; Bring up to date when it will take long asks here (#724) | ×, click outside, the count again, Cancel, Bring up to date, a view's name | no trap |
| Changes since the last version that built | dialog | `graph/LastGoodDiff.tsx` | `last-good-diff` | Compare with that version, on the stale-graph banner | ×, click outside | trap |
| Changes since save | dialog | `common/ChangesSinceSaveDialog.tsx` | `changes-since-save` | the orange unsaved dot beside the model name; History ▸ Changes since save… | ×, click outside, Close | trap |
| Leave the tutorial? / Start in a new window? / Save your changes first? / Resume at step N? | dialog | `common/TutorialChoiceDialog.tsx` | `tutorial-choice` | opening another model during a walkthrough; starting one with something in progress; either replacing unsaved work here; starting one left part-way | ×, click outside, Stay here or Cancel, its other answers | trap |
| Revert the file to this save | dialog | `common/RevertToSaveDialog.tsx` | `revert-to-save` | History ▸ a save marker ▸ Revert the file to this save…; History's "You've undone to" line | ×, click outside, Cancel, Revert the file (not while reverting) | trap |
| Save your changes before restarting? / before updating? | dialog | `common/RestartPsyNeuViewDialog.tsx` | `restart-psyneuview` | Help ▸ Restart PsyNeuView (inside the Mac app) with unsaved changes while Versions is off (#729); with Versions on, the changes are kept as a version instead and nothing is asked. Restart to update (the update notice, Settings, the PsyNeuView menu, or an update the person chose to install becoming ready) with unsaved changes, always (PsyNeuView-MacApp#130) | ×, click outside, Cancel, Don't save, Save (not while restarting) | trap |
| PsyNeuView server log | dialog | `common/ServerLogDialog.tsx` | `server-log` | Help ▸ View Logs in a browser (not on a hosted PsyNeuView); inside the Mac app, View Logs opens the app's Logs window instead (#729) | ×, click outside, Close | trap |
| Versions | dialog | `common/VersionsPanel.tsx` | `versions-panel` | File ▸ Versions…; History's Versions… link; Show differences on the recovery card (#722) | ×, click outside, Close (Escape first cancels a Rename or Delete in progress) | trap |
| Save a version | dialog | `common/SaveVersionDialog.tsx` | `save-version-dialog` | File ▸ Save a version… (#722) | ×, click outside, Cancel, Save version | trap |
| Start a diary session | dialog | `common/StartDiaryDialog.tsx` | `start-diary-dialog` | File ▸ Start diary session… (#616); Start a session… in the Diary | ×, click outside, Cancel, Start recording | trap |
| Diary | dialog | `common/DiaryPanel.tsx` | `diary-panel` | File ▸ Diary…; the Recording pill in the toolbar (#616); after File ▸ Stop diary session | ×, click outside, Close | trap |
| Add learning to this pathway | dialog | `graph/AddLearningDialog.tsx` | `add-learning-dialog` | the node menu on selected nodes ▸ Add learning to this pathway…; the Inspector's Learning section ▸ Add learning…; the Learn tab with no learning ▸ Add learning to a pathway… (#657) | ×, click outside, Cancel, Add learning (not while adding) | trap |
| Scheduling question | dialog | `inspector/scheduling/ScheduleQuestion.tsx` | `schedule-question` | adding a condition to a node that has one, an order that contradicts another, or a condition that can never be met: from the Inspector's Scheduling section or "Runs when… finishes" (#770) | ×, click outside, Cancel, the action | trap |
| Add port | dialog | `graph/AddPortDialog.tsx` | `add-port-dialog` | the node menu ▸ Add port ▸ Input port…, Output port…, Control signal… or Gating signal…; the Inspector's Ports ▸ + Add port… (#656) | ×, click outside, Cancel, Add port (not while adding) | trap |
| Convert to Standard Format? | dialog | `common/DiagnosticPanel.tsx` | `convert-confirm-dialog` | Convert to Standard Format, in the diagnostics panel or the model card (#523) | ×, click outside, Cancel, Convert | trap |
| Add a controller to this composition / Edit the controller of … | dialog | `common/ControllerDialog.tsx` | `controller-dialog` | a composition frame's menu, the canvas menu (for the composition shown), and the Inspector's Controller section: Add a controller to this composition… / Edit controller… (#658). Pick on the graph… steps it aside to a bar at the top until a node is clicked | ×, click outside, Cancel, Add controller / Save controller, Remove controller; while picking, the bar's × and Escape go back to the dialog | trap |
| Snippet menu | menu | `editor/CodeEditor.tsx` | `snippet-menu` | + Snippet in the editor header | the Snippet button, click outside, a pick | leaves focus |
| Sidecar placement | menu | `editor/SidecarPlacementPicker.tsx` | `sidecar-placement-menu` | Files: in the editor header | the button, click outside, a pick | leaves focus |
| Sidecar variant | menu | `editor/SidecarVariantPicker.tsx` | `sidecar-variant-menu` | Layout: / Labels: in the editor header | the button, click outside, a pick | takes focus |
| The file changed on disk | dialog | `common/ExternalChangeModal.tsx` | `external-change-modal` | an external editor saves the open file while there are unsaved edits here | × (Keep my changes), either answer; no click outside — a stray click is not an answer | trap |
| Couldn't open X (a failed open) | notice | `graph/FailedOpenBanner.tsx` | `failed-open-dismiss` | opening a model that fails outright: a missing file, a server error (#401). A strip between the graph toolbar and the canvas, never over the graph; the open model stays | the × (Dismiss), Escape, Try again, opening any model | none |
| This model's layout was saved on … (an updated reference layout) | notice | `graph/LayoutUpdateNotice.tsx` | `layout-update-dismiss` | opening a Reference Model, or the Library model declared as one, whose saved layout is older than and differs from the one PsyNeuView ships (#524). A strip between the graph toolbar and the canvas, never over the graph | the × (until the next open), Use the updated layout, Keep mine, opening any model | none |
| Trained weights saved on … | notice | `graph/SavedWeightsNotice.tsx` | `saved-weights-dismiss` | opening a model with a `<model>.weights.yaml` beside it whose saved weights haven't been answered for this session (#672). A strip between the graph toolbar and the canvas, never over the graph | the × (until the next open), Use trained weights, Start from the code's weights, opening any model | none |
| Keep automatic versions? (the one-time question) | notice | `common/VersionsPrompts.tsx` | `versions-consent-dismiss` | the first edit in a model while automatic versions are off and the question hasn't been answered (#722). A card at the bottom right that never takes the keyboard, so typing carries on | the × (asked again next launch), Yes, Not now; no Escape: it must not take the key from the editor | none |
| Recover unsaved changes from …? | notice | `common/VersionsPrompts.tsx` | `versions-recovery-dismiss` | opening a model whose newest version holds unsaved edits newer than its file (#722). A card at the bottom right | the × (until the model is next opened), Recover, Show differences, Keep the file as is; no Escape | none |
| This model is read only | notice | `editor/ReadOnlyBox.tsx` | `read-only-box-dismiss` | typing, pasting, cutting or deleting in the code editor while the model is read only, whatever the reason (#767). Over the code, at the top, or at the foot when the line being edited is at the top, so the code doesn't move; read out by screen readers | the ×, Escape, its button (Unlock this model, Allow edits to this checkout or Save a copy as…), opening another model; the next try brings it back | none |
| Toasts | notice | `common/NotificationBar.tsx` | `notification-dismiss` | an error, warning or message; one with a `key` replaces the last with that key in place, so a burst (undo, #1377) is one notice | the × on each; no Escape, on purpose | none |

## Drawn on top, but not a dialog

These draw a fixed or floating layer and are listed so the guard test knows
they were looked at. None of them asks anything or stands on its own, so none
needs a ×.

| What | File | Why it is not one |
|---|---|---|
| The drop target while a file is dragged over the window | `App.tsx` | goes away with the drag |
| The walkthrough's spotlight and pointer | `graph/TourOverlay.tsx` | pointer-events none; the walkthrough bar (a real row, not an overlay) has Stop |
| The canvas gesture hints and the stale-graph banner | `graph/GraphCanvas.tsx` | status; Escape there cancels the gesture, which runs before the stack |
| The drop strips while the bottom panel is dragged to dock it (#533) | `layout/PanelDockDrag.tsx` | shown only during the drag, pointer-events none; Escape cancels the drag |
| A submenu of the toolbar's menus: File ▸ Open, Open Recent, Import; View ▸ Layouts (#712) | `layout/menuBar.tsx` | part of the menu it opens from, listed above with it: it closes with that menu, and before it on Escape (useDismiss), on Left, or when another row of the menu is hovered |
| The GSC legend | `graph/GSCLegend.tsx` | canvas furniture with its own hide button and a remembered position |
| The dangling-projection notice | `graph/ValidationPanel.tsx` | folds, never closes: the problems are still there |
| The busy wheel, over the graph or the workspace | `common/BusyIndicator.tsx` | status (#38, #220); one at a time, pointer-events none, and it goes when the work is done |
| The focus breadcrumb and the off-screen nodes button | `graph/FocusBreadcrumb.tsx`, `graph/OffscreenNodesIndicator.tsx` | canvas furniture |
| Port and value tooltips on a node | `graph/MechanismNode.tsx` | hover tooltips, pointer-events none |
| The app's own tooltip (#608 decision 10; everywhere since #662) | `common/AppTooltip.tsx` | a tooltip for any element with a `data-tip`, on hover or keyboard focus; pointer-events none; goes on the next press, scroll or key |
| Edge bend handles | `graph/ProjectionEdge.tsx` | parts of the edge |
| Composition frame buttons | `graph/CompositionNode.tsx` | parts of the frame, drawn above the canvas so an edge can't lie over them |
| The palette sidebar itself | `graph/PaletteSidebar.tsx` | a layout panel (View ▸ Components panel opens it or folds it to the icon strip, #553); its compact flyout is the menu above |
| The hint on a blank screen | `layout/BlankScreen.tsx` | status (#215): covers the pane area while every panel is hidden, and goes when a panel comes back from the View menu or its key |
