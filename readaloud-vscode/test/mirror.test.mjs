import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mirrorKeys, mirrorWrites } from '../src/mirror.mjs';
import { DEFAULTS } from '../../lib/defaults.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const KEYS = mirrorKeys(pkg);

// Two VS Code windows sharing one state.json and one user settings store, each event delivered to
// every window in order, as fs.watch and onDidChangeConfiguration do.
function world({ interleave = false } = {}) {
  const file = { data: { ...DEFAULTS, token: 't' }, writes: 0 };
  const cfg = { values: Object.fromEntries(KEYS.map((k) => [k, DEFAULTS[k]])), writes: 0 };
  const queue = [];
  const windows = [];
  const writeState = (fields) => { file.data = { ...file.data, ...fields }; file.writes++; queue.push({ kind: 'state' }); };
  const writeConfig = (fields) => { Object.assign(cfg.values, fields); cfg.writes++; queue.push({ kind: 'config', keys: Object.keys(fields) }); };
  for (let i = 0; i < 2; i++) {
    const w = { icon: null };
    w.plan = (ev) => ev.kind === 'state'
      ? mirrorWrites({ state: file.data, config: cfg.values, from: 'state', keys: KEYS })
      : mirrorWrites({ state: file.data, config: cfg.values, from: 'config', keys: ev.keys.filter((k) => KEYS.includes(k)) });
    w.apply = (ev, wr) => {
      if (ev.kind === 'state') w.icon = file.data.enabled ? 'on' : 'off';
      if (Object.keys(wr.config).length) writeConfig(wr.config);
      if (Object.keys(wr.state).length) writeState(wr.state);
    };
    windows.push(w);
  }
  const drain = () => {
    for (let n = 0; queue.length; n++) {
      assert.ok(n < 50, 'settles (no echo loop)');
      const ev = queue.shift();
      if (interleave) { const plans = windows.map((w) => w.plan(ev)); windows.forEach((w, i) => w.apply(ev, plans[i])); }
      else for (const w of windows) w.apply(ev, w.plan(ev));
    }
  };
  return { file, cfg, windows, writeState, writeConfig, drain };
}

test('F3b: terminal `off` with 2 windows -> both show off, one config write, no write back to state', () => {
  const W = world();
  W.writeState({ enabled: false }); // toggle.mjs off: one-field atomic update
  W.drain();
  assert.deepEqual(W.windows.map((w) => w.icon), ['off', 'off']);
  assert.equal(W.cfg.values.enabled, false);
  assert.equal(W.cfg.writes, 1, 'exactly one config write in total');
  assert.equal(W.file.writes, 1, 'only the terminal wrote state.json');
});

test('F3b: a VS Code setting change -> one state write, nothing echoes back', () => {
  const W = world();
  W.writeConfig({ mode: 'minimal' });
  W.drain();
  assert.equal(W.file.data.mode, 'minimal');
  assert.equal(W.file.writes, 1);
  assert.equal(W.cfg.writes, 1);
});

test('F3b: both windows react before either writes -> still settles, never writes state back', () => {
  const W = world({ interleave: true });
  W.writeState({ enabled: false });
  W.drain();
  assert.deepEqual(W.windows.map((w) => w.icon), ['off', 'off']);
  assert.equal(W.file.writes, 1);
  assert.ok(W.cfg.writes <= 2);
});

test('mirror: a config event only carries its own keys, so it cannot undo a newer state change', () => {
  const w = mirrorWrites({ state: { ...DEFAULTS, enabled: false }, config: { ...DEFAULTS, mode: 'word' }, from: 'config', keys: ['mode'] });
  assert.deepEqual(w.state, { mode: 'word' });
});

test('mirror: package.json settings are every lib/defaults.mjs key except pieceSentences/leadIn, same defaults', () => {
  const want = Object.keys(DEFAULTS).filter((k) => k !== 'pieceSentences' && k !== 'leadIn');
  assert.deepEqual([...KEYS].sort(), want.sort());
  for (const k of KEYS) assert.deepEqual(pkg.contributes.configuration.properties[`readaloud.${k}`].default, DEFAULTS[k], k);
});
