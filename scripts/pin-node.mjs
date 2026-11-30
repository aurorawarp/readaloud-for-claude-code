// Developer tool, run at release time: pins the private Node that the launchers download.
//   node scripts/pin-node.mjs v24.22.3
// Fetches nodejs.org's SHASUMS256.txt for that version and writes bin/node-manifest.txt:
// a "version" line, then "<target> <archive> <sha256>" for each supported target.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TARGETS = [
  ['win-x64', 'win-x64.zip'], ['win-arm64', 'win-arm64.zip'],
  ['darwin-x64', 'darwin-x64.tar.gz'], ['darwin-arm64', 'darwin-arm64.tar.gz'],
  ['linux-x64', 'linux-x64.tar.xz'], ['linux-arm64', 'linux-arm64.tar.xz'],
];

export function manifestFromShasums(shasums, version) {
  const hashes = new Map(String(shasums).split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length === 2).map(([h, f]) => [f, h]));
  const lines = [`version ${version}`];
  for (const [target, suffix] of TARGETS) {
    const file = `node-${version}-${suffix}`, hash = hashes.get(file);
    if (!/^[0-9a-f]{64}$/.test(hash ?? '')) throw new Error(`no SHA-256 for ${target} (${file})`);
    lines.push(`${target} ${file} ${hash}`);
  }
  return lines.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = process.argv[2];
  if (!/^v\d+\.\d+\.\d+$/.test(version ?? '')) { console.error('usage: node scripts/pin-node.mjs vX.Y.Z'); process.exit(1); }
  const res = await fetch(`https://nodejs.org/dist/${version}/SHASUMS256.txt`);
  if (!res.ok) { console.error(`SHASUMS256.txt: HTTP ${res.status}`); process.exit(1); }
  const out = fileURLToPath(new URL('../bin/node-manifest.txt', import.meta.url));
  writeFileSync(out, manifestFromShasums(await res.text(), version));
  console.log(`wrote ${out}`);
}
