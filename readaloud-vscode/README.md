# Readout: Smart Spoken Summaries for Claude Code

Hear Claude's replies. After every turn, a short summary in Claude's own voice is spoken by a local Kokoro voice. Tables, code and diagrams are pointed at, summarized or read out, as you choose.

This extension is the control panel: a 🔊 button in the status bar that turns the chat tab you are looking at on or off and every setting in VS Code's Settings under **Read Aloud**. The speaking itself is done by the Read Aloud plugin for Claude Code.

## Setup

1. Install [Node.js](https://nodejs.org) 24+ (Windows `winget install OpenJS.NodeJS.LTS`, Mac `brew install node`, Linux from nodejs.org). That's the only prerequisite besides Claude Code: the voice and the sound output are built in. This extension checks for it when it starts and offers a one-click install if it's missing.
2. In Claude Code, run:

   ```
   /plugin install readaloud --marketplace aurorawarp/readaloud-for-claude-code
   ```

   The voice model (about 326 MB) downloads once in the background.
3. Install this extension. The 🔊 button appears in the status bar.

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
