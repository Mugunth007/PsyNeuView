/**
 * The assistant store against a stubbed backend (#179): availability, the
 * consent flow (#369), the write-only key, sending
 * with only the allowed context, polling, Stop, and a stale proposal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_ASSISTANT_SETTINGS } from "./assistantTypes";
import { messageRefusal, noteUnreviewedResponse, useAssistantStore } from "./assistantStore";
import { useModelStore } from "./modelStore";

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];
let answers: Record<string, (init?: RequestInit) => Response> = {};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  calls = [];
  answers = {};
  useAssistantStore.setState({
    available: null, settings: DEFAULT_ASSISTANT_SETTINGS, keySet: false, loadError: null, saving: false,
    pendingRaise: null, sessionId: null, items: [], proposals: {}, next: 0, turn: "idle",
    lastDone: null, tokensUsed: 0, reviewOffer: null,
    models: { list: [], default: "", ok: null, message: "", loading: false, forAgent: "" },
  });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const key = `${(init?.method ?? "GET").toUpperCase()} ${url.split("?")[0]}`;
    const answer = answers[key];
    if (!answer && key === "GET /api/settings/experimental") {
      // The experimental feature is on in these tests (#200), unless one says otherwise.
      return json({ assistant: { enabled: true, active: true, started_on: true, restart_needed: false, available: true, forced: false }, warning: "" });
    }
    return answer ? answer(init) : json({ detail: "not stubbed" }, 404);
  }));
});

afterEach(() => vi.unstubAllGlobals());

describe("assistantStore (#179)", () => {
  it("asks no assistant route while the experimental feature is off (#200)", async () => {
    answers["GET /api/settings/experimental"] = () =>
      json({ assistant: { enabled: false, active: false, started_on: false, restart_needed: false, available: true, forced: false }, warning: "w" });
    await useAssistantStore.getState().load();
    expect(useAssistantStore.getState().available).toBe(false);
    expect(calls.map((c) => c.url)).toEqual(["/api/settings/experimental"]);
  });

  it("asks no assistant route when the backend predates the switch (#200)", async () => {
    answers["GET /api/settings/experimental"] = () => json({ detail: "Not Found" }, 404);
    await useAssistantStore.getState().load();
    expect(useAssistantStore.getState().available).toBe(false);
    expect(calls.every((c) => !c.url.startsWith("/api/assistant"))).toBe(true);
  });

  it("fetches the model list, and keeps the last one when a refresh fails (#370)", async () => {
    useAssistantStore.setState({ settings: { ...DEFAULT_ASSISTANT_SETTINGS, agent: { type: "anthropic", model: "", base_url: "" } } });
    const list = [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5" }];
    answers["GET /api/assistant/models"] = () => json({ ok: true, agent: "anthropic", models: list, default: "claude-opus-5-5", message: "1 model offered." });
    await useAssistantStore.getState().loadModels();
    expect(useAssistantStore.getState().models).toMatchObject({ ok: true, list, default: "claude-opus-5-5", loading: false });
    answers["GET /api/assistant/models"] = () => json({ ok: false, agent: "anthropic", models: [], default: "claude-opus-5-5", message: "Couldn't reach api.anthropic.com." });
    await useAssistantStore.getState().loadModels();
    expect(useAssistantStore.getState().models).toMatchObject({ ok: false, list, message: "Couldn't reach api.anthropic.com." });
  });

  it("is unavailable when the backend has no assistant", async () => {
    await useAssistantStore.getState().load();
    expect(useAssistantStore.getState().available).toBe(false);
  });

  it("says how to get the page secret instead of hiding the assistant (#381)", async () => {
    const message = "Refused: this page doesn't hold this launch's assistant secret.";
    answers["GET /api/assistant/settings"] = () => json({ detail: { reason: "page_secret_missing", message } }, 403);
    await useAssistantStore.getState().load();
    expect(useAssistantStore.getState()).toMatchObject({ available: true, loadError: message });
  });

  it("sends the page secret on assistant routes when the tab holds one (#381)", async () => {
    const store = new Map([["psyneuview.pageSecret", "tab-secret"]]);
    vi.stubGlobal("window", { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: () => undefined } });
    answers["GET /api/assistant/settings"] = () => json({ ...DEFAULT_ASSISTANT_SETTINGS });
    answers["GET /api/assistant/key"] = () => json({ set: false });
    await useAssistantStore.getState().load();
    const sent = calls.filter((c) => c.url.startsWith("/api/assistant/"));
    expect(sent.length).toBeGreaterThan(0);
    for (const c of sent) expect(new Headers(c.init?.headers).get("X-PsyNeuView-Session")).toBe("tab-secret");
  });

  it("loads settings and whether a key is set, never the key", async () => {
    answers["GET /api/assistant/settings"] = () => json({ ...DEFAULT_ASSISTANT_SETTINGS, enabled: true });
    answers["GET /api/assistant/key"] = () => json({ set: true });
    await useAssistantStore.getState().load();
    const s = useAssistantStore.getState();
    expect(s.available).toBe(true);
    expect(s.settings.enabled).toBe(true);
    expect(s.keySet).toBe(true);
  });

  it("says why the assistant can't turn on without a sandbox (#311)", async () => {
    answers["PUT /api/assistant/settings"] = () =>
      json({ detail: { reason: "sandbox_required", message: "The assistant can't be turned on: no Landlock" } }, 400);
    expect(await useAssistantStore.getState().save({ ...DEFAULT_ASSISTANT_SETTINGS, enabled: true }, true)).toBe(false);
    expect(useAssistantStore.getState().loadError).toContain("no Landlock");
    expect(useAssistantStore.getState().settings.enabled).toBe(false);
  });

  it("loads whether model runs are sandboxed (#311)", async () => {
    answers["GET /api/assistant/sandbox"] = () => json({ state: "unavailable", reason: "no Landlock in this kernel" });
    await useAssistantStore.getState().loadSandbox();
    expect(useAssistantStore.getState().sandbox?.state).toBe("unavailable");
  });

  it("asks before turning on, then sends confirm_raise (#369)", async () => {
    answers["PUT /api/assistant/settings"] = (init) => {
      const body = JSON.parse(String(init?.body));
      if (body.enabled && !body.confirm_raise) return json({ needs_confirmation: true, reason: "confirm_raise", raised: ["turn the assistant on"] });
      return json({ ...DEFAULT_ASSISTANT_SETTINGS, enabled: body.enabled });
    };
    const ok = await useAssistantStore.getState().save({ ...DEFAULT_ASSISTANT_SETTINGS, enabled: true });
    expect(ok).toBe(false);
    expect(useAssistantStore.getState().pendingRaise?.raised).toEqual(["turn the assistant on"]);
    expect(useAssistantStore.getState().settings.enabled).toBe(false);

    expect(await useAssistantStore.getState().confirmRaise()).toBe(true);
    const puts = calls.filter((c) => c.init?.method === "PUT");
    const sent = JSON.parse(String(puts[puts.length - 1].init?.body));
    expect(sent.confirm_raise).toBe(true);
    const s = useAssistantStore.getState();
    expect(s.settings.enabled).toBe(true);
    expect(s.pendingRaise).toBeNull();
  });

  it("keeps the old settings when the raise is cancelled", async () => {
    answers["PUT /api/assistant/settings"] = () => json({ detail: { raised: ["x"] } }, 409);
    await useAssistantStore.getState().save({ ...DEFAULT_ASSISTANT_SETTINGS, autonomy: "app_edits" });
    useAssistantStore.getState().cancelRaise();
    expect(useAssistantStore.getState().settings.autonomy).toBe("suggest");
    expect(useAssistantStore.getState().pendingRaise).toBeNull();
  });

  it("sends only the context visibility allows, polls, and stops", async () => {
    useAssistantStore.setState({
      settings: { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true, visibility: { ...DEFAULT_ASSISTANT_SETTINGS.visibility, model: false } },
    });
    useModelStore.setState({ filePath: "/m.py", source: "secret = 1" });
    answers["POST /api/assistant/sessions"] = () => json({ id: "s1" });
    answers["POST /api/assistant/sessions/s1/messages"] = () => json({ turn_id: "t1" });
    let stopped = false;
    answers["GET /api/assistant/sessions/s1/events"] = (init) => {
      const after = Number(new URL(calls[calls.length - 1].url, "http://x").searchParams.get("after"));
      void init;
      if (!stopped) return json({ events: after < 1 ? [{ seq: 1, t: "", type: "text", text: "hi" }] : [], next: 1, running: true });
      return json({ events: after < 2 ? [{ seq: 2, t: "", type: "done", reason: "stopped" }] : [], next: 2, running: false });
    };
    answers["POST /api/assistant/sessions/s1/stop"] = () => {
      stopped = true;
      return json({});
    };

    await useAssistantStore.getState().send("hello");
    await useAssistantStore.getState().poll();
    const msg = calls.find((c) => c.url.endsWith("/messages"));
    const body = JSON.parse(String(msg?.init?.body));
    expect(body.text).toBe("hello");
    expect(body.context.source).toBeUndefined();
    expect(body.context.file_path).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("secret");

    let s = useAssistantStore.getState();
    expect(s.turn).toBe("running");
    expect(s.items.map((i) => i.kind)).toEqual(["user", "event"]);

    await s.stop();
    await useAssistantStore.getState().poll();
    s = useAssistantStore.getState();
    expect(calls.some((c) => c.url.endsWith("/stop"))).toBe(true);
    expect(s.turn).toBe("idle");
    expect(s.lastDone?.type).toBe("done");
  });

  it("a message refused before sending says why in the conversation, not as an HTTP status (#586)", async () => {
    const message = "No API key is set for the assistant. Add one in Settings ▸ AI assistant, or connect your Claude or ChatGPT subscription instead.";
    answers["POST /api/assistant/sessions"] = () => json({ id: "s1" });
    answers["POST /api/assistant/sessions/s1/messages"] = () => json({ detail: { reason: "no_key", message } }, 400);
    await useAssistantStore.getState().send("hello");
    const s = useAssistantStore.getState();
    expect(s.turn).toBe("idle");
    expect(s.loadError).toBeNull();
    const last = s.items[s.items.length - 1];
    expect(last.kind === "event" && last.event).toMatchObject({ type: "error", reason: "no_key", message });
    expect(calls.some((c) => c.url.includes("/events"))).toBe(false);
  });

  it("an older backend's plain-string refusal is shown as is (#586)", async () => {
    expect(messageRefusal({ detail: "no agent is chosen in Settings" })).toEqual({ reason: "", message: "no agent is chosen in Settings" });
    expect(messageRefusal({})).toBeNull();
  });

  it("marks a proposal stale on the accept 409 and never applies it", async () => {
    useModelStore.setState({ source: "x = 1" });
    useAssistantStore.setState({
      proposals: {
        p1: { id: "p1", kind: "app_edit", summary: "s", state: "pending", base_hash: "old", ops: [], path: null, before: "x = 1", after: "x = 2", freeform_python: false, warnings: [] },
      },
    });
    answers["POST /api/assistant/proposals/p1/accept"] = () => json({ detail: "stale" }, 409);
    await useAssistantStore.getState().acceptProposal("p1");
    expect(useAssistantStore.getState().proposals.p1.state).toBe("stale");
    expect(useModelStore.getState().source).toBe("x = 1");
    const accept = calls.find((c) => c.url.endsWith("/accept"));
    expect(JSON.parse(String(accept?.init?.body)).current_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("offers a review on a model route's unreviewed-code 409, and nothing else", async () => {
    expect(await noteUnreviewedResponse("/api/model/load", json({ detail: { reason: "other" } }, 409))).toBe(false);
    expect(await noteUnreviewedResponse("/api/other", json({ detail: { reason: "assistant_code_unreviewed" } }, 409))).toBe(false);
    expect(
      await noteUnreviewedResponse("/api/model/load", json({ detail: { reason: "assistant_code_unreviewed", path: "/m.py" } }, 409)),
    ).toBe(true);
    expect(useAssistantStore.getState().reviewOffer?.path).toBe("/m.py");
    useAssistantStore.getState().dismissReview();
    expect(useAssistantStore.getState().reviewOffer).toBeNull();
  });

  it("is unavailable when the backend says so in a 200, and a PUT never carries `available`", async () => {
    answers["GET /api/assistant/settings"] = () => json({ ...DEFAULT_ASSISTANT_SETTINGS, available: false });
    await useAssistantStore.getState().load();
    expect(useAssistantStore.getState().available).toBe(false);

    answers["GET /api/assistant/settings"] = () => json({ ...DEFAULT_ASSISTANT_SETTINGS, available: true });
    answers["GET /api/assistant/key"] = () => json({ set: false });
    answers["PUT /api/assistant/settings"] = (init) => {
      const body = JSON.parse(String(init?.body));
      if ("available" in body) return json({ detail: "unknown settings: available" }, 400);
      return json({ ...body, available: true });
    };
    await useAssistantStore.getState().load();
    expect(useAssistantStore.getState().available).toBe(true);
    expect("available" in useAssistantStore.getState().settings).toBe(false);
    expect(await useAssistantStore.getState().save({ ...useAssistantStore.getState().settings, keep_log: false })).toBe(true);
    expect(useAssistantStore.getState().settings.keep_log).toBe(false);
  });

  it("review: fetches the content, approves the hash of what was shown, and shows the file again when it changed", async () => {
    let content = "x = 1\n";
    answers["POST /api/assistant/review/status"] = () => json({ path: "/m.py", tracked: true, runnable: false, content, content_hash: `hash-of-${content.length}` });
    answers["POST /api/assistant/review/approve"] = (init) => {
      const body = JSON.parse(String(init?.body));
      if (body.content_hash !== `hash-of-${content.length}`) return json({ reason: "assistant_code_changed", content_hash: `hash-of-${content.length}` }, 409);
      return json({ path: "/m.py", tracked: true, runnable: true });
    };
    answers["POST /api/model/load"] = () => json({ source: content, model: { nodes: [] } });
    await noteUnreviewedResponse("/api/model/load", json({ detail: { reason: "assistant_code_unreviewed", path: "/m.py" } }, 409));
    await vi.waitFor(() => expect(useAssistantStore.getState().reviewOffer?.content).toBe("x = 1\n"));

    // The file changes after it was shown: the approval is refused and the new text shown.
    content = "x = 1\nimport os\n";
    await useAssistantStore.getState().approveReviewed();
    const offer = useAssistantStore.getState().reviewOffer;
    expect(offer?.changed).toBe(true);
    expect(offer?.content).toBe("x = 1\nimport os\n");
    expect(calls.filter((c) => c.url.endsWith("/api/model/load"))).toHaveLength(0);

    // Approving what is shown now: recorded, and the file opens.
    await useAssistantStore.getState().approveReviewed();
    expect(useAssistantStore.getState().reviewOffer).toBeNull();
    const approve = calls.filter((c) => c.url.endsWith("/review/approve"));
    expect(JSON.parse(String(approve[approve.length - 1].init?.body))).toEqual({ path: "/m.py", content_hash: "hash-of-16" });
    expect(calls.filter((c) => c.url.endsWith("/api/model/load"))).toHaveLength(1);
  });

  it("an accepted open_file opens the file through the model route, and a refused write rejects the proposal", async () => {
    useModelStore.setState({ source: "x = 1" } as never);
    useAssistantStore.setState({
      proposals: {
        o1: { id: "o1", kind: "open_file", summary: "Open m.py", state: "pending", base_hash: null, ops: [], path: "/m.py", before: null, after: null, freeform_python: false, warnings: [] },
        w1: { id: "w1", kind: "file_write", summary: "Write", state: "pending", base_hash: "b", ops: [], path: "/m.py", before: "", after: "y", freeform_python: true, warnings: [] },
      },
    });
    answers["POST /api/assistant/proposals/o1/accept"] = () => json({ state: "accepted" });
    answers["POST /api/model/load"] = () => json({ source: "x = 1", model: { nodes: [] } });
    await useAssistantStore.getState().acceptProposal("o1");
    expect(useAssistantStore.getState().proposals.o1.state).toBe("accepted");
    expect(calls.some((c) => c.url.endsWith("/api/model/load"))).toBe(true);

    answers["POST /api/assistant/proposals/w1/accept"] = () => json({ detail: { reason: "hard_linked", message: "m.py has more than one hard link" } }, 409);
    await useAssistantStore.getState().acceptProposal("w1");
    expect(useAssistantStore.getState().proposals.w1.state).toBe("rejected");
    expect(useAssistantStore.getState().loadError).toContain("hard link");
    const accept = calls.find((c) => c.url.endsWith("/proposals/w1/accept"));
    expect(JSON.parse(String(accept?.init?.body)).current_hash).toBe("b");
  });

  it("Accept all takes only what was on screen when pressed", async () => {
    const make = (id: string) => ({ id, kind: "open_file" as const, summary: id, state: "pending" as const, base_hash: null, ops: [], path: "/m.py", before: null, after: null, freeform_python: false, warnings: [] });
    useAssistantStore.setState({ proposals: { a: make("a"), b: make("b") } });
    answers["POST /api/model/load"] = () => json({ source: "", model: { nodes: [] } });
    answers["POST /api/assistant/proposals/a/accept"] = () => {
      // A third proposal arrives while the first is being accepted.
      useAssistantStore.setState((s) => ({ proposals: { ...s.proposals, c: make("c") } }));
      return json({ state: "accepted" });
    };
    answers["POST /api/assistant/proposals/b/accept"] = () => json({ state: "accepted" });
    answers["POST /api/assistant/proposals/c/accept"] = () => json({ state: "accepted" });
    await useAssistantStore.getState().acceptMany(["a", "b"]);
    const { proposals } = useAssistantStore.getState();
    expect([proposals.a.state, proposals.b.state, proposals.c.state]).toEqual(["accepted", "accepted", "pending"]);
    expect(calls.some((c) => c.url.endsWith("/proposals/c/accept"))).toBe(false);
  });
});
