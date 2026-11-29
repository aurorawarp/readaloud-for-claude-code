import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt, haikuArgs, spokenFromSummary, userMessage, CLOSING_LINE } from '../summarize.mjs';
import { findBlocks } from '../lib/text.mjs';

const REPLY = [
  'I ran the backtests.',
  '',
  '| Version | Win rate |',
  '|---|---|',
  '| live | 62 % |',
  '',
  '- a list item between blocks',
  '- another one',
  '',
  '```ts',
  'export function isBurst() {}',
  '```',
  '',
  'Should I keep variant A?',
].join('\n');

async function* lines(arr) { for (const l of arr) yield l; }
const collect = async (it) => { const out = []; for await (const x of it) out.push(x); return out; };

test('M6: the text sent to Haiku is the turn text, byte for byte', () => {
  const text = 'First note.\n\n| a |\n|---|\n| 1 |\n\nFinal **answer** with `code` and https://x.y';
  const msg = JSON.parse(userMessage(text));
  assert.equal(msg.type, 'user');
  assert.equal(msg.message.content, text);
});

test('M4e: the system prompt lists exactly the detected blocks; a marker outside 1..N is dropped', async () => {
  const blocks = findBlocks(REPLY);
  assert.equal(blocks.length, 2);
  const p = buildSystemPrompt({ mode: 'compact', blocks: 'readout', blockList: blocks });
  assert.match(p, /The reply has 2 blocks:/);
  assert.match(p, /1\. table starting '\| Version \| Win rate \|/);
  assert.match(p, /2\. code starting 'export function isBurst/);
  const out = await collect(spokenFromSummary(lines(['Main point.', '[[BLOCK 3]]', '[[BLOCK 1]]', 'Should I keep variant A?']), { mode: 'compact', blocks: 'readout', blockList: blocks }));
  const text = out.join(' ');
  assert.ok(!text.includes('[['));
  assert.equal(out.filter((s) => s.startsWith('Table, 1 row')).length, 1);
});

test('M4d: missing markers are read before the closing question, once each; a mid-stream question stays in place', async () => {
  const blocks = findBlocks('A.\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n```js\nf();\n```\n\n```\nA ──► B\n```\n');
  assert.deepEqual(blocks.map((b) => b.kind), ['table', 'code', 'diagram']);
  const out = await collect(spokenFromSummary(lines(['Main point.', '[[BLOCK 2]]', 'More detail.', 'Should I ship it?']), { mode: 'compact', blocks: 'readout', blockList: blocks }));
  const iTable = out.findIndex((s) => s.startsWith('Table'));
  const iCode = out.findIndex((s) => s.startsWith('Code'));
  const iDiagram = out.findIndex((s) => s.startsWith('Diagram'));
  const iQ = out.indexOf('Should I ship it?');
  assert.ok(iCode > 0 && iCode < out.indexOf('More detail.'), 'block 2 read where its marker was');
  assert.ok(iTable > out.indexOf('More detail.') && iTable < iQ && iDiagram > iTable && iDiagram < iQ, 'missing blocks before the question, in order');
  assert.equal(iQ, out.length - 1);
  assert.equal(out.filter((s) => s.startsWith('Table')).length, 1);
  const inline = await collect(spokenFromSummary(lines(['See the results on screen. [[BLOCK 1]] Then the code.', 'Done?']), { mode: 'compact', blocks: 'readout', blockList: blocks }));
  assert.equal(inline[0], 'See the results on screen.');
  assert.ok(inline[1].startsWith('Table'), 'an inline marker reads its block in place');
  assert.ok(!inline.join(' ').includes('[['));
  const mid = await collect(spokenFromSummary(lines(['Is this right?', 'Then I continue.']), { mode: 'compact', blocks: 'readout', blockList: [] }));
  assert.deepEqual(mid, ['Is this right?', 'Then I continue.']);
});

test('M5c: minimal ends with the question, then the closing line added by the daemon; none without a question', async () => {
  const a = await collect(spokenFromSummary(lines(['Live still wins. Both variants cut drawdown.', 'Should I keep A running?']), { mode: 'minimal', blocks: 'summarize', blockList: [] }));
  assert.deepEqual(a, ['Live still wins.', 'Both variants cut drawdown.', 'Should I keep A running?', CLOSING_LINE]);
  assert.equal(CLOSING_LINE, 'The rest is in my reply.');
  const b = await collect(spokenFromSummary(lines(['Live still wins.', CLOSING_LINE]), { mode: 'minimal', blocks: 'summarize', blockList: [] }));
  assert.deepEqual(b, ['Live still wins.', CLOSING_LINE], 'never said twice');
  assert.ok(!buildSystemPrompt({ mode: 'minimal', blocks: 'point', blockList: [] }).includes(CLOSING_LINE));
});

test('M5e: prompts per mode x blocks; minimal is byte-identical across blocks; every prompt has the faithfulness line', () => {
  const blocks = findBlocks(REPLY);
  const P = (mode, b) => buildSystemPrompt({ mode, blocks: b, blockList: blocks });
  for (const m of ['compact', 'minimal']) for (const b of ['point', 'summarize', 'readout']) {
    assert.match(P(m, b), /Say only what the reply says\. Never add advice, opinions, recommendations or facts of your own\. Never answer a question the reply asks the user; repeat that question as it is\./);
    assert.match(P(m, b), /One sentence per line\. Output only the spoken text\./);
  }
  assert.equal(P('minimal', 'point'), P('minimal', 'summarize'));
  assert.equal(P('minimal', 'summarize'), P('minimal', 'readout'));
  assert.match(P('compact', 'point'), /only say that it is in my reply/);
  assert.match(P('compact', 'summarize'), /Have a look at the table in my reply/);
  assert.match(P('compact', 'readout'), /\[\[BLOCK n\]\]/);
  assert.match(P('compact', 'summarize'), /At most 5 sentences and about 80 words/);
  assert.match(P('minimal', 'point'), /At most 2 sentences and about 30 words/);
  const args = haikuArgs('SYS');
  assert.deepEqual(args.slice(0, 4), ['-p', '--input-format', 'stream-json', '--output-format']);
  assert.ok(args.includes('--setting-sources') && args[args.indexOf('--setting-sources') + 1] === '');
  assert.ok(args.includes('--tools') && args[args.indexOf('--tools') + 1] === '');
  assert.equal(args.at(-1), 'SYS');
});

test('spokenFromSummary: with no Haiku line (only a notice) nothing is added after it', async () => {
  const blocks = findBlocks(REPLY);
  const notice = { notice: 'Summary is slow.' };
  async function* only() { yield notice; }
  assert.deepEqual(await collect(spokenFromSummary(only(), { mode: 'minimal' })), ['Summary is slow.']);
  assert.deepEqual(await collect(spokenFromSummary(only(), { mode: 'compact', blocks: 'readout', blockList: blocks })), ['Summary is slow.']);
  assert.deepEqual(await collect(spokenFromSummary(lines([]), { mode: 'minimal' })), []);
});

test('startChild: a UTF-8 character split across stdout chunks is decoded whole', async () => {
  const { PassThrough } = await import('node:stream');
  const { EventEmitter } = await import('node:events');
  const { startChild } = await import('../summarize.mjs');
  const cp = Object.assign(new EventEmitter(), { pid: 1, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
  const child = startChild({ claudePath: 'x', systemPrompt: 'p', spawnFn: () => cp });
  const ev = JSON.stringify({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Café — done.\n' } } }) + '\n';
  const buf = Buffer.from(ev + JSON.stringify({ type: 'result', is_error: false }) + '\n');
  const cut = buf.indexOf(Buffer.from('é')) + 1;
  cp.stdout.write(buf.subarray(0, cut));
  await new Promise((r) => setImmediate(r));
  cp.stdout.write(buf.subarray(cut));
  assert.deepEqual(await collect(child.lines()), ['Café — done.']);
});
