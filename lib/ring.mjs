// A single-producer, single-consumer ring of float samples in a SharedArrayBuffer, so the audio
// worker can play while the main thread is busy making speech. Header: Int32 [write, read]
// positions; data: size = capacity + 1 floats (one slot stays empty to tell full from empty).

const HEADER = 16;

export function createRing(capacity) {
  const sab = new SharedArrayBuffer(HEADER + (capacity + 1) * 4);
  return attachRing(sab);
}

export const attachRing = (sab) => ({ sab, idx: new Int32Array(sab, 0, 4), f: new Float32Array(sab, HEADER) });

// copies as much of `samples` as fits; returns how many were taken
export function ringWrite(r, samples) {
  const size = r.f.length;
  let w = Atomics.load(r.idx, 0);
  const rd = Atomics.load(r.idx, 1);
  const free = size - 1 - ((w - rd + size) % size);
  const n = Math.min(free, samples.length);
  for (let i = 0; i < n; i++) { r.f[w] = samples[i]; w = w + 1 === size ? 0 : w + 1; }
  Atomics.store(r.idx, 0, w);
  return n;
}

// fills `out` with 16-bit samples, silence once the ring is empty
export function ringRead(r, out) {
  const size = r.f.length;
  const w = Atomics.load(r.idx, 0);
  let rd = Atomics.load(r.idx, 1);
  const n = Math.min(out.length, (w - rd + size) % size);
  for (let i = 0; i < n; i++) {
    out[i] = Math.round(Math.max(-1, Math.min(1, r.f[rd])) * 32767);
    rd = rd + 1 === size ? 0 : rd + 1;
  }
  out.fill(0, n);
  Atomics.store(r.idx, 1, rd);
}

// drops everything not yet played
export const ringClear = (r) => Atomics.store(r.idx, 1, Atomics.load(r.idx, 0));
