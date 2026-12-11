'use strict';

// The `vim.diagnostic.severity` of nvim, 1 to 4
const SEVERITY = ['error', 'warn', 'info', 'hint'];

const RANK = new Map(SEVERITY.map((name, i) => [name, i]));

const MAX_MESSAGE = 300;

// A linter line such as `file.cpp:12:  message  [category]` or
// `file.cmake:12,4: message`; the file may hold a drive letter
const LINT_LINE = /^[^\n]*?:(\d+)(?:[:,]\d+)?:?\s+(\S.*)$/;

const oneLine = (text) =>
  `${text ?? ''}`.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE);

const byPlace = (a, b) =>
  a.line - b.line || RANK.get(a.severity) - RANK.get(b.severity);

const fromItem = (item) => {
  if (!item || !Number.isInteger(item.lnum) || item.lnum < 0) return null;
  const message = oneLine(item.message);
  if (!message) return null;
  return {
    line: item.lnum + 1,
    col: Number.isInteger(item.col) ? item.col + 1 : 1,
    severity: SEVERITY[item.severity - 1] ?? 'info',
    message,
    source: oneLine(item.source),
  };
};

// The diagnostics from the JSON line of the script of nvim, or `null`
const fromNvim = (stdout) => {
  const lines = `${stdout}`.split(/\r?\n/);
  const json = lines.findLast((line) => line.startsWith('['));
  if (!json) return null;
  try {
    return JSON.parse(json).map(fromItem).filter(Boolean).sort(byPlace);
  } catch {
    return null;
  }
};

// The diagnostics from the text a linter wrote; all of them are warnings
const fromLint = (text, source) => {
  const found = [];
  for (const row of `${text}`.split(/\r?\n/)) {
    const match = LINT_LINE.exec(row);
    const line = match ? Number(match[1]) : 0;
    if (line < 1) continue;
    const message = oneLine(match[2]);
    found.push({ line, col: 1, severity: 'warn', message, source });
  }
  return found.sort(byPlace);
};

// The ones worth a mark: a hint is only an offer of the tool
const shown = (list) => list.filter((item) => item.severity !== 'hint');

// The most severe diagnostic of every line, by the number of the line
const worstByLine = (list) => {
  const found = new Map();
  for (const item of list) {
    if (!found.has(item.line)) found.set(item.line, item);
  }
  return found;
};

module.exports = { SEVERITY, fromNvim, fromLint, shown, worstByLine };
