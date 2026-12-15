/**
 * File ▸ Start diary session… (#616): a title, an optional theme, and in
 * plain words what the diary records and where it stays. Starting is the
 * consent: nothing is recorded before it, and the Recording pill shows
 * until Stop.
 *
 * Closes the shared ways (#1289): ×, Escape, a click outside, Cancel. Start
 * recording is the default button, so Return in a field starts.
 */

import { useState } from "react";

import { useDiaryStore } from "@/stores/diaryStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { Button } from "./Button";
import { DialogHeader } from "./dialog/DialogHeader";
import { useDismiss } from "./dialog/useDismiss";

/** Drawn by App; renders nothing until File ▸ Start diary session… opens it. */
export function StartDiaryDialog() {
  const open = useDiaryStore((s) => s.startOpen);
  if (!open) return null;
  return <StartDiary />;
}

function defaultTitle(now = new Date()): string {
  return `Diary, ${now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`;
}

function StartDiary() {
  const setOpen = useDiaryStore((s) => s.setStartOpen);
  const folder = useDiaryStore((s) => s.folder);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [title, setTitle] = useState(defaultTitle);
  const [theme, setTheme] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => !busy && setOpen(false);
  useDismiss(true, close);

  const start = async () => {
    const t = title.trim();
    if (!t) return;
    setBusy(true);
    try {
      await useDiaryStore.getState().start(t, theme.trim());
      setOpen(false);
      addNotification("success", "Recording your diary. Pause or stop it from the Recording button in the toolbar.", 5000);
    } catch (e) {
      addNotification("error", `Couldn't start the diary: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  const field = { fontSize: "var(--pnv-fs-13)", padding: "4px 8px", minHeight: 28, boxSizing: "border-box" as const };

  return (
    <div
      data-testid="start-diary-backdrop"
      style={{
        position: "fixed", inset: 0, zIndex: 9000, display: "flex",
        alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)",
      }}
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="start-diary-title"
        data-testid="start-diary-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{ width: "min(500px, 94%)", background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)", overflow: "hidden" }}
      >
        <DialogHeader title="Start a diary session" titleId="start-diary-title" onClose={close} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
          style={{ padding: "12px 20px 16px", display: "flex", flexDirection: "column", gap: 10, fontSize: "var(--pnv-fs-13)" }}
        >
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>Title</span>
            <input
              data-testid="start-diary-name"
              data-autofocus
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              style={field}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>
              Theme <span style={{ color: "var(--pnv-text-muted)" }}>(optional)</span>
            </span>
            <input
              data-testid="start-diary-theme"
              value={theme}
              maxLength={80}
              placeholder="attention, learning rates…"
              onChange={(e) => setTheme(e.target.value)}
              style={field}
            />
          </label>
          <div data-testid="start-diary-consent" style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)", lineHeight: 1.5 }}>
            <p style={{ margin: "0 0 6px" }}>
              <strong style={{ color: "var(--pnv-text)" }}>What is recorded:</strong> each model you open; each save, with its
              code; each run, with its settings and the start of its results; errors; and the notes you add.
            </p>
            <p style={{ margin: "0 0 6px" }}>
              <strong style={{ color: "var(--pnv-text)" }}>What isn't:</strong> your typing between saves, the assistant, the
              screen, or anything while paused.
            </p>
            <p style={{ margin: 0 }}>
              <strong style={{ color: "var(--pnv-text)" }}>Where it stays:</strong> on this computer, in PsyNeuView's own folder
              {folder ? <> (<code data-tip={folder}>{folder.replace(/^\/(Users|home)\/[^/]+/, "~")}</code>)</> : null}, never in your
              project folder. Nothing is sent anywhere. A red Recording button shows until you stop.
            </p>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            <Button kind="secondary" disabled={busy} data-testid="start-diary-cancel" data-tip="Close without starting a diary" onClick={close}>
              Cancel
            </Button>
            <Button
              kind="primary"
              isDefault
              type="submit"
              disabled={busy || !title.trim()}
              data-testid="start-diary-start"
              data-tip={title.trim() ? "Start recording this diary session" : "Give the session a title first"}
            >
              Start recording
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
