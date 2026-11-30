import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createPlayer, silence, ffplaySink, FFPLAY_ARGS, SAMPLE_RATE, PACKET_SAMPLES } from '../player.mjs';

// A sink that records what the player writes to it instead of playing it.
function fakeSinkFactory() {
  const sinks = [];
  const make = () => {
    const s = {
      id: sinks.length, chunks: [], killed: false, alive: true,
      write(buf) { this.chunks.push(Buffer.from(buf)); },
      async kill() { this.killed = true; this.alive = false; return { killMs: 1 }; },
      samples() { const b = Buffer.concat(this.chunks); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); },
    };
    sinks.push(s);
    return s;
  };
  return { sinks, make };
}

const tone = (n, v) => new Float32Array(n).fill(v);

test('silence length matches ms at 24 kHz', () => {
  assert.equal(SAMPLE_RATE, 24000);
  assert.equal(silence(150).length, 3600);
  assert.equal(silence(0).length, 0);
  assert.equal(silence(1000).length, 24000);
  assert.ok(silence(150).every((x) => x === 0));
  assert.equal(silence(10, 48000).length, 480);
});


const PKT = 1024;
const isAligned = (n) => n % PKT === 0;

test('pieces reach the sink in order, each followed by a pause rounded to a 1024-sample packet', () => {
  assert.equal(PACKET_SAMPLES, PKT);
  const f = fakeSinkFactory();
  let now = 1000;
  const p = createPlayer({ makeSink: f.make, pauseMs: 150, now: () => now });
  p.write(tone(2400, 0.1)); // 100 ms
  now += 10;
  p.write(tone(2400, 0.2));
  now += 10;
  p.write(tone(2400, 0.3));
  const sink = f.sinks[0];
  assert.equal(sink.chunks.length, 3, 'one write per piece (piece + its pause)');
  let total = 0;
  for (const c of sink.chunks) { total += c.length / 4; assert.ok(isAligned(total), 'nothing left in a partial packet after a write'); }
  const out = sink.samples();
  // piece 1 [0,2400) pause to 6144, piece 2 [6144,8544) pause to 12288, piece 3 [12288,14688) pause to 18432
  assert.equal(out.length, 18432);
  const segs = [[0, 2400, 0.1], [2400, 6144, 0], [6144, 8544, 0.2], [8544, 12288, 0], [12288, 14688, 0.3], [14688, 18432, 0]];
  for (const [a, b, v] of segs) for (let i = a; i < b; i++) assert.equal(out[i], Math.fround(v), `sample ${i}`);
  for (const pause of [6144 - 2400, 12288 - 8544, 18432 - 14688]) assert.ok(Math.abs(pause - 3600) <= PKT / 2, 'pause within half a packet (21 ms)');
  assert.equal(f.sinks.length, 1, 'one player for the whole reply');
  p.close();
});

test('pause 0 still pads to the next packet boundary so the piece end is not held back', () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make, pauseMs: 0 });
  p.write(tone(2400, 0.1));
  assert.equal(f.sinks[0].samples().length, 3072);
  p.write(tone(2048, 0.1));
  assert.equal(f.sinks[0].samples().length, 3072 + 2048, 'already aligned: no padding');
  p.close();
});

test('write returns the estimated play window, lead over the previous piece, and underrun', () => {
  const f = fakeSinkFactory();
  let now = 0;
  const p = createPlayer({ makeSink: f.make, pauseMs: 150, now: () => now });
  const a = p.write(tone(24000, 0.1)); // 1000 ms, pause pads 24000 -> 27648 (152 ms)
  assert.deepEqual([a.startAt, a.endAt, a.leadMs, a.underrun], [0, 1000, null, false]);
  now = 400;
  const b = p.write(tone(12000, 0.1));
  assert.deepEqual([b.startAt, b.endAt, b.underrun], [1152, 1652, false]);
  assert.equal(b.leadMs, 600, 'ready 600 ms before the previous piece ended');
  now = 2000; // b's pause ended at 1652 + 140 = 1792: ran dry
  const c = p.write(tone(2400, 0.1));
  assert.equal(c.underrun, true);
  assert.equal(c.startAt, 2000);
  p.close();
});

test('pause is settable and applies from the next piece', () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make, pauseMs: 150 });
  p.write(tone(2048, 0.1));
  p.pauseMs = 500; // 12000 samples -> rounds to 11 or 12 packets
  p.write(tone(2048, 0.1));
  const out = f.sinks[0].samples();
  const afterFirst = f.sinks[0].chunks[0].length / 4;
  const secondPause = out.length - afterFirst - 2048;
  assert.ok(Math.abs(secondPause - 12000) <= PKT / 2);
  p.close();
});




test('ffplay sink spawns without a shell, hidden, with the plan flags', async () => {
  const calls = [];
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const cp = new EventEmitter();
    cp.stdin = Object.assign(new EventEmitter(), { written: [], write(b) { this.written.push(b); return true; }, destroyed: false });
    cp.kill = () => { setImmediate(() => cp.emit('exit', 1)); return true; };
    cp.pid = 42;
    return cp;
  };
  const s = ffplaySink({ command: 'ffplay', spawnFn: fakeSpawn });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'ffplay');
  assert.deepEqual(calls[0].args, FFPLAY_ARGS);
  assert.deepEqual(FFPLAY_ARGS, ['-nodisp', '-autoexit', '-hide_banner', '-loglevel', 'error', '-fflags', 'nobuffer', '-flags', 'low_delay',
    '-probesize', '32', '-analyzeduration', '0', '-f', 'f32le', '-sample_rate', '24000', '-ch_layout', 'mono', '-i', '-']);
  assert.equal(calls[0].opts.windowsHide, true);
  assert.notEqual(calls[0].opts.shell, true);
  // primed at spawn with whole packets of silence, so the device opens before the first piece
  assert.equal(s.primedSamples, 4096);
  assert.ok(isAligned(s.primedSamples));
  const s0 = ffplaySink({ spawnFn: fakeSpawn, primeSamples: 0 });
  assert.equal(s0.primedSamples, 0);
  const s1 = ffplaySink({ spawnFn: fakeSpawn, primeSamples: 1500 });
  assert.equal(s1.primedSamples, 2048, 'prime rounded up to whole packets');
  const r = await s.kill();
  assert.equal(typeof r.killMs, 'number');
  assert.equal(s.alive, false);
});

test('no player is open until prepare() or a write; pause defaults to 80 ms', () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make });
  assert.equal(f.sinks.length, 0);
  assert.equal(p.pauseMs, 80);
  p.prepare();
  p.prepare();
  assert.equal(f.sinks.length, 1, 'prepare starts one spare, and only one');
  p.close();
});

test('a write after prepare() plays on the spare; a write with no spare starts a fresh player', () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make });
  p.prepare();
  p.write(tone(2048, 0.5));
  assert.equal(f.sinks.length, 1);
  assert.equal(f.sinks[0].samples()[0], 0.5);
  const q = createPlayer({ makeSink: f.make });
  q.write(tone(2048, 0.25));
  assert.equal(f.sinks.length, 2, 'fresh player started on demand');
  assert.equal(f.sinks[1].samples()[0], 0.25);
  p.close(); q.close();
});

test('stop kills the current player and leaves one spare ready for the next reply', async () => {
  const f = fakeSinkFactory();
  let now = 0;
  const p = createPlayer({ makeSink: f.make, now: () => now });
  p.prepare();
  p.write(tone(24000, 0.1));
  const r = await p.stop();
  assert.equal(r.killMs, 1);
  assert.equal(f.sinks[0].killed, true);
  assert.equal(f.sinks.length, 2, 'a spare was started');
  assert.equal(p.bufferedMs(), 0);
  p.write(tone(2400, 0.5)); // goes to that spare, no leading silence
  assert.equal(f.sinks.length, 2);
  assert.equal(f.sinks[1].samples()[0], 0.5);
  p.close();
});

test('bufferedMs is what is still due to be heard, including the pause', () => {
  const f = fakeSinkFactory();
  let now = 0;
  const p = createPlayer({ makeSink: f.make, pauseMs: 0, now: () => now });
  assert.equal(p.bufferedMs(), 0);
  p.write(tone(24576, 0.1)); // 1024 ms, packet aligned
  assert.equal(p.bufferedMs(), 1024);
  now = 1000;
  assert.equal(p.bufferedMs(), 24);
  now = 2000;
  assert.equal(p.bufferedMs(), 0);
  p.close();
});

test('closeIdle closes every player once nothing has played or been prepared for idleCloseMs', async () => {
  const f = fakeSinkFactory();
  let now = 0;
  const p = createPlayer({ makeSink: f.make, pauseMs: 0, now: () => now, idleCloseMs: 120000 });
  p.prepare();
  p.write(tone(24576, 0.1)); // plays until 1024
  await p.stop(); // current killed, a spare prepared at t=0
  p.write(tone(24576, 0.1)); // spare plays 0..1024
  p.prepare(); // new spare
  assert.equal(f.sinks.filter((s) => s.alive).length, 2);
  now = 500;
  assert.equal(await p.closeIdle(), false, 'still playing');
  now = 1024 + 119000;
  assert.equal(await p.closeIdle(), false, 'idle less than 2 min');
  now = 1024 + 120000;
  assert.equal(await p.closeIdle(), true);
  assert.equal(f.sinks.filter((s) => s.alive).length, 0, 'no player left open');
  p.write(tone(10, 0.3));
  assert.equal(f.sinks.length, 4, 'next play starts a fresh player');
  p.close();
});

test('idle close runs by itself after idleCloseMs', async () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make, idleCloseMs: 30 });
  p.prepare();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(f.sinks[0].alive, false);
  p.close();
});

test('a dead current player is replaced by the spare, or a fresh one, on the next write', () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make });
  p.write(tone(10, 0.1));
  p.prepare();
  f.sinks[0].alive = false;
  p.write(tone(10, 0.2));
  assert.equal(f.sinks[1].samples()[0], Math.fround(0.2), 'spare took over');
  f.sinks[1].alive = false;
  p.write(tone(10, 0.3));
  assert.equal(f.sinks.length, 3);
  assert.equal(f.sinks[2].samples()[0], Math.fround(0.3));
  p.close();
});

test('close kills every player', async () => {
  const f = fakeSinkFactory();
  const p = createPlayer({ makeSink: f.make });
  p.write(tone(10, 0.1));
  p.prepare();
  await p.close();
  assert.ok(f.sinks.length === 2 && f.sinks.every((x) => x.killed));
});
