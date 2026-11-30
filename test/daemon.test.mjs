import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync as mkdtemp, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCore, SLOW_NOTICE } from '../daemon.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';
import { CLOSING_LINE } from '../summarize.mjs';
import { speakable, readOut, findBlocks } from '../lib/text.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

// A fake Haiku child: lines are streamed on demand; fail() ends it with an error.
function fakeChildFactory(script = {}) {
  const made = [];
  const factory = ({ systemPrompt, session }) => {
    const c = { systemPrompt, session, sent: null, killed: false, error: null, firstTextAt: null };
    const plan = script[made.length] ?? { lines: ['Main point.', 'Should I go on?'] };
    c.send = (text) => { c.sent = text; };
    c.kill = () => { c.killed = true; };
    c.alive = () => !c.killed;
    c.lines = async function* () {
      for (const l of plan.lines ?? []) { await new Promise((r) => setTimeout(r, plan.delay ?? 1)); if (c.killed) return; yield l; }
      if (plan.wait) await new Promise((r) => setTimeout(r, plan.wait));
      if (plan.fail) c.error = new Error(plan.fail);
    };
    made.push(c);
    return c;
  };
  factory.made = made;
  return factory;
}

// A fake speaker: records every reply's pieces; a reply "plays" until stop() or the next speak.
function fakeSpeaker() {
  const sp = { replies: [], stops: 0, playing: 0, maxPlaying: 0 };
  sp.speak = async (pieces, { onPiece } = {}) => {
    const reply = { pieces: [], at: [], stopped: false, t0: Date.now() };
    sp.replies.push(reply);
    sp.current = reply;
    sp.playing++; sp.maxPlaying = Math.max(sp.maxPlaying, sp.playing);
    try {
      for await (const p of pieces) { if (reply.stopped) break; reply.pieces.push(p); reply.at.push(Date.now() - reply.t0); onPiece?.({ text: p }); }
      await new Promise((r) => { reply.finish = r; if (reply.stopped) r(); setTimeout(r, 30); });
    } finally { sp.playing--; }
    return { pieces: reply.pieces, stopped: reply.stopped };
  };
  sp.stop = async () => { sp.stops++; if (sp.current) { sp.current.stopped = true; sp.current.finish?.(); } };
  return sp;
}

function makeCore({ state = {}, script, now, timeouts, startChild } = {}) {
  const st = { ...DEFAULTS, pieceSentences: '1', leadIn: false, ...state };
  const speaker = fakeSpeaker(), children = fakeChildFactory(script), log = [], errors = [];
  const player = { prepared: 0, prepare() { this.prepared++; } };
  const core = createCore({ getState: () => st, speaker, player, startChild: startChild ?? children, log: (m) => log.push(m), now: now ?? (() => Date.now()),
    onError: (kind, msg) => errors.push({ kind, msg }), timeouts });
  return { core, speaker, children, log, st, player, errors };
}
const noClaude = () => { throw new Error('claude binary not found'); };
const BLOCKED = 'Here is the change.\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n' + Array(60).fill('word').join(' ') + '.';
const LONG = Array(60).fill('word').join(' ') + '.';

test('T1: an empty reply speaks nothing', async () => {
  const { core, speaker } = makeCore();
  await core.speak({ session_id: 'a', text: '   ' });
  assert.equal(speaker.replies.length, 0);
});

test('F9: Haiku dies after 2 sentences: those 2 are spoken, no retry; dies before any text: one retry', async () => {
  const a = makeCore({ script: { 0: { lines: ['One.', 'Two.'], fail: 'boom' } } });
  await a.core.prompt({ session_id: 's' });
  await a.core.speak({ session_id: 's', text: LONG });
  assert.deepEqual(a.speaker.replies[0].pieces, ['One.', 'Two.']);
  assert.equal(a.children.made.length, 1, 'no retry after speech started');
  assert.ok(a.log.some((m) => /boom/.test(m)));
  const b = makeCore({ script: { 0: { lines: [], fail: 'auth' }, 1: { lines: ['Retried fine.'] } } });
  await b.core.prompt({ session_id: 's' });
  await b.core.speak({ session_id: 's', text: LONG });
  assert.equal(b.children.made.length, 2, 'one retry with a fresh child');
  assert.deepEqual(b.speaker.replies.at(-1).pieces, ['Retried fine.']);
});

test('M16b: a prompt in session B leaves session A speaking and A\'s child alone; a prompt in A stops A', async () => {
  const { core, speaker, children } = makeCore({ script: { 1: { lines: ['A one.', 'A two.', 'A three.'], delay: 40 } } });
  await core.prompt({ session_id: 'B' });
  await core.prompt({ session_id: 'A' });
  const childA = children.made[1];
  const speakingA = core.speak({ session_id: 'A', text: LONG });
  await new Promise((r) => setTimeout(r, 50));
  await core.prompt({ session_id: 'B' });
  assert.equal(childA.killed, false, "A's child untouched by B's prompt");
  assert.equal(speaker.stops, 0, 'A keeps speaking');
  assert.equal(children.made[2].session, 'B', 'B got its own child');
  await core.prompt({ session_id: 'A' });
  assert.equal(speaker.stops, 1, 'a prompt in A stops A');
  await speakingA;
});

test('M14b: suppress applies to the same session within 60 s only', async () => {
  let t = 0;
  const { core, speaker } = makeCore({ now: () => t });
  await core.prompt({ session_id: 'A', isReadaloud: true });
  await core.speak({ session_id: 'B', text: 'Session B reply is spoken here.' });
  assert.equal(speaker.replies.length, 1, 'another session is not suppressed');
  await core.speak({ session_id: 'A', text: 'Off.' });
  assert.equal(speaker.replies.length, 1, "the command's own reply is dropped");
  await core.speak({ session_id: 'A', text: 'A real reply after the command.' });
  assert.equal(speaker.replies.length, 2, 'used once');
  await core.prompt({ session_id: 'A', isReadaloud: true });
  t += 61000;
  await core.speak({ session_id: 'A', text: 'Too late to be suppressed.' });
  assert.equal(speaker.replies.length, 3, 'expired after 60 s');
});

test('F3i: 30 min with no heartbeat, prompt or speak -> the daemon asks to exit; activity resets it', async () => {
  let t = 0;
  const { core } = makeCore({ now: () => t });
  t = 29 * 60000; assert.equal(core.idleExpired(), false);
  core.heartbeat();
  t += 29 * 60000; assert.equal(core.idleExpired(), false);
  t += 2 * 60000; assert.equal(core.idleExpired(), true);
});

test('F3d: 6 daemons started at once -> exactly one holds the lock and the rest exit without loading', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ra-lock-'));
  const lockMod = new URL('../lib/lock.mjs', import.meta.url).href;
  const script = join(dir, 'start.mjs');
  writeFileSync(script, `import { takeLock } from ${JSON.stringify(lockMod)};\nconst got = takeLock(process.argv[2]);\nprocess.stdout.write(got ? 'LOCKED' : 'EXIT');\nif (got) setTimeout(() => {}, 1500);\n`);
  for (const stale of [false, true]) {
    const lock = join(dir, stale ? 'stale.lock' : 'fresh.lock');
    if (stale) writeFileSync(lock, '999999');
    const outs = await Promise.all(Array.from({ length: 6 }, () => new Promise((res) => {
      let o = ''; const p = spawn(process.execPath, [script, lock]); p.stdout.on('data', (d) => (o += d)); p.on('exit', () => res(o));
    })));
    assert.equal(outs.filter((o) => o === 'LOCKED').length, 1, `exactly one lock holder (stale=${stale})`);
    assert.equal(outs.filter((o) => o === 'EXIT').length, 5);
  }
});

// the old one-sentence lead-in test is replaced by the bridge tests in test/fixes.test.mjs

test('replay speaks the last reply again; timings are kept for /health', async () => {
  const { core, speaker } = makeCore();
  assert.equal(core.replay(), null, 'nothing to replay yet');
  await core.speak({ session_id: 'a', text: 'A short reply to replay later.' });
  assert.ok(Number.isFinite(core.lastTimings.firstPieceMs));
  await core.replay();
  assert.deepEqual(speaker.replies[1].pieces, speaker.replies[0].pieces);
});

// F4 with short constants: the notice at 50 ms (8 s live), the give-up at 200 ms (20 s live).
const FAST = { slowNoticeMs: 50, giveUpMs: 200, blockWaitMs: 50 };

test('F4: no text by the notice time -> "Summary is slow" is spoken then, and the late lines are still spoken', async () => {
  const { core, speaker, log } = makeCore({ timeouts: FAST, script: { 0: { lines: ['Main point.', 'Second point.'], delay: 100 } } });
  await core.prompt({ session_id: 's' });
  await core.speak({ session_id: 's', text: LONG });
  const r = speaker.replies[0];
  assert.deepEqual(r.pieces, [SLOW_NOTICE, 'Main point.', 'Second point.'], 'notice once, no line lost');
  assert.ok(r.at[0] >= 40 && r.at[0] < 95, `notice spoken at the notice time, before the first line (${r.at[0]} ms)`);
  assert.ok(!log.some((m) => /giving up/.test(m)));
});

test('F4: still no text by the give-up time -> silent give-up, child killed, logged', async () => {
  const { core, speaker, children, log } = makeCore({ timeouts: FAST, script: { 0: { lines: ['Too late.'], delay: 300 } } });
  await core.prompt({ session_id: 's' });
  await core.speak({ session_id: 's', text: LONG });
  assert.deepEqual(speaker.replies[0].pieces, [SLOW_NOTICE]);
  assert.equal(children.made[0].killed, true);
  assert.equal(children.made.length, 1, 'no retry after a give-up');
  assert.ok(log.some((m) => /giving up/.test(m)));
});

test('F9b: minimal, child fails before any text -> retry, and the closing line is said once', async () => {
  const { core, speaker, children } = makeCore({ state: { mode: 'minimal' }, script: { 0: { lines: [], fail: 'boom' }, 1: { lines: ['Retried.'] } } });
  await core.prompt({ session_id: 's' });
  await core.speak({ session_id: 's', text: LONG });
  assert.equal(children.made.length, 2, 'retried');
  assert.deepEqual(speaker.replies[0].pieces, ['Retried.', CLOSING_LINE]);
});

test('F9c: compact + read out, child fails before any text -> retry, and each block is read once', async () => {
  const { core, speaker, children } = makeCore({ state: { blocks: 'readout' }, script: { 0: { lines: [], fail: 'boom' }, 1: { lines: ['I changed two lines.'] } } });
  await core.speak({ session_id: 's', text: BLOCKED });
  assert.equal(children.made.length, 2, 'retried');
  const first = readOut(findBlocks(BLOCKED)[0])[0];
  const pieces = speaker.replies[0].pieces;
  assert.equal(pieces[0], 'I changed two lines.');
  assert.equal(pieces.filter((p) => p === first).length, 1, 'the block is read once');
});

test('F7: a child that fails with an auth error -> login-expired is reported, nothing thrown', async () => {
  const fail = { lines: [], fail: '401 unauthorized: please log in' };
  const { core, errors, log } = makeCore({ script: { 0: fail, 1: fail } });
  await core.prompt({ session_id: 's' });
  await core.speak({ session_id: 's', text: LONG });
  assert.ok(errors.some((e) => e.kind === 'login-expired'));
  assert.ok(log.some((m) => /401/.test(m)));
});

test('claude missing: /prompt still prepares the player and reports claude-missing once; /speak reads the reply as is', async () => {
  const { core, player, errors, speaker } = makeCore({ startChild: noClaude });
  await core.prompt({ session_id: 's' });
  assert.equal(player.prepared, 1);
  assert.ok(errors.some((e) => e.kind === 'claude-missing'));
  await core.speak({ session_id: 's', text: LONG });
  assert.ok(speaker.replies[0].pieces.length > 0, 'read word for word, not dropped');
  assert.equal(errors.filter((e) => e.kind === 'claude-missing').length, 1);
});

test('M5f: word + summarize, the block summary is late -> speech waits the block time, says the point marker, goes on', async () => {
  const { core, speaker, children } = makeCore({ state: { mode: 'word', blocks: 'summarize' }, timeouts: FAST, script: { 0: { lines: ['1. It sets a and b.'], delay: 150 } } });
  await core.speak({ session_id: 's', text: BLOCKED });
  const marker = speakable(BLOCKED, { blocks: 'point' }).find((x) => x.type === 'block').text;
  const r = speaker.replies[0];
  const i = r.pieces.indexOf(marker);
  assert.ok(i > 0, 'the point marker is spoken in place of the block');
  assert.ok(r.at[i] >= 45, `waited for the summary first (${r.at[i]} ms)`);
  assert.ok(r.pieces.length > i + 1, 'speech goes on after the block');
  assert.equal(children.made[0].killed, true, 'the block child is killed when the reply ends');
});

test('word + summarize: an on-time block summary is used; a missing claude falls back to the marker', async () => {
  const a = makeCore({ state: { mode: 'word', blocks: 'summarize' }, timeouts: FAST, script: { 0: { lines: ['1. It sets a and b.'] } } });
  await a.core.speak({ session_id: 's', text: BLOCKED });
  assert.ok(a.speaker.replies[0].pieces.includes('It sets a and b.'));
  const b = makeCore({ state: { mode: 'word', blocks: 'summarize' }, timeouts: FAST, startChild: noClaude });
  await b.core.speak({ session_id: 's', text: BLOCKED });
  const marker = speakable(BLOCKED, { blocks: 'point' }).find((x) => x.type === 'block').text;
  assert.ok(b.speaker.replies[0].pieces.includes(marker));
  assert.ok(b.errors.some((e) => e.kind === 'claude-missing'));
});

test('word + summarize: /stop kills the block child', async () => {
  const { core, children } = makeCore({ state: { mode: 'word', blocks: 'summarize' }, script: { 0: { lines: ['1. Late.'], delay: 500 } } });
  const p = core.speak({ session_id: 's', text: BLOCKED });
  await new Promise((r) => setTimeout(r, 20));
  await core.stop();
  assert.equal(children.made[0].killed, true);
  await p;
});

test("queue mode: replies play one at a time in order; a prompt drops that session's queued reply; stop drops all", async () => {
  const { core, speaker } = makeCore({ state: { newReply: 'queue' } });
  const pA = core.speak({ session_id: 'A', text: 'Reply from A.' });
  const pB = core.speak({ session_id: 'B', text: 'Reply from B.' });
  const pC = core.speak({ session_id: 'C', text: 'Reply from C.' });
  const pC2 = core.speak({ session_id: 'C', text: 'Second from C.' });
  await core.prompt({ session_id: 'B' });
  const [, rB] = await Promise.all([pA, pB, pC, pC2]);
  assert.deepEqual(rB, { skipped: 'cancelled' });
  assert.deepEqual(speaker.replies.map((r) => r.pieces[0]), ['Reply from A.', 'Reply from C.', 'Second from C.']);
  assert.equal(speaker.maxPlaying, 1, 'never two at once');
  const q1 = core.speak({ session_id: 'A', text: 'One more from A.' });
  const q2 = core.speak({ session_id: 'B', text: 'One more from B.' });
  await core.stop();
  assert.deepEqual(await q2, { skipped: 'cancelled' });
  await q1;
  assert.equal(speaker.replies.length, 4);
});

test('timings: the log line has the hook time, Haiku first text, first sentence, first write and total', async () => {
  const { core, log } = makeCore({ script: { 0: { lines: ['Main point.'], delay: 20 } } });
  await core.prompt({ session_id: 's' });
  await core.speak({ session_id: 's', text: LONG, at: Date.now() - 100 });
  const line = log.find((m) => m.startsWith('spoke session s'));
  assert.match(line, /hook=\d{4}-\d\d-\d\dT\S+ speak=\+\d+ haikuFirstText=\+\d+ firstSentence=\+\d+ firstWrite=\+\d+ total=\+\d+ gaps=\d+/, 'the log also counts gaps: pieces that arrived after the audio ran out');
  const t = core.lastTimings;
  assert.ok(t.speakMs >= 100 && t.haikuFirstTextMs >= t.speakMs && t.firstSentenceMs >= t.haikuFirstTextMs && t.firstWriteMs >= t.firstSentenceMs && t.totalMs >= t.firstWriteMs, JSON.stringify(t));
});

test('give-up: minimal or read out, no Haiku text by the give-up time -> only the notice, no closing line or blocks', async () => {
  const m = makeCore({ state: { mode: 'minimal' }, timeouts: FAST, script: { 0: { lines: ['Too late.'], delay: 300 } } });
  await m.core.prompt({ session_id: 's' });
  await m.core.speak({ session_id: 's', text: LONG });
  assert.deepEqual(m.speaker.replies[0].pieces, [SLOW_NOTICE]);
  const r = makeCore({ state: { blocks: 'readout' }, timeouts: FAST, script: { 0: { lines: ['Too late.'], delay: 300 } } });
  await r.core.speak({ session_id: 's', text: BLOCKED });
  assert.deepEqual(r.speaker.replies[0].pieces, [SLOW_NOTICE]);
});

test('both attempts fail before any text -> nothing is spoken (no closing line, no blocks)', async () => {
  const fail = { lines: [], fail: 'boom' };
  const m = makeCore({ state: { mode: 'minimal' }, script: { 0: fail, 1: fail } });
  await m.core.prompt({ session_id: 's' });
  await m.core.speak({ session_id: 's', text: LONG });
  assert.equal(m.children.made.length, 2);
  assert.deepEqual(m.speaker.replies[0].pieces, []);
  const r = makeCore({ state: { blocks: 'readout' }, script: { 0: fail, 1: fail } });
  await r.core.speak({ session_id: 's', text: BLOCKED });
  assert.equal(r.children.made.length, 2);
  assert.deepEqual(r.speaker.replies[0].pieces, []);
});

test('stop on type off: a prompt in the speaking session leaves the answering child alone; on: it is killed', async () => {
  const lines = { lines: ['One.', 'Two.', 'Three.'], delay: 40 };
  const off = makeCore({ state: { stopOnType: false }, script: { 0: lines } });
  await off.core.prompt({ session_id: 's' });
  const p = off.core.speak({ session_id: 's', text: LONG });
  await new Promise((r) => setTimeout(r, 50));
  await off.core.prompt({ session_id: 's' });
  assert.equal(off.children.made[0].killed, false, 'the answering child keeps streaming');
  await p;
  assert.equal(off.speaker.stops, 0);
  assert.deepEqual(off.speaker.replies[0].pieces, ['One.', 'Two.', 'Three.']);
  const on = makeCore({ script: { 0: lines } });
  await on.core.prompt({ session_id: 's' });
  const q = on.core.speak({ session_id: 's', text: LONG });
  await new Promise((r) => setTimeout(r, 50));
  await on.core.prompt({ session_id: 's' });
  assert.equal(on.children.made[0].killed, true);
  await q;
});

test('a waiting child with no /speak for 10 min is killed', async () => {
  let t = 0;
  const { core, children } = makeCore({ now: () => t });
  await core.prompt({ session_id: 'a' });
  t = 5 * 60000;
  await core.prompt({ session_id: 'b' });
  t = 10 * 60000 - 1; core.expireChildren();
  assert.equal(children.made[0].killed, false);
  t = 10 * 60000 + 1; core.expireChildren();
  assert.equal(children.made[0].killed, true);
  assert.equal(children.made[1].killed, false, 'a younger child stays');
  assert.deepEqual([...core.children.keys()], ['b']);
});

test('read aloud off: /prompt starts no spare player', async () => {
  const { core, player } = makeCore({ state: { enabled: false } });
  await core.prompt({ session_id: 's' });
  assert.equal(player.prepared, 0);
});

test('readBody: a UTF-8 character split across chunks is decoded whole', async () => {
  const { PassThrough } = await import('node:stream');
  const { readBody } = await import('../daemon.mjs');
  const req = new PassThrough();
  const buf = Buffer.from(JSON.stringify({ text: 'café — done' }));
  const cut = buf.indexOf(Buffer.from('é')) + 1;
  const p = readBody(req);
  req.write(buf.subarray(0, cut)); req.end(buf.subarray(cut));
  assert.equal(JSON.parse(await p).text, 'café — done');
});

test('retry: a prompt during a failing first attempt leaves its new waiting child in place, unkilled', async () => {
  const { core, children } = makeCore({ state: { stopOnType: false }, script: { 0: { lines: [], fail: 'boom', wait: 60 }, 2: { lines: ['Retried.'] } } });
  await core.prompt({ session_id: 's' });
  const p = core.speak({ session_id: 's', text: LONG });
  await new Promise((r) => setTimeout(r, 20));
  await core.prompt({ session_id: 's' });
  const waiting = children.made[1];
  await p;
  assert.equal(children.made.length, 3, 'the retry spawned its own child');
  assert.equal(core.children.get('s')?.child, waiting, 'the waiting child is still in the map');
  assert.equal(waiting.killed, false);
});

test('stop on type off: a /readaloud prompt and its suppressed reply leave the playing reply whole', async () => {
  const { core, speaker, children } = makeCore({ state: { stopOnType: false }, script: { 0: { lines: ['One.', 'Two.', 'Three.'], delay: 40 } } });
  await core.prompt({ session_id: 's' });
  const p = core.speak({ session_id: 's', text: LONG });
  await new Promise((r) => setTimeout(r, 50));
  await core.prompt({ session_id: 's', isReadaloud: true });
  const r = await core.speak({ session_id: 's', text: 'Off.' });
  assert.equal(r.skipped, 'suppressed');
  assert.equal(children.made[0].killed, false, 'the answering child keeps streaming');
  assert.equal(children.made[1].killed, true, 'the waiting child is killed');
  await p;
  assert.deepEqual(speaker.replies[0].pieces, ['One.', 'Two.', 'Three.']);
});

test('minimal + read out: the child prepared on /prompt is used', async () => {
  const { core, speaker, children } = makeCore({ state: { mode: 'minimal', blocks: 'readout' }, script: { 0: { lines: ['Main point.'] } } });
  await core.prompt({ session_id: 's' });
  await core.speak({ session_id: 's', text: BLOCKED });
  assert.equal(children.made.length, 1, 'no cold child at /speak');
  assert.equal(children.made[0].sent, BLOCKED);
  assert.deepEqual(speaker.replies[0].pieces, ['Main point.', CLOSING_LINE]);
});

test('replace: a second reply in the same session kills the child answering the first', async () => {
  const { core, speaker, children } = makeCore({ script: { 0: { lines: ['One.', 'Two.', 'Three.'], delay: 40 }, 1: { lines: ['New.'] } } });
  await core.prompt({ session_id: 's' });
  const p = core.speak({ session_id: 's', text: LONG });
  await new Promise((r) => setTimeout(r, 50));
  await core.speak({ session_id: 's', text: LONG + ' again' });
  await p;
  assert.equal(children.made[0].killed, true, 'the old answering child is killed');
  assert.deepEqual(speaker.replies.at(-1).pieces, ['New.']);
});

test('off everywhere while a /readaloud line plays: the line is kept whole, waiting children are killed', async () => {
  const { core, speaker, children, st } = makeCore();
  await core.prompt({ session_id: 's' });
  const p = core.say({ text: 'Read Aloud is off everywhere.' });
  await new Promise((r) => setTimeout(r, 5));
  st.enabled = false;
  await core.settingsChanged(st);
  assert.equal(speaker.stops, 0, 'the line is not stopped');
  assert.ok(children.made.length > 0 && children.made.every((c) => c.killed), 'children killed');
  await p;
  assert.equal(speaker.replies.at(-1).stopped, false);
  assert.deepEqual(speaker.replies.at(-1).pieces, ['Read Aloud is off everywhere.']);
});

test('rememberClaude: a missing stored path is replaced, a present one kept, a non-claude name ignored', async () => {
  const { rememberClaude } = await import('../daemon.mjs');
  const mk = (claudePath) => { const s = { st: { claudePath } }; s.get = () => s.st; s.update = (f) => Object.assign(s.st, f); return s; };
  const WIN_CLAUDE = ['C:', 'ext', 'claude' + '.exe'].join('\\');
  const real = new Set([WIN_CLAUDE, '/old/claude', '/x/node.exe']);
  const exists = (p) => real.has(p);
  let s = mk('/gone/claude');
  assert.equal(rememberClaude(WIN_CLAUDE, { store: s, exists }), true);
  assert.equal(s.st.claudePath, ['C:', 'ext', 'claude' + '.exe'].join('/'));
  s = mk(undefined);
  assert.equal(rememberClaude(WIN_CLAUDE, { store: s, exists }), true, 'none stored yet');
  s = mk('/old/claude');
  assert.equal(rememberClaude(WIN_CLAUDE, { store: s, exists }), false);
  assert.equal(s.st.claudePath, '/old/claude', 'a stored path that exists is kept');
  s = mk('/gone/claude');
  assert.equal(rememberClaude('/x/node.exe', { store: s, exists }), false);
  assert.equal(rememberClaude('/nowhere/claude', { store: s, exists }), false, 'a path that does not exist');
  assert.equal(rememberClaude(undefined, { store: s, exists }), false);
  assert.equal(s.st.claudePath, '/gone/claude');
});
