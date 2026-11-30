import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRing, ringWrite, ringRead, ringClear } from '../lib/ring.mjs';
import { workerAudioSink } from '../player.mjs';

test('ring: what is written is read back in order as 16-bit, silence when empty, across the wrap', () => {
  const r = createRing(8);
  assert.equal(ringWrite(r, new Float32Array([0.5, -0.5, 1, -1, 2])), 5);
  let out = new Int16Array(3); ringRead(r, out);
  assert.deepEqual([...out], [16384, -16383, 32767]);
  ringWrite(r, new Float32Array([0.25, 0.25, 0.25, 0.25, 0.25, 0.25])); // wraps past the end
  out = new Int16Array(10); ringRead(r, out);
  assert.deepEqual([...out], [-32767, 32767, 8192, 8192, 8192, 8192, 8192, 8192, 0, 0]);
});

test('ring: a full ring keeps what it has and reports how much it took; clear empties it', () => {
  const r = createRing(4);
  assert.equal(ringWrite(r, new Float32Array(6).fill(0.5)), 4);
  ringClear(r);
  const out = new Int16Array(2); ringRead(r, out);
  assert.deepEqual([...out], [0, 0]);
});

// a fake worker that runs the reading side in this thread
class FakeWorker extends EventEmitter {
  constructor(url, { workerData }) { super(); this.data = workerData; this.posted = []; FakeWorker.last = this; queueMicrotask(() => this.emit('message', 'opened')); }
  postMessage(m) { this.posted.push(m); if (m === 'close') queueMicrotask(() => this.emit('exit', 0)); }
  terminate() { this.emit('exit', 1); }
}

test('worker sink: starts with a short silence, writes go to the shared ring the worker plays from', async () => {
  const sink = workerAudioSink({ WorkerImpl: FakeWorker, primeMs: 100 });
  await sink.opened;
  const w = FakeWorker.last;
  assert.deepEqual([w.data.rate, w.data.bufferMs], [24000, 50]);
  sink.write(Buffer.from(new Float32Array([0.5]).buffer));
  const ring = { ...w.data.ring, f: new Float32Array(w.data.ring.sab, 16), idx: new Int32Array(w.data.ring.sab, 0, 4) };
  const out = new Int16Array(2400 + 1); ringRead(ring, out);
  assert.equal(out.slice(0, 2400).every((v) => v === 0), true, '100 ms of silence first');
  assert.equal(out[2400], 16384);
  assert.equal(sink.alive, true);
});

test('worker sink: kill drops what is queued, tells the worker to close and waits for it', async () => {
  const sink = workerAudioSink({ WorkerImpl: FakeWorker });
  await sink.opened;
  sink.write(Buffer.from(new Float32Array(100).fill(0.5).buffer));
  const r = await sink.kill();
  assert.equal(sink.alive, false);
  assert.deepEqual(FakeWorker.last.posted, ['close']);
  assert.ok(r.killMs >= 0);
});

test('worker sink: a worker that fails reports the error and is not alive', async () => {
  class Failing extends FakeWorker { constructor(...a) { super(...a); this.removeAllListeners(); queueMicrotask(() => this.emit('message', { error: 'no audio device' })); } }
  let err = null;
  const sink = workerAudioSink({ WorkerImpl: Failing, onError: (e) => (err = e) });
  await sink.opened;
  assert.equal(sink.alive, false);
  assert.match(err.message, /no audio device/);
});

test('worker sink: a device that stops taking audio is detected as stalled and closed, so the next piece reopens one', async () => {
  class Stuck extends FakeWorker { terminate() { this.terminated = true; this.emit('exit', 1); } }
  let err = null;
  const sink = workerAudioSink({ WorkerImpl: Stuck, primeMs: 0, stallMs: 150, checkMs: 30, onError: (e) => (err = e) });
  await sink.opened;
  sink.write(Buffer.from(new Float32Array(2400).fill(0.5).buffer)); // waiting audio that nobody reads
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(sink.alive, false, 'marked dead');
  assert.match(err?.message ?? '', /stalled/);
  assert.equal(FakeWorker.last.terminated, true, 'the stuck thread is ended');
});

test('worker sink: an idle device (nothing waiting) is never called stalled', async () => {
  const sink = workerAudioSink({ WorkerImpl: FakeWorker, primeMs: 0, stallMs: 100, checkMs: 20 });
  await sink.opened;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sink.alive, true);
  await sink.kill();
});
