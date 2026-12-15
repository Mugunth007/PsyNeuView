/**
 * A subscription over MCP (#201 Claude, #745 ChatGPT through Codex), against a
 * stubbed backend (page.route): choosing one in Settings ▸ AI assistant shows
 * its setup to copy and the connection status, instead of the model and the
 * API key; turning it on, or moving from one to the other, asks first and
 * names the company; the Assistant tab says where to talk to it and shows the
 * proposals that arrive. Both choices run the same tests. Screenshots land in
 * `$SHOTS_DIR` when it is set.
 */
import { stubAssistantFeatureOn } from "./assistant-feature";
import { readOnlyTest as test, expect } from "./test-base";
import path from "path";

type Page = import("@playwright/test").Page;

const PYTHON = "/Users/me/PsyNeuView/backend/.venv/bin/python";
const SETUP = {
  url: "http://127.0.0.1:8000",
  command: PYTHON,
  args: ["-m", "app.mcp_server"],
  // No address: the command finds the running backend itself (#201).
  env_names: ["PSYNEUVIEW_MCP_TOKEN", "PYTHONPATH"],
  discovery_file: "/Users/me/.psyneuview/mcp-backend.json",
};

/** Each choice: the setup its route answers with, and what the page must say. */
const CLIENTS = {
  claude_mcp: {
    option: "Claude (your subscription, via Claude Desktop or Claude Code)",
    name: "Claude",
    programs: "Claude Desktop or Claude Code",
    company: "Anthropic",
    other: /OpenAI|ChatGPT|Codex/,
    plan: "under your own Claude subscription and Anthropic's terms",
    none: "No Claude client has connected yet",
    reported: "claude-code 2.1",
    setup: {
      ...SETUP,
      agent: "claude_mcp",
      token: "tok-claude",
      claude_code: `claude mcp add psyneuview --transport stdio --scope user -e PSYNEUVIEW_MCP_TOKEN=tok-claude -e PYTHONPATH=/Users/me/PsyNeuView/backend -- ${PYTHON} -m app.mcp_server`,
      claude_desktop: JSON.stringify(
        { mcpServers: { psyneuview: { command: PYTHON, args: ["-m", "app.mcp_server"], env: { PSYNEUVIEW_MCP_TOKEN: "tok-claude", PYTHONPATH: "/Users/me/PsyNeuView/backend" } } } },
        null,
        2,
      ),
    } as Record<string, unknown>,
    texts: { "claude-code": "claude_code", "claude-desktop": "claude_desktop" },
  },
  chatgpt_mcp: {
    option: "ChatGPT (your subscription, via Codex)",
    name: "ChatGPT",
    programs: "Codex",
    company: "OpenAI",
    other: /Anthropic|Claude/,
    plan: "under your own ChatGPT plan and OpenAI's terms",
    none: "No Codex client has connected yet",
    reported: "codex 1.4",
    setup: {
      ...SETUP,
      agent: "chatgpt_mcp",
      token: "tok-chatgpt",
      codex_cli: `codex mcp add psyneuview --env PSYNEUVIEW_MCP_TOKEN=tok-chatgpt --env PYTHONPATH=/Users/me/PsyNeuView/backend -- ${PYTHON} -m app.mcp_server`,
      codex_config: [
        "[mcp_servers.psyneuview]",
        `command = "${PYTHON}"`,
        'args = ["-m", "app.mcp_server"]',
        "",
        "[mcp_servers.psyneuview.env]",
        'PSYNEUVIEW_MCP_TOKEN = "tok-chatgpt"',
        'PYTHONPATH = "/Users/me/PsyNeuView/backend"',
      ].join("\n"),
    } as Record<string, unknown>,
    texts: { "codex-cli": "codex_cli", "codex-config": "codex_config" },
  },
} as const;
type Choice = keyof typeof CLIENTS;
const CHOICES = Object.keys(CLIENTS) as Choice[];

const DEFAULTS = {
  enabled: false,
  agent: { type: "none", model: "", base_url: "" },
  folders: [],
  autonomy: "suggest",
  saving: "always_ask",
  visibility: { model: true, selection: true, errors: true, results: false, files: false },
  limits: { tool_calls: 25, minutes: 10, max_tokens: 100000 },
  keep_log: true,
  sandbox: { all_runs: false, require: true },
  model_aliases: {} as Record<string, string>,
};

async function stub(page: Page, initial: Partial<typeof DEFAULTS>, opts: { connected?: boolean; events?: unknown[]; asks?: boolean } = {}) {
  // The experimental feature on (#200), as the stubbed assistant needs.
  await stubAssistantFeatureOn(page);
  const state = { settings: { ...DEFAULTS, ...initial }, contexts: [] as unknown[] };
  await page.route("**/api/assistant/settings", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: state.settings });
    const { confirm_raise: confirmed, ...rest } = route.request().postDataJSON();
    // As the backend: consent before turning on, and before a new destination while on.
    const before = state.settings;
    const moved = before.enabled && rest.agent.type !== before.agent.type;
    if (opts.asks && !confirmed && rest.enabled && (moved || !before.enabled)) {
      return route.fulfill({ json: { needs_confirmation: true, raised: [`sending messages to ${rest.agent.type} instead of ${before.agent.type}`] } });
    }
    state.settings = rest;
    return route.fulfill({ json: state.settings });
  });
  await page.route("**/api/assistant/key", (route) => route.fulfill({ json: { set: false } }));
  await page.route("**/api/assistant/sandbox", (route) => route.fulfill({ json: { state: "on", available: true, wanted: true, why: "", mechanism: "seatbelt", platform: "darwin", enforced: [], not_enforced: [], reason: null, forced: null } }));
  await page.route("**/api/assistant/mcp/setup*", (route) => {
    const client = new URL(route.request().url()).searchParams.get("client") as Choice;
    return route.fulfill({ json: CLIENTS[client].setup });
  });
  await page.route("**/api/assistant/mcp/status", (route) => {
    const agent = state.settings.agent.type;
    const active = state.settings.enabled && agent in CLIENTS;
    return route.fulfill({
      json: opts.connected
        ? { agent, connected: true, last_seen: Date.now() / 1000, seconds_ago: 3, client: CLIENTS[agent as Choice]?.reported ?? "", active, session_id: active ? "mcp1" : null, tool_calls: { used: 4, limit: 25, minutes: 10 } }
        : { agent, connected: false, last_seen: null, seconds_ago: null, client: "", active, session_id: active ? "mcp1" : null, tool_calls: { used: 0, limit: 25, minutes: 10 } },
    });
  });
  await page.route("**/api/assistant/mcp/context", (route) => {
    state.contexts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/assistant/sessions/mcp1/events*", (route) => {
    const events = (opts.events ?? []) as { seq: number }[];
    const after = Number(new URL(route.request().url()).searchParams.get("after") ?? "0");
    const fresh = events.filter((e) => e.seq > after);
    return route.fulfill({ json: { events: fresh, next: events.length ? events[events.length - 1].seq : after, running: false, tokens_used: 0 } });
  });
  return state;
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (dir) await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function openAssistantSettings(page: Page) {
  await page.goto("/");
  await page.getByTestId("settings-button").click();
  await page.getByTestId("settings-section-assistant").click();
}

for (const choice of CHOICES) {
  const c = CLIENTS[choice];
  test.describe(`AI assistant: ${c.name} over MCP (#201, #745)`, { tag: ["@ci", "@assistant"] }, () => {
    test("choosing it shows the setup to copy and the connection status", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const state = await stub(page, {});
      await openAssistantSettings(page);

      const agent = page.getByTestId("setting-assistant-agent-type");
      await expect(agent.locator("option", { hasText: c.option })).toHaveCount(1);
      await agent.selectOption(choice);
      await expect.poll(() => state.settings.agent.type).toBe(choice);

      // The setup, instead of the model and the API key.
      const panel = page.getByTestId("assistant-mcp-setup");
      await expect(panel).toBeVisible();
      await expect(page.getByTestId("setting-assistant-agent-model")).toHaveCount(0);
      await expect(page.getByTestId("setting-assistant-api-key")).toHaveCount(0);
      await expect(page.getByText(c.plan)).toBeVisible();
      await expect(page.getByTestId("assistant-mcp-status")).toHaveAttribute("data-connected", "false");
      await expect(page.getByTestId("assistant-mcp-status")).toContainText(c.none);
      await expect(page.getByTestId("assistant-mcp-tool-calls")).toHaveCount(0);

      for (const [id, key] of Object.entries(c.texts)) {
        const text = c.setup[key] as string;
        await expect(page.getByTestId(`assistant-mcp-${id}`)).toHaveText(text);
        await page.getByTestId(`assistant-mcp-copy-${id}`).click();
        await expect(page.getByTestId(`assistant-mcp-copied-${id}`)).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
        expect(text).toContain(c.setup.token as string);
        expect(text).not.toContain("PSYNEUVIEW_URL");
      }
      // Only this company and its program are named in its own setup.
      await expect(panel).not.toContainText(c.other);
      await shot(page, `${choice}-01-setup`);
    });

    test("turning it on asks first and names the company that receives the context", async ({ page }) => {
      const state = await stub(page, { agent: { type: choice, model: "", base_url: "" } }, { asks: true });
      await openAssistantSettings(page);
      await page.getByTestId("setting-assistant-enabled").click();
      const consent = page.getByTestId("assistant-raise-confirm");
      await expect(consent).toHaveAttribute("data-kind", "turn-on");
      await expect(consent).toContainText(`${c.company}, through ${c.programs} on this machine`);
      await expect(consent).toContainText(`when ${c.name} asks for it through PsyNeuView's tools`);
      await expect(consent).toContainText(`${c.company}'s terms`);
      await expect(consent).toContainText(`Any file access ${c.programs} has of its own is set there, not here.`);
      await expect(consent).not.toContainText(c.other);
      expect(state.settings.enabled).toBe(false);
      await shot(page, `${choice}-02-consent`);
      await page.getByTestId("assistant-raise-confirm-no").click();
      await expect(consent).toHaveCount(0);
      expect(state.settings.enabled).toBe(false);
      await page.getByTestId("setting-assistant-enabled").click();
      await page.getByTestId("assistant-raise-confirm-yes").click();
      await expect.poll(() => state.settings.enabled).toBe(true);
      await expect(page.getByTestId("assistant-summary")).toContainText(`with ${c.company}, through ${c.programs} on this machine`);
    });

    test("the status line says when it is connected", async ({ page }) => {
      await stub(page, { agent: { type: choice, model: "", base_url: "" } }, { connected: true });
      await openAssistantSettings(page);
      await expect(page.getByTestId("assistant-mcp-status")).toHaveAttribute("data-connected", "true");
      await expect(page.getByTestId("assistant-mcp-status")).toContainText(`${c.name} is connected (${c.reported})`);
      await expect(page.getByTestId("assistant-mcp-tool-calls")).toHaveText("4 tool calls in the last 10 minutes, of 25 allowed.");
      await shot(page, `${choice}-03-connected`);
    });

    test("the Assistant tab points to its program and shows incoming proposals", async ({ page }) => {
      const proposal = {
        id: "p1", kind: "app_edit", summary: "Rename A", state: "pending", base_hash: "x", path: "/m/model.py",
        ops: [{ op: "rename_node", args: { var_name: "A", new_name: "Input" } }], before: null, after: "rename A to 'Input'",
        freeform_python: false, warnings: [],
      };
      const events = [
        { seq: 1, t: 0, type: "tool_call", tool: "propose_app_edit", args: {}, via: "mcp" },
        { seq: 2, t: 0, type: "proposal", proposal },
      ];
      const state = await stub(page, { enabled: true, agent: { type: choice, model: "", base_url: "" } }, { connected: true, events });
      await page.goto("/");
      await page.getByTestId("tab-assistant").click();
      await expect(page.getByTestId("assistant-mcp-note")).toContainText(
        `Use ${c.programs} to talk to the assistant; proposals appear here for you to accept or reject.`,
      );
      await expect(page.getByTestId("assistant-mcp-connection")).toContainText(`${c.name} is connected`);
      await expect(page.getByTestId("assistant-input")).toHaveCount(0);
      await expect(page.getByTestId("assistant-proposal")).toHaveAttribute("data-state", "pending");
      await expect(page.getByTestId("assistant-proposal-summary")).toHaveText("Rename A");
      await expect(page.getByTestId("assistant-proposal-accept")).toBeEnabled();
      // The page shares the open model's context for read_open_model.
      await expect.poll(() => state.contexts.length).toBeGreaterThan(0);
      await shot(page, `${choice}-04-assistant-tab`);
    });
  });
}

test.describe("AI assistant: from one subscription to the other (#745)", { tag: ["@ci", "@assistant"] }, () => {
  test("asks while on, and shows the new one's own setup and token", async ({ page }) => {
    const state = await stub(page, { enabled: true, agent: { type: "claude_mcp", model: "", base_url: "" } }, { asks: true });
    await openAssistantSettings(page);
    await expect(page.getByTestId("assistant-mcp-claude-code")).toContainText("tok-claude");
    await page.getByTestId("setting-assistant-agent-type").selectOption("chatgpt_mcp");
    const consent = page.getByTestId("assistant-raise-confirm");
    await expect(consent).toHaveAttribute("data-kind", "destination");
    expect(state.settings.agent.type).toBe("claude_mcp");
    await page.getByTestId("assistant-raise-confirm-yes").click();
    await expect.poll(() => state.settings.agent.type).toBe("chatgpt_mcp");
    await expect(page.getByTestId("assistant-mcp-codex-cli")).toContainText("tok-chatgpt");
    await expect(page.getByTestId("assistant-mcp-setup")).not.toContainText("tok-claude");
    await expect(page.getByTestId("assistant-mcp-claude-code")).toHaveCount(0);
  });
});
