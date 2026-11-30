import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync as mkdtemp, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStateStore } from '../lib/state.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

test('F12: a bad state.json keeps the last good settings, logs once, and a fixed file applies again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ra-state-'));
  const file = join(dir, 'state.json'), errors = [];
  const store = createStateStore({ file, log: (m) => errors.push(m) });
  assert.equal(store.get().mode, DEFAULTS.mode, 'starts from the defaults');
  store.update({ mode: 'minimal', pauseMs: 120 });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).mode, 'minimal');
  assert.ok(readdirSync(dir).every((f) => !f.includes('.tmp')), 'written through a temp file and renamed');
  writeFileSync(file, '{ "mode": "word", ');
  assert.equal(store.reload().mode, 'minimal', 'last good kept');
  assert.equal(store.get().pauseMs, 120);
  assert.equal(errors.filter((e) => /state\.json/.test(e)).length, 1);
  writeFileSync(file, JSON.stringify({ ...store.get(), mode: 'word' }));
  assert.equal(store.reload().mode, 'word');
  store.update({ enabled: false });
  const onDisk = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(onDisk.mode, 'word', 'update changes one field on the file as it is now, not a stale copy');
  assert.equal(onDisk.enabled, false);
});
