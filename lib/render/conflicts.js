'use strict';

const ansi = require('../term/ansi.js');
const { THEME, paint, visibleWidth, seq, EL } = ansi;
const primitives = require('./primitives.js');
const { MARK_PAD, LIST_EDGE, paintCursorList, paintBodyFill } = primitives;
const { paneResult, padTrim } = primitives;

const EMPTY_TEXT = 'no merge in progress';
const EMPTY_DONE = 'the merge changes no file';
const GUTTER = ' │ ';
const TAB_TEXT = '    ';
const STATUS_GAP = 2;

const NOTE_FG = {
  done: THEME.addLineFg,
  left: THEME.delLineFg,
  info: THEME.mutedFg,
};

const LINE_FG = {
  text: THEME.ctxFg,
  open: THEME.mutedFg,
  pr: THEME.addLineFg,
  ancestor: THEME.mutedFg,
  mark: THEME.mutedFg,
  base: THEME.buttonHotFg,
  close: THEME.mutedFg,
};

const STATUS_FG = {
  A: THEME.addLineFg,
  D: THEME.delLineFg,
  M: THEME.buttonHotFg,
};

const rowColors = (selected, fg, current) => {
  if (selected) return { fg: THEME.chromeFg, bg: THEME.buttonBg };
  return { fg, bg: current ? THEME.currentBg : THEME.ctxBg };
};

// One part of a row after another, each with its own colour
const paintParts = (parts, width, color, colors) => {
  const text = parts.map((part) => part.text).join('');
  if (!color) return padTrim(`${MARK_PAD}${text}`, width);
  let out = `${seq(colors.fg, colors.bg)}${EL}`;
  out += paint(MARK_PAD, colors.fg, colors.bg, color);
  for (const part of parts) {
    const own = part.fg ?? colors.fg;
    const fg = colors.selected ? colors.fg : own;
    out += paint(part.text, fg, colors.bg, color);
  }
  return out;
};

const fileRow = (row, width, color, selected) => {
  const note = ` ${row.note}`;
  const room = width - LIST_EDGE * 2 - visibleWidth(note) - STATUS_GAP;
  const path = padTrim(row.path, Math.max(1, room));
  const parts = [
    { text: path },
    { text: note, fg: NOTE_FG[row.tone] ?? THEME.mutedFg },
    { text: MARK_PAD },
  ];
  const colors = { ...rowColors(selected, THEME.ctxFg, false), selected };
  return paintParts(parts, width, color, colors);
};

const doneRow = (row, width, color, selected) => {
  const code = row.status.slice(0, 1);
  const room = width - LIST_EDGE * 2 - 2;
  const parts = [
    { text: `${code} `, fg: STATUS_FG[code] ?? THEME.mutedFg },
    { text: padTrim(row.path, Math.max(1, room)) },
    { text: MARK_PAD },
  ];
  const colors = { ...rowColors(selected, THEME.ctxFg, false), selected };
  return paintParts(parts, width, color, colors);
};

const shownText = (text) =>
  text.replaceAll('\t', TAB_TEXT).replaceAll('\r', '');

const lineRow = (data, noWidth) => (line, width, color, selected) => {
  const number = `${line.no}`.padStart(noWidth);
  const room = width - LIST_EDGE * 2 - noWidth - GUTTER.length;
  const current = line.block === data.block;
  const parts = [
    { text: number, fg: THEME.shaFg },
    { text: GUTTER, fg: THEME.mutedFg },
    { text: padTrim(shownText(line.text), Math.max(1, room)) },
    { text: MARK_PAD },
  ];
  const fg = LINE_FG[line.role] ?? THEME.ctxFg;
  const colors = { ...rowColors(selected, fg, current), selected };
  return paintParts(parts, width, color, colors);
};

const noteLine = (text, width, color) => {
  const line = padTrim(`${MARK_PAD}${text}`, width);
  return paint(line, THEME.mutedFg, THEME.ctxBg, color);
};

const paintNotice = (text, width, color, bodyH) => {
  const blank = paintBodyFill(width, color, 'files');
  const body = new Array(bodyH).fill(blank);
  if (bodyH > 1) body[1] = noteLine(text, width, color);
  else if (bodyH === 1) body[0] = noteLine(text, width, color);
  return paneResult({ body });
};

const PAINT_ROW = {
  files: () => fileRow,
  done: () => doneRow,
  file: (data) => {
    const last = data.rows[data.rows.length - 1];
    return lineRow(data, `${last ? last.no : 0}`.length);
  },
};

const paintBodyConflicts = (view, width, color, bodyH, headerLines) => {
  const data = view.conflicts;
  if (!data || !data.rows.length) {
    const text = data?.step === 'done' ? EMPTY_DONE : EMPTY_TEXT;
    return paintNotice(text, width, color, bodyH);
  }
  const pane = { width, color, bodyH, headerLines };
  pane.offset = view.listScroll;
  pane.scroller = 'list';
  const row = PAINT_ROW[data.step](data);
  const paintRow = (item, selected) => row(item, width, color, selected);
  return paintCursorList(data.rows, data.cursor, pane, paintRow);
};

module.exports = { paintBodyConflicts };
