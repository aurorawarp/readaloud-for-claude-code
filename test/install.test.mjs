import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync as mkdtemp, writeFileSync, readFileSync, readdirSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeHooks, removeHooks, writeSettings, uninstall, install } from '../install.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

const OTHER = {
  model: 'opus',
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node guard.js' }] }],
    PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node after.js' }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'echo someone-elses-stop' }] }],
  },
};
const CMD = (kind) => `"C:/node/node.exe" "C:/home/.claude/readaloud/hook.mjs" ${kind}`;

test('F8: the merge adds our two async hooks, keeps every other hook and setting, and a re-install adds no duplicate', () => {
  const once = mergeHooks(structuredClone(OTHER), CMD);
  const twice = mergeHooks(structuredClone(once), CMD);
  assert.deepEqual(twice, once, 'idempotent');
  assert.deepEqual(once.hooks.PreToolUse, OTHER.hooks.PreToolUse);
  assert.deepEqual(once.hooks.PostToolUse[0], OTHER.hooks.PostToolUse[0], "someone else's after-tool hook is kept, first");
  assert.equal(once.hooks.PostToolUse.length, 2, 'plus ours (spoken updates)');
  assert.equal(once.model, 'opus');
  assert.deepEqual(once.hooks.Stop[0], OTHER.hooks.Stop[0], "someone else's Stop hook is kept, first");
  const ours = (ev) => once.hooks[ev].flatMap((g) => g.hooks).filter((h) => h.command.includes('readaloud/hook.mjs'));
  assert.deepEqual(ours('Stop'), [{ type: 'command', command: CMD('stop'), async: true }]);
  assert.deepEqual(ours('UserPromptSubmit'), [{ type: 'command', command: CMD('prompt'), async: true }]);
  const moved = mergeHooks(structuredClone(once), (k) => CMD(k).replace('C:/node', 'D:/node'));
  assert.equal(moved.hooks.Stop.flatMap((g) => g.hooks).filter((h) => h.command.includes('readaloud/hook.mjs')).length, 1, 'a changed node path replaces our entry');

  const dir = mkdtempSync(join(tmpdir(), 'ra-inst-'));
  const file = join(dir, 'settings.json');
  writeFileSync(file, JSON.stringify(OTHER, null, 4));
  writeSettings(file, once, { stamp: '20261130-0101' });
  writeSettings(file, twice, { stamp: '20261130-0102' });
  const backups = readdirSync(dir).filter((f) => f.startsWith('settings.json.bak-'));
  assert.deepEqual(backups.sort(), ['settings.json.bak-20261130-0101', 'settings.json.bak-20261130-0102'], 'a timestamped backup per run, never overwritten');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'settings.json.bak-20261130-0101'), 'utf8')), OTHER);
  assert.match(readFileSync(file, 'utf8'), /\n {4}"hooks"/, "the file's own indent is kept");
});

test('F8b: uninstall removes only our hook entries, the command file and the readaloud folder; backups stay', async () => {
  const merged = mergeHooks(structuredClone(OTHER), CMD);
  const back = removeHooks(structuredClone(merged));
  assert.deepEqual(back.hooks.PreToolUse, OTHER.hooks.PreToolUse);
  assert.deepEqual(back.hooks.Stop, OTHER.hooks.Stop);
  assert.equal(back.hooks.UserPromptSubmit, undefined, 'an event left empty is removed');

  const claude = mkdtempSync(join(tmpdir(), 'ra-claude-'));
  mkdirSync(join(claude, 'readaloud'), { recursive: true });
  mkdirSync(join(claude, 'commands'), { recursive: true });
  writeFileSync(join(claude, 'readaloud', 'daemon.mjs'), '');
  writeFileSync(join(claude, 'commands', 'readaloud.md'), '');
  writeFileSync(join(claude, 'commands', 'other.md'), 'keep me');
  writeFileSync(join(claude, 'settings.json'), JSON.stringify(merged, null, 2));
  writeFileSync(join(claude, 'settings.json.bak-20261129-0000'), '{}');
  await uninstall({ claudeHome: claude, stamp: '20261130-0200', stopDaemon: async () => {} });
  assert.deepEqual(JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8')).hooks.PreToolUse, OTHER.hooks.PreToolUse);
  assert.equal(JSON.stringify(JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8'))).includes('readaloud/hook.mjs'), false);
  assert.equal(existsSync(join(claude, 'readaloud')), false);
  assert.equal(existsSync(join(claude, 'commands', 'readaloud.md')), false);
  assert.equal(readFileSync(join(claude, 'commands', 'other.md'), 'utf8'), 'keep me');
  assert.ok(existsSync(join(claude, 'settings.json.bak-20261129-0000')) && existsSync(join(claude, 'settings.json.bak-20261130-0200')));
});

test('F13: a broken model (truncated file) fails the test sentence -> the model folder is deleted, a clear error, nothing installed', async () => {
  const claude = mkdtempSync(join(tmpdir(), 'ra-f13-'));
  const from = mkdtempSync(join(tmpdir(), 'ra-model-'));
  writeFileSync(join(from, 'model.onnx'), 'trunc');
  let checked = null;
  const steps = { stopDaemon: async () => {}, runNpm: () => {}, verify: (base) => { checked = existsSync(join(base, 'models', 'model.onnx')); return false; } };
  await assert.rejects(install({ claudeHome: claude, modelFrom: from, claudePath: 'C:/x/claude', steps }), /could not make a test sentence/);
  assert.equal(checked, true, 'the copied model was what got checked');
  assert.equal(existsSync(join(claude, 'readaloud', 'models')), false, 'the cache folder is deleted');
  assert.equal(existsSync(join(claude, 'settings.json')), false, 'no hooks written, so nothing starts the daemon on it');
  assert.equal(existsSync(join(claude, 'commands', 'readaloud.md')), false);
});
