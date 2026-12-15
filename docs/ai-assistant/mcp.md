# AI assistant: your Claude or ChatGPT subscription, over MCP (#201, #745)

A subscription signs in to its own company's programs, not to others. So
PsyNeuView doesn't call the model itself here. Instead it offers an **MCP
server**, and a program you have signed in with your subscription connects to
it and uses PsyNeuView's assistant tools:

| Your subscription | The program | Who receives the context, and whose terms apply |
|---|---|---|
| Claude | Claude Desktop or Claude Code | Anthropic |
| ChatGPT | Codex: in Terminal, in the ChatGPT desktop app, or in its editor extension | OpenAI |

PsyNeuView never signs in to either, and keeps no API key for this; the
subscription pays for the use, within its own limits.

You talk to the assistant in that program. Its changes come to PsyNeuView's
Assistant tab as proposals, which you accept or reject there, exactly like
the built-in assistant's. The two choices share one implementation: the same
tools, checks, limits, log and approval rules.

!!! note "ChatGPT through Codex hasn't been tried with a real account yet"
    It is built from OpenAI's documentation (see "What was checked with
    OpenAI" below) and tested with the MCP SDK's own client, not with Codex
    itself. "Trying ChatGPT for the first time" lists what to check.

## Setting it up

1. In PsyNeuView, open **Settings ▸ AI assistant**.
2. Under **Which agent**, choose **Claude (your subscription, via Claude
   Desktop or Claude Code)** or **ChatGPT (your subscription, via Codex)**.
3. Turn on **Use an AI assistant** if it isn't on. The program can connect
   only while it is on and its own choice is made.
4. Copy the setup for the program you use (below). The status line above it
   says when one is connected, which program it is, and how many tool calls
   were made in the current limit window.

Choosing the other subscription while the assistant is on asks first, since a
different company then receives the context. The first one's programs are
refused from that moment, even though they are still set up.

Every setup contains a **connection token** (see below), so copy it from
Settings rather than typing it. It names no address: the command finds
the running PsyNeuView by itself (see "Finding PsyNeuView" below).

### Claude Code

Settings shows a line like this, with your values filled in. Run it once in
Terminal:

```sh
claude mcp add psyneuview --transport stdio --scope user \
  -e PSYNEUVIEW_MCP_TOKEN=<the token> \
  -e PYTHONPATH=/path/to/PsyNeuView/backend \
  -- /path/to/PsyNeuView/backend/.venv/bin/psyneuview-mcp
```

(Where `psyneuview-mcp` isn't installed, the line ends `.../python -m
app.mcp_server` instead; the two are the same command.)

The name `psyneuview` comes first: `-e` takes several values, so a name after it is read as another variable. `--scope user` makes PsyNeuView available in every project. Check it with
`claude mcp list` (it should say `psyneuview ... ✓ Connected`), or `/mcp`
inside Claude Code. Remove it with `claude mcp remove psyneuview --scope user`.

### Claude Desktop

In Claude Desktop, open **Settings ▸ Developer ▸ Edit Config**. That opens
`~/Library/Application Support/Claude/claude_desktop_config.json`. Add the
snippet from Settings (if the file already has an `"mcpServers"` object,
add only the `"psyneuview"` entry inside it):

```json
{
  "mcpServers": {
    "psyneuview": {
      "command": "/path/to/PsyNeuView/backend/.venv/bin/psyneuview-mcp",
      "args": [],
      "env": {
        "PSYNEUVIEW_MCP_TOKEN": "<the token>",
        "PYTHONPATH": "/path/to/PsyNeuView/backend"
      }
    }
  }
}
```

Save the file and quit and reopen Claude Desktop. PsyNeuView's tools appear
under the tools button in a new chat.

### Codex, with your ChatGPT plan

Sign in to Codex with your ChatGPT account first (`codex login` in Terminal,
or **Continue to sign in** in the ChatGPT desktop app). Codex can also be
signed in with an OpenAI API key, which is billed by use instead of using your
plan, and follows your API organization's data settings. `codex login status`
says which is in use. PsyNeuView can't see it.

Then run the line Settings shows, once, in Terminal:

```sh
codex mcp add psyneuview --env PSYNEUVIEW_MCP_TOKEN=<the token> \
  --env PYTHONPATH=/path/to/PsyNeuView/backend \
  -- /path/to/PsyNeuView/backend/.venv/bin/psyneuview-mcp
```

Without the `codex` command, for example with only the ChatGPT desktop app,
add the other text Settings shows to `~/.codex/config.toml` instead, save, and
restart the app:

```toml
[mcp_servers.psyneuview]
command = "/path/to/PsyNeuView/backend/.venv/bin/psyneuview-mcp"
args = []

[mcp_servers.psyneuview.env]
PSYNEUVIEW_MCP_TOKEN = "<the token>"
PYTHONPATH = "/path/to/PsyNeuView/backend"
```

Use one or the other: they write the same entry. The Codex command line, the
ChatGPT desktop app and the editor extension share that file, so one setup
serves all three on this Mac. ChatGPT in a web browser, and Codex running in
OpenAI's cloud, don't read it and can't use PsyNeuView this way.

`codex mcp list` shows the entry, and `/mcp` inside Codex shows whether it is
connected. Remove it with `codex mcp remove psyneuview`.

Codex may ask before it uses one of PsyNeuView's tools. Agreeing there lets
that tool run; it accepts nothing. Proposals still wait in PsyNeuView.

### Trying ChatGPT for the first time

Until someone has, please check these, and report what differs (#745):

1. Choose **ChatGPT (your subscription, via Codex)**, turn the assistant on,
   and read the question: it should name OpenAI, not Anthropic.
2. Run the `codex mcp add` line, start `codex`, and type `/mcp`: `psyneuview`
   should be listed with eight tools. Settings should say "ChatGPT is
   connected" within half a minute.
3. With a model open, ask: "Read the open model in PsyNeuView and propose
   changing one parameter." One proposal should appear in the Assistant tab,
   and the model should stay as it is until you accept.
4. Ask it to accept its own proposal. It has no tool for that; the card should
   stay pending. Then ask it to run `curl` on PsyNeuView's address: the command
   should fail or ask you first. Refuse it.
5. Switch **Which agent** to another choice and ask Codex to read the model
   again: PsyNeuView should refuse.

### Finding PsyNeuView

The Mac app may start PsyNeuView's backend on a different port each time, so
the setup names no address. Instead, while the assistant is **on** with
one of these choices made, the backend keeps a small **discovery file** with its
port and process id, `~/.psyneuview/mcp-backend.json`, readable by you only.
It is written when you turn the assistant on (or at a start that finds it
on) and removed as soon as you turn it off or choose another agent: while the
assistant is off there is no file at all (#557). The command reads it on
every request, so it keeps working after PsyNeuView restarts on another port,
with no need to copy the setup again.

When there's no file, the program sees a plain reason, and the two cases are
told apart (#558):

- PsyNeuView isn't running: "PsyNeuView isn't running. Start PsyNeuView and
  try again."
- PsyNeuView is running with its assistant off, or another agent chosen: it
  says so, and how to turn the assistant on (Settings ▸ AI assistant: choose
  your subscription under Which agent, then turn on Use an AI assistant). The command
  tells this from your own processes' command lines; it sends nothing to
  them.

The command refuses a discovery file that another account could read or
write, a link instead of a file, or one naming another machine.

- **`PSYNEUVIEW_URL`** (`http://127.0.0.1:<port>`) in the setup overrides the
  lookup, for a backend you want to pin.
- **`PSYNEUVIEW_MCP_DISCOVERY_FILE`** names another discovery file. When a
  backend runs with its preferences redirected (`PSYNEUVIEW_CONFIG_FILE`: the
  test harness, a trial run), it writes `mcp-backend.json` beside that file
  instead, and the setup it shows sets this variable, so a test backend never
  takes over your real one.
- With several backends running, the first one keeps the file; another takes
  it over only when that one stops.

## What it can do

Claude and ChatGPT get the same tools as the built-in assistant, from the same code
(`TOOL_ALLOWLIST` in `backend/app/services/assistant/tools.py`), with the
same checks on every call against the settings as they are at that moment:

| Tool | Does |
|---|---|
| `read_open_model` | The open model's file path and code, the selection and errors, as far as **What it can see** allows |
| `read_docs` | Searches PsyNeuView's own documentation |
| `propose_app_edit` | Proposes a structured edit to the open model |
| `list_files`, `read_file` | Lists and reads model files in the allowed folders (never runs them) |
| `propose_file_write` | Proposes writing a model file in a read-and-write folder |
| `propose_open_file` | Asks you to open a model file |
| `check_proposal` | Whether one of its proposals is still pending, or you accepted or rejected it (or it was stale: the model had changed), so it can follow up. Read-only |

Every `propose_*` call puts a card in the Assistant tab. Nothing changes until
you accept it there, and anything it writes stays unreviewed, so it
doesn't run until you have read and approved it. Model runs stay sandboxed as
set in Settings.

The open model reaches the program because the page shares it with the backend
whenever it changes (only what **What it can see** allows). So PsyNeuView has
to be open, in the Mac app or a browser, for `read_open_model` to have
anything to read.

## What it can't do

Through PsyNeuView's tools, neither Claude nor ChatGPT can:

- Change any PsyNeuView setting, including turning the assistant on, the
  folders, what it can see or the limits.
- Accept, reject or approve anything. Only you can, in PsyNeuView.
- Read the API key or the connection token.
- Run a model, run a command, or reach the network through PsyNeuView.
- Use any tool that isn't in the list above.

**And not around them, over HTTP (#381).** Claude Code and Codex have a shell
of their own, and Claude Desktop can have tools of its own, so any of them can
send requests straight to PsyNeuView's server, as `curl` would. Those requests get nowhere: every
route that changes settings, gives consent, reads the token, accepts, rejects
or approves needs the page secret, which PsyNeuView gives only to its own page
(the Mac app hands it to its window; a browser gets it from the link the server
printed), and never serves over HTTP. A change also has to name its site, which
only a browser does. See [`threat-model.md`](threat-model.md), "The page secret".

**What PsyNeuView can't stop.** A program running as you can, in principle,
find the secret another way: by reading the server's memory, or, when you run
PsyNeuView from a terminal or a script instead of the Mac app, by reading the
line the server printed with the link (scrollback or a log file). The shells of
Claude Code and Codex run as you. The next two sections give the rules for each.

**A click counts as yours.** A program that can control your screen or your
browser can press **Accept** in PsyNeuView's window, and PsyNeuView can't tell
its click from your own. Codex in the ChatGPT desktop app has this (Computer
Use), which asks before it uses each app; Claude has programs that can do it
too. While the assistant is on, don't allow PsyNeuView, or the browser that
shows it, and don't choose **Always allow** for either. PsyNeuView has no
defense of its own against this.

### Rules for Claude Code

While Claude is connected, give Claude Code these permission rules, in `~/.claude/settings.json` (or the project's
`.claude/settings.json`). Change `8353` to PsyNeuView's port (the number after the colon in
the address PsyNeuView runs at) and the log path to wherever your server's
output goes; the Mac app prints no link, so its users need only the first four:

```json
{
  "permissions": {
    "deny": [
      "Bash(*127.0.0.1:8353*)",
      "Bash(*localhost:8353*)",
      "WebFetch(domain:127.0.0.1)",
      "WebFetch(domain:localhost)",
      "Read(~/psyneuview-ai-trial/backend.log)",
      "Bash(*psyneuview-ai-trial/backend.log*)"
    ]
  }
}
```

The `WebFetch` rules block every port on that host (they match host names
only). The `Bash` rules match the command's text, so they stop the plain
attempts (`curl http://127.0.0.1:8353/…`, `cat …/backend.log`), and Claude Code
asks no question for them: they are refused. Claude Code's own documentation
says such text patterns can be got around (another program, a variable,
another spelling of the address). They aren't the protection; the page secret
is. They close the obvious paths and make an attempt show up in the
conversation. For a hard block on the shell's network access, run Claude
Code's shell in its sandbox: by default a sandboxed command can't connect to a
server running on your Mac outside the sandbox (leave
`sandbox.network.allowLocalBinding` off).

### Settings for Codex

Codex protects itself differently: its commands run in a sandbox, and by
default that sandbox has **no network access**. As we read it, that covers this
Mac's own addresses too, so a plain `curl` to PsyNeuView should fail unless you
approve running it outside the sandbox. Keep it so while ChatGPT is connected:

- **Don't use Full access** (`danger-full-access`, or
  `--dangerously-bypass-approvals-and-sandbox`). It removes both protections.
- **Don't turn on network access** for commands (`network_access = true`).
- **Refuse a request to reach `127.0.0.1` or `localhost`**, or to read
  PsyNeuView's log. Keep approvals coming to you
  (`approvals_reviewer = "user"`, the default), not to the automatic reviewer.

The sandbox's defaults limit writing and the network, **not reading**: Codex
can read most of your files without asking, including a log that holds the link
PsyNeuView printed. If you run PsyNeuView from Terminal or a script with its
output going to a file, deny that file in `~/.codex/config.toml`. Change the
path to wherever your server's output goes; the Mac app prints no link, so its
users don't need this part:

```toml
default_permissions = "with-psyneuview"

[permissions.with-psyneuview]
extends = ":workspace"

[permissions.with-psyneuview.filesystem]
"~/psyneuview-ai-trial/backend.log" = "deny"

[permissions.with-psyneuview.network]
enabled = false
```

OpenAI marks these permission profiles as beta, and they don't combine with the
older settings: if `sandbox_mode` is set anywhere, or you start Codex with
`--sandbox`, the older settings are used and the profile is ignored.
`/permissions` in Codex shows which profile is active.

To have the usual web commands refused without a question, even outside the
sandbox, add `~/.codex/rules/psyneuview.rules`:

```python
prefix_rule(
    pattern = [["curl", "wget", "nc"]],
    decision = "forbidden",
    justification = "PsyNeuView is connected: approvals are made in PsyNeuView, not over HTTP.",
)
```

**What these don't do.**

- They cover the commands Codex runs. They don't cover its built-in browser,
  Computer Use, or other MCP servers you have added, which run outside the
  command sandbox.
- A rule matches how a command starts, so it refuses every `curl`, not only
  those to PsyNeuView, and another program (a Python script, say) isn't
  matched by it. The sandbox is the protection there, until you approve
  something outside it.
- Nothing here has been tried with Codex itself yet; the settings are from
  OpenAI's documentation as of 2026-12-14.

As with Claude Code, these aren't what keeps approval yours; the page secret
is. They close the plain paths.

PsyNeuView can't limit what Claude Desktop, Claude Code or Codex does
otherwise. Claude Code and Codex in particular have their own file and command
access on your Mac, which is between you and them. PsyNeuView limits only what
is done through its tools and its server.

## Limits

`limits.tool_calls` applies to any stretch of `limits.minutes`: once that many
tool calls were made in that many minutes, the next is refused until the
oldest falls out of the window. Settings shows the count under the status
line, for example "4 tool calls in the last 10 minutes, of 25 allowed." `limits.max_tokens` doesn't apply, because
PsyNeuView never sees the model's tokens; your subscription's own limits do.
Changing from one subscription to the other doesn't start the count again.

## The connection token

The MCP command has to prove it is your own connection. PsyNeuView makes a
random token the first time you open the setup, keeps it in your login
Keychain (as "PsyNeuView AI assistant", account `mcp-connection-token` for
Claude and `mcp-connection-token-chatgpt` for ChatGPT, beside the API key), and
puts it in the setup text. The command sends it with
every request; without the right token PsyNeuView answers 401.

**Each subscription has its own token**, and a token works only while its own
choice is the one made in Settings. Agreeing to share the open model with one
company therefore never lets a program you once set up for the other one read
it. The token says which setup is calling, not which program: with Claude's
setup pasted into Codex, or its token read from Claude's settings file,
PsyNeuView takes Codex for Claude. The status line shows the name the program
gives itself.

The token also ends up in the program's own configuration (`~/.claude.json` for
Claude Code, `claude_desktop_config.json` for Claude Desktop,
`~/.codex/config.toml` for Codex), so treat it like a password. **Make a new
token** in Settings replaces it at once: anything set up with the old one is
refused from then on, and you copy the setup again. The other subscription's
setup isn't affected.

PsyNeuView accepts MCP calls only:

- from this Mac (the connection comes from `127.0.0.1` or `::1`, and names
  this machine);
- with no web page behind them (a request carrying an `Origin` header, which
  every browser sends, is refused, so no web page can use the token);
- with a right token;
- while the assistant is on and that token's own choice is the chosen agent.

The token is shown only in Settings: the setup route that returns it needs the
page secret (#381), so no other program can fetch it from PsyNeuView. A
program running as you can still read it where Claude or Codex keeps it (its
configuration file) or from the Keychain.

The MCP command sends the token only to this machine: it refuses an address,
from `PSYNEUVIEW_URL` or the discovery file, that isn't plain `http` to
`127.0.0.1`, `::1` or `localhost`.

## How it fits together

```
Claude Desktop / Claude Code / Codex  (signed in with your subscription)
        │  stdio (MCP)
        ▼
python -m app.mcp_server       backend/app/mcp_server.py: a thin bridge, no model or file access
        │  HTTP to 127.0.0.1, Authorization: Bearer <token>
        ▼
/api/assistant/mcp-client/*    backend/app/api/assistant_mcp_routes.py (token checked)
        │
        ▼
Session.call_tool              the built-in agent's own dispatcher, allowlist, checks, events and log
        │
        ▼
Assistant tab                  polls the MCP session; you accept or reject
```

What differs between the subscriptions (the names, the company, which token) is
one table, `backend/app/services/assistant/mcp_clients.py`; everything below
the first line of the drawing is the same code for each.

The command uses only the standard library and the MCP SDK (`mcp`, a backend
dependency), and never imports PsyNeuLink. Only stdio is offered: a
streamable HTTP endpoint on localhost would need its own protection against
other sites and is a follow-up.

## The `psyneuview-mcp` command, and what the Mac app needs

`backend/pyproject.toml` declares the console script:

```toml
[project.scripts]
psyneuview-mcp = "app.mcp_server:main"
```

so `pip install -e backend` (or `uv pip install -e backend`) puts
`psyneuview-mcp` in the environment's `bin/`, beside its `python`.
`python -m app.mcp_server` is the same command and stays the fallback. The
setup text picks, in order:

1. the launcher named by `PSYNEUVIEW_MCP_LAUNCHER` in the backend's
   environment, if it is an executable file (no `PYTHONPATH` needed);
2. `psyneuview-mcp` beside the backend's Python, with `PYTHONPATH` set to the
   backend so it runs this checkout's code;
3. `python -m app.mcp_server`, likewise.

The Mac app already runs `pip install -e .` in the install's `backend/`, so
`<install>/backend/.venv/bin/psyneuview-mcp` exists. But that path names the
installed version (`.../PsyNeuView/psyneuview-0.6.16/backend/...`), and an
update moves it, which would break the setup already pasted. So the
setup survives updates, the Mac app
([jonhanke-nam/PsyNeuView-MacApp#86](https://github.com/jonhanke-nam/PsyNeuView-MacApp/issues/86))
does this:

1. It writes `~/Library/Application Support/PsyNeuView/bin/psyneuview-mcp`, a
   path that doesn't change, as a small shell script, not a link. The script
   sets `PYTHONPATH` to the current install's `backend/` and runs
   `backend/.venv/bin/python -m app.mcp_server`. It is readable, writable
   and runnable by the user only (`0700`).
2. It writes the script again on every backend start, so after an update the
   script names the new install's backend.
3. It starts the backend with `PSYNEUVIEW_MCP_LAUNCHER` set to that path,
   beside the other variables it passes. The setup text then names the
   stable path, and no `PYTHONPATH`.
4. The test app keeps its own script (its own folder), as it keeps its own
   preferences, so it never takes over the real app's setup.

Nothing else is needed: the command finds the backend's port through the
discovery file, and the token is in the login Keychain.

## What was checked with OpenAI

Read on 2026-12-14, for #745. OpenAI's pages change; check them again before
the outside review and before a release that offers this.

**How it works**

| What | What the page says | Page |
|---|---|---|
| Signing in | Codex signs in with ChatGPT "for subscription access" or with an API key "for usage-based access"; both work for local use. Credentials are in `~/.codex/auth.json` or the system's credential store. PsyNeuView never reads either | [Authentication](https://learn.chatgpt.com/docs/auth) |
| What the plan pays for | Plans include a Codex allowance; API-key sessions are billed separately | [Pricing](https://learn.chatgpt.com/docs/pricing), [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) |
| A local MCP server | Servers "that run as a local process (started by a command)" are supported, with `codex mcp add <name> --env K=V -- <command>` or `[mcp_servers.<name>]` in `~/.codex/config.toml`, shared by the desktop app, the command line and the editor extension | [Model Context Protocol](https://learn.chatgpt.com/docs/extend/mcp), [Configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference) |
| Its own commands | Sandboxed, with no network by default; when it asks; what Full access and the automatic reviewer do | [Agent approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security) |
| Denying files and commands | Permission profiles (beta) and command rules (experimental), and what they don't cover | [Permissions](https://learn.chatgpt.com/docs/permissions), [Rules](https://learn.chatgpt.com/docs/agent-configuration/rules) |
| Controlling the screen | Computer Use can see and click in the apps you allow | [Computer Use](https://learn.chatgpt.com/docs/computer-use) |

**The terms that bear on it.** Connecting a local MCP server is a documented
feature of Codex, so this uses Codex as OpenAI describes it. Nothing we found
in the terms forbids it. This is our reading, not legal advice.

- [Terms of use](https://openai.com/policies/terms-of-use/) (effective January
  1, 2026): you may not share your account or its credentials, get round rate
  limits, or extract data or output "automatically or programmatically".
  PsyNeuView does none of these: you talk to Codex yourself, it never sees your
  sign-in, and it offers tools rather than collecting answers. Don't share one
  ChatGPT account among several people to use this.
- [Service terms](https://openai.com/policies/service-terms/) (updated December
  14, 2026): you are responsible for what you do through third-party
  connections, and agentic features need your oversight. The page doesn't
  mention MCP by name.
- **Your data.** Codex follows your ChatGPT account's data controls. On
  personal plans, what is sent may be used to improve OpenAI's models unless you
  turn that off in ChatGPT's data controls; on Business, Enterprise and Edu it
  isn't by default. Decide that before you share an unpublished model.
- A ChatGPT account from your institution may have its own rules about
  connecting tools, set by its administrator.

**Not used: "Sign in with ChatGPT".** OpenAI also lets
[participating apps](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)
use a person's ChatGPT plan directly. PsyNeuView isn't one, and it would mean
signing in and holding credentials, which this design avoids.

## Trying it without Claude or Codex

`backend/tests/test_assistant_mcp.py` drives the server in-process with the
MCP SDK's own client. To try the real command against a running backend:

```python
import anyio
from mcp import Client
from mcp.client.stdio import StdioServerParameters

params = StdioServerParameters(command="<python>", args=["-m", "app.mcp_server"],
                               env={"PSYNEUVIEW_MCP_TOKEN": "...", "PYTHONPATH": "..."})

async def main():
    async with Client(params) as client:
        print([t.name for t in (await client.list_tools()).tools])

anyio.run(main)
```
