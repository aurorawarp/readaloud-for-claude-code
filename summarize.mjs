// Haiku summarizer: the system prompts for compact and minimal, the `claude -p` child that is
// started when the user sends a prompt, and the step that turns Haiku's streamed lines into the
// sentences that are spoken (block markers swapped for read-outs, missing blocks placed before the
// closing question, minimal's closing line added here rather than trusted to Haiku).

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readOut, splitSentences, blockFirstLine } from './lib/text.mjs';

export const CLOSING_LINE = 'The rest is in my reply.';

const HEAD = `You are Claude, saying your own reply out loud to the user, who has it open on screen. Speak in the first person as Claude ("I found…", "I changed…"), shorter than the written reply.
Say only what the reply says. Never add advice, opinions, recommendations or facts of your own. Never answer a question the reply asks the user; repeat that question as it is.`;
const POINT_AT = `Where something can't be spoken well, such as a table, code, a diagram or a long list, point the user to it on screen ("Have a look at the table in my reply…") and say in a few words what it shows.`;
const FIRST = '- First sentence: the main answer or outcome, under 12 words.';
const TAIL = `- No markdown, symbols, file paths or URLs. Say numbers naturally.
- One sentence per line. Output only the spoken text.`;

const BLOCK_BULLETS = {
  summarize: `- For a table: "Have a look at the table in my reply; the first row shows the live version wins 62 %, and the rest compare the tests."
- For code: say where the change is and what it does ("I added the burst check in run.ts, the code is in my reply"), never the code itself.
- For a diagram: "The diagram in my reply shows…".`,
  point: `- For a table, code or a diagram, only say that it is in my reply, for example 'There's a table in my reply.' Don't describe it.`,
  readout: '- For each table, code block or diagram, output a line with exactly [[BLOCK n]] (n = its order in the reply, from 1) where you would talk about it, and nothing else about it.',
};

const LENGTH = { compact: '- At most 5 sentences and about 80 words.' };

export function buildSystemPrompt({ mode = 'compact', blocks = 'summarize', blockList = [] } = {}) {
  if (mode === 'minimal') {
    return [HEAD,
      '- At most 2 sentences and about 30 words for the main point. Don\'t point at tables, code or diagrams one by one.',
      '- If the reply asks a question or needs a decision, say it next, in one sentence. Always.',
      TAIL].join('\n');
  }
  const parts = [HEAD, POINT_AT, FIRST, BLOCK_BULLETS[blocks] ?? BLOCK_BULLETS.summarize,
    '- If the reply asks a question or needs a decision, end with it.', LENGTH.compact, TAIL];
  if (blocks === 'readout' && blockList.length) {
    parts.push(`The reply has ${blockList.length} block${blockList.length === 1 ? '' : 's'}: ` +
      blockList.map((b, i) => `${i + 1}. ${b.kind} starting '${blockFirstLine(b)}'`).join(', ') + '.');
  }
  return parts.join('\n');
}

// Prompt for word-for-word mode with blocks: 'summarize' (only the blocks go to Haiku).
export const BLOCK_SUMMARY_PROMPT = `${HEAD}
For each numbered block, write one spoken sentence on what it shows or does, in the first person as Claude. One line per block, starting with its number.
${TAIL}`;

export function haikuArgs(systemPrompt) {
  return ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
    '--model', 'haiku', '--effort', 'low', '--setting-sources', '', '--strict-mcp-config', '--tools', '', '--no-session-persistence',
    '--system-prompt', systemPrompt];
}

// The turn text goes in unchanged (R2).
export function userMessage(text) {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
}

const MARKER = /^\s*\[\[BLOCK (\d+)\]\]\s*$/;

// Haiku's lines (plus { notice } objects from the daemon) -> spoken sentences. In compact + readout, a line ending in '?' is held until the
// next line (then spoken in place) or the end (then missing blocks go first, then the question).
export async function* spokenFromSummary(lines, { mode = 'compact', blocks = 'summarize', blockList = [] } = {}) {
  const readout = mode === 'compact' && blocks === 'readout';
  const read = new Set();
  let held = null, heard = false; // heard: Haiku wrote at least one line (a notice doesn't count)
  const emit = function* (line) { yield* splitSentences(line); };
  const block = function* (n) { if (!read.has(n)) { read.add(n); yield* readOut(blockList[n - 1]); } };

  for await (const raw of lines) {
    // a daemon notice ("Summary is slow.") is spoken the moment it comes, not held for a line
    if (raw && typeof raw === 'object' && raw.notice) { yield raw.notice; continue; }
    heard = true;
    const m = String(raw).match(MARKER);
    if (m) {
      if (held !== null) { yield* emit(held); held = null; }
      const n = Number(m[1]);
      if (readout && n >= 1 && n <= blockList.length) yield* block(n);
      continue;
    }
    // a marker inside a line (seen in 1 of 5 live runs): the block is read where it stands
    const parts = String(raw).split(/\s*\[\[BLOCK (\d+)\]\]\s*/);
    if (parts.length > 1) {
      for (let i = 0; i < parts.length; i++) {
        if (i % 2) { if (readout && Number(parts[i]) >= 1 && Number(parts[i]) <= blockList.length) { if (held !== null) { yield* emit(held); held = null; } yield* block(Number(parts[i])); } continue; }
        const t = parts[i].trim();
        if (!t) continue;
        if (held !== null) { yield* emit(held); held = null; }
        if (readout && /\?\s*$/.test(t) && i === parts.length - 1) held = t; else yield* emit(t);
      }
      continue;
    }
    const line = String(raw).trim();
    if (!line || (mode === 'minimal' && line === CLOSING_LINE)) continue;
    if (held !== null) { yield* emit(held); held = null; }
    if (readout && /\?\s*$/.test(line)) held = line;
    else yield* emit(line);
  }
  // after a give-up or a failed retry nothing was heard, so there is nothing to close
  if (!heard) return;
  if (readout) for (let n = 1; n <= blockList.length; n++) yield* block(n);
  if (held !== null) yield* emit(held);
  if (mode === 'minimal') yield CLOSING_LINE;
}

// Word for word + blocks summarize: "1. sentence" lines -> Map(n -> sentence).
export function parseBlockSummaries(text) {
  const out = new Map();
  for (const l of String(text).split('\n')) { const m = l.match(/^\s*(\d+)[.):]\s*(.+)$/); if (m) out.set(Number(m[1]), m[2].trim()); }
  return out;
}

export function blockSummaryInput(segs) {
  const parts = [];
  segs.forEach((s, i) => {
    if (s.type !== 'block') return;
    const before = [...segs.slice(0, i)].reverse().find((x) => x.type === 'text');
    parts.push(`${s.index}. ${before ? `(after: "${before.text.slice(-160)}")\n` : ''}${s.block.lines.join('\n')}`);
  });
  return parts.join('\n\n');
}

// A Haiku child, started ahead of the reply. send(text) writes the one user message and closes
// stdin; lines() yields each finished line of the streamed answer. firstTextAt is when the first
// text delta arrived.
// The summarizer sees only our prompt and the reply: no CLAUDE.md, memory, attachments or git notes,
// none of the parent session's CLAUDE* / ANTHROPIC* variables (its effort, session id, entry point),
// and an empty working folder so nothing project-specific is picked up.
export const LEAN_ENV = Object.freeze({
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_ORG_MEMORY: '1',
  CLAUDE_CODE_DISABLE_ATTACHMENTS: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
});
export function leanEnv(env = process.env) {
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k))), ...LEAN_ENV, READALOUD_CHILD: '1' };
}
const emptyDir = () => { const d = join(tmpdir(), 'readaloud-haiku'); mkdirSync(d, { recursive: true }); return d; };

export function startChild({ claudePath, systemPrompt, spawnFn = spawn, env = process.env, cwd = emptyDir() }) {
  const cp = spawnFn(claudePath, haikuArgs(systemPrompt), { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: leanEnv(env), windowsHide: true });
  const child = { pid: cp.pid, startedAt: performance.now(), firstTextAt: null, error: null, sent: false, killed: false };
  const queue = [], waiters = [];
  let done = false, buf = '', partial = '', stderr = '', gotText = false;
  const push = (v) => { const w = waiters.shift(); if (w) w(v); else queue.push(v); };
  const end = (err) => {
    if (done) return;
    if (partial.trim()) push({ value: partial, done: false });
    partial = '';
    done = true;
    if (err && !child.killed) child.error = err;
    push({ value: undefined, done: true });
  };
  cp.stdout.setEncoding('utf8'); // a character split across chunks stays whole
  cp.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let j; try { j = JSON.parse(line); } catch { continue; }
      const t = j.type === 'stream_event' && j.event?.delta?.type === 'text_delta' ? j.event.delta.text : (j.type === 'stream_event' ? j.event?.delta?.text : null);
      if (typeof t === 'string' && t) {
        if (!gotText) { gotText = true; child.firstTextAt = performance.now(); }
        partial += t;
        for (let k; (k = partial.indexOf('\n')) >= 0;) { push({ value: partial.slice(0, k), done: false }); partial = partial.slice(k + 1); }
      }
      if (j.type === 'result') end(j.is_error ? new Error(String(j.result || 'haiku error').slice(0, 300)) : null);
    }
  });
  cp.stderr.on('data', (d) => { if (stderr.length < 4000) stderr += d; });
  cp.stdin.on('error', () => {});
  cp.on('error', (e) => end(e));
  cp.on('exit', (code) => end(code ? new Error(`haiku child exited ${code}: ${stderr.trim().slice(0, 300)}`) : null));
  child.send = (text) => { child.sent = true; cp.stdin.write(userMessage(text) + '\n'); cp.stdin.end(); };
  child.lines = () => ({ [Symbol.asyncIterator]: () => ({ next: () => (queue.length ? Promise.resolve(queue.shift()) : done ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => waiters.push(r))) }) });
  child.kill = () => { child.killed = true; try { cp.kill(); } catch {} };
  child.alive = () => !done;
  return child;
}
