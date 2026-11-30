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

// VS Code shortens long tab titles with "…", so a shortened label matches the title it starts
const sameTitle = (title, want) => { const t = (title ?? '').trim(); return want.endsWith('…') ? t.startsWith(want.slice(0, -1).trimEnd()) : t === want; };
const byTitle = (chats, want) => chats.find((c) => sameTitle(c.aiTitle, want)) ?? null;
// a chat Claude hasn't titled yet (a new one) in this window, the newest if there are several
const newestUntitled = (chats, folders) => chats
  .filter((c) => !c.aiTitle && folders.some((f) => inFolder(c.cwd, f)))
  .sort((a, b) => (b.lastPromptAt ?? 0) - (a.lastPromptAt ?? 0))[0] ?? null;

// The chat in view, and what to remember about the last chat tab seen. A tab whose label matches a
// chat's title is that chat. Any other non-editor tab is a chat Claude hasn't titled yet: the
// newest untitled chat in this window, or none when nothing has been sent in it yet. A code file
// keeps the last chat tab seen. An older titled chat is never picked for a tab that isn't it.
export function chatInView(chats = [], { label = null, isEditor = false, last = null, folders = [], loaded = true } = {}) {
  const want = String(label ?? '').trim();
  if (want && byTitle(chats, want)) return { chat: byTitle(chats, want), last: { label: want }, untitled: false };
  // until the chat list has loaded, an unmatched tab is unknown, not a new chat
  if (!loaded) return { chat: null, last, untitled: false, loading: true };
  if (want && !isEditor) return { chat: newestUntitled(chats, folders), last: { untitled: true }, untitled: true };
  if (last?.label) return { chat: byTitle(chats, last.label), last, untitled: false };
  if (last?.untitled) return { chat: newestUntitled(chats, folders), last, untitled: true };
  return { chat: null, last: null, untitled: false };
}

const pendingHere = (st, folders) => folders.length > 0 && Object.keys(st.pendingNewFlip ?? {}).some((p) => folders.some((f) => inFolder(f, p)));
// an empty new chat tab starts as the "new chats start" setting says, flipped by a click there
const isOff = (st, chat, { untitled = false, folders = [] } = {}) => st.enabled === false
  || (chat ? Object.hasOwn(st.mutedSessions ?? {}, chat.session_id) : untitled && (st.newChats !== 'on') !== pendingHere(st, folders));

// The state.json fields to change, or null when there is nothing to switch. In a new chat with
// nothing sent yet the click marks "the next new chat in this window starts the other way"
// (pendingNewFlip); the daemon applies it to that chat's first message.
export function toggleChat(st, chat, now = new Date().toISOString(), { untitled = false, folders = [] } = {}) {
  if (st.enabled === false) return { enabled: true }; // off everywhere (/readaloud off all): a click undoes it
  if (chat) {
    const m = { ...(st.mutedSessions ?? {}) };
    if (Object.hasOwn(m, chat.session_id)) delete m[chat.session_id]; else m[chat.session_id] = now;
    return { mutedSessions: m };
  }
  if (!untitled || !folders.length) return null;
  const p = { ...(st.pendingNewFlip ?? {}) };
  if (pendingHere(st, folders)) { for (const k of Object.keys(p)) if (folders.some((f) => inFolder(f, k))) delete p[k]; }
  else for (const f of folders) p[f] = now;
  return { pendingNewFlip: p };
}

export const icon = (st, chat, ctx = {}) => (isOff(st, chat, ctx) ? '🔇' : '🔊');
