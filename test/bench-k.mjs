// Piece-size gate: piece size K = 1, 2, 3 and "1 then 2" on 3 long real
// turns, 5 Haiku runs each. A Haiku child is started 3 s before the reply is written to it (as on a
// prompt). Each spoken sentence's arrival time is recorded; then, for each K, the pieces are
// synthesized for real with Kokoro (no sound is played) and playback is simulated to get the time
// to first audio and any gap where the queue would run dry.
//   node test/bench-k.mjs <turn files...>   (env READALOUD_MODEL_DIR = transformers cache dir)
import { readFileSync, writeFileSync } from 'node:fs';
import { resolveClaude } from '../lib/claude-path.mjs';
import { findBlocks } from '../lib/text.mjs';
import { buildSystemPrompt, spokenFromSummary, startChild } from '../summarize.mjs';
import { loadKokoro, trimSilence, DEFAULTS as SPEAK } from '../speak.mjs';

const files = process.argv.slice(2);
const RUNS = Number(process.env.GATE_RUNS || 5), PAUSE = 80, HEARD_MS = 74; // first word heard 62-86 ms after the write (M-Y)
const claude = resolveClaude();
if (!claude || !process.env.READALOUD_MODEL_DIR || files.length < 3) { console.error('need claude, READALOUD_MODEL_DIR and 3 turn files'); process.exit(2); }

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
const p90 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)]; };

async function haikuRun(text) {
  const blockList = findBlocks(text);
  const child = startChild({ claudePath: claude, systemPrompt: buildSystemPrompt({ mode: 'compact', blocks: 'summarize', blockList }) });
  await new Promise((r) => setTimeout(r, 3000));
  const t0 = performance.now();
  child.send(text);
  const sentences = [];
  for await (const s of spokenFromSummary(child.lines(), { mode: 'compact', blocks: 'summarize', blockList })) sentences.push({ s, at: performance.now() - t0 });
  return { sentences, firstTextMs: child.firstTextAt ? child.firstTextAt - t0 : null, error: child.error?.message };
}

const group = (sentences, k) => {
  const out = [];
  let i = 0;
  const sizes = k === '1then2' ? [1] : [];
  while (i < sentences.length) {
    const n = sizes.length ? sizes.shift() : k === '1then2' ? 2 : Number(k);
    const part = sentences.slice(i, i + n);
    out.push({ text: part.map((x) => x.s).join(' '), at: part.at(-1).at });
    i += n;
  }
  return out;
};

console.log(`claude: ${claude}\nloading Kokoro...`);
const tts = await loadKokoro({ modelDir: process.env.READALOUD_MODEL_DIR });
console.log(`throttling opt-out: ${tts.throttlingOptOut}`);
const runs = [];
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  for (let r = 0; r < RUNS; r++) {
    const h = await haikuRun(text);
    console.log(`${f.split(/[\\/]/).pop()} run ${r + 1}: ${h.sentences.length} sentences, first text ${Math.round(h.firstTextMs)} ms${h.error ? ' ERROR ' + h.error : ''}`);
    runs.push({ turn: f.split(/[\\/]/).pop(), chars: text.length, ...h });
  }
}

const synthCache = new Map();
async function synth(text) {
  if (!synthCache.has(text)) {
    const t = performance.now();
    const a = await tts.generate(text, { voice: SPEAK.voice, speed: SPEAK.speed });
    const ms = performance.now() - t;
    synthCache.set(text, { ms, audioMs: (trimSilence(a.audio, { level: 'tight', keepEndMs: 30, rate: a.sampling_rate }).length * 1000) / a.sampling_rate });
  }
  return synthCache.get(text);
}

const table = [];
for (const k of ['1', '2', '3', '1then2']) {
  const first = [], gaps = [];
  let dry = 0, dryMs = 0;
  for (const run of runs.filter((x) => x.sentences.length)) {
    const pieces = group(run.sentences, k);
    let synthEnd = 0, playEnd = null;
    for (let i = 0; i < pieces.length; i++) {
      const s = await synth(pieces[i].text);
      synthEnd = Math.max(synthEnd, pieces[i].at) + s.ms;
      if (i === 0) { first.push(synthEnd + HEARD_MS); playEnd = synthEnd + HEARD_MS + s.audioMs; continue; }
      const due = playEnd + PAUSE;
      if (synthEnd > due) { dry++; dryMs += synthEnd - due; gaps.push(synthEnd - due); }
      playEnd = Math.max(due, synthEnd) + s.audioMs;
    }
  }
  table.push({ k, runs: first.length, medianFirstAudioMs: Math.round(median(first)), p90FirstAudioMs: Math.round(p90(first)), dryGaps: dry, dryMs: Math.round(dryMs), maxGapMs: Math.round(Math.max(0, ...gaps)) });
}

const ok = table.filter((r) => r.dryGaps === 0);
const pool = (ok.length ? ok : table).slice().sort((a, b) => ['1then2', '2', '3', '1'].indexOf(a.k) - ['1then2', '2', '3', '1'].indexOf(b.k));
const best = pool.reduce((a, b) => (b.medianFirstAudioMs < a.medianFirstAudioMs - 50 ? b : a));
const firstText = runs.map((r) => r.firstTextMs).filter(Number.isFinite);
const result = {
  measuredAt: new Date().toISOString(),
  turns: [...new Set(runs.map((r) => `${r.turn} (${r.chars} chars)`))],
  haikuFirstTextMs: { median: Math.round(median(firstText)), p90: Math.round(p90(firstText)) },
  table,
  chosen: best.k,
  reason: `${ok.length ? 'no queue-dry gap' : 'fewest gaps (every K ran dry somewhere)'}; lowest median first audio within 50 ms (ties go to 1then2, then 2, 3, 1: longer pieces join more naturally)`,
  overBudget: best.medianFirstAudioMs > 2500,
};
writeFileSync(new URL('./gate-results.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.table(table);
console.log(JSON.stringify({ chosen: result.chosen, haikuFirstTextMs: result.haikuFirstTextMs, overBudget: result.overBudget }));
process.exit(0);
