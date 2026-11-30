import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync as mkdtemp, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { needsSetup } from '../plugin.mjs';
import { loadFailure } from '../daemon.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

function base(version) {
  const b = mkdtempSync(join(tmpdir(), 'ra-upd-'));
  writeFileSync(join(b, 'hook.mjs'), '');
  writeFileSync(join(b, 'state.json'), JSON.stringify({ nodePath: process.execPath })); // set up on the Node running now
  if (version !== null) writeFileSync(join(b, 'version'), version);
  return b;
}

test('an older plugin (a chat opened before the update) never downgrades a newer install', () => {
  assert.equal(needsSetup({ base: base('0.2.0 plugin'), version: '0.1.0' }), false, 'newer install: leave it');
  assert.equal(needsSetup({ base: base('0.10.0 plugin'), version: '0.9.0' }), false, 'versions compare as numbers, not text');
  assert.equal(needsSetup({ base: base('0.2.0 plugin'), version: '0.2.0' }), false);
  assert.equal(needsSetup({ base: base('0.1.0 plugin'), version: '0.2.0' }), true, 'older install: update it');
  assert.equal(needsSetup({ base: base('0.3.0'), version: '0.2.0' }), true, 'a manual install is always redone in plugin mode');
  assert.equal(needsSetup({ base: base(null), version: '0.2.0' }), true, 'nothing installed');
});

test('a voice that fails to load while setup is running exits quietly instead of reporting a broken model', () => {
  assert.equal(loadFailure({ setupRunning: true }), 'exit');
  assert.equal(loadFailure({ setupRunning: false }), 'report');
});
