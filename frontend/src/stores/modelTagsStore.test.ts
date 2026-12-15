import { beforeEach, describe, expect, it, vi } from "vitest";

// #599: the tags beside the model's name are off by default, and the choice is
// remembered per browser. Node, not jsdom: stub localStorage.
const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  },
});

async function load() {
  vi.resetModules();
  return import("./modelTagsStore");
}

describe("Show tags beside the model name (#599)", () => {
  beforeEach(() => localStorage.clear());

  it("is off by default, and for anything it doesn't recognize", async () => {
    expect((await load()).useModelTagsStore.getState().shown).toBe(false);
    localStorage.setItem("psyneuview.toolbar.modelTags", "maybe");
    expect((await load()).useModelTagsStore.getState().shown).toBe(false);
  });

  it("is remembered across page loads, on and off", async () => {
    (await load()).useModelTagsStore.getState().setShown(true);
    expect((await load()).useModelTagsStore.getState().shown).toBe(true);
    (await load()).useModelTagsStore.getState().setShown(false);
    expect((await load()).useModelTagsStore.getState().shown).toBe(false);
  });
});
