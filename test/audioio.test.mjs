import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioIoSink, pickSink } from '../player.mjs';

const f32 = (...v) => { const a = new Float32Array(v); return Buffer.from(a.buffer); };

// a fake @echogarden/audio-io: records the config, lets the test pull buffers like the device would
function fakeDevice({ fail = false } = {}) {
  const dev = { config: null, handler: null, disposed: false };
  dev.createAudioOutput = async (config, handler) => {
    if (fail) throw new Error('no audio device');
    dev.config = config; dev.handler = handler;
    return { dispose: async () => { dev.disposed = true; } };
  };
  dev.pull = (n) => { const b = new Int16Array(n); dev.handler(b); return [...b]; };
  return dev;
}

test('audio-io sink: plays written samples as 16-bit mono at 24 kHz, silence when it runs dry', async () => {
  const dev = fakeDevice();
  const sink = audioIoSink({ createAudioOutput: dev.createAudioOutput });
  sink.write(f32(0.5, -0.5));
  sink.write(f32(1, -1, 2)); // 2 is out of range and is clipped
  await sink.opened;
  assert.deepEqual([dev.config.sampleRate, dev.config.channelCount], [24000, 1]);
  assert.deepEqual(dev.pull(4), [16384, -16383, 32767, -32767], 'scaled by 32767 and rounded');
  assert.deepEqual(dev.pull(3), [32767, 0, 0], 'the rest of the write, then silence');
  assert.equal(sink.alive, true);
});

test('audio-io sink: kill stops at once, drops what was queued and closes the device', async () => {
  const dev = fakeDevice();
  const sink = audioIoSink({ createAudioOutput: dev.createAudioOutput });
  await sink.opened;
  sink.write(f32(0.5, 0.5, 0.5));
  const r = await sink.kill();
  assert.equal(sink.alive, false);
  assert.equal(dev.disposed, true);
  assert.ok(r.killMs >= 0);
  sink.write(f32(0.5));
  assert.deepEqual(dev.pull(2), [0, 0], 'nothing plays after kill');
});

test('audio-io sink: a device that fails to open reports the error and is not alive', async () => {
  const dev = fakeDevice({ fail: true });
  let err = null;
  const sink = audioIoSink({ createAudioOutput: dev.createAudioOutput, onError: (e) => (err = e) });
  await sink.opened;
  assert.equal(sink.alive, false);
  assert.match(err.message, /no audio device/);
});

test('the built-in audio output is used when it loads; ffplay only as the fallback', () => {
  assert.equal(pickSink({ audioIo: { createAudioOutput() {} } }), 'audio-io');
  assert.equal(pickSink({ audioIo: null }), 'ffplay');
  assert.equal(pickSink({ audioIo: { createAudioOutput() {} }, env: { READALOUD_PLAYER: 'ffplay' } }), 'ffplay', 'can be forced for troubleshooting');
});
