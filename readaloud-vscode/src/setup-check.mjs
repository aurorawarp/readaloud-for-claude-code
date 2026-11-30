// What Read Aloud needs on this machine, and how to install what's missing. Kept free of vscode so
// it can be tested; the extension runs the probes and shows the result.

export const PLUGIN_INSTALL = 'claude plugin marketplace add aurorawarp/readaloud-for-claude-code && claude plugin install readaloud@readaloud';
const MIN_NODE = 24;

export const nodeMajor = (v) => Number(/^v?(\d+)\./.exec(String(v ?? '').trim())?.[1] ?? 0);

const COMMANDS = {
  node: { win32: 'winget install OpenJS.NodeJS.LTS', darwin: 'brew install node', linux: null },
};

// probes: node = the `node -v` output or null; claude, plugin = found or not. The voice plays through
// a built-in audio output, so FFmpeg is not needed.
export function missingItems({ platform, node, claude, plugin }) {
  const out = [];
  const major = nodeMajor(node);
  if (major < MIN_NODE) out.push({
    key: 'node', name: `Node.js ${MIN_NODE} or newer`,
    what: node ? `Node.js ${major} was found; Read Aloud needs ${MIN_NODE} or newer to run its voice.` : 'Node.js runs the Read Aloud voice and hooks, and it was not found.',
    command: COMMANDS.node[platform] ?? null, url: 'https://nodejs.org/en/download',
  });
  if (!claude) out.push({
    key: 'claude', name: 'Claude Code',
    what: 'Claude Code was not found on this computer, and Read Aloud speaks its replies.',
    command: null, url: 'https://docs.claude.com/en/docs/claude-code/setup',
  });
  if (!plugin) out.push({
    key: 'plugin', name: 'the Read Aloud plugin',
    what: claude ? 'The Read Aloud plugin for Claude Code is not set up yet. It does the speaking; this extension is its control panel.'
      : 'The Read Aloud plugin for Claude Code does the speaking. Install it after Claude Code.',
    command: claude ? PLUGIN_INSTALL : null, url: 'https://github.com/aurorawarp/readaloud-for-claude-code#install',
  });
  return out;
}
