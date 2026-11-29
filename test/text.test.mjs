import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../lib/text.mjs';
const { findBlocks, speakable, splitSentences, isShortReply, stripMarkdown } = T;
const turnText = (...a) => T.turnText(...a);

// Transcript entries shaped like Claude Code 2.1.x JSONL (one content block per assistant entry).
const human = (text, extra = {}) => ({ type: 'user', isSidechain: false, origin: { kind: 'human' }, message: { role: 'user', content: text }, ...extra });
const headlessPrompt = (text) => ({ type: 'user', isSidechain: false, message: { role: 'user', content: text } });
const notify = (text) => ({ type: 'user', isSidechain: false, origin: { kind: 'task-notification' }, message: { role: 'user', content: text } });
const meta = (text) => ({ type: 'user', isSidechain: false, isMeta: true, message: { role: 'user', content: [{ type: 'text', text }] } });
const said = (text, extra = {}) => ({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text }] }, ...extra });
const thought = (thinking) => ({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'thinking', thinking }] } });
const toolUse = () => ({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } });
const toolResult = () => ({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }] } });
const other = (type) => ({ type });

test('M1b: notes between tool steps and the final answer, in order; no tool or thinking text', () => {
  const entries = [
    human('old prompt'), said('old answer'),
    human('fix the bug'),
    thought('let me think'), said('Let me look at the file.'), toolUse(), toolResult(),
    said('Found it in parse.ts.'), toolUse(), toolResult(), other('attachment'),
    said('Running the tests now.'), toolUse(), toolResult(),
    said('Fixed: the parser now handles empty lines.'),
  ];
  const t = turnText(entries, 'Fixed: the parser now handles empty lines.');
  assert.equal(t.headless, false);
  assert.deepEqual(t.pieces, ['Let me look at the file.', 'Found it in parse.ts.', 'Running the tests now.', 'Fixed: the parser now handles empty lines.']);
  assert.equal(t.text, t.pieces.join('\n\n'));
  assert.ok(!t.text.includes('let me think') && !t.text.includes('a.txt') && !t.text.includes('old answer'));
});

test('M1c: a mid-turn isMeta entry and string content do not end the turn or crash', () => {
  const entries = [
    human('run the skill'),
    said('Starting.'), meta('<skill text that is not a prompt>'),
    { type: 'assistant', isSidechain: false, message: { role: 'assistant', content: 'Plain string answer.' } },
  ];
  const t = turnText(entries, 'Plain string answer.');
  assert.deepEqual(t.pieces, ['Starting.', 'Plain string answer.']);
});

test('M1d: a turn woken by a task notification speaks only what came after it', () => {
  const entries = [
    human('start the bench in the background'), said('Started it; I will report when it finishes.'),
    notify('<task-notification>done</task-notification>'), said('The bench finished: all gates pass.'),
  ];
  const t = turnText(entries, 'The bench finished: all gates pass.');
  assert.equal(t.headless, false);
  assert.deepEqual(t.pieces, ['The bench finished: all gates pass.']);
});

test('M1e: a turn started by a prompt with no origin (claude -p / SDK) is headless', () => {
  const t = turnText([headlessPrompt('say hi'), said('hi')], 'hi');
  assert.equal(t.headless, true);
  const s = turnText([human('say hi'), said('hi')], 'hi');
  assert.equal(s.headless, false);
  assert.deepEqual(turnText([said('x'), { type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'helper' }] } }], 'x').pieces, ['x']);
});

test('M6b: last_assistant_message is appended once when the transcript lags, never doubled', () => {
  const lagging = turnText([human('q'), said('First note.')], 'Final answer.');
  assert.deepEqual(lagging.pieces, ['First note.', 'Final answer.']);
  const complete = turnText([human('q'), said('First note.'), said('Final answer.')], 'Final answer.');
  assert.deepEqual(complete.pieces, ['First note.', 'Final answer.']);
  const trailingSpace = turnText([human('q'), said('Final answer.\n')], 'Final answer.');
  assert.deepEqual(trailingSpace.pieces, ['Final answer.\n']);
});

const REPLY = [
  'I ran the **three** backtests. See [the docs](https://example.com/docs) and `server/rules/burst.ts`.',
  '',
  '| Version | Win rate |',
  '|---|---|',
  '| live | 62 % |',
  '| A | 59 % |',
  '',
  '- The filter lowers drawdown.',
  '',
  '```ts',
  'export const k = 3;',
  '```',
  '',
  '```',
  'candle ──► isBurst? ──► skip',
  '   │',
  '   ▼',
  'Rule 3',
  '```',
  '',
  'Should I keep variant A?',
].join('\n');

test('M5b: word for word reads every prose sentence in order and replaces each block with its marker', () => {
  const blocks = findBlocks(REPLY);
  assert.deepEqual(blocks.map((b) => b.kind), ['table', 'code', 'diagram']);
  assert.equal(blocks[0].rows.length, 2);
  const segs = speakable(REPLY, { blocks: 'point' });
  const spoken = segs.map((s) => s.text).join(' | ');
  assert.equal(spoken, [
    'I ran the three backtests. See the docs and burst.ts.',
    "There's a table with 2 rows here.",
    'The filter lowers drawdown.',
    "There's a code block here.",
    "There's a diagram here.",
    'Should I keep variant A?',
  ].join(' | '));
  assert.ok(!/[*`|#]|https?:/.test(spoken.replace(/ \| /g, ' ')));
});

test('M4b: a short reply with no block is read as is (markdown stripped); one with a block is not short', () => {
  const short = 'Done. I renamed **two** files and the `build` passes now, so you can run it again whenever you like today.';
  assert.equal(isShortReply(short, 40), true);
  assert.equal(stripMarkdown(short), 'Done. I renamed two files and the build passes now, so you can run it again whenever you like today.');
  assert.equal(isShortReply('Here:\n```js\nx()\n```', 40), false);
  assert.equal(isShortReply(Array(41).fill('word').join(' '), 40), false);
});

test('M10d: every line is split into sentences, not only long ones', () => {
  assert.deepEqual(splitSentences('The live version still wins. Both variants cut drawdown! Should I keep A? Yes.'),
    ['The live version still wins.', 'Both variants cut drawdown!', 'Should I keep A?', 'Yes.']);
  assert.deepEqual(splitSentences('It cut drawdown from 8.1 to 7.4 percent, e.g. variant A.'), ['It cut drawdown from 8.1 to 7.4 percent, e.g. variant A.']);
  assert.deepEqual(splitSentences('  '), []);
});
