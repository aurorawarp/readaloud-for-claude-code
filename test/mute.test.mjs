import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync as mkdtemp, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCore } from '../daemon.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

// ---- the daemon core ----

function children() {
  const made = [];
  const f = ({ session }) => {
    const c = { session, killed: false, send() {}, kill() { c.killed = true; }, alive: () => !c.killed };
    c.lines = async function* () { for (const l of ['One.', 'Two.', 'Three.']) { if (c.killed) return; await new Promise((r) => setTimeout(r, 40)); yield l; } };
    made.push(c);
    return c;
  };
  f.made = made;
  return f;
}

function slowSpeaker() {
  const sp = { replies: [], stops: 0 };
  sp.speak = async (pieces) => {
    const reply = { pieces: [] };
    sp.replies.push(reply);
    for await (const p of pieces) { reply.pieces.push(p); await new Promise((r) => setTimeout(r, 40)); }
    return { pieces: reply.pieces };
  };
  sp.stop = async () => { sp.stops++; };
  return sp;
}

function core(state = {}) {
  const st = { ...DEFAULTS, leadIn: false, ...state };
  const speaker = slowSpeaker(), startChild = children();
  const c = createCore({ getState: () => st, speaker, player: { prepare() {} }, startChild });
  return { c, st, speaker, startChild };
}

const TEXT = 'I changed the parser. All tests pass. Nothing else moved.';

test('mute: a session that is off is not spoken and gets no Haiku child; other sessions still speak', async () => {
  const { c, speaker, startChild } = core({ mutedSessions: { a: '2026-11-30T00:00:00Z' } });
  await c.prompt({ session_id: 'a' });
  assert.equal(startChild.made.length, 0, 'no child for an off session');
  const r = await c.speak({ session_id: 'a', text: TEXT });
  assert.equal(r.skipped, 'muted');
  assert.equal(speaker.replies.length, 0);
  await c.prompt({ session_id: 'b' });
  await c.speak({ session_id: 'b', text: TEXT });
  assert.equal(speaker.replies.length, 1, 'session b still speaks');
});

test('stop for one session stops only that session', async () => {
  const { c, speaker } = core();
  await c.prompt({ session_id: 'a' });
  const p = c.speak({ session_id: 'a', text: TEXT });
  await new Promise((r) => setTimeout(r, 60));
  await c.stop({ session_id: 'b' });
  assert.equal(speaker.stops, 0, 'stopping b leaves a playing');
  await c.stop({ session_id: 'a' });
  assert.equal(speaker.stops, 1, 'stopping a stops it');
  await p;
});

test('turning off (everywhere, or for the speaking session) stops the speech right away', async () => {
  const { c, st, speaker } = core();
  await c.prompt({ session_id: 'a' });
  let p = c.speak({ session_id: 'a', text: TEXT });
  await new Promise((r) => setTimeout(r, 60));
  st.mutedSessions = { b: 'x' };
  await c.settingsChanged(st);
  assert.equal(speaker.stops, 0, 'muting another session leaves this one playing');
  st.mutedSessions = { a: 'x' };
  await c.settingsChanged(st);
  assert.equal(speaker.stops, 1, 'muting the speaking session stops it');
  await p;

  st.mutedSessions = {};
  await c.prompt({ session_id: 'a' });
  p = c.speak({ session_id: 'a', text: TEXT });
  await new Promise((r) => setTimeout(r, 60));
  st.enabled = false;
  await c.settingsChanged(st);
  assert.equal(speaker.stops, 2, 'turning off everywhere stops it');
  await p;
  await c.settingsChanged(st);
  assert.equal(speaker.stops, 2, 'nothing playing: no extra stop');
});

// ---- /readaloud ----

const TOGGLE = fileURLToPath(new URL('../toggle.mjs', import.meta.url));

async function fakeDaemon(home, token) {
  const hits = [];
  const server = createServer((req, res) => {
    if (req.headers['x-readaloud-token'] !== token) { res.writeHead(403); return res.end(); }
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => { hits.push({ url: req.url, body: b ? JSON.parse(b) : {} }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(join(home, 'port'), String(server.address().port));
  return { hits, close: () => new Promise((r) => server.close(r)) };
}

function toggle(home, args, sid) {
  return new Promise((res) => {
    let out = '';
    const env = { ...process.env, READALOUD_HOME: home, READALOUD_NO_SPAWN: '1' };
    delete env.CLAUDE_CODE_SESSION_ID;
    if (sid) env.CLAUDE_CODE_SESSION_ID = sid;
    const p = spawn(process.execPath, [TOGGLE, ...args], { env });
    p.stdout.on('data', (d) => (out += d));
    p.on('exit', (code) => res({ code, out }));
  });
}

test('/readaloud off in a chat turns off only that chat and stops its speech; on turns it back; off all is everywhere', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ra-mute-'));
  const token = 'tok';
  writeFileSync(join(home, 'state.json'), JSON.stringify({ enabled: true, token, mutedSessions: { old: '2026-01-01T00:00:00Z' } }));
  const state = () => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'));
  const d = await fakeDaemon(home, token);
  try {
    let r = await toggle(home, ['off'], 's1');
    assert.equal(r.code, 0);
    assert.match(r.out, /this chat/);
    assert.ok(state().mutedSessions.s1, 'this chat is off');
    assert.equal(state().enabled, true, 'other chats untouched');
    assert.equal(state().mutedSessions.old, undefined, 'entries older than 30 days are dropped');
    assert.deepEqual(d.hits.find((h) => h.url === '/stop')?.body, { session_id: 's1' }, 'stops this chat only');

    r = await toggle(home, ['on'], 's1');
    assert.equal(state().mutedSessions.s1, undefined, 'back on');

    r = await toggle(home, ['off', 'all'], 's1');
    assert.match(r.out, /everywhere/);
    assert.equal(state().enabled, false);
    assert.deepEqual(d.hits.filter((h) => h.url === '/stop').at(-1).body, {}, 'stops everything');

    r = await toggle(home, ['on'], 's1');
    assert.match(r.out, /off everywhere/, 'a chat on while off everywhere says how to turn it all on');
    r = await toggle(home, ['on', 'all']);
    assert.equal(state().enabled, true);

    r = await toggle(home, ['off']);
    assert.equal(state().enabled, false, 'no session id: off means everywhere');
  } finally { await d.close(); }
});

// ---- window level (mutedFolders) ----

test('window off: chats in that folder are not spoken; the match ignores case and slashes and needs a whole folder', async () => {
  const { c, speaker, startChild } = core({ mutedFolders: { 'C:/Proj/A': 'x' } });
  await c.prompt({ session_id: 'a', cwd: 'c:\\proj\\a\\sub' });
  assert.equal(startChild.made.length, 0, 'no child for a chat in a window that is off');
  assert.equal((await c.speak({ session_id: 'a', text: TEXT })).skipped, 'muted', 'the folder sent with /prompt is remembered');
  await c.prompt({ session_id: 'b', cwd: 'C:/Proj/AB' });
  await c.speak({ session_id: 'b', text: TEXT, cwd: 'C:/Proj/AB' });
  assert.equal(speaker.replies.length, 1, 'C:/Proj/AB is not inside C:/Proj/A');
});

test('window off while its chat speaks stops it; chats() lists each chat with its folder and last message, newest first', async () => {
  const { c, st, speaker } = core();
  await c.prompt({ session_id: 'a', cwd: 'C:/x', title: 'fix the parser bug', transcript: 'C:/logs/a.jsonl' });
  await new Promise((r) => setTimeout(r, 5));
  await c.prompt({ session_id: 'b', cwd: 'C:/y', title: 'add a test' });
  const list = c.chats();
  assert.deepEqual(list.map((x) => [x.session_id, x.cwd, x.title]), [['b', 'C:/y', 'add a test'], ['a', 'C:/x', 'fix the parser bug']]);
  assert.ok(list[0].lastPromptAt >= list[1].lastPromptAt);
  assert.equal(list[1].transcript, 'C:/logs/a.jsonl', 'the chat log path is kept for the button');
  const p = c.speak({ session_id: 'a', text: TEXT });
  await new Promise((r) => setTimeout(r, 60));
  st.mutedFolders = { 'C:/y': 'x' };
  await c.settingsChanged(st);
  assert.equal(speaker.stops, 0, 'turning off another window leaves this chat speaking');
  st.mutedFolders = { 'c:/X/': 'x' };
  await c.settingsChanged(st);
  assert.equal(speaker.stops, 1, 'turning off its window stops it');
  await p;
});

function newChatCore(state) {
  const calls = [];
  const st = { ...DEFAULTS, leadIn: false, ...state };
  const speaker = slowSpeaker(), startChild = children();
  const c = createCore({ getState: () => st, speaker, player: { prepare() {} }, startChild, newChat: (sid, { off, folder }) => {
    calls.push([sid, off]);
    if (off) st.mutedSessions = { ...(st.mutedSessions ?? {}), [sid]: 'x' };
    if (folder) { const p = { ...st.pendingNewFlip }; delete p[folder]; st.pendingNewFlip = p; }
  } });
  return { c, st, calls, speaker };
}

test('new chats start off by default; an existing chat is never touched', async () => {
  assert.equal(DEFAULTS.newChats, 'off');
  const { c, calls, speaker } = newChatCore();
  await c.prompt({ session_id: 'old', cwd: 'C:/work', isNew: false });
  await c.speak({ session_id: 'old', text: TEXT });
  assert.equal(speaker.replies.length, 1, 'an existing chat still speaks');
  await c.prompt({ session_id: 'n1', cwd: 'C:/work', isNew: true });
  assert.deepEqual(calls, [['n1', true]]);
  assert.equal((await c.speak({ session_id: 'n1', text: TEXT })).skipped, 'muted', 'a new chat starts silent');
});

test('with "new chats start on", a new chat speaks', async () => {
  const { c, calls, speaker } = newChatCore({ newChats: 'on' });
  await c.prompt({ session_id: 'n1', cwd: 'C:/work', isNew: true });
  assert.deepEqual(calls, [], 'nothing to switch');
  await c.speak({ session_id: 'n1', text: TEXT });
  assert.equal(speaker.replies.length, 1);
});

test('a click in an empty new chat flips the next new chat in that window, once', async () => {
  const { c, calls, speaker } = newChatCore({ pendingNewFlip: { 'C:/work': new Date().toISOString() } });
  await c.prompt({ session_id: 'n1', cwd: 'C:/work/sub', isNew: true });
  assert.deepEqual(calls, [['n1', false]], 'default off, flipped: this one starts on');
  await c.speak({ session_id: 'n1', text: TEXT });
  assert.equal(speaker.replies.length, 1);
  await c.prompt({ session_id: 'n2', cwd: 'C:/work', isNew: true });
  assert.deepEqual(calls.at(-1), ['n2', true], 'used once: the next one is off again');
});
