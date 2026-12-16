/**
 * The one way an edit changes the model's code (#784): what is written, what
 * is refused, what History holds and what typing meanwhile does. The edits
 * themselves, pressed in the page, are in e2e/graph-edits-keep-code.spec.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyHistoryStep } from "@/hooks/useUndoRedo";
import { useHistoryStore } from "@/stores/historyStore";
import { useModelStore } from "@/stores/modelStore";
import { editModel, withTypedSince } from "./modelEdit";

const SAVED = "a = 1\nb = 2\n";
const TYPED = "a = 1\nb = 2\ntyped = 3\n";
const model = { compositions: [{ kind: "composition", varName: "comp", name: "comp", nodes: [], projections: [] }], lineMap: {} };

/** A server that keeps the file: what each request writes, and what it was asked. */
let file = "";
let asked: string[] = [];
let builds = true;
let saves = true;
let shown = "";
let hold: Promise<void> | null = null;
function server(edit: (text: string) => string) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}");
    const route = url.replace("/api/model/", "");
    if (!route.startsWith("sidecars")) asked.push(route);
    shown = useModelStore.getState().source;
    const answer = (status: number, data: unknown) => ({
      ok: status === 200, status, statusText: "", json: async () => data, text: async () => JSON.stringify(data),
    });
    if (route === "preview") {
      return answer(200, { preview_path: "/p.py", model: builds ? model : { error: "invalid syntax (line 3)", compositions: [] } });
    }
    if (route === "save-source") {
      if (!saves) return answer(409, { detail: { reason: "changed_on_disk" } });
      file = body.source;
      return answer(200, { model, layout: {}, source: file });
    }
    if (route === "structural-change") {
      await hold;
      if (body.changes.action === "refused") return answer(400, { detail: "no such node" });
      file = edit(file);
      return answer(200, { model, layout: {}, source: file });
    }
    return answer(200, {});
  }));
}
const state = () => useModelStore.getState();
const steps = () => useHistoryStore.getState().past.map((s) => s.description);
const change = (action: string, step = "Added c") => editModel("/api/model/structural-change", { changes: { action } }, { step });

beforeEach(async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    clear: () => kept.clear(),
  });
  file = SAVED;
  asked = [];
  builds = saves = true;
  hold = null;
  server((text) => `${text}c = 4\n`);
  state().setFilePath("/m.py");
  state().setSource(SAVED);
  state().loadModelFromServer(model, {});
  await new Promise((r) => setTimeout(r, 5));
  useHistoryStore.setState({ isRestoring: false });
});

describe("an edit with code that isn't saved (#784)", () => {
  it("is made to that code: both are in the editor and the file, and the typing is a step of its own", async () => {
    state().setSource(TYPED);
    expect((await change("add_node")).ok).toBe(true);
    expect(asked).toEqual(["preview", "save-source", "structural-change"]);
    expect(file).toBe(`${TYPED}c = 4\n`);
    expect(state().source).toBe(file);
    expect(state().savedSource).toBe(file);
    await new Promise((r) => setTimeout(r, 5));
    expect(steps().slice(-2)).toEqual(["Edited the code", "Added c"]);
    expect(useHistoryStore.getState().undo()?.source).toBe(TYPED);
  });

  it("doesn't build code again that the live preview has built, nor save what is saved", async () => {
    state().setSource(TYPED);
    useModelStore.setState({ lastGoodSource: TYPED });
    await change("add_node");
    expect(asked).toEqual(["save-source", "structural-change"]);
    asked = [];
    await change("add_node");
    expect(asked).toEqual(["structural-change"]);
  });

  it("is refused when that code can't be built: nothing is written, and the code stays", async () => {
    builds = false;
    state().setSource(TYPED);
    const edit = await change("add_node");
    expect(edit).toMatchObject({ ok: false, reason: expect.stringMatching(/can't be built as it stands: invalid syntax \(line 3\)\. Fix it/) });
    expect(asked).toEqual(["preview"]);
    expect(file).toBe(SAVED);
    expect(state().source).toBe(TYPED);
  });

  it("is refused when that code can't be saved: the edit isn't made, and the code stays", async () => {
    saves = false;
    state().setSource(TYPED);
    const edit = await change("add_node");
    expect(edit).toMatchObject({ ok: false, reason: expect.stringContaining("couldn't be saved") });
    expect(asked).not.toContain("structural-change");
    expect(state().source).toBe(TYPED);
  });

  it("refused by the server, leaves the code and adds no step for it", async () => {
    state().setSource(TYPED);
    expect(await change("refused", "Deleted x")).toEqual({ ok: false, reason: "no such node" });
    expect(state().source).toBe(TYPED);
    expect(steps()).not.toContain("Deleted x");
  });
});

describe("edits in turn (#784)", () => {
  it("code typed while an edit is out is kept on top of it, not saved", async () => {
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    const edit = change("add_node");
    await vi.waitFor(() => expect(asked).toContain("structural-change"));
    state().setSource(`top = 0\n${SAVED}`);
    release();
    expect((await edit).ok).toBe(true);
    expect(state().source).toBe(`top = 0\n${SAVED}c = 4\n`);
    expect(state().savedSource).toBe(`${SAVED}c = 4\n`);
  });

  it("Undo pressed while an edit is out waits for it and takes back only the edit", async () => {
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    state().setSource(TYPED);
    const edit = change("add_node");
    await vi.waitFor(() => expect(asked).toContain("structural-change"));
    const undo = applyHistoryStep(false);
    release();
    await edit;
    expect(state().source).toBe(`${TYPED}c = 4\n`);
    await undo;
    expect(state().source).toBe(TYPED);
    expect(file).toBe(`${TYPED}c = 4\n`);
  });

  it("Undo keeps its place: an edit asked for after it is made after it", async () => {
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    state().setSource(TYPED);
    const first = change("add_node");
    await vi.waitFor(() => expect(asked).toContain("structural-change"));
    const undo = applyHistoryStep(false);
    const second = change("add_node");
    release();
    await Promise.all([first, undo, second]);
    expect(state().source).toBe(`${TYPED}c = 4\n`);
  });

  it("two made together are made one after the other, the second to the first's code", async () => {
    server((text) => `${text}line${text.split("\n").length}\n`);
    await Promise.all([change("add_node", "one"), change("add_node", "two")]);
    expect(file).toBe(`${SAVED}line3\nline4\n`);
    expect(steps().slice(-2)).toEqual(["one", "two"]);
  });

  it("shows how the code will look meanwhile, and puts it back when the edit is refused", async () => {
    await editModel("/api/model/structural-change", { changes: { action: "refused" } }, { step: "x", meanwhile: () => "soon" });
    expect(shown).toBe("soon");
    expect(state().source).toBe(SAVED);
  });

  it("a newer edit of the same thing replaces one still waiting; others all run", async () => {
    const set = (replaces: string) => editModel("/api/model/structural-change", { changes: {} }, { step: replaces, replaces });
    const all = await Promise.all([set("gain"), set("gain"), set("slope")]);
    expect(all.map((e) => e.ok)).toEqual([false, true, true]);
    expect(all[0]).toMatchObject({ replaced: true });
  });
});

describe("what was typed, on top of an edit", () => {
  const base = "a\nb\nc\nd\n";
  it.each([
    ["a line added above a deleted one", "a\nnew\nb\nc\nd\n", "a\nb\nd\n", "a\nnew\nb\nd\n"],
    ["both at the end", "a\nb\nc\nd\ntyped\n", "a\nb\nc\nd\nedit\n", "a\nb\nc\nd\nedit\ntyped\n"],
    ["a line changed that the edit took out", "a\nb\nC\nd\n", "a\nb\nd\n", "a\nb\nC\nd\n"],
    ["a line changed beside one the edit added", "a\nB\nc\nd\n", "a\nb\nx\nc\nd\n", "a\nB\nx\nc\nd\n"],
    ["a line changed below one the edit added", "a\nb\nC\nd\n", "a\nb\nx\nc\nd\n", "a\nb\nx\nC\nd\n"],
    ["nothing typed", base, "a\n", "a\n"],
    ["the edit changed nothing", "a\nd\n", base, "a\nd\n"],
  ])("%s", (_name, typed, edited, both) => {
    expect(withTypedSince(base, typed, edited)).toBe(both);
  });
});
