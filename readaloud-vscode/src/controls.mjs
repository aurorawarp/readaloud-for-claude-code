// The status-bar toggle: on or off for the chat tab in view. Kept free of vscode so it can be tested.
// Claude Code writes each chat's tab title to its log as an "ai-title" line, so the active tab's
// label finds its chat. When the tab isn't a chat, the chat last typed in among this window's
// folders is used.

const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const inFolder = (path, folder) => !!path && (norm(path) === norm(folder) || norm(path).startsWith(norm(folder) + '/'));

export function currentChat(chats = [], folders = []) {
  const mine = chats.filter((c) => folders.some((f) => inFolder(c.cwd, f)));
  return mine.sort((a, b) => (b.lastPromptAt ?? 0) - (a.lastPromptAt ?? 0))[0] ?? null;
}

// the newest tab title in a chat log (or the tail of one)
export function titleFromTranscript(text) {
  let title = null;
  for (const m of String(text).matchAll(/"type":"ai-title","aiTitle":("(?:[^"\\]|\\.)*")/g)) {
    try { title = JSON.parse(m[1]); } catch {}
  }
  return title;
}

export function chatForTab(chats = [], label, folders = []) {
  const want = String(label ?? '').trim();
  return (want && chats.find((c) => (c.aiTitle ?? '').trim() === want)) || currentChat(chats, folders);
}

const isOff = (st, chat) => st.enabled === false || (!!chat && Object.hasOwn(st.mutedSessions ?? {}, chat.session_id));

// the state.json fields to change, or null when there is no chat to switch
export function toggleChat(st, chat, now = new Date().toISOString()) {
  if (st.enabled === false) return { enabled: true }; // off everywhere (/readaloud off all): a click undoes it
  if (!chat) return null;
  const m = { ...(st.mutedSessions ?? {}) };
  if (Object.hasOwn(m, chat.session_id)) delete m[chat.session_id]; else m[chat.session_id] = now;
  return { mutedSessions: m };
}

export const icon = (st, chat) => (isOff(st, chat) ? '🔇' : '🔊');
