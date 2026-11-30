// What Read Aloud needs on this machine, and how to install what's missing. Kept free of vscode so
// it can be tested; the extension runs the probes and shows the result. Node.js is not asked for:
// the plugin downloads its own private copy, and only a failed download is reported.

export const PLUGIN_INSTALL = 'claude plugin marketplace add aurorawarp/readaloud-for-claude-code && claude plugin install readaloud@readaloud';
const README = 'https://github.com/aurorawarp/readaloud-for-claude-code#install';

// the reason in ~/.claude/readaloud/node-failed, written by the plugin's launcher
const NODE_FAILED = {
  network: 'Read Aloud could not download its own copy of Node.js (offline, or blocked by a proxy or firewall). It tries again every 10 minutes.',
  checksum: 'Read Aloud\'s download of Node.js did not match the checksum nodejs.org publishes, so it was deleted unused. It tries again in 10 minutes.',
  unsupported: 'There is no Node.js build Read Aloud can download for this system (32-bit, or Alpine/musl Linux). Install Node.js 24 yourself and set Read Aloud up by hand, as the README explains.',
  disk: 'Read Aloud could not put its copy of Node.js in place. Check that the disk has free space; it tries again in 10 minutes.',
  extract: 'Read Aloud could not unpack its copy of Node.js. Check that the disk has free space (on Linux, that xz is installed); it tries again in 10 minutes.',
};

// probes: claude, plugin = found or not; nodeFailed = the node-failed reason, or null. The launcher
// deletes node-failed once a download works, so one that exists is a current problem (even after a
// Node update failed on a machine that was set up before).
export function missingItems({ claude, plugin, nodeFailed }) {
  const out = [];
  if (!claude) out.push({
    key: 'claude', name: 'Claude Code',
    what: 'Claude Code was not found on this computer. Read Aloud speaks its replies, and without it they are read word for word, with no summary.',
    command: null, url: 'https://docs.claude.com/en/docs/claude-code/setup',
  });
  if (nodeFailed) out.push({
    key: 'node', name: 'its own copy of Node.js',
    what: NODE_FAILED[nodeFailed] ?? `Read Aloud could not get its own copy of Node.js (${nodeFailed}). See the log for details.`,
    command: null, url: README,
  });
  else if (!plugin) out.push({
    key: 'plugin', name: 'the Read Aloud plugin',
    what: claude ? 'The Read Aloud plugin for Claude Code is not set up yet. It does the speaking; this extension is its control panel.'
      : 'The Read Aloud plugin for Claude Code does the speaking. Install it after Claude Code.',
    command: claude ? PLUGIN_INSTALL : null, url: README,
  });
  return out;
}
