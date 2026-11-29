// Kokoro synthesis: loads the model once and turns text pieces into 24 kHz mono Float32 PCM.
// Pieces are made back to back, as far ahead of playback as Kokoro gets, into a queue; a feeder
// hands each to the player shortly before it is due, so trim, volume and pause changes apply
// from the next piece heard.

export const DEFAULTS = Object.freeze({ voice: 'af_heart', speed: 1.35, volume: 1, dtype: 'fp32', device: 'cpu', trim: 'tight', keepEndMs: 30 });
export const FEED_AHEAD_MS = 1000;
export const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

// modelDir: transformers.js cache dir holding (or receiving) the model. Required, never defaulted
// to a machine path.
export async function loadKokoro({ modelDir, dtype = DEFAULTS.dtype, device = DEFAULTS.device, powerThrottling = false } = {}) {
  if (!modelDir) throw new Error('loadKokoro: modelDir is required');
  const optOut = powerThrottling ? Promise.resolve(false) : optOutOfPowerThrottling();
  const { env } = await import('@huggingface/transformers');
  env.cacheDir = modelDir;
  const { KokoroTTS } = await import('kokoro-js');
  const tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype, device });
  tts.throttlingOptOut = await optOut;
  return tts;
}

// Windows 11 power throttling (EcoQoS) moves a background process onto efficiency cores: Kokoro
// then runs ~3x slower (0.45-0.69 of real time instead of 0.16-0.18, test/bench-player.mjs). The
// daemon opts itself out. Uses PowerShell to call SetProcessInformation, so no native addon.
const THROTTLE_PS = (pid) => `Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class RaEco {
  [StructLayout(LayoutKind.Sequential)] public struct S { public uint V; public uint C; public uint St; }
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p);
  [DllImport("kernel32.dll")] public static extern bool SetProcessInformation(IntPtr h, int c, ref S s, int n);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public static bool Off(int p) { var h = OpenProcess(0x0200, false, p); if (h == IntPtr.Zero) return false;
    var s = new S { V = 1, C = 1, St = 0 }; var ok = SetProcessInformation(h, 4, ref s, Marshal.SizeOf(s)); CloseHandle(h); return ok; }
}
"@
[RaEco]::Off(${pid})`;

export async function optOutOfPowerThrottling({ pid = process.pid, platform = process.platform, spawnFn } = {}) {
  if (platform !== 'win32') return false;
  spawnFn ??= (await import('node:child_process')).spawn;
  const enc = Buffer.from(THROTTLE_PS(Number(pid)), 'utf16le').toString('base64');
  return new Promise((resolve) => {
    let out = '';
    const cp = spawnFn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    cp.stdout?.on('data', (d) => (out += d));
    cp.on('error', () => resolve(false));
    cp.on('exit', () => resolve(/True/.test(out)));
  });
}

// Kokoro pads each piece with ~200 ms of digital silence before and ~250 ms after the speech;
// left in, it adds ~450 ms to every join on top of the pause, and ~200 ms to the first word.
// Only the lead-in and tail below the level are cut (start keeps 10 ms, end keeps keepEndMs);
// pauses inside the sentence are never touched.
export const TRIM_LEVELS = Object.freeze({ off: null, gentle: 10 ** (-66 / 20), tight: 10 ** (-50 / 20) });

export function trimSilence(samples, { level = DEFAULTS.trim, keepEndMs = DEFAULTS.keepEndMs, rate = 24000 } = {}) {
  const threshold = TRIM_LEVELS[level];
  if (threshold === undefined) throw new Error(`trim level must be off, gentle or tight, not ${level}`);
  if (threshold === null) return samples;
  let a = 0, b = samples.length - 1;
  while (a <= b && Math.abs(samples[a]) < threshold) a++;
  if (a > b) return new Float32Array(0);
  while (Math.abs(samples[b]) < threshold) b--;
  const keepEnd = Math.min(200, Math.max(0, Number(keepEndMs) || 0));
  const from = Math.max(0, a - Math.round(0.01 * rate));
  const to = Math.min(samples.length, b + Math.round((keepEnd * rate) / 1000));
  return samples.subarray(from, to);
}

export function applyVolume(samples, volume) {
  const v = Math.min(1, Math.max(0, Number(volume) || 0));
  if (v === 1 && samples.every((x) => x >= -1 && x <= 1)) return samples;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = Math.min(1, Math.max(-1, samples[i] * v));
  return out;
}

export function createSpeaker({
  tts, player,
  voice = DEFAULTS.voice, speed = DEFAULTS.speed, volume = DEFAULTS.volume,
  trim = DEFAULTS.trim, keepEndMs = DEFAULTS.keepEndMs, feedAheadMs = FEED_AHEAD_MS, log = () => {},
}) {
  let generation = 0;
  let active = null; // the reply being spoken: { ready, cancel }
  const now = () => performance.now();
  const buffered = () => (player.bufferedMs ? player.bufferedMs() : 0);

  const speaker = {
    voice, speed, volume, trim, keepEndMs, feedAheadMs,
    get queued() { return active ? active.ready.length : 0; },

    // pieces: an array or (async) iterable of text pieces. Resolves when the last piece has been
    // handed to the player (not when it finishes playing), or on stop.
    async speak(pieces, { onPiece } = {}) {
      if (active) active.cancel();
      const gen = ++generation;
      const ready = [], out = [];
      let synthDone = false, timer = null, finish;
      const done = new Promise((r) => (finish = r));
      const live = () => gen === generation;
      let prevEndAt = null;

      const pump = () => {
        clearTimeout(timer);
        timer = null;
        if (!live()) return;
        while (ready.length && buffered() < speaker.feedAheadMs) {
          const p = ready.shift();
          const pcm = applyVolume(trimSilence(p.audio, { level: speaker.trim, keepEndMs: speaker.keepEndMs, rate: p.rate }), speaker.volume);
          const writeAt = now();
          const w = player.write(pcm) || {};
          const first = out.length === 0;
          const info = {
            text: p.text, synthMs: p.synthMs, readyAt: p.readyAt, writeAt,
            audioMs: (pcm.length * 1000) / p.rate, startAt: w.startAt, endAt: w.endAt,
            leadMs: first ? null : prevEndAt - p.readyAt, underrun: !first && !!w.underrun,
            aheadOfPlayback: p.aheadOfPlayback, queuedAfterWrite: ready.length,
          };
          prevEndAt = w.endAt;
          out.push(info);
          onPiece?.(info);
        }
        if (ready.length) timer = setTimeout(pump, Math.max(5, buffered() - speaker.feedAheadMs + 1));
        else if (synthDone) finish();
      };

      active = {
        ready,
        cancel: () => { clearTimeout(timer); ready.length = 0; finish(); },
      };

      (async () => {
        try {
          for await (const text of pieces) {
            if (!live()) break;
            if (!text || !text.trim()) continue;
            const t0 = now();
            let a;
            // a piece Kokoro throws on is skipped; the next one still plays
            try { a = await tts.generate(text, { voice: speaker.voice, speed: speaker.speed }); } catch (e) { log(`kokoro: piece skipped (${e?.message ?? e}): ${text.slice(0, 80)}`); continue; }
            if (!live()) break;
            const readyAt = now();
            // pieces made but not yet finished playing when this one became ready
            const aheadOfPlayback = ready.length + out.filter((o) => o.endAt > readyAt).length;
            ready.push({ text, audio: a.audio, rate: a.sampling_rate, synthMs: readyAt - t0, readyAt, aheadOfPlayback });
            pump();
          }
        } catch (e) {
          log(`speak: pieces failed (${e?.stack ?? e})`);
        } finally {
          synthDone = true;
          if (live()) pump();
        }
      })();

      await done;
      if (active && active.ready === ready) active = null;
      return { pieces: out, stopped: !live() };
    },

    async stop() {
      generation++;
      if (active) { active.cancel(); active = null; }
      return player.stop();
    },
  };
  return speaker;
}
