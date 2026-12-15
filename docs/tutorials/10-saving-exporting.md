# Saving & exporting a model

How to persist your work and share it in other formats.

> **What you need:** a model loaded with some changes to save.

---

## 1. Save your changes

An orange dot beside the model's name means there are unsaved changes. Press
**⌘S / Ctrl+S**, or choose **File ▸ Save**, to write the model back to its
file: the dot goes, and File ▸ Save greys out until you make another change.
For a **Save** button in the toolbar as well, turn on Settings ▸ Appearance ▸
Toolbar ▸ **Show Save button**; the picture has it on.

![Unsaved changes — the Save button is active](assets/saving/01-unsaved-changes.png)

## 2. Save a copy, or export to another format

**Save a copy as…** opens one dialog that handles both saving a copy and
exporting. Pick a **Format**:

- **PsyNeuLink source (.py)** — a standalone Python copy that becomes the active
  file.
- **PsyNeuView Project (.pnlproject)** — the model bundled with its layout and
  labels, so the curated view travels with it.
- **MDF (YAML)** / **MDF (JSON)** — export to the ModECI Model Description Format
  for use in other tools.

![The Save a copy as… dialog with format options](assets/saving/02-save-copy-dialog.png)

## 3. Keep versions

PsyNeuView can keep earlier versions of your model for you, outside your
project folder. **File ▸ Save a version…** keeps the code in the editor under
a name ("before adding learning"); **File ▸ Versions…** lists the versions,
compares one with the editor, and can **Restore** it (one ⌘Z takes that
back) or open it as a copy.

![File ▸ Save a version… and Versions…](assets/saving/03-file-menu-versions.png)

Automatic versions (every few minutes while you edit, and just before
anything replaces the file) are off until you say yes; the first edit asks
once. More in [Versions and recovery](../versions-and-recovery.md).

![File ▸ Versions…, with the editor compared with a saved version](assets/saving/04-versions-panel.png)

---

## What you can expect

- [x] **Save** writes changes back to the model's file; it's disabled when there's
      nothing to save.
- [x] **Save a copy as…** writes a `.py` copy or a `.pnlproject` bundle, or
      exports **MDF (YAML/JSON)**.
- [x] A project bundle keeps your **layout and labels** with the model.
- [x] **Save a version…** keeps the editor's code by name, and **Versions…**
      lists it with a comparison against the editor. Neither writes your file.

> Prefer **YAML** over JSON when you want a human-readable export.

---

## Further reading

PsyNeuView visualizes the model; for the underlying concepts and full API, see the PsyNeuLink docs on [model serialization](https://princetonuniversity.github.io/PsyNeuLink/Composition.html) and the [MDF format](https://mdf.readthedocs.io/).

## How this tutorial stays accurate

```bash
cd frontend
npm run tutorials:capture
```

**Validated by:** [`frontend/e2e/tutorials/saving.tutorial.spec.ts`](https://github.com/jonhanke-nam/PsyNeuView/blob/devel/frontend/e2e/tutorials/saving.tutorial.spec.ts)
**Tracking:** #687 (under the tutorials umbrella #662); MDF interop #88; versions #722
