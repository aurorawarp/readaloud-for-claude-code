import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULTS } from '../lib/defaults.mjs';

test('M12b: the step 2 gate table exists, every K was measured, and the chosen K is the default', () => {
  const g = JSON.parse(readFileSync(new URL('./gate-results.json', import.meta.url), 'utf8'));
  for (const k of ['1', '2', '3', '1then2']) {
    const row = g.table.find((r) => r.k === k);
    assert.ok(row, `K=${k} measured`);
    assert.ok(Number.isFinite(row.medianFirstAudioMs) && Number.isFinite(row.p90FirstAudioMs) && Number.isFinite(row.dryGaps));
    assert.ok(row.runs >= 15, `K=${k}: 3 turns x 5 runs`);
  }
  assert.ok(['1', '2', '3', '1then2'].includes(g.chosen));
  assert.equal(String(DEFAULTS.pieceSentences), g.chosen);
  assert.equal(typeof g.reason, 'string');
});
