// The Read Aloud daemon: one warm process that owns Kokoro, the player and the Haiku children.
// createCore() is the policy (sessions, suppress, modes, retries, idle exit) with every side
// effect injected, so it is unit-tested with fakes; main() wires it to HTTP, the lock file,
// state.json, Kokoro and ffplay.
import { appendFileSync, writeFileSync, mkdirSync, watch, unlinkSync, existsSync, readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isShortReply, speakable, splitSentences, pointLine, findBlocks } from './lib/text.mjs';
import { buildSystemPrompt, spokenFromSummary, BLOCK_SUMMARY_PROMPT, blockSummaryInput, parseBlockSummaries } from './summarize.mjs';

export const SUPPRESS_MS = 60000;
export const IDLE_EXIT_MS = 30 * 60000;
export const MAX_CHILDREN = 3;
// The voice failed to load. While setup is replacing the packages that is expected, and a loaded
// module stays broken in this process, so the daemon exits and the next request starts a fresh one.
export const loadFailure = ({ setupRunning }) => (setupRunning ? 'exit' : 'report');
// the built-in output has no buffer of its own (ffplay had one), so pieces are handed over further
// ahead; a busy main thread then can't make the audio run dry between sentences
const AUDIO_IO_FEED_AHEAD_MS = 3000;
const MAX_CHATS = 50;
const UPDATE_SENTENCES = 2; // an in-between message is spoken this far, as written
const PENDING_NEW_MS = 30 * 60000; // a click in an empty new chat tab older than this is ignored // chats remembered for the menu and the window level
export const SLOW_NOTICE = 'Summary is slow.';
export const CHILD_IDLE_MS = 10 * 60000; // a waiting child with no /speak this long is killed
const TIMEOUTS = { slowNoticeMs: 8000, giveUpMs: 20000, blockWaitMs: 3000, bridgeRoomMs: 700, bridgePollMs: 30 };
export const BRIDGE_MAX = { compact: 8, minimal: 1 }; // answer sentences read while Haiku thinks (owner 2026-11-30)

// A request must carry the token in state.json; with no token there, nothing is accepted.
export const authorized = (header, token) => typeof token === 'string' && token.length > 0 && header === token;
// Resolves to `value` after ms; cancel() clears the timer so none is left pending.
const delay = (ms, value) => { let t; const p = new Promise((r) => { t = setTimeout(() => r(value), Math.max(0, ms)); }); p.cancel = () => clearTimeout(t); return p; };
const TIMEOUT = Symbol('timeout');
class NoTextFailure extends Error {}

const promptKey = (st) => (st.mode === 'minimal' ? 'minimal' : `compact/${st.blocks}`);
// Compact + readout needs the reply's block list in its system prompt, and word for word only
// calls Haiku for blocks, so neither can use a child started before the reply exists.
const preparable = (st) => st.mode === 'minimal' || (st.mode === 'compact' && st.blocks !== 'readout');

// Sentences -> Kokoro pieces of K sentences. A { text, solo } item (a bridge sentence) is always a
// piece of its own, so waiting for a partner never holds it back.
function groupPieces(sentences, k) {
  const sizes = k === '1then2' ? { first: 1, rest: 2 } : { first: Number(k) || 1, rest: Number(k) || 1 };
  return (async function* () {
    let buf = [], first = true;
    for await (const s of sentences) {
      if (s && typeof s === 'object') { if (buf.length) { yield buf.join(' '); buf = []; } yield s.text; first = false; continue; }
      buf.push(s);
      if (buf.length >= (first ? sizes.first : sizes.rest)) { yield buf.join(' '); buf = []; first = false; }
    }
    if (buf.length) yield buf.join(' ');
  })();
}

const overlap = (a, b) => {
  const w = (s) => new Set(s.toLowerCase().match(/[a-z0-9']+/g) ?? []);
  const A = w(a), B = w(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const x of A) if (B.has(x)) n++;
  return n / Math.min(A.size, B.size);
};

export function createCore({ getState, speaker, player, startChild, log = () => {}, now = () => Date.now(), apply = () => {}, onError = () => {}, timeouts = {}, audioAhead = () => ({ ms: 0, queued: 0 }), newChat = () => {} }) {
  const { slowNoticeMs, giveUpMs, blockWaitMs, bridgeRoomMs, bridgePollMs } = { ...TIMEOUTS, ...timeouts };
  const children = new Map(); // session -> { child, key, preparedAt }
  const suppress = new Map(); // session -> time
  const active = new Map(); // session -> the child answering the reply being spoken
  let speaking = null; // { sid, done }
  const queue = []; // replies waiting their turn in queue mode: { sid, cancelled, finished, release }
  let lastReply = null, lastTimings = null; // for /replay and /health
  let last = now();
  const touch = () => { last = now(); };

  // the child waiting for a session's next reply; the one answering the reply being spoken is left alone
  const killWaiting = (sid) => { const c = children.get(sid); if (c) { c.child.kill(); children.delete(sid); } };
  const killActive = (sid) => { const a = active.get(sid); if (a) { a.kill(); active.delete(sid); } };
  const killChild = (sid) => { killWaiting(sid); killActive(sid); };
  // each chat's folder and the start of its last message, for the window level and the menu
  const chatInfo = new Map(); // session -> { cwd, title, transcript, lastPromptAt }
  const updatesSeen = new Map(); // session -> in-between messages of this turn already handled
  const noteChat = (sid, { cwd, title, transcript } = {}, prompted = false) => {
    if (sid === undefined || (!cwd && !title && !transcript && !prompted)) return;
    const prev = chatInfo.get(sid) ?? {};
    chatInfo.delete(sid); // re-inserted last, so the oldest is first to go past MAX_CHATS
    chatInfo.set(sid, { cwd: cwd ?? prev.cwd, title: title ?? prev.title, transcript: transcript ?? prev.transcript, lastPromptAt: prompted ? now() : prev.lastPromptAt ?? 0 });
    while (chatInfo.size > MAX_CHATS) chatInfo.delete(chatInfo.keys().next().value);
  };
  const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const inFolder = (path, folder) => !!path && (norm(path) === norm(folder) || norm(path).startsWith(norm(folder) + '/'));
  // off for this chat (/readaloud off, the menu) or for its window's folder (the menu)
  const muted = (st, sid) => Object.hasOwn(st.mutedSessions ?? {}, sid)
    || Object.keys(st.mutedFolders ?? {}).some((f) => inFolder(chatInfo.get(sid)?.cwd, f));
  let claudeMissing = false; // reported once, until a child starts again
  const isMissing = (e) => /claude binary not found/.test(String(e?.message ?? e));
  const spawnChild = (sid, systemPrompt, key) => {
    const child = startChild({ systemPrompt, session: sid });
    claudeMissing = false;
    return { child, key };
  };
  const childFailed = (e) => {
    const msg = String(e?.message ?? e);
    if (isMissing(e)) { if (!claudeMissing) { claudeMissing = true; log(`haiku: ${msg}`); onError('claude-missing', msg); } return; }
    const kind = /auth|login|401|403|credential|unauthori/i.test(msg) ? 'login-expired' : 'haiku-failed';
    log(`haiku: ${msg}`);
    onError(kind, msg);
  };
  const prepare = (sid, st) => {
    killWaiting(sid);
    if (!st.enabled || muted(st, sid) || !preparable(st)) return;
    // the answering children count toward the cap, but only waiting ones are ever dropped for it
    while (children.size && children.size + active.size >= MAX_CHILDREN) killWaiting(children.keys().next().value);
    try { children.set(sid, { ...spawnChild(sid, buildSystemPrompt({ mode: st.mode, blocks: st.blocks }), promptKey(st)), preparedAt: now() }); } catch (e) { childFailed(e); }
  };

  // Lines from a child, with the "Summary is slow" notice at 8 s and a silent give-up at 20 s,
  // both counted from clock.t0 (shared with a retry, so the notice is said once per reply). One
  // next() stays pending across a timeout, so a line that arrives after the notice is not lost.
  async function* timedLines(child, sid, clock) {
    const it = child.lines()[Symbol.asyncIterator]();
    let any = false, pending = null;
    for (;;) {
      pending ??= it.next();
      const wait = any ? null : (clock.noticed ? giveUpMs : slowNoticeMs) - (now() - clock.t0);
      let r;
      if (wait === null) r = await pending;
      else { const d = delay(wait, TIMEOUT); r = await Promise.race([pending, d]); d.cancel(); }
      if (r === TIMEOUT) {
        if (!clock.noticed) { clock.noticed = true; yield { notice: SLOW_NOTICE }; continue; }
        log(`haiku: no text in ${giveUpMs / 1000} s, giving up (session ${sid})`);
        child.kill();
        return;
      }
      pending = null;
      if (r.done) return;
      any = true;
      yield r.value;
    }
  }

  // Sentences for compact / minimal, with one retry when the child fails before any Haiku text.
  // Only Haiku's own lines count as heard: minimal's closing line and the missing read-out blocks
  // come after the last line, so a failure before any text is caught before they are spoken.
  async function* summarySentences(sid, text, st, timing = {}) {
    const readout = st.mode === 'compact' && st.blocks === 'readout';
    const blockList = readout ? findBlocks(text) : [];
    const clock = { t0: now(), noticed: false };
    let heard = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      // a retry leaves alone the waiting child a prompt may have started for the next reply
      let entry = attempt === 0 ? children.get(sid) : null;
      if (attempt === 0) children.delete(sid);
      try {
        if (!entry || !entry.child.alive() || entry.key !== promptKey(st) || readout) {
          entry?.child.kill();
          entry = spawnChild(sid, buildSystemPrompt({ mode: st.mode, blocks: st.blocks, blockList }), promptKey(st));
        }
        entry.child.send(text);
      } catch (e) {
        entry?.child?.kill?.(); childFailed(e);
        // no Claude Code to summarize with: the reply is read word for word rather than dropped
        if (isMissing(e)) yield* wordSentences(sid, text, { ...st, blocks: 'point' });
        return;
      }
      const { child } = entry;
      active.set(sid, child);
      const retryLeft = attempt === 0;
      async function* lines() {
        for await (const l of timedLines(child, sid, clock)) {
          if (!(l && l.notice) && !heard) {
            heard = true;
            timing.firstTextAt ??= typeof child.firstTextAt === 'number' ? performance.timeOrigin + child.firstTextAt : now();
          }
          yield l;
        }
        if (child.error && !heard && retryLeft) throw new NoTextFailure();
      }
      try {
        for await (const s of spokenFromSummary(lines(), { mode: st.mode, blocks: st.blocks, blockList })) yield s;
      } catch (e) {
        if (!(e instanceof NoTextFailure)) throw e;
      } finally {
        // also runs when playback is stopped or replaced mid-reply: nothing keeps streaming
        if (active.get(sid) === child) { active.delete(sid); child.kill(); }
      }
      if (!child.error) return;
      childFailed(child.error);
      if (heard || !retryLeft) return; // never repeat what was already heard
      log(`haiku: retrying once with a fresh child (session ${sid})`);
    }
  }

  async function* wordSentences(sid, text, st) {
    const segs = speakable(text, { blocks: st.blocks });
    let summaries = null, child = null;
    if (st.blocks === 'summarize' && segs.some((s) => s.type === 'block')) {
      try {
        ({ child } = spawnChild(sid, BLOCK_SUMMARY_PROMPT, 'blocks'));
        active.set(sid, child);
        child.send(blockSummaryInput(segs));
        const c = child;
        summaries = (async () => { let all = ''; for await (const l of c.lines()) all += l + '\n'; return parseBlockSummaries(all); })().catch(() => null);
      } catch (e) { childFailed(e); summaries = null; } // every block falls back to its point marker
    }
    try {
      for (const s of segs) {
        if (s.type === 'text' || s.text) { yield* splitSentences(s.text); continue; }
        let got = null;
        if (summaries) { const d = delay(blockWaitMs, null); got = await Promise.race([summaries, d]); d.cancel(); }
        yield got?.get(s.index) ?? pointLine(s.block);
      }
    } finally {
      if (child) { if (active.get(sid) === child) active.delete(sid); child.kill(); }
    }
  }

  // The bridge (owner 2026-11-30): while Haiku is still thinking, the final answer's own sentences
  // are read one at a time (each a piece of its own), the next one only when the audio already due
  // is under bridgeRoomMs, and the summary takes over at the first sentence boundary after it is
  // ready. Summary sentences that repeat a bridged one are skipped. From the final answer, not an
  // early note like "Let me look at the file.", when the hook sent it.
  async function* bridge(final, sentences, max) {
    const answer = speakable(final, { blocks: 'point' }).filter((x) => x.type === 'text').flatMap((x) => splitSentences(x.text));
    const it = sentences[Symbol.asyncIterator]();
    const pending = it.next();
    let ready = null;
    pending.then((r) => { ready = r; }, () => { ready = { done: true }; });
    const room = () => { const x = audioAhead() ?? {}; return (x.ms ?? 0) < bridgeRoomMs && !x.queued; };
    const bridged = [];
    for (let i = 0; i < Math.min(max, answer.length); i++) {
      if (i > 0) {
        while (ready === null && !room()) { const d = delay(bridgePollMs); await d; }
        if (ready !== null) break;
      }
      bridged.push(answer[i]);
      yield { text: answer[i], solo: true };
    }
    try {
      for (let r = await pending; !r.done; r = await it.next()) {
        const t = r.value;
        if (t === SLOW_NOTICE ? bridged.length > 0 : bridged.some((x) => overlap(t, x) > 0.5)) continue;
        yield t;
      }
    } finally { await it.return?.(); }
  }

  // Speaks one reply now; t0 is when /speak arrived, at the hook's own time (if it sent one).
  async function speakNow(sid, text, final, st, t0, at) {
    apply(st);
    const timing = { firstTextAt: null, firstSentenceAt: null };
    let sentences;
    if (st.shortReplyAsIs !== false && isShortReply(text, st.shortReplyWords)) {
      killChild(sid);
      sentences = (function* () { for (const s of speakable(text, { blocks: 'point' })) yield* splitSentences(s.text); })();
    } else if (st.mode === 'word') {
      killChild(sid);
      sentences = wordSentences(sid, text, st);
    } else {
      sentences = summarySentences(sid, text, st, timing);
      if (st.leadIn) sentences = bridge(final || text, sentences, BRIDGE_MAX[st.mode] ?? BRIDGE_MAX.compact);
    }
    const src = sentences;
    sentences = (async function* () { for await (const s of src) { timing.firstSentenceAt ??= now(); yield s; } })();
    let firstWrite = null, gaps = 0; // gaps: pieces handed over after the audio before them had run out
    const me = { sid };
    me.done = speaker.speak(groupPieces(sentences, st.pieceSentences), { onPiece: (p) => { firstWrite ??= now(); if (p?.underrun) gaps++; } });
    speaking = me;
    const r = await me.done;
    if (speaking === me) speaking = null;
    const end = now();
    // each time is ms after the hook received the reply (after /speak when the hook sent no time)
    const from = Number.isFinite(at) ? at : t0;
    const rel = (x) => (x === null || x === undefined ? null : Math.round(x - from));
    const first = firstWrite === null ? null : firstWrite - t0;
    const pieces = r?.pieces?.length ?? 0;
    lastTimings = {
      firstPieceMs: first === null ? null : Math.round(first), pieces, at: new Date(end).toISOString(),
      hookAt: Number.isFinite(at) ? new Date(at).toISOString() : null,
      speakMs: rel(t0), haikuFirstTextMs: rel(timing.firstTextAt), firstSentenceMs: rel(timing.firstSentenceAt), firstWriteMs: rel(firstWrite), totalMs: rel(end),
    };
    const f = (x) => (x === null ? '-' : x);
    log(`spoke session ${sid}: mode=${st.mode} blocks=${st.blocks} pieces=${pieces} firstPieceMs=${f(lastTimings.firstPieceMs)} ` +
      `hook=${lastTimings.hookAt ?? '-'} speak=+${f(lastTimings.speakMs)} haikuFirstText=+${f(lastTimings.haikuFirstTextMs)} ` +
      `firstSentence=+${f(lastTimings.firstSentenceMs)} firstWrite=+${f(lastTimings.firstWriteMs)} total=+${f(lastTimings.totalMs)} gaps=${gaps}${r?.stopped ? ' (stopped)' : ''}`);
    return { firstPieceMs: first, pieces };
  }

  const core = {
    get children() { return children; },
    get lastTimings() { return lastTimings; },
    drain: () => speaking?.done ?? Promise.resolve(),
    // speaks the last reply again (Replay last in the extension); null when there is none
    replay: () => (lastReply ? core.speak({ ...lastReply, session_id: `${lastReply.session_id}#replay` }) : null),
    heartbeat: touch,
    idleExpired: () => now() - last > IDLE_EXIT_MS,
    expireChildren() {
      for (const [sid, c] of children) if (now() - c.preparedAt > CHILD_IDLE_MS) { log(`haiku: waiting child unused for 10 min, killed (session ${sid})`); killWaiting(sid); }
    },

    chats: () => [...chatInfo].map(([session_id, v]) => ({ session_id, ...v })).sort((a, b) => b.lastPromptAt - a.lastPromptAt),

    async prompt({ session_id: sid, isReadaloud = false, cwd, title, transcript, isNew = false } = {}) {
      touch();
      noteChat(sid, { cwd, title, transcript }, true);
      updatesSeen.delete(sid);
      let st = getState();
      // a new chat's first message: it starts as the "new chats start" setting says, flipped once when
      // the button was clicked in that window's empty new chat tab (pendingNewFlip)
      if (isNew) {
        const flip = Object.entries(st.pendingNewFlip ?? {}).find(([f, at]) => inFolder(cwd, f) && now() - Date.parse(at) < PENDING_NEW_MS);
        const off = (st.newChats !== 'on') !== !!flip;
        if (off || flip) { newChat(sid, { off, folder: flip?.[0] ?? null }); log(`new chat starts ${off ? 'off' : 'on'} (session ${sid})`); st = getState(); }
      }
      if (st.stopOnType !== false) {
        for (const q of queue) if (q.sid === sid) q.cancelled = true;
        if (speaking && speaking.sid === sid) { speaking = null; killActive(sid); await speaker.stop(); }
      }
      if (isReadaloud) suppress.set(sid, now());
      if (st.enabled && !muted(st, sid)) player?.prepare?.();
      prepare(sid, st);
    },

    // starts a session's Haiku child (and the spare player) without stopping anything
    prepareOnly({ session_id: sid } = {}) {
      touch();
      const st = getState();
      if (!st.enabled) return;
      player?.prepare?.();
      prepare(sid, st);
    },

    // with a session_id, stops only that session's speech, queued replies and children
    async stop({ session_id: sid, keepSay = false } = {}) {
      touch();
      if (sid !== undefined) {
        for (const q of queue) if (q.sid === sid) q.cancelled = true;
        killChild(sid);
        if (speaking && speaking.sid === sid) { speaking = null; await speaker.stop(); }
        return;
      }
      // a /readaloud line being said is kept whole: only the queue and the children go
      const keep = keepSay && speaking?.say;
      if (!keep) speaking = null;
      for (const q of queue) q.cancelled = true;
      for (const sid of new Set([...children.keys(), ...active.keys()])) killChild(sid);
      if (keep) return;
      await speaker.stop();
    },

    // state.json changed: turning off (everywhere, or for a chat) also silences what is playing now
    async settingsChanged(st) {
      // a /readaloud line saying it was turned off is not cut short by that same change
      if (!st.enabled) { if (speaking || queue.length || children.size || active.size) await core.stop({ keepSay: true }); return; }
      const busy = new Set([speaking?.sid, ...children.keys(), ...active.keys(), ...queue.map((q) => q.sid)].filter((x) => x !== undefined));
      for (const sid of busy) if (muted(st, sid)) await core.stop({ session_id: sid });
    },

    // An in-between message from the after-each-tool hook (setting "updates"): each new one is
    // spoken once, its first sentences as written, and never over a reply that is playing.
    async update({ session_id: sid, pieces = [], headless = false } = {}) {
      touch();
      const st = getState();
      if (!st.updates || headless || !st.enabled || muted(st, sid)) return { skipped: 'off' };
      const seen = updatesSeen.get(sid) ?? 0;
      const fresh = pieces.slice(seen);
      updatesSeen.set(sid, Math.max(seen, pieces.length));
      if (!fresh.length) return { skipped: 'nothing new' };
      if (speaking) return { skipped: 'busy' };
      const sentences = fresh.flatMap((p) => speakable(p, { blocks: 'point' }).filter((x) => x.type === 'text').flatMap((x) => splitSentences(x.text)).slice(0, UPDATE_SENTENCES));
      if (!sentences.length) return { skipped: 'nothing to say' };
      const me = { sid, update: true };
      me.done = speaker.speak(groupPieces((async function* () { yield* sentences; })(), st.pieceSentences));
      speaking = me;
      await me.done;
      if (speaking === me) speaking = null;
      log(`update spoken (session ${sid}): ${sentences.length} sentence(s)`);
      return { spoken: sentences.length };
    },

    // a short line from /readaloud, said even while Read Aloud is off (it confirms turning it off)
    async say({ text } = {}) {
      touch();
      const sentences = splitSentences(String(text ?? ''));
      if (!sentences.length) return { skipped: 'empty' };
      for (const q of queue) q.cancelled = true;
      if (speaking) { killActive(speaking.sid); speaking = null; await speaker.stop(); }
      const me = { sid: 'readaloud', say: true };
      me.done = speaker.speak(groupPieces((async function* () { yield* sentences; })(), getState().pieceSentences));
      speaking = me;
      await me.done;
      if (speaking === me) speaking = null;
      return { spoken: sentences.length };
    },

    async speak({ session_id: sid, text, final = null, headless = false, at = null, cwd, transcript } = {}) {
      touch();
      noteChat(sid, { cwd, transcript });
      const t0 = now();
      const st = getState();
      if (headless) { killChild(sid); log(`skipped: headless (session ${sid})`); return { skipped: 'headless' }; }
      if (!st.enabled) { killWaiting(sid); log(`dropped: disabled (session ${sid})`); return { skipped: 'disabled' }; }
      if (muted(st, sid)) { killWaiting(sid); log(`dropped: off for this chat (session ${sid})`); return { skipped: 'muted' }; }
      const sup = suppress.get(sid);
      if (sup !== undefined) {
        suppress.delete(sid);
        if (now() - sup <= SUPPRESS_MS) { killWaiting(sid); log(`dropped: /readaloud reply (session ${sid})`); return { skipped: 'suppressed' }; }
      }
      if (!String(text ?? '').trim()) { killWaiting(sid); return { skipped: 'empty' }; }
      lastReply = { session_id: sid, text, final };

      if (st.newReply === 'queue' && (speaking || queue.length)) {
        // waits behind the reply playing and every reply queued before it, one at a time
        const entry = { sid, cancelled: false };
        entry.finished = new Promise((r) => (entry.release = r));
        const before = queue.length ? queue.at(-1).finished : speaking.done;
        queue.push(entry);
        await before?.catch(() => {});
        queue.splice(queue.indexOf(entry), 1);
        if (entry.cancelled) { entry.release(); log(`dropped: queued reply cancelled (session ${sid})`); return { skipped: 'cancelled' }; }
        try { return await speakNow(sid, text, final, st, t0, at); } finally { entry.release(); }
      }
      if (speaking) { killActive(speaking.sid); speaking = null; await speaker.stop(); }
      return speakNow(sid, text, final, st, t0, at);
    },
  };
  return core;
}

// ---------- the real process ----------

// a chat's own Claude Code (the one bundled in the VS Code extension moves on every update):
// stored only while the stored path is unset or gone
export function rememberClaude(p, { store, exists = existsSync, log = () => {} }) {
  const stored = store.get().claudePath;
  if (!p || !/^claude(\.exe)?$/i.test(String(p).split(/[\\/]/).pop()) || !exists(p) || (stored && exists(stored))) return false;
  store.update({ claudePath: String(p).replace(/\\/g, '/') });
  log(`claude path: ${p}`);
  return true;
}

export async function readBody(req) {
  req.setEncoding('utf8'); // a character split across chunks stays whole
  let body = '';
  for await (const c of req) body += c;
  return body;
}

async function main() {
  const { paths, createStateStore, writeAtomic } = await import('./lib/state.mjs');
  const { takeLockOrStale, releaseLock } = await import('./lib/lock.mjs');
  const P = paths();
  mkdirSync(P.base, { recursive: true });
  const log = (m) => { try { appendFileSync(P.log, `${new Date().toISOString()} ${m}\n`); } catch {} };
  // does a daemon answer on the recorded port? (a lock whose owner never answers is stale)
  const probe = () => new Promise((res) => {
    try {
      const port = Number(readFileSync(P.port, 'utf8')), token = JSON.parse(readFileSync(P.state, 'utf8')).token;
      const q = request({ host: '127.0.0.1', port, path: '/health', method: 'POST', timeout: 1500, headers: { 'x-readaloud-token': token, 'content-length': 2 } }, (r) => { r.resume(); res(r.statusCode === 200); });
      q.on('error', () => res(false)); q.on('timeout', () => { q.destroy(); res(false); });
      q.end('{}');
    } catch { res(false); }
  });
  if (!(await takeLockOrStale(P.lock, { probe }))) process.exit(0); // another daemon is running or starting
  log(`daemon ${process.pid} holds the lock`);

  const store = createStateStore({ file: P.state, log });
  if (!store.get().token) store.update({ token: randomBytes(16).toString('hex') });
  // settings apply from the next sentence, not the next reply (M8, M15)
  let apply = () => {};
  let onSettings = () => {};
  try { watch(P.state, () => { store.reload(); apply(store.get()); onSettings(store.get()); }); } catch {}
  const errors = [];
  const onError = (kind, msg) => { errors.push({ kind, at: new Date().toISOString(), msg: String(msg).slice(0, 200) }); if (errors.length > 20) errors.shift(); };

  const { createPlayer, ffplaySink, workerAudioSink, pickSink } = await import('./player.mjs');
  // the built-in output needs nothing installed; ffplay is the fallback if it can't load here
  const audioIo = await import('@echogarden/audio-io').catch((e) => { log(`audio-io unavailable, using ffplay: ${e.message}`); return null; });
  const which = pickSink({ audioIo });
  log(`player: ${which}`);
  const player = createPlayer({ makeSink: () => (which === 'audio-io'
    ? workerAudioSink({ onError: (e) => { log(`player: ${e.message}`); if (!/stalled/.test(e.message)) onError('audio-failed', e.message); } }) // a stall reopens by itself
    : ffplaySink({ onError: (e) => { log(`player: ${e.message}`); if (e.code === 'ENOENT') onError('ffplay-missing', e.message); } })) });
  const { loadKokoro, createSpeaker } = await import('./speak.mjs');
  const { startChild } = await import('./summarize.mjs');
  const { resolveClaude } = await import('./lib/claude-path.mjs');

  let tts = null, loading = null, speaker = null;
  const modelDir = process.env.READALOUD_MODEL_DIR || `${P.base}/models`;
  const load = () => (loading ??= loadKokoro({ modelDir }).then((t) => { tts = t; speaker = createSpeaker({ tts, player, log }); if (which === 'audio-io') speaker.feedAheadMs = AUDIO_IO_FEED_AHEAD_MS; apply(store.get()); log(`kokoro loaded (throttling opt-out: ${t.throttlingOptOut})`); return t; })
    .catch((e) => {
      if (loadFailure({ setupRunning: existsSync(join(P.base, 'setup.lock')) }) === 'exit') {
        log('kokoro load failed while setup is running; exiting so the next request starts a fresh daemon');
        exit();
      }
      log(`kokoro load failed: ${e.message}`); onError('model-broken', e.message); loading = null; throw e;
    }));

  const lazySpeaker = {
    speak: async (pieces, o) => { await load(); return speaker.speak(pieces, o); },
    stop: async () => (speaker ? speaker.stop() : player.stop()),
  };
  apply = (st) => {
    player.pauseMs = st.pauseMs;
    if (speaker) Object.assign(speaker, { voice: st.voice, speed: st.speed, volume: (st.volume ?? 100) / 100, trim: st.trim, keepEndMs: st.keepEndMs });
  };
  const core = createCore({
    getState: () => store.reload(),
    speaker: lazySpeaker, player, log, apply: (st) => apply(st), onError,
    newChat: (sid, { off, folder }) => {
      const cur = store.reload(), fields = {};
      if (off) fields.mutedSessions = { ...(cur.mutedSessions ?? {}), [sid]: new Date().toISOString() };
      if (folder) { const p = { ...(cur.pendingNewFlip ?? {}) }; delete p[folder]; fields.pendingNewFlip = p; }
      store.update(fields);
    },
    audioAhead: () => ({ ms: player.bufferedMs(), queued: speaker?.queued ?? 0 }),
    startChild: ({ systemPrompt }) => {
      const st = store.get();
      const claudePath = resolveClaude({ stored: st.claudePath });
      if (!claudePath) throw new Error('claude binary not found');
      return startChild({ claudePath, systemPrompt });
    },
  });

  onSettings = (st) => core.settingsChanged(st).catch((e) => log(`settings: ${e.message}`));

  const server = createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!authorized(req.headers['x-readaloud-token'], store.get().token)) return send(403, { error: 'token' });
    const body = await readBody(req);
    let j = {};
    try { j = body ? JSON.parse(body) : {}; } catch { return send(400, { error: 'json' }); }
    const url = req.url.split('?')[0];
    try {
      if (url === '/health') { core.heartbeat(); return send(200, { ok: true, loaded: !!tts, pid: process.pid, lastTimings: core.lastTimings, lastErrors: errors, chats: core.chats(), voices: tts ? Object.keys(tts.voices) : [] }); }
      // a /readaloud prompt is answered once its new-chat state is written, so the hook's change lands after it
      if (url === '/prompt') { rememberClaude(j.claudeExec, { store, log }); if (j.isReadaloud) { await core.prompt(j); return send(200, { ok: true }); } send(200, { ok: true }); return core.prompt(j); }
      if (url === '/stop') { send(200, { ok: true }); return core.stop(j); }
      if (url === '/say') { send(200, { ok: true }); return core.say(j); }
      // /readaloud uninstall: exit once the line being said ends (at most 20 s: a cold start loads the voice first)
      if (url === '/quit') { send(200, { ok: true }); await new Promise((r) => setTimeout(r, 300)); await Promise.race([core.drain(), new Promise((r) => setTimeout(r, 20000))]); return exit(); }
      if (url === '/update') { send(200, { ok: true }); return core.update(j); }
      if (url === '/prepare') { send(200, { ok: true }); return core.prepareOnly(j); }
      if (url === '/speak') { send(200, { ok: true }); return core.speak(j); }
      if (url === '/replay') { const p = core.replay(); if (!p) return send(404, { error: 'nothing to replay' }); send(200, { ok: true }); return p; }
      if (url === '/test') { send(200, { ok: true }); return core.speak({ session_id: 'test', text: j.text || 'Read Aloud is working. This is the Heart voice at the speed you chose.' }); }
      send(404, { error: 'unknown' });
    } catch (e) { log(`request ${url}: ${e.stack || e.message}`); }
  });
  server.listen(0, '127.0.0.1', () => {
    writeFileSync(P.port, String(server.address().port));
    log(`daemon ${process.pid} listening on ${server.address().port}`);
    load().catch(() => {});
  });

  // close every player before leaving (at most 1 s), so no ffplay or open audio device outlives the daemon
  let exiting = false;
  const exit = async () => {
    if (exiting) return; exiting = true;
    try { unlinkSync(P.port); } catch {}
    releaseLock(P.lock);
    await Promise.race([player.close().catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
    process.exit(0);
  };
  setInterval(async () => { if (core.idleExpired()) { log('idle 30 min, exiting'); await player.close().catch(() => {}); exit(); } }, 60000).unref();
  setInterval(() => { core.expireChildren(); player.closeIdle().catch(() => {}); }, 30000).unref();
  process.on('SIGTERM', exit);
  process.on('SIGINT', exit);
  process.on('uncaughtException', (e) => log(`uncaught: ${e.stack || e.message}`));
  process.on('unhandledRejection', (e) => log(`unhandled: ${e?.stack || e}`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
