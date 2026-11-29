// Analysis helpers for the player bench: find a known signal in a loopback recording and map
// recorded samples to wall-clock time. Matched filtering (not energy thresholds) so unrelated
// audio playing on the machine does not move the result.

export function chirp(ms, f0, f1, amp, rate = 24000) {
  const n = Math.round((ms * rate) / 1000);
  const out = new Float32Array(n);
  const T = n / rate;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    out[i] = amp * Math.sin(2 * Math.PI * (f0 * t + ((f1 - f0) * t * t) / (2 * T)));
  }
  return out;
}

// 2x upsampling with a Hann-windowed sinc (32 taps), close to what the Windows resampler renders
// even near the 12 kHz band edge, so matched filtering against the recording stays sharp.
const TAPS = 16;
const SINC = Array.from({ length: 2 * TAPS }, (_, j) => {
  const k = j - TAPS + 0.5, w = 0.5 + 0.5 * Math.cos((Math.PI * k) / (TAPS + 0.5));
  return (w * Math.sin(Math.PI * k)) / (Math.PI * k);
});
export function upsample2(x) {
  const out = new Float32Array(x.length * 2);
  for (let i = 0; i < x.length; i++) {
    out[2 * i] = x[i];
    let s = 0;
    for (let j = 0; j < 2 * TAPS; j++) { const v = x[i - TAPS + 1 + j]; if (v !== undefined) s += v * SINC[j]; }
    out[2 * i + 1] = s;
  }
  return out;
}

// First difference: a cheap high-pass that suppresses low-frequency background audio.
export function highpass(x) {
  const out = new Float32Array(x.length);
  for (let i = 1; i < x.length; i++) out[i] = x[i] - x[i - 1];
  return out;
}

// Best normalized cross-correlation of tpl inside rec over start positions [from, to).
export function locate(rec, tpl, from = 0, to = rec.length - tpl.length) {
  from = Math.max(0, Math.floor(from));
  to = Math.min(rec.length - tpl.length, Math.floor(to));
  let tplE = 0;
  for (let i = 0; i < tpl.length; i++) tplE += tpl[i] * tpl[i];
  let recE = 0;
  for (let i = 0; i < tpl.length && from + i < rec.length; i++) recE += rec[from + i] ** 2;
  let best = -Infinity, bestIdx = -1;
  for (let s = from; s <= to; s++) {
    let dot = 0;
    for (let i = 0; i < tpl.length; i++) dot += rec[s + i] * tpl[i];
    const ncc = recE > 0 ? dot / Math.sqrt(recE * tplE) : 0;
    if (ncc > best) { best = ncc; bestIdx = s; }
    const out = rec[s], inn = rec[s + tpl.length];
    recE += (inn ?? 0) ** 2 - out * out;
    if (recE < 0) recE = 0;
  }
  return { idx: bestIdx, score: best };
}

// Earliest match scoring at least frac of the best one: picks the first of several identical
// signals in the window instead of whichever happens to score highest.
export function locateFirst(rec, tpl, from, to, frac = 0.9) {
  let best = locate(rec, tpl, from, to);
  const need = best.score * frac;
  for (;;) {
    const end = best.idx - Math.floor(tpl.length / 2);
    if (end <= from) return best;
    const earlier = locate(rec, tpl, from, end);
    if (earlier.score < need) return best;
    best = earlier;
  }
}

// blocks: [[arrivalMs, cumulativeFrames], ...]. A block's last sample was in the mix no later
// than its arrival, so the lower envelope of (arrival - frames/rate) over the following second
// gives the time of a sample with the capture jitter removed.
export function sampleClock(blocks, rate) {
  const c = blocks.map(([t, f]) => [f, t - (f * 1000) / rate]);
  return (s) => {
    let best = Infinity;
    for (const [f, off] of c) {
      if (f < s) continue;
      if (f > s + rate) break;
      if (off < best) best = off;
    }
    return best + (s * 1000) / rate;
  };
}

// Per-window match between recording and aligned source: last window where the source is
// still clearly present gives where playback was cut.
export function lastMatch(rec, src, at, winMs, rate, minScore = 0.3) {
  const w = Math.round((winMs * rate) / 1000);
  let last = -1;
  for (let k = 0; at + (k + 1) * w <= rec.length && (k + 1) * w <= src.length; k++) {
    let dot = 0, re = 0, se = 0;
    for (let i = k * w; i < (k + 1) * w; i++) {
      const r = rec[at + i], s = src[i];
      dot += r * s; re += r * r; se += s * s;
    }
    const ncc = re > 0 && se > 0 ? dot / Math.sqrt(re * se) : 0;
    if (ncc >= minScore) last = k;
  }
  return last < 0 ? -1 : at + (last + 1) * w;
}

export const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, min: s[0], median: q(0.5), max: s[s.length - 1] };
};
