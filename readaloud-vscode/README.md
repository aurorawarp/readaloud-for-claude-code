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

Nothing to install but Claude Code: the plugin downloads its own copy of Node.js and the voice model the first time it runs, and never touches your PATH. Works in VS Code, Cursor, Windsurf and VSCodium.

1. **What you need:** VS Code with the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), logged in.
2. **Install the plugin.** In VS Code's terminal (**Terminal → New Terminal**), run:
   ```
   claude plugin marketplace add aurorawarp/readaloud-for-claude-code
   claude plugin install readaloud@readaloud
   ```
   If `claude` is not found there, type `/plugins` in the Claude Code panel instead, add the marketplace `aurorawarp/readaloud-for-claude-code`, then install **readaloud**.
3. **Start a new chat** in the Claude Code panel. Setup runs by itself the first time, about a minute.
4. **Turn a chat on:** click 🔇 in the status bar or type `/readaloud on` in the chat. Send a message: you hear the reply.
5. **Control panel:** this extension. **Read Aloud: Check setup** tells you if anything is missing.
6. **Keep it updated and check it works:** Readout updates itself; for the plugin see [Updating](#updating). **Read Aloud: Show log** shows what happens, in plain words.

This extension checks all of this when VS Code starts and offers a fix for anything missing (or run **Read Aloud: Check setup**). To remove Read Aloud, type `/readaloud uninstall` in a chat.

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
