import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync as mkdtemp, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCore } from '../daemon.mjs';
import { DEFAULTS } from '../lib/defaults.mjs';

// every temp folder is removed when the file's tests end
const made = [];
const mkdtempSync = (p) => { const d = mkdtemp(p); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

function speakerFake() {
  const sp = { replies: [], stops: 0 };
  sp.speak = async (pieces) => { const r = { pieces: [] }; sp.replies.push(r); for await (const p of pieces) { r.pieces.push(p); await new Promise((x) => setTimeout(x, 20)); } return { pieces: r.pieces }; };
  sp.stop = async () => { sp.stops++; };
  return sp;
}
function core(state = {}) {
  const st = { ...DEFAULTS, leadIn: false, ...state };
  const speaker = speakerFake();
  const c = createCore({ getState: () => st, speaker, player: { prepare() {} }, startChild: () => ({ kill() {}, send() {}, lines: async function* () {} }) });
  return { c, st, speaker };
}
const NOTE = 'Let me check the parser first. It lives in src/parse.ts. Then I will run the tests.';

test('updates are off by default: an in-between message is not spoken', async () => {
  assert.equal(DEFAULTS.updates, false);
  const { c, speaker } = core();
  const r = await c.update({ session_id: 's', pieces: [NOTE] });
  assert.equal(r.skipped, 'off');
  assert.equal(speaker.replies.length, 0);
});

test('with updates on, each new in-between message is spoken once, its first two sentences, as written', async () => {
  const { c, speaker } = core({ updates: true });
  await c.prompt({ session_id: 's' });
  await c.update({ session_id: 's', pieces: [NOTE] });
  assert.equal(speaker.replies.length, 1);
  const said = speaker.replies[0].pieces.join(' ');
  assert.match(said, /Let me check the parser first\. It lives in/);
  assert.ok(!/run the tests/.test(said), 'only the first two sentences');
  await c.update({ session_id: 's', pieces: [NOTE] });
  assert.equal(speaker.replies.length, 1, 'the same message is never spoken twice');
  await c.update({ session_id: 's', pieces: [NOTE, 'Now the tests pass.'] });
  assert.equal(speaker.replies.length, 2);
  assert.deepEqual(speaker.replies[1].pieces, ['Now the tests pass.'], 'only the new one');
  await c.prompt({ session_id: 's' });
  await c.update({ session_id: 's', pieces: ['Fresh turn note.'] });
  assert.equal(speaker.replies.length, 3, 'a new prompt starts counting again');
});

test('an update never talks over a reply that is playing, and a chat that is off gets none', async () => {
  const { c, st, speaker } = core({ updates: true, mode: 'word' }); // word for word: the reply plays at once
  await c.prompt({ session_id: 'a' });
  const playing = c.speak({ session_id: 'a', text: 'One. Two. Three. Four. Five. Six. Seven. Eight. Nine. Ten. Eleven. Twelve. Thirteen. Fourteen. Fifteen. Sixteen. Seventeen. Eighteen. Nineteen. Twenty. Twenty one. Twenty two. Twenty three. Twenty four. Twenty five. Twenty six. Twenty seven. Twenty eight. Twenty nine. Thirty. Thirty one. Thirty two. Thirty three. Thirty four. Thirty five. Thirty six. Thirty seven. Thirty eight. Thirty nine. Forty. Forty one.', final: 'One.' });
  await new Promise((r) => setTimeout(r, 30));
  const r = await c.update({ session_id: 'b', pieces: [NOTE] });
  assert.equal(r.skipped, 'busy');
  await playing;
  st.mutedSessions = { m: 'x' };
  assert.equal((await c.update({ session_id: 'm', pieces: [NOTE] })).skipped, 'off');
  assert.equal((await c.update({ session_id: 'h', pieces: [NOTE], headless: true })).skipped, 'off');
});

test('the plugin and the manual install both register the after-each-tool hook', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const hooks = JSON.parse(readFileSync(join(root, 'hooks/hooks.json'), 'utf8')).hooks;
  const h = hooks.PostToolUse.flatMap((g) => g.hooks);
  assert.equal(h.length, 2, 'the sh and the PowerShell launcher');
  for (const x of h) { assert.equal(x.async, true); assert.match(x.command, /run\.(sh|ps1)"\)*\s+update$/); }
  const { mergeHooks } = await import('../install.mjs');
  const s = mergeHooks({}, (k) => `"node" "C:/h/.claude/readaloud/hook.mjs" ${k}`);
  assert.match(s.hooks.PostToolUse[0].hooks[0].command, / update$/);
});

test('Quick start and Speak updates are settings in VS Code', () => {
  const props = JSON.parse(readFileSync(new URL('../readaloud-vscode/package.json', import.meta.url), 'utf8')).contributes.configuration.properties;
  assert.equal(props['readaloud.leadIn'].default, true);
  assert.equal(props['readaloud.updates'].default, false);
});

// ---- the hook ----
const HOOK = fileURLToPath(new URL('../hook.mjs', import.meta.url));
function runUpdateHook(home, input) {
  return new Promise((res) => {
    const p = spawn(process.execPath, [HOOK, 'update'], { env: { ...process.env, READALOUD_HOME: home, READALOUD_NO_SPAWN: '1', READALOUD_HEALTH_WAIT_MS: '200' }, stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('exit', res);
    p.stdin.end(JSON.stringify(input));
  });
}

test('the after-each-tool hook sends this turn\'s messages only when updates are on', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ra-upd-'));
  const got = [];
  const server = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { if (req.url !== '/health') got.push({ url: req.url, body: JSON.parse(b) }); res.end('{}'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(join(home, 'port'), String(server.address().port));
  const log = join(home, 't.jsonl');
  writeFileSync(log, [
    { type: 'user', message: { content: 'old prompt' }, origin: { kind: 'human' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Old turn text.' }] } },
    { type: 'user', message: { content: 'fix the parser' }, origin: { kind: 'human' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Let me check the parser.' }, { type: 'tool_use', id: 't1' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n');
  try {
    writeFileSync(join(home, 'state.json'), JSON.stringify({ token: 't', updates: false }));
    await runUpdateHook(home, { session_id: 's', transcript_path: log });
    assert.equal(got.length, 0, 'off: nothing sent, the log is not even read');
    writeFileSync(join(home, 'state.json'), JSON.stringify({ token: 't', updates: true }));
    await runUpdateHook(home, { session_id: 's', transcript_path: log });
    assert.equal(got.length, 1);
    assert.equal(got[0].url, '/update');
    assert.deepEqual(got[0].body.pieces, ['Let me check the parser.'], 'only this turn');
  } finally { server.close(); }
});
