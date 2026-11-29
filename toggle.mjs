// `/readaloud on|off [all]|stop|word|compact|minimal`. In a chat, on / off apply to that chat only
// (its session id); `all`, or no session id, means everywhere. Changes one field of state.json (or posts /stop),
// prints one short line for Claude to see and always exits 0; errors go to log.txt.
import { readFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { paths, createStateStore } from './lib/state.mjs';

const P = paths();
const log = (m) => { try { mkdirSync(P.base, { recursive: true }); appendFileSync(P.log, `${new Date().toISOString()} ${m}\n`); } catch {} };
const say = (m) => process.stdout.write(`Read Aloud: ${m}\n`);

function post(path, body = {}) {
  return new Promise((res) => {
    let c;
    try { c = { port: Number(readFileSync(P.port, 'utf8')), token: JSON.parse(readFileSync(P.state, 'utf8')).token }; } catch { return res(null); }
    if (!c.port || !c.token) return res(null);
    const data = JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port: c.port, path, method: 'POST', timeout: 2000, headers: { 'content-type': 'application/json', 'x-readaloud-token': c.token, 'content-length': Buffer.byteLength(data) } }, (r) => { r.resume(); r.on('end', () => res(r.statusCode)); });
    req.on('error', () => res(null));
    req.on('timeout', () => { req.destroy(); res(null); });
    req.end(data);
  });
}

// don't wait for the 6 s Kokoro load: the daemon finishes it while Claude works
async function ensureDaemon() {
  if ((await post('/health')) === 200) return;
  if (process.env.READALOUD_NO_SPAWN) return log('toggle on: daemon not running (spawn disabled)');
  const daemon = join(dirname(fileURLToPath(import.meta.url)), 'daemon.mjs');
  if (!existsSync(daemon)) return log('toggle on: daemon.mjs missing');
  spawn(process.execPath, [daemon], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  log('toggle on: daemon started');
}

const MUTE_KEEP_MS = 30 * 24 * 3600 * 1000; // a chat's "off" is forgotten after 30 days

async function run(arg, scope) {
  const store = () => createStateStore({ file: P.state, log });
  if (arg === 'on' || arg === 'off') {
    const sid = scope === 'all' ? '' : process.env.CLAUDE_CODE_SESSION_ID || '';
    if (!sid) {
      store().update({ enabled: arg === 'on' });
      if (arg === 'on') await ensureDaemon();
      else await post('/stop');
      return say(`${arg} everywhere`);
    }
    const s = store();
    const muted = Object.fromEntries(Object.entries(s.get().mutedSessions ?? {}).filter(([k, t]) => k !== sid && Date.now() - Date.parse(t) < MUTE_KEEP_MS));
    if (arg === 'off') muted[sid] = new Date().toISOString();
    s.update({ mutedSessions: muted });
    if (arg === 'off') { await post('/stop', { session_id: sid }); return say('off for this chat'); }
    if (s.get().enabled === false) return say('on for this chat, but Read Aloud is off everywhere. /readaloud on all turns it back on');
    await ensureDaemon();
    return say('on for this chat');
  }
  if (arg === 'word' || arg === 'compact' || arg === 'minimal') {
    store().update({ mode: arg });
    return say(`mode ${arg}`);
  }
  if (arg === 'stop') {
    if ((await post('/stop')) !== 200) log('toggle stop: daemon not running');
    return say('stopped');
  }
  say('usage: /readaloud on | off | on all | off all | stop | word | compact | minimal');
}

run(process.argv[2], process.argv[3]).catch((e) => { log(`toggle ${process.argv[2]}: ${e?.stack || e}`); say('error, see log.txt'); }).finally(() => { process.exitCode = 0; });
