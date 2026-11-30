# Read Aloud for Claude Code

[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20Readout-0078d4?logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode) [![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/aurorawarp.readaloud-vscode?label=Marketplace)](https://marketplace.visualstudio.com/items?itemName=aurorawarp.readaloud-vscode) [![Latest release](https://img.shields.io/github/v/release/aurorawarp/readaloud-for-claude-code?label=release)](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest)

![Claude finishes. You hear it. Claude replies, a hook hands it over, Read Aloud cleans it up, summarizes it, starts speaking at once and voices it with Kokoro, and you hear it.](docs/ra-overview.png)

Hear Claude's replies. After every turn, a short summary in Claude's own voice is spoken by a local Kokoro text-to-speech model. It points you to tables, code and diagrams on screen instead of reading them out.

The voice runs on your PC. Only the reply text goes to Claude Haiku, through your own Claude Code login.

## How it works

![How Read Aloud works, step by step: 1 Claude replies, 2 a hook hands the reply over, then inside Read Aloud on your PC 3 clean up, 4 summarize with Claude Haiku over the internet (ready in 2 to 4 seconds), 5 quick start reads the answer's first sentences meanwhile (first words in about 0.3 seconds), 6 Kokoro makes the voice, and 7 you hear it.](docs/ra-pipeline-2.png)

More detail, including every part and what it does: [docs/architecture.html](docs/architecture.html).

Not an official Anthropic product.

## Modes

| Mode | What you hear |
|---|---|
| **Compact** (default) | Haiku summarizes in Claude's voice: the core point first, pointers to tables, code and diagrams, and any question Claude asked you. |
| **Minimal** | One or two sentences, then any question, then "The rest is in my reply." |
| **Word for word** | Everything Claude wrote in the turn, with markdown removed. |

A separate **Blocks** setting decides how code, tables and diagrams are spoken: *point* (just announce them), *summarize* (say what they show; the default) or *read out* (row by row, line by line). Short replies (under 40 words, no blocks) are read as they are.

**Quick start** (on by default): while Haiku writes the summary (2–4 s), the answer's own first sentences are read so speech starts at once; the summary then takes over without repeating them. Turn it off to hear only the summary.

**Speak updates while working** (off by default): during a long turn, Claude's in-between messages ("Let me check the file…") are read as they appear, the first two sentences of each, then the summary at the end.

**New chats start silent.** Every chat has its own on/off switch: click 🔇 in VS Code's status bar to turn **the chat tab you're looking at** on (or back off), or type `/readaloud on` in a chat (`off` turns it back). Set **New chats start** to *on* in Settings if you want every new chat to speak. Other chats and windows are never affected. `/readaloud off all` turns it off everywhere, and a click on 🔇 turns it back on. `/readaloud stop | word | compact | minimal` stop the speech or change the mode, and **Read Aloud** in VS Code Settings has the rest (voice, speed, volume, pause between sentences, silence trim and more).

![The Read Aloud button in the VS Code status bar: on (speaker icon) and off (muted icon) for the chat tab in view, with its tooltip](docs/ra-toggle-2.png)

## Install

### The two parts

| Part | What it does | Who needs it | How it updates |
|---|---|---|---|
| **1. The Read Aloud plugin** (the engine) | Listens to Claude Code, writes the summary, makes the voice and plays it. Adds `/readaloud`. | **Everyone**: terminal, VS Code, any editor | `claude plugin update readaloud@readaloud`, or turn on auto-update once (below) |
| **2. The VS Code extension** *Readout* (the control panel) | A 🔊 button for each chat tab, every setting in VS Code, and a setup check | **Optional**, VS Code users only | Automatically, from the VS Code Marketplace |

The extension does not speak by itself. It controls the plugin, so **install the plugin first** and keep it up to date.

You need [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) (logged in) and [Node.js](https://nodejs.org) **24 or newer**. Nothing else: the voice model downloads itself and the sound plays through your system's own audio.

### Windows

1. **Node.js** (skip if `node -v` already shows v24 or newer). In PowerShell:
   ```
   winget install OpenJS.NodeJS.LTS
   ```
   Then close and reopen the terminal.
2. **The plugin.** In PowerShell:
   ```
   claude plugin marketplace add aurorawarp/readaloud-for-claude-code
   claude plugin install readaloud@readaloud
   ```
3. **Start a new chat** in Claude Code. The first time, setup runs by itself in the background (about a minute: it downloads the 326 MB voice model once).
4. **Turn the chat on.** New chats start silent: type `/readaloud on` in the chat (or click 🔇 in VS Code, see step 5). Send a message: you hear the reply.
5. **Optional, VS Code:** [Install Readout in VS Code](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode), or search **Readout** in the Extensions panel. Then reload VS Code.
6. **Keep the plugin updated:** see [Updating](#updating).

### Mac

1. **Node.js** (skip if `node -v` already shows v24 or newer). In Terminal, with [Homebrew](https://brew.sh):
   ```
   brew install node
   ```
2. **The plugin.** In Terminal:
   ```
   claude plugin marketplace add aurorawarp/readaloud-for-claude-code
   claude plugin install readaloud@readaloud
   ```
3. **Start a new chat** in Claude Code (`claude` in Terminal, or a new chat in VS Code). Setup runs by itself the first time, about a minute.
4. **Turn the chat on:** type `/readaloud on` in the chat, then send a message.
5. **Optional, VS Code:** [Install Readout in VS Code](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode), then reload VS Code.
6. **Keep the plugin updated:** see [Updating](#updating).

### Linux

1. **Node.js 24+** from [nodejs.org](https://nodejs.org/en/download) (distro packages are often older). Check with `node -v`.
2. **The plugin:**
   ```
   claude plugin marketplace add aurorawarp/readaloud-for-claude-code
   claude plugin install readaloud@readaloud
   ```
3. **Start a new chat**, type `/readaloud on`, send a message.
4. **Optional, VS Code:** [Install Readout in VS Code](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode).
5. **Keep the plugin updated:** see [Updating](#updating).

Inside Claude Code you can also install the plugin with one line: `/plugin install readaloud --marketplace aurorawarp/readaloud-for-claude-code` (not available in the VS Code chat panel; use the terminal commands there).

### Updating

The VS Code extension updates itself. **The plugin does not**, unless you turn that on. An old plugin with a new extension works, but misses fixes and settings.

- **Turn on auto-update once (recommended):** in Claude Code, run `/plugin`, open **Marketplaces → readaloud**, choose **Enable auto-update**.
- **Or update by hand** whenever a new version is out:
  ```
  claude plugin marketplace update readaloud
  claude plugin update readaloud@readaloud
  ```
  then start a new chat.
- **Check which plugin version you run:** `cat ~/.claude/readaloud/version` (Mac, Linux) or `type %USERPROFILE%\.claude\readaloud\version` (Windows).

### If you hear nothing

1. **Is the chat on?** New chats start silent: `/readaloud on`.
2. **Is the plugin current?** Check the version (above) against the [latest release](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest), and update if it's older.
3. **Is Node.js 24+?** `node -v` in a new terminal.
4. **Read the log:** the end of `~/.claude/readaloud/log.txt` names what failed. A line `player: audio-io` means the built-in audio is in use.
5. Still stuck? [Open an issue](https://github.com/aurorawarp/readaloud-for-claude-code/issues) with those outputs.

### Without the plugin system

```
node install.mjs                      # adds the hooks to ~/.claude/settings.json (backup first)
node install.mjs --model-from <dir>   # reuse a transformers.js cache that already has the model
```

**Uninstall:** `claude plugin uninstall readaloud@readaloud`, then `node ~/.claude/readaloud/install.mjs --uninstall` removes the engine, the voice model, `/readaloud` and any hooks it added (nothing else). Uninstall the VS Code extension from the Extensions panel.

## Privacy and cost

The reply text goes to Haiku through your own Claude Code login (`claude -p`), a fraction of a cent per reply. Speech is made and played on your machine. Sessions run headless (`claude -p`, the SDK) are never spoken.

## Resources

A background daemon keeps the voice model loaded: about 660 MB of RAM while idle, more while a reply is being spoken. It exits after 30 minutes with no VS Code window and no prompt.

Tested on Windows 11. Mac and Linux should work but are not tested yet; reports are welcome.
