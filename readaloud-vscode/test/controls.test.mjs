import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inFolder, currentChat, titleFromTranscript, chatForTab, chatInView, toggleChat, icon } from '../src/controls.mjs';

const chats = [
  { session_id: 'b', cwd: 'C:\\work\\api', title: 'add a test', aiTitle: 'API tests', lastPromptAt: 300 },
  { session_id: 'a', cwd: 'c:/work/web/src', title: 'fix the parser bug', aiTitle: 'Parser bug fix', lastPromptAt: 200 },
  { session_id: 'c', cwd: 'C:/work/web', title: 'older chat', aiTitle: 'Old chat', lastPromptAt: 100 },
];

test('inFolder: case and slashes do not matter; a folder only contains its own subfolders', () => {
  assert.equal(inFolder('c:\\Work\\Web\\src', 'C:/work/web'), true);
  assert.equal(inFolder('C:/work/webapp', 'C:/work/web'), false);
  assert.equal(inFolder(undefined, 'C:/work/web'), false);
});

test('the tab title comes from the newest ai-title line in the chat log', () => {
  const log = [
    '{"type":"user","message":"hi"}',
    '{"type":"ai-title","aiTitle":"First name","sessionId":"a"}',
    '{"type":"assistant","message":"ok"}',
    '{"type":"ai-title","aiTitle":"Readaloud PLAN.md review","sessionId":"a"}',
  ].join('\n');
  assert.equal(titleFromTranscript(log), 'Readaloud PLAN.md review');
  assert.equal(titleFromTranscript('{"type":"user"}'), null);
  assert.equal(titleFromTranscript('{"type":"ai-title","aiTitle":"Say \\"hi\\" twice"}'), 'Say "hi" twice', 'quotes in a title');
});

test('the chat for the active tab is found by its title; otherwise the last chat typed in this window', () => {
  assert.equal(chatForTab(chats, 'Parser bug fix', ['C:/work/api']).session_id, 'a', 'the tab wins over the folder');
  assert.equal(chatForTab(chats, ' API tests ', []).session_id, 'b');
  assert.equal(chatForTab(chats, 'settings.json', ['C:/work/web']).session_id, 'a', 'not a chat tab: last typed in this window');
  assert.equal(chatForTab(chats, null, ['D:/x']), null);
  assert.equal(currentChat(chats, ['C:/work/web']).session_id, 'a');
});

test('one click toggles one chat; when everything is off, a click turns it back on', () => {
  const now = '2026-11-30T00:00:00.000Z';
  const st = { enabled: true, mutedSessions: { z: 't' } };
  assert.deepEqual(toggleChat(st, chats[1], now), { mutedSessions: { z: 't', a: now } });
  assert.deepEqual(toggleChat({ enabled: true, mutedSessions: { z: 't', a: now } }, chats[1], now), { mutedSessions: { z: 't' } });
  assert.deepEqual(toggleChat({ enabled: false, mutedSessions: {} }, chats[1], now), { enabled: true });
  assert.equal(toggleChat(st, null, now), null, 'no chat known yet');
});

test('the icon shows the chat in view', () => {
  assert.equal(icon({ enabled: true, mutedSessions: {} }, chats[1]), '🔊');
  assert.equal(icon({ enabled: true, mutedSessions: { a: 't' } }, chats[1]), '🔇');
  assert.equal(icon({ enabled: true, mutedSessions: { a: 't' } }, chats[0]), '🔊', 'another chat is unaffected');
  assert.equal(icon({ enabled: false }, chats[0]), '🔇');
  assert.equal(icon({ enabled: true }, null), '🔊');
});

test('the chat in view is never an older titled chat the tab does not show', () => {
  const list = [...chats, { session_id: 'new', cwd: 'C:/work/web', title: 'hello', aiTitle: null, lastPromptAt: 50 }];
  const folders = ['C:/work/web'];
  const named = chatInView(list, { label: 'Parser bug fix', isEditor: false, last: null, folders });
  assert.equal(named.chat.session_id, 'a');
  assert.deepEqual(named.last, { label: 'Parser bug fix' });
  const fresh = chatInView(list, { label: 'Claude Code', isEditor: false, last: { label: 'Parser bug fix' }, folders });
  assert.equal(fresh.chat.session_id, 'new', 'an untitled tab is the untitled chat, even though older chats were typed in later');
  assert.equal(fresh.untitled, true);
  assert.deepEqual(fresh.last, { untitled: true });
  const blank = chatInView(chats, { label: 'Claude Code', isEditor: false, last: null, folders });
  assert.equal(blank.chat, null, 'a new chat with nothing sent yet: no older chat is picked');
  assert.equal(blank.untitled, true);
  const code = chatInView(list, { label: 'daemon.mjs', isEditor: true, last: { label: 'Parser bug fix' }, folders });
  assert.equal(code.chat.session_id, 'a', 'a code file keeps the last chat tab seen');
  const codeAfterNew = chatInView(list, { label: 'daemon.mjs', isEditor: true, last: { untitled: true }, folders });
  assert.equal(codeAfterNew.chat.session_id, 'new');
  assert.equal(chatInView(list, { label: 'daemon.mjs', isEditor: true, last: null, folders }).chat, null, 'nothing seen yet: no guess');
});

test('in a new chat with nothing sent yet, the icon shows the default and a click flips it for that chat', () => {
  const now = '2026-11-30T00:00:00.000Z';
  const ctx = { untitled: true, folders: ['C:/work/web'] };
  assert.equal(icon({ enabled: true }, null, ctx), '🔇', 'new chats start off by default');
  assert.equal(icon({ enabled: true, newChats: 'on' }, null, ctx), '🔊');
  assert.deepEqual(toggleChat({ enabled: true }, null, now, ctx), { pendingNewFlip: { 'C:/work/web': now } });
  assert.equal(icon({ enabled: true, pendingNewFlip: { 'C:/work/web': now } }, null, ctx), '🔊', 'flipped: this chat will start on');
  assert.equal(icon({ enabled: true, newChats: 'on', pendingNewFlip: { 'C:/work/web': now } }, null, ctx), '🔇');
  assert.deepEqual(toggleChat({ enabled: true, pendingNewFlip: { 'C:/work/web': now, 'D:/x': now } }, null, now, ctx), { pendingNewFlip: { 'D:/x': now } }, 'a second click undoes it');
  assert.equal(toggleChat({ enabled: true }, null, now, { untitled: false, folders: [] }), null, 'no chat at all: nothing to switch');
});

test('"new chats start" is a setting with off as the default', async () => {
  const { readFileSync } = await import('node:fs');
  const p = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).contributes.configuration.properties['readaloud.newChats'];
  assert.equal(p.default, 'off');
  assert.deepEqual(p.enum, ['off', 'on']);
});

test('a tab title VS Code shortened with "…" still finds its chat', () => {
  const list = [{ session_id: 'w', cwd: 'C:/work/web', aiTitle: 'Ws-klines-plan.md optimization plan', lastPromptAt: 5 }];
  const r = chatInView(list, { label: 'Ws-klines-plan.md optimi…', isEditor: false, last: null, folders: ['C:/work/web'] });
  assert.equal(r.chat?.session_id, 'w');
  assert.equal(r.untitled, false);
});

test('before the chat list has loaded, a chat tab is not mistaken for a new chat', () => {
  const r = chatInView([], { label: 'Readaloud PLAN.md review', isEditor: false, last: null, folders: ['C:/work/web'], loaded: false });
  assert.equal(r.chat, null);
  assert.equal(r.untitled, false, 'unknown yet, not "new"');
  assert.equal(r.loading, true);
  assert.equal(toggleChat({ enabled: true }, null, 't', { untitled: false, folders: ['C:/work/web'] }), null, 'a click while loading changes nothing');
});
