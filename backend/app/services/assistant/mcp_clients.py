"""The subscription programs that can connect over MCP (#201, #745).

One entry per choice in Settings ▸ AI assistant ▸ Which agent that works this
way: PsyNeuView signs in to nothing and keeps no API key; a program the user
has signed in with their own subscription launches ``psyneuview-mcp`` and uses
PsyNeuView's tools. Everything else (the routes and their checks, the tools,
the limits, the log, the approval rules) is the same code for every entry, so
the choices can't drift apart. What differs is here: the words, and which
connection token opens the door.

**Each choice has its own token.** Consent names one company. If both
programs shared a token, one set up earlier could read the open model after
the user had agreed only to the other. A token works only while its own
choice is the one made in Settings.

Standard library only: the MCP command imports this too.
``frontend/src/utils/mcpClients.ts`` holds the page's copy of the words, and
``mcpClients.test.ts`` fails when the two differ.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class McpClient:
    #: The stored ``agent.type``.
    agent_type: str
    #: What the user calls the assistant.
    name: str
    #: The programs that connect.
    programs: str
    #: Whose service receives the context, and whose terms apply.
    company: str
    #: What pays for it.
    subscription: str
    #: This choice's connection token: an account name in the Keychain.
    token_account: str

    @property
    def choice(self) -> str:
        """The wording of the choice under Which agent."""
        return f"{self.name} (your subscription, via {self.programs})"

    @property
    def destination(self) -> str:
        """Where messages go, in plain words: the company first."""
        return f"{self.company}, through {self.programs} on this machine, under your {self.subscription}"


#: ``claude_mcp`` and its token account keep the names they had before #745,
#: so settings and setups made then still work.
CLAUDE = McpClient("claude_mcp", "Claude", "Claude Desktop or Claude Code", "Anthropic", "Claude subscription", "mcp-connection-token")
CHATGPT = McpClient("chatgpt_mcp", "ChatGPT", "Codex", "OpenAI", "ChatGPT plan", "mcp-connection-token-chatgpt")

MCP_CLIENTS: dict[str, McpClient] = {c.agent_type: c for c in (CLAUDE, CHATGPT)}


def get(agent_type: object) -> McpClient | None:
    """The entry for ``agent_type``, or ``None`` when it isn't one of these."""
    return MCP_CLIENTS.get(agent_type) if isinstance(agent_type, str) else None
