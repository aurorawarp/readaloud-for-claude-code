import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync as mkdtemp, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

const HOOK = fileURLToPath(new URL('../hook.mjs', import.meta.url));

function runHook(arg, stdin, env) {
  return new Promise((res) => {
    let out = '', err = '';
    const p = spawn(process.execPath, [HOOK, arg], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => res({ code, out, err }));
    p.stdin.end(stdin);
  });
}

test('M19: malformed stdin or a dead daemon -> exit 0, nothing on stdout or stderr, the error only in log.txt', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ra-hook-'));
  const env = { READALOUD_HOME: home, READALOUD_NO_SPAWN: '1', READALOUD_HEALTH_WAIT_MS: '200' };
  for (const [arg, stdin] of [['stop', '{ not json'], ['prompt', '{ not json'], ['stop', JSON.stringify({ session_id: 's', transcript_path: join(home, 'missing.jsonl'), last_assistant_message: 'Hi there.' })], ['prompt', JSON.stringify({ session_id: 's', prompt: 'hello' })], ['bogus', '{}']]) {
    const r = await runHook(arg, stdin, env);
    assert.equal(r.code, 0, `${arg} exits 0`);
    assert.equal(r.out, '', `${arg}: no stdout`);
    assert.equal(r.err, '', `${arg}: no stderr`);
  }
  const log = readFileSync(join(home, 'log.txt'), 'utf8');
  assert.match(log, /hook stop: .*JSON/i);
  assert.match(log, /daemon (unreachable|not running)/i);
});

test('F1: inside our own Haiku child (READALOUD_CHILD=1) the hook does nothing at all', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ra-hook-'));
  const r = await runHook('stop', JSON.stringify({ session_id: 's', last_assistant_message: 'x' }), { READALOUD_HOME: home, READALOUD_CHILD: '1', READALOUD_NO_SPAWN: '1' });
  assert.equal(r.code, 0);
  assert.equal(r.out + r.err, '');
  assert.equal(existsSync(join(home, 'log.txt')), false, 'no log line, no daemon contact');
});

test('stop hook: stdin split inside a UTF-8 character reaches /speak whole, and at is when the hook started', async () => {
  const { createServer } = await import('node:http');
  const home = mkdtempSync(join(tmpdir(), 'ra-hook-'));
  const got = {};
  const server = createServer((req, res) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => (b += c));
    req.on('end', async () => {
      if (req.url === '/health') await new Promise((r) => setTimeout(r, 300));
      else got[req.url] = { body: JSON.parse(b), arrived: Date.now() };
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(join(home, 'port'), String(server.address().port));
  writeFileSync(join(home, 'state.json'), JSON.stringify({ token: 't' }));
  const buf = Buffer.from(JSON.stringify({ session_id: 's', transcript_path: join(home, 'none.jsonl'), last_assistant_message: 'Café — done.' }));
  const cut = buf.indexOf(Buffer.from('é')) + 1;
  const started = Date.now();
  const r = await new Promise((res) => {
    const p = spawn(process.execPath, [HOOK, 'stop'], { env: { ...process.env, READALOUD_HOME: home, READALOUD_NO_SPAWN: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    p.on('exit', (code) => res(code));
    p.stdin.write(buf.subarray(0, cut));
    setTimeout(() => p.stdin.end(buf.subarray(cut)), 100);
  });
  server.close();
  assert.equal(r, 0);
  const s = got['/speak'];
  assert.equal(s.body.text, 'Café — done.');
  assert.ok(s.body.at >= started && s.arrived - s.body.at >= 250, `at is taken before the health wait (${s.arrived - s.body.at} ms)`);
});

test('the hooks send the chat\'s folder; prompt also sends the start of the message (one line, at most 60 characters)', async () => {
  const { createServer } = await import('node:http');
  const home = mkdtempSync(join(tmpdir(), 'ra-hookcwd-'));
  const got = {};
  const server = createServer((req, res) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (c) => (b += c));
    req.on('end', () => { if (req.url !== '/health') got[req.url] = JSON.parse(b); res.end('{}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(join(home, 'port'), String(server.address().port));
  writeFileSync(join(home, 'state.json'), JSON.stringify({ token: 't' }));
  const run = (kind, input) => new Promise((res) => {
    const p = spawn(process.execPath, [HOOK, kind], { env: { ...process.env, READALOUD_HOME: home, READALOUD_NO_SPAWN: '1' }, stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('exit', res);
    p.stdin.end(JSON.stringify(input));
  });
  const long = 'Please fix the parser bug in the tokenizer\nand then run every test in the repo again';
  await run('prompt', { session_id: 's', cwd: 'C:\\work\\web', transcript_path: join(home, 'none.jsonl'), prompt: long });
  await run('stop', { session_id: 's', cwd: 'C:\\work\\web', transcript_path: join(home, 'none.jsonl'), last_assistant_message: 'Done.' });
  server.close();
  assert.equal(got['/prompt'].cwd, 'C:\\work\\web');
  assert.equal(got['/prompt'].title, 'Please fix the parser bug in the tokenizer and then run', 'cut at a whole word');
  assert.equal(got['/speak'].cwd, 'C:\\work\\web');
  assert.equal(got['/prompt'].transcript, join(home, 'none.jsonl'), 'the chat log, so the button can find the chat by its tab title');
  assert.equal(got['/speak'].transcript, join(home, 'none.jsonl'));
  assert.equal(got['/prompt'].isNew, true, 'no reply in the log yet: the first message of a new chat');
});
