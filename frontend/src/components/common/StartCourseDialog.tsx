/**
 * File ▸ Start course session… (#741): the course, the assignment, and what
 * the assignment records, with everything the student should know in plain
 * words before anything is recorded: what is kept and what never is, where it
 * stays, exactly what the hand-in zip will hold, and that the assistant is
 * off. Starting is the consent.
 *
 * Closes the shared ways (#1289): ×, Escape, a click outside, Cancel. Start
 * recording is the default button, so Return in a field starts.
 */

import { useEffect, useState, type ReactNode } from "react";

import { useDiaryStore, type CourseKind } from "@/stores/diaryStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { Button } from "./Button";
import { DialogHeader } from "./dialog/DialogHeader";
import { useDismiss } from "./dialog/useDismiss";

/** Drawn by App; renders nothing until File ▸ Start course session… opens it. */
export function StartCourseDialog() {
  const open = useDiaryStore((s) => s.courseOpen);
  if (!open) return null;
  return <StartCourse />;
}

/** The assignment's choices; the first three are on unless it says otherwise. */
const CHOICES: { kind: CourseKind; label: string; on: boolean }[] = [
  { kind: "save", label: "Saves, each with a copy of the model's code", on: true },
  { kind: "run", label: "Runs, with their settings, inputs and the start of their results", on: true },
  { kind: "error", label: "Errors", on: true },
  { kind: "open", label: "Models you open, by name and folder", on: false },
  { kind: "edit", label: "Edits: what each one changed, in a few words", on: false },
];

const ASSISTANT_OFF = "The AI assistant is off in course sessions until its outside security review is done, so it has no turns to record.";

/** PsyNeuView's own folder for it, the home folder as ~. */
export function shortFolder(folder: string): string {
  return folder.replace(/^\/(Users|home)\/[^/]+/, "~");
}

function Fact({ head, children }: { head: string; children: ReactNode }) {
  return (
    <p style={{ margin: "0 0 6px" }}>
      <strong style={{ color: "var(--pnv-text)" }}>{head}</strong> {children}
    </p>
  );
}

function StartCourse() {
  const setOpen = useDiaryStore((s) => s.setCourseOpen);
  const folder = useDiaryStore((s) => s.folder);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [course, setCourse] = useState("");
  const [assignment, setAssignment] = useState("");
  const [chosen, setChosen] = useState<Set<CourseKind>>(() => new Set(CHOICES.filter((c) => c.on).map((c) => c.kind)));
  const [busy, setBusy] = useState(false);
  const close = () => !busy && setOpen(false);
  useDismiss(true, close);
  // Where it stays is part of what the student is told before starting: ask
  // again if it isn't known yet, and wait for it.
  const missing = !course.trim() || !assignment.trim() ? "Give the course and the assignment first" : !folder ? "Finding where the record will be kept" : null;
  const ready = !missing;
  useEffect(() => {
    if (!folder) void useDiaryStore.getState().load();
  }, [folder]);

  const start = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await useDiaryStore.getState().startCourse({
        course: course.trim(),
        assignment: assignment.trim(),
        record: [...CHOICES.map((c) => c.kind).filter((k) => chosen.has(k)), "note"],
      });
      setOpen(false);
      addNotification("success", "Recording your course session. Pause it from the Recording button in the toolbar; press Recording to review and hand in.", 6000);
    } catch (e) {
      addNotification("error", `Couldn't start the course session: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  const field = { fontSize: "var(--pnv-fs-13)", padding: "4px 8px", minHeight: 28, boxSizing: "border-box" as const };
  const row = { display: "flex", alignItems: "center", gap: 8, minHeight: 24 } as const;

  return (
    <div
      data-testid="start-course-backdrop"
      style={{
        position: "fixed", inset: 0, zIndex: 9000, display: "flex",
        alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)",
      }}
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="start-course-title"
        data-testid="start-course-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(700px, 94%)", maxHeight: "90vh", display: "flex", flexDirection: "column",
          background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)", overflow: "hidden",
        }}
      >
        <DialogHeader title="Start a course session" titleId="start-course-title" onClose={close} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
          style={{ display: "flex", flexDirection: "column", minHeight: 0, fontSize: "var(--pnv-fs-13)" }}
        >
          <div style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 10, overflowY: "auto" }}>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <label style={{ flex: "1 1 180px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span>Course</span>
                <input data-testid="start-course-course" data-autofocus value={course} maxLength={80} onChange={(e) => setCourse(e.target.value)} style={field} />
              </label>
              <label style={{ flex: "2 1 260px", display: "flex", flexDirection: "column", gap: 4 }}>
                <span>Assignment</span>
                <input data-testid="start-course-assignment" value={assignment} maxLength={120} onChange={(e) => setAssignment(e.target.value)} style={field} />
              </label>
            </div>
            <fieldset style={{ border: "1px solid var(--pnv-border-faint)", borderRadius: 6, margin: 0, padding: "4px 12px 8px" }}>
              <legend style={{ padding: "0 4px" }}>What is recorded (choose what your assignment asks for)</legend>
              {CHOICES.map((c) => (
                <label key={c.kind} style={row}>
                  <input
                    type="checkbox"
                    data-testid={`start-course-record-${c.kind}`}
                    checked={chosen.has(c.kind)}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.target.checked) next.add(c.kind);
                      else next.delete(c.kind);
                      setChosen(next);
                    }}
                  />
                  {c.label}
                </label>
              ))}
              <label style={{ ...row, color: "var(--pnv-text-muted)" }} data-tip={ASSISTANT_OFF}>
                <input type="checkbox" data-testid="start-course-record-assistant" checked={false} disabled readOnly />
                Assistant turns: not available, the assistant is off
              </label>
              <div style={row}>The notes you add are always recorded.</div>
            </fieldset>
            {/* In the Tab order, so the keyboard can scroll it into view in a small window. */}
            <div data-testid="start-course-consent" role="group" aria-label="What to know before you start" tabIndex={0} style={{ color: "var(--pnv-text-muted)", fontSize: "var(--pnv-fs-12)", lineHeight: 1.5 }}>
              <Fact head="Never recorded:">
                the screen (there are no screenshots), other apps and files, what you type between saves, or anything while
                paused. The record does show when you paused. Finished training in the Learn tab isn't recorded either, only its
                errors.
              </Fact>
              <Fact head="Where it stays:">
                on this computer, in PsyNeuView's own folder{" "}
                ({folder ? <code data-testid="start-course-folder" data-tip={folder}>{shortFolder(folder)}</code> : "looking it up…"}), with the code of each save among the
                model's versions (File ▸ Versions…). Nothing is sent anywhere. You hand in the file yourself.
              </Fact>
              <Fact head="What you will hand in:">
                one zip with two files and nothing else: <code>report.html</code>, a page to read or print, and{" "}
                <code>record.yaml</code>, the same record as data. They hold the two names above, what is ticked above and your
                notes, each with its time and the model's name and folder, and PsyNeuView's version. Your
                own name isn't added, and a path to a home folder is written as ~, also in the code. You read all of it first, and can add notes but not delete entries.
              </Fact>
              <Fact head="The AI assistant is off">until you stop the session, also while it is paused.</Fact>
              <Fact head="What it shows:">
                how you worked, as a record to read beside your model. It is kept in ordinary files that can be edited, so it isn't
                proof, and the report says so.
              </Fact>
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 20px 14px", borderTop: "1px solid var(--pnv-border-faint)" }}>
            <Button kind="secondary" disabled={busy} data-testid="start-course-cancel" data-tip="Close without recording anything" onClick={close}>
              Cancel
            </Button>
            <Button
              kind="primary"
              isDefault
              type="submit"
              disabled={busy || !ready}
              data-testid="start-course-start"
              data-tip={missing ?? "Start recording this course session"}
            >
              Start recording
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
