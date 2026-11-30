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

**New chats start silent.** Every chat has its own on/off switch: click 🔇 in VS Code's status bar to turn **the chat tab you're looking at** on (or back off), or type `/readaloud on` in a chat (`off` turns it back). Set **New chats start** to *on* in Settings if you want every new chat to speak. Other chats and windows are never affected. `/readaloud off all` turns it off everywhere, and `/readaloud on all` or a click on 🔇 turns it back on. `/readaloud stop | word | compact | minimal` stop the speech or change the mode, and **Read Aloud** in VS Code Settings has the rest (voice, speed, volume, pause between sentences, silence trim and more).

![The Read Aloud button in the VS Code status bar: on (speaker icon) and off (muted icon) for the chat tab in view, with its tooltip](docs/ra-toggle-2.png)

## Install

### The two parts

| Part | What it does | Who needs it | How it updates |
|---|---|---|---|
| **1. The Read Aloud plugin** (the engine) | Listens to Claude Code, writes the summary, makes the voice and plays it. Adds `/readaloud`. | **Everyone** | `claude plugin update readaloud@readaloud`, or turn on auto-update once ([Updating](#updating)) |
| **2. The VS Code extension** *Readout* (the control panel) | A 🔊 button for each chat tab, every setting in VS Code, and a setup check | **Optional**, VS Code and its forks only | Automatically, from the Marketplace |

The extension does not speak by itself. It controls the plugin, so **install the plugin first**.

All you need is Claude Code, logged in. Nothing else to install: the first time it runs, Read Aloud downloads its own copy of Node.js (about 30 to 50 MB, checked against the checksum nodejs.org publishes) and the voice model (326 MB) into `~/.claude/readaloud`. Your PATH and any Node.js you have are never touched. The sound plays through your system's own audio.

Pick the section for how you use Claude Code. A plugin installed once works in all of them on the same computer.

### Terminal (Windows, Mac, Linux)

Claude Code installed with the native installer, npm, Homebrew or WinGet, run as `claude` in a terminal.

1. **What you need:** [Claude Code](https://docs.claude.com/en/docs/claude-code/setup), logged in.
2. **Install the plugin.** In a terminal (PowerShell on Windows):
   ```
   claude plugin marketplace add aurorawarp/readaloud-for-claude-code
   claude plugin install readaloud@readaloud
   ```
3. **Start a new chat** with `claude`. The first time, setup runs by itself in the background (about a minute); Claude is never slowed down.
4. **Turn a chat on:** new chats start silent, so type `/readaloud on`, then send a message. You hear the reply.
5. **Control panel:** none in the terminal; `/readaloud` does it all (see [Modes](#modes)).
6. **Keep it updated and check it works:** see [Updating](#updating) and [If you hear nothing](#if-you-hear-nothing).

### VS Code (the Claude Code extension)

The Claude Code extension brings its own copy of Claude Code, so nothing needs to be on your PATH.

1. **What you need:** VS Code with the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), logged in.
2. **Install the plugin.** In VS Code's terminal (**Terminal → New Terminal**), run the two commands from the [Terminal](#terminal-windows-mac-linux) section. If `claude` is not found there, type `/plugins` in the Claude Code panel instead, add the marketplace `aurorawarp/readaloud-for-claude-code`, then install **readaloud**.
3. **Start a new chat** in the Claude Code panel. Setup runs by itself the first time, about a minute.
4. **Turn a chat on:** click 🔇 in the status bar (needs Readout, step 5) or type `/readaloud on` in the chat. Send a message: you hear the reply.
5. **Control panel (optional):** [install Readout](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode) or search **Readout** in the Extensions panel, then reload VS Code. **Read Aloud: Check setup** tells you if anything is missing.
6. **Keep it updated and check it works:** Readout updates itself; for the plugin see [Updating](#updating). **Read Aloud: Show log** shows what happens, in plain words.

### Cursor, Windsurf and VSCodium

The same as VS Code, with that editor's own Claude Code extension.

1. **What you need:** the editor with the Claude Code extension, logged in.
2. **Install the plugin:** as in the [VS Code](#vs-code-the-claude-code-extension) section, step 2.
3. **Start a new chat** in the Claude Code panel. Setup runs by itself the first time.
4. **Turn a chat on:** 🔇 in the status bar (with Readout) or `/readaloud on`.
5. **Control panel (optional):** download `readaloud-vscode-<version>.vsix` from the [latest release](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest), then in the editor's Extensions panel use **… → Install from VSIX**.
6. **Keep it updated and check it works:** see [Updating](#updating) and [If you hear nothing](#if-you-hear-nothing). Not tested in these editors yet; reports are welcome.

### JetBrains IDEs

The Claude Code plugin for JetBrains runs the terminal `claude`.

1. **What you need:** Claude Code in a terminal (see [Terminal](#terminal-windows-mac-linux)) and the Claude Code plugin for your JetBrains IDE.
2. **Install the plugin:** the two commands from the [Terminal](#terminal-windows-mac-linux) section, in the IDE's terminal.
3. **Start a new chat** with Claude Code in the IDE. Setup runs by itself the first time.
4. **Turn a chat on:** `/readaloud on`, then send a message.
5. **Control panel:** none; `/readaloud` does it all.
6. **Keep it updated and check it works:** see [Updating](#updating) and [If you hear nothing](#if-you-hear-nothing). Not tested in JetBrains yet; reports are welcome.

### Claude desktop app (Code tab)

Local sessions in the desktop app's Code tab, on Windows and Mac.

1. **What you need:** the Claude desktop app, logged in, with a local session in the Code tab.
2. **Install the plugin:** if you already installed it from a terminal, it is there. Otherwise use **+ → Add plugins**, add the marketplace `aurorawarp/readaloud-for-claude-code` and install **readaloud**.
3. **Start a new chat** (a local session). Setup runs by itself the first time.
4. **Turn a chat on:** `/readaloud on`, then send a message.
5. **Control panel:** none; `/readaloud` does it all.
6. **Keep it updated and check it works:** see [Updating](#updating) and [If you hear nothing](#if-you-hear-nothing). Not tested in the desktop app yet; reports are welcome.

### Not supported: Claude Code on the web

Claude Code on the web runs on a remote machine, with no local hooks and none of your speakers, so Read Aloud cannot run there.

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
2. **Is setup done?** The first run takes about a minute; the end of `~/.claude/readaloud/log.txt` then says `setup: done`. If it says `could not get Node.js (network)`, the download was blocked (offline, a proxy or a firewall), and it tries again every 10 minutes. In VS Code, **Read Aloud: Check setup** names the problem.
3. **Is the plugin current?** Check the version (above) against the [latest release](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest), and update if it is older.
4. **Read the log:** `~/.claude/readaloud/log.txt` names what failed. A line `player: audio-io` means the built-in audio is in use.
5. Still stuck? [Open an issue](https://github.com/aurorawarp/readaloud-for-claude-code/issues) with those outputs.

### Uninstall

Type `/readaloud uninstall` in a chat. It removes the plugin, `/readaloud`, and the `~/.claude/readaloud` folder (the engine, its Node.js and the voice model), and nothing else. Uninstall the VS Code extension from the Extensions panel.

### For developers

Without the plugin system, on your own [Node.js](https://nodejs.org) 24 or newer (also the way for systems with no Node.js download, such as 32-bit or Alpine Linux):

```
node install.mjs                      # adds the hooks to ~/.claude/settings.json (backup first)
node install.mjs --model-from <dir>   # reuse a transformers.js cache that already has the model
node install.mjs --uninstall          # removes it again
```

`node scripts/pin-node.mjs <version>` refreshes `bin/node-manifest.txt`: the Node.js version and checksums the plugin downloads.

## Privacy and cost

The reply text goes to Haiku through your own Claude Code login (`claude -p`), a fraction of a cent per reply. Speech is made and played on your machine. Sessions run headless (`claude -p`, the SDK) are never spoken.

## Resources

A background daemon keeps the voice model loaded: about 660 MB of RAM while idle, more while a reply is being spoken. It exits after 30 minutes with no VS Code window and no prompt.

Tested on Windows 11 and macOS. Linux, the desktop app, JetBrains and the VS Code forks are not tested yet; reports are welcome.
