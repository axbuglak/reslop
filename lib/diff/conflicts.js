'use strict';

// Conflict markers of one file, block by block. No file or git access here.
// "PR side" is what git calls ours (between <<<<<<< and the next marker) and
// "base side" is what git calls theirs (between ======= and >>>>>>>), because
// a pull request is merged with the base branch into the head.

const LINE_RE = /[^\n]*\n|[^\n]+$/g;
const EOL_RE = /\r?\n$/;

const CHOICES = ['pr', 'base', 'prThenBase', 'baseThenPr'];

const OPEN_RE = /^(<{7,})(?: .*)?$/;
const BASE_RE = /^(\|{7,})(?: .*)?$/;
const SPLIT_RE = /^(={7,})$/;
const CLOSE_RE = /^(>{7,})(?: .*)?$/;

const bare = (line) => line.replace(EOL_RE, '');

const lineParts = (text) => text.match(LINE_RE) ?? [];

// The width of a marker, when the line is one of the given kind
const widthOf = (re, line) => {
  const found = re.exec(bare(line));
  return found ? found[1].length : 0;
};

// Reads one block that opens at `at`; null when it never closes, so that a
// stray marker line stays what it is: text
const readBlock = (lines, at) => {
  const width = widthOf(OPEN_RE, lines[at]);
  const block = { open: lines[at], ours: [], base: null, theirs: [] };
  let section = block.ours;
  let split = false;
  for (let next = at + 1; next < lines.length; next++) {
    const line = lines[next];
    if (!split && widthOf(BASE_RE, line) === width && !block.base) {
      block.base = [];
      block.baseMark = line;
      section = block.base;
    } else if (!split && widthOf(SPLIT_RE, line) === width) {
      split = true;
      block.mid = line;
      section = block.theirs;
    } else if (split && widthOf(CLOSE_RE, line) === width) {
      block.close = line;
      return { block, end: next };
    } else {
      section.push(line);
    }
  }
  return null;
};

// Parts in file order: { kind: 'text', lines } and { kind: 'block', ... }.
// Joining every line of every part gives the text back, byte for byte.
const parseConflicts = (text) => {
  const lines = lineParts(text);
  const parts = [];
  let plain = [];
  const flush = () => {
    if (plain.length) parts.push({ kind: 'text', lines: plain });
    plain = [];
  };
  for (let at = 0; at < lines.length; at++) {
    const read = widthOf(OPEN_RE, lines[at]) ? readBlock(lines, at) : null;
    if (!read) {
      plain.push(lines[at]);
      continue;
    }
    flush();
    parts.push({ kind: 'block', ...read.block, first: at + 1 });
    at = read.end;
  }
  flush();
  return parts;
};

const blockParts = (parts) => parts.filter((part) => part.kind === 'block');

const blockLines = (block) => {
  const all = [block.open, ...block.ours];
  if (block.base) all.push(block.baseMark, ...block.base);
  all.push(block.mid, ...block.theirs, block.close);
  return all;
};

const partLines = (part) =>
  part.kind === 'text' ? part.lines : blockLines(part);

const formatParts = (parts) =>
  parts.map((part) => partLines(part).join('')).join('');

const PICK = {
  pr: (block) => block.ours,
  base: (block) => block.theirs,
  prThenBase: (block) => [...block.ours, ...block.theirs],
  baseThenPr: (block) => [...block.theirs, ...block.ours],
};

const takenLines = (block, choice) => PICK[choice](block);

const checkChoice = (choice) => {
  if (!CHOICES.includes(choice)) throw new Error(`unknown choice: ${choice}`);
};

// What is left to resolve, in file order
const conflictBlocks = (text) =>
  blockParts(parseConflicts(text)).map((block, index) => ({
    index,
    line: block.first,
    pr: block.ours.join(''),
    base: block.theirs.join(''),
    ancestor: block.base ? block.base.join('') : null,
  }));

const countConflicts = (text) => blockParts(parseConflicts(text)).length;

const hasConflicts = (text) => countConflicts(text) > 0;

// Resolve the block at `index` (0 based) and give the new text
const resolveBlock = (text, index, choice) => {
  checkChoice(choice);
  const parts = parseConflicts(text);
  let seen = -1;
  let found = false;
  const next = parts.map((part) => {
    if (part.kind !== 'block') return part;
    seen += 1;
    if (seen !== index) return part;
    found = true;
    return { kind: 'text', lines: takenLines(part, choice) };
  });
  if (!found) throw new Error(`no conflict block ${index}`);
  return formatParts(next);
};

// Resolve every block the same way
const resolveAll = (text, choice) => {
  checkChoice(choice);
  const parts = parseConflicts(text).map((part) => {
    if (part.kind !== 'block') return part;
    return { kind: 'text', lines: takenLines(part, choice) };
  });
  return formatParts(parts);
};

// The lines of a file as they are shown: { no, text, role, block } with the
// role of the line in its block, and the first and last line of each block
const conflictLines = (text) => {
  const lines = [];
  const spans = [];
  const add = (list, role, block) => {
    for (const line of list) {
      lines.push({ no: lines.length + 1, text: bare(line), role, block });
    }
  };
  let block = -1;
  for (const part of parseConflicts(text)) {
    if (part.kind === 'text') {
      add(part.lines, 'text', -1);
      continue;
    }
    block += 1;
    const first = lines.length;
    add([part.open], 'open', block);
    add(part.ours, 'pr', block);
    if (part.base) add([part.baseMark, ...part.base], 'ancestor', block);
    add([part.mid], 'mark', block);
    add(part.theirs, 'base', block);
    add([part.close], 'close', block);
    spans.push({ first, last: lines.length - 1 });
  }
  return { lines, spans };
};

module.exports = {
  CHOICES,
  conflictLines,
  parseConflicts,
  formatParts,
  conflictBlocks,
  countConflicts,
  hasConflicts,
  resolveBlock,
  resolveAll,
};
