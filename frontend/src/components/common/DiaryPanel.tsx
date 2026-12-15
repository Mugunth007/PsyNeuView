/**
 * File ▸ Diary…, or a press on the Recording pill (#616): the session being
 * recorded, its entries (newest first), the note box, Pause or Resume, Stop,
 * and Export to Markdown. With no session recorded it offers Start, and the
 * earlier sessions to export. A course session (#741) has Review and hand
 * in… in place of Stop and Export.
 *
 * Closes the shared ways (#1289): ×, Escape, a click outside, Close.
 */

import { useEffect, useState, type ReactNode } from "react";

import { useDiaryStore, type CourseInfo, type DiaryRecord, type DiarySessionSummary } from "@/stores/diaryStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { downloadText } from "@/utils/trialSets";
import { Button } from "./Button";
import { DiaryNoteBox, type DictationTarget } from "./DiaryNoteBox";
import { DialogHeader } from "./dialog/DialogHeader";
import { useDismiss } from "./dialog/useDismiss";

/**
 * #617's press-to-talk button: set once, at startup, by diaryDictation.tsx,
 * and drawn beside Add note. Null means typing only.
 */
let dictationControl: ((target: DictationTarget) => ReactNode) | null = null;
export function setDiaryDictationControl(render: ((target: DictationTarget) => ReactNode) | null): void {
  dictationControl = render;
}

/** The microphone button for a note box, where there is one (also HandInDialog's). */
export function diaryDictationControl(): ((target: DictationTarget) => ReactNode) | undefined {
  return dictationControl ?? undefined;
}

/** Drawn by App; renders nothing until File ▸ Diary… or the pill opens it. */
export function DiaryPanel() {
  const open = useDiaryStore((s) => s.panelOpen);
  if (!open) return null;
  return <Diary />;
}

export async function exportDiary(id: string): Promise<string> {
  const resp = await fetch(`/api/diary/export?id=${encodeURIComponent(id)}`);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(typeof data.detail === "string" ? data.detail : "The diary couldn't be exported");
  downloadText(data.filename, data.markdown, "text/markdown");
  return data.filename as string;
}

function time(at: number): string {
  return new Date(at * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function fileName(path?: string): string {
  return path ? path.split(/[\\/]/).pop() || path : "";
}

/** One line for an entry: what happened, in words. */
export function describeRecord(r: DiaryRecord): string {
  switch (r.kind) {
    case "start":
      return "Started recording";
    case "pause":
      return "Paused";
    case "resume":
      return "Resumed";
    case "stop":
      return "Stopped recording";
    case "open":
      return `Opened ${fileName(r.file_path)}`;
    case "save":
      return r.checkpoint
        ? `Saved ${fileName(r.file_path)} (${r.lines ?? "?"} lines, kept as a version)`
        : `Saved ${fileName(r.file_path)}${r.code_missing ? `; code not kept: ${r.code_missing}` : ""}`;
    case "run": {
      const s = r.summary ?? {};
      const n = s.num_trials;
      return `Ran ${s.composition ?? "the model"}${n != null ? `, ${n} trial${n === 1 ? "" : "s"}` : ""}`;
    }
    case "error":
      return `Error${r.line ? ` (line ${r.line})` : ""}: ${r.message ?? ""}`;
    case "edit":
      return `Edit: ${r.text ?? ""}`;
    case "note":
      return r.text ?? "";
    default:
      return String(r.kind);
  }
}

function Diary() {
  const active = useDiaryStore((s) => s.active);
  const shownId = useDiaryStore((s) => s.shownId);
  const revision = useDiaryStore((s) => s.revision);
  const close = useDiaryStore((s) => s.closePanel);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [records, setRecords] = useState<DiaryRecord[] | null>(null);
  const [title, setTitle] = useState<string>("");
  // A course session (#741) is handed in from its review, not exported here.
  const [course, setCourse] = useState<CourseInfo | null>(null);
  const [sessions, setSessions] = useState<DiarySessionSummary[]>([]);
  const [busy, setBusy] = useState(false);
  useDismiss(true, close);

  useEffect(() => {
    let live = true;
    if (shownId) {
      void fetch(`/api/diary/session?id=${encodeURIComponent(shownId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!live || !d) return;
          setRecords(d.records ?? []);
          setTitle(d.title ?? "");
          setCourse(d.course ?? null);
        });
    }
    void fetch("/api/diary/sessions")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d && setSessions(d.sessions ?? []));
    return () => {
      live = false;
    };
  }, [shownId, revision, active?.paused]);

  const recordingThis = !!active && active.id === shownId;
  const act = async (what: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try {
      await what();
    } catch (e) {
      addNotification("error", `${failed}: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };
  const doExport = (id: string) =>
    act(async () => {
      const name = await exportDiary(id);
      addNotification("success", `Exported the diary as ${name}.`, 5000);
    }, "Couldn't export the diary");

  const earlier = sessions.filter((s) => s.id !== shownId);

  return (
    <div
      data-testid="diary-backdrop"
      style={{
        position: "fixed", inset: 0, zIndex: 9000, display: "flex",
        alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)",
      }}
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="diary-panel-title"
        data-testid="diary-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(620px, 94%)", maxHeight: "86vh", display: "flex", flexDirection: "column",
          background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)", overflow: "hidden",
        }}
      >
        <DialogHeader title="Diary" titleId="diary-panel-title" onClose={close} />
        <div style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 12, overflowY: "auto", fontSize: "var(--pnv-fs-13)" }}>
          {shownId ? (
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
              <strong data-testid="diary-panel-session-title" style={{ fontSize: "var(--pnv-fs-14)" }}>{title}</strong>
              <span data-testid="diary-panel-state" style={{ color: recordingThis ? "var(--pnv-danger)" : "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)" }}>
                {recordingThis ? (active!.paused ? "Paused" : "Recording") : "Stopped"}
              </span>
            </div>
          ) : (
            <p style={{ margin: 0, color: "var(--pnv-text-muted)" }}>
              No diary session is being recorded. A session records the models you open, your saves with their code, runs,
              errors and your notes, on this computer only.
            </p>
          )}

          {recordingThis && (
            <DiaryNoteBox
              onAdd={(text, origin) => useDiaryStore.getState().addNote(text, origin)}
              disabledReason={active!.paused ? "The diary is paused. Resume to add a note." : null}
              renderDictate={diaryDictationControl()}
            />
          )}

          {shownId && (
            <ol data-testid="diary-entries" aria-label="Diary entries, newest first" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
              {records === null ? (
                <li style={{ color: "var(--pnv-text-muted)" }}>Loading…</li>
              ) : (
                [...records].reverse().map((r, i) => (
                  <li
                    key={`${r.at}-${i}`}
                    data-testid="diary-entry"
                    data-kind={r.kind}
                    style={{
                      display: "grid", gridTemplateColumns: "88px 1fr", gap: 8, alignItems: "baseline",
                      color: r.type === "event" ? "var(--pnv-text-muted)" : r.kind === "error" ? "var(--pnv-danger)" : "var(--pnv-text)",
                      fontStyle: r.type === "event" ? "italic" : undefined,
                    }}
                  >
                    <span style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)", fontVariantNumeric: "tabular-nums" }}>{time(r.at)}</span>
                    <span style={{ whiteSpace: r.kind === "note" ? "pre-wrap" : undefined, overflowWrap: "anywhere" }}>
                      {r.kind === "note" && <span style={{ color: "var(--pnv-text-muted)" }}>{r.source === "spoken" || r.spoken ? "Note (spoken): " : "Note: "}</span>}
                      {describeRecord(r)}
                    </span>
                  </li>
                ))
              )}
            </ol>
          )}

          {earlier.length > 0 && (
            <div>
              <div style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginBottom: 4 }}>Earlier sessions</div>
              <ul data-testid="diary-sessions" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                {earlier.slice(0, 20).map((s) => (
                  <li key={s.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} data-tip={s.theme ? `Theme: ${s.theme}` : undefined}>
                      {s.title}{" "}
                      <span style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)" }}>
                        {new Date(s.started_at * 1000).toLocaleDateString("en-US")} · {s.entries} entr{s.entries === 1 ? "y" : "ies"}
                      </span>
                    </span>
                    <Button kind="small" data-testid="diary-session-show" data-tip="Show this session's entries" onClick={() => useDiaryStore.getState().openPanel(s.id)}>
                      Show
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, padding: "10px 20px 14px", borderTop: "1px solid var(--pnv-border-faint)", flexWrap: "wrap" }}>
          {recordingThis ? (
            <>
              <Button
                kind="secondary"
                disabled={busy}
                data-testid="diary-panel-pause"
                data-tip={active!.paused ? "Start recording again" : "Record nothing until you resume"}
                onClick={() => void act(() => (active!.paused ? useDiaryStore.getState().resume() : useDiaryStore.getState().pause()), "Couldn't change the diary")}
              >
                {active!.paused ? "Resume" : "Pause"}
              </Button>
              {/* A course session is stopped in its review, which says what stopping means. */}
              {!active!.course && <Button
                kind="secondary"
                disabled={busy}
                data-testid="diary-panel-stop"
                data-tip="End this diary session. It stays on this computer, to export"
                onClick={() =>
                  void act(async () => {
                    await useDiaryStore.getState().stop();
                    addNotification("info", "Stopped recording the diary. Export it from here, or File ▸ Diary… later.", 5000);
                  }, "Couldn't stop the diary")
                }
              >
                Stop session
              </Button>}
            </>
          ) : (
            !active && (
              <Button
                kind="secondary"
                data-testid="diary-panel-start"
                data-tip="Start recording a new diary session"
                onClick={() => {
                  close();
                  useDiaryStore.getState().setStartOpen(true);
                }}
              >
                Start a session…
              </Button>
            )
          )}
          {shownId && course && (
            <Button kind="secondary" disabled={busy} data-testid="diary-panel-hand-in" data-tip="Read everything this course session recorded, add notes, and save the file to hand in" onClick={() => useDiaryStore.getState().openHandIn(shownId)}>
              Review and hand in…
            </Button>
          )}
          {shownId && !course && (
            <Button kind="secondary" disabled={busy} data-testid="diary-panel-export" data-tip="Save this session as a Markdown file: code in fenced blocks, runs as tables" onClick={() => void doExport(shownId)}>
              Export to Markdown
            </Button>
          )}
          <span style={{ flex: 1 }} />
          <Button kind="primary" isDefault data-testid="diary-panel-close" data-tip={active && !active.paused ? "Close the diary. Recording carries on" : "Close the diary"} onClick={close}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
