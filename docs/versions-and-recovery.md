# Versions and recovery

PsyNeuView can keep earlier versions of each model for you, so nothing you
had is ever lost: not by a Save, an autosave, a change from the graph, the
assistant, or a crash. These versions (checkpoints) are **separate from your
files**: PsyNeuView stores them in its own folder, never in your project
folder, and never writes them over your `.py`. Your file changes only when
you save, as always ([Saving, autosave and undo](saving-autosave-and-undo.md)).

## Turning it on

Automatic versions start **off**. The first time you edit a model, a small
card at the bottom right asks once:

> **Keep automatic versions of your models so nothing is lost?** They're
> stored by PsyNeuView, never in your project folder. [Not now] [Yes]

It doesn't take the keyboard, so you can keep typing and answer when you
like. Your answer is remembered and the question isn't asked again. The
switch is in **Settings ▸ General ▸ Model files ▸ Versions ▸ Keep automatic
versions**, whatever you answered.

![The one-time question, at the bottom right while you edit](assets/versions-and-recovery/consent.png)

## When a version is kept

While automatic versions are on:

- **While you edit**: every 5 minutes (a setting, 1 to 60), if the code
  changed since the last version. Code that doesn't build is kept too, and
  marked "didn't build".
- **Just before anything replaces the file**: Save and autosave, Revert to
  a save, a change made from the graph or the Inspector (adding or removing
  a node, a projection, learning, a controller or a port, a parameter, a
  name), a change the assistant makes, resetting a demo or reference model,
  converting the file, and reloading a file that changed on disk.
- **Before Restore** puts another version in the editor.
- **When you leave a model with unsaved changes** (opening another, or
  closing the window), so they can be offered back.

And whether or not automatic versions are on, **File ▸ Save a version…**
keeps the code in the editor under a name you give it, such as "before
adding learning". A named version is kept until you delete it.

Identical versions are stored once, and everything is compressed. Keeping a
version never makes Save or typing wait: it is stored in the background.

## File ▸ Versions…

**File ▸ Versions…** (also **Versions…** at the top of Edit ▸ History…)
lists the model's versions, newest first: when ("3:42 PM, 12 min ago"),
why ("Before save", "While editing", or its name), whether the code built,
and how many lines changed since the version before.

Select one to see how the code in the editor differs from it. Then:

- **Restore** puts that version's code in the editor, and its **layout** and
  **element names** back beside your model. Its trained weights come back
  only if you tick **Also restore trained weights** (off by default). What
  you had is kept first, as a version and as a step in History, so **one
  ⌘Z** brings back the code and the layout together. The code is written to
  your file only when you save (or by autosave, when it is on).
- **Open as a copy…** writes the version as a new file beside your model,
  named like `my_model_version_2026_12_10_1542.py`, with its layout and
  element names (and trained weights, if ticked), and opens it.
- **Rename…** gives it a name (a named version is never removed
  automatically). **Delete…** removes it.

![File ▸ Versions…: the list on the left, and the editor compared with the selected version](assets/versions-and-recovery/versions-panel.png)

## Recovering unsaved changes

If PsyNeuView or your computer stops while a model has unsaved changes, the
latest version kept while you were editing still has them. When you open the
model again and that version is newer than the file and different from it,
a card offers it back:

> **Recover unsaved changes from 3:42 PM?** [Keep the file as is] [Show differences] [Recover]

- **Recover** puts the changes in the editor (not yet saved; one ⌘Z takes
  them out again).
- **Show differences** opens Versions on them.
- **Keep the file as is** leaves everything as it is and doesn't offer them
  again. They stay in Versions.

![The recovery card when a model opens with unsaved changes](assets/versions-and-recovery/recovery.png)

## How many are kept

Like Time Machine: **all** versions from the last hour, then **one per
hour** for a day, then **one per day** for 30 days, and at most **100 MB
per model**, the oldest going first. Named versions are never removed
automatically, and neither is a model's newest version. All of these are in
**Settings ▸ General ▸ Model files ▸ Versions**, shown while automatic
versions are on, with the folder they are in and **Delete all versions of
this model…**.

![Settings ▸ General ▸ Model files ▸ Versions](assets/versions-and-recovery/settings.png)

## Where they are

In `~/.psyneuview/checkpoints/`, a folder per model named after the file and
a hash of its path. The model's path is recorded, so when Move My Project
Folder moves your models, their versions follow; a model moved or renamed
outside PsyNeuView is recognized by its content the next time it's opened.
Nothing is ever written into your project folder, nothing is sent anywhere,
and files of a PsyNeuLink that PsyNeuView manages (which can't be edited
here) are never stored.

If a version can't be kept (a full disk, say), PsyNeuView says so once.
Editing and saving carry on as before.

## On the shared hosted PsyNeuView

The hosted PsyNeuView is one server shared by several people, so versions
are off there and the question is never asked. **File ▸ Versions…** and
**Save a version…** are grayed out and say why, and Settings says
"Versions aren't kept on the shared hosted PsyNeuView."

## The Save button

The toolbar has a **Save** button only with **Settings ▸ Appearance ▸ Toolbar ▸
Show Save button** on; it is off by default. **File ▸ Save**, **⌘S** and the
orange unsaved dot beside the model name are always there, and pointing at the
dot says how to save.

Tracking: [#722](https://github.com/jonhanke-nam/PsyNeuView/issues/722).
