import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const HOSTS = ['Terminal', 'VS Code', 'Cursor, Windsurf and VSCodium', 'JetBrains IDEs', 'Claude desktop app'];
const STEPS = ['What you need', 'Install the plugin', 'Start a new chat', 'Turn a chat on', 'Control panel', 'Keep it updated'];

// the text of one "### <name>" section, up to the next heading of level 2 or 3
const section = (name) => {
  const m = README.match(new RegExp(`^### ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n([\\s\\S]*?)(?=^#{2,3} )`, 'm'));
  return m ? m[1] : null;
};

test('R11.1 every setup has its own install section with the same six numbered steps; the web is listed as not supported', () => {
  for (const host of HOSTS) {
    const s = section(host);
    assert.ok(s, `a section for ${host}`);
    const steps = [...s.matchAll(/^(\d)\. \*\*([^*]+)\*\*/gm)];
    assert.deepEqual(steps.map((x) => Number(x[1])), [1, 2, 3, 4, 5, 6], `${host}: steps 1 to 6`);
    steps.forEach((x, i) => assert.ok(x[2].startsWith(STEPS[i]), `${host} step ${i + 1} is "${STEPS[i]}…", not "${x[2]}"`));
  }
  assert.match(section('Not supported') ?? '', /web/i);
  // Node.js is no longer something users install: only the developer path mentions installing it
  const users = README.split(/^### For developers/m)[0];
  assert.doesNotMatch(users, /winget install OpenJS|brew install node|Node\.js \*\*24 or newer\*\*/);
});
