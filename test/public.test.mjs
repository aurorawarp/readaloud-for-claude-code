import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// PLAN.md and CLAUDE.md are local planning notes that are not published. Everything else is checked.
const DEFERRED = new Set(['PLAN.md', 'CLAUDE.md', 'test/public.test.mjs']); // this file holds the patterns
const BAD = [
  [/[A-Za-z]:[\\/]+Users[\\/]+/i, 'a Windows user path'],
  [/\/(?:home|Users)\/[a-z][\w.-]+\//, 'a home path'],
  [/aditya/i, 'the owner name'],
  [/IdeaProjects|tradescan|devtools[\\/]apps/i, 'a local project path'],
  [/sk-ant-[\w-]{16,}|AKIA[0-9A-Z]{16}|ghp_[\w]{20,}/, 'a key'],
  [/["'`][^"'`\s]*[\\/][^"'`\s]*claude\.exe/i, 'a hardcoded claude.exe path'],
];

test('M21: no tracked or new file (except the deferred planning notes) has a personal path or a key', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter(Boolean).filter((f) => !DEFERRED.has(f) && !/package-lock\.json$|\.(png|vsix|onnx|bin)$/.test(f));
  const hits = [];
  for (const f of files) {
    const p = join(ROOT, f);
    if (!existsSync(p)) continue;
    const text = readFileSync(p, 'utf8');
    for (const [re, what] of BAD) if (re.test(text)) hits.push(`${f}: ${what}`);
  }
  assert.deepEqual(hits, []);
  assert.ok(existsSync(join(ROOT, 'LICENSE')), 'MIT license present');
});
