// Claude Code hook (async): `hook.mjs stop` after each turn, `hook.mjs prompt` when the user sends
// a prompt. It only collects what to send and posts it to the daemon, starting the daemon if it
// isn't running. It never writes to stdout or stderr and always exits 0, so nothing it does can
// reach the chat; errors go to log.txt.
import { readFileSync, appendFileSync, mkdirSync, existsSync, statSync, openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { paths, createStateStore } from './lib/state.mjs';
import { readaloudArgs, applyReadaloud } from './lib/toggle.mjs';
import { uninstall, cleanupLater } from './lib/uninstall.mjs';
import { resolveClaude } from './lib/claude-path.mjs';
import { turnText } from './lib/text.mjs';

const P = paths();
const log = (m) => { try { mkdirSync(P.base, { recursive: true }); appendFileSync(P.log, `${new Date().toISOString()} ${m}\n`); } catch {} };
const HEALTH_WAIT_MS = Number(process.env.READALOUD_HEALTH_WAIT_MS || 10000);

const readStdin = () => new Promise((res) => { let d = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => (d += c)); process.stdin.on('end', () => res(d)); process.stdin.on('error', () => res(d)); });

function conn() {
  try {
    const port = Number(readFileSync(P.port, 'utf8'));
    const token = JSON.parse(readFileSync(P.state, 'utf8')).token;
    return port && token ? { port, token } : null;
  } catch { return null; }
}

function post(path, body, c = conn()) {
  return new Promise((res) => {
    if (!c) return res(null);
    const data = JSON.stringify(body ?? {});
    const req = request({ host: '127.0.0.1', port: c.port, path, method: 'POST', timeout: 2000, headers: { 'content-type': 'application/json', 'x-readaloud-token': c.token, 'content-length': Buffer.byteLength(data) } }, (r) => { r.resume(); r.on('end', () => res(r.statusCode)); });
    req.on('error', () => res(null));
    req.on('timeout', () => { req.destroy(); res(null); });
    req.end(data);
  });
}

async function ensureDaemon() {
  if ((await post('/health')) === 200) return true;
  if (!process.env.READALOUD_NO_SPAWN) {
    const daemon = join(dirname(fileURLToPath(import.meta.url)), 'daemon.mjs');
    if (existsSync(daemon)) spawn(process.execPath, [daemon], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  for (const t0 = Date.now(); Date.now() - t0 < HEALTH_WAIT_MS;) {
    await new Promise((r) => setTimeout(r, 150));
    if ((await post('/health')) === 200) return true;
  }
  log('hook: daemon unreachable');
  return false;
}

// the start of the message for the status-bar menu: one line, at most 60 characters, cut at a word
export function titleOf(prompt) {
  const s = String(prompt ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= 60) return s;
  const i = s.slice(0, 61).lastIndexOf(' ');
  return i > 20 ? s.slice(0, i) : s.slice(0, 60);
}

// the first message of a chat: its log has no reply yet (a long log never is)
export function isNewChat(file) {
  try {
    const st = statSync(file);
    return st.size < 200000 && !readFileSync(file, 'utf8').includes('"type":"assistant"');
  } catch { return true; } // no log yet
}

// the end of a chat log, enough for the current turn without reading a long log whole
function readTail(file, bytes = 524288) {
  try {
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size, len = Math.min(size, bytes), buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString('utf8').split('\n');
      if (len < size) lines.shift(); // a partial first line
      return lines.filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } finally { closeSync(fd); }
  } catch { return []; }
}

const isPrompt = (e) => e?.type === 'user' && !e.isSidechain && !e.isMeta && !(Array.isArray(e.message?.content) && e.message.content.some((c) => c?.type === 'tool_result'));

function readTranscript(file) {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

async function run(kind) {
  if (process.env.READALOUD_CHILD) return; // our own Haiku child: never speak it (loop guard)
  const at = Date.now(); // when the hook got the reply, before any daemon start wait
  const raw = await readStdin();
  let input;
  try { input = JSON.parse(raw); } catch (e) { log(`hook ${kind}: stdin is not JSON (${e.message})`); return; }
  if (kind === 'stop') {
    const t = turnText(readTranscript(input.transcript_path), input.last_assistant_message);
    if (!(await ensureDaemon())) return;
    await post('/speak', { session_id: input.session_id, cwd: input.cwd, transcript: input.transcript_path, text: t.text, final: t.pieces.at(-1) ?? '', headless: t.headless, at });
  } else if (kind === 'update') {
    // after each tool: only when "updates" is on, and only within a turn whose prompt is in view
    let st = {};
    try { st = JSON.parse(readFileSync(P.state, 'utf8')); } catch {}
    if (st.updates !== true) return;
    const entries = readTail(input.transcript_path);
    if (!entries.some(isPrompt)) return;
    const t = turnText(entries);
    if (!t.pieces.length) return;
    if (!(await ensureDaemon())) return;
    await post('/update', { session_id: input.session_id, pieces: t.pieces, headless: t.headless });
  } else if (kind === 'prompt') {
    const args = readaloudArgs(input.prompt);
    // /readaloud still changes state.json (and uninstalls) with the daemon unreachable; only the posts need it
    const up = await ensureDaemon();
    if (up) await post('/prompt', { session_id: input.session_id, cwd: input.cwd, transcript: input.transcript_path, isNew: isNewChat(input.transcript_path), title: titleOf(input.prompt), isReadaloud: args !== null, claudeExec: process.env.CLAUDE_CODE_EXECPATH });
    if (args === null) return;
    const store = createStateStore({ file: P.state, log });
    const text = await applyReadaloud(args, input.session_id || '', {
      store, post: (p, b) => post(p, b),
      uninstall: () => uninstall({
        claudeHome: dirname(P.base), pluginData: process.env.CLAUDE_PLUGIN_DATA, log,
        claude: resolveClaude({ stored: store.get().claudePath }),
        say: (text) => post('/say', { text }), post: (p) => post(p),
        run: (cmd, a) => spawnSync(cmd, a, { stdio: 'ignore', windowsHide: true, timeout: 60000 }).status,
        cleanup: cleanupLater,
      }),
    });
    if (text && up) await post('/say', { text });
  } else {
    log(`hook: unknown kind ${kind}`);
  }
}

run(process.argv[2]).catch((e) => log(`hook ${process.argv[2]}: ${e?.stack || e}`)).finally(() => { process.exitCode = 0; });
