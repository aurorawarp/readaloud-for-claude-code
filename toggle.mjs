// `node toggle.mjs on|off [all]|stop|word|compact|minimal` outside a chat (scripts, the terminal).
// In a chat the prompt hook handles /readaloud itself. Prints one line, always exits 0.
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { paths, createStateStore } from './lib/state.mjs';
import { applyReadaloud } from './lib/toggle.mjs';

const P = paths();
const log = (m) => { try { mkdirSync(P.base, { recursive: true }); appendFileSync(P.log, `${new Date().toISOString()} ${m}\n`); } catch {} };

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
async function wake() {
  if ((await post('/health')) === 200) return;
  if (process.env.READALOUD_NO_SPAWN) return log('toggle on: daemon not running (spawn disabled)');
  spawn(process.execPath, [fileURLToPath(new URL('./daemon.mjs', import.meta.url))], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  log('toggle on: daemon started');
}
const postOrLog = async (path, body) => { const r = await post(path, body); if (r !== 200) log(`toggle ${path}: daemon not running`); return r; };

const args = process.argv.slice(2).join(' ').trim().toLowerCase();
applyReadaloud(args, process.env.CLAUDE_CODE_SESSION_ID || '', { store: createStateStore({ file: P.state, log }), post: postOrLog, wake })
  .then((t) => process.stdout.write(`Read Aloud: ${t || 'stopped.'}\n`))
  .catch((e) => { log(`toggle ${args}: ${e?.stack || e}`); process.stdout.write('Read Aloud: error, see log.txt\n'); })
  .finally(() => { process.exitCode = 0; });
