# Readout: Smart Spoken Summaries for Claude Code

Hear Claude's replies. After every turn, a short summary in Claude's own voice is spoken by a local Kokoro voice. Tables, code and diagrams are pointed at, summarized or read out, as you choose.

This extension is the control panel: a 🔊 button in the status bar that turns the chat tab you are looking at on or off, and every setting in VS Code's Settings under **Read Aloud**. The speaking itself is done by the **Read Aloud plugin** for Claude Code, which you install first (below).

## Two parts: install the plugin first

| Part | What it does | Needed? |
|---|---|---|
| **Read Aloud plugin** for Claude Code (the engine) | Writes the summary, makes the voice, plays it | **Yes**: this extension doesn't speak without it |
| **This extension** (the control panel) | 🔊 button per chat tab, settings, setup check, and a watchdog that restarts the voice if it ever stops | Optional |

This extension updates itself. **The plugin does not**, so keep it current (see *Updating* below).

## Setup

**Windows** (PowerShell):
1. Node.js 24+: `winget install OpenJS.NodeJS.LTS` (skip if `node -v` shows v24 or newer), then reopen the terminal.
2. The plugin:
   ```
   claude plugin marketplace add aurorawarp/readaloud-for-claude-code
   claude plugin install readaloud@readaloud
   ```

**Mac** (Terminal):
1. Node.js 24+: `brew install node` (skip if `node -v` shows v24 or newer).
2. The plugin: the same two `claude plugin` commands as above.

**Linux:** Node.js 24+ from nodejs.org, then the same two commands.

**Then, on any system:**
3. Start a **new chat** in Claude Code. The first time, setup runs in the background for about a minute (it downloads the voice model once).
4. New chats start silent: click 🔇 in the status bar (or type `/readaloud on` in the chat) to turn that chat on, and send a message.

This extension checks all of this when VS Code starts and offers a one-click fix for anything missing (or run **Read Aloud: Check setup**).

## Updating

Turn on auto-update for the plugin once: in Claude Code run `/plugin` → **Marketplaces → readaloud → Enable auto-update**. Or update by hand:
```
claude plugin marketplace update readaloud
claude plugin update readaloud@readaloud
```
then start a new chat.

![The Read Aloud button in the VS Code status bar: on (speaker icon) and off (muted icon) for the chat tab in view, with its tooltip](https://raw.githubusercontent.com/aurorawarp/readaloud-for-claude-code/main/docs/ra-toggle-2.png)

## What you can set

- **Mode:** compact (a short summary, the default), minimal (two or three sentences) or word for word.
- **Blocks:** point at tables, code and diagrams, summarize them, or read them out.
- **Voice, speed and volume**, the pause between sentences and silence trimming.
- **New chats start:** off (the default; click 🔇 to turn a chat on) or on.
- **Quick start:** on (default) reads the answer's first sentences while the summary is written; off waits for the summary.
- **Speak updates while working:** off (default) or on, to hear Claude's in-between messages during long turns.
- **Stop on type:** typing in a chat stops that chat's speech.

Commands: *On or off for this chat*, *On or off everywhere*, *Stop speaking*, *Test voice*, *Replay last*, *Open log*, *Restart daemon*, *Settings*.

The icon follows the chat tab in view: 🔊 on, 🔇 off. Each chat has its own switch, so turning one off never touches another chat or window. Typing `/readaloud off` in a chat does the same; `/readaloud off all` turns it off everywhere, and a click on 🔇 turns it back on.

## Privacy

The voice runs on your PC. The reply text goes to Claude Haiku through your own Claude Code login, and nowhere else.

More: [github.com/aurorawarp/readaloud-for-claude-code](https://github.com/aurorawarp/readaloud-for-claude-code). Not an official Anthropic product.
