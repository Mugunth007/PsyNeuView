import { beforeEach, describe, expect, it } from "vitest";

// The suite runs on node, not jsdom (vitest.config.ts): stub localStorage.
const stored = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => (stored.has(k) ? stored.get(k)! : null),
    setItem: (k: string, v: string) => void stored.set(k, String(v)),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  },
});

import { SAVE_BUTTON_KEY, loadSaveButton, useSaveButtonStore } from "./saveButtonStore";

describe("Show Save button (#722, #772)", () => {
  beforeEach(() => localStorage.clear());

  it("is off by default", () => {
    expect(loadSaveButton()).toBe(false);
  });
  it("stays on for someone who had chosen Always, and is off for every other earlier choice", () => {
    for (const [was, shown] of [["always", true], ["auto", false], ["never", false], ["sometimes", false]] as const) {
      localStorage.setItem(SAVE_BUTTON_KEY, was);
      expect(loadSaveButton(), was).toBe(shown);
    }
  });
  it("is remembered, in the words it always used", () => {
    useSaveButtonStore.getState().setShown(true);
    expect(localStorage.getItem(SAVE_BUTTON_KEY)).toBe("always");
    expect(loadSaveButton()).toBe(true);
    useSaveButtonStore.getState().setShown(false);
    expect(localStorage.getItem(SAVE_BUTTON_KEY)).toBe("never");
    expect(useSaveButtonStore.getState().shown).toBe(false);
  });
});
