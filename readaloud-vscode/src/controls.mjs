// The status-bar menu: turn Read Aloud on or off for this chat, this window or everywhere. Kept free
// of vscode so it can be tested. "This chat" is the chat last typed in among this window's folders
// (the daemon's /health lists chats with their folders); VS Code doesn't say which chat is in view.

const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const inFolder = (path, folder) => !!path && (norm(path) === norm(folder) || norm(path).startsWith(norm(folder) + '/'));

export function currentChat(chats = [], folders = []) {
  const mine = chats.filter((c) => folders.some((f) => inFolder(c.cwd, f)));
  return mine.sort((a, b) => (b.lastPromptAt ?? 0) - (a.lastPromptAt ?? 0))[0] ?? null;
}

const chatOff = (st, chat) => !!chat && Object.hasOwn(st.mutedSessions ?? {}, chat.session_id);
const windowOff = (st, folders) => folders.length > 0 && folders.every((f) => Object.keys(st.mutedFolders ?? {}).some((m) => inFolder(f, m)));

// the state.json fields to change, or null when there is nothing to change
export function applyChoice(choice, st, { chat = null, folders = [], now = new Date().toISOString() } = {}) {
  if (choice === 'everywhere') return { enabled: st.enabled === false };
  if (choice === 'chat') {
    if (!chat) return null;
    const m = { ...(st.mutedSessions ?? {}) };
    if (Object.hasOwn(m, chat.session_id)) delete m[chat.session_id]; else m[chat.session_id] = now;
    return { mutedSessions: m };
  }
  if (choice === 'window') {
    if (!folders.length) return null;
    const m = { ...(st.mutedFolders ?? {}) };
    if (windowOff(st, folders)) { for (const k of Object.keys(m)) if (folders.some((f) => inFolder(f, k))) delete m[k]; }
    else for (const f of folders) m[f] = now;
    return { mutedFolders: m };
  }
  return null;
}

export function menuItems(st, { chat = null, folders = [], folderNames = [] } = {}) {
  const word = (off) => (off ? 'Turn on' : 'Turn off');
  return [
    { choice: 'chat', label: `${word(chatOff(st, chat))} for this chat`, description: chat ? `"${chat.title || 'untitled'}"` : 'no chat in this window yet' },
    { choice: 'window', label: `${word(windowOff(st, folders))} for this window`, description: folderNames.join(', ') || 'no folder open' },
    { choice: 'everywhere', label: `${word(st.enabled === false)} everywhere`, description: 'every chat in every window' },
    { choice: 'stop', label: 'Stop speaking now', description: 'leaves everything on' },
  ];
}

// 🔇 when this window can't speak, 🔈 when only this chat is off, 🔊 otherwise
export function icon(st, { chat = null, folders = [] } = {}) {
  if (st.enabled === false || windowOff(st, folders)) return '🔇';
  return chatOff(st, chat) ? '🔈' : '🔊';
}
