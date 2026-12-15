/**
 * The diary's recorder (#616): turns what happens in the page into diary
 * entries while a session is recorded.
 *
 * It listens where the activity log already records (utils/activityLog.ts):
 * a model opened, a model saved, a model error shown, a run or learning that
 * failed. A finished run comes from the run records (stores/runRecordsStore),
 * which hold its results, for a capped summary. A course session whose
 * assignment asks for edits (#741) also gets what each one changed, in
 * History's words. The activity log itself
 * stays as it is: names only, never code, values or notes, so a problem
 * report never carries the diary (the diagnostics policy).
 *
 * Nothing is sent while no session is recorded or while it is paused
 * (diaryStore.send checks), and sending never waits on anything the user
 * does: each entry is one small request, not awaited.
 */

import { onEdit, onRecorded, type ActivityEntry } from "./activityLog";
import { useDiaryStore } from "@/stores/diaryStore";
import { useModelStore } from "@/stores/modelStore";
import { useRunRecords, type RunRecord } from "@/stores/runRecordsStore";
import type { RunResults } from "@/stores/runResultsStore";

/** How much of a run's results the page sends (the backend caps again). */
export const RUN_CAP = { trials: 20, outputs: 12, values: 8 };

function capVector(v: unknown): unknown {
  if (Array.isArray(v)) {
    const out = v.slice(0, RUN_CAP.values).map(capVector);
    return v.length > RUN_CAP.values ? [...out, "…"] : out;
  }
  return typeof v === "number" ? Number(v.toPrecision(6)) : v;
}

/** A run's settings and the start of its results, small enough to keep. */
export function runSummary(record: RunRecord, executionMode: string | null): Record<string, unknown> {
  const results = (record.results ?? {}) as Partial<RunResults>;
  const trials = (results.results ?? []).slice(0, RUN_CAP.trials).map((t) => (t.output ?? []).slice(0, RUN_CAP.outputs).map(capVector));
  const inputs: Record<string, unknown> = {};
  for (const input of record.inputs.slice(0, RUN_CAP.outputs)) {
    inputs[input.name] = input.trials.slice(0, RUN_CAP.trials).map(capVector);
  }
  return {
    composition: record.compositionName,
    num_trials: record.numTrials,
    execution_mode: executionMode,
    duration_ms: record.runMs != null ? Math.round(record.runMs) : null,
    outputs: (results.outputNames ?? []).slice(0, RUN_CAP.outputs),
    trials,
    inputs,
  };
}

/** The diary entry an activity-log entry stands for, or null. */
export function entryFor(a: ActivityEntry): { kind: "open" | "save" | "error"; body: Record<string, unknown> } | null {
  const data = a.data ?? {};
  const path = typeof data.path === "string" ? data.path : undefined;
  if (a.kind === "model") {
    if (/^(Opened|Reopened) /.test(a.text) && path) return { kind: "open", body: { file_path: path } };
    // "Saved …", and "Saved …; not rebuilt until …"; never "Save failed" or "Save refused".
    if (a.text.startsWith("Saved ") && path) return { kind: "save", body: { file_path: path } };
    return null;
  }
  if (a.kind === "error") {
    return {
      kind: "error",
      body: {
        message: a.text.replace(/^Model error: /, ""),
        ...(typeof data.line === "number" ? { line: data.line } : {}),
        during: "edit",
      },
    };
  }
  if ((a.kind === "run" || a.kind === "learn") && data.outcome === "failed") {
    const reason = typeof data.reason === "string" ? data.reason : "";
    return { kind: "error", body: { message: reason ? `${a.text}: ${reason}` : a.text, during: a.kind } };
  }
  return null;
}

/**
 * Start recording into the diary whenever a session is on. Returns the
 * unsubscribe. Mounted once, by App.
 */
export function installDiaryRecorder(): () => void {
  let executionMode: string | null = null;
  const offActivity = onRecorded((a) => {
    if (a.kind === "run" && typeof a.data?.executionMode === "string") executionMode = a.data.executionMode;
    const store = useDiaryStore.getState();
    if (!store.active || store.active.paused) return;
    const entry = entryFor(a);
    if (!entry) return;
    const filePath = (entry.body.file_path as string | undefined) ?? useModelStore.getState().filePath ?? undefined;
    void store.send(entry.kind, { ...entry.body, ...(filePath ? { file_path: filePath } : {}) });
  });
  const offEdits = onEdit((text) => {
    const filePath = useModelStore.getState().filePath;
    void useDiaryStore.getState().send("edit", { text, ...(filePath ? { file_path: filePath } : {}) });
  });
  let newest = useRunRecords.getState().records[0]?.id ?? null;
  const offRuns = useRunRecords.subscribe((s) => {
    const record = s.records[0];
    if (!record || record.id === newest) return;
    newest = record.id;
    const store = useDiaryStore.getState();
    if (!store.active || store.active.paused) return;
    void store.send("run", { file_path: record.modelPath, summary: runSummary(record, executionMode) });
  });
  return () => {
    offActivity();
    offEdits();
    offRuns();
  };
}
