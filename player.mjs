// Gapless PCM player. One long-running sink (ffplay reading raw f32le from stdin) plays every
// piece of a reply; the pause between pieces is written as silence, so the audio device is never
// reopened mid-reply. A spare started by prepare() plays the next reply within ~15 ms.
//
// Sink interface (an ffplay process today; a naudiodon stream could implement the same):
//   { alive: boolean, write(buf: Buffer): void, kill(): Promise<{ killMs: number }> }
//
// Two ffplay behaviours measured by test/bench-player.mjs shape this file:
// - ffmpeg's raw PCM demuxer reads fixed 1024-sample packets and holds a partial one until more
//   bytes arrive, so every write ends on a packet boundary (the pause after a piece absorbs it).
// - the first ~80 ms of the first audio an ffplay receives is lost while it opens the device, so
//   each sink is primed with silence at spawn.

import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { createRing, ringWrite, ringClear } from './lib/ring.mjs';

export const SAMPLE_RATE = 24000;
export const PACKET_SAMPLES = 1024;
export const PRIME_SAMPLES = 4096;
const ceilPackets = (n) => Math.ceil(n / PACKET_SAMPLES) * PACKET_SAMPLES;

export const FFPLAY_ARGS = [
  // -autoexit: quit when the input ends, so a daemon that dies or restarts never leaves ffplay running
  '-nodisp', '-autoexit', '-hide_banner', '-loglevel', 'error',
  '-fflags', 'nobuffer', '-flags', 'low_delay', '-probesize', '32', '-analyzeduration', '0',
  '-f', 'f32le', '-sample_rate', String(SAMPLE_RATE), '-ch_layout', 'mono', '-i', '-',
];

export function silence(ms, rate = SAMPLE_RATE) {
  return new Float32Array(Math.round((ms * rate) / 1000));
}

const toBuffer = (f32) => Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);

// primeSamples of silence (rounded up to whole packets) are written at spawn, so ffplay opens the
// audio device on silence instead of on the first real piece.
export function ffplaySink({ command = 'ffplay', spawnFn = spawn, primeSamples = PRIME_SAMPLES, onError } = {}) {
  const spawnedAt = performance.now();
  const cp = spawnFn(command, FFPLAY_ARGS, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  let exitResolve;
  const exited = new Promise((r) => (exitResolve = r));
  const sink = {
    alive: true,
    pid: cp.pid,
    primedSamples: ceilPackets(Math.max(0, primeSamples)),
    spawnedAt,
    exited,
    get stderr() { return stderr; },
    write(buf) {
      if (!sink.alive || cp.stdin.destroyed) return;
      cp.stdin.write(buf);
    },
    async kill() {
      const t = performance.now();
      if (sink.alive) {
        sink.alive = false;
        // close its input, then force it: a plain SIGTERM can be ignored while ffplay holds the device
        try { cp.stdin.end(); } catch {}
        cp.kill('SIGKILL');
      }
      await exited;
      return { killMs: performance.now() - t };
    },
  };
  cp.stderr?.on('data', (d) => { if (stderr.length < 4000) stderr += d; });
  cp.stdin.on('error', () => {}); // EPIPE after kill or crash; exit handler reports it
  cp.on('error', (err) => { sink.alive = false; exitResolve(); onError?.(err); });
  cp.on('exit', (code) => {
    const unexpected = sink.alive;
    sink.alive = false;
    exitResolve(code);
    if (unexpected) onError?.(new Error(`ffplay exited (${code}): ${stderr.trim().slice(0, 300)}`));
  });
  if (sink.primedSamples) sink.write(toBuffer(new Float32Array(sink.primedSamples)));
  return sink;
}

// The built-in output (@echogarden/audio-io: precompiled for Windows, macOS and Linux, so no FFmpeg
// is needed). The device pulls 16-bit samples through a callback; written pieces are queued and
// handed over as it asks, with silence whenever the queue is empty. Opening is async, so writes
// made before it opens are kept and play once it is open.
export function audioIoSink({ createAudioOutput, rate = SAMPLE_RATE, bufferMs = 50, onError } = {}) {
  const spawnedAt = performance.now();
  const queue = []; // Float32Array chunks
  let head = 0; // read offset into queue[0]
  let output = null;
  const sink = {
    alive: true,
    spawnedAt,
    primedSamples: 0,
    write(buf) {
      if (!sink.alive) return;
      queue.push(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    },
    async kill() {
      const t = performance.now();
      sink.alive = false;
      queue.length = 0; head = 0;
      await sink.opened;
      await output?.dispose().catch(() => {});
      output = null;
      return { killMs: performance.now() - t };
    },
  };
  const fill = (out) => {
    let i = 0;
    while (i < out.length && sink.alive && queue.length) {
      const chunk = queue[0];
      const n = Math.min(out.length - i, chunk.length - head);
      for (let k = 0; k < n; k++) {
        const v = Math.max(-1, Math.min(1, chunk[head + k]));
        out[i + k] = Math.round(v * 32767);
      }
      i += n; head += n;
      if (head >= chunk.length) { queue.shift(); head = 0; }
    }
    out.fill(0, i);
  };
  sink.opened = createAudioOutput({ sampleRate: rate, channelCount: 1, bufferDuration: bufferMs }, fill)
    .then((o) => { if (sink.alive) output = o; else return o.dispose(); })
    .catch((err) => { sink.alive = false; onError?.(err); });
  return sink;
}

// The built-in output on its own thread (audio-worker.mjs), fed through a shared ring. Making
// speech briefly blocks the main thread; on the main thread the device's refill calls then go
// unanswered (dropouts, worst on macOS, whose Core Audio asks for small chunks). primeMs of
// silence is queued first, so the device's start-up can't eat the first syllable.
// stallMs: audio waiting but none taken this long means the device hung (a device switch, another
// app reconfiguring audio); the sink is then dropped and the next piece opens a fresh output.
export function workerAudioSink({ WorkerImpl = Worker, rate = SAMPLE_RATE, bufferMs = 50, primeMs = 200, seconds = 60, stallMs = 1500, checkMs = 500, onError } = {}) {
  const spawnedAt = performance.now();
  const ring = createRing(rate * seconds);
  if (primeMs > 0) ringWrite(ring, silence(primeMs, rate));
  const worker = new WorkerImpl(new URL('./audio-worker.mjs', import.meta.url), { workerData: { rate, bufferMs, ring: { sab: ring.sab } } });
  let exitResolve;
  const exited = new Promise((r) => (exitResolve = r));
  let openResolve;
  const sink = {
    alive: true,
    spawnedAt,
    primedSamples: 0,
    opened: new Promise((r) => (openResolve = r)),
    write(buf) {
      if (!sink.alive) return;
      ringWrite(ring, new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4));
    },
    async kill() {
      const t = performance.now();
      clearInterval(watch);
      if (sink.alive) {
        sink.alive = false;
        ringClear(ring);
        worker.postMessage('close');
        const late = setTimeout(() => worker.terminate?.(), 1500);
        await exited;
        clearTimeout(late);
      }
      return { killMs: performance.now() - t };
    },
  };
  const fail = (msg) => { clearInterval(watch); if (!sink.alive) return; sink.alive = false; onError?.(new Error(msg)); };
  let lastRead = -1, lastMove = performance.now();
  const watch = setInterval(() => {
    const w = Atomics.load(ring.idx, 0), rd = Atomics.load(ring.idx, 1), t = performance.now();
    if (w === rd || rd !== lastRead) { lastRead = rd; lastMove = t; return; } // idle, or still playing
    if (t - lastMove < stallMs) return;
    fail(`audio output stalled (nothing played for ${Math.round(t - lastMove)} ms); opening a fresh one`);
    worker.terminate?.();
  }, checkMs);
  watch.unref?.();
  worker.on('message', (m) => {
    if (m === 'opened') openResolve();
    else if (m?.error) { fail(m.error); openResolve(); }
  });
  worker.on('error', (e) => { fail(String(e?.message ?? e)); openResolve(); exitResolve(); });
  worker.on('exit', (code) => { if (sink.alive) fail(`audio worker exited (${code})`); openResolve(); exitResolve(); });
  return sink;
}

// which sink to build: the built-in output when its package loaded, else ffplay
export const pickSink = ({ audioIo, env = process.env }) => (audioIo && env.READALOUD_PLAYER !== 'ffplay' ? 'audio-io' : 'ffplay');

export const IDLE_CLOSE_MS = 120000;
const DEAD = { alive: false, write() {}, async kill() { return { killMs: 0 }; } };

// No player is open while idle (an open audio stream can hold off sleep and pins the device):
// prepare() starts the spare ahead of a reply, a write with no spare starts a fresh player
// (~190 ms to be heard, ~15 ms from a prepared spare), and every player is closed once nothing
// has played or been prepared for idleCloseMs (0 = only on closeIdle() calls).
export function createPlayer({
  pauseMs = 80,
  rate = SAMPLE_RATE,
  makeSink = () => ffplaySink(),
  now = () => performance.now(),
  idleCloseMs = IDLE_CLOSE_MS,
} = {}) {
  let current = DEAD;
  let spare = DEAD;
  let written = 0; // samples written to current (after its prime), always a whole number of packets
  let pieceEndAt = null; // estimated end of the last piece's audio
  let pauseEndAt = null; // ...and of the pause written after it
  let lastActive = now();
  let idleTimer = null;

  const reset = () => { written = 0; pieceEndAt = pauseEndAt = null; };
  const touch = () => {
    lastActive = Math.max(lastActive, now(), pauseEndAt ?? -Infinity);
    if (!idleCloseMs) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(check, Math.max(10, lastActive + idleCloseMs - now()));
    idleTimer.unref?.();
  };
  const check = async () => { if (!(await player.closeIdle())) touch(); };

  const player = {
    pauseMs,
    get rate() { return rate; },
    get current() { return current; },
    get spare() { return spare; },

    // Starts the spare (with its start-up silence) unless one is already waiting.
    prepare() {
      if (!spare.alive) spare = makeSink();
      touch();
      return spare;
    },

    bufferedMs() {
      return pauseEndAt === null ? 0 : Math.max(0, pauseEndAt - now());
    },

    // Queues one piece followed by its pause. Returns the estimated play window, how far ahead of
    // the previous piece's end it arrived (leadMs), and whether playback had run dry (underrun).
    write(samples) {
      if (!current.alive) {
        if (spare.alive) { current = spare; spare = DEAD; } else current = makeSink();
        reset();
      }
      const t = now();
      const playing = pauseEndAt !== null && t < pauseEndAt;
      const leadMs = pieceEndAt === null ? null : pieceEndAt - t;
      const underrun = pauseEndAt !== null && !playing;
      const startAt = playing ? pauseEndAt : t;
      const endAt = startAt + (samples.length * 1000) / rate;
      // pause end = the packet boundary nearest to piece end + pause, never before the piece end
      const pieceEnd = written + samples.length;
      const target = pieceEnd + Math.round((Math.max(0, this.pauseMs) * rate) / 1000);
      let padTo = Math.round(target / PACKET_SAMPLES) * PACKET_SAMPLES;
      if (padTo < pieceEnd) padTo = ceilPackets(pieceEnd);
      const out = new Float32Array(padTo - written);
      out.set(samples, 0);
      current.write(toBuffer(out));
      written = padTo;
      pieceEndAt = endAt;
      pauseEndAt = endAt + ((padTo - pieceEnd) * 1000) / rate;
      touch();
      return { startAt, endAt, leadMs, underrun };
    },

    // Silences playback now. The old player's exit is awaited only to report the kill time; a
    // spare is made ready for the next reply.
    async stop() {
      const old = current;
      current = DEAD;
      reset();
      player.prepare();
      return old.kill();
    },

    // Closes every player if nothing is due and nothing happened for idleCloseMs.
    async closeIdle(idleMs = idleCloseMs || IDLE_CLOSE_MS) {
      const t = now();
      if (player.bufferedMs() > 0) return false;
      if (t - Math.max(lastActive, pauseEndAt ?? -Infinity) < idleMs) return false;
      const a = current, b = spare;
      current = spare = DEAD;
      reset();
      await Promise.all([a.kill(), b.kill()]);
      return true;
    },

    async close() {
      clearTimeout(idleTimer);
      const a = current, b = spare;
      current = spare = DEAD;
      reset();
      await Promise.all([a.kill(), b.kill()]);
    },
  };
  return player;
}
