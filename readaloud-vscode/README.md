# Read Aloud for Claude Code

Hear Claude's replies. After every turn, a short summary in Claude's own voice is spoken by a local Kokoro voice. Tables, code and diagrams are pointed at, summarized or read out, as you choose.

This extension is the control panel: a 🔊 menu in the status bar (on or off for this chat, this window or everywhere) and every setting in VS Code's Settings under **Read Aloud**. The speaking itself is done by the Read Aloud plugin for Claude Code.

## Setup

1. Install [Node.js](https://nodejs.org) 24+ and [FFmpeg](https://ffmpeg.org) (on Windows: `winget install Gyan.FFmpeg`).
2. In Claude Code, run:

   ```
   /plugin install readaloud --marketplace absimaldata/readaloud-for-claude-code
   ```

   The voice model (about 326 MB) downloads once in the background.
3. Install this extension. The 🔊 button appears in the status bar.

## What you can set

- **Mode:** compact (a short summary, the default), minimal (two or three sentences) or word for word.
- **Blocks:** point at tables, code and diagrams, summarize them, or read them out.
- **Voice, speed and volume**, the pause between sentences and silence trimming.
- **Stop on type:** typing in a chat stops that chat's speech.

Commands: *On or off: this chat, this window or everywhere*, *On or off everywhere*, *Stop speaking*, *Test voice*, *Replay last*, *Open log*, *Restart daemon*, *Settings*.

The icon shows this window: 🔊 on, 🔈 off for the chat you last typed in, 🔇 off for this window or everywhere. In a chat, `/readaloud off` turns off exactly that chat; `/readaloud off all` turns it off everywhere.

## Privacy

The voice runs on your PC. The reply text goes to Claude Haiku through your own Claude Code login, and nowhere else.

More: [github.com/absimaldata/readaloud-for-claude-code](https://github.com/absimaldata/readaloud-for-claude-code). Not an official Anthropic product.
