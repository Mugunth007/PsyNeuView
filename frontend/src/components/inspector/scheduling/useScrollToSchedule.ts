/** Bring the Scheduling section asked for (scheduleFocusStore) into view, once it is drawn (#770). */
import { useEffect } from "react";
import { useScheduleFocus } from "@/stores/scheduleFocusStore";

export function useScrollToSchedule(): void {
  const at = useScheduleFocus((s) => s.at);
  useEffect(() => {
    if (!at) return;
    const frame = requestAnimationFrame(() => {
      const kind = useScheduleFocus.getState().node === null ? "overview" : "node";
      const section = document.querySelector<HTMLElement>(`[data-schedule="${kind}"]`);
      const details = section?.querySelector("details");
      if (details && !details.open) details.querySelector("summary")?.click();
      section?.scrollIntoView({ block: "start" });
      // For the keyboard and a screen reader: the next Tab goes on from here.
      section?.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [at]);
}
