import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatLine } from '../src/logview.mjs';

const at = '2026-11-30T06:18:06.685Z';
const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const titles = { 'a1e25bc4-f9b3-4664-b653-c44bb9a7ceb1': 'Readaloud PLAN.md review' };

test('each line gets the local time and plain words', () => {
  assert.equal(formatLine(`${at} daemon 22980 listening on 60771`), `${time}  Voice process started`);
  assert.equal(formatLine(`${at} kokoro loaded (throttling opt-out: true)`), `${time}  Voice model loaded`);
  assert.equal(formatLine(`${at} player: audio-io`), `${time}  Sound: built-in audio`);
  assert.equal(formatLine(`${at} player: ffplay`), `${time}  Sound: ffplay (fallback)`);
  assert.equal(formatLine(`${at} idle 30 min, exiting`), `${time}  Voice process stopped (idle for 30 minutes)`);
  assert.equal(formatLine(`${at} extension: watchdog: the voice process stopped answering, restarting it`), `${time}  ⚠ Watchdog restarted the voice process (it had stopped answering)`);
});

test('replies name the chat and give the first-word time and gaps', () => {
  const line = `${at} spoke session a1e25bc4-f9b3-4664-b653-c44bb9a7ceb1: mode=compact blocks=summarize pieces=4 firstPieceMs=393 hook=x speak=+81 haikuFirstText=+4100 firstSentence=+83 firstWrite=+474 total=+18972 gaps=0`;
  assert.equal(formatLine(line, titles), `${time}  Spoke a reply in "Readaloud PLAN.md review": first word after 393 ms, 0 gaps`);
  assert.equal(formatLine(`${at} dropped: off for this chat (session a1e25bc4-f9b3-4664-b653-c44bb9a7ceb1)`, titles), `${time}  Skipped a reply in "Readaloud PLAN.md review": this chat is off`);
  assert.equal(formatLine(`${at} dropped: disabled (session zzzzzzzz-1)`), `${time}  Skipped a reply in chat zzzzzzzz: Read Aloud is off everywhere`);
  assert.match(formatLine(`${at} spoke session s: pieces=2 firstPieceMs=500 gaps=3`), /3 gaps ⚠/);
});

test('problems stand out; unknown lines pass through; extension chatter is hidden', () => {
  assert.equal(formatLine(`${at} kokoro load failed: model missing`), `${time}  ⚠ kokoro load failed: model missing`);
  assert.match(formatLine(`${at} uncaught: TypeError x`), /⚠ uncaught: TypeError x/);
  assert.equal(formatLine(`${at} something new happened`), `${time}  something new happened`);
  assert.equal(formatLine(`${at} extension: tab: foo | editor -> bar`), null, 'tab tracking is too noisy to show');
  assert.equal(formatLine(''), null);
});
