// The Claude Code plugin's hooks call this: `plugin.mjs setup | prompt | stop`. When the runtime in
// ~/.claude/readaloud is set up at this plugin's version, prompt and stop go to its hook. Otherwise
// the one-time setup (install.mjs --plugin: the runtime, its npm packages and the 326 MB voice model)
// starts in the background, and replies stay silent until it is done. Never writes to the chat.
import { readFileSync, existsSync, mkdirSync, openSync, writeFileSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { takeLock, releaseLock } from './lib/lock.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RETRY_MS = 10 * 60000; // after a failed setup, wait this long before trying again

// -1, 0 or 1, comparing "1.10.0" with "1.9.0" as numbers
const cmp = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1;
  return 0;
};

// Set up when nothing is installed, when it was a manual install (its own hooks would run twice),
// or when the install is older. Never when it is newer: a chat opened before an update still runs
// the old plugin, and must not put the old runtime back.
export function needsSetup({ base, version }) {
  try {
    if (!existsSync(join(base, 'hook.mjs')) || !existsSync(join(base, 'state.json'))) return true;
    const [installed, mode] = readFileSync(join(base, 'version'), 'utf8').trim().split(/\s+/);
    return mode !== 'plugin' || cmp(installed, version) < 0;
  } catch { return true; }
}

export async function runPlugin(kind, { base, version, now = Date.now, startSetup, runHook }) {
  if (needsSetup({ base, version })) {
    let failedAt = 0;
    try { failedAt = Number(readFileSync(join(base, 'setup-failed'), 'utf8')) || 0; } catch {}
    if (now() - failedAt >= RETRY_MS) startSetup();
    return;
  }
  if (kind === 'prompt' || kind === 'stop' || kind === 'update') await runHook(kind);
}

// Runs in its own detached process; one at a time across every session (lock file).
async function setup(base) {
  const lock = join(base, 'setup.lock');
  if (!takeLock(lock)) return;
  const log = (m) => { try { appendFileSync(join(base, 'log.txt'), `${new Date().toISOString()} setup: ${m}\n`); } catch {} };
  try {
    log('started (runtime, npm packages, voice model)');
    const { install } = await import('./install.mjs');
    await install({ claudeHome: dirname(base), plugin: true });
    try { writeFileSync(join(base, 'setup-failed'), '0'); } catch {}
    log('done');
  } catch (e) {
    try { writeFileSync(join(base, 'setup-failed'), String(Date.now())); } catch {}
    log(`failed, retrying in 10 min: ${e?.message ?? e}`);
  } finally { releaseLock(lock); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const kind = process.argv[2];
  const base = join(homedir(), '.claude', 'readaloud');
  if (kind === '--do-setup') { await setup(base); process.exit(0); }
  if (process.env.READALOUD_CHILD) process.exit(0); // our own Haiku child
  const version = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version;
  await runPlugin(kind, {
    base, version,
    startSetup: () => {
      mkdirSync(base, { recursive: true });
      const out = openSync(join(base, 'setup-output.txt'), 'a');
      spawn(process.execPath, [fileURLToPath(import.meta.url), '--do-setup'], { detached: true, stdio: ['ignore', out, out], windowsHide: true }).unref();
    },
    // the installed hook reads this process's stdin and argv (prompt | stop) itself
    runHook: () => import(pathToFileURL(join(base, 'hook.mjs')).href),
  });
}
