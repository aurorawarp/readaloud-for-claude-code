import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inFolder, currentChat, applyChoice, menuItems, icon } from '../src/controls.mjs';

const chats = [
  { session_id: 'b', cwd: 'C:\\work\\api', title: 'add a test', lastPromptAt: 300 },
  { session_id: 'a', cwd: 'c:/work/web/src', title: 'fix the parser bug', lastPromptAt: 200 },
  { session_id: 'c', cwd: 'C:/work/web', title: 'older chat', lastPromptAt: 100 },
];

test('inFolder: case and slashes do not matter; a folder only contains its own subfolders', () => {
  assert.equal(inFolder('c:\\Work\\Web\\src', 'C:/work/web'), true);
  assert.equal(inFolder('C:/work/web', 'C:/work/web/'), true);
  assert.equal(inFolder('C:/work/webapp', 'C:/work/web'), false);
  assert.equal(inFolder(undefined, 'C:/work/web'), false);
});

test('this chat = the chat last typed in among this window\'s folders', () => {
  assert.equal(currentChat(chats, ['C:/work/web']).session_id, 'a');
  assert.equal(currentChat(chats, ['C:/work/api', 'C:/work/web']).session_id, 'b');
  assert.equal(currentChat(chats, ['D:/other']), null);
  assert.equal(currentChat(chats, []), null);
});

test('choices toggle exactly one level and keep the others', () => {
  const st = { enabled: true, mutedSessions: { z: 't' }, mutedFolders: {} };
  const now = '2026-11-30T00:00:00.000Z';
  assert.deepEqual(applyChoice('chat', st, { chat: chats[1], folders: [], now }), { mutedSessions: { z: 't', a: now } });
  assert.deepEqual(applyChoice('chat', { ...st, mutedSessions: { z: 't', a: now } }, { chat: chats[1], folders: [], now }), { mutedSessions: { z: 't' } });
  assert.deepEqual(applyChoice('window', st, { folders: ['C:/work/web', 'C:/work/api'], now }), { mutedFolders: { 'C:/work/web': now, 'C:/work/api': now } });
  assert.deepEqual(applyChoice('window', { ...st, mutedFolders: { 'C:/work/web': now, 'C:/x': now } }, { folders: ['c:\\work\\web'], now }), { mutedFolders: { 'C:/x': now } }, 'on again: only this window\'s folders are removed');
  assert.deepEqual(applyChoice('everywhere', st, {}), { enabled: false });
  assert.deepEqual(applyChoice('everywhere', { enabled: false }, {}), { enabled: true });
  assert.equal(applyChoice('chat', st, { chat: null, folders: [] }), null, 'no chat yet: nothing to change');
});

test('the menu says what each choice will do; the icon shows this window, and a partly-off one when only the chat is off', () => {
  const st = { enabled: true, mutedSessions: { a: 't' }, mutedFolders: {} };
  const ctx = { chat: chats[1], folders: ['C:/work/web'], folderNames: ['web'] };
  const items = menuItems(st, ctx);
  assert.deepEqual(items.map((i) => i.choice), ['chat', 'window', 'everywhere', 'stop']);
  assert.match(items[0].label, /turn on/i);
  assert.match(items[0].description, /fix the parser bug/);
  assert.match(items[1].label, /turn off/i);
  assert.match(items[1].description, /web/);
  assert.match(items[2].label, /turn off/i);
  assert.equal(icon(st, ctx), '🔈', 'this chat off, window on');
  assert.equal(icon({ ...st, mutedSessions: {} }, ctx), '🔊');
  assert.equal(icon({ ...st, mutedFolders: { 'c:/work/web': 't' } }, ctx), '🔇');
  assert.equal(icon({ enabled: false }, ctx), '🔇');
  assert.match(menuItems(st, { ...ctx, chat: null })[0].description, /no chat/i);
});
