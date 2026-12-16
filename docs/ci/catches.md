# CI catches

A running ledger of things our CI has caught — which suite surfaced what, and
how it was fixed. Purpose:

1. Show the **value** of our tests (concrete catches, not just green checks).
2. Build intuition for **which suites catch which kinds of bugs**.
3. Easy **reporting**.

## Convention

When a CI failure turns out to be a real bug — or a meaningful hardening —
**add a row below in the same PR that fixes it**. For real product bugs, also
apply the **`ci-caught`** label to the bug issue so the live list is queryable:

```bash
gh issue list --label ci-caught
```

The file is the narrative record; the label is the filter. (We deliberately
don't use a single GitHub issue as the ledger — it gets noisy and is awkward to
format.) Tracked as a process in #709.

## The Autosave switch unticked itself after a click (2026-12-15)

**Caught by:** e2e on `devel` after the release batch #766 (run 49550529391)
→ `autosave.spec.ts`: "on, after N idle seconds the file is saved…", on both
attempts: "Clicking the checkbox did not change its state".

A product bug (#774). Opening Settings ▸ General reads the autosave setting
again, while the switch already works. The click landed while that read was
out, and its reply, holding the old value, unticked the switch. On the runner
the save's reply put it right a moment later. When the read answers last, the
switch stays off, and the page doesn't autosave, though the saved setting is
on. Settings ▸ General sends eight reads at once and a browser sends six at a
time, so the read can also wait its turn behind slower ones.

Connect to GitHub and Keep automatic versions had the same fault, as did the
AI assistant's switch, settings and key. **Fix:** each store now sets aside a
reply that set off before the latest change (`utils/latestChange.ts`).
`settingsStaleReply.test.ts` releases the replies in each order for every
store, and `autosave.spec.ts` holds the read past the click.

**The same run, not a product bug:** `run-panel-dock-right.spec.ts` found the
first result card 1 to 5.5 px above the bottom of the Run row. A finished run
scrolls smoothly to that card, and the spec read the row, then the card about
100 ms later, so it compared two moments of one scroll. The video shows the
card below the row throughout. Read in the same frame, the gap is never less
than 111 px on a Mac. The spec now reads both in every frame until the scroll
ends, so it would also see a card that was covered only on the way.

## A Save's late reply marked a Restore as saved (2026-12-11)

**Caught by:** e2e shard 1 on the 0.6.21-rc1 batch (#725) →
`checkpoints.spec.ts`: "Versions shows a diff; Restore…" (the unsaved dot
never showed), "Open as a copy…" (the copy never opened) and, flaky,
"Restore brings back the layout…" (⌘Z left the layout at x = 19, not 999).
All three passed on a Mac. The traces showed one cause: on the CI runner a
Save's reply came back about 1.2 s after it was sent (the file is written
first, then the model is rebuilt), and the specs, waiting only for the file
and its version, used Versions in between.

A product bug, not only the specs' timing. When the reply came back, the page
marked **whatever the editor held then** as saved. A Restore (or an Undo)
made while a Save was out lost its unsaved dot and counted as on disk though
it wasn't. The reply's older graph was also applied, which wrote its layout
over the restored one and added a History step ahead of the Restore. Open as
a copy hit the other side of the race: the Save hadn't landed, so the page
asked "Load anyway?" about unsaved changes.

The fix, in `CodeEditor.tsx` (Save) and `modelStore.flushBuffer`: a reply
marks as saved only the text that was sent. If the editor has changed since,
the reply's graph isn't applied. A new `@ci` test holds the Save's reply,
restores a version, then lets the reply through: the dot stays and ⌘Z takes
the Restore back. It fails on the old build on a Mac too. The three specs now
wait for a Save's reply before going on, as a user sees the dot clear.

## The Components panel's resize band took clicks meant for the graph (2026-12-10)

**Caught by:** e2e on the Components panel resize PR (#720) and the
0.6.20-rc3 batch (#721) → `undo-notices.spec.ts`, `trial-sets.spec.ts` and
`inspector-name-size.spec.ts`. Each clicked the graph a few pixels from its
left edge and timed out: "the Components panel width separator intercepts
pointer events". The 24 px resize band was centred on the panel's border,
so it reached 11 px into the graph, and a learner's click there (selecting,
placing, panning, clearing a selection) grabbed the resize instead.

A product fix, in `index.css`: the band keeps its 24 px (WCAG 2.5.8) but
lies over the panel, reaching 5 px into the graph; the line, the grip and
the fold tab stay on the border. The panel's own small controls under the band (a row's
favourite star, the search box) sit above it, so they keep their clicks
(`components-panel-fixes` #627 caught the star losing 3 px of its 24 px
hit area when the band first moved over the panel). Folded, there is
still no band. A new
`@ci` test in `components-panel-resize.spec.ts` checks that a click 6 px
into the graph reaches the graph and that the band is gone when folded. The
same PR's hover test measured the band while the panel was still opening;
it now waits for the opening to finish.

## At 760 px the menu bar squeezed the model's title and cut its badge (2026-12-10)

**Caught by:** e2e on the menu bar PR (#716) and the 0.6.20-rc3 batch (#721) →
`toolbar-no-split-buttons.spec.ts` at 760 and 900 px: "Standard format"
counted as two lines. At 900 px that was the spec's own count: a compact
badge keeps its full words in a visually hidden box for screen readers, and
the spec read that box's text as a second line. At 760 px it pointed at a
real regression. The title chip's starting width was a fixed 160 px, so it
stayed on the first row beside the menus, its title shortened
("two_mec…tion.py") and its "Standard" badge cut to "Standa", while Help
wrapped alone onto a second row. On `devel` before the menu bar, the title
and badge sat whole on the second row.

A product fix, in `Toolbar.tsx`: the chip starts at the title's own width
(160 to 300 px), so a row too narrow for it moves the title down whole
beside Help, and a long title still shortens rather than wraps (#422). The
spec skips visually hidden text and now also checks that a short title is
shown in full and its badges aren't cut.

## In a short Run panel the pinned Run row left no room for the inputs (2026-12-09)

**Caught by:** e2e shard 3 on the 0.6.19-rc3 batch (#686) →
`tour-ring-clear-of-text.spec.ts`, the Simple Configurations walkthrough:
"no Paste CSV box for "Input"". The click on Paste CSV timed out because
the node's sticky header lay over it. Trial sets (#680, #673) made the
sticky Run row taller (the trial-set picker and its hint line), and in the
walkthrough's short bottom dock the row then took almost the whole panel:
only the Input header fitted below it, so neither a learner nor the test
could reach Paste CSV without enlarging the panel.

A product fix, in `RunPanel.tsx`: the Run row stays pinned only while it
leaves at least 64 px below it (a node's header, a trial and the toggle);
otherwise it scrolls with the rest. And a node's contents scrolled into
view stop below that node's sticky header as well as the Run row (a CSS
scroll margin), so a focused control never sits under the header. Two new
`@ci` tests in `run-sticky-node-headers.spec.ts` cover both.

## The TD walkthrough's late cue started from already-trained weights (2026-12-09)

**Caught by:** the tutorials job on the 0.6.19-rc3 batch (#686) →
`tour-demo.tutorial.spec.ts`, "a late cue moves to the cue": the error was
to dip to about 0.02 but stayed at 0.1. Since #682 (#672) learned weights
carry over between Learns, as in PsyNeuLink, so the second training
started from the first one's weights instead of untrained ones as the
course notebook does, and the numbers the walkthrough quotes no longer
held.

The walkthrough now has a step, before the late cue, that has the learner
click **Reset to the code's weights**, saying why. The existing narration
is unchanged (the new step has its own recorded line); the spec's numbers
are unchanged because they are again what a learner sees.

## A spec hard-coded the PsyNeuLink version in the Kohonen message (2026-12-09)

**Caught by:** the 0.6.19-rc3 smoke test (#686) →
`components-panel-safe-adds.spec.ts` (#659, #620) expected the hidden
KohonenMechanism's reason to say "a PsyNeuLink 0.20 bug". The app names the
PsyNeuLink actually installed, and the lock now gives 0.21, so the text
read "a PsyNeuLink 0.21 bug". The product was right; the spec now matches
any version (`0\.\d+`). #659's own branch needs the same change.

## The trained-weights sidecar's writes weren't registered (2026-12-09)

**Caught by:** CI's backend pytest on the 0.6.19-rc3 batch (#686) →
`test_model_writes_registered.py`: two direct file writes not known to be
safe, both in `services/trained_weights.py`'s `save()` (#682, #672):
`write_bytes` for the `.npz` and `write_text` for `<model>.weights.yaml`.

The test lists every direct write in the backend, so a write of a model's
source can't bypass `write_model_source` and the file watcher. These two
write the trained-weights sidecar, never model source, so they join
`NOT_MODEL_WRITES` with that reason. No product change. #682's own branch
needs the same two lines.

## The Add port submenu drew its own fold arrow (2026-12-09)

**Caught by:** the unit tests (vitest) on #677 and on the 0.6.19-rc3 batch →
`disclosureConventions.test.ts`, "no fold picks an old glyph for open and
closed": `NodeContextMenu.tsx` chose between "▾" and "▸" for the Add port
submenu (#656). Every fold uses `DisclosureArrow` (#418), so it looks and
turns the same everywhere. The submenu item now draws `DisclosureArrow`
(small, in the faint text colour it had). The test is unchanged; #677's own
branch needs the same fix.

## New model-runner tasks missed the assistant guard's task list (2026-12-09)

**Caught by:** the 0.6.19-rc3 batch's local backend run with the assistant
on (`PSYNEUVIEW_ASSISTANT_EXPERIMENTAL=1`) →
`test_assistant_runner_guard.py::test_the_worker_lists_exactly_these_tasks`:
the model runner's task list had one more entry, `palette_check`. The same
test fails on #659's own branch; with the assistant off it is skipped, so
only the assistant-on job sees it.

#659 (#620) added `palette_check`, which asks the model runner which
Components-panel items this PsyNeuLink can't make. The guard test keeps its
own copy of the runner's tasks so that each new one is checked to refuse an
unreviewed model when started directly. `palette_check` opens no model at
all, so there is nothing for it to refuse: adding it to that list made the
refusal test fail instead. The test now lists such tasks apart
(`NO_MODEL_TASKS`), still requires the two lists together to match the
runner's exactly, and checks that a no-model task, handed an unreviewed
model's path, runs none of it. #682 (#672) added a second new task,
`weights_shapes`, which does open the model; it joins the main list and
is checked to refuse an unreviewed one. No product change.

## The favourite star's hit area lost a pixel to Linux fonts (2026-12-09)

**Caught by:** CI's e2e shard 1/3 on the 0.6.19-rc2 batch (#655) →
`components-panel-fixes.spec.ts`, "#627: the small controls have names and
24 px hit areas": star hit height 23, expected at least 24. It passes on the
Mac. Not a batch interaction: it is #643's own code meeting CI's fonts.

Every row's star carries a 24 px hit area (`pnv-hit-24`) centred on the
star, in rows 24 px tall, so each hit area fills its row and touches the
next. The star's box took its height from the font (`line-height: 1`): 14.3
px on the Mac, something else with Ubuntu's fonts, where the ☆ comes from a
fallback font. A star a fraction off the row's centre moves its hit area the
same fraction, and the next row's hit area, painted later, covers that
pixel. A first fix made the star's box a whole 14 px, centred, and gave
`.pnv-hit-24` an absolute 24 px floor (`min-width`, `min-height`); CI still
measured 23. The real cause: on CI's fonts the leaf rows themselves are under
24 px tall, so neighbouring stars' 24 px hit areas must overlap, and no
hit-area trick can give every star 24 px in a 23 px row (WCAG 2.5.8's spacing
rule says the same). The fix: each leaf row is at least 24 px tall
(`min-height: 24px`, `box-sizing: border-box`). On the Mac the rows were
already 24 px, so the panel is pixel-identical before and after. Squeezing
the rows' font locally (line height 1, 11 px) reproduced it: rows 22 px and
star hit height 22 before, rows 24 px and 24 after. The test is unchanged.
#643's own branch needs the same fix.

## Reduce Motion reached the halo test a moment late (2026-12-09)

**Caught by:** the 0.6.19-rc2 batch's local `@ci` e2e (#655) →
`drag-to-connect-stage3.spec.ts`, "valid targets pulse; the one under the
pointer holds steady; Reduce Motion stops the pulse": the halo still read
`pnv-connect-pulse` right after the page was told the system wants reduced
motion. It passed 3 of 3 on its own and on #646's CI, so it is a timing
race, seen under the load of the full run.

The cause is #646 (#637) meeting #253's test. The pulse used to stop through
a `prefers-reduced-motion` media query in CSS, which takes effect at once.
Now the Reduce motion setting decides, and the system's request reaches the
page through a listener that puts a class on `<html>` a moment after the
media change. The test read the animation once, straight after
`emulateMedia`. The product is right (the pulse does stop); the test now
waits for it with `expect.poll`. A test that changes what the system asks and
then reads the page should wait for the page to follow.

## A Mac-made nothing-hidden baseline held CI to the Mac's Like show_graph length (2026-12-08)

**Caught by:** CI's e2e shard 2/3 on the 0.6.19-rc1 batch (#614) →
`nothing-hidden.spec.ts`: "Giallanza2024_ego_study2.py | Nested (all
compositions) | Like show_graph: total line length went up from 14167 to
14389" (+1.6%, over the 0.5% allowance). Not a batch interaction and not a
routing regression: #601's own CI run failed the same way with the same
numbers, and on a Mac both #601 and the batch measure 14167.

The total line length (#597) is new, and it is the first measure held to
its baseline in Like show_graph. That view follows the course Graphviz
draws, and the canvas is laid out by the system's Graphviz: 14.1.5 from
Homebrew on the Mac, 14.1.2 from Ubuntu on CI. The two place this view's
nodes a little differently, so it is a different (deterministic) picture
on each. (Corrected by #738: the canvas and show_graph's picture are laid
out by the WebAssembly Graphviz in `node_modules`, the same on both; the
difference is the fonts the browser measures node text in. The rest of this
entry stands.) The overlaps already differed before #601: #602's CI run (devel
plus #602) measured 10 pairs, 850 long, against the Mac baseline's 6 and
552. That passed only because Like show_graph may draw up to show_graph's
own overlaps (32 pairs here). On CI every other measure of this view is
the same as on the Mac or within its allowance: 0 through nodes, 0 in the
gap, 1 shared end (show_graph's own: 11), 122 control points, no overlap
show_graph keeps apart. Of the other 30 views on CI, none is more than
the allowance above the baseline. In Like show_graph, staying on
show_graph's course comes before both overlap and length, so the longer
total is that course, not a worse choice among courses.

**Fix:** this one entry's `lineLength` is CI's 14389. The rest of the
baseline stays as measured on the Mac. A Mac run reports it as 222 shorter,
which the ratchet allows. **Note:** a later regeneration on a Mac lowers it
to 14167 again, and CI then fails the same way. Regenerate it on CI's
Graphviz, or keep this entry at CI's value. The longer-term fix is for
#597's owner to decide: hold Like show_graph's length with an allowance
for the Graphviz version, or measure it on CI only.

## ⌘Z after an edit took back a re-fit instead of the edit (2026-12-08)

**Caught by:** the rc4 batch's local `@ci` e2e → `stale-run-results.spec.ts`,
"Undo back to the source that ran makes the results current (#366)". It
failed 4 of 4 on its own once #577's head `7c97cc1c` (Undo in time order)
was in. A real product bug: #366's promise is that one ⌘Z after an edit
takes back the edit.

The edit made the run's results stale, and the trace went with them. The
trace bar going changed the canvas's space, and that counted as a layout
action, so the re-fit that followed was recorded for Undo. It held the
editor's new text, so it was newer than the typing, and ⌘Z took it back
first. The edit stayed. Logging `noteLayoutAction` and `recordRefit` showed
the trace subscription noting the action 200 ms after the typing.

**Fix (the owner's rule):** a re-fit is recorded only when the user directly
caused the layout change. That means a panel shown, hidden, resized or
re-docked; the Components panel opened or folded; the window resized; or a
trace starting.
- `traceChangeIsLayoutAction`: only a trace starting counts.
- `noteModelEdited`: an edit forgets any earlier layout action, so a re-fit
  after it (a trace going, a notice, a preview landing) isn't recorded.

Typing and then resizing a panel still records that re-fit, and undoes it
first. Unit tests are in `viewUndo.test.ts`. stale-run-results,
run-space-undo-refit (both fast-resize cases), run-space-refit,
saves-in-history, notices-dont-move-graph and undo-notices pass.

## A node drag held back a re-fit until the drop, which then moved the view (2026-12-08)

**Caught by:** the rc4 batch's local `@ci` e2e →
`edge-routing-no-crossings.spec.ts`, "a node dragged while the layout switch
reloads stays where it was dropped (#444)". It failed in two full runs and
in 2 of 4 runs on its own. devel passed 6 of 6. A real product bug from
#577 (#533 step 2).

The node hadn't moved in the graph. The view had: zoom 1.38 → 1.57,
"dropped" node 90 px off on screen. Instrumenting the fits showed the
re-fit on a change of space (`useRefitOnSpaceChange`) firing just after the
drop. That hook waits 80 ms for the size to hold still, but it restarted the
wait on *every* update of the canvas's store while the size differed from
the settled one. A node drag updates the store on every move, so a re-fit
pending from a change of space just before the drag waited until the drop
and then fitted the view under the node.

**Fix:** only a change of size restarts the wait (`settleStep`, with a unit
test in `useRefitOnSpaceChange.test.ts`). The #444 test then passed 8 of 8,
and the re-fit, Undo, dock, notices and saves-in-history specs all pass.

## The dialog sweep seeded an open Components panel and expected the icon strip (2026-12-08)

**Caught by:** the rc4 batch's local `@ci` e2e run →
`dialog-sweep.spec.ts`, "the palette's compact flyout", on two workers and
again alone. #583's own e2e never reached it, because its typecheck failed
first (the entry below). A test that #583 changed the ground under, not a
product bug.

The case seeded `psyneuview_palette_open` as `"true"` beside the strip
start setting. Before #583 only a fold was remembered, so `"true"` was
ignored and the panel started as the icon strip, whose items open the compact
flyout. #583 remembers an open panel too, so the panel opened in full, had no
icon items, and the click timed out.

**Fix:** the case seeds `"false"`, the fold it means. `show-ports.spec.ts`
seeds `"true"` as well, and wants the panel open, so it is right as it is.

## Reset panel layout's unit test used `Array.at`, which tsc's target lacks (2026-12-08)

**Caught by:** `typecheck (tsc)` on #583 (#582), and every e2e shard and the
tutorials job with it, since they run `tsc -b` before building. Caught again
by the rc4 batch's local `tsc -b`. Not a product bug: a test that could not
compile.

`resetPanelLayout.test.ts` read the newest notice with
`notifications.at(-1)`. `Array.prototype.at` is ES2022, and the frontend's
`lib` is older, so tsc refused it. Vitest doesn't type-check, so the unit test
itself passed, which is why the PR's vitest job stayed green while the rest
went red.

**Fix:** index by length instead (`notifications[notifications.length - 1]`),
on the rc4 batch branch. #583's own branch needs the same line.

## The docked trace bar left a walkthrough's Run tab no room (2026-12-07)

**Caught by:** `e2e` shard 3 → `tour-ring-clear-of-text.spec.ts`, the
pnl-simple-configurations case, on #567 (#533, step 1), before it merged.
A real product bug.

#567 moved the trace bar off the canvas and into the top of the bottom panel.
A walkthrough shows every panel at the default sizes in a 1280 × 800 window,
where the bottom panel is about 160 px tall. Once the run made a trace, the
bar took about 40 px of that, the Run tab kept about 30 px, and the "Apply to
cells" button sat under the input's sticky header, so the walkthrough's click
could not land. The run, step, fit and tutorial specs had all passed, because
they use taller panels.

**Fix:** while the bar is docked in the panel at the bottom, the panel grows
by the bar's height (`SplitPane`'s `secondExtra`, measured from the bar), so
the panel's own content keeps the room it had; the canvas gives up the room
and is fitted again. `run-space-nothing-covers.spec.ts` now checks that the
Run tab keeps its height when the bar docks.

## Learning hidden by default met the walkthroughs (2026-12-07)

**Caught by:** `tutorials` → `pnl-learning.tutorial.spec.ts`, and `e2e` →
`drag-to-connect-stage3.spec.ts` and `ui-text-equivalence.spec.ts`, locally
on the 0.6.18-rc3 batch, where #571 first met the rest (its own CI was still
running)

- **#571 (the canvas follows show_graph's Learning choice, #527)** starts
  with learning parts hidden, as show_graph does. The XOR walkthrough waits
  for Comparator, which was no longer drawn, so it stopped at step 1; the
  Hebbian and TD walkthroughs point at learning parts too. A walkthrough can
  now say `learning: shown`, and those three do. Four drag-to-connect tests
  and one text-equivalence test need a learning mechanism on the canvas;
  they now press Show learning on the notice, then fit.

## Two guards met two 0.6.18-rc3 changes (2026-12-07)

**Caught by:** `backend pytest` → `test_model_writes_registered.py`, red on
#566's own CI (all three backend jobs), and `backend pytest (assistant on)` →
`test_assistant_runner_guard.py`, red on #561's own CI; both again locally on
the 0.6.18-rc3 batch

- **#561 (source clones survive case-clashing branch names, #551)** reads
  `git --version` to choose the clone's ref format. That is a fourth process
  start in `clone_manager.py`, and the runner guard lists every one (with the
  assistant on, each must be known). Its count is now 4, with the reason.
  #561's own branch needs the same line.
- **#566 (custom examples in the Open menu, #543)** opens an example as a
  working copy and copies its element names (`<model>.elements.yaml`) beside
  it with `shutil.copyfile`. The model's source itself goes through
  `write_model_source`, as it should, but the guard from #450 rightly asks
  every other direct write to be listed with its reason. The sidecar copy is
  not a model's source, so it is now listed in `NOT_MODEL_WRITES`. #566's own
  branch needs the same line.

## PsyNeuLink's case-clashing branches broke the macOS install (2026-12-01)

**Caught by:** `backend-tests` → "macOS PyTorch runs (#458)", at "Install
backend from the lock", on #532, #537, #547 and the 0.6.18-rc2 batch (#549).
A CI-environment catch, not a product bug.

PsyNeuLink has branches whose names differ only in case:
`models/EGO/testing` and `models/ego/testing` (and `models/ego/*` beside
`models/EGO/*`). When uv can't resolve a commit through GitHub's API, it
fetches every branch. The macOS runner's git is now 2.56, and since git 2.52 a
fetch on a case-insensitive disk with the default ("files") ref storage
refuses such names and fails. Every attempt failed the same way, so it was not
a flake. Older git (Apple's 2.50) fetched them silently and kept only one of
each pair.

**Fix:** the macOS job runs `git config --global init.defaultRefFormat
reftable` before the install. uv makes its copy of the repo with a plain
`git init`, which takes that default, and reftable stores both names (checked
locally: uv's copy came out as reftable, and a full branch fetch into a
reftable repo kept both `models/EGO/testing` and `models/ego/testing`).
`test_ci_macos_git_reftable.py` fails if a macOS job installs PsyNeuLink from
git without that step first.

## The toolbar grew 1 px with a model open, on Linux fonts (2026-12-01)

**Caught by:** `e2e` → `toolbar-title-room.spec.ts` ("the toolbar's height
does not change"), on #529's own CI and again on the 0.6.18-rc2 batch (#549),
both attempts; it passes on macOS

The model's title and its badges stood in two fixed lines, 15 px and 12 px:
27 px. On macOS the toolbar's 12 px-text buttons are 27 px tall too, so the
row didn't change; with CI's Linux fonts they are 26 px, so opening a model
made the toolbar 44 px instead of 43. The block is now a fixed 26 px (14 px
and 12 px lines, one constant in `badgeChip.ts`, with explicit line heights
and `box-sizing`), never taller than the row whatever the fonts, and the
source badge's wrapper no longer adds a line-box strut. The spec now also
checks the block is 26 px and that no title line or chip is cut off. #529's
own branch needs the same fix.

## A write guard and a hit sweep met two 0.6.18-rc2 changes (2026-12-01)

**Caught by:** `backend pytest` → `test_model_writes_registered.py`, and
`e2e` → `graph-hit-areas.spec.ts`, both red on the PRs' own CI (#545, #536)
and again locally on the 0.6.18-rc2 batch

- **#545 (the stale reference layout notice, #524)** writes its answers file
  and the layout sidecars directly. Neither is a model's source, but the guard
  from #450 rightly asks every direct write to be listed with its reason. Both
  are now listed in `NOT_MODEL_WRITES`.
- **#536 (panel tabs hang off the panel, #530)**: with the view zoomed in
  three steps, EGO's Output_CIM lay at the canvas's bottom edge under the
  bottom panel's tab, so the sweep found the tab where the node should be.
  Zoomed in or out, a node can lie at or past the canvas's edge; there the
  tab is like the edge itself, so the sweep allows it. In the fitted view
  nothing may lie under a tab, and the sweep still checks that.

## A line name covered two nodes stacked closer than a name is tall (2026-12-01)

**Caught by:** `e2e` → `nothing-hidden.spec.ts` (the ratchet), run locally on
the 0.6.18-rc1 batch, where #517 (lines round a node closer than their
clearance, #513) and #512 (line names never overlap, #508) first met

#517 added Kalanthroff to the ratchet's models, because its Layered view
stacks nodes closer than a line's clearance; #512 had never measured it. In
Layered, Bottom-Up, the line from COLOR_LAYER to RESPONSE_LAYER is shorter
than a name is tall, so no spot on or just beside it was free, shortening the
name didn't help (its height was the problem), and the last resort put the
name over both nodes. Names on nodes must be 0. The placement now has one more
step before that last resort: it moves the full name further off to one side
of its line, out past the nodes, to the nearest free spot. Unit test in
`lineNamePlacement.test.ts`; the ratchet now holds Kalanthroff at 0 names on
nodes in all three layouts.

## A learning diamond "still showing" was the test reading too soon (2026-11-30)

**Caught by:** `e2e` → `show-graph-shapes.spec.ts`, "with learning shown",
both attempts, on [#515](https://github.com/jonhanke-nam/PsyNeuView/pull/515)

With learning hidden again, Montague's learned projection was still drawn as a
diamond. The trace showed why: the test's toggle waited for any model load's
answer, and the load started by the step before (back to Auto) answered just
after the click. The click's own reload was still running (the busy spinner is
in both screenshots), so the test read the old graph. No fault in the
diamonds; the toggle now waits for the load its own click sends.

## A dropped node gave way above the outputs' row (2026-11-30)

**Caught by:** `e2e` → `io-role-rows.spec.ts`, "while dragging, inputs and
outputs keep their rows, and the rest stays between", both attempts, on the
0.6.17-rc2 batch ([#516](https://github.com/jonhanke-nam/PsyNeuView/pull/516))

With inputs and outputs kept on their rows while dragging (#219), the test
drags a middle node far up; the drag stops it on the outputs' row, on top of
an output. #504 (#503) then moved the dropped node just clear the least way,
which was up: the trace shows "moved color_hidden just clear", 102 px above
the outputs. Each PR passed on its own; only together did they meet. Fixed in
the batch: while the rows hold, a dropped node gives way only where dragging
could have put it, an input or output sideways, any other node between the
two rows.

## A slow show_graph answer left the graph off-screen (2026-11-30)

**Caught by:** `e2e` → `show-graph-edge-courses.spec.ts`, both attempts, on
several PR branches ([#501](https://github.com/jonhanke-nam/PsyNeuView/issues/501))

Picking Like show_graph fits the view to the graph for the next 1.5 s, while
the graph settles. On CI's runner show_graph's answer took 1.4 s and laying it
out a little more, so the graph moved after the view had stopped following
it: four of seven nodes were off the top of the canvas, the test's drag
grabbed empty canvas at the edge, and all seven edges kept show_graph's
courses. It looked like the answer cancelling a drag (the issue's first
reading). Fixed in the page: when a picked show_graph layout lands, the view
is fitted to it. The answer also waits for a node drag in progress to end
and keeps the nodes the user moved meanwhile, which the issue asked for.

## A drag made before show_graph's layout settled missed its node (2026-11-30)

**Caught by:** `e2e` → `show-graph-edge-courses.spec.ts`, both attempts, on
[#485](https://github.com/jonhanke-nam/PsyNeuView/pull/485) and then on
[#473](https://github.com/jonhanke-nam/PsyNeuView/pull/473) once #495 merged

Choosing the Like show_graph layout asks show_graph about the model; its
answer redraws the graph and moves the nodes to show_graph's places. The test
dragged as soon as the edges had their show_graph courses, which the open's
answers already give. On the CI runner the press landed where color_input had
been before the redraw moved it, so the drag missed the node and all seven
edges kept their courses (the trace shows no move recorded). Faster backend
answers shifted when the redraw came. The test first waited for show_graph's
answer and for the node to stand still, then also fitted the graph before
dragging: the failure screenshot showed show_graph's places had left
color_input under the toolbar's layout row, so the press landed on the
toolbar. Both were the off-screen layout above (#501); once that was fixed in
the page, the test's waits were dropped again.

## Faster model loads lost a frame button's step from History (2026-11-30)

**Caught by:** `e2e` → `composition-frame-undo.spec.ts`, "Enter, then Undo"
and "Inset, then Undo", on [#473](https://github.com/jonhanke-nam/PsyNeuView/pull/473)
(the model worker keeping what it builds, #468)

After an Undo or Redo the page stops recording History steps for 2 s, so the
app's own rebuild of the restored step isn't recorded as a new one. Pressing
a frame button (Enter, Leave, Inset, Fold) inside those 2 s lost its step:
Undo then skipped it. Nobody saw it because a frame button's reload took 3 s
for EGO, longer than the pause. With #473 the reload is answered from the
kept introspection in about 0.1 s, and the test's next press landed inside
the pause. Fixed in `loadModelFromServer`: a step a frame button names is
recorded even during the pause, which is only for the app's own rebuilds.

## A kept build lost its first run's input ports on CI's PsyNeuLink (2026-11-30)

**Caught by:** `backend pytest`, both Python versions, on
[#473](https://github.com/jonhanke-nam/PsyNeuView/pull/473): its own tests and
existing run tests (`test_sandbox_run_model`, `test_run_progress`,
`test_listener_cleared_between_runs`) failed on the second run of a model with
"Parameter 'matrix' ... has no value for execution_id 'psyneuview-run-1'"

CI installs PsyNeuLink from a pinned Princeton devel commit (0.19), where a
Composition's first run remakes its input interface projections' functions.
The kept build's next run started in a new context, but those new parts still
pointed at the first run's context, which had been freed, and had no values in
the new one. Locally (PsyNeuLink 0.20) nothing is remade, so it passed. Fixed
before merge: parts an earlier run made now look at the new run's context and
start from their defaults there, as on a fresh build. The kept-build tests
were rerun against CI's PsyNeuLink locally.

## A run's log with a trial that had no value crashed the page (2026-11-30)

**Caught by:** `e2e` → `reference-models-runnable.spec.ts`, "loads + runs
without white-screen: Conflict Monitoring — Stroop (Botvinick et al. 2001)",
once, in a local run of [#485](https://github.com/jonhanke-nam/PsyNeuView/pull/485)'s
browser tests; then reproduced on that branch with the CPU slowed 4× ([#514](https://github.com/jonhanke-nam/PsyNeuView/issues/514))

The page fell to "Something went wrong": `Cannot read properties of null
(reading '0')`. Mapped through the source map, it was the trial-by-trial chart
(`ResultsChart`, rendered even while its section is folded) reading the first
trial of a node's log, which was `null`: the run's reply carried
`"RESPONSE": {"trials": [], "values": [null]}`. The backend took each node's
log from whichever context came last in PsyNeuLink's log, and a context left
by opening the model came after the run's. Fixed both ends: the backend
reports the run's own context, and the chart, a node's trajectory and the
grid choice treat a trial with no value as having none (never 0, never a
crash). `run-log-trial-without-value.spec.ts` (@ci) sends the page such a log.

## Two bundled layouts drew nodes over each other on Linux (2026-11-26)

**Caught by:** `e2e` → `saved-layouts-no-overlap.spec.ts`, "every reference
model's saved layout: no two nodes overlap", both variants, on the 0.6.16-rc1
batch ([#456](https://github.com/jonhanke-nam/PsyNeuView/pull/456)), on CI's
Linux runner only

With #423's show_graph proportions a mechanism drawn as a circle is as tall as
its name is wide, so its height follows the font. Kalanthroff's RESPONSE_LAYER
(176 px tall on a Mac) sat 4 px above COLOR_LAYER, and Nieuwenhuis's RESPONSE
LAYER 11 px above DECISION LAYER. Linux's wider font metrics made the circles
taller, and they overlapped by 1 and 2 px: an outline running into the next
node, on screen for anyone on Linux. It passed on a Mac, where the same layouts
just fit. Fixed in the layout data, not the test: each bundled layout now
leaves room for nodes 10% bigger than a Mac draws them, with the type and role
tags on (Kalanthroff's rows moved apart and its inputs spread out; Nieuwenhuis's
RESPONSE LAYER moved up), so no node is nudged on any platform.

## Stepping a run stopped the trial card short, under a row that wasn't there (2026-11-24)

**Caught by:** `e2e` → `tour-ring-clear-of-text.spec.ts`, "no step's ring
crosses text (pnl-simple-configurations)", on both attempts on the rc2 batch
([#373](https://github.com/jonhanke-nam/PsyNeuView/pull/373))

#357 gave the whole Run panel a top scroll padding the height of the sticky
Run row, so that a node's header or a focused trial input scrolled into view
would stop below the row. But the row is sticky only inside the inputs column,
and never covers the results. When stepping a run scrolled the current trial
card into view, it stopped about 50 px short, leaving the results' "Input 5
values, as list grid" row cut off at the panel's top edge. The walkthrough
ring for the Run panel, which sits astride the panel's edge when the tab bar
above has no room, then had text under it and was drawn inside the panel,
through that row. Fixed by moving the offset from the panel to the inputs
column's own elements (`scroll-margin-top`), so the card scrolls flush again
and the inputs still stop below the row (`run-followups.spec.ts` and
`run-sticky-node-headers.spec.ts` still pass).

## Undo right after a code edit said "Nothing to undo" (2026-11-24)

**Caught by:** `e2e` → `stale-run-results.spec.ts`, "Undo makes the results
current", failing on both attempts on the 0.6.17 batch's run (#355) and passing
on a Mac (#366)

A code edit becomes a History step only when its live preview has rebuilt the
model: the 1.5 s pause after typing, then the build. The kept trace showed all
three Undo presses landing within 1.4 s of the edit, before the preview was
sent, and each said "Nothing to undo". The edit stayed in the editor, so the
run's results stayed marked as from an earlier version. Anyone pressing Undo
just after typing got the same. It passed on a Mac only because the test
browser reports Windows (Playwright's Desktop Chrome), so the app's Undo is
Ctrl+Z there; the test's Cmd+Z went to the code editor's own text undo
instead, and never used PsyNeuView's Undo. The two hash inputs, now attached
by the test on failure, differed only at the edit (`gain=1.1` against
`gain=1.7`), with the same length and the same composition: not line endings,
a trailing newline or a reload's rewrite. Fixed by taking the edit as a step
when Undo is pressed, and by dropping a preview sent before an Undo or Redo so
its graph can't land under the restored code. The test presses Ctrl+Z, once,
right after the edit, on every machine, then Redo
([#366](https://github.com/jonhanke-nam/PsyNeuView/issues/366)).

## The sandbox's sweep killed a Learn job that started during it (2026-11-23)

**Caught by:** `Backend tests` → `backend pytest` (Python 3.13),
`test_assistant_runner_guard.py`, "a job payload carries the review state",
on the first CI run of the OS sandbox (#311) with devel (PR #186); the 3.14
job and every local run passed

After a sandboxed task, a sweep ends any processes it left behind, found by
the task's mark. The sweep took the list of running tasks once, when it
began, then went on for rounds of up to ten seconds. A Learn job started
meanwhile carried an id the list didn't have, so a later round stopped and
killed its worker, and the job ended in an error. The test asserted only the
status, so the log didn't say which error; this race is the cause found by
reading the code, and it fits a failure that needs a job to start within the
previous one's sweep. A new test that starts a task between two rounds fails
with the old sweep. Each round now asks which tasks are running when it
looks, and the test now shows a failed job's error.

The same run's `e2e` shard 1 failed `ai-assistant-real.spec.ts` on Linux
only: the approved model's marker was written at the top of the temporary
folder, which holds the run's review state, and on Linux a declared output
folder that holds a protected path takes no new files at its top. The
sandbox was right; the markers now go in a folder of their own.

## Two clicks near nodes' rims could add a projection (2026-11-23)

**Caught by:** `e2e` → `graph-hit-areas.spec.ts`, "a click anywhere in a node
selects it (ports shown)", failing its first attempt now and then: on #302's
PR run, devel's run after it, and both of #316's runs (#317)

The first attempt's page snapshot, in the middle of a test that only clicks
inside nodes, showed "task_input is already connected to color_hidden" and
"Adding projection: color_hidden_to_word_hidden…". React Flow's
`connectOnClick` was on, as it is by default: a click on any handle starts a
connection, and the next click on another handle finishes it. Every port dot
is a handle, and so is each node's connector, which takes the pointer even
while it is transparent. Run locally, the sweep landed on a handle at 27 of its
points and asked the server about connecting 7 times, every run. The bug fired
every time; the test only failed when the resulting reload happened to deselect
the node it was checking, and that timing is why it looked intermittent. It was
not #302's doing, whose runs were simply the first to show it. Fixed by turning
`connectOnClick` off and requiring a drag of at least 4 px, as other drags on
the graph do. `click-never-connects.spec.ts` replays the clicks, fails with the
old setting and passes with the new.

The same runs' first-attempt failure of `layered-wide-boxes.spec.ts`,
"Layered with CIMs shown", was a race in the spec, not the product. It asked
whether the view was in Custom as soon as the load answered, before the graph
was rebuilt, so it could miss Custom and keep the saved positions, which put
EGO's Output_CIM above the EM frame. It now asks once the graph has settled.

## Two AI assistant gaps found when it took in devel (2026-11-22)

**Caught by:** `Frontend` → `unit tests (vitest)`, `src/modelLoadView.test.ts`,
"every load and preview sends the flat/PyTorch view", on the AI assistant's
branch after it took in devel (#179, PR #186)

The assistant opens a file (an accepted open, or a file the user has just
approved) through the same load route as the Open menu, but it sent only
show_graph's options. The backend's default view is nested, so the graph
switched view under the user. Devel's check that every load sends the view
(#257) arrived with the merge and named the line; the local pre-push run had
included only the assistant's own unit tests. Fixed by sending the view as
every other load does.

The same refresh's `e2e` run (shard 3, `settings-search.spec.ts`, "every
inventoried setting is reachable from search", failed on retry too) found
five assistant settings that search listed but couldn't take you to: four in
the folded "Limits and log" group, and the server address, shown only for an
OpenAI-compatible agent. A folded group can now name the controls it holds
and unfolds when search goes to one; the server address is marked as shown
only for that agent.

## An arrow into a frame lay over the nodes it passed (2026-11-18)

**Caught by:** `e2e` → `graph-hit-areas.spec.ts`, "the sweep, at three zooms
with interface nodes: Giallanza2024_ego_study2.py", on the Linux runner; it
failed on retry too (#250, PR #284)

Zoomed out with interface nodes shown, a click inside EGO's `PREDICTION` node
landed on an arrow instead. React Flow stacks an arrow at its ends' level when
an end sits inside a frame, so every arrow to or from a nested node was drawn
above every top-level node, and its wide invisible grab strip covered part of
any node it passed or ended at. It passed on a Mac only because the Mac's font
places the nodes so the strip missed the test's sample points. Fixed by drawing
every node (all but open frames) in a layer above all arrows, and what belongs
above the nodes (connection dots, bend handles, a frame's buttons) above that.
The spec now also checks, on a fine grid over each node, that no arrow's grab
strip is stacked above it, so it fails on any machine, not only where an arrow
happens to land on a sample point.


## A Mac Control-click opened no menu when it arrived as a click (2026-11-17)

**Caught by:** `e2e` → `graph-click-conventions.spec.ts`, the Mac row "a
secondary click on an unselected node selects it and shows its menu", on the
Linux runner; it failed on retry too (#261, PR #268)

The new Mac click conventions passed on a Mac and failed in CI. macOS turns
Control-click into a secondary click before the page sees it, so on a Mac the
menu opened by the usual route. Elsewhere, including a browser that only says
it is on a Mac, it arrives as a plain click with Control held: the node was
selected and no menu opened. Fixed by sending a Mac Control-click to the menu
ourselves, on nodes, arrows and the canvas, and by judging "is it a Mac" from
the user agent, as the graph library does. The test now also sends the click
the way Linux delivers it, so it checks the rule on any host.

## Two changes that each passed alone broke two things together (2026-11-04)

**Caught by:** `e2e` → `show-graph-agreement.spec.ts` and
`edge-routing-no-crossings.spec.ts`, on `devel` after #218 and #225 had each
passed alone; both failed on retry too (#209, #210)

Ending projections on members inside a frame (#218) lifted those edges above the
frame, and in the nested demo one left through the header right across the
frame's Enter button. A press there selected the edge and Enter did nothing.
Fixed by drawing the frame's buttons above the canvas, in the same place. Separately, an
edge reroutes around other nodes only when it is redrawn, and React Flow redraws
it only when one of its own ends moves. That gap was old, but nodes now settle
into a second layout more often (#225), so an edge could keep a route around a
node's old place: in EGO's PyTorch view on the Linux runner's font, one ran through
`CONTEXT [RETRIEVED]`. It passed on a Mac only because the Mac's font happens to
place the nodes clear of it. Fixed by rerouting edges whenever any node moves or changes
size, with `@ci` tests for both.

## Hiding a node's tag put a folded composition's Expand button under the pointer (2026-11-04)

**Caught by:** `tutorials` → `tour-demo.tutorial.spec.ts`, EGO walkthrough, step
"the-memory" (#211)

The walkthrough clicks the middle of the folded `EM` node to select it. Hiding
the "view only" tag left the Expand button alone in the row above the name, so
it sat in the node's middle and the click opened the composition instead. The
step never completed. A person selecting a folded composition would have hit
the same thing. Fixed by moving Expand to the node's right edge, with a `@ci`
test in `view-only-tags-setting.spec.ts`.

## A composition frame's buttons quietly changed the graph's view (2026-11-04)

**Caught by:** the browser script written for `composition-frame-buttons.spec.ts`
(#194), driving EGO's `EM` frame before the fix

Every reload a frame button started left out the flattened / PyTorch flags
that every other reload carries, so pressing Enter, Inset or Collapse in the
default flattened view rebuilt the model nested while the view menu still said
Flatten; leaving EM then brought it back folded, and a rebuild that failed
showed nothing and left the setting changed for the next rebuild to apply.
Fixed by one shared rebuild path in `nodeActions.ts` that carries the view
flags, restores every setting when the rebuild fails, and says why.

## The MDF-gap check would have stalled the server while it loaded a model (2026-10-12)

**Caught by:** `backend pytest` and `backend pytest (3.14)` →
`test_no_event_loop_blocking.py::test_no_blocking_call_in_async_endpoint`, on
#1410 before it merged

The new `POST /api/model/mdf-gaps` endpoint (#83–#87) was declared `async` but
called `load_and_introspect` and the sandbox directly, so while the export
dialog checked a model for MDF gaps, every other request to the server would
have waited. The guard test lists exactly that endpoint. Fixed by making it a
plain `def`, which FastAPI runs on its thread pool, like its neighbours.

## A function-built model loaded with no Composition, now and then (2026-10-11)

**Caught by:** `backend pytest (3.14)` →
`test_library_models.py::test_library_model_runs[MontagueDayanSejnowski96.py]`,
twice, on unrelated branches (#1382)

Montague builds its Composition inside a function, so introspection finds it by
scanning `gc.get_objects()` for Compositions that were not alive before the
load. That "before" snapshot kept only `id()` values, and it included
uncollected garbage from earlier loads. When the garbage was freed during the
load, Python 3.14 put the new Composition at the same address, so its id was
already in the snapshot and it was skipped: "no top composition found", with
the driver's `KeyError: 'TD_Learning_Figure_5A'` as the only report. The app's
long-lived sandbox worker had the same exposure, on load and on Run. Fixed by
having the snapshot hold the objects until the load is done;
`test_composition_snapshot_id_reuse.py` sets up the collision on purpose.

## The toolbar's Undo and Redo buttons did nothing (2026-10-07)

**Caught by:** `tutorials` → `orientation.tutorial.spec.ts` (part 3, "Editing",
step `undo`), the first run of the new-user orientation walkthroughs (#1313,
under #1310)

The buttons were enabled, their tooltips named the step to undo, and a click
changed nothing. They faked a `keydown` on `window` for ⌘Z; the shortcut
registry (#1112) had since taken over undo and no longer acted on that
synthetic event, while a real ⌘Z still worked, so nobody noticed. The
walkthrough's undo step is judged on the model (`paramEquals` back to 1), not
on the click, so it stuck. Fixed by having the buttons call the same
`applyHistoryStep` the shortcuts run; the walkthrough is the regression test.

## The file watcher hashed the file before it settled (2026-10-06)

**Caught by:** `backend pytest (3.14)` →
`test_echo_suppression_holds_across_save_strategies[backup-then-create]`, on a
version-number PR, the first full run after the backend suite went parallel
(#1259) (#1284)

The watcher hashed the model file the moment a filesystem event arrived and only
debounced the callback. A save that empties the file first (in place, or "move
the original aside, create a fresh file") could be read half-written; the empty
file's hash matched neither the last known content nor our own write, so the
app's own save was reported as an outside edit. Parallel test load widened the
window; the bug was older. Fixed by deciding after the file settles: events
only restart the debounce timer, and the timer reads mtime and hash once. A new
test delivers an event while the file is empty and then completes the write: it
fails on the old code and passes now.
## A late canvas preview replaced the newly opened model's graph (2026-09-30)

**Caught by:** `tutorials` → `walkthrough-other-model.tutorial.spec.ts` ("with
unsaved changes kept…"), whose first attempt failed in every CI run since #1237
and passed on retry (#1248)

Typing schedules a canvas preview 1.5 s later (#1029). On CI, opening another
model takes longer than that, so the old file's preview went out mid-open, came
back after it, and the app adopted it: the new model's code in the editor, the
old model's graph on the canvas. "Passed on retry" hid it for five runs. Fixed
by dropping a preview answer when the open file, or its saved text, changed
after it was sent, with a test that forces the slow ordering.

## Input sets preloaded a whole experiment into Run (2026-09-29)

**Caught by:** `e2e` → `reference-models-runnable.spec.ts` (Nieuwenhuis 2005,
Gilzenrat), intermittently from the #1233 merge onwards

The input-set detector (#1216) offers any module-level `{node: trials}` dict, and
the Run tab preloaded the first. The LC models define their full experiment that
way (`stim_list_dict`, 1,100 trials), so pressing Run went from a one-trial look
to the whole experiment: locally 0.6 s → 8 s to run, and 0.1 s → 8 s of rendering
afterwards. On CI's slower runner that pushed the test past its 120 s limit.

The failure read as `white screen after running …`, which was wrong: the
screenshot showed the app rendered. The spec's root check caught every error as
"0 children", so a page too busy to answer looked like a crash. The trace showed
a 2.5 s wait taking 58 s. Fixed by preloading only sets of up to 100 trials (larger
ones stay in the picker), and by making the check report a timeout as one.

**Why it mattered:** a default Run of two reference models became about 30×
slower, and the test that noticed was pointing at the wrong cause.

## `make release-tag` was undocumented (2026-09-15)

**Caught by:** `mkdocs build (strict)` → `scripts/docs_surface_check.py`

Adding a `release-tag` target with `##` help text but no README entry. The check
refused the PR:

```
- make target 'release-tag' has help text but is never mentioned in the README
  (document it, drop its ## help, or add it to INTERNAL_TARGETS)
1 gap(s). See #826.
```

**Why it mattered:** the target implements the release convention in #1073 — the
one operation the convention says cannot be undone once pushed. A release tool
nobody can find is worse than no tool, because the convention then gets followed
by hand and inconsistently.

**Fixed by** documenting it in the README target table. The gap was real: I had
written help text for `make help` and stopped there, assuming that counted as
documentation.

## "It passed on re-run" is not evidence of a flake

Four times now, a failure that re-ran green was a deterministic bug:

| Looked like | Actually was |
| --- | --- |
| [#810](https://github.com/jonhanke-nam/PsyNeuView/issues/810) flaky flat-view tutorial | A backend deadlock — undrained sandbox-worker stderr filled the pipe |
| [#999](https://github.com/jonhanke-nam/PsyNeuView/issues/999) intermittent canvas click | Geometry: the node's box sat under the toolbar, deterministic per runner |
| [#1203](https://github.com/jonhanke-nam/PsyNeuView/issues/1203) intermittent e2e | Two separate bugs — a spec whose wait never waited, and an unbounded worker handshake |

Each one passed on re-run, so it was re-run rather than read. The pattern is
that **environment-sensitive bugs look random across machines while being
perfectly deterministic on any one of them** — a fast runner passes, a slow one
does not.

What actually resolved all four was the same move: **download the uploaded
artifact and read the call log or page snapshot.** Playwright names the
element that intercepted a click; the page snapshot shows the app mid-load with
its spinner and elapsed seconds. The Actions summary line shows none of that,
and #999 sat for three weeks because only the summary was read — while the
artifact holding the answer expired.

Before quarantining under the [#160](https://github.com/jonhanke-nam/PsyNeuView/issues/160)
policy, read the artifact. Two occurrences on unrelated PRs is a signal to
investigate, not a threshold for writing it off.

## Bugs caught

Real product/behavior bugs first surfaced by CI.

| Date | Suite | What it caught | Fix | Issue |
|------|-------|----------------|-----|-------|
| 2026-06-30 | Tutorials (`tutorials.yml`) | Reference/demo models fail to run when the working dir isn't `backend/` — the frontend guessed the working-copy path instead of using the one the backend wrote. Affects isolated / multi-user deployments, not just CI. | [#695](https://github.com/jonhanke-nam/PsyNeuView/pull/695) | [#706](https://github.com/jonhanke-nam/PsyNeuView/issues/706) |
| 2026-06-30 | Tutorials (`tutorials.yml`) | The "Viewing options" tutorial (doc + spec) drifted after #717 moved the **Flatten** control from the `More ▾` menu into the view selector — the doc gave wrong instructions and the spec timed out. The executable-tutorial gate caught the drift. | [#732](https://github.com/jonhanke-nam/PsyNeuView/pull/732) | #717 |
| 2026-09-08 | Backend pytest (3.14) | Echo suppression for the app's own saves lost a race: `write_model_source` wrote the file and *then* told the watcher what it had written, so the filesystem event could arrive first and the app's own save was reported as an external edit. Passed on macOS, where FSEvents latency hides it; Linux inotify is fast enough to lose the race reliably. Would have made PsyNeuView reload itself after saving. | [#1037](https://github.com/jonhanke-nam/PsyNeuView/pull/1037) | [#1026](https://github.com/jonhanke-nam/PsyNeuView/issues/1026) |
| 2026-09-23 | Tutorials (`tutorials.yml`) | The warm worker's ready handshake used a plain `readline()` with no deadline, so a worker that never printed `###READY###` blocked forever — and `_start()` holds `send_task()`'s lock via `_restart()`, wedging every later request. Surfaced as a **two-mechanism** model still "Loading…" after 65s with zero nodes. `send_task()` had already fixed this exact bug one function away. | [#1205](https://github.com/jonhanke-nam/PsyNeuView/pull/1205) | [#1203](https://github.com/jonhanke-nam/PsyNeuView/issues/1203) |
| 2026-09-23 | Tutorials (`tutorials.yml`) | Setting a *function* parameter to the value it already held appended a second `function=`, producing `keyword argument repeated: function` — a model file that no longer parses. A regression from [#1202](https://github.com/jonhanke-nam/PsyNeuView/pull/1202), caught by running the suite after merging `devel` into `feature/tutorials`. The write guard did **not** refuse the invalid source, which is its own gap. | [#1206](https://github.com/jonhanke-nam/PsyNeuView/pull/1206) | [#1200](https://github.com/jonhanke-nam/PsyNeuView/issues/1200) |
| 2026-09-08 | Tutorials (`tutorials.yml`) | The canvas doesn't re-fit when its pane is *resized* — only when panes are toggled. Running a model grows the results panel, shrinks the canvas, and pushes nodes out of view with no indication. CI surfaced it as a click timeout in `live.tutorial.spec.ts`, where the off-screen node's bounding box landed in the toolbar's area and intercepted the click. **Misread as a flake for three weeks** (#999) because re-running passed and it wouldn't reproduce locally — the geometry is deterministic per runner, not random, so `retries: 1` failed it twice every time. Fixed by flagging off-screen nodes rather than silently re-framing the view. | [#1185](https://github.com/jonhanke-nam/PsyNeuView/pull/1185) (fix), [#1057](https://github.com/jonhanke-nam/PsyNeuView/pull/1057) + [#974](https://github.com/jonhanke-nam/PsyNeuView/pull/974) (test-side mitigations) | [#1183](https://github.com/jonhanke-nam/PsyNeuView/issues/1183), [#999](https://github.com/jonhanke-nam/PsyNeuView/issues/999) |
| 2026-10-11 | Tutorials (`tutorials.yml`) | A parameter edit silently replaced the Run tab's chosen input set. The same-file reload refilled the grid from scratch (the first set small enough to preload, or the 1-per-trial defaults) and kept the trial count. The Conflict Monitoring walkthrough picked `incongruent`, the reload from its gain edit landed a moment later, and the run used defaults: TASK DEMAND's word unit 0.9998 where the lesson needs < 0.2. **Passed on retry**; the artifact's screenshot showed trial 1's inputs as `[1,0,0]`, `[1,0,0]`, `[1,0]`, which is no declared set. | [#1375](https://github.com/jonhanke-nam/PsyNeuView/pull/1375) | #57 |
| 2026-10-11 | Tutorials (`tutorials.yml`) | The scheduling-conditions legend auto-placed itself in the bottom-left corner on the CI runner's layout, over React Flow's zoom and fit controls: the fit button stayed visible and every click landed on the legend. Found by the new EGO walkthrough (EGO has `BeforeNodes` conditions); the call log named the legend's swatch as the element intercepting the click. | [#1375](https://github.com/jonhanke-nam/PsyNeuView/pull/1375) | #55 |

## CI hardening

Not product bugs, but failures the pipeline surfaced that were worth fixing —
kept here so the cost/value of standing up CI is visible too.

| Date | Suite | Issue | Fix |
|------|-------|-------|-----|
| 2026-06-30 | Tutorials | torch's CUDA wheel exhausted the runner disk (`[Errno 28]`) | Free unused toolchains before install ([#695](https://github.com/jonhanke-nam/PsyNeuView/pull/695)) |
| 2026-06-30 | Tutorials | Over-broad `/error\|failed/i` assertion in the training spec matched incidental UI text and flaked | Tightened to the success banner ([#695](https://github.com/jonhanke-nam/PsyNeuView/pull/695)) |
| 2026-06-30 | Backend pytest | `test_executor.py` asserted a bare node name (`STATE`), but PsyNeuLink suffixes duplicates (`STATE-8`) as EGO is rebuilt across the suite — flaked the first time the full suite ran in CI | Normalize via the existing `clean_name()` helper ([#715](https://github.com/jonhanke-nam/PsyNeuView/pull/715)) |
| 2026-06-30 | All (Actions) | `actions/*@v4/v5` bundled the deprecated Node 20 runtime (deprecation warning) | Bump to Node-24-native majors (`checkout@v5`, `setup-python@v6`, `setup-node@v5`, `cache@v5`) ([#715](https://github.com/jonhanke-nam/PsyNeuView/pull/715)) |
| 2026-09-16 | E2E + Tutorials | Folding the Open menu's catalog sections by default (#1135) broke 40 tests across both suites — every spec that reached a model by clicking **Open** then a model label timed out on a label now hidden inside a collapsed section. The app was behaving as intended; the suites had silently depended on the sections being open. | Seed the sections expanded in the shared `e2e/test-base.ts` fixture, and cover the new folded default explicitly ([#1136](https://github.com/jonhanke-nam/PsyNeuView/pull/1136)) |
| 2026-09-23 | E2E | `reference-loaded-marker` waited for "a node to be visible" after switching models — already true from the *previous* model, so the wait returned instantly and the spec asserted before the new model had loaded. Failed 3× on unrelated branches, always the same assertion. | Wait for the node **set** to change, not for any node to exist ([#1204](https://github.com/jonhanke-nam/PsyNeuView/pull/1204)) |
| 2026-09-28 | Backend pytest (local full run) | `test_install_post_allowed_in_mac_app` posted a PyPI install without stubbing `Popen`, so **every backend run — CI included — did a real `pip install --force-reinstall psyneulink`** in a background thread, swapping the pinned PsyNeuLink for PyPI's mid-suite and rewriting its files under whatever model the warm worker was running. Hidden by a second bug: the unlocked post-install restart killed any worker the rewrite had hung, and the request fell back to a cold start. Fixing that lock ([#1208](https://github.com/jonhanke-nam/PsyNeuView/issues/1208)) surfaced it as a 300s timeout in `test_library_model_loads_and_runs[Cohen_Huston1994_horse_race.py]`, which passes in 4s alone. Tell: the local venv's `psyneulink` had an mtime from the middle of the test run. | Stub `Popen` like the neighboring test already did ([#1209](https://github.com/jonhanke-nam/PsyNeuView/pull/1209)) |
| 2026-09-28 | E2E | `pytorch-view.spec.ts` gave the EGO PyTorch-view reload the default 20s, on a call that took **12.3s** on one runner and **20.7s** on another: 7.9s against 13.6s of introspection, plus waiting out the show-graph call still running from the model's first load. The option check raced the load too: `openModel` returns once the filename shows, which the editor header does mid-load. It surfaced on [#1214](https://github.com/jonhanke-nam/PsyNeuView/pull/1214), an unrelated editor change, four minutes after the same code passed on `devel`. Diagnosed from the run log's `[perf] /model/load` lines, not by re-running. | Both waits get the suite's 60s model-load budget ([#1214](https://github.com/jonhanke-nam/PsyNeuView/pull/1214)) |
| 2026-09-29 | Tutorials | The guided-walkthrough spec ran every walkthrough as a `readOnlyTest`, with no reset between them. The **build** walkthrough adds a TransferMechanism to Stroop — Basic, so each later walkthrough that opened Stroop loaded that edited working copy (8 mechanisms, a custom layout). On one CI runner the layout left `color_hidden` off-screen, and the Stroop walkthrough's step-2 ring was never drawn. It passed locally and on the previous PR's CI only because the leftover layout happened to keep the node visible. Found on [#1217](https://github.com/jonhanke-nam/PsyNeuView/pull/1217), which only added a walkthrough; diagnosed from the artifact's screenshot ("Loaded your edited copy", "7 nodes off-screen"). | The spec uses `mutatingTest`, so each walkthrough starts from a reset working dir ([#1217](https://github.com/jonhanke-nam/PsyNeuView/pull/1217)) |
| 2026-09-29 | Tutorials | The Episodic Memory demo, the course notebook's `EMComposition(memory_capacity=1000)`, took 9.2s to load locally and **over 30s** on the CI runner, past the 30s introspection limit (`Script execution timed out after 30 seconds`), so its walkthrough never got past step 1. The cost is building the memory matrices: at capacity 100 it loads in 1.4s and draws the same 16 nodes. A learner opening the notebook's own model on a slow laptop would hit the same timeout. Found on [#1221](https://github.com/jonhanke-nam/PsyNeuView/pull/1221) from the run log, not by re-running. | The demo uses capacity 100 and says why ([#1221](https://github.com/jonhanke-nam/PsyNeuView/pull/1221)); the load limit itself is still open |
| 2026-10-11 | Tutorials | The walkthrough driver's `openModel` returned as soon as it clicked, and the step check gave the load 10s; the EGO demo (a nested EMComposition) took longer on the CI runner's retry. `setParameter` returned once the field showed the value, before the reload, which let the next step start under it (part of the Conflict Monitoring catch above). | `openModel` waits for the status bar's "Loading…" to clear on the 30s load budget; `setParameter` waits for the update-param response and reload ([#1375](https://github.com/jonhanke-nam/PsyNeuView/pull/1375)) |
| 2026-10-28 | E2E | With the bigger default text ([#118](https://github.com/jonhanke-nam/PsyNeuView/pull/118)) and the narrower default editor ([#117](https://github.com/jonhanke-nam/PsyNeuView/pull/117)), a 900 px window left the editor pane about 220 px wide. The **Files: .psyneuview/ (default)** picker ran past the pane's edge, where the divider clipped it, and the file name ran under **A− A+**. `sidecar-placement.spec.ts` (#1211) caught it from the hit test at the picker's right end; the local pre-push run had not included that spec. | The picker and the file name shrink with an ellipsis instead of overflowing ([#118](https://github.com/jonhanke-nam/PsyNeuView/pull/118)) |
| 2026-10-29 | Backend pytest | The conftest isolated the preferences file but not the PsyNeuLink update checks. A test that starts the app with its lifespan (`TestClient`) started the check scheduler; its first check finished a network round trip later, inside some other test, and wrote `pnl_update_state` to whichever preferences file was current — the real `~/.psyneuview.json` when that test had unset the override. The real-file guard failed `test_the_editor_save_writes_a_local_checkout_file` in one job and `test_open_extracts_to_working_dir` in the other: different victims, same writer. Surfaced on [#150](https://github.com/jonhanke-nam/PsyNeuView/pull/150), whose new demo tests lengthened the run enough to move where the write landed; diagnosed from the run log's file contents, not by re-running. | The conftest sets `PSYNEUVIEW_PNL_UPDATE_CHECKS=0` for every test ([#150](https://github.com/jonhanke-nam/PsyNeuView/pull/150)) |
| 2026-10-29 | Backend pytest | `test_an_outside_save_to_an_open_library_model_updates_the_app_once_and_quickly` budgets 10s from an outside save to `file_changed`, which includes re-reading EGO. Locally that step is about 3s once the rest of the suite has run (2.4s alone; PsyNeuLink's in-process registries grow), and a CI runner is about 3.5x slower: the test took 18-22s overall on devel's runs, the step itself at the edge. Three lesson PRs failed it at 10.3-10.7s in one job each. Running only devel's demo tests first, or all the new lessons' too, moved the local step by 0.04s, so the lessons weren't the cause: the budget had no headroom on CI. | CI gets 20s; the 10s promise still holds on a laptop ([#154](https://github.com/jonhanke-nam/PsyNeuView/pull/154)) |
| 2026-11-23 | E2E | `graph-hit-areas.spec.ts`, "the sweep, at three zooms with interface nodes: stroop_reference_with_lc.py", failed on both attempts on [#316](https://github.com/jonhanke-nam/PsyNeuView/pull/316): 172 points inside the input nodes at the zoomed-out step hit the pane. The trace showed why: turning on Interface nodes reloads the model (`POST /api/model/load`, about 3.2 s on the runner, still in flight), and the spec waited only 800 ms before sweeping. The reload landed between the fitted and zoomed-out sweeps, React Flow remounted the nodes hidden until measured, and every point fell through to the pane. A race with no margin, not a product bug: devel had passed it by tens of milliseconds, and #316's changes (labels, the diagnostics bar, the Inspector legend) didn't touch the reload; a 6× CPU-throttled local timing of the toggle was the same on both. | The spec waits for that reload's response, for the interface nodes to show and for the busy wheel to clear before sweeping ([#316](https://github.com/jonhanke-nam/PsyNeuView/pull/316)) |
| 2026-11-23 | E2E | On [#316](https://github.com/jonhanke-nam/PsyNeuView/pull/316), after the curve-handles PR (#302) merged into devel, `edge-curve-handles.spec.ts` waited 20 s for a button named "Open from path..." on both attempts: #302's new spec was written against the old three-dot label, and #316 had renamed every label to "…". Each branch was green alone; the merge was not. | The spec selects "Open from path…", and `styleConventions.test.ts` now fails, in seconds and in vitest, on any e2e spec that selects a "..." label ([#316](https://github.com/jonhanke-nam/PsyNeuView/pull/316)) |
| 2026-11-24 | E2E | `run-trial-seconds.spec.ts` waited for the first OK response whose URL contained `/api/model/run`. Since #357 the Run panel polls `/api/model/run/progress/{id}` every 300 ms while a run goes, and on the slower CI runner a poll answered (with `{trial, total, seconds}`) before the run did, so `data.results` was undefined. Per-trial times still showed; only the spec's reading was wrong. Two other specs had the same loose match. | The three specs match the run's URL exactly ([#373](https://github.com/jonhanke-nam/PsyNeuView/pull/373)) |
| 2026-11-25 | E2E | `edge-routing-no-crossings.spec.ts`, "an edge routes around a node moved onto it", failed about 1 run in 10, on devel too (#444). It looked like the model reloading after a save, but the failed run's network log had no write to the model file. Switching Layout: Auto to Custom reloads the model (about 0.5 s here), and the spec's drags landed before the reply did, which rebuilt the graph from the old positions. A user dragging straight after the switch lost the drag the same way. | The switch drops its reply if the user moved anything while it was out; a new `@ci` test holds the reload until a node is dragged ([#448](https://github.com/jonhanke-nam/PsyNeuView/pull/448)) |
| 2026-12-11 | E2E | On [#731](https://github.com/jonhanke-nam/PsyNeuView/pull/731), the toolbar's "PsyNeuView" word became the PsyNeuView ▾ menu, a little wider. At 900 px with the runner's fonts, `toolbar-no-split-buttons.spec.ts` found the model title cut to "two_mech_…ection.py": the title chip's starting width counted the title but not its badges, so it stayed on the first row and the title was shortened to make room for them. It passed on a Mac, whose fonts left a few pixels spare. Diagnosed from the run log, not by re-running. | The chip's starting width counts its badges, so a short title moves down whole ([#731](https://github.com/jonhanke-nam/PsyNeuView/pull/731)) |
| 2026-12-11 | vitest | On [#734](https://github.com/jonhanke-nam/PsyNeuView/pull/734), `spellingGuard.test.ts` (#660) found UK spelling in text the user sees: the greyed microphone's tooltip on a Mac without on-device recognition said it "can't recognise English speech". The local pre-push run had covered only the specs near the change, not this guard. | The message says "recognize" ([#734](https://github.com/jonhanke-nam/PsyNeuView/pull/734)) |
| 2026-12-15 | macOS PyTorch runs, E2E with the assistant on | [#777](https://github.com/jonhanke-nam/PsyNeuView/pull/777) changed `sandbox_worker.py`, one of the guarded safety files, without regenerating its hash, so with the assistant on every model run would have been refused. The local run before the push had covered the show_graph tests, not `test_guard_integrity.py`. | The hash list is regenerated with its own command ([#777](https://github.com/jonhanke-nam/PsyNeuView/pull/777)) |
| 2026-12-15 | Backend pytest | On [#777](https://github.com/jonhanke-nam/PsyNeuView/pull/777), `test_built_model_identity.py` (#476) found that drawing the show_graph picture changed what the first Run after it recorded: the same results, 40 fewer recorded steps (550, not 590). The picture analyzed the graph first, and the Run uses the same build, so PsyNeuLink skipped the analysis and its steps. Diagnosed by running the test on the Mac, not by re-running. | The picture analyzes a graph only when PsyNeuLink can't say what learning it has ([#777](https://github.com/jonhanke-nam/PsyNeuView/pull/777)) |
