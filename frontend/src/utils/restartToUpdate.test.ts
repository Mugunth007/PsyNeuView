import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppUpdateProgressStore } from "@/stores/appUpdateProgressStore";
import { useDiaryStore } from "@/stores/diaryStore";
import { useModelStore } from "@/stores/modelStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { track } from "./pendingWork";
import type { UpdateProgress } from "./macAppSettings";
import { useRestartPromptStore } from "./restartPsyNeuView";
import { installUpdate, restartToUpdate } from "./restartToUpdate";

const post = vi.fn(async (_body: { op: string }) => ({}));
const ops = () => post.mock.calls.map(([b]) => b.op);

beforeEach(() => {
  post.mockReset().mockResolvedValue({});
  vi.stubGlobal("window", { webkit: { messageHandlers: { pnvSettings: { postMessage: post } } } });
  useModelStore.setState({ filePath: "/m.py", source: "a", savedSource: "a", sidecarContent: null, sidecarSavedContent: null });
  useRestartPromptStore.getState().hide();
  useAppUpdateProgressStore.setState({ progress: null, olderAppAsked: null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Restart to update never loses unsaved work (PsyNeuView-MacApp#130)", () => {
  it("restarts at once with nothing unsaved", async () => {
    await restartToUpdate();
    expect(ops()).toEqual(["installAndRelaunch"]);
  });

  it("asks with unsaved code", async () => {
    useModelStore.setState({ source: "b" });
    await restartToUpdate();
    expect(ops()).toEqual([]);
    expect(useRestartPromptStore.getState()).toMatchObject({ open: true, purpose: "update" });
  });

  it("waits for a labels file that is saving itself", async () => {
    useModelStore.setState({ sidecarContent: "x", sidecarSavedContent: "" });
    const done = restartToUpdate();
    expect(ops()).toEqual([]);
    useModelStore.setState({ sidecarSavedContent: "x" });
    await done;
    expect(ops()).toEqual(["installAndRelaunch"]);
  });

  it("asks when a labels file couldn't be saved", async () => {
    vi.useFakeTimers();
    useModelStore.setState({ sidecarContent: "x", sidecarSavedContent: "" });
    const done = restartToUpdate();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(ops()).toEqual([]);
    expect(useRestartPromptStore.getState().open).toBe(true);
  });

  it("waits for a file being exported, and restarts once for two clicks", async () => {
    let saved = () => {};
    void track("export", new Promise<void>((resolve) => (saved = resolve)));
    const clicks = [restartToUpdate(), restartToUpdate()];
    await new Promise((r) => setTimeout(r, 20));
    expect(ops()).toEqual([]);
    saved();
    await Promise.all(clicks);
    expect(ops()).toEqual(["installAndRelaunch"]);
  });

  it("asks about code changed while the export was being saved", async () => {
    let saved = () => {};
    void track("export", new Promise<void>((resolve) => (saved = resolve)));
    const click = restartToUpdate();
    useModelStore.setState({ source: "b" });
    saved();
    await click;
    expect(ops()).toEqual([]);
    expect(useRestartPromptStore.getState().open).toBe(true);
  });

  it("waits for the diary's last entry, but not for ever", async () => {
    vi.useFakeTimers();
    let end = () => {};
    void track("diary", new Promise<void>((resolve) => (end = resolve)));
    const click = restartToUpdate();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ops()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1500);
    await click;
    expect(ops()).toEqual(["installAndRelaunch"]);
    end();
  });

  it("asks about code changed while the diary was catching up", async () => {
    let arrived = () => {};
    void track("diary", new Promise<void>((resolve) => (arrived = resolve)));
    const click = restartToUpdate();
    await new Promise((r) => setTimeout(r, 20));
    useModelStore.setState({ source: "b" });
    arrived();
    await click;
    expect(ops()).toEqual([]);
    expect(useRestartPromptStore.getState().open).toBe(true);
  });

  it("doesn't restart over a diary note that isn't added, and says so", async () => {
    useDiaryStore.setState({ noteUnsent: true });
    useNotificationStore.setState({ notifications: [] });
    await restartToUpdate();
    expect(ops()).toEqual([]);
    expect(useNotificationStore.getState().notifications.map((n) => n.message)).toEqual([
      "Your diary note isn't added yet. Add it or clear it, then restart.",
    ]);
    useDiaryStore.setState({ noteUnsent: false });
  });

  it("doesn't replace a question whose Save is under way", () => {
    const prompt = useRestartPromptStore.getState();
    prompt.show("restart");
    prompt.set({ busy: true });
    prompt.show("update");
    expect(useRestartPromptStore.getState()).toMatchObject({ purpose: "restart", busy: true });
  });
});

describe("Install and restart in an app from before #130", () => {
  it("an app that then says its progress isn't one", async () => {
    await installUpdate("0.6.22", true);
    useAppUpdateProgressStore.getState().receive({ state: "downloading", version: "0.6.22" } as UpdateProgress);
    expect(useAppUpdateProgressStore.getState().olderAppAsked).toBeNull();
  });

  it("says the app is downloading, unless the app refused", async () => {
    await installUpdate("0.6.22", true);
    expect(useAppUpdateProgressStore.getState().olderAppAsked).toBe("0.6.22");
    post.mockRejectedValueOnce(new Error("no"));
    await installUpdate("0.6.22", true);
    expect(useAppUpdateProgressStore.getState().olderAppAsked).toBeNull();
  });
});
