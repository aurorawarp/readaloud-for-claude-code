// Step 1 player gate bench. Plays test signals and real Kokoro speech through player.mjs while
// recording the default speaker's output (WASAPI loopback via test/loopback-capture.py), then
// measures audible start, join gaps, clicks and stop time from the recording.
//
// node test/bench-player.mjs --model-dir <transformers cache dir> --python <python with soundcard>
//   [--sections latency,fresh,gaps,speech,stop] [--trials 5] [--pause 80] [--out <dir>]
//   [--speech-configs tight:30,gentle:30,off:30,tight:0,tight:100]   trim level:keep-at-end ms
//   [--idle-min N]          also test sinks left idle N minutes (use --sections none for only that)
//   [--power-throttling]    leave Windows power throttling on for the Kokoro run
// Env fallbacks: READALOUD_MODEL_DIR, READALOUD_PYTHON. The python needs: pip install soundcard numpy
// Without a python the audible criteria are reported as not measurable and only software timings
// (kill -> exit, synth-ahead margins) are given. Other audio playing on the machine is tolerated.

import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPlayer, ffplaySink, SAMPLE_RATE } from '../player.mjs';
import { loadKokoro, createSpeaker, trimSilence } from '../speak.mjs';
import { chirp, upsample2, highpass, locate, locateFirst, sampleClock, lastMatch, stats } from './bench-lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({
  options: {
    'model-dir': { type: 'string', default: process.env.READALOUD_MODEL_DIR },
    python: { type: 'string', default: process.env.READALOUD_PYTHON },
    sections: { type: 'string', default: 'latency,fresh,gaps,speech,stop' },
    trials: { type: 'string', default: '5' },
    'idle-min': { type: 'string', default: '0' },
    pause: { type: 'string', default: '80' },
    'speech-configs': { type: 'string', default: 'tight:30,gentle:30,off:30,tight:0,tight:100' },
    'power-throttling': { type: 'boolean', default: false },
    out: { type: 'string', default: join(tmpdir(), 'readaloud-bench') },
  },
});
const sections = new Set(opt.sections.split(','));
const TRIALS = Number(opt.trials), PAUSE = Number(opt.pause), IDLE_MIN = Number(opt['idle-min']);
mkdirSync(opt.out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wall = (pn) => performance.timeOrigin + pn;
const r1 = (x) => (x == null || !Number.isFinite(x) ? x : Math.round(x * 10) / 10);
const results = {};

function fade(x, ms = 5) {
  const n = Math.round((ms * SAMPLE_RATE) / 1000);
  for (let i = 0; i < n; i++) { const g = i / n; x[i] *= g; x[x.length - 1 - i] *= g; }
  return x;
}
// Test signals sit above most speech/music energy, and both sides are high-passed before matching,
// because other audio may be playing and loopback is recorded after the system volume.
const PING = fade(chirp(150, 1500, 9000, 0.3));
const tplOf = (x24) => highpass(upsample2(x24));
const PING48 = tplOf(PING);

// ---- loopback recorder ----------------------------------------------------------------------
async function startRecorder(tag) {
  if (!opt.python) return null;
  const raw = join(opt.out, `${tag}.f32`), meta = join(opt.out, `${tag}.json`);
  const cp = spawn(opt.python, [join(here, 'loopback-capture.py'), raw, meta], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const lines = [];
  let waiter = null, buf = '';
  cp.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); lines.push(l); waiter?.(); }
  });
  const next = async (prefix) => {
    for (;;) {
      const k = lines.findIndex((l) => l.startsWith(prefix));
      if (k >= 0) return lines.splice(k, 1)[0];
      await new Promise((r) => (waiter = r));
    }
  };
  await next('ready');
  // clock offset python - node, from the ping with the shortest round trip
  let bestRtt = Infinity, offset = 0;
  for (let i = 0; i < 15; i++) {
    const a = wall(performance.now());
    cp.stdin.write('p\n');
    const t = Number((await next('t ')).slice(2));
    const b = wall(performance.now());
    if (b - a < bestRtt) { bestRtt = b - a; offset = t - (a + b) / 2; }
  }
  await sleep(300);
  return {
    offset, rtt: bestRtt,
    toPy: (pn) => wall(pn) + offset,
    async stop() {
      cp.stdin.write('q\n');
      await next('done');
      const b = readFileSync(raw);
      const rec = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
      const m = JSON.parse(readFileSync(meta, 'utf8'));
      const clock = sampleClock(m.blocks, m.rate);
      const idxAt = (tpy) => { const blk = m.blocks.find(([t]) => t >= tpy); return blk ? blk[1] : rec.length; };
      return { raw: rec, rec: highpass(rec), rate: m.rate, clock, idxAt, speaker: m.speaker };
    },
  };
}

// Where the signal written at pn (performance.now) appears in the recording. Anchored on the
// template's last 60 ms (survives a lost start), then each 15 ms segment is checked so a cut-off
// start shows up as lostMs. ms = where the signal's first sample sits, relative to the write;
// audibleMs = ms + lostMs = when its first intact audio was heard.
function onsetAfter(cap, rec, pn, tpl = PING48, searchMs = 1500) {
  const tpy = cap.toPy(pn), R = rec.rate;
  const from = rec.idxAt(tpy - 100) - R * 0.05;
  const to = rec.idxAt(tpy + searchMs);
  const tailOff = tpl.length - Math.round(0.06 * R);
  const tail = locate(rec.rec, tpl.subarray(tailOff), from + tailOff, to + tailOff);
  const idx = tail.idx - tailOff;
  const seg = Math.round(0.015 * R);
  const segScores = [];
  for (let o = 0; o + seg <= tpl.length; o += seg) segScores.push(locate(rec.rec, tpl.subarray(o, o + seg), idx + o - 2, idx + o + 2).score);
  // a segment counts as lost when it matches far worse than the (always intact) last 60 ms
  const ref = segScores.slice(-4).reduce((a, b) => a + b, 0) / 4;
  let lost = 0;
  for (const sc of segScores) { if (sc >= 0.5 * ref) break; lost += seg; }
  for (let i = 0; i < segScores.length; i++) segScores[i] = Math.round(segScores[i] * 100) / 100;
  const ms = rec.clock(idx) - tpy, lostMs = (lost * 1000) / R;
  return { ms, lostMs, audibleMs: ms + lostMs, idx, score: tail.score, segScores };
}
const onsetRow = (v) => ({ audibleMs: v.map((x) => r1(x.audibleMs)), lostStartMs: v.map((x) => r1(x.lostMs)), signalAtMs: v.map((x) => r1(x.ms)), anchorScore: v.map((x) => r1(x.score * 100) / 100), segScores: v.map((x) => x.segScores.join(' ')), ...mapStats(v.map((x) => x.audibleMs)) });

// ---- (a) audible start -------------------------------------------------------------------------
async function benchLatency() {
  const cap = await startRecorder('latency');
  const runs = { spare_unprimed: [], spare_primed: [], reused_after_3s: [] };
  const events = [];
  for (const [name, primeSamples] of [['spare_unprimed', 0], ['spare_primed', undefined]]) {
    const p = createPlayer({ pauseMs: PAUSE, makeSink: () => ffplaySink({ primeSamples }) });
    p.prepare();
    await sleep(2000);
    for (let i = 0; i < TRIALS; i++) {
      const t = performance.now(); p.write(PING); events.push({ name, t });
      await sleep(3000);
      if (name === 'spare_unprimed') { const t2 = performance.now(); p.write(PING); events.push({ name: 'reused_after_3s', t: t2 }); await sleep(1500); }
      await p.stop(); await sleep(2000);
    }
    await p.close();
  }
  if (!cap) { results.latency = 'not measurable: no loopback capture'; return; }
  const rec = await cap.stop();
  for (const e of events) runs[e.name].push(onsetAfter(cap, rec, e.t));
  results.latency = Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, onsetRow(v)]));
  results.capture = { speaker: rec.speaker, clockOffsetMs: r1(cap.offset), syncRttMs: r1(cap.rtt) };
}
const mapStats = (xs) => { const s = stats(xs); return { min: r1(s.min), median: r1(s.median), max: r1(s.max) }; };

// ---- fresh ffplay per reply ------------------------------------------------------------------
async function benchFresh() {
  const cap = await startRecorder('fresh');
  const ev = { fresh_primed: [], fresh_unprimed: [] };
  for (let i = 0; i < TRIALS; i++) {
    for (const [name, primeSamples] of [['fresh_unprimed', 0], ['fresh_primed', undefined]]) {
      const t = performance.now();
      const p = createPlayer({ pauseMs: PAUSE, makeSink: () => ffplaySink({ primeSamples }) });
      p.write(PING);
      ev[name].push(t);
      await sleep(2000);
      await p.close();
      await sleep(500);
    }
  }
  if (!cap) { results.fresh = 'not measurable: no loopback capture'; return; }
  const rec = await cap.stop();
  results.fresh_spawn_to_audible = Object.fromEntries(Object.entries(ev).map(([k, ts]) => [k, onsetRow(ts.map((t) => onsetAfter(cap, rec, t)))]));
}

// Places each written piece in the recording; returns gaps between consecutive pieces.
function placePieces(rec, cap, writes, pauseMs) {
  const R = rec.rate, places = [];
  for (let k = 0; k < writes.length; k++) {
    const w = writes[k], up = tplOf(w.samples);
    const lead = Math.max(0, firstAbove(up, 0.002) - Math.round(0.01 * R));
    const tpl = up.subarray(lead, Math.min(up.length, lead + Math.round(0.25 * R)));
    let from, to;
    if (k === 0) { const a = rec.idxAt(cap.toPy(w.t) - 100) - R * 0.05; from = a; to = rec.idxAt(cap.toPy(w.t) + 1500); }
    else { const exp = places[k - 1].start + writes[k - 1].samples.length * 2 + Math.round((pauseMs * R) / 1000) + lead; from = exp - 0.15 * R; to = exp + 0.15 * R; }
    const hit = (k === 0 ? locateFirst : locate)(rec.rec, tpl, from, to);
    places.push({ start: hit.idx - lead, score: hit.score, len: up.length });
  }
  const gaps = [];
  for (let k = 1; k < places.length; k++) gaps.push(((places[k].start - (places[k - 1].start + places[k - 1].len)) * 1000) / R);
  return { places, gaps };
}
function firstAbove(x, th) { for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > th) return i; return 0; }
function lastAbove(x, th) { for (let i = x.length - 1; i >= 0; i--) if (Math.abs(x[i]) > th) return i; return x.length - 1; }
// Click check for joins whose source is exactly silent: peak of the recording inside each join
// (margins excluded) in dB relative to the signal peak. A click would sit near 0 dB.
function joinSilenceDb(rec, places, marginMs = 6) {
  const m = Math.round((marginMs * rec.rate) / 1000);
  const peak = (a, b) => { let x = 0; for (let i = Math.max(0, a); i < b; i++) x = Math.max(x, Math.abs(rec.raw[i])); return x; };
  let sig = 0;
  for (const p of places) sig = Math.max(sig, peak(p.start, p.start + p.len));
  return places.slice(1).map((p, j) => r1(20 * Math.log10(Math.max(peak(places[j].start + places[j].len + m, p.start - m), 1e-9) / sig)));
}
function recordingWrites(player) {
  const writes = [];
  const orig = player.write.bind(player);
  player.write = (samples) => { const t = performance.now(); const w = orig(samples); writes.push({ t, samples, ...w }); return w; };
  return writes;
}

// ---- (b) gaps and clicks, synthetic pieces ------------------------------------------------------
async function benchGaps() {
  const cap = await startRecorder('gaps');
  const piece = fade(chirp(400, 1500, 9000, 0.25));
  const variants = {};
  for (const mode of ['all_at_once', 'paced_300ms_ahead']) {
    const p = createPlayer({ pauseMs: PAUSE });
    p.prepare();
    const writes = recordingWrites(p);
    await sleep(1500);
    for (let k = 0; k < 10; k++) {
      if (mode === 'paced_300ms_ahead' && k > 0) {
        const wait = writes[k - 1].endAt - 300 - performance.now();
        if (wait > 0) await sleep(wait);
      }
      p.write(piece);
    }
    await sleep(writes.at(-1).endAt - performance.now() + 800);
    await p.close();
    variants[mode] = writes;
  }
  if (!cap) { results.gaps = 'not measurable: no loopback capture'; return; }
  const rec = await cap.stop();
  results.gaps = {};
  for (const [mode, writes] of Object.entries(variants)) {
    const { places, gaps } = placePieces(rec, cap, writes, PAUSE);
    const silence = joinSilenceDb(rec, places);
    results.gaps[mode] = {
      gapMs: gaps.map(r1), maxDevMs: r1(Math.max(...gaps.map((g) => Math.abs(g - PAUSE)))),
      matchScoreMin: r1(Math.min(...places.map((p) => p.score)) * 100) / 100,
      joinSilencePeakDbMax: Math.max(...silence),
    };
  }
}

// ---- (b) real speech: 10 Kokoro sentences, synth-ahead margins (M10), M7 duration ----------
// 12 sentences, the 3rd to 6th over 30 words (M10b): long pieces early test the synth-ahead margin.
const SENTENCES = [
  'I finished the player bench.',
  'The audio starts quickly and the joins sound clean.',
  'Look at the table in my reply; the first row shows the live version wins sixty two percent, the second row shows the replay version close behind it, and the last rows compare the older tests.',
  'I changed two files, the player and the speaker, so that every sentence is made as far ahead as the voice model can manage while the earlier sentences are still playing out loud.',
  'The spare player now starts only when you send a prompt, and it closes again two minutes after the last reply, so nothing keeps an audio stream open while you are away from the desk.',
  'Stopping takes only a few milliseconds, and when you type a new prompt the queue of finished sentences is cleared at once, together with anything the voice model was still working on.',
  'Kokoro makes each sentence about six times faster than it plays.',
  'So the next sentence is always ready before the last one ends.',
  'The pause between sentences is now eighty milliseconds.',
  'Tight trimming cuts the quiet padding around each sentence.',
  'There is one thing left to decide.',
  'Should the default stay tight, or move to gentle?',
];
const M7_SENTENCE = 'Look at the table; the first row shows the live version wins sixty two percent, and the rest compare the tests.';
const dbfs = (x) => r1(20 * Math.log10(Math.max(x, 1e-9)));

// What tight cuts that gentle keeps at the end of each sentence: duration and level (dBFS) of the
// removed tail, plus the 10 ms RMS envelope (dBFS) of gentle's last 150 ms, '|' where tight ends.
function tightVsGentleEnd(audio, keepEndMs) {
  const g = trimSilence(audio, { level: 'gentle', keepEndMs }), t = trimSilence(audio, { level: 'tight', keepEndMs });
  const gEnd = g.byteOffset / 4 + g.length, tEnd = t.byteOffset / 4 + t.length;
  let pk = 0, e = 0;
  for (let i = tEnd; i < gEnd; i++) { pk = Math.max(pk, Math.abs(audio[i])); e += audio[i] ** 2; }
  const env = [];
  let marked = false;
  for (let o = Math.max(g.byteOffset / 4, gEnd - 3600); o + 240 <= gEnd; o += 240) {
    let x = 0;
    for (let i = o; i < o + 240; i++) x += audio[i] ** 2;
    const mark = !marked && o >= tEnd ? '|' : '';
    if (mark) marked = true;
    env.push(mark + Math.round(10 * Math.log10(x / 240 + 1e-12)));
  }
  return {
    cutMs: r1(((gEnd - tEnd) * 1000) / SAMPLE_RATE),
    cutPeakDbfs: gEnd > tEnd ? dbfs(pk) : null,
    cutRmsDbfs: gEnd > tEnd ? dbfs(Math.sqrt(e / (gEnd - tEnd))) : null,
    endEnvelopeDbfs: env.join(' '),
  };
}

async function speakOnce(tts, trim, keepEndMs) {
  const cap = await startRecorder(`speech-${trim}-${keepEndMs}`);
  const player = createPlayer({ pauseMs: PAUSE });
  player.prepare();
  const writes = recordingWrites(player);
  const sp = createSpeaker({ tts, player, trim, keepEndMs });
  const raw = [];
  const gen = tts.generate.bind(tts);
  tts.generate = async (text, o) => { const a = await gen(text, o); raw.push(a.audio); return a; };
  await sleep(1500);
  const res = await sp.speak(SENTENCES);
  tts.generate = gen;
  await sleep(writes.at(-1).endAt - performance.now() + 800);
  await player.close();
  const TH = 0.01; // "heard" = above -40 dBFS
  const pieces = res.pieces.map((p, k) => ({
    words: p.text.split(/\s+/).length, synthMs: Math.round(p.synthMs), audioMs: Math.round(p.audioMs),
    leadMs: p.leadMs == null ? null : Math.round(p.leadMs), underrun: p.underrun,
    aheadOfPlayback: p.aheadOfPlayback, queuedAfterWrite: p.queuedAfterWrite,
    quietStartMs: Math.round((firstAbove(writes[k].samples, TH) * 1000) / SAMPLE_RATE),
    quietEndMs: Math.round(((writes[k].samples.length - 1 - lastAbove(writes[k].samples, TH)) * 1000) / SAMPLE_RATE),
  }));
  const out = { trim, keepEndMs, pieces, tightVsGentleEnd: trim === 'tight' ? raw.map((a) => tightVsGentleEnd(a, keepEndMs)) : undefined };
  if (!cap) { out.audible = 'not measurable: no loopback capture'; return out; }
  const rec = await cap.stop();
  const { places, gaps } = placePieces(rec, cap, writes, PAUSE);
  // Click check: peak of the recording in the quiet part of each join vs the speech peak, next to
  // the same measure on the second before speech started (background floor).
  const R = rec.rate;
  const peak = (a, b) => { let m = 0; for (let i = Math.max(0, a); i < b; i++) m = Math.max(m, Math.abs(rec.raw[i])); return m; };
  let speechPeak = 0;
  for (const p of places) speechPeak = Math.max(speechPeak, peak(p.start, p.start + p.len));
  const rel = (x) => r1(20 * Math.log10(Math.max(x, 1e-9) / speechPeak));
  const joinPeak = places.slice(1).map((p, j) => {
    const a = places[j].start + places[j].len - Math.round((Math.max(0, pieces[j].quietEndMs - 5) * R) / 1000);
    const b = p.start + Math.round((Math.max(0, pieces[j + 1].quietStartMs - 5) * R) / 1000);
    return b > a ? rel(peak(a, b)) : null;
  });
  const first = rec.clock(places[0].start) - cap.toPy(writes[0].t);
  out.audible = {
    firstWriteToAudioMs: r1(first),
    firstWordHeardMs: r1(first + pieces[0].quietStartMs),
    pauseDeviationMs: gaps.map((g) => r1(g - PAUSE)),
    heardJoinMs: gaps.map((g, k) => r1(g + pieces[k].quietEndMs + pieces[k + 1].quietStartMs)),
    matchScoreMin: r1(Math.min(...places.map((p) => p.score)) * 100) / 100,
    joinPeakDbRelSpeech: joinPeak,
    backgroundFloorDbRelSpeech: rel(peak(places[0].start - R, places[0].start)),
  };
  return out;
}

async function benchSpeech() {
  if (!opt['model-dir']) { results.speech = 'skipped: no --model-dir'; return; }
  const t0 = performance.now();
  const tts = await loadKokoro({ modelDir: opt['model-dir'], powerThrottling: opt['power-throttling'] });
  results.kokoro_load_ms = Math.round(performance.now() - t0);
  results.power_throttling_opt_out = tts.throttlingOptOut;
  const m7 = await tts.generate(M7_SENTENCE, { voice: 'af_heart', speed: 1.35 });
  results.m7_21word_untrimmed_ms = Math.round((m7.audio.length * 1000) / m7.sampling_rate);
  results.speech = [];
  for (const c of opt['speech-configs'].split(',')) {
    const [trim, keep] = c.split(':');
    console.error(`   speech ${trim} keep ${keep}`);
    results.speech.push(await speakOnce(tts, trim, Number(keep)));
  }
}

// ---- (c) stop ----------------------------------------------------------------------------------
async function benchStop() {
  const cap = await startRecorder('stop');
  const long = fade(chirp(3000, 1500, 9000, 0.25));
  const p = createPlayer({ pauseMs: PAUSE });
  p.prepare();
  await sleep(2000);
  const ev = [];
  for (let i = 0; i < TRIALS; i++) {
    const tw = performance.now(); p.write(long);
    await sleep(1200);
    const ts = performance.now();
    const { killMs } = await p.stop();
    ev.push({ tw, ts, killMs, promotedAt: performance.now() });
    await sleep(2500);
  }
  await p.close();
  const kill = ev.map((e) => e.killMs);
  results.stop = { killToExitMs: kill.map(r1), ...mapStats(kill) };
  if (!cap) { results.stop.audible = 'not measurable: no loopback capture'; return; }
  const rec = await cap.stop();
  const src48 = tplOf(long);
  const aud = ev.map((e) => {
    const on = onsetAfter(cap, rec, e.tw, src48.subarray(0, 7200));
    const end = lastMatch(rec.rec, src48, on.idx, 10, rec.rate);
    return rec.clock(end) - cap.toPy(e.ts);
  });
  results.stop.audible = { stopCallToSilenceMs: aud.map(r1), ...mapStats(aud) };
}

// ---- idle spare ----------------------------------------------------------------------------------
async function benchIdle() {
  const players = {
    idle_unprimed: createPlayer({ pauseMs: PAUSE, idleCloseMs: 0, makeSink: () => ffplaySink({ primeSamples: 0 }) }),
    idle_primed: createPlayer({ pauseMs: PAUSE, idleCloseMs: 0 }),
    idle_used: createPlayer({ pauseMs: PAUSE, idleCloseMs: 0 }),
  };
  players.idle_unprimed.prepare();
  players.idle_primed.prepare();
  await sleep(1500);
  players.idle_used.write(PING);
  console.error(`idle: waiting ${IDLE_MIN} min`);
  await sleep(IDLE_MIN * 60000);
  const cap = await startRecorder('idle');
  const ev = [];
  for (const [name, p] of Object.entries(players)) {
    const alive = p.current.alive;
    const t = performance.now(); p.write(PING); ev.push({ name, t, alive });
    await sleep(2000);
  }
  await Promise.all(Object.values(players).map((p) => p.close()));
  if (!cap) { results.idle = 'not measurable: no loopback capture'; return; }
  const rec = await cap.stop();
  results.idle = { minutes: IDLE_MIN, ...Object.fromEntries(ev.map((e) => { const o = onsetAfter(cap, rec, e.t); return [e.name, { alive: e.alive, audibleMs: r1(o.audibleMs), lostStartMs: r1(o.lostMs), anchorScore: r1(o.score * 100) / 100 }]; })) };
}

const order = [['fresh', benchFresh], ['latency', benchLatency], ['gaps', benchGaps], ['speech', benchSpeech], ['stop', benchStop]];
if (IDLE_MIN > 0) sections.add('idle'), order.push(['idle', benchIdle]);
for (const [name, fn] of order) {
  if (!sections.has(name)) continue;
  console.error(`-- ${name}`);
  await fn();
}
results.at = new Date().toISOString();
const file = join(opt.out, `bench-player-${Date.now()}.json`);
writeFileSync(file, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
console.error(`saved ${file}`);
process.exit(0);
