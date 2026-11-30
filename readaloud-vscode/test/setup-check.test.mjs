import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeMajor, missingItems, PLUGIN_INSTALL } from '../src/setup-check.mjs';

const allGood = { node: 'v24.13.0', claude: true, plugin: true };

test('node version: v24 or newer is enough', () => {
  assert.equal(nodeMajor('v24.13.0'), 24);
  assert.equal(nodeMajor('v18.2.0\n'), 18);
  assert.equal(nodeMajor(null), 0);
  assert.equal(nodeMajor('garbage'), 0);
});

test('nothing missing: no notice', () => {
  for (const platform of ['win32', 'darwin', 'linux']) assert.deepEqual(missingItems({ platform, ...allGood }), []);
});

test('each missing piece gets a plain explanation and the install command for this system', () => {
  const win = missingItems({ platform: 'win32', node: null, claude: true, plugin: false });
  assert.deepEqual(win.map((m) => m.key), ['node', 'plugin']);
  assert.equal(win[0].command, 'winget install OpenJS.NodeJS.LTS');
  assert.equal(win[1].command, PLUGIN_INSTALL);
  for (const m of win) assert.ok(m.what.length > 10, 'says what it is for');

  const mac = missingItems({ platform: 'darwin', node: 'v18.0.0', claude: true, plugin: true });
  assert.deepEqual(mac.map((m) => [m.key, m.command]), [['node', 'brew install node']], 'FFmpeg is never asked for');
  assert.match(mac[0].what, /18/, 'an old Node says which version it found');

  const linux = missingItems({ platform: 'linux', node: 'v24.1.0', claude: false, plugin: false });
  assert.deepEqual(linux.map((m) => m.key), ['claude', 'plugin']);
  assert.ok(linux[0].url, 'Claude Code itself links to its install page');
});

test('the plugin install needs Claude Code first, so it is only offered once Claude Code is found', () => {
  const m = missingItems({ platform: 'darwin', node: 'v24.0.0', claude: false, plugin: false });
  assert.equal(m.find((x) => x.key === 'plugin').command, null);
  assert.match(m.find((x) => x.key === 'plugin').what, /after Claude Code/i);
});
