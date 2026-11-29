"""Records the default speaker's output (WASAPI loopback) for the player bench.

Optional bench helper, not used by Read Aloud itself. Needs: pip install soundcard numpy
Usage: python loopback-capture.py <out.f32> <out.json>
Records mono float32 at 48 kHz. Prints "ready" once recording.
stdin protocol: a line "p" prints "t <epoch ms>" (clock sync); "q" or EOF stops and saves.
out.json holds per-block arrival times (epoch ms) with cumulative frame counts, so the bench
can map a recorded sample to wall-clock time.
"""
import json, sys, threading, time
import numpy as np
import soundcard as sc

RATE, BLOCK = 48000, 240
out_raw, out_json = sys.argv[1], sys.argv[2]
stop = threading.Event()


def control():
    for line in sys.stdin:
        cmd = line.strip()
        if cmd == "p":
            print("t %.3f" % (time.time() * 1000.0), flush=True)
        elif cmd == "q":
            break
    stop.set()


spk = sc.default_speaker()
mic = sc.get_microphone(id=str(spk.name), include_loopback=True)
blocks, frames, chunks = [], 0, []
with mic.recorder(samplerate=RATE, channels=1, blocksize=BLOCK) as rec:
    rec.record(numframes=BLOCK)
    threading.Thread(target=control, daemon=True).start()
    print("ready", flush=True)
    while not stop.is_set():
        d = rec.record(numframes=BLOCK)
        t = time.time() * 1000.0
        d = np.asarray(d, dtype=np.float32).reshape(-1)
        frames += len(d)
        chunks.append(d)
        blocks.append((t, frames))
with open(out_raw, "wb") as f:
    f.write(np.concatenate(chunks).astype(np.float32).tobytes() if chunks else b"")
with open(out_json, "w") as f:
    json.dump({"rate": RATE, "speaker": spk.name, "blocks": blocks}, f)
print("done", frames, flush=True)
