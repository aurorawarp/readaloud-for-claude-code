// Finds the real Claude Code binary for the Haiku child. On Windows, `claude` on PATH is usually
// npm's claude.cmd wrapper; spawning without a shell (needed to keep the empty "" arguments)
// needs the binary it wraps.
import { existsSync } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';

const NPM_BIN = ['node_modules', '@anthropic-ai', 'claude-code', 'bin'];

export function resolveClaude({ env = process.env, platform = process.platform, exists = existsSync, stored = null } = {}) {
  if (env.READALOUD_CLAUDE && exists(env.READALOUD_CLAUDE)) return env.READALOUD_CLAUDE;
  if (stored && exists(stored)) return stored;
  const names = platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude'] : ['claude'];
  for (const dir of String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const n of names) {
      const p = join(dir, n);
      if (!exists(p)) continue;
      if (n === 'claude.exe') return p;
      // npm wrapper: the real binary sits in the package next to it
      for (const exe of platform === 'win32' ? ['claude.exe'] : ['claude', 'claude.js']) {
        const real = join(dir, ...NPM_BIN, exe);
        if (exists(real)) return real;
      }
      if (platform !== 'win32') return p;
    }
  }
  if (env.CLAUDE_CODE_EXECPATH && exists(env.CLAUDE_CODE_EXECPATH)) return env.CLAUDE_CODE_EXECPATH;
  return null;
}

export const claudeDir = (p) => (p ? dirname(p) : null);
