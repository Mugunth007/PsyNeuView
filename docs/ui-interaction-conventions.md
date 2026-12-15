# UI interaction conventions

How interactive elements advertise themselves. Short, because there is really
only one rule with three consequences.

## The rule

**If a press at position X does something, hovering X must say so.**

Three consequences, all worth checking when you add a control:

1. **Actionable implies highlighted.** Hover feedback does not wait for the
   parent to be selected. A control that only changes appearance once you have
   already committed to it cannot be discovered, only stumbled upon.
2. **The reveal region contains the action region.** Never the reverse. If the
   grab target is 24px wide, the highlight must not be triggered by a 20px one —
   the difference is a band where the control works but looks inert.
3. **The reveal survives the approach.** Once shown, hovering the control keeps
   it shown. A highlight that retracts as the pointer travels toward what it
   revealed makes the target flicker in and out from under the cursor.

## Why this needs saying at all

`index.css` carries a global rule:

```css
button:hover { filter: brightness(0.97); }
```

Every real `<button>` therefore gets hover feedback whether or not anyone
thought about it. **Nothing else does.** A `<div onClick>`, a clickable `<span>`,
an SVG affordance on the canvas — all get nothing unless someone wires it by
hand.

That asymmetry is the whole problem. Compliance across the app currently
correlates with element type rather than with intent, which means the codebase
looks well-behaved right up until someone adds a clickable div, and then it
silently is not. An audit under #984 found the app almost entirely compliant —
because it mostly uses `<button>`, not because the rule was being applied.

**So: prefer `<button>` for anything clickable.** You get the affordance, plus
keyboard focus and screen-reader semantics, for free. Reach for a div only when
you genuinely cannot use a button, and then wire hover deliberately.

## What already counts as compliant

Not every interactive element needs a hand-written hover state.

- **Native controls** — `<button>`, `<select>`, `<summary>`, a `<label>` wrapping
  a checkbox. The browser supplies the affordance.
- **Drag surfaces signalled by cursor** — a pannable canvas with
  `cursor: "grab"` that flips to `"grabbing"` on press. The cursor *is* the
  hover feedback, and this is the conventional treatment. `ShowGraphPanel`'s pan
  container and the GSC legend both work this way.

What is *not* compliant is a `div` with `onClick` and `cursor: "pointer"` and
nothing else. That is a control wearing a costume.

## The pointer in the graph view (#1301)

Over the **canvas, nodes and edges** the pointer is the **arrow**, whose tip
is the exact point that clicks. React Flow's stylesheet puts a grab hand on
the pane and a pointer or grab hand on nodes and edges; `index.css`
overrides those under `.graph-pointer-image`, with the image coming from
`utils/graphCursor.ts` at the size chosen in Settings ▸ Appearance. The
**grabbing hand** shows only while a drag is in progress — the canvas being
panned, a node being moved — which is when it carries meaning. Settings ▸
Appearance also offers **Hand** — our own open hand where React Flow put its
grab hand, closing while held (#40) — and two precise pointers (#40): a
**crosshair** and a **circle**, each clicking at its centre (the hot spot is
half the image's size) where a dot is drawn, and drawn heavier while the
button is held over a node or edge, as feedback for the click. **Pointer
size** covers all four and the grabbing hand, which is the drag cursor under
every choice.

**System arrow and hand** (#640) uses the computer's own pointers and none of
ours, for anyone who wants the pointers they know: the arrow (`default`)
over the canvas, the pointing hand (`pointer`) over what can be clicked (a
node, an edge, a control point, a node's connector), the closed hand
(`grabbing`) while the canvas or a node is dragged, and the copy arrow
(`copy`) while a component waits to be placed. Pointer size doesn't apply
to it. The rules are in `index.css` under `.graph-pointer-system`.

The arrow is the *default*, not a replacement for every cursor. A real
control keeps the cursor that says what it does, under either setting:

- A `<button>` inside a node (expand, focus, collapse) and a clickable edge
  label say **pointer** — a click affordance on a control, as above.
- A drag surface with an area — the GSC legend's title bar — says
  **grab**, and **grabbing** while held: a drag surface signalled by cursor,
  as above. Its title is also a real `<button>` ("Drag to move the legend",
  with its own hover), which the arrow keys send to another corner (#593). Under "hand" the edge's hit path shows the hand too
  (`.projection-edge-hit`), since that is a drag surface in the hand's
  idiom; under the arrow it stays the arrow.
- A **control point** — an edge's bend handle, an attachment dot — is a
  point, so it shows the *precise* pointer and never the hand, under every
  setting (#40): the arrow under Arrow and Hand, the crosshair or circle
  under those, with the pressed look while it is held and dragged. In code,
  the `graph-control-point` class; `index.css` reads the pointer from the
  `--graph-pointer-point-cursor` variables GraphCanvas sets. The handle's
  hover growth is what says it can be dragged.
- Text fields keep the **text** cursor, dividers their **resize** cursors,
  and "what is this?" tooltips **help**.

So the rule: *the arrow everywhere in the graph view, and a different cursor
only where it says something specific about a control under it.* A new
cursor on something that is not a control — a node body, an edge, the
pane — is a bug under the arrow setting.

## Prefer declarative CSS over `onMouseEnter` state

For anything repeated — list rows, table cells, items from a `.map` — use a
class and a `:hover` rule rather than React state.

This is not a style preference. `index.css` records the reason (#845): JS that
mutates a shared inline style on mouse events leaves stale backgrounds behind on
re-render. Declarative CSS has no such failure mode, and it avoids extracting a
subcomponent purely to hold a boolean.

```css
.trace-step-row:hover { background: #eef2f8; }
```

**When the background is conditional**, prefer a `filter: brightness(...)` over a
fixed color — a single hover color will fight one of the states. The collapsed
diagnostics bar is amber when there is something to act on and neutral grey when there is not, so
it uses brightness, matching what `button:hover` already does app-wide.

Reach for React state only when the reveal is genuinely *coordinated* — when
hovering one element must change another, or when a control's visibility depends
on hovering something else. `ProjectionEdge`'s bend handles are the one real
case in the app: hovering a handle has to keep the handle rendered, so its
hovered-ness feeds the same predicate that decides whether to render it at all.

## A keyboard way for every mouse gesture (#411)

Whatever the mouse does, the keyboard must be able to do too, without
changing what the mouse does. Adding a component is the worked example:

- **Picking it up.** A component's name in the Components panel is a
  keyboard button (`role="button"`, `tabIndex={0}`, Enter or Space) inside the
  row, which keeps its drag and hover. Not a `<button>`: the row's ☆ is one,
  and a button can't hold a button.
- **Menus take focus when the keyboard opens them**, and the arrow keys move
  between their rows; Esc gives focus back to what opened them. Opened with
  the mouse, focus stays put. The toolbar's PsyNeuView (the app menu, #729),
  File, Edit, View, Tutorials and Help menus work as one menu bar (#712): while one is open, hovering
  another's button opens that one; Right and Left go into and out of a
  submenu, or on to the next or previous menu; Esc closes the innermost
  ([keyboard shortcuts](keyboard-shortcuts.md#the-toolbars-menus)).
- **Where the mouse clicks a point, the keyboard gets a preview.**
  `KeyboardPlacer` shows the component, dashed: beside the selected node, or
  with nothing selected in empty space just beside the graph (right, else
  below, else left), never in a gap inside it (`utils/freeSpot.ts`: nothing
  may overlap). The arrows move it and Enter puts it down. Where the mouse clicks a node, Tab or the arrows ring one
  node at a time and Enter acts on it; a node that refuses says why in words,
  not only in a hover tooltip.
- **Each step is said** in a status message (the placing hint), and focus
  goes back to where the gesture started when it ends.

Tell the two apart by how the gesture started (a key press), never by
changing what a click does.

## Expand and collapse (#418)

One control for everything that folds, so an arrow means the same thing
everywhere. Two forms, one arrow:

**Panel edges: `PanelEdgeHandle`** (`components/common/PanelEdgeHandle.tsx`). The
splitter is the control: a 1px line with a small rounded tab holding the arrow.

- **Drag the line to resize; click the tab to collapse or restore.** A press
  that moves less than 3px is a click, so a click never resizes and a drag
  never collapses. The tab can be dragged too.
- **A collapsed pane keeps its handle on the edge**, with the arrow turned
  round, so it always comes back from where it went. No pane can vanish
  leaving nothing on screen.
- **One control per panel (#553).** Whatever else opens or collapses a panel
  (a toolbar button, a View menu row, a key, a layout in View ▸ Layouts) does exactly what
  its tab does. The Components panel has two states, open and folded to the
  icon strip, and is never hidden: the strip keeps its tab.
- **Tab placement (#530):** centred along the edge, and **hanging off the
  panel** on the side it expands into, like a tab attached to the panel's
  outer edge: its attached side is square, its outer corners round. The line
  runs the edge's full length. The tab moves with the edge and its arrow turns
  round when the panel opens. It is drawn above the canvas.
  - the code editor's off its right edge, centred top to bottom (open or
    collapsed);
  - the bottom panel's off its top edge, centred left to right; when the panel
    is collapsed, a 16px gutter at the window's foot holds it, so the canvas
    ends above it. Docked on the right (Settings ▸ Appearance ▸ Panels, or
    the dock button on its tab bar, or dragging the tab bar's empty part to
    the right edge, #533), it hangs off the panel's left edge, centred top
    to bottom, and the collapsed gutter is at the right;
  - the Components panel's off its right edge, centred top to bottom, as the
    strip and open in full.
- **Keyboard and ARIA, the WAI-ARIA "window splitter" pattern:** the line is
  `role="separator"`, focusable, with `aria-valuenow` (the pane's share, in
  percent). The arrow keys along its axis resize it (10px, Shift for 50px),
  Home and End take it to its limits, and Enter collapses and restores. The
  tab is a `<button>` with `aria-expanded`, `aria-controls` (the pane) and a
  label naming the action and the panel ("Collapse the code editor"). The tab
  is the line's sibling, because a separator's children are presentational.
- **Looks:** the line thickens to 3px `--pnv-primary` on hover, drag and
  focus; the tab turns `--pnv-primary` on `--pnv-primary-tint`; keyboard focus
  gets a 2px `--pnv-primary` ring. Its target is the tab itself: 24px or more
  along the line (28 or 36 on a vertical edge, 40 on a horizontal one), and as
  thick as the room on its side allows (7 to 14px).
- Used on: the code pane, the bottom (Inspector) panel, and the Components
  panel's right edge (fold to the icon strip; that edge only folds, so only
  the tab acts). The two splits are `components/layout/SplitPane.tsx`, which
  replaced Allotment; stored sizes keep their proportions, rounded to a whole
  pixel in CSS so a window resize moves the panes in the same frame.

**Rows and sections: the same arrow, turned** (`DisclosureArrow`, and
`DisclosureDetails` for a native `<details>`, in
`components/common/Disclosure.tsx`).

- **`▸` closed, `▾` open:** the same chevron, turned 90° over 0.12s, in a box
  at the start of the row (16px wide; 12px in a tight list). The open state
  picks the chevron's direction and `index.css` (`.pnv-chevron`) turns it from
  `data-direction`, the one place; nothing sets an inline transform on the
  arrow, which would override it (#463, guarded by
  `disclosureConventions.test.ts` and `e2e/fold-arrow-direction.spec.ts`).
- **The whole row is the target**, and it is a real `<button>` (or a
  `<summary>`) with `aria-expanded`. Hover tints it `--pnv-selection-hover`;
  focus gets the 2px primary ring.
- Used on: Inspector and Run panel sections, Run State, Settings sections and
  lists, the Components tree, File ▸ Open and the Tutorials menu, Validation, Model
  Diagnostics, Developer tests and History steps.

**The arrow points the way the content will move.** An open pane's arrow points
to the edge it folds into; a collapsed pane's points into the window.

**Not disclosures, and they keep their own marks:**

- a menu trigger keeps its trailing `Label ▾` text (it opens a menu; it still
  says `aria-expanded`);
- composition `−` / `+` on the graph (collapse to a node, expand from one) are
  graph operations, not panels; they carry `aria-expanded` too;
- `⤵` (enter) and `▣` (inset) do not fold anything.

**Never** a bordered square in a column of buttons (that is what made #414's
strip chevron read as a palette button), and never a clickable `<div>`.

`frontend/src/disclosureConventions.test.ts` holds the app to this: it fails on
a toggle without `aria-expanded`, a `<div>` or `<span>` toggle, a ternary that
picks between the old glyphs (`▶ ▼ ▸ ▾ ◀ › ⌄`) for open and closed, a raw
`<details>`, or an Allotment splitter. `e2e/expand-collapse-standard.spec.ts`
checks the handles and every listed fold with the mouse and the keyboard.

## Checklist for a new control

- Is it a `<button>`? Then you are done.
- If not, does it have hover feedback that does not depend on selection?
- Is the highlight trigger at least as large as the clickable area?
- If hovering reveals it, does hovering *it* keep it revealed?
- Repeated element? Use a CSS class, not `onMouseEnter`.
- Does it fold something? Use `PanelEdgeHandle` (a panel edge) or `DisclosureArrow`
  in a button with `aria-expanded` (a row), as above.
- Does it have a tooltip? Write `data-tip="…"`, never `title="…"` (see below).

## Tooltips: the app's own, never the browser's (#662)

Every tooltip is drawn by `components/common/AppTooltip.tsx`, mounted once at
the app's root: give the element a `data-tip` and it gets one. It is kept
inside the window (flipping above the control when there is no room below),
shows after the same pause on hover everywhere (`TOOLTIP_DELAY_MS`) and at
once on keyboard focus, describes the control while it shows
(`aria-describedby`), uses the palette's tooltip tokens, and fades in except
under Reduce motion.

The browser's tooltip (`title`) is not used: the operating system draws it,
so the Mac app's window could cut it off, and it never shows on keyboard
focus. Where a `title` was a control's only name — a symbol or icon button —
the same words are its `aria-label` too.

`src/tooltipGuard.test.ts` fails on a `title` on an element. Its allowlist:

- `<option title>`: a dropdown's list is drawn by the operating system,
  outside the page, where the app's tooltip can't go.
- React Flow's zoom and lock buttons set their own `title`; the tooltip moves
  it to `data-tip` (`ADOPTED_TITLES`).
- The SVG `<title>`s in PsyNeuLink's own show_graph pictures (the Show
  Graph panel) are its drawing, not the app's code. An SVG `<title>` written
  in the app's code is flagged: put a `data-tip` on the shape instead (on a
  line, the tooltip goes by the pointer).

`e2e/tooltips-everywhere.spec.ts` checks a page for any `title` left, and a
sample of controls in each area for the tooltip on keyboard focus and inside
the window at its edge.

## History

The rule was written down after #984, which started from bend handles that
could be dragged in places where nothing was drawn and would vanish from under
the cursor as you reached for them. Fixes: #985 (bend handles), #986 (GSC
condition label), #987 (trace step rows, collapsed diagnostics bar).

## Graph hit areas (#250)

Anywhere in or on a node is a click on that node: its fill, outline, label and the whitespace inside. The rules, which `frontend/e2e/graph-hit-areas.spec.ts` checks on every reference model, with ports hidden and shown, and with interface nodes shown at the fitted zoom, zoomed out and zoomed in:

| Thing | Active region | A click |
|---|---|---|
| Mechanism node (any shape) | the whole drawn shape | selects it |
| Something drawn over a node's rim (an arrow's connection dot, with ports shown) | itself | is handed on to the node, which selects; a drag (4 px or more) is its own (moving the arrow's end) |
| Composition, expanded | its header (the grip: drag it there) and border; the inside belongs to what is in it, so an arrow or empty canvas inside is clicked, not the frame | selects it |
| Arrow | its line, widened to a comfortable band; its label, while the label shows | selects it; a drag shapes it |
| Canvas | everything else | clears the selection; a drag pans |

Two traps, both found by #250:
- **Invisible but catching.** A label hidden with `opacity: 0` still takes the pointer. Anything hidden that way gets `pointerEvents: "none"` while hidden.
- **A frame's box is not a frame.** React Flow makes a whole node take the pointer, inline; an open frame overrides that (`index.css`, `!important`) and takes it on its header and border bands only (`.pnv-frame-grab` in `CompositionNode.tsx`). Clicking to place a component finds the frame around the point by position (`GraphCanvas`).
- **A click is not a drag.** A press counts as a drag only after it moves a few pixels (4 px for a connection dot, 6 for an arrow's line). Otherwise a click with a wobble reshapes things, and in Auto makes the layout Custom.

## Clicks on the graph: macOS conventions (#261)

What each gesture means on the graph, as in Finder and Keynote. `frontend/e2e/graph-click-conventions.spec.ts` checks every row, as a Mac and as Windows/Linux.

| Gesture | Meaning |
|---|---|
| Click | select the object, and only it |
| Control-click = right-click = two-finger tap | the context menu for what's under the pointer. On an unselected node it becomes the selection; inside a multi-selection, the selection stays and the menu acts on all of it ("2 nodes selected": Delete 2 nodes, Select only this one). |
| Command-click (Ctrl-click off the Mac) | add to or take from the selection; never a menu |
| Shift-click | add to or take from the selection |
| Shift-drag on empty canvas | draw a selection box |
| Drag on empty canvas | pan |

Every object has a menu: nodes (Inspect, Rename…, Collapse/Expand…, Delete), a multi-selection (Delete N nodes, in one step that one Undo reverses; Select only this one), arrows (Select sender, Select receiver, Reset shape, Rename…, Delete), scheduling arrows and their labels (Edit condition, Delete) and the canvas (Select All, Fit the graph to the window, Show Components…). A menu offers only actions that exist elsewhere too (Delete is also the Delete shortcut, Backspace, which deletes the whole selection, or the selected arrow when no node is selected), and the web view's own menu (Reload, Inspect Element) never appears on the graph.
