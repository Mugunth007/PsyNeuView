import { describe, expect, it } from "vitest";
import { olderAppText, progressSteps, progressText, progressTip, showsProgress, updateMenuItem } from "./appUpdateNotice";
import type { UpdateProgress } from "./macAppSettings";

const p = (x: Partial<UpdateProgress> = {}): UpdateProgress => ({
  state: "downloading", version: "0.6.22", percent: 40, slow: false, minutesLeft: null, stalled: false,
  restartWhenReady: false, message: null, startedOver: false, ...x,
});

describe("what the notice says while an update downloads (PsyNeuView-MacApp#130)", () => {
  it("says how far along it is, and no number when the app doesn't know", () => {
    expect(progressText(p())).toBe("Downloading 0.6.22… 40%");
    expect(progressText(p({ percent: null }))).toBe("Downloading 0.6.22…");
    expect(progressText(null)).toBeNull();
    expect(progressText(p({ state: "idle" }))).toBeNull();
  });
  it("says that a click was remembered", () => {
    expect(progressText(p({ restartWhenReady: true }))).toBe("PsyNeuView will restart when 0.6.22 has downloaded (40%).");
    expect(progressText(p({ restartWhenReady: true, percent: null }))).toBe("PsyNeuView will restart when 0.6.22 has downloaded.");
  });
  it("says slow and stuck in plain words", () => {
    expect(progressText(p({ slow: true, minutesLeft: 9 }))).toBe("Downloading 0.6.22… 40%. Slow connection: about 9 min left.");
    expect(progressText(p({ stalled: true }))).toBe("Downloading 0.6.22… 40%. Nothing is arriving; still trying.");
    expect(progressText(p({ stalled: true, percent: null }))).toBe("Downloading 0.6.22… Nothing is arriving; still trying.");
  });
  it("covers the other steps", () => {
    expect(progressText(p({ state: "checking" }))).toBe("Getting the update…");
    expect(progressText(p({ state: "preparing" }))).toBe("Preparing 0.6.22…");
    expect(progressText(p({ state: "failed", message: "It was cut off." }))).toBe("It was cut off.");
  });
  it("says in the tooltip that a cut-off download starts over", () => {
    expect(progressTip(p({ startedOver: true }), true)).toMatch(/^PsyNeuView quit before the last download finished/);
    expect(progressTip(p({ restartWhenReady: true }), true)).toMatch(/unsaved changes/);
  });
});

describe("what it offers", () => {
  const steps = (x: Partial<UpdateProgress>) => progressSteps(p(x)).map((s) => s.step);
  it("always has a button that does something", () => {
    expect(steps({})).toEqual(["restartWhenReady"]);
    expect(steps({ restartWhenReady: true })).toEqual(["cancelRestart"]);
    expect(steps({ state: "failed" })).toEqual(["retry", "dismiss"]);
    expect(steps({ state: "idle" })).toEqual([]);
  });
  it("Later hides a download that goes on by itself, never one being waited for", () => {
    const later = { version: "0.6.22", at: 1000 };
    expect(showsProgress(p(), null, 2000)).toBe(true);
    expect(showsProgress(p(), later, 2000)).toBe(false);
    expect(showsProgress(p({ restartWhenReady: true }), later, 2000)).toBe(true);
    expect(showsProgress(p({ state: "idle" }), null, 2000)).toBe(false);
  });
  it("the menu item matches the Mac app's own", () => {
    const update = { available: true, version: "0.6.22" };
    expect(updateMenuItem(null, null)).toBeNull();
    expect(updateMenuItem(null, { available: false })).toBeNull();
    expect(updateMenuItem(null, update)?.label).toBe("Install 0.6.22 and restart");
    expect(updateMenuItem(p({ state: "idle" }), { ...update, readyToInstall: true })?.label).toBe("Restart to update to 0.6.22");
    expect(updateMenuItem(p(), update)?.label).toBe("Restart when 0.6.22 has downloaded (40% downloaded)");
    expect(updateMenuItem(p({ restartWhenReady: true }), update)?.label).toBe("Cancel the restart to update to 0.6.22 (40% downloaded)");
    expect(updateMenuItem(p({ state: "failed" }), update)?.step).toBe("retry");
  });
  it("with an app from before #130, says what that app is doing", () => {
    expect(olderAppText("0.6.22")).toContain("still downloading");
  });
});
