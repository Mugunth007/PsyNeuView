/**
 * The assistant's errors in plain words (#586).
 *
 * With no API key set, sending a message says so and where to add one, not
 * "HTTP 400", and offers a button to Settings ▸ AI assistant. The other
 * failures from the service (a refused key, the rate limit, the service
 * down, an unknown model, anything else) are said in plain words too.
 *
 * Two parts. The first stubs the assistant's routes (page.route), so it runs
 * whether or not the backend has the assistant on: it checks the page shows
 * what the backend says, and the button. The second runs against the real
 * backend when the assistant is on (the "e2e (assistant on)" job), with a
 * small fake service on loopback standing in for the agent: the real
 * no-key check, and real refusals from the service worded by the backend.
 * It puts the assistant's settings back as it found them.
 *
 * Screenshots land in `$SHOTS_DIR` when it is set.
 */
import { NEEDS_ASSISTANT_ON, realAssistantIsOn, stubAssistantFeatureOn } from "./assistant-feature";
import { mutatingTest as test, expect } from "./test-base";
import http from "http";
import path from "path";

type Page = import("@playwright/test").Page;

const NO_KEY = "No API key is set for the assistant. Add one in Settings ▸ AI assistant, or connect your Claude or ChatGPT subscription instead.";

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function send(page: Page, text: string) {
  await page.getByTestId("assistant-input").fill(text);
  await page.getByTestId("assistant-send").click();
}

// A tall page, so the whole conversation is in view in the screenshots.
test.use({ viewport: { width: 1280, height: 1400 } });

// ── against a stubbed backend ────────────────────────────────────────────

const STUB_SETTINGS = {
  enabled: true,
  agent: { type: "anthropic", model: "claude-opus-5-5", base_url: "" },
  folders: [],
  autonomy: "suggest",
  saving: "always_ask",
  visibility: { model: true, selection: true, errors: true, results: false, files: false },
  limits: { tool_calls: 25, minutes: 10, max_tokens: 100000 },
  keep_log: true,
  model_aliases: {},
};

type Event = Record<string, unknown> & { seq: number; type: string };

/** Each message gets the next answer: a 400 refusal before sending, or the error events of a turn. */
async function stubWithAnswers(page: Page, answers: Array<{ refuse: { reason: string; message: string } } | { error: { reason: string; message: string } }>) {
  await stubAssistantFeatureOn(page);
  const events: Event[] = [];
  let running = false;
  await page.route("**/api/assistant/settings", (route) => route.fulfill({ json: STUB_SETTINGS }));
  await page.route("**/api/assistant/key", (route) => route.fulfill({ json: { set: false } }));
  await page.route("**/api/assistant/models", (route) => route.fulfill({ json: { ok: false, agent: "anthropic", models: [], default: "claude-opus-5-5", message: "No API key is saved." } }));
  await page.route("**/api/assistant/sandbox", (route) => route.fulfill({ json: { state: "available", reason: "" } }));
  await page.route("**/api/assistant/sessions", (route) => route.fulfill({ json: { id: "s1" } }));
  await page.route("**/api/assistant/sessions/s1/messages", (route) => {
    const answer = answers.shift();
    if (!answer) return route.fulfill({ status: 500, json: { detail: "no answer scripted" } });
    if ("refuse" in answer) return route.fulfill({ status: 400, json: { detail: answer.refuse } });
    let seq = events.length;
    events.push({ seq: ++seq, t: "", type: "error", ...answer.error });
    events.push({ seq: ++seq, t: "", type: "done", reason: "finished" });
    running = false;
    return route.fulfill({ json: { turn_id: `t${seq}` } });
  });
  await page.route("**/api/assistant/sessions/s1/events*", (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get("after") ?? "0");
    const next = events.length ? Math.max(after, ...events.map((e) => e.seq)) : after;
    return route.fulfill({ json: { events: events.filter((e) => e.seq > after), next, running } });
  });
}

test.describe("The assistant's errors in plain words (#586)", { tag: ["@ci", "@assistant"] }, () => {
  test("with no key: a plain reason, no HTTP status, and a button to Settings ▸ AI assistant", async ({ page }) => {
    await stubWithAnswers(page, [{ refuse: { reason: "no_key", message: NO_KEY } }]);
    await page.goto("/");
    await page.getByTestId("tab-assistant").click();
    await send(page, "What does this model do?");
    const error = page.getByTestId("assistant-error");
    await expect(error).toContainText(NO_KEY);
    await expect(error).toHaveAttribute("data-reason", "no_key");
    await expect(page.getByTestId("assistant-panel")).not.toContainText("HTTP 400");
    await expect(page.getByTestId("assistant-turn-state")).toHaveText("Ready");
    await expect(page.getByTestId("assistant-send")).toBeDisabled(); // the box is empty again
    await shot(page, "01-no-key");

    await page.getByTestId("assistant-error-open-settings").click();
    await expect(page.getByTestId("settings-panel")).toBeVisible();
    await expect(page.getByTestId("assistant-section")).toBeVisible();
    await expect(page.getByTestId("setting-assistant-api-key")).toBeVisible();
    await shot(page, "02-settings-opened");
  });

  test("other service errors: in plain words, with Settings offered only where the fix is", async ({ page }) => {
    await stubWithAnswers(page, [
      { error: { reason: "key_refused", message: "The service refused the API key (HTTP 401). It may be mistyped, expired or revoked: check it in Settings ▸ AI assistant." } },
      { error: { reason: "rate_limited", message: "The service is limiting how often it can be used (HTTP 429). Try again in 20 seconds." } },
      { error: { reason: "unavailable", message: "The service is unavailable or overloaded right now (HTTP 503). Try again in a little while." } },
      { error: { reason: "model_not_found", message: "The service doesn't recognise the model claude-nope (HTTP 404). Choose another in Settings ▸ AI assistant." } },
      { error: { reason: "out_of_credit", message: "Your Anthropic account is out of credit. Add credit in the Anthropic console, or connect Claude through your subscription instead." } },
      { error: { reason: "other", message: "The service answered with an error (HTTP 418): I am a teapot." } },
    ]);
    await page.goto("/");
    await page.getByTestId("tab-assistant").click();
    const errors = page.getByTestId("assistant-error");
    const expected: Array<[string, boolean]> = [
      ["refused the API key", true],
      ["Try again in 20 seconds", false],
      ["unavailable or overloaded", false],
      ["doesn't recognise the model", true],
      ["Your Anthropic account is out of credit", true],
      ["(HTTP 418): I am a teapot", false],
    ];
    for (const [i, [words, offersSettings]] of expected.entries()) {
      await send(page, `message ${i + 1}`);
      await expect(errors.nth(i)).toContainText(words);
      await expect(errors.nth(i).getByTestId("assistant-error-open-settings")).toHaveCount(offersSettings ? 1 : 0);
      await expect(page.getByTestId("assistant-turn-state")).toHaveText("Done.");
    }
    await shot(page, "03-service-errors");
  });
});

// ── against the real backend ─────────────────────────────────────────────

interface FakeService {
  url: string;
  requests: number;
  answer: { status: number; message: string; headers?: Record<string, string> };
  close: () => Promise<void>;
}

async function startFakeService(): Promise<FakeService> {
  const service: FakeService = { url: "", requests: 0, answer: { status: 200, message: "" }, close: async () => undefined };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      service.requests += 1;
      const { status, message, headers } = service.answer;
      res.writeHead(status, { "Content-Type": "application/json", ...(headers ?? {}) });
      res.end(JSON.stringify({ type: "error", error: { type: "error", message } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake service: no port");
  service.url = `http://127.0.0.1:${address.port}`;
  service.close = () => new Promise((resolve) => server.close(() => resolve()));
  return service;
}

/** An assistant route, called as the page calls it: from the page, with its secret. */
async function assistantApi(page: Page, method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  return page.evaluate(
    async ({ method, url, body }) => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const secret = sessionStorage.getItem("psyneuview.pageSecret");
      if (secret) headers["X-PsyNeuView-Session"] = secret;
      const resp = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: resp.status, json: await resp.json().catch(() => null) };
    },
    { method, url, body },
  );
}

test.describe("The assistant's errors, against the real backend (#586)", { tag: ["@ci", "@assistant"] }, () => {
  test.describe.configure({ mode: "serial" });
  let service: FakeService;
  let original: Record<string, unknown> | null = null;

  test.beforeAll(async ({ request }) => {
    test.skip(!(await realAssistantIsOn(request)), NEEDS_ASSISTANT_ON);
    service = await startFakeService();
  });

  test.afterAll(async () => {
    if (service) await service.close();
  });

  // Each test puts back what it found: the settings, and no key.
  test.afterEach(async ({ page }) => {
    if (!original) return;
    await assistantApi(page, "DELETE", "/api/assistant/key");
    const { available: _available, ...rest } = original;
    const put = await assistantApi(page, "PUT", "/api/assistant/settings", { ...rest, confirm_raise: true });
    expect(put.status, JSON.stringify(put.json)).toBe(200);
    original = null;
  });

  async function useFakeAnthropic(page: Page) {
    await page.goto("/");
    const got = await assistantApi(page, "GET", "/api/assistant/settings");
    original ??= got.json as Record<string, unknown>;
    // The Anthropic agent, pointed at the fake service: nothing leaves this machine.
    const put = await assistantApi(page, "PUT", "/api/assistant/settings", {
      ...(got.json as Record<string, unknown>),
      available: undefined,
      enabled: true,
      agent: { type: "anthropic", model: "claude-test", base_url: service.url },
      confirm_raise: true,
    });
    expect(put.status, JSON.stringify(put.json)).toBe(200);
    await page.reload();
    await page.getByTestId("tab-assistant").click();
    await expect(page.getByTestId("assistant-panel")).toBeVisible();
  }

  test("with no key, the backend says so and the service is never called", async ({ page }) => {
    await useFakeAnthropic(page);
    await assistantApi(page, "DELETE", "/api/assistant/key");
    const before = service.requests;
    await send(page, "hello");
    await expect(page.getByTestId("assistant-error")).toContainText(NO_KEY);
    await expect(page.getByTestId("assistant-panel")).not.toContainText("HTTP 400");
    await expect(page.getByTestId("assistant-error-open-settings")).toBeVisible();
    expect(service.requests).toBe(before);
    await shot(page, "10-real-no-key");
  });

  test("a refused key and the rate limit, worded by the backend from the service's answer", async ({ page }) => {
    await useFakeAnthropic(page);
    const key = "sk-e2e-fake-key-never-shown-586";
    expect((await assistantApi(page, "PUT", "/api/assistant/key", { key })).status).toBe(200);

    service.answer = { status: 401, message: `invalid x-api-key ${key}` };
    await send(page, "hello");
    const errors = page.getByTestId("assistant-error");
    await expect(errors.first()).toContainText("The service refused the API key (HTTP 401).");
    await expect(errors.first().getByTestId("assistant-error-open-settings")).toBeVisible();

    service.answer = { status: 429, message: "rate_limit_error", headers: { "retry-after": "20" } };
    await send(page, "again");
    await expect(errors.nth(1)).toContainText("The service is limiting how often it can be used (HTTP 429). Try again in 20 seconds.");
    await expect(page.getByTestId("assistant-panel")).not.toContainText(key);
    await shot(page, "11-real-service-errors");
  });
});
