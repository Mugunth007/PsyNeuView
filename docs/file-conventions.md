# PsyNeuView File-Type Naming Convention

> **See first:** [`file-handling.md`](./file-handling.md) is the top-level model
> for how PsyNeuView treats files (the four verbs, the formats matrix, where
> files live). This document is the lower-level **classifier** reference it
> points to — the extension + content-sniffing algorithm that answers "what is
> this file?".

This document defines the file-type naming convention used by PsyNeuView and
the algorithm used to classify user-supplied files. The canonical implementation
lives in [`backend/app/services/file_types.py`](https://github.com/jonhanke-nam/PsyNeuView/blob/devel/backend/app/services/file_types.py)
(`classify_file()` / `classify_upload()`); every route that accepts user file
input should delegate to that module rather than checking extensions inline.

See also: issue [#91](https://github.com/jonhanke-nam/PsyNeuView/issues/91).

## Why we need a convention

PsyNeuView accepts several different file formats:

- PsyNeuLink Python sources
- PsyNeuView project bundles
- MDF (Model Description Format) models, in JSON or YAML

The MDF spec (ModECI MDF v0.4) does not define a dedicated file extension —
it ships as plain `.json` or `.yaml`. Those generic extensions collide with
every other JSON / YAML payload in the world, so extension alone cannot tell
us whether a file is meant to be loaded as MDF, a PsyNeuView project manifest,
a config file, or something else entirely.

Our convention is **defense-in-depth**: a *compound extension* gives a clear
hint to humans and tools, and a *content sniff* makes the classification
authoritative regardless of how the file was named.

## Naming table

| Format               | Canonical extension | Also accepted          | Notes                                         |
| -------------------- | ------------------- | ---------------------- | --------------------------------------------- |
| PsyNeuLink Python    | `.py`               | —                      | Source executed by the warm sandbox.          |
| PsyNeuView project   | `.pnlproject`       | —                      | Zip archive containing `manifest.json`.       |
| PsyNeuView layout    | `.pnlview.json`     | —                      | Sidecar: node positions. See [Sidecars](#sidecars). |
| PsyNeuView element names | `.elements.yaml` | `.labels.yaml` (before #459) | Sidecar: element-name overlays. See [Sidecars](#sidecars). |
| PsyNeuView index     | `.psyneuview.json`  | —                      | Sidecar: which variant is active. See [Sidecars](#sidecars). |
| PsyNeuView trained weights | `.weights.yaml` (+ `.weights.npz`) | — | Sidecar: weights saved from the Learn tab (#672). See [Sidecars](#sidecars). |
| MDF JSON             | `.mdf.json`         | bare `.json` (sniffed) | ModECI MDF model serialized as JSON.          |
| MDF YAML             | `.mdf.yaml`         | `.mdf.yml`, bare `.yaml` / `.yml` (sniffed) | ModECI MDF model serialized as YAML. **Preferred for human-readable export.** |

YAML is the preferred default for human-readable MDF exports; JSON is offered
for tools that demand it.

## Sidecars

A model is one `.py` file. Everything PsyNeuView adds — where the nodes sit, what
the elements are called, which variant is open — lives in **sidecar** files
beside it, so the model stays an ordinary PsyNeuLink script that runs without
PsyNeuView.

| Suffix | Holds | Written by |
|---|---|---|
| `.pnlview.json` | Node positions and viewport, and per-node view settings: dragged ports, hand-shaped edges, a node's values shown as a list or a grid (`valueViews`) | Moving a node, or `POST /api/model/save-layout` |
| `.elements.yaml` | Element names: names for the elements of a port's or node's value (`element_names`, `value_element_names`), and a port's display name | Editing element names or a port's display name |
| `.psyneuview.json` | Which layout / settings variant is active | Switching variants |
| `.weights.yaml` | Trained weights: each learnable projection's matrix, keyed by projection name, with the PsyNeuLink and PsyNeuView versions, the model's source hash, epochs, learning rate, date and final loss. Over 10,000 numbers in all, the matrices go to a `.weights.npz` beside it, which the YAML names | Learn tab ▸ Save trained weights |

The suffixes are defined once, in `backend/app/services/sidecar_index.py`
(`LAYOUT_SUFFIX`, `SETTINGS_SUFFIX`, `INDEX_SUFFIX`). The trained-weights
suffixes are in `backend/app/services/trained_weights.py`, and every kind is
listed in `SIDECAR_SUFFIXES` (`sidecar_placement.py`), which is what places,
lists and copies them.

### Trained weights (#672)

Learned weights live in the app's memory for the session: every Run and Learn
of the model uses them until *Reset to the code's weights* or the app quits.
*Save trained weights* in the Learn tab keeps them in `<model>.weights.yaml`,
placed like any sidecar and shown in the code editor's file list (the "+1
file" badge). Opening a model that has one shows a strip, "Trained weights
saved on <date> (N epochs)", with *Use trained weights* and *Start from the
code's weights*; nothing is applied without the answer. Saved weights are
matched to the model by projection name and shape, and any that don't fit
(the code changed since) are skipped and listed. Writing trained weights
into the code (`matrix=`) is not offered: the sidecar keeps the code as the
user wrote it.

### The element-names file and its old name (#459)

The element-names file was `<model>.labels.yaml` until #459. PsyNeuLink's own
labels (`input_labels_dict`, `output_labels_dict`) name whole port values, and
own the word "labels"; this file names the *elements* of a value, so it is now
`<model>.elements.yaml`, and its `value_labels` key is `value_element_names`.

- **The old names are read for good:** `.labels.yaml` files (and named
  variants `<model>.<name>.labels.yaml`) and the `value_labels` key.
- **Nothing is renamed behind your back.** A model that has only the old file
  keeps it: it is read and written where it is, and renaming a variant keeps
  its suffix. Only a file that doesn't exist yet gets the new name.
- **Where both exist, the new one is used,** and the old one is left alone.
- Opening a Reference Model never puts the shipped `.elements.yaml` beside a
  working copy's older `.labels.yaml`, and Save a copy replaces (with your
  consent, like any file in the way) an old-named file at the destination
  rather than leaving it behind a new one.

### Named variants

A model can carry several layouts. The default is unsuffixed; a named variant
inserts its name before the suffix, and **the name on disk *is* the variant
name** — it is recovered by parsing the filename, not from an index.

```
stroop_reference_with_lc.py                    the model
stroop_reference_with_lc.pnlview.json          default layout
stroop_reference_with_lc.1.pnlview.json        layout variant named "1"
stroop_reference_with_lc.elements.yaml         element names
stroop_reference_with_lc.psyneuview.json       index — which of the above is active
```

`.psyneuview.json` is an index, not content: it records which variant is active,
so switching variants does not rewrite any layout.

### Where they are written

Beside the `.py` when a sidecar already exists there; otherwise in a hidden
`.psyneuview/` directory next to it (#927). **`.psyneuview/` is gitignored**, so
a sidecar meant to ship with a bundled model has to be lateral — this bit twice
while authoring the curated reference-model layouts, which were silently written
somewhere they could never be committed.

### When these pile up in a checkout

Until #1319, `backend/` — the working directory when the app runs — was also
where the working copies of Reference Models and Demos went, with every sidecar
written beside them, so each one a session opened landed in the checkout as an
untracked file. They now go to `~/.psyneuview/working-copies` (or
`PSYNEUVIEW_WORKING_DIR`), and copies left in `backend/` from before are moved
there when the backend starts — except files git tracks, which are left alone
([where things live](where-things-live.md#working-copies-of-included-models)).
Anything else that lands in the checkout is still nobody's deliberate work, and
nothing clears it.

That is untidy until one of those names becomes *tracked* upstream, which happens
whenever a scratch model is promoted into the repo. Then the checkout stops
fast-forwarding and quietly serves stale code (#1134).

Git handles the two populations in opposite ways, and the difference decides what
is safe to do about them:

| | on checkout | your local copy |
|---|---|---|
| untracked | merge is refused, files are named | survives |
| **ignored** | overwritten, no message | **destroyed** |

This is why the artifact *shapes* (`*.pnlview.json`, `*.elements.yaml`, `*.labels.yaml`) are not
gitignored wholesale. Ignoring them would silence the refusal that currently
protects a sidecar holding positions someone dragged by hand. Only specific
working copies whose pristine original lives elsewhere in the repo are listed by
name in `.gitignore`.

To see what a sync would touch before running it:

```bash
python3 scripts/check_anchor_collisions.py --scope backend/
```

It separates copies that are byte-identical to the incoming version, which are
safe to delete, from those holding content the ref does not have — and it reports
the ignored files too, which git would otherwise replace without saying so.

### Precedence

For a bundled reference model the layout resolves user → curated → auto (#1008):
a user's layout is never overwritten by the shipped one, the shipped one seeds
only when absent, and with neither the auto-layout runs.

**When the shipped layout is newer** (#524). A user's layout kept this way
can be an older arrangement than the one PsyNeuView now ships. When the
saved default layout of a Reference Model's working copy, or of the Library
model declared as that Reference Model, places things differently from the
shipped one, and the shipped one is the newer file, opening the model shows a
strip above the canvas: "This model's layout was saved on Oct 6; the
reference layout has since been updated", with **Use the updated layout**,
**Keep mine** and ×. Nothing changes without an answer:

- *Keep mine* records the answer in `.reference-layouts.json` in the
  working-copies folder (keyed by the layout file, holding the shipped
  layout's hash), so it isn't asked again until the shipped layout changes;
- *Use the updated layout* saves the user's layout as the named layout
  `Mine-<date>` (in the code editor's Layout list) and puts the shipped one in
  its place, keeping the lock and value-display settings;
- × hides it until the model is next opened.

It isn't asked while a named layout is the active one, or when the user's
layout was saved after the shipped one (`backend/app/services/reference_layout.py`).

## Which model is open: the title and the file name (#422)

Every model has two names:

- the **title**, the name File ▸ Open shows: "Stroop — Bidirectional
  (Cohen & Huston 1994)". For a Reference Model it is `title` in
  `REFERENCE_MODELS` (`backend/app/api/routes.py`). A Library model that a
  Reference Model is declared as (`library` in `REFERENCE_MODELS`) has the
  same title, so one model has one name everywhere. Any other Library model,
  example or demo has a title made from its file name;
- the **file name**: `Cohen_Huston1994.py`. For a Reference Model, `name` in
  `REFERENCE_MODELS` is the file name without `.py`.

The user's own file has no title: its file name is its name.

This was called the model's "label" until #459, which keeps "labels" for
PsyNeuLink's own (`input_labels_dict`, `output_labels_dict`).

The server works out which model a file is from its path, and returns it
with every open (`identity`: title, file, source, path) and from
`GET /api/model/identity`. The toolbar never guesses from the file name.

### The toolbar title

Two lines, within the toolbar's usual height: the title on top, and below it
one quiet line of small gray words (#599):

- the file name (for the user's own file, its folder, shortened to its last
  two names; for a project bundle, the bundle's file name);
- where it comes from: Reference Model, PsyNeuLink Library, PsyNeuLink
  Examples, Demo Model or project bundle. Nothing for the user's own file,
  whose folder says it;
- **read only**, when the model can't be edited, whatever the reason.

For example: `Cohen_Huston1994.py · PsyNeuLink Library · read only`.

**What needs attention** stands beside the title, as colored words: the
unsaved dot, autosave that is paused, waiting or didn't save, and "Editing
PsyNeuLink" for a file in your own PsyNeuLink checkout that you can edit.
Clicking either of the last two opens the model card. Everything else about
the model is information, not an alert, and is in the card.

**The tags** (#522) are off by default. **Settings ▸ Appearance ▸ Toolbar ▸
Show tags beside the model name** brings them back: the source as a tag on
the second line (Reference, Library, Example, Demo or Your file), and beside
the title the file's format, read only, the PsyNeuLink source and autosave.
They are compact chips in words, in two rows beside the title's two lines,
one badge to a row and each centered on its line ("Python script · not
standard format" by the model's name, "PsyNeuLink from GitHub · read only" by
the file name); a third badge starts a second column. They never change the
toolbar's height.

**The title wins the toolbar's space** (#522). When the badges in their full
words would leave the title less than it needs to show in full, they switch
to their compact words first ("Python script", "GitHub · read only"; the full
words stay in the hover text and the accessible name), and only then is the
title shortened. The Mac app's update notice ("Updated to …", "… is
available") is not in the toolbar while a model is open: it sits at the
right end of the model's bar under the toolbar, beside "Watching for
changes". So at the common window widths (1440, 1728 and 2000 px) a
Reference Model's title shows in full: "Conflict Monitoring — Stroop
(Botvinick et al. 2001)", "Stroop — Bidirectional (Cohen & Huston 1994)" and
"TD Learning / dopamine (Montague, Dayan & Sejnowski 1996)" do at 1440 px
(`e2e/toolbar-title-room.spec.ts`); at 1280 px the longest of them is
shortened.

**When space still runs out**, the title is shortened, keeping its start,
which is what tells two models apart, in this order:

1. its start and its whole author/year end, when that keeps at least 16
   characters of start: "Stroop — Bidirect… (Cohen & Huston 1994)";
2. its start and its author/year end cut to first author and year, when that
   keeps at least 10: "Stroop — Bidirection… (Cohen 1994)";
3. its start alone: "Stroop — Bidirect…";
4. for a title with no author/year end, its start and its last characters.

The title is never hidden: it keeps at least 120 px, and the folded badges
are cut off before it goes below that. The title never wraps and never
changes the toolbar's height.

Each line is fitted on its own. The second drops the source first, then
shortens the file name (or folder), and never drops "read only".

The full name and path are on hover, and everything is in the **model card**
a click on the title opens (`frontend/src/components/layout/ModelCard.tsx`).
It starts with **whether you can edit the model**, and if not, why, with the
button that helps: Unlock this model, Save a copy as…, or Allow edits to this
checkout. Then the format, the title, where it came from, autosave (with
Autosave settings…), the file and full path with Copy path, the working copy
and the file it was made from, and the PsyNeuLink in use. The window or tab
title is the model's title.

The model card says the file's **format** in plain words (#523): "Standard
format" for a file that starts with the `# PsyNeuLink Model File` header,
otherwise "Python script", with what that means (it opens, runs and edits as
usual; where PsyNeuView can't follow the code an edit may be view only, and
Model Diagnostics lists any) and Convert to Standard Format, which asks first
and keeps the original as `.original.py`. Convert isn't offered for a file
that is read only: save a copy and convert that. It was once an orange
FREE-FORM tag in the toolbar, which read like a warning and said nothing until
hovered (`frontend/src/utils/modelFormat.ts`).

### One model, one file name

A model is named by its file name, so two different models never share one,
compared ignoring case (a Mac's file system does):

- no two Reference Models, and no Reference Model and demo, share a file
  name or a label;
- a Reference Model shares a file name with a PsyNeuLink Library model only
  when it is declared as that model (`library` in `REFERENCE_MODELS`; it is a
  pinned copy of it). An undeclared match fails CI
  (`backend/tests/test_model_names.py`);
- when a PsyNeuLink source is cloned or switched to, model files in it that
  share a name (in its Library and `Scripts/Examples`, or with a Reference
  Model they are not) are named in the install log and in a one-time notice,
  which also goes in the activity log. PsyNeuView never quietly picks one
  (`backend/app/services/model_names.py`).

### Working copies: a folder per source

Opening an included model makes a working copy, the file that is edited and
saved. Each source has its own folder inside the working-copies folder
(`~/.psyneuview/working-copies`, or `PSYNEUVIEW_WORKING_DIR`), so two models
with the same file name never share a working copy:

| Opened from | Working copy |
|---|---|
| Reference Models | `reference-models/<file>` |
| Demos | `demos/<file>` |
| PsyNeuLink examples (from GitHub or PyPI) | `psyneulink-examples/<source>/<file>`, for example `PrincetonUniversity-PsyNeuLink@devel` |
| A walkthrough | `tutorials/<id>/<file>` (fresh each time) |

Reopening a Reference Model or an example keeps your edits; putting it back
is asked for (File ▸ Reset this reference model). Copies an older version left directly in
the working-copies folder move into their source's folder at start: copied,
checked byte for byte, then removed. One is never overwritten: a copy that
differs from one already there stays where it is, and the conflict is
recorded (`working_copies_last_separation` in the preferences file). A Recent
entry for the old place opens the moved copy.

## Detection algorithm

Implemented in `classify_file()`:

1. **Existence check.** Missing path or non-regular file ⇒ `UNKNOWN` with a
   descriptive `error`.
2. **Extension fast hint.** Inspect the filename:
   - `.py` ⇒ `PNL_PYTHON` (definitive — no syntax check at this layer).
   - `.pnlproject` ⇒ candidate `PNLPROJECT`, must be content-verified.
   - `.mdf.json` / `.mdf.yaml` / `.mdf.yml` ⇒ candidate MDF, *compound hint*.
   - Bare `.json` / `.yaml` / `.yml` ⇒ candidate MDF, *no compound hint*.
   - Anything else ⇒ `UNKNOWN` with an "unsupported extension" error.

   Compound extensions are checked before the bare ones; otherwise
   `model.mdf.json` would match `.json` first.
3. **Content sniff.**
   - `PNLPROJECT`: open as zip, require a `manifest.json` member.
   - MDF candidates: delegate to `modeci_mdf.utils.load_mdf()` — if the model
     loads without raising, the file is valid MDF.
4. **Disagreement handling.**
   - **Compound MDF extension + content fails to parse** ⇒ explicit `error`
     ("`...` has an MDF extension but its content could not be parsed as MDF").
     This is a hard failure, not a silent reclassification — if the user
     named it `.mdf.json` they meant it.
   - **Bare `.json` / `.yaml` + content IS valid MDF** ⇒ accept as MDF, but
     attach a `warning` suggesting the user rename to the compound form for
     clarity.
   - **Bare `.json` / `.yaml` + content is NOT MDF** ⇒ `UNKNOWN` with an
     error. PsyNeuView only accepts bare JSON/YAML if it parses as MDF.
   - **`.pnlproject` that is not a valid bundle** ⇒ `UNKNOWN` with an error.

The result is a `Classification` dataclass:

```python
@dataclass
class Classification:
    file_type: FileType            # the resolved type, or UNKNOWN
    warnings: list[str] = []       # soft hints (e.g. "consider renaming")
    error: str | None = None       # populated only on UNKNOWN
```

`Classification.ok` is `True` iff `file_type is not UNKNOWN and error is None`.

## Examples

| Filename             | Content        | Result                                                                  |
| -------------------- | -------------- | ----------------------------------------------------------------------- |
| `model.py`           | (any)          | `PNL_PYTHON`, ok                                                        |
| `tiny.pnlproject`    | zip + manifest | `PNLPROJECT`, ok                                                        |
| `tiny.pnlproject`    | not a zip      | `UNKNOWN`, error: "...not a valid project bundle"                       |
| `model.mdf.json`     | valid MDF      | `MDF_JSON`, ok, no warnings                                             |
| `model.mdf.json`     | invalid MDF    | `UNKNOWN`, error: "...MDF extension but content could not be parsed"    |
| `model.mdf.yaml`     | valid MDF      | `MDF_YAML`, ok                                                          |
| `model.mdf.yml`      | valid MDF      | `MDF_YAML`, ok                                                          |
| `model.json`         | valid MDF      | `MDF_JSON`, ok, warning: "consider renaming to `.mdf.json`"             |
| `config.json`        | not MDF        | `UNKNOWN`, error: "bare .json/.yaml accepted only if valid MDF"         |
| `model.yaml`         | valid MDF      | `MDF_YAML`, ok, warning: "consider renaming to `.mdf.yaml`"             |
| `image.png`          | (any)          | `UNKNOWN`, error: "Unsupported file extension"                          |

## Using the classifier

Every code path that ingests a user file should funnel through one of:

- `classify_file(path)` — for files already on disk (e.g. the
  `/api/model/load` endpoint that takes a `file_path`).
- `classify_upload(filename, content_bytes)` — for in-memory multipart
  uploads. Internally writes a temp file and calls `classify_file`.

The handler should:

1. Call the classifier.
2. If `result.file_type is UNKNOWN`, return HTTP 400 with `result.error`.
3. Otherwise dispatch to the format-specific loader keyed off
   `result.file_type`.
4. Surface `result.warnings` to the user (e.g. as a non-blocking notification)
   so the rename hint actually reaches them.

## Adding a new format

When introducing a new accepted file format:

1. Add a member to the `FileType` enum.
2. Add the canonical extension (and any accepted aliases) to the extension
   tables in `file_types.py`.
3. Add a content-sniff helper if the extension is ambiguous; otherwise the
   extension can be definitive (like `.py`).
4. Update this document's naming table and the algorithm description.
5. Add tests in [`backend/tests/test_file_types.py`](https://github.com/jonhanke-nam/PsyNeuView/blob/devel/backend/tests/test_file_types.py) covering: canonical
   extension + valid content; canonical extension + invalid content; any
   sniffable bare-extension cases; and the unsupported-extension error path.
