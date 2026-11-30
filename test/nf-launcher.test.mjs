import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, linkSync, cpSync, rmSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WIN = process.platform === 'win32';
const V = 'v24.22.3';
const target = () => `${WIN ? 'win' : process.platform}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`;

// each setup copies node (about 80 MB): every folder is removed when the file's tests end
const made = [];
after(async () => {
  await new Promise((r) => setTimeout(r, 1000)); // a detached bootstrap may still be finishing
  for (const d of made) try { rmSync(d, { recursive: true, force: true, maxRetries: 5 }); } catch {} // a process still holding it: Temp keeps it
});

// a fake plugin root (real launchers + manifest, an echo plugin.mjs) and a home with a "private Node"
// that is this test's own node, marked verified with the manifest's hash for this target
function setup({ verified = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ra-nf-'));
  made.push(dir);
  const plugin = join(dir, 'plugin'), home = join(dir, 'home');
  mkdirSync(join(plugin, 'bin'), { recursive: true });
  for (const f of ['run.sh', 'run.ps1', 'node-manifest.txt']) copyFileSync(join(ROOT, 'bin', f), join(plugin, 'bin', f));
  writeFileSync(join(plugin, 'plugin.mjs'), `import { writeFileSync } from 'node:fs';
const c = []; for await (const x of process.stdin) c.push(x);
const b = Buffer.concat(c);
writeFileSync(process.env.READALOUD_HOME + '/ran-' + process.argv[2] + '.txt', JSON.stringify({ bytes: b.length, text: b.toString('utf8'), node: process.execPath }));`);
  const nodeDir = join(home, 'node', V, WIN ? '' : 'bin');
  mkdirSync(nodeDir, { recursive: true });
  const nodeExe = join(nodeDir, WIN ? 'node.exe' : 'node');
  try { linkSync(process.execPath, nodeExe); } catch { copyFileSync(process.execPath, nodeExe); }
  const line = readFileSync(join(ROOT, 'bin', 'node-manifest.txt'), 'utf8').split('\n').find((l) => l.startsWith(target() + ' '));
  if (verified) writeFileSync(join(home, 'node', V, '.verified'), line.split(' ')[2]);
  return { dir, plugin, home };
}

function runPs(plugin, home, args, stdin, env = {}) {
  // the exact text-load form hooks.json uses
  const cmd = `. ([scriptblock]::Create((Get-Content -Raw -Encoding UTF8 "${join(plugin, 'bin', 'run.ps1')}"))) ${args}`;
  return run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Restricted', '-Command', cmd], plugin, home, stdin, env);
}
function runSh(plugin, home, args, stdin, env = {}) {
  return run('sh', [join(plugin, 'bin', 'run.sh'), ...args.split(' ')], plugin, home, stdin, env);
}
function run(cmd, args, plugin, home, stdin, env) {
  return new Promise((res) => {
    const p = spawn(cmd, args, { env: { ...process.env, CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PLUGIN_DATA: join(home, 'data'), READALOUD_HOME: home, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => res({ code, err }));
    p.stdin.end(stdin);
  });
}

const EVENT = Buffer.from(JSON.stringify({ session_id: 's', prompt: 'café ✓ — "quotes" and \\ backslash' }) + '\n', 'utf8');

test('R6.1 the PowerShell launcher (text-loaded, Restricted policy) runs the private Node and passes the event byte-exact', { skip: !WIN }, async () => {
  const { plugin, home } = setup();
  const r = await runPs(plugin, home, 'prompt', EVENT);
  assert.equal(r.code, 0, r.err);
  const got = JSON.parse(readFileSync(join(home, 'ran-prompt.txt'), 'utf8'));
  assert.equal(got.bytes, EVENT.length);
  assert.equal(got.text, EVENT.toString('utf8'));
  assert.match(got.node, /node[\\/]v24\.22\.3/, 'the private Node ran it');
});

test('R6.2 each launcher steps aside on the other system: sh on Windows, PowerShell off Windows', async () => {
  const { plugin, home } = setup();
  const a = await runSh(plugin, home, 'prompt', EVENT, { READALOUD_TEST_OS: 'MINGW64_NT-10.0' });
  assert.equal(a.code, 0);
  assert.equal(existsSync(join(home, 'ran-prompt.txt')), false, 'sh did nothing on Windows');
  if (WIN) {
    const b = await runPs(plugin, home, 'prompt', EVENT, { READALOUD_TEST_PLATFORM: 'Unix' });
    assert.equal(b.code, 0);
    assert.equal(existsSync(join(home, 'ran-prompt.txt')), false, 'PowerShell did nothing off Windows');
  }
  // and sh does run on a Unix-like system
  const c = await runSh(plugin, home, 'prompt', EVENT, { READALOUD_TEST_OS: 'Linux', READALOUD_TEST_NODE: process.execPath });
  assert.equal(c.code, 0, c.err);
  assert.equal(JSON.parse(readFileSync(join(home, 'ran-prompt.txt'), 'utf8')).bytes, EVENT.length);
});

// ---------- the bootstrap: a local "nodejs.org" (file:// dist folder) serving a real archive of this node ----------
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const TAR = WIN ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
function withDist({ plugin, dir }, { corrupt = false, broken = false } = {}) {
  const top = `node-${V}-${target()}`;
  const stage = join(dir, 'stage', top);
  mkdirSync(join(stage, WIN ? '' : 'bin'), { recursive: true });
  copyFileSync(process.execPath, join(stage, WIN ? 'node.exe' : 'bin/node'));
  const file = `${top}${WIN ? '.zip' : '.tar.gz'}`;
  mkdirSync(join(dir, 'dist', V), { recursive: true });
  const out = join(dir, 'dist', V, file);
  const r = spawnSync(TAR, WIN ? ['-a', '-cf', out, '-C', join(dir, 'stage'), top] : ['-czf', out, '-C', join(dir, 'stage'), top]);
  assert.equal(r.status, 0, String(r.stderr));
  // broken: the pinned hash matches, but the file is no archive, so unpacking fails
  if (broken) writeFileSync(out, Buffer.from('not an archive\n'.repeat(64)));
  const hash = createHash('sha256').update(readFileSync(out)).digest('hex');
  if (corrupt) { const b = readFileSync(out); b[b.length >> 1] ^= 0xff; writeFileSync(out, b); }
  // this test's manifest: the real one with this target's line pointing at the local archive
  const mf = join(plugin, 'bin', 'node-manifest.txt');
  writeFileSync(mf, readFileSync(mf, 'utf8').replace(new RegExp(`^${target()} .*$`, 'm'), `${target()} ${file} ${hash}`));
  return { DIST: pathToFileURL(join(dir, 'dist')).href.replace(/\/$/, ''), hash };
}
function emptyHome() {
  const s = setup();
  rmSync(join(s.home, 'node'), { recursive: true, force: true });
  return s;
}
const launch = (s, kind, env) => (WIN ? runPs : runSh)(s.plugin, s.home, kind, EVENT, { READALOUD_NODE_DIST: env.DIST, ...env });
async function waitFor(file, ms = 60000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (existsSync(file)) return true; await new Promise((r) => setTimeout(r, 200)); }
  return false;
}
const logOf = (home) => { try { return readFileSync(join(home, 'log.txt'), 'utf8'); } catch { return ''; } };
const privateNode = (home) => join(home, 'node', V, WIN ? 'node.exe' : 'bin/node');

test('R1.1 no Node yet: the hook exits at once, the background bootstrap downloads, verifies and unpacks the pin, then runs setup on it', async () => {
  const s = emptyHome(); const d = withDist(s);
  const t0 = Date.now();
  const r = await launch(s, 'prompt', d);
  assert.equal(r.code, 0, r.err);
  assert.ok(Date.now() - t0 < 8000, 'the hook does not wait for the download');
  assert.ok(await waitFor(join(s.home, 'ran---do-setup.txt')), `setup ran; log:\n${logOf(s.home)}`);
  assert.equal(readFileSync(join(s.home, 'node', V, '.verified'), 'utf8').trim(), d.hash);
  assert.ok(existsSync(privateNode(s.home)));
  assert.match(JSON.parse(readFileSync(join(s.home, 'ran---do-setup.txt'), 'utf8')).node, /node[\\/]v24\.22\.3/, 'setup runs on the private Node');
  assert.match(logOf(s.home), /setup: getting Node\.js/);
  assert.match(logOf(s.home), /setup: Node\.js .* ready/);
  assert.equal(existsSync(join(s.home, 'node.lock')), false, 'lock removed');
  assert.deepEqual(readdirSync(join(s.home, 'node')), [V], 'no archive or temp folder left');
  // the next event runs the hook on it
  const r2 = await launch(s, 'stop', d);
  assert.equal(r2.code, 0, r2.err);
  assert.ok(existsSync(join(s.home, 'ran-stop.txt')));
});

test('R1.2 three events at once on a fresh machine: one download (lock), one Node folder', async () => {
  const s = emptyHome(); const d = withDist(s);
  await Promise.all([launch(s, 'prompt', d), launch(s, 'prompt', d), launch(s, 'setup', d)]);
  assert.ok(await waitFor(join(s.home, 'ran---do-setup.txt')), logOf(s.home));
  await new Promise((r) => setTimeout(r, 1500)); // any late second bootstrap would show by now
  assert.equal(logOf(s.home).match(/getting Node\.js/g)?.length, 1, logOf(s.home));
  assert.deepEqual(readdirSync(join(s.home, 'node')), [V]);
});

test('R1.3 a stale node.lock (dead owner, over a minute old) is cleared and a fresh bootstrap completes', async () => {
  const s = emptyHome(); const d = withDist(s);
  const dead = spawnSync(process.execPath, ['-e', '']).pid; // exited by now
  const lock = join(s.home, 'node.lock');
  // the lock each launcher makes: a file holding the PID on Windows, a folder with a pid file on sh
  if (WIN) writeFileSync(lock, String(dead));
  else { mkdirSync(lock, { recursive: true }); writeFileSync(join(lock, 'pid'), String(dead)); }
  const old = new Date(Date.now() - 5 * 60000);
  utimesSync(lock, old, old);
  const r = await launch(s, 'prompt', d);
  assert.equal(r.code, 0, r.err);
  assert.ok(await waitFor(join(s.home, 'ran---do-setup.txt')), `setup ran; log:\n${logOf(s.home)}`);
  assert.equal(logOf(s.home).match(/getting Node\.js/g)?.length, 1, logOf(s.home));
  assert.deepEqual(readdirSync(join(s.home, 'node')), [V], 'one Node folder');
  assert.equal(existsSync(lock), false, 'lock removed');
});

test('R9.2 after /readaloud uninstall (stop marker) both launchers exit 0 and start nothing', async () => {
  const s = emptyHome(); const d = withDist(s);
  mkdirSync(join(s.home, 'data'), { recursive: true });
  writeFileSync(join(s.home, 'data', 'uninstalled'), '');
  const r = await launch(s, 'prompt', d);
  assert.equal(r.code, 0, r.err);
  if (WIN) assert.equal((await runSh(s.plugin, s.home, 'prompt', EVENT, { READALOUD_TEST_OS: 'Linux', READALOUD_NODE_DIST: d.DIST })).code, 0);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(existsSync(join(s.home, 'node')), false, 'no bootstrap');
  assert.equal(logOf(s.home), '');
  // and with a Node present, the hook itself does not run either
  const v = setup();
  mkdirSync(join(v.home, 'data'), { recursive: true });
  writeFileSync(join(v.home, 'data', 'uninstalled'), '');
  await launch(v, 'prompt', {});
  assert.equal(existsSync(join(v.home, 'ran-prompt.txt')), false);
});

test('R3.2 a download that does not match the pinned SHA-256 is deleted and never run', async () => {
  const s = emptyHome(); const d = withDist(s, { corrupt: true });
  await launch(s, 'prompt', d);
  assert.ok(await waitFor(join(s.home, 'node-failed')), logOf(s.home));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(readFileSync(join(s.home, 'node-failed'), 'utf8').trim(), 'checksum');
  assert.equal(existsSync(join(s.home, 'node', V)), false, 'nothing unpacked');
  assert.deepEqual(readdirSync(join(s.home, 'node')), [], 'the archive is deleted');
  assert.equal(existsSync(join(s.home, 'ran---do-setup.txt')), false);
  assert.match(logOf(s.home), /could not get Node\.js \(checksum\)/);
});

test('R3.3 a verified download that cannot be unpacked: node-failed says extract, no Node folder, no temp folder left', async () => {
  const s = emptyHome(); const d = withDist(s, { broken: true });
  await launch(s, 'prompt', d);
  assert.ok(await waitFor(join(s.home, 'node-failed')), logOf(s.home));
  await new Promise((r) => setTimeout(r, 1000)); // the bootstrap's cleanup runs after it writes node-failed
  assert.equal(readFileSync(join(s.home, 'node-failed'), 'utf8').trim(), 'extract');
  const left = readdirSync(join(s.home, 'node'));
  assert.ok(!left.some((f) => /^v/.test(f)), `no Node folder: ${left}`);
  assert.ok(!left.some((f) => f.startsWith('.tmp-')), `no temp folder: ${left}`);
  assert.equal(existsSync(join(s.home, 'node.lock')), false, 'lock removed');
  assert.equal(existsSync(join(s.home, 'ran---do-setup.txt')), false);
  assert.match(logOf(s.home), /could not get Node\.js \(extract\)/);
});

test('R7.1 offline: one clear log line, no new attempt for 10 minutes, then it recovers', async () => {
  const s = emptyHome(); const d = withDist(s);
  const offline = { ...d, DIST: d.DIST + '/nowhere' };
  await launch(s, 'prompt', offline);
  assert.ok(await waitFor(join(s.home, 'node-failed')), logOf(s.home));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(readFileSync(join(s.home, 'node-failed'), 'utf8').trim(), 'network');
  assert.equal(logOf(s.home).match(/could not get Node\.js \(network\)/g)?.length, 1);
  const before = logOf(s.home);
  await launch(s, 'prompt', d); // within the 10 minutes: quiet
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(logOf(s.home), before, 'no second attempt');
  const old = new Date(Date.now() - 11 * 60000);
  utimesSync(join(s.home, 'node-failed'), old, old);
  await launch(s, 'prompt', d);
  assert.ok(await waitFor(join(s.home, 'ran---do-setup.txt')), logOf(s.home));
  assert.equal(existsSync(join(s.home, 'node-failed')), false, 'the failure is cleared');
});

test('R2.2 D9: with its own pin absent, a launcher uses a newer verified private Node instead of downloading', async () => {
  const s = emptyHome(); const d = withDist(s);
  const newer = join(s.home, 'node', 'v24.99.0');
  mkdirSync(join(newer, WIN ? '' : 'bin'), { recursive: true });
  const exe = join(newer, WIN ? 'node.exe' : 'bin/node');
  try { linkSync(process.execPath, exe); } catch { copyFileSync(process.execPath, exe); }
  writeFileSync(join(newer, '.verified'), 'f'.repeat(64));
  mkdirSync(join(s.home, 'node', 'v24.1.0'), { recursive: true }); // an older one, unverified: never used
  const r = await launch(s, 'prompt', d);
  assert.equal(r.code, 0, r.err);
  assert.match(JSON.parse(readFileSync(join(s.home, 'ran-prompt.txt'), 'utf8')).node, /v24\.99\.0/);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(existsSync(join(s.home, 'node', V)), false, 'no download');
});

test('R9.2b once the plugin is gone from Claude Code\'s plugin list, a chat still open does nothing (the stop marker went with the plugin data)', async () => {
  const s = emptyHome(); const d = withDist(s);
  const reg = join(s.dir, 'plugins'); // the registry sits next to the Read Aloud folder (~/.claude/plugins)
  mkdirSync(reg, { recursive: true });
  writeFileSync(join(reg, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'other@x': [] } }));
  const r = await launch(s, 'prompt', d);
  assert.equal(r.code, 0, r.err);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(existsSync(join(s.home, 'node')), false, 'no bootstrap');
  writeFileSync(join(reg, 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'readaloud@readaloud': [] } }));
  await launch(s, 'prompt', d); // reinstalled: it works again
  assert.ok(await waitFor(join(s.home, 'ran---do-setup.txt')), logOf(s.home));
});

test('R1.2b a download killed mid-way (its lock left behind, owner gone) is redone cleanly', async () => {
  const s = emptyHome(); const d = withDist(s);
  const lock = join(s.home, 'node.lock');
  mkdirSync(join(s.home, 'node', '.tmp-999999'), { recursive: true }); // its half-done temp folder
  if (WIN) writeFileSync(lock, '999999'); else { mkdirSync(lock); writeFileSync(join(lock, 'pid'), '999999'); }
  const old = new Date(Date.now() - 2 * 60000);
  utimesSync(lock, old, old);
  await launch(s, 'prompt', d);
  assert.ok(await waitFor(join(s.home, 'ran---do-setup.txt')), logOf(s.home));
  assert.equal(readFileSync(join(s.home, 'node', V, '.verified'), 'utf8').trim(), d.hash);
});
