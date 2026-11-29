import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { voiceTable } from '../scripts/gen-voices.mjs';

test('M8b: the voice enum in package.json equals Object.keys(tts.voices), default af_heart', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const voice = pkg.contributes.configuration.properties['readaloud.voice'];
  const table = await voiceTable();
  assert.deepEqual(voice.enum, Object.keys(table));
  assert.ok(voice.enum.length > 20);
  assert.equal(voice.default, 'af_heart');
  assert.equal(voice.enumDescriptions.length, voice.enum.length);
  assert.match(voice.enumDescriptions[voice.enum.indexOf('af_heart')], /Heart.*Female.*en-us/);
});
