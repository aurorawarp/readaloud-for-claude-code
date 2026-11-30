import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveClaude } from '../lib/claude-path.mjs';
import { createCore } from '../daemon.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';

// a fake filesystem: the set of files that exist, and directory listings
const fakeFs = (files, dirs = {}) => ({ exists: (p) => files.includes(p.replace(/\\/g, '/')), list: (d) => dirs[d.replace(/\\/g, '/')] ?? [] });

test('R10.1 the claude finder: CLAUDE_CODE_EXECPATH first (only if it is claude), then stored, PATH, ~/.local/bin, the newest editor extension, else null', () => {
  const home = 'H:/home/u';
  const vsc = `${home}/.vscode/extensions`;
  const exe = (v) => `${vsc}/anthropic.claude-code-${v}-win32-x64/resources/native-binary/claude` + '.exe';
  const all = ['X:/x/' + 'claude.exe', 'X:/stored/' + 'claude.exe', 'X:/bin/' + 'claude.exe', `${home}/.local/bin/claude` + '.exe', exe('2.1.299'), exe('2.1.310')];
  const f = fakeFs(all, { [vsc]: ['anthropic.claude-code-2.1.299-win32-x64', 'anthropic.claude-code-2.1.310-win32-x64', 'other.ext-1.0.0'] });
  const go = (o) => resolveClaude({ platform: 'win32', home, exists: f.exists, list: f.list, ...o })?.replace(/\\/g, '/');
  assert.equal(go({ env: { CLAUDE_CODE_EXECPATH: 'X:/x/' + 'claude.exe', PATH: 'X:/bin' }, stored: 'X:/stored/' + 'claude.exe' }), 'X:/x/' + 'claude.exe');
  assert.equal(go({ env: { CLAUDE_CODE_EXECPATH: 'X:/x/node.exe', PATH: 'X:/bin' }, stored: 'X:/stored/' + 'claude.exe' }), 'X:/stored/' + 'claude.exe', 'EXECPATH that is not claude is ignored');
  assert.equal(go({ env: { PATH: 'X:/bin' } }), 'X:/bin/' + 'claude.exe');
  assert.equal(go({ env: { PATH: '' } }), `${home}/.local/bin/claude` + '.exe');
  const noLocal = fakeFs(all.filter((p) => !p.includes('.local')), { [vsc]: ['anthropic.claude-code-2.1.299-win32-x64', 'anthropic.claude-code-2.1.310-win32-x64'] });
  assert.equal(resolveClaude({ platform: 'win32', home, env: { PATH: '' }, exists: noLocal.exists, list: noLocal.list }).replace(/\\/g, '/'), exe('2.1.310'), 'the newest VS Code extension binary');
  assert.equal(resolveClaude({ platform: 'win32', home, env: { PATH: '' }, exists: () => false, list: () => [] }), null);
});

function speakerFake() {
  const sp = { replies: [], stops: 0 };
  sp.speak = async (pieces) => { const r = { pieces: [] }; sp.replies.push(r); for await (const p of pieces) r.pieces.push(p); return { pieces: r.pieces }; };
  sp.stop = async () => {};
  return sp;
}

test('R10.3 with no Claude Code found, a reply is read word for word (not dropped) and claude-missing is reported once', async () => {
  const errors = [];
  const st = { ...DEFAULTS, leadIn: false, mode: 'compact', shortReplyAsIs: false };
  const speaker = speakerFake();
  const c = createCore({ getState: () => st, speaker, player: { prepare() {} }, startChild: () => { throw new Error('claude binary not found'); }, onError: (k) => errors.push(k) });
  const TEXT = 'I changed the parser. All tests pass now. Nothing else moved in the code. The build is green again today.';
  await c.prompt({ session_id: 's' });
  await c.speak({ session_id: 's', text: TEXT });
  await c.speak({ session_id: 's', text: TEXT });
  const said = speaker.replies[0].pieces.join(' ');
  assert.match(said, /I changed the parser\. All tests pass now\./);
  assert.match(said, /build is green again today\./);
  assert.deepEqual(errors.filter((k) => k === 'claude-missing'), ['claude-missing'], 'reported once');
});
