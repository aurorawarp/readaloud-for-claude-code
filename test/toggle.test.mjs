import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync as mkdtemp, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

const TOGGLE = fileURLToPath(new URL('../toggle.mjs', import.meta.url));

// a tiny fake daemon: writes the port file, checks the token, records each path it was sent
async function fakeDaemon(home, token) {
  const hits = [];
  const server = createServer((req, res) => {
    if (req.headers['x-readaloud-token'] !== token) { res.writeHead(403); return res.end(); }
    req.resume();
    req.on('end', () => { hits.push(req.url); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(join(home, 'port'), String(server.address().port));
  return { hits, close: () => new Promise((r) => server.close(r)) };
}

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'ra-toggle-'));
  const token = 'tok123';
  writeFileSync(join(home, 'state.json'), JSON.stringify({ enabled: true, mode: 'compact', token, nodePath: process.execPath }));
  return { home, token };
}

// async spawn: the fake daemon lives in this process, so a sync spawn would block it
function toggle(home, arg) {
  return new Promise((res) => {
    let out = '', err = '';
    const env = { ...process.env, READALOUD_HOME: home, READALOUD_NO_SPAWN: '1', READALOUD_HEALTH_WAIT_MS: '200' };
    delete env.CLAUDE_CODE_SESSION_ID; // outside a chat: on / off mean everywhere
    const p = spawn(process.execPath, [TOGGLE, arg], { env });
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => res({ code, out, err }));
  });
}

const state = (home) => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'));

test('M14: off/on flip enabled; stop hits /stop and leaves enabled alone', async () => {
  const { home, token } = setup();
  const d = await fakeDaemon(home, token);
  try {
    let r = await toggle(home, 'off');
    assert.equal(r.code, 0);
    assert.equal(r.err, '');
    assert.equal(r.out.trim().split('\n').length, 1, 'one line');
    assert.match(r.out, /off/);
    assert.equal(state(home).enabled, false);
    assert.equal(state(home).token, token, 'other fields kept');

    r = await toggle(home, 'stop');
    assert.equal(r.code, 0);
    assert.ok(d.hits.includes('/stop'), 'stop posted /stop');
    assert.equal(state(home).enabled, false, 'stop leaves enabled');

    r = await toggle(home, 'on');
    assert.equal(r.code, 0);
    assert.match(r.out, /on/);
    assert.equal(state(home).enabled, true);
    assert.ok(d.hits.includes('/health'), 'on checks the daemon');

    r = await toggle(home, 'stop');
    assert.equal(state(home).enabled, true, 'stop leaves enabled');
    assert.equal(d.hits.filter((h) => h === '/stop').length, 3, 'off also stops what is playing, plus the two stops');

    r = await toggle(home, 'bogus');
    assert.equal(r.code, 0);
    assert.match(r.out, /unknown option bogus/i);
  } finally { await d.close(); }
});

test('M5d: minimal / word / compact set mode and leave enabled alone', async () => {
  const { home, token } = setup();
  const d = await fakeDaemon(home, token);
  try {
    for (const enabled of [true, false]) {
      writeFileSync(join(home, 'state.json'), JSON.stringify({ ...state(home), enabled }));
      for (const mode of ['minimal', 'word', 'compact']) {
        const r = await toggle(home, mode);
        assert.equal(r.code, 0);
        assert.equal(r.out.trim().split('\n').length, 1, 'one line');
        assert.match(r.out, new RegExp(mode));
        assert.equal(state(home).mode, mode);
        assert.equal(state(home).enabled, enabled, 'enabled untouched');
      }
    }
  } finally { await d.close(); }
});

test('toggle: daemon down -> stop still exits 0 and logs, never throws', async () => {
  const { home } = setup();
  const r = await toggle(home, 'stop');
  assert.equal(r.code, 0);
  assert.equal(r.err, '');
  assert.match(readFileSync(join(home, 'log.txt'), 'utf8'), /toggle/);
});
