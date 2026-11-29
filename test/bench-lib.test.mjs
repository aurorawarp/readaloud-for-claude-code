import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chirp, upsample2, locate, locateFirst, sampleClock, lastMatch } from './bench-lib.mjs';

function noise(n, amp, seed = 1) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; x[i] = amp * ((seed / 2 ** 32) * 2 - 1); }
  return x;
}

test('locate finds a chirp under background noise at the exact sample', () => {
  const src = upsample2(chirp(100, 800, 5000, 0.3));
  const rec = noise(48000, 0.05);
  for (let i = 0; i < src.length; i++) rec[12345 + i] += src[i];
  const r = locate(rec, src, 10000, 20000);
  assert.equal(r.idx, 12345);
  assert.ok(r.score > 0.8);
});

test('sampleClock removes arrival jitter using the lower envelope', () => {
  const rate = 48000, blocks = [];
  for (let k = 1; k <= 200; k++) blocks.push([1000 + (k * 240 * 1000) / rate + (k % 3) * 4, k * 240]);
  const t = sampleClock(blocks, rate);
  assert.ok(Math.abs(t(4800) - 1100) < 0.01);
});

test('lastMatch finds where an aligned source stops', () => {
  const rate = 48000, src = upsample2(chirp(1000, 800, 5000, 0.3));
  const rec = noise(96000, 0.02);
  for (let i = 0; i < 24000; i++) rec[1000 + i] += src[i]; // cut after 500 ms
  const end = lastMatch(rec, src, 1000, 10, rate);
  assert.ok(Math.abs(end - 25000) <= 480, `end ${end}`);
});

test('locateFirst picks the earliest of several equal matches', () => {
  const src = upsample2(chirp(100, 800, 5000, 0.3));
  const rec = noise(48000, 0.02);
  for (const at of [9000, 20000, 31000]) for (let i = 0; i < src.length; i++) rec[at + i] += src[i] * (at === 31000 ? 1.05 : 1);
  assert.equal(locateFirst(rec, src, 0, 40000).idx, 9000);
});
