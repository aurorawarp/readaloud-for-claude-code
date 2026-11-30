// Runs on its own thread: owns the audio device and plays from the shared ring, so a busy main
// thread (making speech) can never starve the device. Messages: 'opened' or { error } out, 'close' in.
import { workerData, parentPort } from 'node:worker_threads';
import { attachRing, ringRead } from './lib/ring.mjs';

const ring = attachRing(workerData.ring.sab);
let output = null;
try {
  const { createAudioOutput } = await import('@echogarden/audio-io');
  output = await createAudioOutput({ sampleRate: workerData.rate, channelCount: 1, bufferDuration: workerData.bufferMs }, (out) => ringRead(ring, out));
  parentPort.postMessage('opened');
} catch (e) {
  parentPort.postMessage({ error: String(e?.message ?? e) });
  process.exit(1);
}
parentPort.on('message', async (m) => {
  if (m !== 'close') return;
  await output?.dispose().catch(() => {});
  output = null;
  parentPort.close(); // let the thread end by itself
});
