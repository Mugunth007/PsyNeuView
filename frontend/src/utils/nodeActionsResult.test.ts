/**
 * #625: Recently Used records a component only after it was added. The add
 * functions say whether it was: true only when the server made the change and
 * the model still runs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addNodeToModel, setMechanismFunction } from "./nodeActions";
import { useModelStore } from "@/stores/modelStore";

type Reply = { ok: boolean; body: unknown };

function serve(replies: Record<string, Reply>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const key = Object.keys(replies).find((k) => url.endsWith(k));
      const r = key ? replies[key] : { ok: true, body: {} };
      return { ok: r.ok, json: async () => r.body };
    }),
  );
}

const noop = () => {};

describe("the add functions say whether the add worked (#625)", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
    useModelStore.setState({ lineMap: {}, lastGraphEdit: null, filePath: "/m.py", source: "", savedSource: "" } as never);
  });

  it("an add the server refuses resolves false", async () => {
    serve({ "/api/model/structural-change": { ok: false, body: { detail: "read-only file" } } });
    const notes: string[] = [];
    const ok = await addNodeToModel("/m.py", "DDM", {}, (_t: string, m: string) => notes.push(m));
    expect(ok).toBe(false);
    expect(notes.join(" ")).toContain("Failed to add node");
  });

  it("an add that fails on the way resolves false", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network down");
    }));
    expect(await addNodeToModel("/m.py", "DDM", {}, noop)).toBe(false);
  });

  it("an add that worked resolves true", async () => {
    serve({
      "/api/model/structural-change": { ok: true, body: { source: "x = 1\n", model: { compositions: [] }, layout: {} } },
    });
    expect(await addNodeToModel("/m.py", "DDM", {}, noop)).toBe(true);
  });

  it("a function change the server refuses resolves false; one that worked, true", async () => {
    serve({ "/api/model/update-function-type": { ok: false, body: { detail: "no" } } });
    expect(await setMechanismFunction("/m.py", "a", "a", "Linear", noop)).toBe(false);
    serve({ "/api/model/update-function-type": { ok: true, body: { source: "x = 1\n", model: {} } } });
    expect(await setMechanismFunction("/m.py", "a", "a", "Linear", noop)).toBe(true);
  });
});
