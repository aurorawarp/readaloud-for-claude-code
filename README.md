# Read Aloud for Claude Code

Hear Claude's replies. After every turn, a short summary in Claude's own voice is spoken by a local Kokoro text-to-speech model. It points you to tables, code and diagrams on screen instead of reading them out.

![How Read Aloud works: Claude Code hooks send each reply to a local daemon, which summarizes it with Claude Haiku, speaks it with the local Kokoro voice and plays it on your speakers](docs/architecture.png)

The voice runs on your PC. Only the reply text goes to Claude Haiku, through your own Claude Code login. More detail, including a timeline of one reply: [docs/architecture.html](docs/architecture.html).

Not an official Anthropic product.

## Modes

| Mode | What you hear |
|---|---|
| **Compact** (default) | Haiku summarizes in Claude's voice: the core point first, pointers to tables, code and diagrams, and any question Claude asked you. |
| **Minimal** | One or two sentences, then any question, then "The rest is in my reply." |
| **Word for word** | Everything Claude wrote in the turn, with markdown removed. |

A separate **Blocks** setting decides how code, tables and diagrams are spoken: *point* (just announce them), *summarize* (say what they show; the default) or *read out* (row by row, line by line). Short replies (under 40 words, no blocks) are read as they are.

Switch with `/readaloud on | off | stop | word | compact | minimal` (on and off apply to the chat you type them in; add `all` for every chat), the status-bar button (every chat), or **Read Aloud** in VS Code Settings (voice, speed, volume, pause between sentences, silence trim and more).

## Install

Needs [Node.js](https://nodejs.org) 24+, [FFmpeg](https://ffmpeg.org) (`ffplay` on PATH; on Windows `winget install Gyan.FFmpeg`) and Claude Code logged in.

**In Claude Code, one line:**

```
/plugin install readaloud --marketplace absimaldata/readaloud-for-claude-code
```

On older Claude Code: `/plugin marketplace add absimaldata/readaloud-for-claude-code`, then `/plugin install readaloud@readaloud`.

Setup then runs by itself in the background: it puts the runtime in `~/.claude/readaloud`, installs its packages and downloads the Kokoro voice model (about 326 MB) once. Replies are spoken from the first turn after it finishes, usually a minute or two. Progress is in `~/.claude/readaloud/log.txt`.

**The VS Code extension** (optional: the 🔊 button and every setting in VS Code) is *Read Aloud for Claude Code* on the VS Code Marketplace and Open VSX, or the `.vsix` on the Releases page.

**Without the plugin system:**

```
node install.mjs                      # adds the two hooks to ~/.claude/settings.json (backup first)
node install.mjs --model-from <dir>   # reuse a transformers.js cache that already has the model
```

**Uninstall:** `/plugin uninstall readaloud`, then `node ~/.claude/readaloud/install.mjs --uninstall` removes the runtime, the model, `/readaloud` and any hooks it added (nothing else).

## Privacy and cost

The reply text goes to Haiku through your own Claude Code login (`claude -p`), a fraction of a cent per reply. Speech is made and played on your machine. Sessions run headless (`claude -p`, the SDK) are never spoken.

## Resources

A background daemon keeps the voice model loaded: about 660 MB of RAM while idle, more while a reply is being spoken. It exits after 30 minutes with no VS Code window and no prompt.

Tested on Windows 11. Mac and Linux should work but are untested.
