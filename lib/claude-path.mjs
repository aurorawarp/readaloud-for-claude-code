// Finds the real Claude Code binary for the Haiku child. On Windows, `claude` on PATH is usually
// npm's claude.cmd wrapper; spawning without a shell (needed to keep the empty "" arguments)
// needs the binary it wraps. A chat in the VS Code panel (or a fork) runs the extension's own
// binary, often with nothing on PATH, so that is found too.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, basename, delimiter } from 'node:path';

const NPM_BIN = ['node_modules', '@anthropic-ai', 'claude-code', 'bin'];
const EDITORS = ['.vscode', '.cursor', '.windsurf', '.vscode-oss'];
const listDir = (d) => { try { return readdirSync(d); } catch { return []; } };
const versionOf = (name) => (name.match(/^anthropic\.claude-code-(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

export function resolveClaude({ env = process.env, platform = process.platform, exists = existsSync, stored = null, home = homedir(), list = listDir } = {}) {
  const exe = platform === 'win32' ? 'claude.exe' : 'claude';
  if (env.READALOUD_CLAUDE && exists(env.READALOUD_CLAUDE)) return env.READALOUD_CLAUDE;
  // the binary running this chat; under npm it is node, which cannot take claude's arguments
  const own = env.CLAUDE_CODE_EXECPATH;
  if (own && /^claude(\.exe)?$/i.test(basename(own.replace(/\\/g, '/'))) && exists(own)) return own;
  if (stored && exists(stored)) return stored;
  const names = platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude'] : ['claude'];
  for (const dir of String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const n of names) {
      const p = join(dir, n);
      if (!exists(p)) continue;
      if (n === 'claude.exe') return p;
      // npm wrapper: the real binary sits in the package next to it
      for (const x of platform === 'win32' ? ['claude.exe'] : ['claude', 'claude.js']) {
        const real = join(dir, ...NPM_BIN, x);
        if (exists(real)) return real;
      }
      if (platform !== 'win32') return p;
    }
  }
  const local = join(home, '.local', 'bin', exe);
  if (exists(local)) return local;
  // the newest Claude Code extension in any VS Code-style editor
  let best = null, bestV = null;
  for (const ed of EDITORS) {
    const dir = join(home, ed, 'extensions');
    for (const name of list(dir)) {
      const v = versionOf(name);
      if (v.length !== 3 || (bestV && newer(v, bestV) <= 0)) continue;
      const p = join(dir, name, 'resources', 'native-binary', exe);
      if (exists(p)) { best = p; bestV = v; }
    }
  }
  return best;
}

export const claudeDir = (p) => (p ? dirname(p) : null);
