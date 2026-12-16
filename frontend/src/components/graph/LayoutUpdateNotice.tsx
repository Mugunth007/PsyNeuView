/**
 * "This model's layout was saved on Oct 6; the reference layout has since
 * been updated." (#524)
 *
 * A Reference Model keeps the layout the user saved (#1008), which is right,
 * but when PsyNeuView ships a newer curated layout the user couldn't tell
 * that what they see is the older arrangement. This strip says so and asks:
 *
 *   - Use the updated layout: the user's layout is kept as a named layout
 *     (Mine-<date>, in the editor's Layout list) and the reference one is
 *     shown and becomes the default;
 *   - Keep mine: nothing changes, and it isn't asked again until the
 *     reference layout changes again;
 *   - ×: hidden until the model is next opened. Like every notice it takes
 *     no Escape (docs/dialog-inventory.md).
 *
 * Nothing changes without an answer (docs/design-principles.md). Like the
 * failed-open strip, it sits between the graph toolbar and the canvas, so it
 * covers nothing on the graph.
 */

import { useState } from "react";
import { Button } from "@/components/common/Button";
import { DialogCloseButton } from "@/components/common/dialog/DialogHeader";
import { savedOn, useLayoutUpdateStore } from "@/stores/layoutUpdateStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { rebuildGraph } from "@/utils/graphView";

/** Whether the strip is up: a question, about the model that is open. */
export function useLayoutUpdateShowing(): boolean {
  const offer = useLayoutUpdateStore((s) => s.offer);
  const filePath = useModelStore((s) => s.filePath);
  return !!offer && offer.path === filePath;
}

export function LayoutUpdateNotice() {
  const offer = useLayoutUpdateStore((s) => s.offer);
  const clear = useLayoutUpdateStore((s) => s.clear);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [busy, setBusy] = useState(false);
  const showing = useLayoutUpdateShowing();
  if (!showing || !offer) return null;

  const answer = async (choice: "keep" | "use") => {
    setBusy(true);
    try {
      const resp = await fetch("/api/model/reference-layout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: offer.path, choice }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => null))?.detail ?? resp.statusText);
      const out = await resp.json();
      clear();
      if (choice === "keep") return;
      // Show it: the saved layout, now the reference one.
      const store = useModelStore.getState();
      store.setAutoLayout(false);
      const why = await rebuildGraph();
      if (why) throw new Error(why);
      addNotification(
        "success",
        `Now showing the updated reference layout. Yours is kept as the layout "${out.kept}" (code editor ▸ Layout).`,
        8000,
      );
    } catch (e) {
      addNotification("error", `Couldn't change the layout: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      data-testid="layout-update-notice"
      style={{
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "4px 8px 4px 12px",
        background: "var(--pnv-primary-tint)",
        borderBottom: "1px solid var(--pnv-primary-tint-border)",
        color: "var(--pnv-text)",
        fontSize: "var(--pnv-fs-12)",
        lineHeight: 1.5,
      }}
    >
      <span data-testid="layout-update-message" style={{ flex: 1, minWidth: 0 }}>
        This model's layout was saved on {savedOn(offer.savedAt)}; the reference layout has since been updated.
      </span>
      <Button
        kind="small"
        disabled={busy}
        data-testid="layout-update-use"
        data-tip="Show the updated reference layout. Yours is kept as a named layout you can switch back to."
        onClick={() => void answer("use")}
      >
        Use the updated layout
      </Button>
      <Button
        kind="small"
        disabled={busy}
        data-testid="layout-update-keep"
        data-tip="Keep your layout, and don't ask again until the reference layout changes"
        onClick={() => void answer("keep")}
      >
        Keep mine
      </Button>
      <DialogCloseButton
        onClick={clear}
        label="Dismiss"
        title="Hide until the model is next opened"
        inline
        opacity={0.7}
        testId="layout-update-dismiss"
      />
    </div>
  );
}
