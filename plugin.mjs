// The Claude Code plugin's hooks call this: `plugin.mjs setup | prompt | stop`. When the runtime in
// ~/.claude/readaloud is set up at this plugin's version, prompt and stop go to its hook. Otherwise
// the one-time setup (install.mjs --plugin: the runtime, its npm packages and the 326 MB voice model)
// starts in the background, and replies stay silent until it is done. Never writes to the chat.
import { readFileSync, existsSync, mkdirSync, openSync, writeFileSync, appendFileSync, readdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { takeLock, releaseLock, lockHeld } from './lib/lock.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RETRY_MS = 10 * 60000; // after a failed setup, wait this long before trying again

// -1, 0 or 1, comparing "1.10.0" with "1.9.0" as numbers
const cmp = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1;
  return 0;
};

// Set up when nothing is installed, when it was a manual install (its own hooks would run twice),
// when the install is older, or when it is this version but was made on another Node (a system
// Node, before the private one). Never when it is newer: a chat opened before an update still runs
// the old plugin, and must not put the old runtime back.
export function needsSetup({ base, version, nodePath = process.execPath }) {
  try {
    if (!existsSync(join(base, 'hook.mjs')) || !existsSync(join(base, 'state.json'))) return true;
    const [installed, mode] = readFileSync(join(base, 'version'), 'utf8').trim().split(/\s+/);
    if (mode !== 'plugin') return true;
    const c = cmp(installed, version);
    if (c !== 0) return c < 0;
    const fwd = (p) => String(p).replace(/\\/g, '/');
    return fwd(JSON.parse(readFileSync(join(base, 'state.json'), 'utf8')).nodePath) !== fwd(nodePath);
  } catch { return true; }
}

// Keeps only the private Node that setup ran on. Each other one loses its marker first, so a folder
// Windows cannot finish deleting (a chat still running it) is never used again.
export function pruneNodes(base, nodePath) {
  let names = [];
  try { names = readdirSync(join(base, 'node')); } catch { return; }
  for (const n of names) {
    const dir = join(base, 'node', n), rel = relative(dir, nodePath);
    if (!n.startsWith('v') || (rel && !rel.startsWith('..') && !isAbsolute(rel))) continue;
    try { rmSync(join(dir, '.verified'), { force: true }); rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

export async function runPlugin(kind, { base, version, now = Date.now, startSetup, runHook, runEarly = async () => {} }) {
  if (needsSetup({ base, version })) {
    if (!lockHeld(join(base, 'setup.lock'))) { // setup is not running now
      let failedAt = 0;
      try { failedAt = Number(readFileSync(join(base, 'setup-failed'), 'utf8')) || 0; } catch {}
      if (now() - failedAt >= RETRY_MS) startSetup();
    }
    // /readaloud (even uninstall) still works before setup is done: the plugin's own hook applies it
    if (kind === 'prompt') await runEarly();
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
    pruneNodes(base, process.execPath);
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
    // the same version's hook, from the plugin itself; no voice process to start or wait for yet
    runEarly: () => { process.env.READALOUD_NO_SPAWN = '1'; process.env.READALOUD_HEALTH_WAIT_MS = '0'; return import(pathToFileURL(join(HERE, 'hook.mjs')).href); },
  });
}
