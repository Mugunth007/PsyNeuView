import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppUpdateProgressStore } from "@/stores/appUpdateProgressStore";
import { useModelStore } from "@/stores/modelStore";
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

  it("doesn't replace a question whose Save is under way", () => {
    const prompt = useRestartPromptStore.getState();
    prompt.show("restart");
    prompt.set({ busy: true });
    prompt.show("update");
    expect(useRestartPromptStore.getState()).toMatchObject({ purpose: "restart", busy: true });
  });
});

describe("Install and restart in an app from before #130", () => {
  it("says the app is downloading, unless the app refused", async () => {
    await installUpdate("0.6.22", true);
    expect(useAppUpdateProgressStore.getState().olderAppAsked).toBe("0.6.22");
    post.mockRejectedValueOnce(new Error("no"));
    await installUpdate("0.6.22", true);
    expect(useAppUpdateProgressStore.getState().olderAppAsked).toBeNull();
  });
});
