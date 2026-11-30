// `/readaloud …`: the prompt hook applies it (it sees the raw prompt and the chat's session id),
// so the command file itself runs nothing. Returns the line to speak back.
import { readFileSync } from 'node:fs';

export const OPTIONS = 'on, off, on all, off all, stop, word, compact, minimal, uninstall';
const MUTE_KEEP_MS = 30 * 24 * 3600 * 1000; // a chat's "off" is forgotten after 30 days

// the arguments of a /readaloud prompt, or null for any other prompt
export function readaloudArgs(prompt) {
  const m = String(prompt ?? '').match(/^\s*\/readaloud(?:\s+([^\n]*))?\s*$/);
  return m ? (m[1] ?? '').trim().toLowerCase().replace(/\s+/g, ' ') : null;
}

// deps: store (get/update), post(path, body), wake() starts the daemon, uninstall(); sid '' means everywhere
export async function applyReadaloud(args, sid, { store, post, wake = async () => {}, uninstall, now = Date.now }) {
  const [arg, ...rest] = args.split(' ');
  const scope = rest.join(' ');
  if ((arg === 'on' || arg === 'off') && (!scope || scope === 'all')) {
    if (scope === 'all' || !sid) {
      store.update({ enabled: arg === 'on' });
      if (arg === 'off') await post('/stop');
      else await wake();
      return `Read Aloud is ${arg} everywhere.`;
    }
    const muted = Object.fromEntries(Object.entries(store.get().mutedSessions ?? {}).filter(([k, t]) => k !== sid && now() - Date.parse(t) < MUTE_KEEP_MS));
    if (arg === 'off') muted[sid] = new Date(now()).toISOString();
    store.update({ mutedSessions: muted });
    if (arg === 'off') { await post('/stop', { session_id: sid }); return 'Read Aloud is off for this chat.'; }
    if (store.get().enabled === false) return 'On for this chat, but Read Aloud is off everywhere. Type /readaloud on all to turn it back on.';
    await wake();
    return 'Read Aloud is on for this chat.';
  }
  if (['word', 'compact', 'minimal'].includes(arg) && !scope) { store.update({ mode: arg }); return `Mode ${arg}.`; }
  if (arg === 'stop' && !scope) { await post('/stop'); return ''; }
  if (arg === 'uninstall' && !scope) {
    if (!uninstall) return 'Type /readaloud uninstall in a Claude Code chat to remove Read Aloud.'; // the terminal toggle
    await uninstall(); return '';
  }
  return `Unknown option ${args || '(none)'}. The options are ${OPTIONS}.`;
}

// the ~/.claude/commands/readaloud.md text
export const commandFile = () => readFileSync(new URL('../templates/readaloud-command.md', import.meta.url), 'utf8');
