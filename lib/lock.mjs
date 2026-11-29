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
      try { unlinkSync(file); } catch {}
    }
  }
  return false;
}

export function releaseLock(file) {
  try { if (Number(readFileSync(file, 'utf8')) === process.pid) unlinkSync(file); } catch {}
}
