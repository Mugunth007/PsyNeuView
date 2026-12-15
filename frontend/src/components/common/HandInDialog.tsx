/**
 * Review and hand in… (#741): the whole record of a course session, as the
 * hand-in zip will hold it. Both of its files are here in full, built by the
 * backend, and an export gives those same bytes or is refused. The student
 * can add notes; nothing here removes or changes an entry.
 *
 * While the session is active the review is open but the export waits: Stop
 * session ends it, and says that it can't be started again.
 *
 * The report is drawn in a sandboxed frame, where no script runs, so what a
 * model or a note holds can't act on the app.
 *
 * In the Mac app the zip goes where its save panel says; in a browser it is a
 * download. Closes the shared ways (#1289): ×, Escape (also from inside the
 * report), a click outside, Close.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { useDiaryStore, type HandIn } from "@/stores/diaryStore";
import { hasFileBridge, pickSavePath } from "@/utils/fileBridge";
import { Button } from "./Button";
import { diaryDictationControl } from "./DiaryPanel";
import { DiaryNoteBox } from "./DiaryNoteBox";
import { DialogHeader } from "./dialog/DialogHeader";
import { handleEscape, useDismiss } from "./dialog/useDismiss";
import { shortFolder } from "./StartCourseDialog";

/** Drawn by App; renders nothing until Review and hand in… opens it. */
export function HandInDialog() {
  const id = useDiaryStore((s) => s.handInId);
  if (!id) return null;
  return <Review key={id} id={id} />;
}

function size(bytes: number): string {
  return bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
}

/** Saves the zip; the place it went, or null when the save panel was canceled. */
async function exportHandIn(id: string, handIn: HandIn): Promise<string | null> {
  let destination: string | undefined;
  if (hasFileBridge()) {
    const picked = await pickSavePath({ defaultName: handIn.filename, extensions: ["zip"], message: "Save the file to hand in" });
    if (!picked) return null;
    destination = /\.zip$/i.test(picked) ? picked : `${picked}.zip`;
  }
  const resp = await fetch("/api/diary/handin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, digest: handIn.digest, ...(destination ? { destination } : {}) }),
  });
  if (!resp.ok) {
    const detail = (await resp.json().catch(() => ({}))).detail;
    throw new Error(typeof detail === "string" ? detail : `the server answered ${resp.status}`);
  }
  if (destination) return shortFolder((await resp.json()).saved);
  const url = URL.createObjectURL(await resp.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = handIn.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // After the click has been handled; revoking at once can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return `your downloads, as ${handIn.filename}`;
}

function Review({ id }: { id: string }) {
  const close = useDiaryStore((s) => s.closeHandIn);
  const folder = useDiaryStore((s) => s.folder);
  const active = useDiaryStore((s) => (s.active?.id === id ? s.active : null));
  const revision = useDiaryStore((s) => s.revision);
  const [handIn, setHandIn] = useState<HandIn | null>(null);
  const [shown, setShown] = useState("report.html");
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  useDismiss(true, close);

  const load = useCallback(async () => {
    const next = await useDiaryStore.getState().loadHandIn(id);
    setHandIn(next);
  }, [id]);

  useEffect(() => {
    let live = true;
    useDiaryStore
      .getState()
      .loadHandIn(id)
      .then((next) => live && setHandIn(next))
      .catch((e) => live && setError(`Couldn't read the record: ${e instanceof Error ? e.message : e}`));
    return () => {
      live = false;
    };
  }, [id, revision, active?.paused]);

  const act = async (what: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (e) {
      setError(`${failed}: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  const doExport = () =>
    act(async () => {
      if (!handIn) return;
      setSaved(null);
      try {
        const where = await exportHandIn(id, handIn);
        if (where) setSaved(where);
      } catch (e) {
        // Changed since it was shown (another window): show it as it is now.
        setRead(false);
        await load().catch(() => undefined);
        throw e;
      }
    }, "Couldn't export the hand-in file");

  const file = handIn?.files.find((f) => f.name === shown);
  const stopped = !active && !!handIn?.ready;

  return (
    <div
      data-testid="hand-in-backdrop"
      style={{
        position: "fixed", inset: 0, zIndex: 9000, display: "flex",
        alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)",
      }}
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hand-in-title"
        data-testid="hand-in-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(1120px, 96%)", height: "92vh", display: "flex", flexDirection: "column",
          background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)", overflow: "hidden",
        }}
      >
        <DialogHeader title="Review and hand in" titleId="hand-in-title" onClose={close} />
        <div style={{ flex: 1, minHeight: 0, padding: "10px 20px", display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", fontSize: "var(--pnv-fs-13)" }}>
          <div data-testid="hand-in-facts" style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)", lineHeight: 1.5 }}>
            <strong style={{ color: "var(--pnv-text)" }}>This is everything you will hand in:</strong> one zip with the two files
            below, exactly as shown, and nothing else. No screenshots, no other files, and your own name isn't added. Read all of
            it. You can add notes, but not delete entries. The record is kept on this computer
            {folder ? <> (<code data-tip={folder}>{shortFolder(folder)}</code>)</> : null}, and exporting sends it nowhere: you
            hand in the file yourself.
          </div>
          {!!handIn?.hidden_homes.length && (
            <div
              role="note"
              data-testid="hand-in-hidden-homes"
              style={{ padding: "6px 10px", border: "1px solid var(--pnv-warning-border)", borderRadius: 4, background: "var(--pnv-warning-tint)", color: "var(--pnv-warning-text-on-tint)", fontSize: "var(--pnv-fs-12)", lineHeight: 1.5, flexShrink: 0, maxHeight: 96, overflowY: "auto" }}
            >
              <strong>Your code holds a path to someone's home folder, which shows their name.</strong> The hand-in writes it as ~
              and says so: {handIn.hidden_homes.map((h) => `${h.file}, ${h.lines} (entry ${h.entry})`).join("; ")}. Your own file
              isn't changed, so it still shows the name if you hand that in too. A name written some other way isn't found: look
              for it as you read.
            </div>
          )}
          <div style={{ flex: "1 0 260px", display: "flex", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: "4 1 480px", minWidth: 0, minHeight: 260, display: "flex", flexDirection: "column", gap: 8 }}>
              <div role="group" aria-label="Files in the zip" style={{ display: "flex", gap: 8 }}>
                {(handIn?.files ?? []).map((f) => (
                  <Button
                    key={f.name}
                    kind="small"
                    aria-pressed={shown === f.name}
                    data-testid={`hand-in-file-${f.name}`}
                    data-tip={f.name === "report.html" ? "The report, as your instructor will see it" : "The same record as data, with every saved version of the code in full"}
                    onClick={() => setShown(f.name)}
                    style={{ minHeight: 24, fontWeight: shown === f.name ? 700 : 400 }}
                  >
                    {f.name} ({size(f.bytes)})
                  </Button>
                ))}
              </div>
              <div style={{ flex: 1, minHeight: 220, display: "flex", border: "1px solid var(--pnv-border)" }}>
                {!file ? (
                  <span style={{ padding: 8, color: "var(--pnv-text-muted)" }}>{error ? "" : "Loading…"}</span>
                ) : file.name.endsWith(".html") ? (
                  // No allow-scripts: nothing in the report can run. Same-origin
                  // only so Escape pressed inside it reaches the dialog.
                  <iframe
                    ref={frame}
                    aria-label="The report you will hand in"
                    data-testid="hand-in-report"
                    sandbox="allow-same-origin"
                    tabIndex={0}
                    srcDoc={file.text}
                    onLoad={() => frame.current?.contentWindow?.addEventListener("keydown", handleEscape)}
                    // The report is a black-on-white page in both themes, as it prints.
                    style={{ flex: 1, border: "none", background: "white" }}
                  />
                ) : (
                  <pre
                    data-testid="hand-in-record"
                    tabIndex={0}
                    aria-label="record.yaml"
                    style={{ flex: 1, margin: 0, padding: 8, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "var(--pnv-font-mono)", fontSize: "var(--pnv-fs-12)" }}
                  >
                    {file.text}
                  </pre>
                )}
              </div>
            </div>
            <div style={{ flex: "1 1 220px", minWidth: 0 }}>
              {handIn && (
                <DiaryNoteBox
                  onAdd={(text, origin) =>
                    active ? useDiaryStore.getState().addNote(text, origin) : useDiaryStore.getState().addReviewNote(id, text, origin)
                  }
                  disabledReason={active?.paused ? "The course session is paused. Resume or stop it to add a note." : null}
                  renderDictate={diaryDictationControl()}
                />
              )}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 20px 14px", borderTop: "1px solid var(--pnv-border-faint)", flexWrap: "wrap", fontSize: "var(--pnv-fs-13)" }}>
          <div style={{ flex: "1 1 260px", minWidth: 0 }}>
            {active ? (
              <span data-testid="hand-in-active">
                This session is still {active.paused ? "paused" : "recording"}. Stop it to hand it in; a stopped session can't be
                started again.
              </span>
            ) : (
              <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 24 }}>
                <input type="checkbox" data-testid="hand-in-read" checked={read} disabled={!stopped} onChange={(e) => setRead(e.target.checked)} />
                I have read through the whole record
              </label>
            )}
            {error && (
              <div role="alert" data-testid="hand-in-error" style={{ color: "var(--pnv-danger)", fontSize: "var(--pnv-fs-12)" }}>
                {error}
              </div>
            )}
            <div role="status" data-testid="hand-in-saved" style={{ fontSize: "var(--pnv-fs-12)", overflowWrap: "anywhere" }}>
              {saved ? `Saved to ${saved}. It hasn't been sent: hand it in yourself, the way your course asks.` : ""}
            </div>
          </div>
          <Button kind="secondary" data-testid="hand-in-close" data-tip={active && !active.paused ? "Close the review. Recording carries on" : "Close the review. The record stays on this computer, under File ▸ Diary…"} onClick={close}>
            Close
          </Button>
          {active ? (
            <Button
              kind="primary"
              disabled={busy}
              data-testid="hand-in-stop"
              data-tip="End this course session for good. You can still add notes, then export"
              onClick={() => void act(() => useDiaryStore.getState().stop(), "Couldn't stop the session")}
            >
              Stop session
            </Button>
          ) : (
            <Button
              kind="primary"
              disabled={busy || !stopped || !read}
              data-testid="hand-in-export"
              data-tip={read ? "Save the zip on this computer. Nothing is sent" : "Read the record and tick the box first"}
              onClick={() => void doExport()}
            >
              {hasFileBridge() ? "Export hand-in file…" : "Export hand-in file"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
