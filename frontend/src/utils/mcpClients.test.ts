/** The page's words for each subscription are the backend's (#745). */
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

import { MCP_CLIENTS, mcpChoice, mcpClient, mcpDestination, type McpAgentType } from "./mcpClients";

const BACKEND = fs.readFileSync(path.resolve(__dirname, "../../../backend/app/services/assistant/mcp_clients.py"), "utf-8");

/** `NAME = McpClient("type", "name", "programs", "company", "subscription", "account")` */
const entries = [...BACKEND.matchAll(/^[A-Z]+ = McpClient\((.*)\)$/gm)].map((m) => JSON.parse(`[${m[1]}]`) as string[]);

describe("the subscriptions over MCP", () => {
  it("are the backend's, word for word", () => {
    expect(entries.map((e) => e[0]).sort()).toEqual(Object.keys(MCP_CLIENTS).sort());
    for (const [type, name, programs, company, subscription] of entries) {
      expect(MCP_CLIENTS[type as McpAgentType]).toMatchObject({ name, programs, company, subscription });
    }
  });

  it("name one company each, never the other's", () => {
    const claude = JSON.stringify({ ...MCP_CLIENTS.claude_mcp, d: mcpDestination(MCP_CLIENTS.claude_mcp) });
    const chatgpt = JSON.stringify({ ...MCP_CLIENTS.chatgpt_mcp, d: mcpDestination(MCP_CLIENTS.chatgpt_mcp) });
    expect(claude).not.toMatch(/OpenAI|ChatGPT|Codex/);
    expect(chatgpt).not.toMatch(/Anthropic|Claude/);
  });

  it("are told from the other agents", () => {
    for (const other of ["none", "anthropic", "openai_compatible"] as const) expect(mcpClient(other)).toBeNull();
    expect(mcpChoice(mcpClient("claude_mcp")!)).toBe("Claude (your subscription, via Claude Desktop or Claude Code)");
    expect(mcpChoice(mcpClient("chatgpt_mcp")!)).toBe("ChatGPT (your subscription, via Codex)");
  });
});
