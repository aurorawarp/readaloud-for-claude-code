import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyVolume, createSpeaker, DEFAULTS, optOutOfPowerThrottling, trimSilence, TRIM_LEVELS } from '../speak.mjs';
import * as require_events from 'node:events';

test('defaults are af_heart at 1.35, full volume, fp32 on cpu', () => {
  assert.deepEqual(DEFAULTS, { voice: 'af_heart', speed: 1.35, volume: 1, dtype: 'fp32', device: 'cpu', trim: 'tight', keepEndMs: 30 });
});

test('volume scales samples and leaves the input untouched', () => {
  const src = Float32Array.from([0.5, -0.5, 1, -1, 0]);
  const half = applyVolume(src, 0.5);
  assert.deepEqual(Array.from(half), [0.25, -0.25, 0.5, -0.5, 0]);
  assert.deepEqual(Array.from(src), [0.5, -0.5, 1, -1, 0]);
  assert.ok(applyVolume(src, 0).every((x) => x === 0));
  assert.equal(applyVolume(src, 1), src, 'volume 1 returns the same samples, no copy');
});

test('volume is clamped to 0..1 and output to -1..1', () => {
  assert.deepEqual(Array.from(applyVolume(Float32Array.from([0.8]), 2)), [Math.fround(0.8)]);
  assert.deepEqual(Array.from(applyVolume(Float32Array.from([0.8]), -1)), [0]);
  assert.deepEqual(Array.from(applyVolume(Float32Array.from([1.5, -1.5]), 0.9)), [1, -1]);
});

function fakeTts(log, synthMs = 0) {
  return {
    async generate(text, opts) {
      log.push(['synth', text, opts.voice, opts.speed]);
      if (synthMs) await new Promise((r) => setTimeout(r, synthMs));
      return { audio: new Float32Array(text.length * 10).fill(0.5), sampling_rate: 24000 };
    },
  };
}
function fakePlayer(log) {
  return {
    write(s) { log.push(['write', s.length, s[0]]); return { startAt: 0, endAt: 0, leadMs: 0, underrun: false }; },
    async stop() { log.push(['stop']); return { killMs: 1 }; },
  };
}

test('speaker synthesizes and writes pieces in order with current settings', async () => {
  const log = [];
  const sp = createSpeaker({ tts: fakeTts(log), player: fakePlayer(log), volume: 0.5 });
  const res = await sp.speak(['one', 'three']);
  assert.deepEqual(log, [
    ['synth', 'one', 'af_heart', 1.35], ['write', 30, 0.25],
    ['synth', 'three', 'af_heart', 1.35], ['write', 50, 0.25],
  ]);
  assert.equal(res.pieces.length, 2);
  assert.equal(res.stopped, false);
  assert.ok(res.pieces.every((p) => typeof p.synthMs === 'number' && p.audioMs > 0));
});

test('settings changed mid-reply apply from the next piece', async () => {
  const log = [];
  const sp = createSpeaker({ tts: fakeTts(log), player: fakePlayer(log) });
  async function* pieces() { yield 'a'; sp.voice = 'bf_emma'; sp.speed = 1; sp.volume = 0.5; yield 'b'; }
  await sp.speak(pieces());
  assert.deepEqual(log[2], ['synth', 'b', 'bf_emma', 1]);
  assert.deepEqual(log[3], ['write', 10, 0.25]);
});

test('next piece is synthesized while the previous one plays (no wait on playback)', async () => {
  const log = [];
  const sp = createSpeaker({ tts: fakeTts(log), player: fakePlayer(log) });
  await sp.speak(['x', 'y', 'z']);
  // write of piece N is immediately followed by synth of N+1: nothing waits for playback to end
  assert.deepEqual(log.map((e) => e[0]), ['synth', 'write', 'synth', 'write', 'synth', 'write']);
});

test('stop cancels the remaining pieces and stops the player', async () => {
  const log = [];
  const sp = createSpeaker({ tts: fakeTts(log, 20), player: fakePlayer(log) });
  const run = sp.speak(['a', 'b', 'c', 'd']);
  await new Promise((r) => setTimeout(r, 30));
  await sp.stop();
  const res = await run;
  assert.equal(res.stopped, true);
  assert.ok(log.filter((e) => e[0] === 'write').length < 4);
  assert.ok(log.some((e) => e[0] === 'stop'));
  const afterStop = log.slice(log.findIndex((e) => e[0] === 'stop') + 1);
  assert.ok(!afterStop.some((e) => e[0] === 'write'), 'nothing written after stop');
});

test('empty pieces are skipped', async () => {
  const log = [];
  const sp = createSpeaker({ tts: fakeTts(log), player: fakePlayer(log) });
  await sp.speak(['', '  ', 'ok']);
  assert.deepEqual(log.filter((e) => e[0] === 'synth').map((e) => e[1]), ['ok']);
});

test('first piece of a reply is never reported as an underrun or given a lead', async () => {
  const log = [];
  const player = { write() { return { startAt: 0, endAt: 0, leadMs: -5000, underrun: true }; }, async stop() {} };
  const sp = createSpeaker({ tts: fakeTts(log), player });
  const res = await sp.speak(['a', 'b']);
  assert.deepEqual(res.pieces.map((p) => p.underrun), [false, true]);
  assert.equal(res.pieces[0].leadMs, null);
  assert.equal(typeof res.pieces[1].leadMs, 'number');
});

test('power throttling opt-out: Windows runs one hidden powershell, no shell, for this pid', async () => {
  const calls = [];
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const { EventEmitter } = require_events;
    const cp = new EventEmitter();
    cp.stdout = new EventEmitter();
    setImmediate(() => { cp.stdout.emit('data', 'True\n'); cp.emit('exit', 0); });
    return cp;
  };
  assert.equal(await optOutOfPowerThrottling({ pid: 1234, platform: 'win32', spawnFn: fakeSpawn }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'powershell');
  assert.equal(calls[0].opts.windowsHide, true);
  assert.notEqual(calls[0].opts.shell, true);
  const enc = calls[0].args[calls[0].args.indexOf('-EncodedCommand') + 1];
  const script = Buffer.from(enc, 'base64').toString('utf16le');
  assert.match(script, /SetProcessInformation/);
  assert.match(script, /1234/);
  assert.equal(await optOutOfPowerThrottling({ pid: 1, platform: 'linux', spawnFn: () => assert.fail('no spawn off Windows') }), false);
});

// A clip like Kokoro's: digital silence, a soft onset, loud speech, a soft decay, digital silence.
// Levels: soft = 0.001 (-60 dB: kept by gentle, cut by tight), loud = 0.3.
function clip() {
  const x = new Float32Array(24000); // 1 s
  x.fill(0.001, 4800, 5280);     // 200-220 ms soft onset
  x.fill(0.3, 5280, 12000);      // 220-500 ms speech (with an inner pause below)
  x.fill(0, 7200, 9600);         // 300-400 ms pause inside the sentence: never touched
  x.fill(0.001, 12000, 12960);   // 500-540 ms soft decay
  return x;
}

test('trim levels: off keeps the padding, gentle cuts below -66 dB, tight below -50 dB', () => {
  assert.equal(TRIM_LEVELS.off, null);
  assert.ok(Math.abs(20 * Math.log10(TRIM_LEVELS.gentle) + 66) < 0.1);
  assert.ok(Math.abs(20 * Math.log10(TRIM_LEVELS.tight) + 50) < 0.1);
  const x = clip();
  assert.equal(trimSilence(x, { level: 'off' }), x);
  // gentle: soft onset/decay are above -66 dB -> kept; start keeps 10 ms (240), end keeps 30 ms (720)
  const g = trimSilence(x, { level: 'gentle', keepEndMs: 30 });
  assert.equal(g.length, (12960 - 4800) + 240 + 720 - 1);
  // tight: soft onset/decay are below -50 dB -> cut back to the loud part
  const t = trimSilence(x, { level: 'tight', keepEndMs: 30 });
  assert.equal(t.length, (12000 - 5280) + 240 + 720 - 1);
  assert.equal(t[240], Math.fround(0.3), 'speech starts after exactly 10 ms kept');
});

test('keepEndMs sets the tail kept after the last loud sample; inner pauses are untouched', () => {
  const x = clip();
  const lens = [0, 30, 100, 200].map((k) => trimSilence(x, { level: 'tight', keepEndMs: k }).length);
  assert.deepEqual(lens, [0, 30, 100, 200].map((k) => 6720 + 240 + Math.round(k * 24) - 1));
  const t = trimSilence(x, { level: 'tight', keepEndMs: 0 });
  let zeros = 0; for (const v of t) if (v === 0) zeros++;
  assert.equal(zeros, 2400, 'the whole 100 ms pause inside the sentence is kept');
  assert.deepEqual(Array.from(trimSilence(new Float32Array(100), { level: 'tight' })), []);
});

test('speaker trims tight with 30 ms by default; trim and keepEndMs apply from the next piece', async () => {
  const tts = { async generate() { return { audio: clip(), sampling_rate: 24000 }; } };
  const lens = [];
  const player = { write(s) { lens.push(s.length); return {}; }, async stop() {} };
  const sp = createSpeaker({ tts, player });
  async function* pieces() { yield 'a'; sp.trim = 'gentle'; yield 'b'; sp.trim = 'off'; yield 'c'; sp.trim = 'tight'; sp.keepEndMs = 100; yield 'd'; }
  await sp.speak(pieces());
  assert.deepEqual(lens, [6720 + 240 + 720 - 1, 8160 + 240 + 720 - 1, 24000, 6720 + 240 + 2400 - 1]);
});

// Player stand-in that plays in real time: bufferedMs is what is still due to be heard.
function realtimePlayer(log) {
  let end = 0;
  return {
    bufferedMs: () => Math.max(0, end - performance.now()),
    write(s) {
      const t = performance.now(), underrun = end > 0 && t > end;
      const startAt = Math.max(t, end); end = startAt + (s.length * 1000) / 24000;
      log.push(['write', t]);
      return { startAt, endAt: end, underrun };
    },
    async stop() { end = 0; log.push(['stop']); },
  };
}

test('far ahead: synthesis runs back to back, the queue holds several finished pieces, never runs dry', async () => {
  // each piece plays 100 ms and takes 20 ms to make (5x faster than playback, like Kokoro)
  const tts = { async generate() { await new Promise((r) => setTimeout(r, 20)); return { audio: new Float32Array(2400).fill(0.5), sampling_rate: 24000 }; } };
  const log = [];
  const sp = createSpeaker({ tts, player: realtimePlayer(log), trim: 'off', feedAheadMs: 60 });
  const res = await sp.speak(Array.from({ length: 8 }, (_, i) => 'p' + i));
  assert.equal(res.pieces.length, 8);
  assert.ok(res.pieces.slice(1).every((p) => !p.underrun), 'no piece started after playback ran dry');
  assert.ok(res.pieces.slice(1).every((p) => p.leadMs > 0), 'every piece ready before the previous one ended');
  assert.ok(Math.max(...res.pieces.map((p) => p.aheadOfPlayback)) >= 3, 'made more than one piece ahead of playback');
  assert.ok(Math.max(...res.pieces.map((p) => p.queuedAfterWrite)) >= 2, 'queue held several finished pieces');
  // all 8 were made long before the last was written (not one at a time)
  assert.ok(res.pieces[7].readyAt < res.pieces[4].writeAt);
});

test('stop clears the queue and cancels pending synthesis', async () => {
  let made = 0;
  const tts = { async generate() { await new Promise((r) => setTimeout(r, 10)); made++; return { audio: new Float32Array(4800).fill(0.5), sampling_rate: 24000 }; } };
  const log = [];
  const sp = createSpeaker({ tts, player: realtimePlayer(log), trim: 'off', feedAheadMs: 50 });
  const run = sp.speak(Array.from({ length: 30 }, (_, i) => 'p' + i));
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(sp.queued >= 2, 'pieces were waiting in the queue');
  await sp.stop();
  assert.equal(sp.queued, 0);
  const res = await run;
  assert.equal(res.stopped, true);
  const madeAtStop = made;
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(made <= madeAtStop + 1, 'at most the one in-flight synthesis finishes after stop');
  const afterStop = log.slice(log.findIndex((e) => e[0] === 'stop') + 1);
  assert.equal(afterStop.length, 0, 'nothing written after stop');
});

test('F10: a piece Kokoro throws on is skipped and logged; the next piece plays; a failing piece source ends the reply', async () => {
  const log = [], errs = [];
  const tts = fakeTts(log);
  const generate = tts.generate;
  tts.generate = async (text, o) => { if (text === 'bad') throw new Error('ort failed'); return generate(text, o); };
  const sp = createSpeaker({ tts, player: fakePlayer(log), log: (m) => errs.push(m) });
  const res = await sp.speak(['one', 'bad', 'three']);
  assert.deepEqual(res.pieces.map((p) => p.text), ['one', 'three']);
  assert.ok(errs.some((m) => /ort failed/.test(m)));
  async function* broken() { yield 'four'; throw new Error('source broke'); }
  const res2 = await sp.speak(broken());
  assert.deepEqual(res2.pieces.map((p) => p.text), ['four']);
  assert.ok(errs.some((m) => /source broke/.test(m)));
});
