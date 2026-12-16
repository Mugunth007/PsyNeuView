# What each view is computed from

The dependency map behind "nothing left out of sync"
([#674](https://github.com/jonhanke-nam/PsyNeuView/issues/674)), in the spirit
of marimo: every derived view knows what it was computed from. When one of
those inputs changes, the view either **recomputes** (when that is cheap and
safe) or is **marked out of date**: its old values stay on screen, dimmed, with
a short note saying what changed and one action to bring it up to date.
**Undo** back to the state it was computed from makes it current again.

The principle itself is in [`docs/design-principles.md`](../design-principles.md),
section 1.

## The inputs

Each input has a **version**: a short hash, or a name.

| Input | Version | Kept by |
|---|---|---|
| **code**: the model's source | hash of the source text (`cachedSourceHash`, hashed after edits pause) | the model store |
| **composition**: the one chosen in a file with several | its name | the model store |
| **inputs**: the trial set the Run panel sends | hash of the inputs as sent (numbers or labels) | the Run panel publishes it |
| **runSettings**: execution mode, number of trials | hash of both | the Run panel publishes it |
| **weights**: the weights in use ([#672](https://github.com/jonhanke-nam/PsyNeuView/issues/672)) | `code` for the code's own; otherwise a hash of learned or saved, when trained and for how many epochs | the trained-weights store publishes it ([#724](https://github.com/jonhanke-nam/PsyNeuView/issues/724)) |
| **learnSettings**: the Learn panel's inputs, targets, epochs, learning rate, mode | hash of all of them | the Learn panel publishes it |
| **viewOptions**: show_graph's options, Learning and Controller shown | hash of the options | the show_graph panel |

Layout, fold or expand, zoom and moving nodes are **not** inputs to anything
here: they never make a view out of date.

## The mechanism

One mechanism, in `frontend/src/stores/computedFrom.ts`:

- A derived view stores a **computed-from record** when it is computed: the
  version of each input it depends on.
- **One check**, `changedInputs(record, now)`, returns the inputs whose
  versions differ. Empty means current. An input unknown on either side (an
  older saved run) never counts as changed.
- **One look**, `OutOfDateNote` and the `pnv-out-of-date` class (or
  `STALE_STYLE`): the old values dimmed to 0.45, and a warning-tinted note,
  "Out of date: the inputs changed since this run. **Run again**". Nothing
  animates, so Reduce motion needs nothing extra.

It builds on the run-results staleness of
[#337](https://github.com/jonhanke-nam/PsyNeuView/issues/337) and
[#342](https://github.com/jonhanke-nam/PsyNeuView/issues/342), which tagged
each run with the hash of its source: that hash is now the `code` entry of the
run's record, and older results that carry only it still work.

## The map

What each view depends on (✓), and what it does when one of them changes.
Every row uses the mechanism.

| View | code | composition | inputs | runSettings | weights | learnSettings | viewOptions | On change |
|---|---|---|---|---|---|---|---|---|
| Run results: trial cards, Results table, line charts | ✓ | ✓ | ✓ | ✓ | ✓ | | | Marked out of date, **Run again** (or re-run, with the automatic setting) |
| Run State | ✓ | ✓ | ✓ | ✓ | ✓ | | | Marked out of date, **Run again** |
| Trace bar (stepping) | ✓ | ✓ | ✓ | ✓ | ✓ | | | Stays, dimmed, with the note; stepping still works |
| Value pills and run badges on the graph | ✓ | ✓ | ✓ | ✓ | ✓ | | | Dimmed, "out of date" on hover |
| Inspector's Trajectory card | ✓ | ✓ | ✓ | ✓ | ✓ | | | Dimmed, "out of date" on hover |
| Inspector ▸ Scheduling ▸ Last run ([#770](https://github.com/jonhanke-nam/PsyNeuView/issues/770)) | ✓ | ✓ | ✓ | ✓ | ✓ | | | Marked out of date, **Run again** |
| Learn results and the loss chart | ✓ | ✓ | | | | ✓ | | Marked out of date, **Learn again** (never automatic) |
| Trained-weights status ([#672](https://github.com/jonhanke-nam/PsyNeuView/issues/672)) | ✓ | ✓ | | | | ✓ | | "· since this training, …" on the weights line |
| show_graph picture | ✓ | ✓ | | | | | ✓ | Recomputed while the tab is showing; otherwise marked out of date and redrawn on opening (or by Bring up to date) |
| Inspector's shown parameter values | ✓ | | | | | | | Recomputed: read from the rebuilt model |
| Validation and diagnostics (load messages, gap warnings) | ✓ | | | | | | | Recomputed on every rebuild |
| Recent runs: "matches the open file" | ✓ | | | | | | | Recomputed after edits pause |
| Labels and element names on results | names and labels only | | | | | | | Recomputed: resolved at draw time from the current labels |

## Everything out of date, in one place ([#724](https://github.com/jonhanke-nam/PsyNeuView/issues/724))

As marimo shows every cell that is stale, the status bar (the diagnostics
bar, before the file-watch status) shows, only while something is out of
date: **"● 3 out of date: Run results · Learn · show_graph  Bring up to
date"**.

- **It reads, never checks.** Each view publishes the answer it already has
  from `changedInputs`, with its one action and how long it last took, to
  `frontend/src/stores/outOfDateStore.ts`. No second mechanism, and no work
  per keystroke: a view's answer changes only after edits pause.
- **Hidden views count.** The panels stay mounted while their tab is not
  showing or the panel is folded, so they still publish; the summary marks
  them "(hidden)". Each name opens its tab (unfolding the panel) and brings its
  note into view.
- **Tab dots.** Run, Run State (which shows the run), Learn and show_graph get
  a small amber dot while out of date. Its room is always kept, so nothing
  moves.
- **Bring up to date** redoes them one at a time in dependency order: Learn
  before Run (a run uses the weights a Learn leaves), then show_graph. Over 10
  seconds by the last durations, it asks first.
- Screen readers hear the count change (a polite live region); nothing
  animates.

### Lazy or automatic

Settings ▸ General ▸ Running models ▸ **When something a result depends on
changes**: **Mark it out of date** (the default) or **Re-run automatically
when it's quick**. Automatic redoes Run results when its last run took less
than the limit (2 s by default), the code in the editor builds, nothing is
being computed, and typing has paused for the live preview's delay. It tries
once per state of the inputs, so a slow or failing run falls back to "Out of
date". **Learn is never automatic**: training is slow and changes the weights.
show_graph is not either: it already redraws itself while showing and on
opening, and redrawing it hidden would keep the model runner busy (#22). Off
by default, as automatic behaviour is only by consent.

## The audit of newer features ([#724](https://github.com/jonhanke-nam/PsyNeuView/issues/724))

Each was checked against the one mechanism, and each has a test that a change
marks the view (or recomputes it) and that going back makes it current.

| Feature | Edge | Status | Test |
|---|---|---|---|
| Trained weights ([#672](https://github.com/jonhanke-nam/PsyNeuView/issues/672)) | A Learn, or Reset to the code's weights, changes the weights a run used: the run is out of date ("the trained weights changed"). Going back to the weights it used makes it current. | **Newly fixed**: the run now records `weights` | `out-of-sync-summary.spec.ts`, trained weights |
| Trial sets ([#673](https://github.com/jonhanke-nam/PsyNeuView/issues/673)) | Choosing another set, editing a trial or importing changes **inputs**; choosing the set that ran makes it current | Already covered; confirmed | `trial-sets.spec.ts`, `out-of-sync.spec.ts`, and `out-of-sync-summary.spec.ts`, trial sets |
| Inspector rename and Size ([#699](https://github.com/jonhanke-nam/PsyNeuView/issues/699)/[#705](https://github.com/jonhanke-nam/PsyNeuView/pull/705)) | Both rewrite the code, so the run is marked out of date; its results stay on screen, dimmed. Undo makes it current | Already covered by **code**; confirmed | `out-of-sync-summary.spec.ts`, rename and Size |
| Keep placing and structural edits ([#696](https://github.com/jonhanke-nam/PsyNeuView/issues/696)/[#717](https://github.com/jonhanke-nam/PsyNeuView/issues/717)) | Adding or removing a node rewrites the code: marked; Undo makes it current | Already covered by **code**; confirmed | `out-of-sync-summary.spec.ts`, structural edits |
| Versions ([#722](https://github.com/jonhanke-nam/PsyNeuView/issues/722)) | Restore puts other code in the editor: everything computed from it is out of date, and Recent runs says "From an earlier version"; one Undo of the Restore makes both current. Crash recovery is offered as a model opens, before anything is computed from it | Already covered by **code**; confirmed | `out-of-sync-summary.spec.ts`, Versions |
| Recent runs | "Matches the open file" after a Restore, and again after its Undo | Already covered; confirmed | the same test |
| Learn → Run worker reuse ([#693](https://github.com/jonhanke-nam/PsyNeuView/issues/693)) | Progress streaming is not a derived view; a Run after a Learn, in the same worker, still records everything it was computed from, weights included | Confirmed | `out-of-sync-summary.spec.ts`, trained weights |

Trial sets ([#673](https://github.com/jonhanke-nam/PsyNeuView/issues/673)) are
an input, not a view: choosing or editing one changes the **inputs** version,
so everything computed from the old set is marked out of date.

## Adding a view

1. Decide what it is computed from, using the inputs above. Add a row here.
2. When it is computed, store a record: `{ code, composition, ... }`.
3. Check it with `changedInputs(record, now)`; never write a second check.
4. Cheap and safe to redo? Recompute. Otherwise show `OutOfDateNote` and dim
   the old values with the `pnv-out-of-date` class.
5. Add an e2e that changes each input after computing the view, checks the
   view is marked (or recomputed), and that Undo makes it current.

## Tests

- `frontend/src/stores/computedFrom.test.ts`: the check itself.
- `frontend/src/stores/runStaleness.test.ts`: run results against each input.
- `frontend/src/stores/outOfDateStore.test.ts`: the summary (hidden views,
  tab dots), Bring up to date's order and estimate, and when automatic
  re-runs.
- `frontend/e2e/out-of-sync-summary.spec.ts` (#724): the summary, its links,
  tab dots and Bring up to date; automatic mode (a quick model re-run, a slow
  one left marked, Learn never); one test per audit edge above.
- `frontend/e2e/out-of-sync.spec.ts`: one e2e per run edge (inputs, trial set,
  run settings), and "Run again" from the note.
- `frontend/e2e/out-of-sync-views.spec.ts`: Learn results (learning settings,
  code) and show_graph pictures (redrawn on an edit, marked while hidden).
- Recomputed views keep their own specs: `run-followups.spec.ts` (Recent runs'
  "matches the open file"), `element-names-survive-label-edit.spec.ts` and
  `results-pnl-labels.spec.ts` (names and labels),
  `diagnostics-load-messages.spec.ts` (validation and diagnostics).
- `frontend/e2e/stale-run-results.spec.ts`: code edits and Undo (#337, #366).
