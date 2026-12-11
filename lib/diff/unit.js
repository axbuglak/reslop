'use strict';

const { attachInline } = require('./align.js');
const { listPath } = require('../common/files.js');

const LCS_CELLS = 4000000;

const NO_EXTRA = {};

let merged = { base: null, text: '', rows: [] };

const splitEditor = (text) => text.split('\n');

const splitFile = (text) => {
  if (!text) return [];
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

const hunkKey = (item) => {
  if (!item) return '';
  const rel = listPath(item);
  const hunk = item.hunk;
  if (!hunk) return `${rel}\0${item.blockId ?? ''}`;
  return `${rel}\0${hunk.oldStart}\0${hunk.newStart}\0${hunk.header}`;
};

const sameHunk = (left, right) => {
  if (!left || !right) return false;
  if (left.hunk && left.hunk === right.hunk) {
    return listPath(left) === listPath(right);
  }
  return hunkKey(left) === hunkKey(right);
};

const tagged = (type, text, extra) => ({
  type,
  text,
  noNl: false,
  blockId: extra.blockId ?? null,
  origin: extra.origin ?? '',
  item: extra.item ?? null,
});

const clipAt = (value, last) => Math.min(Math.max(1, value), last);

const markOf = (line, item) => ({
  text: line.text,
  item,
  blockId: line.blockId,
  origin: item.origin,
});

// Block items of one git hunk share that hunk. Mark each block once, and
// only its own lines, or every deletion is painted again per block.
const takeBlock = (seen, item) => {
  if (!item.hunk) return false;
  let blocks = seen.get(item.hunk);
  if (!blocks) {
    blocks = new Set();
    seen.set(item.hunk, blocks);
  }
  if (blocks.has(item.blockId)) return false;
  blocks.add(item.blockId);
  return true;
};

const markHunk = (marks, item, firstRow) => {
  const lines = item.hunk.lines;
  const last = marks.dels.length - 1;
  const blockId = item.blockId;
  let newLine = firstRow.get(item.hunk) ?? Math.max(item.hunk.newStart, 1);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const owned = line.blockId === blockId;
    if (line.type === 'del') {
      if (owned) marks.dels[clipAt(newLine, last)].push(markOf(line, item));
      continue;
    }
    if (owned && line.type === 'add') {
      marks.adds[clipAt(newLine, last)] = markOf(line, item);
    }
    newLine += 1;
  }
};

const itemsForPath = (items, rel) =>
  items.filter((item) => listPath(item) === rel);

// The file is not at hand: its lines are those the hunks show
const hunkRows = (items) => {
  const rows = [];
  const firstRow = new Map();
  for (let i = 0; i < items.length; i++) {
    const hunk = items[i].hunk;
    if (!hunk || firstRow.has(hunk)) continue;
    firstRow.set(hunk, rows.length + 1);
    for (const line of hunk.lines) {
      if (line.type !== 'del') rows.push(line.text);
    }
  }
  return { rows, firstRow };
};

const stampFileNumbers = (lines) => {
  let newNo = 1;
  for (const line of lines) {
    if (line.type === 'del') continue;
    line.newNo = newNo;
    newNo += 1;
  }
  return lines;
};

const unitLines = (text, items) => {
  let rows = splitFile(text);
  let firstRow = new Map();
  if (!rows.length) ({ rows, firstRow } = hunkRows(items));
  const length = rows.length + 2;
  const marks = {
    dels: Array.from({ length }, () => []),
    adds: new Array(length).fill(null),
  };
  const seen = new Map();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!takeBlock(seen, item)) continue;
    markHunk(marks, item, firstRow);
  }
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    for (const del of marks.dels[i + 1]) out.push(tagged('del', del.text, del));
    const add = marks.adds[i + 1];
    if (add) out.push(tagged('add', rows[i], add));
    else out.push(tagged('ctx', rows[i], NO_EXTRA));
  }
  for (const del of marks.dels[rows.length + 1]) {
    out.push(tagged('del', del.text, del));
  }
  if (!out.length) out.push(tagged('ctx', '', NO_EXTRA));
  return stampFileNumbers(attachInline(out));
};

const sameBlock = (line, item) => {
  const sameItem = line.item === item;
  const sameId = line.blockId === item.blockId;
  return sameItem && sameId;
};

const changedLineRange = (lines, item, belongs) => {
  let start = -1;
  let end = 0;
  if (!item) return { start: 0, end };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type === 'ctx' || !belongs(line, item)) continue;
    if (start < 0) start = i;
    end = i;
  }
  return { start: Math.max(start, 0), end };
};

const blockLineRange = (lines, item) =>
  changedLineRange(lines, item, sameBlock);

const blockLineIndex = (lines, item) => blockLineRange(lines, item).start;

const hunkLineRange = (lines, item) =>
  changedLineRange(lines, item, (line) => sameHunk(line.item, item));

// The changes of the rows in the order shown, as the lines they span
const lineHunks = (lines) => {
  const byItem = new Map();
  for (let i = 0; i < lines.length; i++) {
    const { type, item } = lines[i];
    if (type === 'ctx' || !item) continue;
    const found = byItem.get(item);
    if (found) found.end = i;
    else byItem.set(item, { item, start: i, end: i });
  }
  return [...byItem.values()];
};

const lineGap = ({ start, end }, at) => {
  if (at < start) return start - at;
  return at > end ? at - end : 0;
};

// The hunk under the line, else the nearest one, the earlier of two; -1
// when there is none
const hunkAround = (hunks, at) => {
  let best = -1;
  let gap = Infinity;
  for (let i = 0; i < hunks.length; i++) {
    const next = lineGap(hunks[i], at);
    if (next >= gap) continue;
    gap = next;
    best = i;
  }
  return best;
};

// The hunk a step from the line: from a hunk its neighbour, from between
// hunks the one on that side; -1 past the first or the last
const hunkStep = (hunks, at, step) => {
  const inside = hunks.findIndex((hunk) => lineGap(hunk, at) === 0);
  if (inside >= 0) return hunks[inside + step] ? inside + step : -1;
  if (step > 0) return hunks.findIndex((hunk) => hunk.start > at);
  return hunks.findLastIndex((hunk) => hunk.end < at);
};

const hunkCounter = (lines, at) => {
  const hunks = lineHunks(lines);
  return { at: hunkAround(hunks, at) + 1, total: hunks.length };
};

const fileOffset = (lines, at) => {
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type === 'del') continue;
    if (i >= at) return offset;
    offset += line.text.length + 1;
  }
  return offset;
};

const fileLineIndex = (lines, fileLine) => {
  let value = 0;
  let last = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type === 'del') continue;
    last = i;
    if (value === fileLine) return i;
    value += 1;
  }
  return last;
};

const attachEditSpans = (lines) => {
  let lastAt = lines.length - 1;
  while (lastAt >= 0 && lines[lastAt].type === 'del') lastAt -= 1;
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type === 'del') continue;
    line.wrap = true;
    line.editStart = offset;
    line.editEnd = offset + line.text.length;
    line.editLast = i === lastAt;
    offset = line.editEnd + 1;
  }
  return lines;
};

const lcsTable = (prev, next) => {
  const value = prev.length;
  const m = next.length;
  const dp = new Array(value + 1);
  for (let i = 0; i <= value; i++) dp[i] = new Uint32Array(m + 1);
  for (let i = value - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (prev[i] === next[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  return dp;
};

const zipOps = (prev, next) => {
  const value = Math.min(prev.length, next.length);
  const ops = [];
  for (let i = 0; i < value; i++) ops.push({ kind: 'rep', text: next[i] });
  for (let i = value; i < prev.length; i++) ops.push({ kind: 'del' });
  for (let i = value; i < next.length; i++) {
    ops.push({ kind: 'ins', text: next[i] });
  }
  return ops;
};

const lcsOps = (prev, next) => {
  const ops = [];
  const limit = Math.min(prev.length, next.length);
  let head = 0;
  while (head < limit && prev[head] === next[head]) {
    ops.push({ kind: 'eq', text: next[head] });
    head += 1;
  }
  const left = head ? prev.slice(head) : prev;
  const right = head ? next.slice(head) : next;
  const dp = lcsTable(left, right);
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      ops.push({ kind: 'eq', text: right[j] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'del' });
      i += 1;
    } else {
      ops.push({ kind: 'ins', text: right[j] });
      j += 1;
    }
  }
  for (; i < left.length; i++) ops.push({ kind: 'del' });
  for (; j < right.length; j++) ops.push({ kind: 'ins', text: right[j] });
  return ops;
};

const collapseRep = (ops) => {
  const out = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const next = ops[i + 1];
    const delIns = op.kind === 'del' && next?.kind === 'ins';
    const insDel = op.kind === 'ins' && next?.kind === 'del';
    if (delIns || insDel) {
      out.push({ kind: 'rep', text: delIns ? next.text : op.text });
      i += 1;
      continue;
    }
    out.push(op);
  }
  return out;
};

const lineOps = (prev, next) => {
  if (prev.length === next.length) return zipOps(prev, next);
  if (prev.length * next.length > LCS_CELLS) return zipOps(prev, next);
  return collapseRep(lcsOps(prev, next));
};

const pushDels = (out, base, at) => {
  let i = at;
  while (i < base.length && base[i].type === 'del') {
    out.push(tagged('del', base[i].text, base[i]));
    i += 1;
  }
  return i;
};

const mergeRows = (base, nextTexts) => {
  const texts = nextTexts.length ? nextTexts : [''];
  const prev = [];
  for (const row of base) if (row.type !== 'del') prev.push(row.text);
  const out = [];
  let at = 0;
  for (const op of lineOps(prev, texts)) {
    at = pushDels(out, base, at);
    if (op.kind === 'ins') {
      out.push(tagged('ctx', op.text, NO_EXTRA));
      continue;
    }
    if (at >= base.length) continue;
    if (op.kind !== 'del') out.push(tagged(base[at].type, op.text, base[at]));
    at += 1;
  }
  pushDels(out, base, at);
  if (!out.length) out.push(tagged('ctx', '', NO_EXTRA));
  return stampFileNumbers(attachEditSpans(attachInline(out)));
};

const mergeEditRows = (base, text) => {
  if (merged.base === base && merged.text === text) return merged.rows;
  const rows = mergeRows(base, splitEditor(text));
  merged = { base, text, rows };
  return rows;
};

module.exports = {
  hunkKey,
  sameHunk,
  itemsForPath,
  unitLines,
  blockLineRange,
  blockLineIndex,
  hunkLineRange,
  lineHunks,
  hunkAround,
  hunkStep,
  hunkCounter,
  fileOffset,
  fileLineIndex,
  mergeEditRows,
};
