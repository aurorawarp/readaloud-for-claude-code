import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync as mkdtemp, mkdirSync, writeFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { needsSetup, pruneNodes } from '../plugin.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

function base({ version = '1.0.0 plugin', nodePath } = {}) {
  const b = mkdtempSync(join(tmpdir(), 'ra-ns-'));
  writeFileSync(join(b, 'hook.mjs'), '');
  writeFileSync(join(b, 'state.json'), JSON.stringify({ nodePath }));
  writeFileSync(join(b, 'version'), version);
  return b;
}

test('R2.1 setup runs again until state.json points at the private Node running now, never for an older plugin', () => {
  const priv = '/h/.claude/readaloud/node/v24.22.3/bin/node';
  assert.equal(needsSetup({ base: base({ nodePath: priv }), version: '1.0.0', nodePath: priv }), false);
  assert.equal(needsSetup({ base: base({ nodePath: '/usr/bin/node' }), version: '1.0.0', nodePath: priv }), true, 'an install made on the system Node is redone');
  assert.equal(needsSetup({ base: base({ version: '1.1.0 plugin', nodePath: '/other/node' }), version: '1.0.0', nodePath: priv }), false, 'an older plugin never puts its runtime back');
  // setup keeps only the Node it runs on; the others lose their marker first, so a half-deleted one is never used
  const b = mkdtempSync(join(tmpdir(), 'ra-pn-'));
  for (const v of ['v24.1.0', 'v24.22.3', '.tmp-9']) { mkdirSync(join(b, 'node', v), { recursive: true }); writeFileSync(join(b, 'node', v, '.verified'), 'x'); }
  pruneNodes(b, join(b, 'node', 'v24.22.3', 'node.exe'));
  assert.deepEqual(readdirSync(join(b, 'node')).sort(), ['.tmp-9', 'v24.22.3']);
  assert.ok(existsSync(join(b, 'node', 'v24.22.3', '.verified')));
});

test('R4.1 npm is found next to the private Node in both layouts (Windows zip, macOS/Linux tarball), never a shell npm', async () => {
  const { npmCli } = await import('../install.mjs');
  const root = mkdtempSync(join(tmpdir(), 'ra-npm-'));
  const win = join(root, 'win'), nix = join(root, 'nix');
  mkdirSync(join(win, 'node_modules', 'npm', 'bin'), { recursive: true });
  writeFileSync(join(win, 'node_modules', 'npm', 'bin', 'npm-cli.js'), '');
  mkdirSync(join(nix, 'bin'), { recursive: true });
  mkdirSync(join(nix, 'lib', 'node_modules', 'npm', 'bin'), { recursive: true });
  writeFileSync(join(nix, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), '');
  assert.equal(npmCli(join(win, 'node.exe')), join(win, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  assert.equal(npmCli(join(nix, 'bin', 'node')), join(nix, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  assert.equal(npmCli(join(root, 'none', 'node')), null);
});

test('R4.2 a hook arriving while setup runs (setup.lock held) starts nothing', async () => {
  const { runPlugin } = await import('../plugin.mjs');
  const b = mkdtempSync(join(tmpdir(), 'ra-sl-'));
  writeFileSync(join(b, 'setup.lock'), String(process.pid)); // a live setup
  const calls = [];
  const deps = { base: b, version: '1.0.0', startSetup: () => calls.push('setup'), runHook: () => calls.push('hook') };
  await runPlugin('prompt', deps);
  assert.deepEqual(calls, []);
  writeFileSync(join(b, 'setup.lock'), '999999'); // its process is gone: setup starts again
  await runPlugin('prompt', deps);
  assert.deepEqual(calls, ['setup']);
});

test('R10.2 setup with no Claude Code found finishes: version and state written, no claudePath, the word-for-word note', async () => {
  const { install } = await import('../install.mjs');
  const claude = mkdtempSync(join(tmpdir(), 'ra-nocl-'));
  const said = [];
  const orig = console.log; console.log = (m) => said.push(String(m));
  try {
    await install({ claudeHome: claude, plugin: true, steps: { stopDaemon: async () => {}, runNpm: () => {}, verify: () => true, findClaude: () => null } });
  } finally { console.log = orig; }
  const base = join(claude, 'readaloud');
  assert.match(readFileSync(join(base, 'version'), 'utf8'), /plugin/);
  const st = JSON.parse(readFileSync(join(base, 'state.json'), 'utf8'));
  assert.ok(st.token && st.nodePath);
  assert.equal(st.claudePath, undefined);
  assert.ok(said.some((m) => /Claude Code not found.*word for word/i.test(m)), said.join('\n'));
});

test('R8.2 updating from 0.4.3 (set up on a system Node): this release re-runs setup onto the private Node; a 0.4.3 chat never downgrades it', async () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const plugin = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;
  assert.equal(plugin, version);
  const n = (v) => v.split('.').map(Number);
  assert.ok(n(version)[0] > 0 || n(version)[1] > 4, `version ${version} must be newer than the released 0.4.3, or existing installs never move to the private Node`);
  const priv = '/h/.claude/readaloud/node/v24.22.3/bin/node';
  assert.equal(needsSetup({ base: base({ version: '0.4.3 plugin', nodePath: '/usr/local/bin/node' }), version, nodePath: priv }), true);
  assert.equal(needsSetup({ base: base({ version: `${version} plugin`, nodePath: priv }), version: '0.4.3', nodePath: '/usr/local/bin/node' }), false, 'a chat still on 0.4.3 leaves the new install alone');
});

test('R4.2b while setup is pending or running, a prompt still goes to the plugin\'s own hook (so /readaloud, even uninstall, is applied); other events do not', async () => {
  const { runPlugin } = await import('../plugin.mjs');
  const b = mkdtempSync(join(tmpdir(), 'ra-early-'));
  const calls = [];
  const deps = { base: b, version: '1.0.0', startSetup: () => calls.push('setup'), runHook: () => calls.push('hook'), runEarly: () => calls.push('early') };
  await runPlugin('prompt', deps);
  assert.deepEqual(calls, ['setup', 'early']);
  calls.length = 0;
  writeFileSync(join(b, 'setup.lock'), String(process.pid));
  await runPlugin('prompt', deps);
  await runPlugin('stop', deps);
  assert.deepEqual(calls, ['early'], 'setup running: no second setup, the prompt still handled, stop ignored');
});
