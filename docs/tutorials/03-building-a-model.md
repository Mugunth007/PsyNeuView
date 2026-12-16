# Building a model

How to start a brand-new model and grow it on the canvas.

> **What you need:** a running PsyNeuView. No model loaded — you'll create one.

---

## 1. Start a new model

Choose **File ▸ New Model…**. The name box is filled in and selected with
`new_model_1` (or the first `new_model_N` not already in your project folder),
so **Enter** takes it; type over it for a name of your own. A name must be a
Python name (letters, digits and underscores, not starting with a digit) that
isn't already a model file in the folder, and the box says why as you type.

Under the name, **Start from** picks what the model begins as:

- **Blank** (the default): the standard header, `import psyneulink as pnl` and
  one empty `Composition` named after the model. The canvas is empty, with a
  hint, *Add components from the Components panel, or drag one onto the
  canvas*, and a button that opens the panel. The hint goes when the first
  node arrives, which is written into that composition with `add_node`.
  Until then Run, Learn and show_graph say *Add a node to run this
  model* rather than showing an error.
- **Simple pathway (input → output)**: two `TransferMechanism`s,
  **input_node → output_node**, wired by a `MappingProjection`. Runnable at
  once — switch to the **Run** tab and run it (see
  [Running a model](02-running-a-model.md)).

The canvas shows the graph and the **Code Editor** shows the generated
PsyNeuLink source — the two stay in sync.

![A new model, with generated code](assets/building/01-new-model.png)

## 2. Add components from the palette

The **Components** palette (left of the canvas) holds every PsyNeuLink building
block, grouped as PsyNeuLink groups them: mechanisms (processing, then
modulatory), projections, compositions and functions. Each is shown by its
PsyNeuLink class name, such as TransferMechanism; **Names in the panel** in ⚙
Settings ▸ Appearance ▸ Components panel can show short names instead. The
groups start closed so the palette opens short — **click** a heading to open
one. Search finds a component by its class name, its short name or its group,
and each result shows its group in grey.

![The Components palette](assets/building/02-palette.png)

The open panel is as wide as you make it: drag the line on its edge (220 to
480 px, and no more than 40% of the window), or Tab to the line and use ← and
→ (Shift for bigger steps). Double-click the line or press Home for the
default width. The width is remembered, and Reset panel layout puts it back
(#718).

The small arrow tab on the panel's right edge (**‹**) folds it to the **icon
strip**, a narrow column with one menu per category (each with a small corner
chevron); the same tab, now **›**, opens the full panel again, as do ⌘4 and
View ▸ Components panel (open). Hover or Tab to an icon to see what it is,
or turn on **Icon strip labels** in Settings for its name under it. To keep
your Favorites and Recent components in the strip too, turn on **Show
Favorites and Recent components in the icon strip**: they sit at the bottom,
under a thin line. To add a component to your Favorites, hover its row and
click the empty star that appears; a favorite keeps its filled star.

There are two ways to add a component, and they do exactly the same thing:

- **Click** it, then **click the graph** where it should go. It is added there. With **Keep placing** (the default, #696) it stays picked up, so each further click on the graph adds another; clicking it again in the panel keeps it picked, and the hint bar pulses "Still placing" to say so (#717). **Esc**, **Done** in the hint bar, or a click on its strip tile puts it down. With **Place once**, one click on the graph adds one and puts it back; Option-click puts down several (#252).
- **Drag** it onto the canvas — useful when you care where it lands.

A **function** goes onto a mechanism, not onto the canvas: click it and then
click a mechanism, or drag it onto one (while you drag, the mechanisms that can
take it glow). The mechanism's `function=` changes, with a notice such as
"decision now uses Logistic", and one Undo takes it back. A mechanism that
can't take the function says why.

Rather than opening groups, you can **search**: type into the box at the top of
the palette and the matching components are listed directly. **Edit ▸ Add
component…** opens the panel with its search box ready to type in.

> **Labels are short; types are full.** The palette lists a component as
> *Transfer*, not *TransferMechanism* — hover it and the tooltip gives the real
> PsyNeuLink type. Searching matches either, so typing `TransferMechanism`
> finds it even though the list says `Transfer`.

New components arrive under a generated name — `New_TransferMechanism_1`, and so
on — which you can change in the [inspector](05-editing-inspector.md). The
canvas and the Code Editor update together: the node appears, its declaration is
written into the source, and it's added to the composition.

![Searching for TransferMechanism and clicking it to add the node](assets/building/03-palette-click-add.png)

## 3. Wire and customize

- **Connect** nodes by dragging from a node's connector (the small handle on
  its top edge, shown on hover) onto anywhere on another node. While you drag,
  the nodes you can drop on pulse with a teal halo. From a control, gating or
  learning mechanism the connection's type follows the sender: it asks which
  parameter to control or which port to gate, and a learning mechanism is
  dropped on an arrow.
- **Customize** any node's parameters, ports, or function — see
  [Editing via the inspector](05-editing-inspector.md) and
  [Editing via the code editor](06-editing-code.md).

---

## What you can expect

- [x] **New Model** produces a valid PsyNeuLink model, blank (one empty
      `Composition`, with a hint on the canvas) or a runnable input → output
      pathway, with matching source in the Code Editor.
- [x] The canvas and the generated code stay in sync.
- [x] The palette exposes the full PsyNeuLink component set.
- [x] **Picking a palette component and clicking the graph adds it** — to the canvas, to the generated
      source, and to the composition, under a generated default name.

> Click-to-add is verified by the spec. The **drag** variants — drag-to-add and
> drag-to-connect — are demonstrated here but not auto-captured, because HTML5
> drag-drop is brittle to script. Both routes call the same code to change the
> model, so what's gated above holds for either.

---

## Further reading

PsyNeuView visualizes the model; for the underlying concepts and full API, see the PsyNeuLink docs on [Mechanisms](https://princetonuniversity.github.io/PsyNeuLink/Mechanism.html), [Projections](https://princetonuniversity.github.io/PsyNeuLink/Projection.html), and [Compositions](https://princetonuniversity.github.io/PsyNeuLink/Composition.html).

## How this tutorial stays accurate

```bash
cd frontend
npm run tutorials:capture
```

**Validated by:** [`frontend/e2e/tutorials/building.tutorial.spec.ts`](https://github.com/jonhanke-nam/PsyNeuView/blob/devel/frontend/e2e/tutorials/building.tutorial.spec.ts)
**Tracking:** #665 (under the tutorials umbrella #662)
