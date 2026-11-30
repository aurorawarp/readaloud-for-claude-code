# Read Aloud for Claude Code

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

**New chats start silent.** Every chat has its own on/off switch: click 🔇 in VS Code's status bar to turn **the chat tab you're looking at** on (or back off), or type `/readaloud on` in a chat (`off` turns it back). Set **New chats start** to *on* in Settings if you want every new chat to speak. Other chats and windows are never affected. `/readaloud off all` turns it off everywhere, and a click on 🔇 turns it back on. `/readaloud stop | word | compact | minimal` stop the speech or change the mode, and **Read Aloud** in VS Code Settings has the rest (voice, speed, volume, pause between sentences, silence trim and more).

![The Read Aloud button in the VS Code status bar: on (speaker icon) and off (muted icon) for the chat tab in view, with its tooltip](docs/ra-toggle-2.png)

## Install

Needs [Node.js](https://nodejs.org) 24+, [FFmpeg](https://ffmpeg.org) (`ffplay` on PATH; on Windows `winget install Gyan.FFmpeg`) and Claude Code logged in.

**In Claude Code, one line:**

```
/plugin install readaloud --marketplace aurorawarp/readaloud-for-claude-code
```

On older Claude Code: `/plugin marketplace add aurorawarp/readaloud-for-claude-code`, then `/plugin install readaloud@readaloud`.

**In the VS Code chat panel** (where `/plugin` isn't available), run this in a terminal instead:

```
claude plugin marketplace add aurorawarp/readaloud-for-claude-code
claude plugin install readaloud@readaloud
```

Then **open a new chat**: plugins load when a chat starts. Setup runs by itself in the background: it puts the runtime in `~/.claude/readaloud`, installs its packages and downloads the Kokoro voice model (about 326 MB) once. Replies are spoken from the first turn after it finishes, usually a minute or two. Progress is in `~/.claude/readaloud/log.txt`.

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
