import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ffplaySink, FFPLAY_ARGS } from '../player.mjs';

// a fake ffplay process that records how it was stopped
function fakeSpawn(log) {
  return () => {
    const cp = new EventEmitter();
    cp.pid = 4242;
    cp.stdin = new EventEmitter();
    cp.stdin.write = () => true;
    cp.stdin.end = () => { log.push('stdin closed'); };
    cp.stdin.destroyed = false;
    cp.stderr = new EventEmitter();
    cp.kill = (sig) => { log.push(`kill ${sig}`); queueMicrotask(() => cp.emit('exit', null)); return true; };
    return cp;
  };
}

test('ffplay quits by itself when its input ends, so a crashed or restarted daemon leaves no orphans', () => {
  assert.ok(FFPLAY_ARGS.includes('-autoexit'));
});

test('kill closes ffplay\'s input first, then force-kills it', async () => {
  const log = [];
  const sink = ffplaySink({ spawnFn: fakeSpawn(log), primeSamples: 0 });
  await sink.kill();
  assert.deepEqual(log, ['stdin closed', 'kill SIGKILL']);
  assert.equal(sink.alive, false);
});
