/**
 * A reply that set off before the user's change never undoes it (#774).
 *
 * Opening Settings reads each setting again while its control already works.
 * On a slow computer the click came first and the old value in the reply
 * unticked the switch. Each store that reads and saves a setting through the
 * backend is held to the same rules here, with the replies released by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ASSISTANT_SETTINGS } from "./assistantTypes";
import { useAssistantStore } from "./assistantStore";
import { useAutosaveStore } from "./autosaveStore";
import { useCheckpointsStore } from "./checkpointsStore";
import { useExperimentalStore } from "./experimentalStore";
import { useGitHubStore } from "./githubStore";

interface Held {
  key: string;
  answer: (body: unknown, status?: number) => void;
}
let held: Held[] = [];

beforeEach(() => {
  held = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      held.push({
        key: `${(init?.method ?? "GET").toUpperCase()} ${String(input)}`,
        answer: (body, status = 200) => resolve(new Response(JSON.stringify(body), { status })),
      });
    }));
});
afterEach(() => vi.unstubAllGlobals());

/** The oldest request for `key` still waiting for an answer, once it is sent. */
async function next(key: string): Promise<Held> {
  return vi.waitFor(() => {
    const i = held.findIndex((h) => h.key === key);
    if (i < 0) throw new Error(`${key} wasn't asked; waiting: ${held.map((h) => h.key).join(", ") || "none"}`);
    return held.splice(i, 1)[0];
  });
}

const FEATURE = { enabled: true, active: true, started_on: true, restart_needed: false, available: true, forced: false };
const FEATURE_OFF = { ...FEATURE, enabled: false, active: false };

/** The stores whose control changes on screen at once, before the save answers. */
const switches = [
  {
    name: "autosave",
    url: "/api/settings/autosave",
    off: { enabled: false, seconds: 10 },
    on: { enabled: true, seconds: 10 },
    reset: () => useAutosaveStore.setState({ enabled: false, seconds: 10, loaded: true }),
    load: () => useAutosaveStore.getState().load(),
    change: (enabled: boolean) => useAutosaveStore.getState().update({ enabled }),
    shown: () => useAutosaveStore.getState().enabled,
  },
  {
    name: "Connect to GitHub",
    url: "/api/settings/github",
    off: { enabled: false },
    on: { enabled: true },
    reset: () => useGitHubStore.setState({ enabled: false, loaded: true }),
    load: () => useGitHubStore.getState().load(),
    change: (enabled: boolean) => useGitHubStore.getState().update(enabled),
    shown: () => useGitHubStore.getState().enabled,
  },
  {
    name: "Versions",
    url: "/api/settings/checkpoints",
    off: { enabled: false, asked: true },
    on: { enabled: true, asked: true },
    reset: () => useCheckpointsStore.setState({ enabled: false, asked: true, loaded: true }),
    load: () => useCheckpointsStore.getState().load(),
    change: (enabled: boolean) => useCheckpointsStore.getState().update({ enabled }),
    shown: () => useCheckpointsStore.getState().enabled,
  },
];

for (const s of switches) describe(`${s.name}: an older reply never undoes a newer change (#774)`, () => {
  beforeEach(() => s.reset());

  it("a read sent before the change", async () => {
    const reading = s.load();
    const read = await next(`GET ${s.url}`);
    const changing = s.change(true);
    const save = await next(`POST ${s.url}`);
    read.answer(s.off);
    await reading;
    expect(s.shown()).toBe(true);
    save.answer(s.on);
    await changing;
    expect(s.shown()).toBe(true);
  });

  it("a read that answers after the save has", async () => {
    const reading = s.load();
    const read = await next(`GET ${s.url}`);
    const changing = s.change(true);
    (await next(`POST ${s.url}`)).answer(s.on);
    await changing;
    read.answer(s.off);
    await reading;
    expect(s.shown()).toBe(true);
  });

  it("a read sent while the save is out", async () => {
    const changing = s.change(true);
    const save = await next(`POST ${s.url}`);
    const reading = s.load();
    (await next(`GET ${s.url}`)).answer(s.off);
    await reading;
    expect(s.shown()).toBe(true);
    save.answer(s.on);
    await changing;
  });

  it("the save of an earlier change", async () => {
    const first = s.change(true);
    const firstSave = await next(`POST ${s.url}`);
    const second = s.change(false);
    const secondSave = await next(`POST ${s.url}`);
    firstSave.answer(s.on);
    await first;
    expect(s.shown()).toBe(false);
    secondSave.answer(s.off);
    await second;
    expect(s.shown()).toBe(false);
  });

  it("a refused change goes back, and the saved value is read again", async () => {
    const changing = s.change(true);
    (await next(`POST ${s.url}`)).answer({ detail: "no" }, 500);
    await expect(changing).rejects.toThrow();
    expect(s.shown()).toBe(false);
    (await next(`GET ${s.url}`)).answer(s.on);
    await vi.waitFor(() => expect(s.shown()).toBe(true));
  });

  it("a read with no change in between is shown", async () => {
    const reading = s.load();
    (await next(`GET ${s.url}`)).answer(s.on);
    await reading;
    expect(s.shown()).toBe(true);
  });
});

describe("the AI assistant switch and settings (#774)", () => {
  it("a read sent before the assistant was turned off doesn't turn it on again", async () => {
    useExperimentalStore.setState({ assistant: FEATURE });
    const reading = useExperimentalStore.getState().load();
    const read = await next("GET /api/settings/experimental");
    const changing = useExperimentalStore.getState().setAssistant(false);
    (await next("PUT /api/settings/experimental")).answer({ assistant: FEATURE_OFF, warning: "" });
    await changing;
    read.answer({ assistant: FEATURE, warning: "" });
    // Whoever asked gets the value now, not the one in the old reply.
    expect(await reading).toEqual(FEATURE_OFF);
    expect(useExperimentalStore.getState().assistant).toEqual(FEATURE_OFF);
  });

  it("a read sent before a save doesn't bring the old settings or key back", async () => {
    useAssistantStore.setState({ available: true, settings: DEFAULT_ASSISTANT_SETTINGS, keySet: false });
    const reading = useAssistantStore.getState().load();
    (await next("GET /api/settings/experimental")).answer({ assistant: FEATURE, warning: "" });
    const read = await next("GET /api/assistant/settings");

    const on = { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true };
    const saving = useAssistantStore.getState().save(on, true);
    (await next("PUT /api/assistant/settings")).answer(on);
    expect(await saving).toBe(true);
    read.answer(DEFAULT_ASSISTANT_SETTINGS);

    const keyRead = await next("GET /api/assistant/key");
    const keying = useAssistantStore.getState().setKey("k");
    (await next("PUT /api/assistant/key")).answer({});
    await keying;
    keyRead.answer({ set: false });
    await reading;
    expect(useAssistantStore.getState().settings.enabled).toBe(true);
    expect(useAssistantStore.getState().keySet).toBe(true);
  });
});
