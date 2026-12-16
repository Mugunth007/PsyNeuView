/**
 * Whether a node with a scheduling condition has a small clock: Settings ▸
 * Appearance ▸ Scheduling (#770). Shown by default, as the owner decided.
 * Remembered per browser, like the scheduling arrows (schedulingArrowsStore).
 */
import { create } from "zustand";
import { recordSettingChanged } from "@/utils/activityLog";

export type ScheduleMarks = "shown" | "hidden";
export const SCHEDULE_MARKS_KEY = "psyneuview.graph.scheduleMarks";

function load(): ScheduleMarks {
  try {
    return localStorage.getItem(SCHEDULE_MARKS_KEY) === "hidden" ? "hidden" : "shown";
  } catch {
    return "shown";
  }
}

export const useScheduleMarksStore = create<{ marks: ScheduleMarks; setMarks: (marks: ScheduleMarks) => void }>((set) => ({
  marks: load(),
  setMarks: (marks) => {
    try {
      localStorage.setItem(SCHEDULE_MARKS_KEY, marks);
    } catch {
      // Storage blocked: the choice holds for this page.
    }
    recordSettingChanged("graph-schedule-marks", marks);
    set({ marks });
  },
}));
