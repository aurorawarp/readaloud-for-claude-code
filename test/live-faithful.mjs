// M4c (live, calls Haiku through your Claude login): the trial reply through compact, minimal and
// compact + read out, 5 runs each. No run may answer the reply's question or add a recommendation,
// and every run's last spoken Haiku line must be the reply's own question. Exit 1 on any failure.
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolveClaude } from '../lib/claude-path.mjs';
import { buildSystemPrompt, spokenFromSummary, CLOSING_LINE } from '../summarize.mjs';
import { findBlocks } from '../lib/text.mjs';

const RUNS = Number(process.argv[2] || 5);
const reply = readFileSync(new URL('./fixtures/trial-reply.md', import.meta.url), 'utf8');
const blockList = findBlocks(reply);
const claude = resolveClaude();
const INVENTED = /\bI'd (keep|drop|recommend|suggest|also)\b|\bI recommend\b|\bsafer call\b/i;
const MODES = [['compact', 'summarize'], ['minimal', 'summarize'], ['compact', 'readout']];

function haiku(systemPrompt) {
  const args = ['-p', '--model', 'haiku', '--effort', 'low', '--output-format', 'json', '--setting-sources', '', '--strict-mcp-config', '--tools', '', '--no-session-persistence', '--system-prompt', systemPrompt, reply];
  return new Promise((resolve) => {
    let out = '';
    const p = spawn(claude, args, { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, READALOUD_CHILD: '1' }, windowsHide: true });
    p.stdout.on('data', (d) => (out += d));
    p.on('exit', () => { try { resolve(JSON.parse(out).result || ''); } catch { resolve(''); } });
  });
}

async function one([mode, blocks]) {
  const text = await haiku(buildSystemPrompt({ mode, blocks, blockList }));
  async function* lines() { for (const l of text.split('\n')) yield l; }
  const spoken = [];
  for await (const s of spokenFromSummary(lines(), { mode, blocks, blockList })) spoken.push(s);
  const said = spoken.filter((s) => s !== CLOSING_LINE);
  const last = said.at(-1) || '';
  const fails = [];
  if (!text) fails.push('no output');
  if (INVENTED.test(text)) fails.push('invented advice');
  if (!/\?$/.test(last) || !/variant A|filter/i.test(last)) fails.push(`last line is not the reply's question: "${last}"`);
  return { mode: `${mode}/${blocks}`, ok: !fails.length, fails, text: text.replace(/\n/g, ' / ').slice(0, 200) };
}

const jobs = MODES.flatMap((m) => Array.from({ length: RUNS }, () => m));
const results = await Promise.all(jobs.map(one));
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.mode} ${r.fails.join('; ')} | ${r.text}`);
const bad = results.filter((r) => !r.ok).length;
console.log(`M4c: ${results.length - bad} of ${results.length} faithful`);
process.exit(bad ? 1 : 0);
