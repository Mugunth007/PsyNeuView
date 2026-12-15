/**
 * The Recording pill (#616): shown in the toolbar for as long as a diary
 * session lasts, so recording is never out of sight. A press on it opens
 * the diary (notes, Stop, Export); Pause beside it records nothing until
 * Resume. Nothing shows while no session is recorded.
 *
 * It stands beside the app's name, as the Developer badge does: always in
 * sight, and never under a notice, which stack at the top right. It comes
 * only when the user starts a session and goes only when they stop it;
 * Recording and Paused (Pause and Resume) take the same width, so pausing
 * moves nothing. The dot fades gently while recording, and stands still
 * under Reduce motion.
 */

import type { CSSProperties } from "react";

import { useDiaryStore } from "@/stores/diaryStore";
import { useNotificationStore } from "@/stores/notificationStore";

/** Both words in one grid cell, the other hidden: the cell is as wide as the wider. */
function SameWidth({ shown, other }: { shown: string; other: string }) {
  const cell: CSSProperties = { gridArea: "1 / 1" };
  return (
    <span style={{ display: "inline-grid" }}>
      <span style={cell}>{shown}</span>
      <span style={{ ...cell, visibility: "hidden" }} aria-hidden="true">
        {other}
      </span>
    </span>
  );
}

export function DiaryRecordingPill() {
  const active = useDiaryStore((s) => s.active);
  const available = useDiaryStore((s) => s.available);
  if (!active || !available) return null;
  const paused = active.paused;

  const toggle = async () => {
    try {
      if (paused) await useDiaryStore.getState().resume();
      else await useDiaryStore.getState().pause();
    } catch (e) {
      useNotificationStore.getState().addNotification("error", `Couldn't change the diary: ${e instanceof Error ? e.message : e}`);
    }
  };

  const edge = paused ? "var(--pnv-border)" : "var(--pnv-danger-border)";
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    minHeight: 24,
    padding: "0 8px",
    fontSize: "var(--pnv-fs-12)",
    fontFamily: "inherit",
    cursor: "pointer",
    // Longhands only: a shorthand \`border\` that changes with the state
    // would put back the left edge the Pause half leaves off (React sets
    // only what changed), and pausing would widen the pill by 1px.
    borderStyle: "solid",
    borderWidth: 1,
    borderColor: edge,
    background: paused ? "var(--pnv-surface)" : "var(--pnv-danger-tint)",
    color: paused ? "var(--pnv-text-muted)" : "var(--pnv-danger)",
    whiteSpace: "nowrap",
  };

  return (
    <span
      role="group"
      aria-label={`${active.course ? "Course session" : "Diary"} ${paused ? "paused" : "recording"}`}
      data-testid="diary-pill"
      data-state={paused ? "paused" : "recording"}
      style={{ display: "inline-flex", flexShrink: 0, alignSelf: "center" }}
    >
      <button
        type="button"
        data-testid="diary-pill-open"
        aria-live="polite"
        data-tip={
          active.course
            ? `${paused ? "The course session is paused" : "Recording a course session"}: ${active.title}. Open it to add a note, or to review and hand in`
            : `${paused ? "The diary is paused" : "Recording a diary"}: ${active.title}. Open the diary to add a note, stop or export`
        }
        onClick={() => useDiaryStore.getState().openPanel()}
        style={{ ...base, borderRadius: "12px 0 0 12px", fontWeight: 600 }}
      >
        <span
          aria-hidden="true"
          className={paused ? undefined : "pnv-recording-dot"}
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            boxSizing: "border-box",
            background: paused ? "transparent" : "var(--pnv-danger)",
            border: paused ? "1.5px solid var(--pnv-text-muted)" : "none",
            flexShrink: 0,
          }}
        />
        <SameWidth shown={paused ? "Paused" : "Recording"} other={paused ? "Recording" : "Paused"} />
      </button>
      <button
        type="button"
        data-testid="diary-pill-pause"
        data-tip={paused ? `Start recording the ${active.course ? "course session" : "diary"} again` : "Record nothing until you resume"}
        onClick={() => void toggle()}
        style={{ ...base, borderWidth: "1px 1px 1px 0", borderRadius: "0 12px 12px 0" }}
      >
        <SameWidth shown={paused ? "Resume" : "Pause"} other={paused ? "Pause" : "Resume"} />
      </button>
    </span>
  );
}
