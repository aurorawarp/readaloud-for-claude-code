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

You need two things, then the plugin:

| Needed | Why |
|---|---|
| [Claude Code](https://docs.claude.com/en/docs/claude-code/setup), logged in | Read Aloud speaks its replies; the summary uses your own login |
| [Node.js](https://nodejs.org) **24 or newer** | runs the voice and the hooks |

Nothing else: the voice model downloads itself, and the sound plays through your system's own audio (Windows, macOS and Linux are built in). [FFmpeg](https://ffmpeg.org) is used only as a fallback if that ever fails.

The VS Code extension checks all of this when it starts and offers a one-click install for anything missing (or run **Read Aloud: Check setup**).

### 1. Prerequisites

**Windows** (PowerShell): `winget install OpenJS.NodeJS.LTS`

**Mac** (Terminal, with [Homebrew](https://brew.sh)): `brew install node`

**Linux:** Node.js 24+ from [nodejs.org](https://nodejs.org/en/download) (distro packages are often older).

Then **open a new terminal** (or restart VS Code) and check that `node -v` shows v24 or newer.

### 2. The plugin

In Claude Code:
```
/plugin install readaloud --marketplace aurorawarp/readaloud-for-claude-code
```

From a terminal (for example when using the VS Code chat panel, where `/plugin` isn't available):
```
claude plugin marketplace add aurorawarp/readaloud-for-claude-code
claude plugin install readaloud@readaloud
```

Then **open a new chat**: plugins load when a chat starts. Setup runs by itself in the background: it puts the runtime in `~/.claude/readaloud`, installs its packages and downloads the Kokoro voice model (about 326 MB) once, usually in a minute or two. Progress is in `~/.claude/readaloud/log.txt`.

**New chats start silent.** Click 🔇 in VS Code's status bar, or type `/readaloud on` in the chat, to hear it.

### 3. The VS Code extension (optional)

[**Install in VS Code**](https://vscode.dev/redirect?url=vscode:extension/aurorawarp.readaloud-vscode) (opens VS Code at the extension), or search **Readout** in the Extensions panel: *Readout: Smart Spoken Summaries for Claude Code*. It adds the 🔊 button for each chat tab, all settings, and the setup check.

### If you hear nothing

1. Is the chat on? New chats start silent: `/readaloud on`.
2. Run `node -v` in a new terminal. It must show v24 or newer.
3. Look at the end of `~/.claude/readaloud/log.txt`. It names what failed.
4. Still stuck? Open an issue with those three outputs.

### Without the plugin system

```
node install.mjs                      # adds the two hooks to ~/.claude/settings.json (backup first)
node install.mjs --model-from <dir>   # reuse a transformers.js cache that already has the model
```

**Uninstall:** `/plugin uninstall readaloud`, then `node ~/.claude/readaloud/install.mjs --uninstall` removes the runtime, the model, `/readaloud` and any hooks it added (nothing else).

## Privacy and cost

The reply text goes to Haiku through your own Claude Code login (`claude -p`), a fraction of a cent per reply. Speech is made and played on your machine. Sessions run headless (`claude -p`, the SDK) are never spoken.

## Resources

A background daemon keeps the voice model loaded: about 660 MB of RAM while idle, more while a reply is being spoken. It exits after 30 minutes with no VS Code window and no prompt.

Tested on Windows 11. Mac and Linux should work but are not tested yet; reports are welcome.
