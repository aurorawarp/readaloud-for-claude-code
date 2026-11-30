import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { install, mergeHooks } from '../install.mjs';
import { needsSetup, runPlugin } from '../plugin.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const VERSION = json('package.json').version;
const fakeSteps = { stopDaemon: async () => {}, runNpm: () => {}, verify: () => true };

test('plugin manifests: one plugin "readaloud" at the repo root, versions match, three async hooks that call plugin.mjs', () => {
  const plugin = json('.claude-plugin/plugin.json');
  const market = json('.claude-plugin/marketplace.json');
  assert.equal(plugin.name, 'readaloud');
  assert.equal(plugin.version, VERSION, 'plugin.json version = package.json version (setup re-runs on a new version)');
  assert.equal(market.plugins.length, 1);
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].source, './');
  const hooks = json('hooks/hooks.json').hooks;
  assert.deepEqual(Object.keys(hooks).sort(), ['PostToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  for (const [ev, kind] of [['SessionStart', 'setup'], ['UserPromptSubmit', 'prompt'], ['Stop', 'stop'], ['PostToolUse', 'update']]) {
    const h = hooks[ev].flatMap((g) => g.hooks);
    assert.equal(h.length, 1);
    assert.equal(h[0].async, true, `${ev} never slows Claude`);
    assert.match(h[0].command, new RegExp(`^node "\\$\\{CLAUDE_PLUGIN_ROOT\\}/plugin\\.mjs" ${kind}$`));
  }
  assert.equal(existsSync(join(ROOT, 'commands')), false, 'no commands/ folder: Claude Code would load the template as a broken plugin command');
});

test('plugin mode install: no settings.json hooks (old ones removed, others kept), the command and version are written', async () => {
  const claude = mkdtempSync(join(tmpdir(), 'ra-plug-'));
  const other = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  const old = mergeHooks(structuredClone(other), (k) => `"node" "C:/h/.claude/readaloud/hook.mjs" ${k}`);
  writeFileSync(join(claude, 'settings.json'), JSON.stringify(old, null, 2));
  await install({ claudeHome: claude, claudePath: 'C:/x/claude', plugin: true, steps: fakeSteps });
  const s = JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8'));
  assert.deepEqual(s.hooks.Stop, other.hooks.Stop, 'our old hook removed, the other one kept');
  assert.equal(s.hooks.UserPromptSubmit, undefined);
  const base = join(claude, 'readaloud');
  assert.equal(readFileSync(join(base, 'version'), 'utf8').trim(), `${VERSION} plugin`);
  assert.ok(existsSync(join(base, 'install.mjs')), 'the installer is kept, so uninstall works from there');
  assert.match(readFileSync(join(claude, 'commands', 'readaloud.md'), 'utf8'), /readaloud\/toggle\.mjs/);
  assert.equal(needsSetup({ base, version: VERSION }), false);
  assert.equal(needsSetup({ base, version: '9.9.9' }), true, 'a plugin update re-runs setup');
});

test('plugin mode install with no settings.json leaves none behind', async () => {
  const claude = mkdtempSync(join(tmpdir(), 'ra-plug0-'));
  await install({ claudeHome: claude, claudePath: 'C:/x/claude', plugin: true, steps: fakeSteps });
  assert.equal(existsSync(join(claude, 'settings.json')), false);
});

test('manual install still merges the hooks and writes the version', async () => {
  const claude = mkdtempSync(join(tmpdir(), 'ra-man-'));
  await install({ claudeHome: claude, claudePath: 'C:/x/claude', steps: fakeSteps });
  const s = JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8'));
  assert.equal(s.hooks.Stop.length, 1);
  const base = join(claude, 'readaloud');
  assert.equal(readFileSync(join(base, 'version'), 'utf8').trim(), VERSION);
  assert.equal(needsSetup({ base, version: VERSION }), true, 'a manual install found by the plugin is redone in plugin mode, so its hooks are removed and nothing is spoken twice');
});

test('plugin.mjs: not set up -> starts setup and runs no hook; set up -> runs the installed hook; a recent failure waits 10 min', async () => {
  const base = mkdtempSync(join(tmpdir(), 'ra-run-'));
  const calls = [];
  const deps = (now = Date.now()) => ({ base, version: VERSION, now: () => now, startSetup: () => calls.push('setup'), runHook: (k) => calls.push(`hook ${k}`) });

  await runPlugin('prompt', deps());
  assert.deepEqual(calls, ['setup']);

  writeFileSync(join(base, 'setup-failed'), String(Date.now()));
  calls.length = 0;
  await runPlugin('stop', deps());
  assert.deepEqual(calls, [], 'failed less than 10 min ago: no retry storm');
  await runPlugin('stop', deps(Date.now() + 11 * 60000));
  assert.deepEqual(calls, ['setup'], 'retried after 10 min');

  for (const f of ['hook.mjs', 'state.json']) writeFileSync(join(base, f), '{}');
  writeFileSync(join(base, 'version'), `${VERSION} plugin`);
  calls.length = 0;
  await runPlugin('stop', deps());
  await runPlugin('setup', deps());
  assert.deepEqual(calls, ['hook stop'], 'set up: the hook runs; SessionStart does nothing more');
});
