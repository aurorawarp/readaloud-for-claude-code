// Read Aloud for Claude Code: status-bar toggle, commands, and the state.json <-> settings mirror.
// state.json is the source of truth; the daemon and the hooks never depend on this extension.
import * as vscode from 'vscode';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, appendFileSync, watch, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

type State = Record<string, any>;
type Health = { ok: boolean; loaded: boolean; pid: number; lastTimings?: { firstPieceMs: number | null } | null; lastErrors?: { kind: string; at: string; msg?: string }[]; voices?: string[]; chats?: Chat[] };
type Last = { label?: string; untitled?: boolean } | null;
type Chat = { session_id: string; cwd?: string; title?: string; transcript?: string; aiTitle?: string | null; lastPromptAt?: number };
type Missing = { key: string; name: string; what: string; command: string | null; url: string };
type SetupCheck = { missingItems(p: { claude: boolean; plugin: boolean; nodeFailed: string | null }): Missing[] };
type ClaudePath = { resolveClaude(o?: { stored?: string | null }): string | null };
type LogView = { formatLine(raw: string, titles?: Record<string, string>): string | null };
type Watchdog = { createWatchdog(): { check(s: { healthy: boolean; setupRunning: boolean }): string } };
type Controls = {
  titleFromTranscript(text: string): string | null;
  chatForTab(chats: Chat[], label: string | null, folders: string[]): Chat | null;
  chatInView(chats: Chat[], o: { label: string | null; isEditor: boolean; last: Last; folders: string[]; loaded: boolean }): { chat: Chat | null; last: Last; untitled: boolean; loading?: boolean };
  toggleChat(st: State, chat: Chat | null, now?: string, ctx?: { untitled: boolean; folders: string[] }): State | null;
  icon(st: State, chat: Chat | null, ctx?: { untitled: boolean; folders: string[] }): string;
};
type Mirror = {
  mirrorKeys(pkg: unknown): string[];
  mirrorWrites(a: { state: State; config: State; from: 'state' | 'config'; keys: string[] }): { state: State; config: State };
};

const BASE = process.env.READALOUD_HOME || join(homedir(), '.claude', 'readaloud');
const P = { state: join(BASE, 'state.json'), port: join(BASE, 'port'), lock: join(BASE, 'daemon.lock'), log: join(BASE, 'log.txt'), daemon: join(BASE, 'daemon.mjs') };
const START_DELAY_MS = 5000; // let VS Code finish its own start before Kokoro's 6 s load (fix 6)
const HEARTBEAT_MS = 15000; // the watchdog check: also counts as activity, so the daemon never idles out while VS Code is open
const HEALTH_WAIT_MS = 10000;

const log = (m: string) => { try { mkdirSync(BASE, { recursive: true }); appendFileSync(P.log, `${new Date().toISOString()} extension: ${m}\n`); } catch {} };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastGood: State = {};
let badLogged = false;
function readState(): State {
  let raw: string;
  try { raw = readFileSync(P.state, 'utf8'); } catch { return lastGood; }
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    lastGood = v; badLogged = false;
  } catch (e: any) {
    if (!badLogged) log(`state.json unreadable, keeping last good settings: ${e.message}`);
    badLogged = true;
  }
  return lastGood;
}

// read-modify-write of the given fields only, through a temp file + rename
function updateState(fields: State) {
  const cur = readState();
  // never write a state.json without the installer's token, nodePath and claudePath (they would be lost)
  if (!cur.token) { log('state.json not written: unreadable and no good copy yet'); return; }
  const next = { ...cur, ...fields };
  mkdirSync(BASE, { recursive: true });
  const tmp = `${P.state}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  renameSync(tmp, P.state);
  lastGood = next;
}

function post(path: string, body: unknown = {}, timeout = 2000): Promise<{ status: number; json: any } | null> {
  return new Promise((res) => {
    let port: number, token: string;
    try { port = Number(readFileSync(P.port, 'utf8')); token = readState().token; } catch { return res(null); }
    if (!port || !token) return res(null);
    const data = JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', timeout, headers: { 'content-type': 'application/json', 'x-readaloud-token': token, 'content-length': Buffer.byteLength(data) } }, (r) => {
      let out = '';
      r.on('data', (c) => (out += c));
      r.on('end', () => { let json: any = null; try { json = JSON.parse(out); } catch {} res({ status: r.statusCode ?? 0, json }); });
    });
    req.on('error', () => res(null));
    req.on('timeout', () => { req.destroy(); res(null); });
    req.end(data);
  });
}

// /health's lastTimings when the daemon has answered; otherwise the newest "firstPieceMs=N" in the log
let healthFirstMs: number | null = null;
function lastFirstWord(): string | null {
  if (healthFirstMs !== null) return `${(healthFirstMs / 1000).toFixed(1)} s`;
  try {
    const fd = openSync(P.log, 'r');
    try {
      const size = fstatSync(fd).size, len = Math.min(size, 16384), buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, size - len);
      const all = [...buf.toString('utf8').matchAll(/firstPieceMs=(\d+)/g)];
      return all.length ? `${(Number(all[all.length - 1][1]) / 1000).toFixed(1)} s` : null;
    } finally { closeSync(fd); }
  } catch { return null; }
}

const NOTICES: Record<string, string> = {
  'ffplay-missing': 'Read Aloud can\'t find ffplay. Install FFmpeg (on Windows: winget install Gyan.FFmpeg), make sure ffplay is on PATH, then run "Read Aloud: Restart daemon".',
  'audio-failed': 'Read Aloud could not open your speakers. Check that a sound output device is connected, then run "Read Aloud: Restart daemon".',
  'login-expired': 'Read Aloud: Claude\'s login has expired, so replies can\'t be summarized. Run claude in a terminal and log in.',
  'model-broken': 'Read Aloud: the Kokoro voice model failed to load. Run the installer again.',
  'haiku-failed': 'Read Aloud: the Haiku summary failed. See the log for details.',
  'claude-missing': 'Read Aloud can\'t find Claude Code to summarize with, so replies are read word for word. Run "Read Aloud: Check setup".',
};

export async function activate(ctx: vscode.ExtensionContext) {
  const M: Mirror = await import(pathToFileURL(join(__dirname, '..', 'src', 'mirror.mjs')).href);
  const C: Controls = await import(pathToFileURL(join(__dirname, '..', 'src', 'controls.mjs')).href);
  const LV: LogView = await import(pathToFileURL(join(__dirname, '..', 'src', 'logview.mjs')).href);
  const W: Watchdog = await import(pathToFileURL(join(__dirname, '..', 'src', 'watchdog.mjs')).href);
  const S: SetupCheck = await import(pathToFileURL(join(__dirname, '..', 'src', 'setup-check.mjs')).href);
  const CP: ClaudePath = await import(pathToFileURL(join(__dirname, '..', 'src', 'claude-path.mjs')).href);

  // ---- setup check: what's missing on this machine, each with a one-click install in a terminal ----
  const checkSetup = async (sayAllGood: boolean) => {
    // the engine's own finder: it also sees the Claude Code binary bundled in this editor's extension
    const claude = !!CP.resolveClaude({ stored: readState().claudePath ?? null });
    let plugin = false, nodeFailed: string | null = null;
    try { plugin = existsSync(join(BASE, 'hook.mjs')) && existsSync(join(BASE, 'state.json')); } catch {}
    try { nodeFailed = readFileSync(join(BASE, 'node-failed'), 'utf8').trim() || null; } catch {}
    const missing = S.missingItems({ claude, plugin, nodeFailed });
    log(`setup check: ${missing.length ? missing.map((m) => m.key).join(', ') + ' missing' : 'all set'}`);
    if (!missing.length) { if (sayAllGood) vscode.window.showInformationMessage('Read Aloud: everything it needs is installed.'); return; }
    for (const m of missing) {
      const buttons = [...(m.command ? ['Install in terminal'] : []), 'How to install'];
      vscode.window.showWarningMessage(`Read Aloud needs ${m.name}. ${m.what}`, ...buttons).then((b) => {
        if (b === 'How to install') vscode.env.openExternal(vscode.Uri.parse(m.url));
        if (b === 'Install in terminal' && m.command) {
          const t = vscode.window.createTerminal(`Read Aloud: install ${m.name}`);
          t.show();
          t.sendText(m.command, false); // typed, not run: the user reads it and presses Enter
          vscode.window.showInformationMessage('Read Aloud: press Enter in the terminal to install. When it finishes, restart VS Code so it finds the new program, then run "Read Aloud: Check setup".');
        }
      });
    }
  };
  let chats: Chat[] = [];
  let chatsLoaded = false; // set once the daemon has listed the chats
  // each chat's tab title, read from the end of its log (cached by size, so unchanged logs aren't reread)
  const titleCache = new Map<string, { size: number; title: string | null }>();
  const titleOf = (file?: string): string | null => {
    if (!file) return null;
    try {
      const fd = openSync(file, 'r');
      try {
        const size = fstatSync(fd).size, hit = titleCache.get(file);
        if (hit && hit.size === size) return hit.title;
        let title: string | null = null;
        for (const len of [Math.min(size, 262144), size]) { // the tail first, the whole log only if needed
          const buf = Buffer.alloc(len);
          readSync(fd, buf, 0, len, size - len);
          if ((title = C.titleFromTranscript(buf.toString('utf8')))) break;
          if (len === size) break;
        }
        titleCache.set(file, { size, title });
        return title;
      } finally { closeSync(fd); }
    } catch { return null; }
  };
  // the chat tab in view; when focus is elsewhere, the last chat tab seen in this window
  let lastChat: Last = null;
  let loggedTab = '';
  const inView = (): { chat: Chat | null; untitled: boolean; folders: string[]; loading: boolean } => {
    for (const c of chats) c.aiTitle = titleOf(c.transcript);
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const inp = tab?.input;
    const isEditor = inp instanceof vscode.TabInputText || inp instanceof vscode.TabInputTextDiff || inp instanceof vscode.TabInputNotebook || inp instanceof vscode.TabInputNotebookDiff;
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const r = C.chatInView(chats, { label: tab?.label ?? null, isEditor, last: lastChat, folders, loaded: chatsLoaded });
    lastChat = r.last;
    const seen = `${tab?.label} | ${inp instanceof vscode.TabInputWebview ? `webview ${inp.viewType}` : isEditor ? 'editor' : (inp?.constructor?.name ?? 'none')} -> ${r.chat?.session_id ?? (r.untitled ? 'new chat, nothing sent yet' : 'no chat')}`;
    if (seen !== loggedTab) { loggedTab = seen; log(`tab: ${seen}`); }
    return { chat: r.chat, untitled: r.untitled, folders, loading: !!r.loading };
  };
  const pkg = ctx.extension.packageJSON;
  const KEYS = M.mirrorKeys(pkg);
  const voiceProp = pkg.contributes.configuration.properties['readaloud.voice'];
  let voices: string[] = [];
  const shownKinds = new Set<string>();
  let nodeNoticeShown = false;
  log('activated');

  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.command = 'readaloud.toggleChat';
  const render = () => {
    const st = lastGood, fw = lastFirstWord(), v = inView(), chat = v.chat;
    item.text = C.icon(st, chat, v);
    const name = chat ? `"${chat.aiTitle || chat.title || 'this chat'}"` : v.untitled ? 'this new chat' : v.loading ? '(loading chats…)' : 'no chat yet';
    const now = st.enabled === false ? 'off everywhere (click to turn on)' : item.text === '🔇' ? `off for ${name}` : `on for ${name}`;
    item.tooltip = `Read Aloud: ${now} · mode ${st.mode ?? 'compact'}${fw ? ` · last first word ${fw}` : ''}\nClick to turn this chat on or off`;
  };
  readState(); render(); item.show();
  ctx.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(() => render()), vscode.window.tabGroups.onDidChangeTabGroups(() => render()));
  ctx.subscriptions.push(item);

  // ---- mirror ----
  let applying = 0; // guard: our own settings writes shouldn't come back as edits
  const configValues = () => {
    const cfg = vscode.workspace.getConfiguration('readaloud');
    return Object.fromEntries(KEYS.map((k) => { const i = cfg.inspect(k); return [k, i?.globalValue ?? i?.defaultValue]; }));
  };
  const stateToConfig = async () => {
    const w = M.mirrorWrites({ state: readState(), config: configValues(), from: 'state', keys: KEYS });
    render();
    const cfg = vscode.workspace.getConfiguration('readaloud');
    applying++;
    try { for (const [k, v] of Object.entries(w.config)) await cfg.update(k, v, vscode.ConfigurationTarget.Global); }
    catch (e: any) { log(`settings write failed: ${e.message}`); }
    finally { applying--; }
  };
  ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (applying) return;
    const keys = KEYS.filter((k) => e.affectsConfiguration(`readaloud.${k}`));
    if (!keys.length) return;
    const w = M.mirrorWrites({ state: readState(), config: configValues(), from: 'config', keys });
    if (Object.keys(w.state).length) { try { updateState(w.state); } catch (err: any) { log(`state.json write failed: ${err.message}`); } }
    render();
  }));
  // watch the folder, not the file: every writer replaces state.json by rename
  let debounce: NodeJS.Timeout | undefined;
  try {
    mkdirSync(BASE, { recursive: true });
    const w = watch(BASE, (_ev, name) => {
      if (name !== 'state.json') return;
      clearTimeout(debounce);
      debounce = setTimeout(() => { stateToConfig(); }, 50);
    });
    ctx.subscriptions.push({ dispose: () => w.close() });
  } catch (e: any) { log(`cannot watch ${BASE}: ${e.message}`); }
  stateToConfig();

  // ---- daemon ----
  const onHealth = (h: Health | null) => {
    if (!h) return;
    if (h.voices?.length) voices = h.voices;
    if (Array.isArray(h.chats)) { chats = h.chats; chatsLoaded = true; render(); }
    if (Number.isFinite(h.lastTimings?.firstPieceMs)) { healthFirstMs = h.lastTimings!.firstPieceMs; render(); }
    for (const e of h.lastErrors ?? []) {
      if (shownKinds.has(e.kind)) continue;
      shownKinds.add(e.kind);
      vscode.window.showWarningMessage(NOTICES[e.kind] ?? `Read Aloud: ${e.kind}. See the log.`, 'Open log').then((b) => { if (b) vscode.commands.executeCommand('readaloud.openLog'); });
    }
  };
  const health = async () => { const r = await post('/health'); if (r?.status === 200) { onHealth(r.json); return true; } return false; };
  const ensureDaemon = async () => {
    if (await health()) return true;
    // never process.execPath: inside an extension that is Code.exe, not Node (fix 1)
    const nodePath = readState().nodePath;
    if (!nodePath || !existsSync(nodePath) || !existsSync(P.daemon)) {
      log(`daemon not started: ${!nodePath ? 'nodePath missing from state.json' : !existsSync(nodePath) ? `nodePath ${nodePath} not found` : `${P.daemon} not found`}`);
      if (!nodeNoticeShown) { nodeNoticeShown = true; vscode.window.showWarningMessage('Read Aloud can\'t start its voice daemon (Node or the daemon wasn\'t found). Run the installer again.'); }
      return false;
    }
    log(`starting daemon with ${nodePath}`);
    spawn(nodePath, [P.daemon], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    // the lock holder may still be starting: keep trying for a while
    for (const t0 = Date.now(); Date.now() - t0 < HEALTH_WAIT_MS;) { await sleep(250); if (await health()) return true; }
    log('daemon unreachable after start');
    return false;
  };
  const startTimer = setTimeout(() => { checkSetup(false).catch((e) => log(`setup check: ${e.message}`)); ensureDaemon().then(render); }, START_DELAY_MS);
  // the watchdog: restarts a daemon that stopped answering, waits while setup replaces it, and
  // warns once if it keeps dying (something is killing it)
  const dog = W.createWatchdog();
  let restarting = false;
  const beat = setInterval(async () => {
    if (restarting || !existsSync(P.daemon)) return; // nothing installed yet: the setup check says so
    const ok = await health();
    const action = dog.check({ healthy: ok, setupRunning: existsSync(join(BASE, 'setup.lock')) || existsSync(join(BASE, 'uninstalling')) });
    if (action.startsWith('restart')) {
      restarting = true;
      log('watchdog: the voice process stopped answering, restarting it');
      try { await ensureDaemon(); } finally { restarting = false; }
      if (action === 'restart+warn') vscode.window.showWarningMessage('Read Aloud: the voice process keeps stopping (3 times in 5 minutes). Something may be closing it, such as a crash or security software. The log has details.', 'Open log').then((b) => { if (b) vscode.commands.executeCommand('readaloud.openLog'); });
    }
    render();
  }, HEARTBEAT_MS);
  ctx.subscriptions.push({ dispose: () => { clearTimeout(startTimer); clearInterval(beat); } });

  const notRunning = () => vscode.window.showWarningMessage('Read Aloud: the voice daemon isn\'t running. See the log.', 'Open log').then((b) => { if (b) vscode.commands.executeCommand('readaloud.openLog'); });

  // ---- commands ----
  const cmd = (id: string, fn: () => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, async () => {
    try { await fn(); } catch (e: any) { log(`${id}: ${e.stack || e.message}`); }
  }));
  cmd('readaloud.toggle', async () => {
    const on = readState().enabled === false;
    updateState({ enabled: on });
    render();
    if (on) await ensureDaemon();
    else await post('/stop');
  });
  cmd('readaloud.toggleChat', async () => {
    await health(); // the newest chats, so a chat started a moment ago is found
    const v = inView();
    const patch = C.toggleChat(readState(), v.chat, undefined, v);
    if (!patch) { vscode.window.showInformationMessage('Read Aloud: open a Claude chat tab, then click to turn that chat on or off.'); return; }
    updateState(patch);
    render();
    if (patch.enabled === true) await ensureDaemon();
  });
  cmd('readaloud.checkSetup', () => checkSetup(true));
  cmd('readaloud.stop', () => post('/stop'));
  cmd('readaloud.testVoice', async () => {
    if (!(await ensureDaemon())) return notRunning();
    if ((await post('/test', {}))?.status !== 200) notRunning();
  });
  cmd('readaloud.replayLast', async () => {
    const r = await post('/replay', {});
    if (!r) return notRunning();
    if (r.status !== 200) vscode.window.showInformationMessage('Read Aloud: nothing to replay.');
  });
  // the Read Aloud panel in the Output view: the log in local time and plain words, followed live
  const panel = vscode.window.createOutputChannel('Read Aloud', 'log');
  ctx.subscriptions.push(panel);
  let logPos = -1, logRest = '';
  const followLog = () => {
    try {
      const fd = openSync(P.log, 'r');
      try {
        const size = fstatSync(fd).size;
        if (logPos < 0 || size < logPos) { logPos = Math.max(0, size - 65536); logRest = ''; } // first look: the recent part
        if (size === logPos) return;
        const buf = Buffer.alloc(size - logPos);
        readSync(fd, buf, 0, buf.length, logPos);
        logPos = size;
        const lines = (logRest + buf.toString('utf8')).split('\n');
        logRest = lines.pop() ?? '';
        const titles: Record<string, string> = {};
        for (const c of chats) if (c.aiTitle || c.title) titles[c.session_id] = (c.aiTitle || c.title) as string;
        for (const l of lines) { const t = LV.formatLine(l, titles); if (t) panel.appendLine(t); }
      } finally { closeSync(fd); }
    } catch {}
  };
  followLog();
  const follow = setInterval(followLog, 2000);
  ctx.subscriptions.push({ dispose: () => clearInterval(follow) });
  cmd('readaloud.openLog', () => { followLog(); panel.show(true); });
  cmd('readaloud.openLogFile', async () => {
    if (!existsSync(P.log)) return vscode.window.showInformationMessage('Read Aloud: no log yet.');
    await vscode.window.showTextDocument(vscode.Uri.file(P.log), { preview: true });
  });
  cmd('readaloud.restartDaemon', async () => {
    await post('/stop');
    let pid = 0;
    try { pid = Number(readFileSync(P.lock, 'utf8')) || 0; } catch {}
    if (pid) {
      try { process.kill(pid); } catch {}
      const alive = () => { try { process.kill(pid, 0); return true; } catch (e: any) { return e.code === 'EPERM'; } };
      for (const t0 = Date.now(); alive() && Date.now() - t0 < 3000;) await sleep(100);
      log(`restart: killed daemon ${pid}`);
    }
    if (await ensureDaemon()) vscode.window.showInformationMessage('Read Aloud: daemon restarted.');
    render();
  });
  cmd('readaloud.settings', async () => {
    const st = readState();
    const which = await vscode.window.showQuickPick([
      { label: 'Mode', description: st.mode, key: 'mode' },
      { label: 'Blocks (code, tables, diagrams)', description: st.blocks, key: 'blocks' },
      { label: 'Voice', description: st.voice, key: 'voice' },
    ], { placeHolder: 'Read Aloud settings' });
    if (!which) return;
    let options: { label: string; description?: string; value: string }[];
    if (which.key === 'mode') options = [{ label: 'Word for word', value: 'word' }, { label: 'Compact', value: 'compact' }, { label: 'Minimal', value: 'minimal' }];
    else if (which.key === 'blocks') options = [{ label: 'Point to them', value: 'point' }, { label: 'Summarize', value: 'summarize' }, { label: 'Read out', value: 'readout' }];
    else {
      if (!voices.length) await health(); // the live list comes from the daemon
      const list: string[] = voices.length ? voices : voiceProp.enum;
      options = list.map((v) => ({ label: v, description: voiceProp.enumDescriptions?.[voiceProp.enum.indexOf(v)], value: v }));
    }
    for (const o of options) if (o.value === st[which.key]) o.description = `${o.description ?? ''} (current)`.trim();
    const pick = await vscode.window.showQuickPick(options, { placeHolder: which.label });
    if (!pick || pick.value === st[which.key]) return;
    updateState({ [which.key]: pick.value });
    render();
  });
}

export function deactivate() {}
