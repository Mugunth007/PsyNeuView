# Trying the experimental AI assistant

This page is for developers testing release candidates. It covers what the
assistant does, how to turn it on, how to connect Claude or ChatGPT, how to report a
problem, and how to turn it off again.

!!! warning "Not yet security-reviewed"
    The AI assistant is **experimental**. Its outside security review hasn't
    happened yet. While it is on:

    - a language model reads what you let it read: the open model, and files
      in the folders you pick;
    - what it reads is sent to that model's service.

    Use it only with models and folders you're comfortable sharing. Leave it
    off on a computer that holds data you mustn't send anywhere.

## What it does

The assistant lets a language model look at the open model and propose
changes. Each proposal appears in the **Assistant** tab, where you accept it
or reject it. Examples are a parameter edit, a new node, or a file written in
a folder you allowed.

The assistant never runs anything on its own:

- PsyNeuView records any Python the assistant writes as **unreviewed**.
- An unreviewed file isn't opened, run or exported until you have read and
  approved that exact text.

While the assistant is on, model runs are held to its limits: memory, processor time, and how many processes a run can start.

**Sandboxing.** A run that may reach a file the assistant wrote takes the safe path, from the moment the file is written until you review it. A run reaches such a file when its model:

- is that file;
- sits beside it;
- imports it;
- names its path.

On the safe path, the run goes to a fresh process, started ahead and used only once, in which the operating system confines what the model can read and write. Such a run can't reuse a model already built, so opening or running a model you haven't changed since takes noticeably longer. A model you've just changed takes about as long either way, since it is built afresh on both paths.

Measured on 2026-12-07 on an Apple M4 Max (macOS 26.7), opening `stroop_reference_basic.py` through `POST /api/model/load` with the assistant on (median of 10, after a warm-up, alternating the two settings):

| | Fast path | Every run sandboxed |
|---|---|---|
| Unchanged since the last open | 0.03 s (reused) | 1.1 s (0.7 to 1.8 s) |
| Changed before each open | 0.8 s | 0.8 s |

Timings vary with the machine and with what else it is doing. A sandboxed open that finds no ready worker waits for one to start, which is the spread in the first row.

Every other run keeps its usual speed. If you'd rather have every run sandboxed, tick "Sandbox every model run while the assistant is on (stricter)" in Settings ▸ AI assistant.

!!! note "Safety note"
    With the assistant on, a model that doesn't touch a file the assistant
    wrote runs without the full sandbox, as models always have. Two things
    stop it changing PsyNeuView's own safety code (gap B11, #560):

    - **On macOS**, such a run can't write PsyNeuView's own code, PsyNeuLink,
      Python's packages or the review record. Everything else it may do as
      before.
    - **Everywhere**, PsyNeuView checks its safety code against the
      fingerprints it shipped with, when it starts and before every model
      run. If any of it has changed, model runs and turning the assistant on
      are refused until it is restored and PsyNeuView restarted.

    On Linux and Windows the first isn't available, so such a run could
    still change the code; the second would catch it. **For the strongest
    protection while testing**, tick **Sandbox every model run while the
    assistant is on (stricter)** in Settings ▸ AI assistant. Opening or
    running a model you haven't changed then takes noticeably longer (see
    above).

## Turning it on

1. Open **Settings ▸ Developer**.
2. Under **AI assistant (experimental)**, tick **AI assistant (experimental,
   not yet security-reviewed)**.
3. Read the warning, then press **Turn on**. **Cancel** leaves it off.
4. **Restart PsyNeuView.** Quit the Mac app and open it again, or restart the
   server you started. The assistant isn't loaded until then, and Settings
   says so.

After the restart, PsyNeuView has an **Assistant** tab beside the others, and
an **AI assistant** section in Settings. You connect a model there.

The assistant itself starts **off**. Turning it on in **Settings ▸ AI
assistant** asks once more, and shows what is shared and with whom.

## Connecting a model

In **Settings ▸ AI assistant ▸ Which agent**, choose one of these.

### With your Claude subscription (Claude Code or Claude Desktop)

Choose **Claude (your subscription, via Claude Desktop or Claude Code)**.

- PsyNeuView doesn't call Claude itself here. Claude Code or Claude Desktop,
  signed in with your subscription, connects to PsyNeuView and uses its
  assistant tools.
- Your subscription pays for the use, and PsyNeuView keeps no API key.

Steps:

1. Turn on **Use an AI assistant**.
2. Copy the setup for the program you use:
   - **Claude Code:** Settings shows a `claude mcp add psyneuview …` line.
     Run it once in Terminal. Then `claude mcp list` should show
     `psyneuview … ✓ Connected`.
   - **Claude Desktop:** in Claude Desktop, open **Settings ▸ Developer ▸
     Edit Config**. Add the `"psyneuview"` entry from PsyNeuView's Settings,
     then restart Claude Desktop.
3. Talk to Claude in Claude Code or Claude Desktop. Its changes arrive in
   PsyNeuView's Assistant tab as proposals.

The setup contains a **connection token**. Copy it from Settings rather than
typing it. **Make a new token** in Settings disconnects every client set up with
the old one.

The full details, with the rules to give Claude Code, are in
[Your subscription over MCP](mcp.md).

### With your ChatGPT subscription (Codex)

Choose **ChatGPT (your subscription, via Codex)**. It works the same way: Codex,
signed in with your ChatGPT account, connects to PsyNeuView. Your plan pays for
the use, and what it reads goes to OpenAI.

1. Sign in to Codex with ChatGPT, not with an API key (`codex login`).
2. Turn on **Use an AI assistant**.
3. Run the `codex mcp add psyneuview …` line from Settings once in Terminal, or
   add the other text it shows to `~/.codex/config.toml` and restart the app.
4. Talk to it in Codex: in Terminal, or in the ChatGPT desktop app. Its changes
   arrive in PsyNeuView's Assistant tab as proposals.

This hasn't been tried with a real ChatGPT account yet.
[What to check the first time](mcp.md#trying-chatgpt-for-the-first-time), and
[the settings to keep in Codex](mcp.md#settings-for-codex), are on the details
page.

!!! warning "Don't let either one control PsyNeuView's window"
    Some programs can use your screen or browser (Computer Use). A click they
    make on **Accept** counts as yours. Don't allow them to use PsyNeuView, or
    the browser that shows it.

### With an Anthropic API key

1. Choose **Anthropic (Claude), with your API key**.
2. Paste your key, which PsyNeuView keeps in the macOS login Keychain, never
   in a file.
3. Press **Test connection**, then pick a model from the list.

PsyNeuView then calls Anthropic's service itself. Use is billed to that key.

### With another model

**An OpenAI-compatible server** works with a local model, such as Ollama on
this computer, or with a remote one over `https`.

For **OpenAI itself with an API key**, give `https://api.openai.com/v1` as the
server address, save the key, choose a model, and press **Test connection**. An
API key is billed by use, separately from a ChatGPT plan.

## Reporting a problem

Please report anything that looks wrong, and especially anything that
surprises you about what the assistant could read, write or run.

1. Gather the diagnostics bundle:
   - **In the Mac app:** **Help ▸ Report a Problem…**. It gathers versions,
     settings, and what happened, and sends or saves them.
   - **In a browser:** **Settings ▸ About ▸ Download diagnostics**.

   The bundle holds no model contents. It does say whether the assistant is
   on and which kind of agent is chosen; it never includes your API key or
   connection token.
2. Open an issue on the PsyNeuView repository, attach the bundle, and say
   what you asked the assistant and what it did. Mention **#179** in the
   issue.

## Turning it off

1. Open **Settings ▸ Developer**.
2. Untick **AI assistant (experimental, not yet security-reviewed)**.

This takes effect at once:

- the Assistant tab and the AI assistant section go away;
- the assistant can't be reached;
- Claude Code, Claude Desktop or Codex can no longer connect.

The next time PsyNeuView starts, the assistant isn't loaded at all.

The assistant's own "on" is cleared too. If you turn the feature on again
later, nothing is sent until you turn the assistant on again in Settings ▸ AI
assistant, with its confirmation.

Files the assistant wrote that you never approved stay blocked while it is
off. To review them, turn the assistant on again.

If you set up Claude Code, you can remove PsyNeuView from it with
`claude mcp remove psyneuview --scope user`, and from Codex with
`codex mcp remove psyneuview`.
