import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWatchdog } from '../src/watchdog.mjs';

test('a healthy voice process needs nothing', () => {
  const w = createWatchdog({ now: () => 0 });
  assert.equal(w.check({ healthy: true, setupRunning: false }), 'none');
});

test('a voice process that stopped answering is restarted at once', () => {
  let t = 0;
  const w = createWatchdog({ now: () => t });
  assert.equal(w.check({ healthy: false, setupRunning: false }), 'restart');
});

test('never restarted while setup or an update is running', () => {
  const w = createWatchdog({ now: () => 0 });
  assert.equal(w.check({ healthy: false, setupRunning: true }), 'wait');
});

test('a third restart within 5 minutes also warns once; restarts keep going, the warning does not repeat', () => {
  let t = 0;
  const w = createWatchdog({ now: () => t });
  assert.equal(w.check({ healthy: false }), 'restart');
  t += 60000;
  assert.equal(w.check({ healthy: false }), 'restart');
  t += 60000;
  assert.equal(w.check({ healthy: false }), 'restart+warn', 'three in 2 minutes: something keeps killing it');
  t += 60000;
  assert.equal(w.check({ healthy: false }), 'restart', 'warned once already');
});

test('restarts spread over more than 5 minutes are not a crash loop', () => {
  let t = 0;
  const w = createWatchdog({ now: () => t });
  for (let i = 0; i < 5; i++) { assert.equal(w.check({ healthy: false }), 'restart'); t += 6 * 60000; }
});
