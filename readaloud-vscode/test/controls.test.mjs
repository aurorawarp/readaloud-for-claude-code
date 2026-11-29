import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inFolder, currentChat, titleFromTranscript, chatForTab, toggleChat, icon } from '../src/controls.mjs';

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
