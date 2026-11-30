// One daemon only: an exclusive lock file holding the PID, taken before anything is loaded.
import { openSync, writeSync, closeSync, readFileSync, unlinkSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function takeLock(file) {
  mkdirSync(dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(file, 'wx');
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = 0;
      try { pid = Number(readFileSync(file, 'utf8')) || 0; } catch {}
      if (!pid) {
        // just created by another starter that hasn't written its PID yet, unless it is old (a crash
        // between open and write)
        let age = 0; try { age = Date.now() - statSync(file).mtimeMs; } catch {}
        if (age < 2000) return false;
        try { unlinkSync(file); } catch {}
        continue;
      }
      if (alive(pid)) return false;
      return takeOver(file, pid);
    }
  }
  return false;
}

// Clears a dead owner's lock and takes it, one starter at a time (a gate file), re-checking under the
// gate: two starters that both saw the dead PID would otherwise let the second delete the lock the
// first had just taken, and both would run.
function takeOver(file, deadPid) {
  const gate = `${file}.takeover`;
  try { closeSync(openSync(gate, 'wx')); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let age = 0; try { age = Date.now() - statSync(gate).mtimeMs; } catch {}
    if (age > 5000) try { unlinkSync(gate); } catch {} // left by a crash
    return false;
  }
  try {
    let pid = 0;
    try { pid = Number(readFileSync(file, 'utf8')) || 0; } catch {}
    if (pid === deadPid) try { unlinkSync(file); } catch {}
    const fd = openSync(file, 'wx');
    writeSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    return false;
  } finally { try { unlinkSync(gate); } catch {} }
}

// takeLock, plus one more case: the lock names a running process that never answers as our daemon
// (its PID was reused by an unrelated program after a crash). When probe() says no one answers and
// the lock is older than staleMs (so a daemon still starting is never robbed), the lock is taken
// over. The other process is never killed: it may be someone else's.
export async function takeLockOrStale(file, { probe, staleMs = 30000 } = {}) {
  if (takeLock(file)) return true;
  let age = 0;
  try { age = Date.now() - statSync(file).mtimeMs; } catch { return takeLock(file); }
  if (age < staleMs || !probe || (await probe())) return false;
  try { unlinkSync(file); } catch {}
  return takeLock(file);
}

// true while the lock names a running process
export function lockHeld(file) {
  try { const pid = Number(readFileSync(file, 'utf8')) || 0; return pid > 0 && alive(pid); } catch { return false; }
}

export function releaseLock(file) {
  try { if (Number(readFileSync(file, 'utf8')) === process.pid) unlinkSync(file); } catch {}
}
