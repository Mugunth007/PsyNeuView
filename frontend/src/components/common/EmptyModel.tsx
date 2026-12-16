/**
 * A model with a composition and no nodes yet (#704): what Open ▸ New Model
 * makes. The canvas shows a hint where the graph will be; Run, Learn
 * and show_graph say plainly that there is nothing to work on yet,
 * rather than an error or an empty table.
 */

import { Button } from "./Button";
import { useModelStore } from "@/stores/modelStore";
import { usePaletteStore } from "@/stores/paletteStore";

/** Open, with no error, a composition, and not one node in it. */
export function useEmptyModel(): boolean {
  return useModelStore(
    (s) => !!s.filePath && !s.modelError && s.compositionNames.length > 0 && s.nodes.length === 0,
  );
}

/** Unfold the Components panel and put the cursor in its search box. */
export function openComponentsPanel(): void {
  usePaletteStore.getState().setOpen(true);
  requestAnimationFrame(() => {
    document.querySelector<HTMLInputElement>('[data-testid="palette-sidebar"] input[aria-label="Search components"]')?.focus();
  });
}

/** The canvas's hint, centred, until the first node is placed. */
export function EmptyCanvasHint() {
  return (
    <div
      data-testid="canvas-empty-hint"
      role="status"
      style={{
        position: "absolute",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        textAlign: "center",
        color: "var(--pnv-text-hint)",
        fontSize: "var(--pnv-fs-14)",
        lineHeight: 1.6,
        zIndex: 5,
        maxWidth: 360,
        // The canvas behind stays clickable, so a component picked up can be
        // put down right here; only the button takes the pointer.
        pointerEvents: "none",
      }}
    >
      <div style={{ marginBottom: 12 }}>
        Add components from the Components panel, or drag one onto the canvas.
      </div>
      <Button
        kind="secondary"
        data-testid="canvas-empty-open-components"
        onClick={openComponentsPanel}
        style={{ pointerEvents: "auto" }}
      >
        Open the Components panel
      </Button>
    </div>
  );
}

/** A tab's state for a model with no nodes: "Add a node to run this model." */
export function EmptyModelNotice({ to, fontSize = "var(--pnv-fs-13)" }: { to: string; fontSize?: string | number }) {
  return (
    <div
      data-testid="empty-model-state"
      style={{ padding: 16, color: "var(--pnv-text-hint)", fontSize, lineHeight: 1.6 }}
    >
      <div>Add a node to {to} this model.</div>
      <div style={{ marginTop: 10 }}>
        <Button kind="secondary" data-testid="empty-model-open-components" onClick={openComponentsPanel}>
          Open the Components panel
        </Button>
      </div>
    </div>
  );
}
