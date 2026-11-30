import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hook.mjs', import.meta.url));
const made = [];
const tmp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });

async function fakeDaemon(home) {
  const hits = [];
  const server = createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d));
    req.on('end', () => { hits.push({ url: req.url, body: b ? JSON.parse(b) : {} }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  writeFileSync(join(home, 'port'), String(server.address().port));
  return { hits, close: () => new Promise((r) => server.close(r)) };
}

function prompt(home, text, sid = 'S', env = {}) {
  return new Promise((res) => {
    const p = spawn(process.execPath, [HOOK, 'prompt'], { env: { ...process.env, READALOUD_HOME: home, READALOUD_NO_SPAWN: '1', ...env }, stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('exit', res);
    p.stdin.end(JSON.stringify({ session_id: sid, cwd: 'C:/w', prompt: text }));
  });
}
const state = (home) => JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'));
const said = (d) => d.hits.filter((h) => h.url === '/say').map((h) => h.body.text);

function home() {
  const h = tmp('ra-rd-');
  writeFileSync(join(h, 'state.json'), JSON.stringify({ enabled: true, token: 't', mutedSessions: {} }));
  return h;
}

test('R5.1 the prompt hook applies /readaloud to its own chat: off/on for that session only, off all/on all everywhere, modes', async () => {
  const h = home(); const d = await fakeDaemon(h);
  try {
    await prompt(h, '/readaloud off', 'S');
    assert.ok(state(h).mutedSessions.S, 'this chat is off');
    assert.equal(state(h).enabled, true, 'others untouched');
    await prompt(h, '/readaloud on', 'S');
    assert.equal(state(h).mutedSessions.S, undefined);
    await prompt(h, '/readaloud off all', 'S');
    assert.equal(state(h).enabled, false);
    await prompt(h, '/readaloud on all', 'S');
    assert.equal(state(h).enabled, true);
    await prompt(h, '/readaloud minimal', 'S');
    assert.equal(state(h).mode, 'minimal');
    await prompt(h, 'just a normal message', 'S');
    assert.equal(state(h).mode, 'minimal', 'a normal prompt changes nothing');
  } finally { await d.close(); }
});

test('R5.2 the /readaloud command file runs no shell command and lists every option', async () => {
  const { commandFile } = await import('../lib/toggle.mjs');
  const text = commandFile();
  assert.ok(!/^!/m.test(text), 'no ! line');
  assert.ok(!/allowed-tools/.test(text), 'no permission rule needed');
  for (const o of ['on', 'off', 'on all', 'off all', 'stop', 'word', 'compact', 'minimal', 'uninstall']) assert.ok(text.includes(o), o);
});

test('R5.3 /readaloud results are spoken: on while off everywhere explains, a typo lists the options', async () => {
  const h = home(); const d = await fakeDaemon(h);
  try {
    await prompt(h, '/readaloud off all', 'S');
    await prompt(h, '/readaloud on', 'S');
    await prompt(h, '/readaloud of', 'S');
    const before = state(h);
    await prompt(h, '/readaloud on al', 'S');
    await prompt(h, '/readaloud off all now', 'S');
    const t = said(d);
    assert.match(t[0], /off everywhere/i);
    assert.match(t[1], /off everywhere.*on all/i, 'on for this chat while off everywhere says how to turn it all on');
    assert.match(t[2], /unknown.*on, off/i);
    assert.match(t[3], /unknown option on al.*on, off/i, 'a scope typo lists the options');
    assert.match(t[4], /unknown option off all now.*on, off/i, 'extra words list the options');
    assert.deepEqual(state(h), before, 'a scope typo changes nothing');
  } finally { await d.close(); }
});

test('R9.1 /readaloud uninstall: stop marker, plugin uninstall, says it, stops the voice, deletes exactly the command file, the folder and its own hooks', async () => {
  const { uninstall } = await import('../lib/uninstall.mjs');
  const fresh = () => {
    const root = tmp('ra-un-');
    const claudeHome = join(root, '.claude'), data = join(root, 'plugin-data');
    for (const d of ['commands', 'readaloud/node', 'plugins']) mkdirSync(join(claudeHome, d), { recursive: true });
    for (const f of ['commands/readaloud.md', 'commands/other.md', 'readaloud/state.json']) writeFileSync(join(claudeHome, f), 'x');
    // a manual install's hooks next to someone else's
    const mine = { type: 'command', command: '"node" "C:/h/.claude/readaloud/hook.mjs" stop' }, theirs = { type: 'command', command: 'echo mine' };
    writeFileSync(join(claudeHome, 'settings.json'), JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [theirs] }, { hooks: [mine] }] } }));
    return { claudeHome, data, theirs };
  };
  const steps = [];
  const deps = ({ claudeHome, data }, claude, code = 0) => ({
    claudeHome, pluginData: data, claude,
    say: async (t) => steps.push(`say ${t}`),
    post: async (p) => steps.push(`post ${p}`),
    run: (cmd, args) => { steps.push(`run ${[cmd, ...args].join(' ')}`); return code; },
    cleanup: (dir) => { steps.push(`cleanup ${dir === join(claudeHome, 'readaloud')}`); rmSync(dir, { recursive: true, force: true }); },
  });
  const h = fresh();
  await uninstall(deps(h, '/c/claude'));
  assert.ok(existsSync(join(h.data, 'uninstalled')), 'stop marker');
  assert.equal(steps[0], 'run /c/claude plugin uninstall readaloud@readaloud');
  assert.match(steps[1], /^say .*uninstalled/i);
  assert.deepEqual(steps.slice(2), ['post /quit', 'cleanup true']);
  assert.equal(existsSync(join(h.claudeHome, 'commands', 'readaloud.md')), false);
  assert.equal(existsSync(join(h.claudeHome, 'readaloud')), false);
  for (const f of ['commands/other.md', 'plugins']) assert.ok(existsSync(join(h.claudeHome, f)), `${f} kept`);
  const st = JSON.parse(readFileSync(join(h.claudeHome, 'settings.json'), 'utf8'));
  assert.equal(st.model, 'x');
  assert.deepEqual(st.hooks.Stop.flatMap((g) => g.hooks), [h.theirs], 'only our hook removed');
  // the plugin uninstall fails: nothing removed, the marker cleared, and it is said
  steps.length = 0;
  const f2 = fresh();
  await uninstall(deps(f2, '/c/claude', 1));
  assert.equal(existsSync(join(f2.data, 'uninstalled')), false, 'Read Aloud keeps working');
  assert.ok(existsSync(join(f2.claudeHome, 'commands', 'readaloud.md')) && existsSync(join(f2.claudeHome, 'readaloud', 'state.json')));
  assert.ok(steps.some((s) => /say .*could not be uninstalled/.test(s)) && !steps.includes('post /quit'), steps.join('\n'));
  // with no Claude Code found, the manual command is said
  steps.length = 0;
  await uninstall(deps(fresh(), null));
  assert.ok(steps.some((s) => /say .*claude plugin uninstall readaloud@readaloud/.test(s)), steps.join('\n'));
  assert.ok(!steps.some((s) => s.startsWith('run ')));
});

test('R5.4 /readaloud is applied even when the daemon cannot be reached (no daemon, none started)', async () => {
  const h = home();
  await prompt(h, '/readaloud off all', 'S', { READALOUD_HEALTH_WAIT_MS: '300' });
  assert.equal(state(h).enabled, false, 'off everywhere without a daemon');
  await prompt(h, '/readaloud off', 'S', { READALOUD_HEALTH_WAIT_MS: '300' });
  assert.ok(state(h).mutedSessions.S, 'this chat off without a daemon');
});
