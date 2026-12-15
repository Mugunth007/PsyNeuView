# Settings, and the Mac app as a thin wrapper

PsyNeuView runs in a browser and inside the Mac app (PsyNeuView-MacApp). Each
grew its own Settings, and two controls for the same thing appeared: the
PsyNeuLink source and developer mode could be changed in both, and the two had
come to show different things. These rules keep that from happening again
([#1279](https://github.com/jonhanke-nam/PsyNeuView/issues/1279),
[PsyNeuView-MacApp#200](https://github.com/jonhanke-nam/PsyNeuView-MacApp/issues/200)).

## The Mac app is a thin wrapper around the React app

1. **Any UI that can live in React lives in React,** so it works the same in a
   browser and in the Mac app.
2. **The Mac app contributes only what React can't do:** native file dialogs,
   starting and stopping the server, installs and updates, launch at login. It
   does that through **bridges** — `pnvFile` (`utils/fileBridge.ts`) and
   `pnvSettings` (`utils/macAppSettings.ts`), and `pnvSpeech` for dictation
   (`utils/dictation/engines.ts`, #617) — and **menu items that route into
   the React UI** (the app's Settings… ⌘, sends the page `pnv:open-settings`;
   About PsyNeuView sends `pnv:open-about`, #729).
5. **Whatever the Mac app offers natively is reachable from React** (#729,
   PsyNeuView-MacApp#121): versions, Check for updates, Restart PsyNeuView,
   View Logs, the startup times, Report a Problem, the Development menu and
   the Setup Wizard each have a control in the page, which asks the app to
   run its own menu item. Each control shows only where it can work: inside
   the Mac app when the app lists the action (an older app doesn't, and the
   control isn't shown), in a browser only what a browser can do (View Logs
   shows the server's own log; Open API docs; Copy backend URL), and on a
   hosted PsyNeuView none of the server's log.
6. **The menu bars match** (owner, 2026-12-11): the page's toolbar reads
   `PsyNeuView ▾ ⚙ File ▾ Edit ▾ View ▾ … Help ▾`. PsyNeuView ▾ is
   About PsyNeuView (with the versions), Check for Updates… (Mac app),
   Settings… ⌘,, a divider, Tutorials ▸, a divider, Restart PsyNeuView (Mac app; asks first about
   unsaved changes) and Restart model engine; Help ▾ is Tutorials ▸,
   a divider, Keyboard Shortcuts, View Logs, Report a
   Problem…. Both Tutorials ▸ are one list (#772). A Tutorials ▾ menu of its
   own, after View ▾, is off by default (Settings ▸ Appearance ▸ Toolbar ▸ Show
   Tutorials menu), and the Mac app's native Tutorials menu follows the same
   setting. The Mac app's native PsyNeuView, File, Edit, View, Tutorials and
   Help menus mirror them (PsyNeuView-MacApp#110). The items that are the
   page's commands reach it as window events (`utils/macMenuCommands.ts`), and
   the page tells the app how each one looks: greyed out, ticked, its key
   (`utils/macMenuState.ts`, the `menuState` message below). A new row in one
   of the page's menus gets its line in both, beside the row. Only what a Mac
   app must do itself stays native: Cut, Copy, Paste, Select All, the windows,
   the window's zoom, and Undo inside a text field.
7. **One home for About** (#729): the app's About PsyNeuView opens Settings ▸
   About whenever the server is up; the native About window is the fallback
   when it isn't, or when an older page doesn't take the event.
8. **Check for Updates answers in the page** (#739, PsyNeuView-MacApp#120):
   PsyNeuView ▸ Check for Updates… (native or the page's) and Settings ▸
   General ▸ Updates ▸ Check now show "Checking…" and then the result in the
   update notice: "You're up to date (0.6.21-rc4)", "Found 0.6.21-rc6:" with
   Restart to update to 0.6.21-rc6, or what went wrong in plain words. The
   app sends `pnv:app-update-check` (`onUpdateCheckResult` in
   `utils/macAppSettings.ts`); the page sets `__pnvHandlesUpdateCheck`, and
   the app's own window or alert answers only when no page takes it.
   **An update's download** shows there too (PsyNeuView-MacApp#130):
   "Downloading 0.6.22… 40%", Install and restart remembered while it
   downloads ("PsyNeuView will restart when 0.6.22 has downloaded", with
   Cancel), and slow, stuck or failed downloads in plain words with Try again.
   The app sends `pnv:app-update-progress` and keeps `updateProgress` in its
   snapshot; Settings and the PsyNeuView menu offer the same step
   (`utils/restartToUpdate.ts`). When the update is ready after a click, the
   app sends `pnv:restart-to-update` and the page asks about unsaved changes
   before it calls `installAndRelaunch`. The page also lets an export finish
   first, its save panel included, gives the diary time to record the last
   save, and stops for a diary note that isn't added (#616). An app from before this sends none of
   it, and the page says so in its own words after a click.
3. **React detects the bridge** and shows Mac-only parts only when it is
   present. In a browser they are absent and nothing else differs.
4. **Native windows are exceptions** for what must work before React exists or
   when it can't run: the Setup Wizard, the starting window with its progress
   checklist, Logs, and About. The Mac app's `NativeWindowPolicyTests` lists
   them with their reasons; any other native window fails its CI until it is
   added there with an equally concrete reason.

## Settings

1. **One Settings surface:** PsyNeuView's Settings. The ⚙ button (next to the
   app name) and, in the Mac app, **Settings… ⌘,** open it (#109: not a menu row as
   well, one obvious way in). The Mac app has no settings UI of its own.
2. **One control per setting.** A setting has exactly one home and one
   control. A second way to change it is a bug. The one allowed exception is
   a *simple view* of a Developer setting, which edits the same value
   through the same mechanism ([Settings etiquette](settings-etiquette.md), §8).
3. **Mac-only settings** — which PsyNeuView install runs, auto-restart, launch
   at login, and how problem reports are sent — appear in the same Settings,
   each in the section it belongs to, shown only inside the app, and are read
   and written through the `pnvSettings` bridge. Problem reports is a whole
   section of the app's, listed only inside it.
4. **One source of truth per value:** the side that acts on a setting owns it;
   the other side asks rather than keeping its own copy. The PsyNeuLink source
   is the backend's (#132). Developer mode's one control is in Settings; inside
   the Mac app the app keeps its value, because the page's own storage starts
   empty on every launch there (a new port each time is a new origin) and the
   app acts on it before the page loads.

### The layout: a sidebar of sections

Settings is a wider window with a sidebar on the left; one section shows at a
time ([#1290](https://github.com/jonhanke-nam/PsyNeuView/issues/1290)). A new
user meets the simplest, most useful things first; advanced and developer
settings come last, where nobody lands by accident. Settings reopens
on the section shown last (remembered per browser; About the first time), and
anything in the app can open it at a section with `openSettings("developer")`
(`frontend/src/components/common/settings/sections.ts`). The Mac app's ⌘,
opens it on the last section.

Each section below lists its settings one per line, so changes to different
settings touch different lines.

#### About

- versions, one line each: PsyNeuView
- **Running from** (#1356) — "The version included with the Mac app", "Your checkout at ~/…", or "A browser session served from …" (the one path About shows, since which folder it is *is* the answer), and for a checkout its branch and commit, files changed, how far behind `origin/devel` (and the branch it tracks) it is **as last fetched** (no network on open), how to update, and whether it moved since the server started, with **Check now** (a fetch with a 30-second timeout; nothing is pulled)
- the **Server commit** and **Page built from**, and an amber note first when the two disagree ("This page is older than the server; reload", with Reload)
- PsyNeuLink with where it comes from ("PsyNeuLink 0.19.1.0, from PrincetonUniversity/PsyNeuLink @ devel"), ModECI MDF, GitHub sign-in
- links
- in a browser, **Download diagnostics** — the versions, settings, the open model's name and where it came from, and what happened since the page opened, as one JSON file for a problem report ([Diagnostics](#diagnostics-window__pnvdiagnostics), #1287)
- in a browser, **Copy diagnostics** beside it: the same snapshot as text (#729)
- *Mac app only:* the Mac app's Report a Problem includes the same, so the button is not shown there
- **Copy versions** (#729): inside the Mac app, the app's own About text (so the two never differ); in a browser, the versions shown, one per line
- *Mac app only* (#729): **Test build** (the test app's marker), **Startup** ("usually 6.1 s on this Mac", from the app's startup-times log), **Other PsyNeuLink sources**, where the **app runs from** and its **data** folder: everything the native About has

#### General

- **PsyNeuLink version**: Latest development (recommended, the default; with when the branch last moved) or Official release, picked from every PyPI release with its date (incompatible ones greyed, old ones marked "no run stepping", kept ones marked) — the simple view of Developer's full form, same setting, same install request
  - "Custom — chosen in Developer" with the source and path when it is anything else
  - under it, how current it is ("3 commits behind · last checked 10:42", "✓ Up to date", "a newer release is available"), **Check now**, and **Keep Latest development up to date automatically** (on by default; an update installs at the next start, #1304)
- **Model files**: **Autosave**, off by default, and when on *after N seconds without activity* (10; 2–600) (#1347, [What you can edit](what-you-can-edit.md#autosave)), and where new models' sidecar files go
- *Mac app only:* **Mac app**: restart PsyNeuView if it crashes, open PsyNeuView when you log in
- **Language and region ▸ Interface language** — English (US) (default) or English (UK), applied at once; respells only PsyNeuView's own words, never PsyNeuLink names or the code it writes; search finds either spelling (#660, [design note](design/localization.md))

#### Appearance (#1301)

How the app looks and feels, remembered per browser:

- **Pointer in the graph view** — Arrow (default), our own image whose tip is the exact point that clicks, over the canvas, nodes and edges, with the grabbing hand only while a drag is in progress — or Hand, Crosshair or Circle (#40), our own images too — or System arrow and hand (#640), the computer's own pointers: the arrow on the canvas, the pointing hand over what can be clicked, the closed hand while dragging, the copy arrow while placing
  - a bend handle or attachment dot shows the arrow (or the crosshair or circle) rather than the hand, so the exact point is clear
- **Pointer size** — Small, Medium (default), Large, Extra large, covering the arrow, the hand, the crosshair, the circle and the grabbing hand while dragging (#40), with a preview. Window zoom doesn't scale cursors
  - this is the one control for the size; it is switched off under System arrow and hand, whose pointers the computer sizes
- **Show Tutorials menu** (#772) — off by default: the walkthroughs are in Help ▾ ▸ Tutorials and PsyNeuView ▾ ▸ Tutorials; on, the toolbar also has Tutorials ▾, and the Mac app its own Tutorials menu
- **Show Save button** (#722, #772) — off by default: File ▸ Save, ⌘S and the unsaved dot beside the model's name are always there; on, the toolbar also has Save
- **Show tags beside the model name** (#599) — off by default: the toolbar shows the model's name and one quiet line (file, source, "read only"), and a click on the name shows the rest; on, the format, the lock, the PsyNeuLink source and autosave are tags beside the name
  - the unsaved dot, "read only", autosave that isn't saving and editing your own PsyNeuLink checkout show either way
- **Node tags** — whether a node whose declaration can't be edited shows its small "view only" tag: Hidden, as in show_graph (default) or Shown (#211)
  - the node's hover text and the Inspector's notice say it either way; the type and role tags are the Advanced Graph View Options' own switch (#122)
- **Automatic layout** — how models are arranged when they have no layout of your own: Like show_graph (default: where PsyNeuLink's show_graph() puts each node, with its edges, #24; edges show_graph draws on top of each other are nudged apart by a few units, #389), Layered, Radial or Force (#19)
  - choosing Like show_graph also switches edges to Smooth, the default edge style (#41)
  - the toolbar's layout menu switches the open model
- **Graph legend** — how the legend opens: Starts collapsed (default) or Starts expanded (#7)
  - the legend's own Show/Hide folds it for the open model
- **Reduce motion** (#637) — Follow the system (default), On or Off: with it on nothing animates (the busy wheel and status line stand still, notices appear without sliding, the walkthrough's pointer jumps, scrolls and pans happen at once)
  - follows the computer's own reduce-motion setting as it changes; the busy wheel's **Text only** style is the choice for no picture at all
- **Components panel** — how the panel opens: Starts as the icon strip (default since #345) or Starts open, as the word list (#113)
  - the arrow tab on the panel's right edge (‹ folds it to the strip, › opens the full panel, #418) switches it for the session only
  - **Show favorite and recently used components in the icon strip**, off by default: the strip shows the category menus under an "All" heading, and with this on, your favourites and recent picks below them under "Recent" (#372)
- **Panels** (#215) — **Allow a blank screen**, off by default: on, the graph, the code editor and the Inspector panel can all be hidden, with a hint on the blank screen saying how to bring one back; off, the last of them stays, with the notice (#213), and turning it off while blank brings the graph back
  - **Panels to open when a model loads on a blank screen** — the graph (default), the code editor, the Inspector panel, the Components panel; greyed out while the first is off; one of the first three stays ticked
- *Not here:* **Learning** and **Controller** (#527) — what the graph shows — are one value each for the canvas and the show_graph tab: the graph toolbar's **Advanced Graph View Options** and the show_graph tab's checkboxes both change it. Learning starts hidden and the controller shown, as in show_graph; with either off, a one-line notice above the canvas says what is hidden, with a button to show it
  - listed under `elsewhere` in the inventory
- *Not here:* **Show ports** (#112) is the one switch in the graph toolbar's **Advanced Graph View Options** (#123) — off by default, it shows the port dots on the graph and the Ports section in Components, and is remembered per browser
  - Settings has no second control for it (listed under `elsewhere` in the inventory)

#### Tutorials and Voice (#1404, #1407)

- **Voice**: the **Narration voice** that reads walkthrough captions — Automatic (the best English voice installed) or any installed English voice, with ▶ Play sample and how to download a free Premium voice — and the **Speaking rate**
- **Tutorials**: the **PsyNeuView First Steps reminder** (offer again, remind with a dot on the Help menu, or don't)
- **Hide the Cognitive Neuroscience Course** (on by default; leaves the course's section out of Help ▸ Tutorials until unticked, while a course walkthrough opened by link still runs; links to the course's source, #136)
  - Narration on/off stays on the walkthrough bar

#### Open menu

- only the sections' order and which catalogs under development show
- the ones under development always stay below the everyday sections, and carry the Developer badge when developer mode is what shows them

#### Folders (#1295)

Everything you can open and where it lives, in File ▸ Open's order, one row each with its path, whose it is (yours to edit / managed for you) and Show in Finder:

- **My Project Folder** (Change…, **Move…**, and the one-time offer to move out of a hidden legacy folder), **your catalogs** (add, rename, remove), the PsyNeuLink Library and Examples ("from the PsyNeuLink you've selected", with a link to Developer), the Reference and Demo models included with PsyNeuView
- a note on where app data stays
- *Mac app only:* Show in Finder (Copy path in a browser)

#### Keyboard shortcuts

- every shortcut, rebindable

#### Problem reports (Mac app only: listed only when the bridge is present)

- *Mac app only:* how Report a Problem sends a report: Send reports with, Send to
- *Mac app only:* **Start a report…** opens the app's Report a Problem window (#729)

#### Developer (advanced) (always listed, last)

- **the developer-mode switch, first**
- which PsyNeuLink is installed: a "✓ In use now" line and one **Switch to** dropdown — *Another local checkout…* (Path with a Finder **Choose…** in the Mac app) and *Another GitHub repo or branch…* first, then the known sources in groups that fold with their counts: your checkouts, one per GitHub repo (rows say the branch alone), the official releases on PyPI with dates (the newest five, then *Show older*), only the group holding the one in use starting open — with full names, the one in use marked, what the switch will change said before Apply & restart, a button that appears only for a valid choice that differs from what is installed (#1303, #1331, #1334), and **Manage known sources** (folded: Rename, and Remove for all but the one in use)
- **where PsyNeuView and PsyNeuLink are installed** (path, whose it is, Show in Finder)
- **PsyNeuLink details** (repo, branch, commit, path, version, branch freshness, debugging support)
- the **managed PsyNeuLink copies** and **kept official releases** with size, last used and Remove, and the known checkouts (folded)
- **Keep your checkouts current** (folded): per checkout, Check for upstream changes and Pull on launch, both off by default, with the remote branch, behind or up to date, last checked and the last launch's pull (#1304)
- *Mac app only:* which PsyNeuView runs: included with the app, or a checkout (folded)
- **Developer tools** (#729): inside the Mac app its Development menu — Switch branch… and Pull now (a checkout only), Run self-check…, Open API docs, Copy backend URL, Reveal in Finder, Open in editor, Copy app diagnostics — which need developer mode as their menu items do (disabled with a tooltip saying so), and **Re-run setup…** (the Setup Wizard) for everyone; in a browser, Open API docs and Copy backend URL; not on a hosted PsyNeuView

Developer follows Problem reports in the list rather than being pinned to
the bottom, so a short window still shows it; a remembered or requested
section that this build doesn't list (Problem reports in a browser, an id from
an older build) falls back to About; "(advanced)" in its name says
what the purple badge says elsewhere. Within a section, groups fold, with
their contents indented under the heading; a rarely changed group starts
folded and shows a one-line summary of its current state. A path is shown on
its own line in a "Full path" box, the home folder as `~`, the full path as
the tooltip. Every dialog closes the same ways:
the × in its fixed header, Escape, and a click outside
([#1288](https://github.com/jonhanke-nam/PsyNeuView/issues/1288),
[#1289](https://github.com/jonhanke-nam/PsyNeuView/issues/1289)). How a new
setting is placed, named and marked: [Settings etiquette](settings-etiquette.md)
(a draft, for discussion).

### The inventory, and its check

[`docs/settings-inventory.yaml`](https://github.com/jonhanke-nam/PsyNeuView/blob/devel/docs/settings-inventory.yaml)
lists every setting in Settings: its home (`settings`, or `settings:mac-app`),
its section, who stores it, and its control's test id. Each control carries a
literal `data-testid="setting-…"`. `frontend/src/settingsInventory.test.ts`
(vitest) fails when a control isn't listed, a setting has no control or more
than one, a Mac app setting's control is outside `MacAppSettingsSection.tsx`,
or a control is not rendered by the file of the section the inventory puts it
in (`frontend/src/components/common/settings/<Section>Section.tsx`).

**When you add or change a setting:** add its entry to the inventory with its
section, give its control a `setting-…` test id, and for a Mac app setting add
its key to the Mac app's `SettingsBridge.macAppKeys` and the copy in
`NativeWindowPolicyTests`.

### The `pnvSettings` contract

`postMessage` returns a Promise; a refused or malformed message rejects it.

| Message | Reply |
|---|---|
| `{op: "get"}` | settings: `{install: {running, choice, checkoutPath, includedVersion, recentCheckouts}, autoRestart, launchAtLogin, developerMode, reportSendWith, reportSendTo, reportSendToDefault}` |
| `{op: "set", key, value}` — `autoRestart`, `launchAtLogin` or `developerMode`, a boolean | the settings, updated |
| `{op: "set", key, value}` — `reportSendWith` (`"ask"`, `"mail"`, `"outlook"`, `"gmail"`) or `reportSendTo` (an email address, or `""` for the default contact), a string | the settings, updated; an address that doesn't look like one is refused with the reason |
| `{op: "checkInstall", choice: "bundled" \| "checkout", path?}` | `{decision: "nothingToDo" \| "useBundled" \| "useCheckout" \| "refuse", message, path?}` |
| `{op: "switchInstall", …same}` | the same; when it is a switch, the app then stops, switches and starts again |
| `{op: <action>}` — `checkNow`, `restartPsyNeuView`, `openLogs`, `startReport`, `runSetupWizard`; in developer mode, `switchBranch`, `pullCheckout`, `runSelfCheck`, `openAPIDocs`, `copyBackendURL`, `revealRepo`, `openRepoInEditor`, `copyDiagnostics` (#729, PsyNeuView-MacApp#121) | `{op, started: true}`, and the app runs its menu item; refused with the reason when it can't now. The settings' `actions` lists the ones the app answers |
| `{op: "versionReport"}` | `{text, lines, details: {testBuild, buildCommit, otherPsyNeuLinkSources, runningFrom, dataFolder, settingsDomain}}`: the native About's text and its parts |
| `{op: "menuState", state}` (PsyNeuView-MacApp#110), sent whenever it changes: `{items: {<event>: {enabled, checked?, title?, keys?}}, recent: [{which, title, detail}], tutorials: [{title, entries: [{which, title, checked}]}], showTutorialsMenu, textField, unsaved}` (`showTutorialsMenu`, #772: whether the app's own Tutorials menu is shown; a page from before it doesn't say, and the app shows the menu) | `{ok: true}`; an app from before it refuses the op, and the page stops sending |
| `{op: "startupTimesSummary"}` | `{summary}`: "Startup: usually 6.1 s on this Mac (30 starts)", or null before any start |

### The `pnvFile` contract

The file bridge (`utils/fileBridge.ts`) has three operations on paths, and
two for exports (below). `open` and `saveAs` reply `{path}` (null when
cancelled). `reveal` (#1295) shows a folder or
file in Finder:

| Message | Reply |
|---|---|
| `{op: "reveal", path}` | `{revealed: true}`; or the Promise rejects with an Error whose message is shown to the user ("There's no folder at …") |

An app from before the op (0.5.15 and earlier) answers without `revealed:
true` or rejects with an unknown-op message; the page treats both as "not
supported", copies the path instead and says *"Copied the path. Update the
PsyNeuView app to open folders in Finder."* In a browser the button is
**Copy path**. Where everything lives, and the naming rule for folders
PsyNeuView makes: [Where PsyNeuView keeps things](where-things-live.md).

#### Exports (PsyNeuView-MacApp#135)

A file the page makes (run results, weights, trials, a downloaded copy,
diagnostics, the diary) leaves it one way: `exportAndTell`
(`utils/exportAndTell.ts`), over `exportFile` (`utils/exportFile.ts`).
`exportGuard.test.ts` fails if other code starts a download.

In a browser it is an ordinary download. In the Mac app the same link opens
the Mac's save panel, and the file is written there and nowhere else: the page
gives the contents and a suggested name, never a folder. Two messages go
around the click:

| Message | Reply |
|---|---|
| `{op: "export", id}`, before the click | `{ready: true}`, or `{busy: true}` while another export is asking |
| `{op: "exportResult", id}`, after it | `{saved: true, name, folder, path}` once the file is written, or `{canceled: true}`; or the Promise rejects with words for the user |

| | Newer app | App from before this (0.6.21 and earlier) |
|---|---|---|
| **Newer page** | the save panel; the page says where the file went | the page never clicks, because such an app opens the file over the page or reloads it; it says to update the app, and offers to copy a text export instead |
| **Older page** | the save panel; the app itself says if the file couldn't be saved | replaces or reloads the page |

### The `pnvSpeech` contract (#617)

Press-to-talk dictation with Apple's speech recognition, on the Mac only
(`requiresOnDeviceRecognition`); no audio is kept. The page asks only for
`status` until the user presses the microphone button, so the macOS
permission prompts appear on the first press and never before.

| Message | Reply |
|---|---|
| `{op: "status", locale?}` | `{onDevice, speech, microphone, locale, listening}`; asks macOS nothing |
| `{op: "startDictation", session, locale?, hints?}` | `{started: true, session}`, or `{started: false, reason, message, settingsURL?}` with `reason` one of `unavailable`, `denied`, `noMicrophone`, `failed` |
| `{op: "stopDictation", session}` | `{stopped}`; the last words still arrive |
| `{op: "cancelDictation", session}` | `{stopped}`; what was heard is dropped |

While listening the app sends `pnv:dictation` events: `{session, type:
"partial" | "final", text}` with the whole transcript so far, then `{session,
type: "end", error?}`. The microphone closes on stop, on a new press, when the
window closes, and after five minutes whatever happens.

`reportSendToDefault` is the contact reports go to when **Send to** is empty.
It is the app's (`ReportDefaults.contactEmail`); the page shows it but never
writes it. What Report a Problem collects and how it is sent:
[Reporting a problem](#reporting-a-problem-mac-app), below.

The app sends `pnv:mac-settings-changed` (detail: the settings) after any
change, so every window agrees, and `pnv:open-settings` for ⌘, — also setting
`window.__pnvOpenSettingsRequested`, which the page checks when it starts, so a
request made while the page was loading isn't lost.

### Diagnostics: `window.__pnvDiagnostics`

Once the app has loaded, the page defines one function the Mac app's Report
a Problem calls ([#1287](https://github.com/jonhanke-nam/PsyNeuView/issues/1287),
[PsyNeuView-MacApp#208](https://github.com/jonhanke-nam/PsyNeuView-MacApp/issues/208)):

```js
const { version, state, activity, timeline, previousActivity, actionLogging } = await window.__pnvDiagnostics();
```

It is built fresh on every call, so it is always current. An older page has
no such function, and the report simply leaves the page's part out. In a
browser, **Settings ▸ About ▸ Download diagnostics** saves the same object
as `psyneuview-diagnostics-<UTC time>.json`.

`version` is `1`, and goes up when the shape changes in a way an older
reader could misread. The code is `frontend/src/utils/diagnostics.ts` (the
snapshot) and `frontend/src/utils/activityLog.ts` (the log).

**`state`**, a snapshot of the page:

| Field | What's there |
|---|---|
| `app` | `psyneuviewVersion`, `buildCommit` (the server's); `pageVersion`, `pageCommit` (this page's own build), `pageMatchesServer` (true, false, or null when it can't be told) and `versionWarning` (a sentence when they differ — a window showing a stored copy of an older page, #2); `deployment` (`local`, `mac_app`, `container`, `hosted`); `running` (#1356), from `/api/settings/running` (3-second timeout; `{error, page}` when it fails): `summary` (the start-up log's line), `kind` (`included` — the Mac app's copy; `checkout`; `copy` — no git), `deployment`, `appFlavor` (`release`/`test`, from the Mac app), `path` (as `~`), `version`, `branch`, `onMainBranch`, `commit`, `commitDate`, `dirtyFiles`, `upstream`, `aheadBy`, `behindBy` (against the branch it tracks), `mainBranch` and `behindMain` (against `origin/devel`), `lastFetched` — all as last fetched — `gitError`, `startedCommit` (the code the server runs) and `movedSinceStart`; `page` — this page's build: `version`, `commit`, `commitDate`, `dirty`, `builtAt`, `devServer`, and `relation` to the server (`same`, `page_older`, `page_newer`, `different`, `unknown`); `pageFiles` — what `frontend/dist/build-info.json` on disk came from, and its `relation`; `mismatch` — the warning About shows (`page-older`, `page-newer`, `different`, `page-files-older`) or null |
| `model` | `open`; `path` (the home folder as `~`); `section` — the File ▸ Open section it came from (`myModels`, `library`, `examples`, `references`, `demos`, `catalog:<id>`) — and `catalog`, its name; `kind` (`yours`, `library`, `example`, `reference`, `demo`, `other`); `unsavedChanges`; `viewOnlyLock`; `editRule` — which of the model's own rules makes it read only: `lock`, or a protection line in the file, `protected` or `protectedPermanently` (#1346); `protectedByLocation` with `protectedReason` (a PsyNeuLink file that can't be edited, #1225/#1305) |
| `ui` | `developerMode`; `openMenu` — `order`, `shownDevSections`, `collapsed`; `layout` — `visiblePanes` (`code`, `graph`, `bottom`, `palette`), `activeBottomTab`, `settingsOpen`, `activeSettingsSection`; `graph` — `edgeStyle`, `pointer`, `pointerSize`, `direction`, `layoutStyle`, `view` (`nested`, `flat`, `pytorch`); `keyboardOverrides` — `count` and the `ids` rebound; `walkthrough` — the running one's `id` and `step`, or null |
| `psyneulink` | `source` in words ("PrincetonUniversity/PsyNeuLink @ devel", "your checkout at ~/code/PsyNeuLink"), `kind` (`pypi`, `github`, `editable`, `unknown`), `version`, `commit`, `path` (as `~`), `editable` (a checkout), `updateStatus` — the `updates` summary of `/api/settings/info` (#1304) |
| `server` | the relevant parts of `/api/settings/info`, fetched fresh with a 3-second timeout: `versions` (PsyNeuView and its commit, PsyNeuLink, ModECI MDF), `deployment`, `health`, `features`, `githubAuth` (`source` and `hasRepoScope` only — never the user name), `updates`. When the fetch fails, `{error}` stands here instead and `app` and `psyneulink` fall back to the last answer the page saw; the call itself never fails for this |

**`activity`**, the log since the page loaded: an array of
`{t, time, kind, text, data?}` — `t` and `time` the same ISO time (the Mac
app reads `time`), `kind` one of the below — the last 2,000 entries, oldest
first, with the wait log's entries (#176) merged in. When action logging is
off (#177), the first entry is a `logging` one saying so. Which controls are
logged, and which aren't and why, is the audit:
[What the activity log records](activity-log-audit.md).

| `kind` | Recorded for |
|---|---|
| `menu` | a menu opened; an item chosen in the File, Edit, View, Tutorials or Help menu (its label); a Settings section shown; a keyboard shortcut that did something |
| `click` | a button or a tab pressed anywhere else, by its label and where it is: `Toolbar › Save`, `Bottom tabs › Run` (#177, one click listener: `frontend/src/utils/clickLog.ts`) |
| `canvas` | a node or an edge selected on the graph, or the selection cleared (#177) |
| `edit` | a change undo knows about — `Moved node a`, `Modified gain in a`, `Edited the code` — and undo and redo themselves (#177); the name of what changed, never the new text or value |
| `model` | a model opened or reopened, saved, saved as, locked or unlocked, a checkout protected (`data.path`) |
| `setting` | a setting changed: `data.key` is its inventory id (`developer-mode`, `graph-pointer`, `open-menu-sections`, `keyboard-shortcuts`, `pnl-auto-update`, `catalogs`, …) and `data.value` the new value, for non-sensitive settings only — the address reports go to is recorded as changed, never what to |
| `run`, `learn` | started, then finished with `data.outcome` (`ok`, `failed`, `cancelled`), `durationMs` and, on failure, the `reason` |
| `step` | stepping through an execution trace: step, trial, autoplay, cleared |
| `walkthrough` | started, each step, ended |
| `file` | a change seen on disk — the model's file, or PsyNeuLink's own code in a checkout — and whether it was applied or asked about first |
| `notification` | every message shown to the user, with `data.type` (`error`, `warning`, `info`, `success`) |
| `error` | a model error shown in the diagnostics bar (once per distinct error) |
| `psyneulink` | a PsyNeuLink switch requested, succeeded, failed or cancelled; Check now; the Mac app switching which PsyNeuView runs |
| `wait` | a wait from the wait log (#176): `data` has `label`, `waitKind` (`work`, `background`, `wheel`), `stop`, `durationMs`, `outcome`, `detail`, `action` and `actionCertain` |
| `logging` | the log itself (#177): `Page loaded` (so the saved copy shows a reload), or action logging being off |

**`actionLogging`** (#177): whether user actions are being recorded —
Settings ▸ General ▸ Problem reports ▸ *Keep a log of my actions for problem
reports*. Off, the `menu`, `click`, `canvas`, `edit` and `step` kinds are
neither recorded nor saved, no wait is linked to an action, and the report
says so. `run`, `learn` and `walkthrough` stay on either way, as the
setting's wording says: they are what the app did, with an outcome.

**`timeline`** (#177): this launch's actions, events, errors, messages and
waits in time order, as `{t, source, text}` — `source` one of `action`,
`event`, `error`, `message`, `wait`, `page` — built by
`frontend/src/utils/timeline.ts` from the log, the wait log (a wait is a
`start` line and a `stop` line, so a server line between them lands between
them) and the saved copy's entries from this launch's earlier page loads.
An error line carries `after: <wait> failed` when a wait had just failed,
and `likely from: <action>` for the latest action within 30 s. The Mac app
merges the server log's lines in, marked `server`, converts every time to
local time and writes `timeline.txt`; the page's lines read on their own in
a report from an older app or the About download.

**`previousActivity`** (#177): the previous launch's saved log, the same
shape as `activity`, or empty; `savedActivityError` says why the saved copy
couldn't be read, when it couldn't. The copy lives under
`~/.psyneuview/activity-log` (`backend/app/services/activity_log.py`),
this launch's file and the previous launch's, each capped at 2 MB, written
in batches by `frontend/src/utils/activitySaver.ts`.

**`recentErrors`** (#633): the last 20 model errors (opening, editing,
previewing, running, learning), newest first, from `GET /api/errors/recent`,
with the PsyNeuView and PsyNeuLink versions. Each has its full traceback:
`frames` (each marked `owner`: `psyneuview`, `psyneulink`, `model`,
`python`, `library` or `other`), `raisedIn` (whose code raised it), `where`
(the model file's name and line), `chain` (the exceptions that led to it)
and `text` (Python's layout, each frame tagged `[PsyNeuLink]` and so on).
Of the model's own code only the line the error happened at is kept; paths
are cut to `psyneulink/…`, `app/…` or the file's name
(`backend/app/services/error_details.py`). `{error}` when the server couldn't
be asked. The page shows the same traceback under "Show details" beside the
error, with Copy.

**Scope.** Only PsyNeuView and PsyNeuLink: their state, settings, installs
and the system they run on. Names and paths are recorded, never a model's
source or any file's contents; the home folder is always `~`; nothing
personally identifiable (no names, no addresses, no GitHub user name); and a
value whose key looks like a token, password or secret is never recorded.
These rules are applied in one place, on the way into the log and on the
whole snapshot as it is returned, so a caller cannot forget them.

### The start-up phases: `PNV-START` lines

While the backend starts, the Mac app's starting window shows the real steps
with their times instead of one spinner
([PsyNeuView-MacApp#232](https://github.com/jonhanke-nam/PsyNeuView-MacApp/issues/232)).
The backend reports each step as one line on its **stdout**, flushed at once,
and the app parses them (`app/services/startup_phases.py`):

```
PNV-START <phase> <event> [elapsed=<seconds, one decimal>] [detail=<url-encoded text>]
```

`<event>` is `begin`, `end` or `skip`. `elapsed` is on `end` only (on
`skip`, no time was spent). `detail` is optional, URL-encoded with nothing
kept safe (`%20` for a space, `%3A` for a colon, and so on), so the line
always splits into fields on single spaces. A step that failed ends with a
`detail` that starts with `failed` (`detail=failed`, or
`detail=failed%3A%20<why>`); the start goes on regardless.

The phases, in order, each with a `begin` and then an `end` or a `skip`:

| Phase | What it is | `skip` means |
|---|---|---|
| `migrate` | moving working copies and layouts from where older versions kept them (#1319, #1321) | — |
| `pnl-update` | installing a PsyNeuLink update the last session marked ready (#1304); checkouts set to pull on launch are pulled here too, and then the line is an `end` with `pulled N checkout(s)` in its detail | nothing to install: `no update ready`, `automatic updates are off`, `already installed`, or `update checks are off in this process` |
| `import-psyneulink` | the model runner importing PsyNeuLink: from spawning the worker to its ready signal, which it prints right after `import psyneulink` (the interpreter's own start, well under a second, is inside this) | the runner was already running in this process (a reload or a test harness) |
| `warm-worker` | the rest of the model runner's warm-up after that signal: next to nothing today, since the runner is ready once PsyNeuLink is imported; the step exists so later warm-up work has a place | — |
| `ready` | one line, `PNV-START ready end elapsed=<total>`, written the moment uvicorn can answer `/health`; its `elapsed` is the whole start, counted from when the process began (from the OS when `psutil` is importable, else from the backend's first import) | — |

A start on a warm Mac, for example:

```
PNV-START migrate begin
PNV-START migrate end elapsed=0.0
PNV-START pnl-update begin
PNV-START pnl-update skip detail=no%20update%20ready
PNV-START import-psyneulink begin
PNV-START import-psyneulink end elapsed=1.6
PNV-START warm-worker begin
PNV-START warm-worker end elapsed=0.0
PNV-START ready end elapsed=2.1
```

Before the first phase line the backend prints one plain line saying what
is running (#1356), for whoever reads the log; it doesn't start with
`PNV-START`, so the parser passes over it:

```
PsyNeuView 0.5.15 running from your checkout at ~/Documents/PsyNeuView (devel, abc1234)
PsyNeuView 0.5.15 running from the version included with the Mac app (~/Library/Application Support/PsyNeuView/psyneuview-0.5.15)
```

The same events go to the normal log in plain words ("Loading PsyNeuLink in
the model runner: done in 1.6s"), so the Logs window reads naturally. Nothing
in the reporter can fail a start: a stdout that is closed, or a line that
can't be formatted, is logged and skipped. `backend/tests/test_startup_phases.py`
pins the format, the context manager and the order the lifespan emits them in.

## Reporting a problem (Mac app)

When something goes wrong in the Mac app, **Help ▸ Report a Problem…** gathers
what the PsyNeuView team needs into one folder, without Terminal or accounts
([PsyNeuView-MacApp#202](https://github.com/jonhanke-nam/PsyNeuView-MacApp/issues/202)).
It is also a button in the **Logs** window, and on the starting window when
PsyNeuView doesn't start. The report screen lives in the Logs window, one of
the allowed native windows, so it works even when PsyNeuView can't start.

**What's collected.** Your description of what happened and, optionally, what
you expected. (PsyNeuView's `/api/settings/info` carries, under `updates`,
whether PsyNeuLink is current, when that was last checked and how the last
automatic update went, and `/api/settings/pnl-updates` the full record with
each checkout's — for the report to include, #1304; PsyNeuView-MacApp#208.) Then a **screenshot of the app window**, taken by the app (no
screen-recording permission), plus any you add; the **versions** of the Mac
app, PsyNeuView and PsyNeuLink (with its source), and **where PsyNeuView runs
from**; the **startup and update outcome** (how this launch's start went, the
step-by-step checklist with times, and the last move to the PsyNeuView
included with the app); the **last 500 log lines**; and the **macOS version
and Mac model**. Each item has a checkbox and a **View** button, so you see
exactly what will be saved and can leave anything out.

**What the page adds.** When the PsyNeuView page is open, the report also
asks it for its [diagnostics](#diagnostics-window__pnvdiagnostics): a
snapshot of the page's state — the open model and where it came from,
developer mode, the layout, the walkthrough and its step, which PsyNeuLink —
and the activity since launch: menu commands, models opened and saved,
settings changed, runs and learning with their outcome, file changes seen on
disk, every message shown ([#1287](https://github.com/jonhanke-nam/PsyNeuView/issues/1287),
PsyNeuView-MacApp#208). Names and paths, never a model's contents. In a
browser, the same file comes from **Settings ▸ About ▸ Download
diagnostics**; attach it to what you send.

**What's removed.** Tokens and passwords, always: GitHub tokens, credentials
in links (`https://x-access-token:…@github.com`, `https://user:password@…`),
`Authorization` headers, and anything after `token=` or `password=`. Your home
folder is shown as `~`. Screenshots are saved as taken, so check them with
**View**.

**The folder.** **Save Report** writes it to Downloads, with a `.zip` of it
beside it, and shows it in Finder. Its name is the report's reference; quote
it if you write about the problem later.

```
PNV-debugging-2026-10-06_14-03-22/
    report.md           a readable summary, your description first
    screenshot-1.png    the app window (and any you added)
    logs.txt            the last 500 log lines
    diagnostics.json    the same facts, for tools
PNV-debugging-2026-10-06_14-03-22.zip
```

**Sending it.** After saving, the screen says where to send it and offers
**Copy summary** (a short text version for a chat message), **Share…** (the
macOS share sheet: Mail, Messages, AirDrop, and Slack or Teams if installed,
with the report attached), **Email** (your default mail app, Mail or Outlook,
with the report attached and addressed) and **Gmail** (Gmail in your browser
with the summary filled in; a link can't attach files, so attach the folder
from Downloads there). With developer mode on, it also offers **Open as GitHub
issue**, prefilled; drag the screenshot in.

Two settings in **Settings ▸ Problem reports** (a section listed only inside
the app) choose how:

- **Send reports with**: *Ask each time* (every way, the default), *Mail app*,
  *Outlook* or *Gmail*. The screen leads with your choice; if it isn't
  available (no mail app set up, or Outlook isn't your default mail app), it
  says so and offers the other ways.
- **Send to**: the address reports go to. Empty means the PsyNeuView team's
  contact, shown in the field.
