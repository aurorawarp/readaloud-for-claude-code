# Read Aloud for Claude Code

[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20Readout-0078d4?logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode) [![VS Code Marketplace](https://vsmarketplacebadges.dev/version/aurorawarp.readaloud-vscode.svg?label=Marketplace)](https://marketplace.visualstudio.com/items?itemName=aurorawarp.readaloud-vscode) [![Latest release](https://img.shields.io/github/v/release/aurorawarp/readaloud-for-claude-code?label=release)](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest)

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

All you need is Claude Code, logged in. The first time it runs, Read Aloud downloads its own Node.js (checked against the nodejs.org checksum) and the voice model (326 MB) into `~/.claude/readaloud`, in the background, in about a minute. Your PATH is never touched.

Install the plugin once per computer; it then works in every Claude Code app there. In a terminal:

```
claude plugin marketplace add aurorawarp/readaloud-for-claude-code
claude plugin install readaloud@readaloud
```

*Readout*, the optional VS Code extension, adds a 🔊 button for each chat and every setting. It controls the plugin, so install the plugin first.

### Terminal (Windows, Mac, Linux)

1. **What you need:** Claude Code (native installer, npm, Homebrew or WinGet).
2. **Install the plugin:** the two commands above.
3. **Start a new chat:** run `claude`.
4. **Turn a chat on:** `/readaloud on` (new chats start silent).
5. **Control panel:** not needed; `/readaloud` does it all.
6. **Keep it updated:** see [Updating](#updating).

### VS Code (the Claude Code extension)

1. **What you need:** VS Code with the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code).
2. **Install the plugin:** the two commands above, in VS Code's terminal. If `claude` is not found, type `/plugins` in the Claude Code panel and add the marketplace `aurorawarp/readaloud-for-claude-code`.
3. **Start a new chat** in the Claude Code panel.
4. **Turn a chat on:** click 🔇 in the status bar, or `/readaloud on`.
5. **Control panel:** [install Readout](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode), then reload VS Code.
6. **Keep it updated:** Readout updates itself; for the plugin see [Updating](#updating).

### Cursor, Windsurf and VSCodium

1. **What you need:** the editor with its Claude Code extension.
2. **Install the plugin:** as for VS Code.
3. **Start a new chat** in the Claude Code panel.
4. **Turn a chat on:** 🔇 in the status bar, or `/readaloud on`.
5. **Control panel:** the `.vsix` from the [latest release](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest), via **Extensions → … → Install from VSIX**.
6. **Keep it updated:** see [Updating](#updating).

### JetBrains IDEs

1. **What you need:** Claude Code in a terminal, and the Claude Code plugin for your IDE.
2. **Install the plugin:** the two commands above, in the IDE's terminal.
3. **Start a new chat** with Claude Code in the IDE.
4. **Turn a chat on:** `/readaloud on`.
5. **Control panel:** not needed.
6. **Keep it updated:** see [Updating](#updating).

### Claude desktop app (Code tab)

1. **What you need:** the desktop app, with a local session in the Code tab (Windows, Mac).
2. **Install the plugin:** the two commands above, or **+ → Add plugins** with the marketplace `aurorawarp/readaloud-for-claude-code`.
3. **Start a new chat** (a local session).
4. **Turn a chat on:** `/readaloud on`.
5. **Control panel:** not needed.
6. **Keep it updated:** see [Updating](#updating).

### Not supported: Claude Code on the web

Claude Code on the web runs on a remote machine, with no local hooks and none of your speakers, so Read Aloud cannot run there.

### Updating

The plugin updates itself only if you turn that on once: `/plugin` → **Marketplaces → readaloud → Enable auto-update**. Or by hand, then start a new chat:

```
claude plugin marketplace update readaloud
claude plugin update readaloud@readaloud
```

Your version is in `~/.claude/readaloud/version`.

### If you hear nothing

1. Is the chat on? `/readaloud on`.
2. Is setup done? `~/.claude/readaloud/log.txt` ends with `setup: done`. `could not get Node.js (network)` means the download was blocked; it retries every 10 minutes. In VS Code, **Read Aloud: Check setup** names the problem.
3. Is the plugin current? Compare your version with the [latest release](https://github.com/aurorawarp/readaloud-for-claude-code/releases/latest).
4. Still stuck? [Open an issue](https://github.com/aurorawarp/readaloud-for-claude-code/issues) with the end of `log.txt`.

### Uninstall

`/readaloud uninstall` in a chat removes the plugin, `/readaloud` and `~/.claude/readaloud`. Remove Readout from the Extensions panel.

### For developers

Without the plugin system, on your own Node.js 24 or newer (also the way for systems with no Node.js download, such as 32-bit or Alpine Linux):

```
node install.mjs                      # hooks into ~/.claude/settings.json (backup first)
node install.mjs --model-from <dir>   # reuse a cached voice model
node install.mjs --uninstall
```

`node scripts/pin-node.mjs <version>` updates the pinned Node.js version and its checksums.

## Privacy and cost

The reply text goes to Haiku through your own Claude Code login (`claude -p`), a fraction of a cent per reply. Speech is made and played on your machine. Sessions run headless (`claude -p`, the SDK) are never spoken.

## Resources

A background daemon keeps the voice model loaded: about 660 MB of RAM while idle, more while a reply is being spoken. It exits after 30 minutes with no VS Code window and no prompt.

Tested on Windows 11 and macOS. Linux, the desktop app, JetBrains and the VS Code forks are not tested yet; reports are welcome.
