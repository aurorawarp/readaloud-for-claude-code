// `/readaloud uninstall`, run by the prompt hook. The stop marker comes first: from then on both
// launchers exit at once, so no chat still open can set Read Aloud up again while it is removed.
// The plugin uninstall runs while the voice process can still say how it went.
import { writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const MANUAL = 'claude plugin uninstall readaloud@readaloud';

export async function uninstall({ claudeHome, pluginData, claude, say, post, run, cleanup, log = () => {} }) {
  const base = join(claudeHome, 'readaloud');
  const marker = pluginData ? join(pluginData, 'uninstalled') : null;
  if (marker) { mkdirSync(pluginData, { recursive: true }); writeFileSync(marker, new Date().toISOString()); }
  // the VS Code extension's watchdog waits instead of restarting the voice process from the folder
  try { writeFileSync(join(base, 'uninstalling'), ''); } catch {}
  if (claude && run(claude, ['plugin', 'uninstall', 'readaloud@readaloud']) !== 0) {
    // nothing removed: Read Aloud keeps working, and says so
    if (marker) rmSync(marker, { force: true });
    rmSync(join(base, 'uninstalling'), { force: true });
    log(`uninstall: "${MANUAL}" failed; nothing was removed`);
    await say(`Read Aloud could not be uninstalled, so nothing was removed. Run ${MANUAL} in a terminal.`);
    return;
  }
  if (!claude) log(`uninstall: Claude Code not found; run "${MANUAL}" yourself`);
  await say(claude ? 'Read Aloud is uninstalled. Goodbye.' : `Uninstalling Read Aloud. Claude Code was not found, so to finish, run ${MANUAL}.`);
  await post('/quit'); // the voice process exits once that line is said
  await removeManualHooks(join(claudeHome, 'settings.json'), log);
  rmSync(join(claudeHome, 'commands', 'readaloud.md'), { force: true });
  cleanup(base);
}

// a manual install (install.mjs without --plugin) put its hooks in settings.json: take them out
// (with a backup), or every prompt would run a hook.mjs that no longer exists
async function removeManualHooksAsync(file, log) {
  if (!existsSync(file)) return;
  let cur;
  try { cur = JSON.parse(readFileSync(file, 'utf8')); } catch { return; }
  const { removeHooks, writeSettings } = await import('../install.mjs');
  const cleaned = removeHooks(structuredClone(cur));
  if (JSON.stringify(cleaned) === JSON.stringify(cur)) return;
  writeSettings(file, cleaned);
  log('uninstall: removed the Read Aloud hooks from settings.json (backup saved next to it)');
}
const removeManualHooks = (file, log) => removeManualHooksAsync(file, log).catch((e) => log(`uninstall: settings.json: ${e.message}`));

// Deletes the folder from a separate process: the private Node running this hook (and the voice
// process, until it quits) live inside it, and Windows cannot delete a running program, so it tries
// every 2 s for a minute.
export function cleanupLater(dir, platform = process.platform) {
  const env = { ...process.env, READALOUD_RM: dir };
  const [cmd, args] = platform === 'win32'
    ? ['powershell', ['-NoProfile', '-Command', 'for ($i = 0; $i -lt 30 -and (Test-Path -LiteralPath $env:READALOUD_RM); $i++) { Start-Sleep 2; Remove-Item -LiteralPath $env:READALOUD_RM -Recurse -Force -ErrorAction SilentlyContinue }']]
    : ['sh', ['-c', 'i=0; while [ -e "$READALOUD_RM" ] && [ $i -lt 30 ]; do sleep 2; rm -rf "$READALOUD_RM"; i=$((i + 1)); done']];
  spawn(cmd, args, { env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
