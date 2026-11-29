// The state.json <-> VS Code settings mirror, without vscode so it can be tested. state.json is the
// source of truth. Both directions return only values that actually differ, so several windows
// watching one file and one user setting settle after a single write instead of echoing.

// the mirrored keys are the readaloud.* settings package.json declares
export const mirrorKeys = (pkg) => Object.keys(pkg.contributes.configuration.properties).map((k) => k.replace(/^readaloud\./, ''));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// from 'state': state.json changed, copy it into the settings. from 'config': settings changed;
// `keys` must be only the keys that event touched, so a window that hasn't seen a newer state.json
// yet can't write its stale values back over it.
export function mirrorWrites({ state, config, from, keys }) {
  const out = { state: {}, config: {} };
  for (const k of keys) {
    const s = state?.[k], c = config?.[k];
    if (same(s, c)) continue;
    if (from === 'state' && s !== undefined) out.config[k] = s;
    if (from === 'config' && c !== undefined) out.state[k] = c;
  }
  return out;
}
