import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync as mkdtemp, rmSync, writeFileSync, readFileSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, authorized } from '../daemon.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';
import { createStateStore } from '../lib/state.mjs';
import { takeLock } from '../lib/lock.mjs';
import { startChild, LEAN_ENV } from '../summarize.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

// A fake child whose lines arrive after `delay` ms (Haiku "thinking"), one every 5 ms after that.
function children(plan) {
  const made = [];
  const f = ({ systemPrompt, session }) => {
    const p = plan[made.length] ?? plan.at(-1);
    const c = { session, killed: false, error: null, sent: null, send(t) { c.sent = t; }, kill() { c.killed = true; }, alive: () => !c.killed };
    c.lines = async function* () {
      await new Promise((r) => setTimeout(r, p.delay ?? 1));
      for (const l of p.lines) { if (c.killed) return; yield l; await new Promise((r) => setTimeout(r, 5)); }
    };
    made.push(c);
    return c;
  };
  f.made = made;
  return f;
}

// A speaker that "plays" each piece for playMs, so audioAhead() reports what is still due.
function playingSpeaker(playMs = 60) {
  let playEnd = 0;
  const sp = { replies: [], stops: 0, queued: 0 };
  sp.audioAhead = () => ({ ms: Math.max(0, playEnd - Date.now()), queued: 0 });
  sp.speak = async (pieces) => {
    const reply = { pieces: [], times: [] };
    sp.replies.push(reply);
    for await (const p of pieces) { reply.pieces.push(p); reply.times.push(Date.now()); playEnd = Math.max(Date.now(), playEnd) + playMs; }
    return { pieces: reply.pieces };
  };
  sp.stop = async () => { sp.stops++; };
  return sp;
}

const ANSWER = 'I fixed the parser bug. The tokenizer now skips empty lines. All 40 tests pass. I also updated the docs. Nothing else changed.';
const LONG = ANSWER + ' ' + Array(50).fill('Filler words here.').join(' ');

function core({ state = {}, plan, playMs }) {
  const st = { ...DEFAULTS, pieceSentences: '1then2', leadIn: true, ...state };
  const speaker = playingSpeaker(playMs), startChild = children(plan);
  const c = createCore({ getState: () => st, speaker, player: { prepare() {} }, startChild, audioAhead: speaker.audioAhead });
  return { c, speaker, startChild };
}

test('bridge: while Haiku thinks, the answer keeps being read sentence by sentence, then the summary takes over without repeats', async () => {
  const { c, speaker } = core({ playMs: 400, plan: [{ delay: 230, lines: ['I fixed the parser bug in the tokenizer.', 'All 40 tests pass now.', 'Should I ship it?'] }] });
  await c.prompt({ session_id: 's' });
  await c.speak({ session_id: 's', text: LONG, final: ANSWER });
  const p = speaker.replies[0].pieces;
  assert.equal(p[0], 'I fixed the parser bug.', 'the first answer sentence plays at once');
  assert.ok(p.includes('The tokenizer now skips empty lines.'), 'a second answer sentence fills the wait');
  const bridged = p.slice(0, p.findIndex((x) => /Should I ship it\?/.test(x)));
  assert.ok(bridged.length >= 2 && bridged.length <= 5, `paced by playback, not grabbed all at once (${bridged.length})`);
  assert.ok(p.some((x) => /Should I ship it\?/.test(x)), 'the summary follows');
  assert.ok(!p.some((x) => /in the tokenizer\./.test(x)), 'a summary sentence repeating a bridged one is skipped');
  assert.ok(!p.some((x) => /Filler words/.test(x)), 'never reads past the answer into the rest of the turn');
});

test('bridge: a fast Haiku stops the bridge after the first sentence', async () => {
  const { c, speaker } = core({ plan: [{ delay: 1, lines: ['The tests pass now.', 'Should I ship it?'] }], playMs: 1500 });
  await c.prompt({ session_id: 's' });
  await c.speak({ session_id: 's', text: LONG, final: ANSWER });
  const p = speaker.replies[0].pieces;
  assert.equal(p[0], 'I fixed the parser bug.');
  assert.ok(!p.includes('The tokenizer now skips empty lines.'), 'no second bridge sentence once the summary is ready');
});

test('bridge: minimal reads at most 1 answer sentence, then waits for the summary', async () => {
  const { c, speaker } = core({ state: { mode: 'minimal' }, plan: [{ delay: 250, lines: ['Two files changed.', 'Should I ship it?'] }] });
  await c.prompt({ session_id: 's' });
  await c.speak({ session_id: 's', text: LONG, final: ANSWER });
  const p = speaker.replies[0].pieces.join(' | ');
  assert.match(p, /^I fixed the parser bug\. \| /);
  assert.ok(!p.includes('The tokenizer now skips'), 'only one bridge sentence in minimal');
  assert.match(p, /Should I ship it\?.*The rest is in my reply\.$/);
});

test('lean child: no CLAUDE.md, memory, attachments or inherited CLAUDE* variables, and an empty working folder', () => {
  let got;
  const spawnFn = (cmd, args, opts) => { got = opts; return { pid: 1, stdout: { on() {}, setEncoding() {} }, stderr: { on() {}, setEncoding() {} }, stdin: { on() {}, write() {}, end() {} }, on() {}, kill() {} }; };
  startChild({ claudePath: 'claude', systemPrompt: 'x', spawnFn, env: { PATH: 'p', CLAUDE_EFFORT: 'medium', CLAUDE_CODE_SESSION_ID: 'abc', CLAUDECODE: '1', ANTHROPIC_MODEL: 'opus', USERPROFILE: 'u' } });
  for (const k of ['CLAUDE_EFFORT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'ANTHROPIC_MODEL']) assert.equal(got.env[k], undefined, `${k} not inherited`);
  assert.equal(got.env.PATH, 'p');
  assert.equal(got.env.USERPROFILE, 'u', 'the login still resolves');
  for (const [k, v] of Object.entries(LEAN_ENV)) assert.equal(got.env[k], v);
  assert.equal(got.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, '1');
  assert.equal(got.env.READALOUD_CHILD, '1');
  assert.ok(got.cwd && readdirSync(got.cwd).length === 0, 'runs in an empty folder');
});

test('token: a request is refused when state.json has no token, even with no header', () => {
  assert.equal(authorized(undefined, undefined), false);
  assert.equal(authorized('', ''), false);
  assert.equal(authorized('abc', 'abd'), false);
  assert.equal(authorized('abc', 'abc'), true);
});

test('state: an update while state.json is unreadable keeps the token, nodePath and claudePath', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ra-st-'));
  const file = join(dir, 'state.json');
  const store = createStateStore({ file });
  store.update({ token: 'secret', nodePath: 'n', claudePath: 'c' });
  writeFileSync(file, '{ broken');
  store.update({ enabled: false });
  const disk = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(disk.token, 'secret');
  assert.equal(disk.nodePath, 'n');
  assert.equal(disk.enabled, false);
});

test('lock: an empty lock older than 2 s is stale and removed; a fresh empty one still means "someone is starting"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ra-lk-'));
  const lock = join(dir, 'daemon.lock');
  writeFileSync(lock, '');
  assert.equal(takeLock(lock), false, 'fresh empty lock: another starter');
  const old = (Date.now() - 5000) / 1000;
  utimesSync(lock, old, old);
  assert.equal(takeLock(lock), true, 'old empty lock: stale, taken');
});

test('prepareOnly starts a child without stopping speech; the 3-child cap counts the answering ones too', async () => {
  const { c, speaker, startChild } = core({ plan: [{ delay: 60, lines: ['A.', 'B.'] }] });
  await c.prompt({ session_id: 'a' });
  const speaking = c.speak({ session_id: 'a', text: LONG, final: ANSWER });
  await new Promise((r) => setTimeout(r, 20));
  c.prepareOnly({ session_id: 'a' });
  assert.equal(speaker.stops, 0, 'prepare does not stop speech');
  await c.prompt({ session_id: 'b' });
  await c.prompt({ session_id: 'c' });
  await c.prompt({ session_id: 'd' });
  const alive = startChild.made.filter((x) => !x.killed).length;
  assert.ok(alive <= 3, `at most 3 children alive (${alive})`);
  await speaking;
});

test('lock held by a running process that is not our daemon (PID reused): taken over after 30 s if it never answers', async () => {
  const { takeLockOrStale } = await import('../lib/lock.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ra-lk2-'));
  const lock = join(dir, 'daemon.lock');
  const old = (Date.now() - 60000) / 1000;
  writeFileSync(lock, String(process.pid)); // a live process: this test runner, not a daemon
  utimesSync(lock, old, old);
  assert.equal(await takeLockOrStale(lock, { probe: async () => true }), false, 'it answers: a real daemon, leave it');
  assert.equal(await takeLockOrStale(lock, { probe: async () => false }), true, 'silent for 30 s+: stale, taken');
  assert.equal(readFileSync(lock, 'utf8'), String(process.pid), 'now holds our PID');
  writeFileSync(lock, String(process.pid)); // fresh lock, silent owner: maybe still starting
  assert.equal(await takeLockOrStale(lock, { probe: async () => false }), false, 'younger than 30 s: never taken');
});
