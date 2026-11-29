// Turning a turn's markdown into things that can be spoken: blocks (code, tables, diagrams) are
// found once here and shared by every mode, prose is stripped to plain words, and text is split
// into sentences for Kokoro.

const BOX = /[─━│┃┌┐└┘├┤┬┴┼╭╮╯╰═║╔╗╚╝╠╣╦╩╬►▼▲◄→←↓↑⇒⇨]/;
const ARROW = /\s*(?:─+►|─+>|-+>|=+>|→|⇒|⇨|►|▼|↓)\s*/g;
const FENCE = /^\s*(```|~~~)\s*([\w+-]*)/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const LANGS = { ts: 'TypeScript', tsx: 'TypeScript', typescript: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', javascript: 'JavaScript', py: 'Python', python: 'Python', java: 'Java', kt: 'Kotlin', go: 'Go', rs: 'Rust', rust: 'Rust', sh: 'shell', bash: 'shell', ps1: 'PowerShell', powershell: 'PowerShell', json: 'JSON', yaml: 'YAML', yml: 'YAML', sql: 'SQL', html: 'HTML', css: 'CSS', vue: 'Vue', cs: 'C sharp', cpp: 'C plus plus', c: 'C' };

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

// Blocks in reply order: { kind: 'code'|'table'|'diagram', lines, lang, header, rows, start, end }
// (start/end are line indexes, end exclusive). A fenced block that is mostly box-drawing or arrow
// art, or tagged mermaid, is a diagram; so is an unfenced run of box-drawing lines.
export function findBlocks(text) {
  const L = String(text ?? '').split(/\r?\n/), out = [];
  for (let i = 0; i < L.length;) {
    const f = L[i].match(FENCE);
    if (f) {
      let j = i + 1;
      while (j < L.length && !L[j].trimStart().startsWith(f[1])) j++;
      const lines = L.slice(i + 1, j), lang = f[2].toLowerCase();
      const body = lines.filter((l) => l.trim());
      const art = body.filter((l) => BOX.test(l) || /(^|\s)(-->|->|<-|\+--|--\+)(\s|$)/.test(l)).length;
      const kind = lang === 'mermaid' || (body.length && art * 2 >= body.length && !lang) ? 'diagram' : 'code';
      out.push({ kind, lines, lang, start: i, end: Math.min(j + 1, L.length) });
      i = j + 1;
      continue;
    }
    if (TABLE_ROW.test(L[i])) {
      let j = i;
      while (j < L.length && TABLE_ROW.test(L[j])) j++;
      const lines = L.slice(i, j);
      if (lines.length >= 2 && TABLE_SEP.test(lines[1])) {
        out.push({ kind: 'table', lines, header: cells(lines[0]), rows: lines.slice(2).filter((l) => !TABLE_SEP.test(l)).map(cells), start: i, end: j });
        i = j;
        continue;
      }
    }
    if (BOX.test(L[i]) && /[─━│┃┌┐└┘├┤┬┴┼╭╮╯╰═║]/.test(L[i])) {
      let j = i;
      while (j < L.length && L[j].trim() && (BOX.test(L[j]) || /^\s{2,}\S/.test(L[j]))) j++;
      out.push({ kind: 'diagram', lines: L.slice(i, j), lang: '', start: i, end: j });
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

const PATH = /(?:[A-Za-z]:)?(?:[\w.@~-]+[\\/])+[\w.@-]+\.[A-Za-z0-9]{1,8}\b/g;
const baseName = (p) => p.split(/[\\/]/).pop();

// Plain spoken words: markdown syntax removed, a URL becomes "a link", a file path its file name.
// Pauses inside the text are never touched.
export function stripMarkdown(s) {
  return String(s ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<?https?:\/\/[^\s)>]+>?/g, 'a link')
    .replace(PATH, baseName)
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,!?:;]|$)/gm, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function pointLine(b) {
  if (b.kind === 'table') return `There's a table with ${plural(b.rows.length, 'row')} here.`;
  if (b.kind === 'diagram') return "There's a diagram here.";
  return "There's a code block here.";
}

const SYMBOLS = [[/===|==/g, ' equals '], [/=>/g, ' arrow '], [/\(\)/g, ' call '], [/\{/g, ' open brace '], [/\}/g, ' close brace '], [/;/g, ' ']];
const sentence = (s) => { const t = s.replace(/\s+/g, ' ').trim(); return t ? (/[.!?]$/.test(t) ? t : t + '.') : ''; };

// The block read out word for word, as a list of spoken sentences.
export function readOut(b) {
  if (b.kind === 'table') {
    const out = [`Table, ${plural(b.rows.length, 'row')}.`];
    b.rows.forEach((r, i) => {
      const parts = r.map((c, k) => [stripMarkdown(b.header[k] ?? ''), stripMarkdown(c)]).filter(([, v]) => v).map(([h, v]) => (h ? `${h}, ${v}` : v));
      if (parts.length) out.push(`Row ${i + 1}: ${parts.join('. ')}.`);
    });
    return out;
  }
  if (b.kind === 'diagram') {
    const labels = b.lines.map((l) => l.replace(ARROW, ' then ').replace(new RegExp(BOX.source, 'g'), ' ').replace(/(^|\s)(then\s+)+then(\s|$)/g, ' then ').replace(/\s+/g, ' ').replace(/^\s*then\s+|\s+then\s*$/g, '').trim()).filter(Boolean);
    return ['Diagram.', ...labels.map(sentence)];
  }
  const lang = LANGS[b.lang] ? `Code, in ${LANGS[b.lang]}.` : 'Code.';
  return [lang, ...b.lines.filter((l) => l.trim()).map((l) => sentence(SYMBOLS.reduce((s, [re, w]) => s.replace(re, w), l)))].filter(Boolean);
}

// Segments in reply order: prose paragraphs as { type: 'text', text } and each block as
// { type: 'block', index, block, text } where text is its point line (blocks: 'point') or its
// read-out (blocks: 'readout'). With blocks: 'summarize' the text is null; the caller fills it.
export function speakable(text, { blocks = 'point' } = {}) {
  const L = String(text ?? '').split(/\r?\n/), found = findBlocks(text), segs = [];
  let para = [];
  const flush = () => { const t = stripMarkdown(para.join('\n')); if (t) segs.push({ type: 'text', text: t }); para = []; };
  for (let i = 0, b = 0; i < L.length;) {
    if (b < found.length && found[b].start === i) {
      flush();
      const block = found[b];
      segs.push({ type: 'block', index: b + 1, block, text: blocks === 'point' ? pointLine(block) : blocks === 'readout' ? readOut(block).join(' ') : null });
      i = block.end; b++;
      continue;
    }
    if (!L[i].trim() || /^\s*(?:[-*+]|\d+[.)])\s+/.test(L[i])) flush();
    if (L[i].trim()) para.push(L[i]);
    i++;
  }
  flush();
  return segs;
}

const ABBREV = /(?:\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|No|approx)\.)$/;

// Sentences of a line: split after . ? or ! followed by a space and a capital (or a quote or
// bracket before one), except after common abbreviations.
export function splitSentences(s) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const out = [];
  let from = 0;
  const re = /[.!?]["')\]]?(?=\s+["'(\[]?[A-Z0-9])/g;
  for (let m; (m = re.exec(t));) {
    const end = m.index + m[0].length, piece = t.slice(from, end);
    if (ABBREV.test(piece)) continue;
    out.push(piece.trim());
    from = end;
  }
  const last = t.slice(from).trim();
  if (last) out.push(last);
  return out;
}

const words = (s) => stripMarkdown(s).split(/\s+/).filter(Boolean).length;

// A reply under the threshold with no code block, table or diagram is read as is (no Haiku).
export function isShortReply(text, threshold = 40) {
  return words(text) < threshold && findBlocks(text).length === 0;
}

export function blockFirstLine(b) {
  const first = (b.kind === 'table' ? b.lines[0] : b.lines.find((l) => l.trim())) ?? '';
  return first.trim().slice(0, 60);
}

const blocksOf = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []);
const isToolResult = (e) => blocksOf(e.message?.content).some((b) => b.type === 'tool_result');

// The turn's text: every text block Claude wrote since the entry that started
// the turn, in order. A turn starts at a non-sidechain, non-meta user entry that is not a tool
// result; it is headless when that entry has no origin (claude -p / SDK prompts have none, typed
// prompts have origin.kind "human", a woken background task "task-notification").
export function turnText(entries, lastAssistantMessage) {
  let b = entries.length - 1;
  for (; b >= 0; b--) {
    const e = entries[b];
    if (e?.type === 'user' && !e.isSidechain && !e.isMeta && !isToolResult(e)) break;
  }
  const headless = b >= 0 && !entries[b].origin;
  const pieces = [];
  for (const e of entries.slice(b + 1)) {
    if (e?.type !== 'assistant' || e.isSidechain) continue;
    for (const x of blocksOf(e.message?.content)) if (x.type === 'text' && x.text) pieces.push(x.text);
  }
  const last = typeof lastAssistantMessage === 'string' ? lastAssistantMessage : '';
  if (last.trim() && (pieces.at(-1) ?? '').trim() !== last.trim()) pieces.push(last);
  return { pieces, text: pieces.join('\n\n'), headless };
}
