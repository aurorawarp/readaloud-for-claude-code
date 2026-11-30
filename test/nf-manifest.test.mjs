import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manifestFromShasums, TARGETS } from '../scripts/pin-node.mjs';

const V = 'v24.22.3';
const hex = (c) => c.repeat(64);
const SHASUMS = [
  `${hex('a')}  node-${V}-win-x64.zip`, `${hex('b')}  node-${V}-win-arm64.zip`,
  `${hex('c')}  node-${V}-darwin-x64.tar.gz`, `${hex('d')}  node-${V}-darwin-arm64.tar.gz`,
  `${hex('e')}  node-${V}-linux-x64.tar.xz`, `${hex('f')}  node-${V}-linux-arm64.tar.xz`,
  `${hex('9')}  node-${V}-linux-x64.tar.gz`, `${hex('8')}  node-${V}.tar.gz`,
].join('\n');

test('R3.1 the manifest pins one archive and its SHA-256 for each of the six targets', () => {
  const m = manifestFromShasums(SHASUMS, V);
  const lines = m.trim().split('\n');
  assert.equal(lines[0], `version ${V}`);
  assert.deepEqual(lines.slice(1), [
    `win-x64 node-${V}-win-x64.zip ${hex('a')}`, `win-arm64 node-${V}-win-arm64.zip ${hex('b')}`,
    `darwin-x64 node-${V}-darwin-x64.tar.gz ${hex('c')}`, `darwin-arm64 node-${V}-darwin-arm64.tar.gz ${hex('d')}`,
    `linux-x64 node-${V}-linux-x64.tar.xz ${hex('e')}`, `linux-arm64 node-${V}-linux-arm64.tar.xz ${hex('f')}`,
  ]);
  assert.throws(() => manifestFromShasums(SHASUMS.replace(/^.*darwin-arm64.*$/m, ''), V), /darwin-arm64/, 'a missing target is an error, never a partial manifest');
  // the shipped manifest is complete and well formed
  const shipped = readFileSync(new URL('../bin/node-manifest.txt', import.meta.url), 'utf8').trim().split('\n');
  assert.equal(shipped[0], `version ${V}`);
  assert.equal(shipped.length, 1 + TARGETS.length);
  for (const l of shipped.slice(1)) assert.match(l, /^(win|darwin|linux)-(x64|arm64) node-v24\.22\.3-\S+ [0-9a-f]{64}$/);
});
