import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { missingItems, PLUGIN_INSTALL } from '../src/setup-check.mjs';

const allGood = { claude: true, plugin: true, nodeFailed: null };

test('nothing missing: no notice, and Node.js is never asked for (Read Aloud gets its own)', () => {
  for (const platform of ['win32', 'darwin', 'linux']) assert.deepEqual(missingItems({ platform, ...allGood }), []);
  assert.deepEqual(missingItems({ platform: 'win32', claude: true, plugin: false, nodeFailed: null }).map((m) => m.key), ['plugin']);
});

test('each missing piece gets a plain explanation; the plugin install command once Claude Code is found', () => {
  const win = missingItems({ platform: 'win32', claude: true, plugin: false, nodeFailed: null });
  assert.equal(win[0].command, PLUGIN_INSTALL);
  const linux = missingItems({ platform: 'linux', claude: false, plugin: false, nodeFailed: null });
  assert.deepEqual(linux.map((m) => m.key), ['claude', 'plugin']);
  assert.ok(linux[0].url, 'Claude Code itself links to its install page');
  assert.equal(linux[1].command, null);
  assert.match(linux[1].what, /after Claude Code/i);
  for (const m of [...win, ...linux]) assert.ok(m.what.length > 10, 'says what it is for');
});

test('R7 a failed private Node download is named with its reason and what to do', () => {
  const said = (why) => missingItems({ platform: 'darwin', claude: true, plugin: false, nodeFailed: why });
  assert.deepEqual(said('network').map((m) => m.key), ['node'], 'the reason replaces the generic "plugin not set up"');
  assert.match(said('network')[0].what, /download.*proxy.*10 minutes/i);
  assert.match(said('checksum')[0].what, /checksum.*deleted/i);
  assert.match(said('unsupported')[0].what, /Node\.js 24.*README/i);
  assert.match(said('disk')[0].what, /disk/i);
  assert.deepEqual(missingItems({ platform: 'darwin', claude: true, plugin: true, nodeFailed: 'network' }).map((m) => m.key), ['node'], 'set up before, but a Node update failed: still named');
  assert.match(said('extract')[0].what, /xz/);
  assert.match(missingItems({ claude: false, plugin: true, nodeFailed: null })[0].what, /word for word/);
});

test('the extension finds Claude Code with the same finder as the engine (a vendored copy kept identical)', () => {
  const engine = readFileSync(new URL('../../lib/claude-path.mjs', import.meta.url), 'utf8');
  const vendored = readFileSync(new URL('../src/claude-path.mjs', import.meta.url), 'utf8');
  assert.equal(vendored.replace(/\r\n/g, '\n'), engine.replace(/\r\n/g, '\n'));
});
