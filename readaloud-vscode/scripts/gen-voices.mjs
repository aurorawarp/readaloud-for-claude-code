// Writes the readaloud.voice enum into package.json from kokoro-js's own voice table: the value of
// the `tts.voices` getter, read from the class prototype so the 326 MB model is never loaded.
// (list_voices() only prints to the console.)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export async function voiceTable() {
  const { KokoroTTS } = await import('kokoro-js');
  return Object.getOwnPropertyDescriptor(KokoroTTS.prototype, 'voices').get.call(null);
}

export const describe = (v) => `${v.name} (${v.gender}, ${v.language})`;

async function main() {
  const file = fileURLToPath(new URL('../package.json', import.meta.url));
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const table = await voiceTable();
  const prop = pkg.contributes.configuration.properties['readaloud.voice'];
  prop.enum = Object.keys(table);
  prop.enumDescriptions = Object.values(table).map(describe);
  writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`gen-voices: ${prop.enum.length} voices`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
