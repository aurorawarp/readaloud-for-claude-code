// state.json: the single source of truth for every setting. Writers change one field on the file
// as it is now and write through a temp file + rename; a reader that finds a broken file keeps
// its last good settings.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULTS } from './defaults.mjs';

export const baseDir = (env = process.env) => env.READALOUD_HOME || join(homedir(), '.claude', 'readaloud');
export const paths = (env = process.env) => {
  const b = baseDir(env);
  return { base: b, state: join(b, 'state.json'), port: join(b, 'port'), lock: join(b, 'daemon.lock'), log: join(b, 'log.txt') };
};

export function readJSON(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, file);
}

export function createStateStore({ file = paths().state, log = () => {} } = {}) {
  let good = { ...DEFAULTS };
  let badLogged = false;
  const store = {
    reload() {
      let raw;
      try { raw = readFileSync(file, 'utf8'); } catch { return good; } // no file yet: defaults
      try {
        const v = JSON.parse(raw);
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
        good = { ...DEFAULTS, ...v };
        badLogged = false;
      } catch (e) {
        if (!badLogged) log(`state.json unreadable, keeping last good settings: ${e.message}`);
        badLogged = true;
      }
      return good;
    },
    get: () => good,
    // read-modify-write of the given fields only
    update(fields) {
      // an unreadable file is replaced by the last good settings plus this change, so token,
      // nodePath and claudePath are never lost
      let cur = good;
      try { cur = JSON.parse(readFileSync(file, 'utf8')); } catch {}
      const next = { ...DEFAULTS, ...cur, ...fields };
      writeAtomic(file, next);
      good = next;
      return next;
    },
  };
  store.reload();
  return store;
}
