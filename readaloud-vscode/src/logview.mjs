// The Read Aloud panel in VS Code's Output view: each log.txt line in local time and plain words,
// problems marked with ⚠. Kept free of vscode so it can be tested.

const short = (sid) => String(sid).slice(0, 8);
const chatName = (sid, titles) => (titles?.[sid] ? `"${titles[sid]}"` : `chat ${short(sid)}`);
const PROBLEM = /fail|error|uncaught|unhandled|unreachable|exited \(/i;

// returns the line to show, or null to hide it
export function formatLine(raw, titles = {}) {
  const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) (.*)$/.exec(String(raw).trim());
  if (!m) return null;
  const time = new Date(m[1]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const msg = m[2];
  const say = (text) => `${time}  ${text}`;
  let x;
  if (/^extension: tab:/.test(msg)) return null;
  if (/^daemon \d+ listening/.test(msg)) return say('Voice process started');
  if (/^kokoro loaded/.test(msg)) return say('Voice model loaded');
  if (msg === 'player: audio-io') return say('Sound: built-in audio');
  if (msg === 'player: ffplay') return say('Sound: ffplay (fallback)');
  if (/^idle 30 min, exiting/.test(msg)) return say('Voice process stopped (idle for 30 minutes)');
  if (/watchdog: .*restarting/.test(msg)) return say('⚠ Watchdog restarted the voice process (it had stopped answering)');
  if ((x = /^spoke session (\S+): .*?firstPieceMs=(\S+).*?(?:gaps=(\d+))?(?: \(stopped\))?$/.exec(msg))) {
    const gaps = x[3] === undefined ? '' : `, ${x[3]} gap${x[3] === '1' ? '' : 's'}${Number(x[3]) > 0 ? ' ⚠' : ''}`;
    return say(`Spoke a reply in ${chatName(x[1], titles)}: first word after ${x[2]} ms${gaps}${/\(stopped\)$/.test(msg) ? ' (stopped early)' : ''}`);
  }
  if ((x = /^dropped: off for this chat \(session (\S+)\)/.exec(msg))) return say(`Skipped a reply in ${chatName(x[1], titles)}: this chat is off`);
  if ((x = /^dropped: disabled \(session (\S+)\)/.exec(msg))) return say(`Skipped a reply in ${chatName(x[1], titles)}: Read Aloud is off everywhere`);
  if ((x = /^update spoken \(session (\S+)\)/.exec(msg))) return say(`Spoke an update in ${chatName(x[1], titles)}`);
  if (/^setup: started/.test(msg)) return say('Setup started (voice engine, packages, voice model)');
  if (/^setup: done/.test(msg)) return say('Setup finished');
  if (PROBLEM.test(msg)) return say(`⚠ ${msg.replace(/^extension: /, '')}`);
  return say(msg.replace(/^extension: /, ''));
}
