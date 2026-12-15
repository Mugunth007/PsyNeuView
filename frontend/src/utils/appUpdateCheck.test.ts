// Check for Updates' result in the update notice (#739, PsyNeuView-MacApp#120).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHECK_TIMEOUT_MS,
  NO_ANSWER_MESSAGE,
  UP_TO_DATE_SHOWN_MS,
  checkResultAction,
  checkResultSentence,
  checkResultText,
  checkResultTip,
} from "./appUpdateNotice";
import { parseUpdateCheckResult } from "./macAppSettings";
import { useAppUpdateCheckStore } from "@/stores/appUpdateCheckStore";

describe("parseUpdateCheckResult", () => {
  it("reads each state the app sends", () => {
    expect(parseUpdateCheckResult({ state: "checking", running: "0.6.21-rc4" })).toEqual({ state: "checking", running: "0.6.21-rc4" });
    expect(parseUpdateCheckResult({ state: "upToDate", running: "0.6.21-rc4" })).toEqual({ state: "upToDate", running: "0.6.21-rc4" });
    expect(parseUpdateCheckResult({ state: "found", version: "0.6.21-rc6", readyToInstall: true })).toMatchObject({
      state: "found", version: "0.6.21-rc6", readyToInstall: true,
    });
    expect(parseUpdateCheckResult({ state: "error", message: "Offline.", opensSettings: true })).toMatchObject({
      state: "error", message: "Offline.", opensSettings: true,
    });
  });

  it("ignores what it can't read", () => {
    expect(parseUpdateCheckResult(null)).toBeNull();
    expect(parseUpdateCheckResult({ state: "found" })).toBeNull();
    expect(parseUpdateCheckResult({ state: "later" })).toBeNull();
  });

  it("an error without words still says something", () => {
    expect(parseUpdateCheckResult({ state: "error" })).toMatchObject({ message: "The update check didn't finish." });
  });
});

describe("what the notice says", () => {
  it("each result, in the owner's words", () => {
    expect(checkResultText({ state: "checking" }, false)).toBe("Checking…");
    expect(checkResultText({ state: "upToDate", running: "0.6.21-rc4" }, false)).toBe("You're up to date (0.6.21-rc4)");
    expect(checkResultText({ state: "found", version: "0.6.21-rc6", readyToInstall: true }, true)).toBe("Found 0.6.21-rc6:");
    expect(checkResultText({ state: "found", version: "0.6.21-rc6" }, true)).toBe("Found 0.6.21-rc6: downloading…");
    expect(checkResultText({ state: "found", version: "0.6.21-rc6" }, false)).toBe("Found 0.6.21-rc6:");
    expect(checkResultText({ state: "error", message: "Check your internet connection." }, false)).toBe("Check your internet connection.");
  });

  it("the button that follows", () => {
    expect(checkResultAction({ state: "found", version: "x", readyToInstall: true }, false)).toBe("restart");
    expect(checkResultAction({ state: "found", version: "x" }, false)).toBe("install");
    expect(checkResultAction({ state: "found", version: "x" }, true)).toBeNull();
    expect(checkResultAction({ state: "error", message: "m", opensSettings: true }, false)).toBe("settings");
    expect(checkResultAction({ state: "upToDate" }, false)).toBeNull();
  });

  it("the tooltip has the app's fuller words", () => {
    expect(checkResultTip({ state: "found", version: "x", message: "PsyNeuView x is the newest version." })).toBe(
      "PsyNeuView x is the newest version.",
    );
  });

  it("Settings says it as a sentence", () => {
    expect(checkResultSentence({ state: "upToDate", running: "0.6.21" }, false)).toBe("You're up to date (0.6.21).");
    expect(checkResultSentence({ state: "found", version: "0.6.22", readyToInstall: true }, true)).toBe(
      "Found 0.6.22. Restart to update to 0.6.22 from the update notice.",
    );
    expect(checkResultSentence({ state: "found", version: "0.6.22", message: "Said." }, true)).toBe("Said.");
  });
});

describe("the check's result store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useAppUpdateCheckStore.getState().clear();
  });
  afterEach(() => vi.useRealTimers());

  it("a check the app never answers stops saying Checking… and says so", () => {
    useAppUpdateCheckStore.getState().receive({ state: "checking", running: "0.6.21" });
    vi.advanceTimersByTime(CHECK_TIMEOUT_MS - 1);
    expect(useAppUpdateCheckStore.getState().result?.state).toBe("checking");
    vi.advanceTimersByTime(1);
    expect(useAppUpdateCheckStore.getState().result).toMatchObject({ state: "error", message: NO_ANSWER_MESSAGE });
  });

  it("an answer stops that clock", () => {
    useAppUpdateCheckStore.getState().receive({ state: "checking" });
    useAppUpdateCheckStore.getState().receive({ state: "found", version: "0.6.22" });
    vi.advanceTimersByTime(CHECK_TIMEOUT_MS * 2);
    expect(useAppUpdateCheckStore.getState().result).toMatchObject({ state: "found" });
  });

  it("You're up to date goes away by itself", () => {
    useAppUpdateCheckStore.getState().receive({ state: "upToDate", running: "0.6.21" });
    vi.advanceTimersByTime(UP_TO_DATE_SHOWN_MS);
    expect(useAppUpdateCheckStore.getState().result).toBeNull();
  });
});
