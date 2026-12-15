/**
 * Why you can't type here (#767): a box over the code editor that appears only
 * when someone tries to change a read-only file.
 *
 * It used to be a banner above the code, there the whole time a read-only file
 * was open. The quiet line under the model's name says "read only" all the
 * time; the reason is worth the room only when it answers something you just
 * did. So `readOnlyTries` listens for the ways of editing (typing, Return,
 * Backspace and Delete, paste, cut, text dropped in, dictation), and nothing
 * else: moving about, selecting, copying, Find and the app's shortcuts are not
 * tries.
 *
 * One box for every reason (utils/modelAccess.ts), in the model card's words
 * and with its actions. It lies over the code rather than pushing it down, at
 * the top, or at the foot when the line being edited is up there. × and Escape
 * close it; the next try brings it back.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import { Button } from "@/components/common/Button";
import { DialogCloseButton } from "@/components/common/dialog/DialogHeader";
import { useDismiss } from "@/components/common/dialog/useDismiss";
import { openSettings } from "@/components/common/settings/sections";
import { editWords } from "@/components/layout/ModelCard";
import { useAllowEditing } from "@/hooks/useModelAccess";
import type { ModelAccess, ReadOnlyReason } from "@/utils/modelAccess";
import { requestSaveCopy } from "@/utils/saveRequest";

/** A try at editing. `lineTop` says where its line is now, from the top of the editor, in px (null: scrolled out of view). */
export interface EditTry {
  lineTop: () => number | null;
}

/** Calls `onTry` whenever someone tries to change the text while it is read only. */
export function readOnlyTries(onTry: (tried: EditTry) => void) {
  const tell = (view: EditorView) => {
    if (!view.state.readOnly) return false;
    onTry({
      lineTop: () => {
        const line = view.coordsAtPos(view.state.selection.main.head);
        return line ? line.top - view.dom.getBoundingClientRect().top : null;
      },
    });
    return true;
  };
  return [
    // Everything the browser would put in or take out of the text: typing,
    // dictation, and the keys the editor's own keymap leaves alone. Undo isn't
    // a change of this text: PsyNeuView's covers the whole model.
    EditorView.domEventHandlers({
      beforeinput: (e, view) =>
        e.inputType !== "historyUndo" && e.inputType !== "historyRedo" && tell(view),
    }),
    // The ones CodeMirror takes before the browser gets to them.
    EditorView.domEventObservers({
      keydown: (e, view) => {
        const enter = e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey;
        if (e.key === "Backspace" || e.key === "Delete" || enter) tell(view);
      },
      paste: (_, view) => void tell(view),
      cut: (_, view) => void tell(view),
      // A dropped file opens as a model; it isn't text for this one.
      drop: (e, view) => {
        if (!e.dataTransfer?.files.length) tell(view);
      },
    }),
  ];
}

/** The button that helps, for each reason. */
function HelpButton({ reason, onDone }: { reason: ReadOnlyReason; onDone: () => void }) {
  const { unlock, allowCheckoutEdits } = useAllowEditing();
  const button = (testId: string, label: string, onClick: () => void) => (
    <Button kind="secondary" size="slim" data-testid={testId} onClick={onClick}>
      {label}
    </Button>
  );
  if (reason === "lock" || reason === "protected") {
    return button("read-only-box-unlock", "Unlock this model", () => void unlock().then(onDone));
  }
  if (reason === "checkout") {
    return button("read-only-box-allow-checkout", "Allow edits to this checkout", () =>
      void allowCheckoutEdits(true).then(onDone),
    );
  }
  return button("read-only-box-save-copy", "Save a copy as…", () => {
    onDone();
    requestSaveCopy();
  });
}

function Box({ access, reason, tried, onClose }: { access: ModelAccess; reason: ReadOnlyReason; tried: EditTry; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose);
  // Never over the line someone just tried to change, also once the box has
  // grown: in a narrower pane its words take more lines.
  const [atFoot, setAtFoot] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const top = tried.lineTop();
      setAtFoot(top !== null && top < el.offsetHeight);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tried]);

  return (
    <div
      ref={ref}
      data-testid="read-only-box"
      data-reason={reason}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        // At the foot, above a model error if one is showing there.
        ...(atFoot ? { bottom: "var(--editor-banner-h, 0px)" } : { top: 0 }),
        zIndex: 6,
        padding: "6px 8px 8px 12px",
        background: "var(--pnv-warning-tint)",
        [atFoot ? "borderTop" : "borderBottom"]: "2px solid var(--pnv-warning-tag-border)",
        boxShadow: "var(--pnv-shadow-float)",
        fontSize: "var(--pnv-fs-12)",
        lineHeight: 1.45,
        color: "var(--pnv-warning-tag-text)",
        display: "flex",
        gap: 8,
        alignItems: "flex-start",
      }}
    >
      <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
        <strong style={{ fontWeight: 600 }}>This model is read only.</strong> {editWords(access, {}).reason}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 6 }}>
          <HelpButton reason={reason} onDone={onClose} />
          {reason === "managed" && (
            <Button kind="link" onClick={() => openSettings("developer")}>
              Open Settings ▸ Developer
            </Button>
          )}
        </div>
      </div>
      <DialogCloseButton
        onClick={onClose}
        label="Dismiss"
        title="Dismiss (Escape)"
        color="var(--pnv-warning-tag-text)"
        inline
        testId="read-only-box-dismiss"
      />
    </div>
  );
}

/**
 * The live region is always in the page, empty until there is something to
 * say: one added along with its first message is often not read out. It comes
 * after the code, so Tab goes from the text to the box's buttons.
 */
export function ReadOnlyBox({ access, tried, onClose }: { access: ModelAccess; tried: EditTry | null; onClose: () => void }) {
  return (
    <div role="status" data-testid="read-only-announcement">
      {tried && access.reason && <Box access={access} reason={access.reason} tried={tried} onClose={onClose} />}
    </div>
  );
}
