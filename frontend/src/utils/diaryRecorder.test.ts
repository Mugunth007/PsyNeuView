/**
 * The diary's recorder (#616): which activity becomes which entry, the run
 * summary's cap, that nothing is sent without a session or while paused,
 * and that a note never reaches the activity log or a problem report
 * (the diagnostics policy).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDiaryStore, type CourseKind } from "@/stores/diaryStore";
import { useRunRecords, type RunRecord } from "@/stores/runRecordsStore";
import { activityEntries, clearActivity, record, setActionLogging, type ActivityEntry } from "./activityLog";
import { collectDiagnostics } from "./diagnostics";
import { RUN_CAP, entryFor, installDiaryRecorder, runSummary } from "./diaryRecorder";

const at = (kind: ActivityEntry["kind"], text: string, data?: Record<string, unknown>): ActivityEntry => ({ t: "", kind, text, data });

const ACTIVE = { id: "20261211-120000-abcdef", title: "s", theme: null, started_at: 0, paused: false, entries: 0 };

function runRecord(trials: number, outputs: number, values: number): RunRecord {
  return {
    id: `r${Math.random()}`,
    timestamp: "",
    modelPath: "/m/model.py",
    compositionName: "comp",
    numTrials: trials,
    inputs: [{ name: "in", varName: "in_", labels: [], trials: Array.from({ length: trials }, () => [1, 2]) }],
    results: {
      results: Array.from({ length: trials }, (_, t) => ({ trial: t, output: Array.from({ length: outputs }, () => Array.from({ length: values }, (_, i) => i / 3)) })),
      outputNames: Array.from({ length: outputs }, (_, i) => `out${i}`),
    },
    runMs: 12.4,
  };
}

describe("which activity becomes a diary entry", () => {
  it("opens, saves and errors; never a failed save", () => {
    expect(entryFor(at("model", "Opened ~/m/a.py", { path: "~/m/a.py" }))).toEqual({ kind: "open", body: { file_path: "~/m/a.py" } });
    expect(entryFor(at("model", "Reopened ~/m/a.py", { path: "~/m/a.py" }))?.kind).toBe("open");
    expect(entryFor(at("model", "Saved ~/m/a.py", { path: "~/m/a.py" }))?.kind).toBe("save");
    expect(entryFor(at("model", "Save failed: ~/m/a.py", { path: "~/m/a.py" }))).toBeNull();
    expect(entryFor(at("model", "Save refused, changed on disk: ~/m/a.py", { path: "~/m/a.py" }))).toBeNull();
    expect(entryFor(at("error", "Model error: NameError: B", { line: 3 }))).toEqual({
      kind: "error",
      body: { message: "NameError: B", line: 3, during: "edit" },
    });
    expect(entryFor(at("run", "Run failed: comp", { outcome: "failed", reason: "bad input" }))?.body.message).toBe("Run failed: comp: bad input");
    expect(entryFor(at("run", "Run finished: comp", { outcome: "ok" }))).toBeNull();
    expect(entryFor(at("menu", "File › Save"))).toBeNull();
  });

  it("caps a run's summary", () => {
    const s = runSummary(runRecord(50, 30, 40), "Python");
    expect(s.num_trials).toBe(50);
    expect((s.trials as unknown[]).length).toBe(RUN_CAP.trials);
    expect(((s.trials as unknown[][])[0]).length).toBe(RUN_CAP.outputs);
    expect(((s.trials as unknown[][][])[0][0]).length).toBe(RUN_CAP.values + 1); // and "…"
    expect((s.outputs as string[]).length).toBe(RUN_CAP.outputs);
    expect(s.execution_mode).toBe("Python");
    expect(s.duration_ms).toBe(12);
  });
});

describe("sending", () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    void init;
    return new Response(JSON.stringify({ recorded: true }), { status: 200 });
  });
  let uninstall: () => void = () => {};

  beforeEach(() => {
    clearActivity();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    useRunRecords.setState({ records: [] });
    useDiaryStore.setState({ available: true, active: null });
    uninstall = installDiaryRecorder();
  });
  afterEach(() => {
    uninstall();
    vi.unstubAllGlobals();
  });

  const sentKinds = () =>
    fetchMock.mock.calls.filter(([url]) => url === "/api/diary/entries").map(([, init]) => JSON.parse(String(init?.body)).kind);

  it("sends nothing without a session", () => {
    record("model", "Opened ~/m/a.py", { path: "~/m/a.py" });
    useRunRecords.getState().addRecord(runRecord(2, 1, 1));
    expect(sentKinds()).toEqual([]);
  });

  it("sends open, save, run and error while recording, and nothing while paused", () => {
    useDiaryStore.setState({ active: { ...ACTIVE } });
    record("model", "Opened ~/m/a.py", { path: "~/m/a.py" });
    record("model", "Saved ~/m/a.py", { path: "~/m/a.py" });
    record("run", "Run started: comp", { composition: "comp", executionMode: "Python" });
    useRunRecords.getState().addRecord(runRecord(2, 1, 1));
    record("error", "Model error: oops");
    expect(sentKinds()).toEqual(["open", "save", "run", "error"]);
    const run = fetchMock.mock.calls.find(([, init]) => String(init?.body).includes('"kind":"run"'));
    expect(JSON.parse(String(run![1]!.body)).summary.execution_mode).toBe("Python");

    fetchMock.mockClear();
    useDiaryStore.setState({ active: { ...ACTIVE, paused: true } });
    record("model", "Saved ~/m/a.py", { path: "~/m/a.py" });
    useRunRecords.getState().addRecord(runRecord(2, 1, 1));
    record("error", "Model error: again");
    expect(sentKinds()).toEqual([]);
  });

  it("records edits only in a course session that asks for them, also with action logging off (#741)", () => {
    const course = (kinds: CourseKind[]) => ({ ...ACTIVE, course: { course: "c", assignment: "a", record: kinds } });
    useDiaryStore.setState({ active: { ...ACTIVE } });
    record("edit", "Modified gain in a");
    useDiaryStore.setState({ active: course(["save", "note"]) });
    record("edit", "Modified gain in a");
    record("error", "Model error: oops");
    expect(sentKinds()).toEqual([]);
    useDiaryStore.setState({ active: course(["edit", "note"]) });
    setActionLogging(false);
    try {
      record("edit", "Modified gain in a");
      record("model", "Saved ~/m/a.py", { path: "~/m/a.py" });
    } finally {
      setActionLogging(true);
    }
    expect(sentKinds()).toEqual(["edit"]);
    expect(activityEntries().filter((e) => e.kind === "edit")).toEqual([]);
  });

  it("is off on the hosted service", () => {
    useDiaryStore.setState({ available: false, active: { ...ACTIVE } });
    record("model", "Saved ~/m/a.py", { path: "~/m/a.py" });
    expect(sentKinds()).toEqual([]);
  });
});

describe("a note stays in the diary", () => {
  beforeEach(() => {
    clearActivity();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ recorded: true }), { status: 200 })),
    );
    useDiaryStore.setState({ available: true, active: { ...ACTIVE } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is never in the activity log or a problem report", async () => {
    const secret = "my private hypothesis about gain 4.2";
    await useDiaryStore.getState().addNote(secret);
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]!.body));
    expect(body).toMatchObject({ kind: "note", text: secret, source: "typed" });
    await useDiaryStore.getState().addNote("said", { spoken: true, engine: "Apple speech" });
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]!.body))).toMatchObject({ source: "spoken", engine: "Apple speech" });
    expect(JSON.stringify(activityEntries())).not.toContain(secret);
    const snap = await collectDiagnostics({
      fetchInfo: async () => {
        throw new Error("offline");
      },
      fetchSaved: async () => ({ entries: [] }) as never,
      fetchErrors: async () => ({ error: "offline" }),
      fetchRunning: async () => {
        throw new Error("offline");
      },
    });
    expect(JSON.stringify(snap)).not.toContain(secret);
  });
});
