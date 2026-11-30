// Installs Read Aloud for the current user: copies the runtime to ~/.claude/readaloud, installs
// its npm dependencies there, puts the Kokoro model in place and checks it can speak, writes
// state.json (nodePath, claudePath, token), merges the two hooks into ~/.claude/settings.json and
// writes the /readaloud command. Every settings.json write first saves a timestamped backup that
// is never overwritten.
// As the Claude Code plugin's setup (--plugin), the plugin supplies the hooks, so none are merged and
// any left from a manual install are removed (they would run twice).
//   node install.mjs [--plugin] [--model-from <transformers cache dir>] [--claude-path <file>] [--claude-home <dir>]
//   node install.mjs --uninstall [--claude-home <dir>]
import { readFileSync, writeFileSync, appendFileSync, copyFileSync, cpSync, mkdirSync, existsSync, rmSync, renameSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OURS = 'readaloud/hook.mjs';
const EVENTS = { Stop: 'stop', UserPromptSubmit: 'prompt', PostToolUse: 'update' };
const RUNTIME = ['daemon.mjs', 'hook.mjs', 'toggle.mjs', 'speak.mjs', 'player.mjs', 'summarize.mjs', 'package.json', 'package-lock.json', 'lib', 'install.mjs', 'templates', 'audio-worker.mjs'];
const fwd = (p) => p.replace(/\\/g, '/');
const isOurs = (h) => typeof h?.command === 'string' && fwd(h.command).includes(OURS);

function withoutOurs(groups = []) {
  return groups.map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) })).filter((g) => g.hooks.length);
}

// cmdFor(kind) -> the hook command line. Our old entries are replaced, everything else is kept.
export function mergeHooks(settings, cmdFor) {
  settings.hooks ??= {};
  for (const [ev, kind] of Object.entries(EVENTS)) {
    settings.hooks[ev] = [...withoutOurs(settings.hooks[ev]), { hooks: [{ type: 'command', command: cmdFor(kind), async: true }] }];
  }
  return settings;
}

export function removeHooks(settings) {
  for (const ev of Object.keys(EVENTS)) {
    if (!settings.hooks?.[ev]) continue;
    const rest = withoutOurs(settings.hooks[ev]);
    if (rest.length) settings.hooks[ev] = rest; else delete settings.hooks[ev];
  }
  return settings;
}

const stampNow = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export function writeSettings(file, settings, { stamp = stampNow() } = {}) {
  let indent = 2;
  if (existsSync(file)) {
    const raw = readFileSync(file, 'utf8');
    const m = raw.match(/\n([ \t]+)"/);
    if (m) indent = m[1].includes('\t') ? '\t' : m[1].length;
    let bak = `${file}.bak-${stamp}`;
    for (let i = 2; existsSync(bak); i++) bak = `${file}.bak-${stamp}-${i}`;
    copyFileSync(file, bak);
  }
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(settings, null, indent) + '\n');
  renameSync(tmp, file);
}

const readSettings = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});

async function killDaemon(base) {
  try {
    const pid = Number(readFileSync(join(base, 'daemon.lock'), 'utf8'));
    if (pid) process.kill(pid);
    await new Promise((r) => setTimeout(r, 300));
  } catch {}
}

export async function uninstall({ claudeHome = join(homedir(), '.claude'), stamp, stopDaemon } = {}) {
  const base = join(claudeHome, 'readaloud');
  await (stopDaemon ?? (() => killDaemon(base)))();
  const file = join(claudeHome, 'settings.json');
  if (existsSync(file)) writeSettings(file, removeHooks(readSettings(file)), { stamp });
  rmSync(join(claudeHome, 'commands', 'readaloud.md'), { force: true });
  rmSync(base, { recursive: true, force: true });
}

// npm ships inside the Node download: next to node.exe in the Windows zip, in lib/ beside bin/node in
// the macOS and Linux tarballs
export function npmCli(node = process.execPath) {
  for (const cli of [join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(dirname(node), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')]) {
    if (existsSync(cli)) return cli;
  }
  return null;
}

function npm(args, cwd) {
  const cli = npmCli();
  // on Read Aloud's private Node, a shell npm would be some other Node's
  if (!cli && /[\\/]readaloud[\\/]node[\\/]/.test(process.execPath)) throw new Error(`npm not found next to ${process.execPath}`);
  const r = cli
    ? spawnSync(process.execPath, [cli, ...args], { cwd, stdio: 'inherit', windowsHide: true })
    : spawnSync('npm', args, { cwd, stdio: 'inherit', shell: true, windowsHide: true });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed`);
}

// Loads the model and makes one sentence in a separate process, so a broken cache is caught now.
function verifyModel(base) {
  const speak = pathToFileURL(join(base, 'speak.mjs')).href;
  const code = `const { loadKokoro } = await import(${JSON.stringify(speak)}); const t = await loadKokoro({ modelDir: ${JSON.stringify(join(base, 'models'))} }); const a = await t.generate('Read Aloud is installed.', { voice: 'af_heart', speed: 1.35 }); if (!a.audio.length) throw new Error('no audio'); console.log('model ok');`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit', windowsHide: true }).status === 0;
}

// steps: the slow outside steps (stop the daemon, npm, model check), swapped for fakes in tests.
export async function install({ claudeHome = join(homedir(), '.claude'), modelFrom = null, claudePath = null, plugin = false, steps = {} } = {}) {
  const { resolveClaude } = await import('./lib/claude-path.mjs');
  const { stopDaemon = killDaemon, runNpm = npm, verify = verifyModel, findClaude = resolveClaude } = steps;
  const base = join(claudeHome, 'readaloud');
  await stopDaemon(base);
  mkdirSync(base, { recursive: true });
  for (const f of RUNTIME) cpSync(join(HERE, f), join(base, f), { recursive: true });
  console.log(`copied the runtime to ${base}`);
  runNpm(['ci', '--omit=dev', '--no-audit', '--no-fund'], base);

  const models = join(base, 'models');
  if (modelFrom) { cpSync(modelFrom, models, { recursive: true }); console.log(`copied the model from ${modelFrom}`); }
  else console.log('no --model-from: the model (about 326 MB) downloads from Hugging Face now');
  if (!verify(base)) {
    rmSync(models, { recursive: true, force: true });
    throw new Error('the model could not make a test sentence (download cut off?). The model folder was deleted; run the installer again.');
  }

  const claude = claudePath || findClaude();
  // the voice process looks again on every reply (a chat passes its own Claude Code path), so this is not fatal
  if (!claude) {
    const note = 'Claude Code not found; replies will be read word for word until it is (or pass --claude-path <file>)';
    console.log(note);
    try { appendFileSync(join(base, 'log.txt'), `${new Date().toISOString()} setup: ${note}\n`); } catch {} // the VS Code log panel reads log.txt
  }
  const { createStateStore } = await import('./lib/state.mjs');
  const store = createStateStore({ file: join(base, 'state.json') });
  store.update({ nodePath: fwd(process.execPath), ...(claude ? { claudePath: fwd(claude) } : {}), token: store.get().token || randomBytes(16).toString('hex') });

  const hookCmd = (kind) => `"${fwd(process.execPath)}" "${fwd(join(base, 'hook.mjs'))}" ${kind}`;
  const sfile = join(claudeHome, 'settings.json');
  if (!plugin) writeSettings(sfile, mergeHooks(readSettings(sfile), hookCmd));
  else if (existsSync(sfile)) {
    const cur = readSettings(sfile), cleaned = removeHooks(structuredClone(cur));
    if (JSON.stringify(cleaned) !== JSON.stringify(cur)) writeSettings(sfile, cleaned);
  }

  const { commandFile } = await import('./lib/toggle.mjs');
  mkdirSync(join(claudeHome, 'commands'), { recursive: true });
  writeFileSync(join(claudeHome, 'commands', 'readaloud.md'), commandFile());
  // "<version> plugin" tells the plugin a manual install (with its own hooks) still needs redoing
  writeFileSync(join(base, 'version'), JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).version + (plugin ? ' plugin' : ''));
  console.log(`${plugin ? 'plugin hooks in use' : `hooks merged into ${sfile} (backup saved next to it)`}, /readaloud written, claude at ${claude ?? '(not found)'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = process.argv.slice(2), opt = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
  const claudeHome = opt('--claude-home') ?? join(homedir(), '.claude');
  (a.includes('--uninstall') ? uninstall({ claudeHome }) : install({ claudeHome, modelFrom: opt('--model-from'), claudePath: opt('--claude-path'), plugin: a.includes('--plugin') }))
    .then(() => console.log(a.includes('--uninstall') ? 'Read Aloud removed.' : 'Read Aloud installed.'))
    .catch((e) => { console.error(`install failed: ${e.message}`); process.exit(1); });
}
