/**
 * The subscriptions that connect over MCP (#201, #745): the page's copy of
 * backend/app/services/assistant/mcp_clients.py, which says what they are and
 * why each has its own connection token. `mcpClients.test.ts` fails when the
 * two differ.
 *
 * Every place that shows one of them reads its words from here, so Claude and
 * ChatGPT share one panel, one consent and one status line.
 */

import type { AgentType, McpSetup } from "@/stores/assistantTypes";

export type McpAgentType = "claude_mcp" | "chatgpt_mcp";

/** One thing to copy in Settings: a command, or a piece of a settings file. */
export interface McpSetupText {
  /** Part of the test ids: `assistant-mcp-<id>`. */
  id: string;
  title: string;
  how: string;
  text: (setup: McpSetup) => string | undefined;
}

export interface McpClient {
  /** What the user calls the assistant. */
  name: string;
  programs: string;
  /** Whose service receives the context, and whose terms apply. */
  company: string;
  subscription: string;
  /** The connected client, in a status line: "a Claude client", "Codex". */
  client: string;
  /** Said after where the context goes: what PsyNeuView can't know. */
  note: string;
  setups: readonly McpSetupText[];
}

export const MCP_CLIENTS: Record<McpAgentType, McpClient> = {
  claude_mcp: {
    name: "Claude",
    programs: "Claude Desktop or Claude Code",
    company: "Anthropic",
    subscription: "Claude subscription",
    client: "Claude client",
    note: "",
    setups: [
      {
        id: "claude-code",
        title: "Claude Code",
        how: "Run this once in Terminal. It adds PsyNeuView for every project.",
        text: (s) => s.claude_code,
      },
      {
        id: "claude-desktop",
        title: "Claude Desktop",
        how: 'In Claude Desktop, open Settings ▸ Developer ▸ Edit Config. Add this to claude_desktop_config.json (inside an existing "mcpServers", add only the "psyneuview" entry), save, and restart Claude Desktop.',
        text: (s) => s.claude_desktop,
      },
    ],
  },
  chatgpt_mcp: {
    name: "ChatGPT",
    programs: "Codex",
    company: "OpenAI",
    subscription: "ChatGPT plan",
    client: "Codex client",
    note: " Sign in to Codex with ChatGPT, not with an API key, which is billed separately; PsyNeuView can't see which you used.",
    setups: [
      {
        id: "codex-cli",
        title: "Codex in Terminal",
        how: "Run this once in Terminal. It adds PsyNeuView to Codex for every project; the ChatGPT desktop app and Codex's editor extension on this Mac use the same setup.",
        text: (s) => s.codex_cli,
      },
      {
        id: "codex-config",
        title: "Or Codex's settings file",
        how: "Without the codex command: add this to ~/.codex/config.toml instead, save, and restart the app you use Codex in. ChatGPT in a web browser can't use it.",
        text: (s) => s.codex_config,
      },
    ],
  },
};

/** The entry for this agent, or null when it isn't a subscription over MCP. */
export function mcpClient(type: AgentType): McpClient | null {
  return type in MCP_CLIENTS ? MCP_CLIENTS[type as McpAgentType] : null;
}

/** The choice's wording under Which agent. */
export function mcpChoice(client: McpClient): string {
  return `${client.name} (your subscription, via ${client.programs})`;
}

/** Where messages go, the company first; the backend's `McpClient.destination`. */
export function mcpDestination(client: McpClient): string {
  return `${client.company}, through ${client.programs} on this machine, under your ${client.subscription}`;
}
