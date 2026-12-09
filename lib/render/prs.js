'use strict';

const ansi = require('../term/ansi.js');
const { THEME, paint, visibleWidth, trimVisible, seq, EL } = ansi;
const { ago } = require('../common/format.js');
const primitives = require('./primitives.js');
const { MARK_PAD, LIST_EDGE, paintCursorList, paintBodyFill } = primitives;
const { measureColumns, padColumns, joinColumns, paintColumns } = primitives;
const { paneResult, padTrim } = primitives;

const AUTHOR_MAX = 16;
const BRANCHES_MAX = 30;
const TITLE_MIN = 12;
const COLUMN_GAP = 3;
const NUMBER_GAP = '  ';

const COL_ALIGN = {
  author: 'end',
  branches: 'end',
  state: 'end',
  date: 'start',
  conflict: 'end',
};

// Narrow screens give up the columns in this order, the title keeps its room
const DROP_ORDER = ['branches', 'author', 'date', 'state'];

const STATE_FG = {
  open: THEME.addLineFg,
  draft: THEME.mutedFg,
  merged: THEME.buttonHotFg,
  closed: THEME.delLineFg,
};

const CONFLICT_TEXT = {
  conflicts: 'conflicts',
  clean: 'clean',
  unknown: 'unknown',
};

const CONFLICT_FG = {
  conflicts: THEME.delLineFg,
  clean: THEME.addLineFg,
  unknown: THEME.mutedFg,
};

const stateText = (row) => {
  if (row.state === 'open' && row.draft) return 'draft';
  return row.state;
};

// A pull request that is not open has no conflict to show
const conflictText = (row) => {
  if (row.state !== 'open') return '';
  return CONFLICT_TEXT[row.conflict] ?? CONFLICT_TEXT.unknown;
};

const branchText = (row) => {
  const owner = row.fork ? `${row.headRepo.split('/')[0]}:` : '';
  const text = `${owner}${row.head} → ${row.base}`;
  return trimVisible(text, BRANCHES_MAX);
};

const rowFields = (row, now) => ({
  author: trimVisible(row.author, AUTHOR_MAX),
  branches: branchText(row),
  state: stateText(row),
  date: ago(row.updated, now),
  conflict: conflictText(row),
});

const rowTones = (row) => ({
  author: THEME.mutedFg,
  branches: THEME.headerFg,
  state: STATE_FG[stateText(row)] ?? THEME.mutedFg,
  date: THEME.mutedFg,
  conflict: CONFLICT_FG[row.conflict] ?? THEME.mutedFg,
});

const dropToFit = (cols, room) => {
  const wide = () =>
    Object.keys(cols).reduce(
      (sum, key) => sum + (cols[key] ? cols[key] + COLUMN_GAP : 0),
      0,
    );
  for (const key of DROP_ORDER) {
    if (wide() <= room) break;
    cols[key] = 0;
  }
};

const layoutOf = (rows, now, width) => {
  const cols = measureColumns(rows, (row) => rowFields(row, now), COL_ALIGN);
  let numberW = 0;
  for (const row of rows) {
    numberW = Math.max(numberW, `#${row.number}`.length);
  }
  const fixed = LIST_EDGE * 2 + numberW + NUMBER_GAP.length + TITLE_MIN;
  dropToFit(cols, width - fixed);
  return { cols, numberW, now };
};

const paintPrRow = (row, layout, width, color, selected) => {
  const { cols, numberW, now } = layout;
  const parts = padColumns(rowFields(row, now), cols, COL_ALIGN);
  const suffix = joinColumns(parts, cols);
  const number = `#${row.number}`.padStart(numberW) + NUMBER_GAP;
  const rest = Math.max(1, width - LIST_EDGE * 2 - visibleWidth(suffix));
  const titleW = Math.max(1, rest - visibleWidth(number));
  const title = padTrim(row.title, titleW);
  if (!color) return `${MARK_PAD}${number}${title}${suffix}${MARK_PAD}`;
  const fg = selected ? THEME.chromeFg : THEME.ctxFg;
  const bg = selected ? THEME.buttonBg : THEME.ctxBg;
  let out = `${seq(fg, bg)}${EL}`;
  out += paint(MARK_PAD, fg, bg, color);
  out += paint(number, THEME.shaFg, bg, color);
  out += paint(title, fg, bg, color);
  out += paintColumns(parts, cols, fg, bg, color, rowTones(row));
  return out + paint(MARK_PAD, fg, bg, color);
};

const noteRow = (text, width, color) => {
  const line = padTrim(`${MARK_PAD}${text}`, width);
  return paint(line, THEME.mutedFg, THEME.ctxBg, color);
};

// One line of text on a blank page, for what is not a list
const paintNotice = (text, width, color, bodyH) => {
  const blank = paintBodyFill(width, color, 'files');
  const body = new Array(bodyH).fill(blank);
  if (bodyH > 1) body[1] = noteRow(text, width, color);
  else if (bodyH === 1) body[0] = noteRow(text, width, color);
  return paneResult({ body });
};

const emptyText = (data) => {
  if (data.loading) return 'loading…';
  if (data.message) return data.message;
  if (!data.loaded) return 'loading…';
  return `no ${data.filter === 'all' ? '' : `${data.filter} `}pull requests`;
};

const moreText = (data) =>
  `more pull requests exist than are listed (${data.rows.length} shown)`;

const paintBodyPrs = (view, width, color, bodyH, headerLines) => {
  const data = view.prs;
  if (!data) return paintNotice('', width, color, bodyH);
  if (!data.rows.length) {
    return paintNotice(emptyText(data), width, color, bodyH);
  }
  const showMore = data.more && bodyH > 4;
  const room = showMore ? bodyH - 1 : bodyH;
  const layout = layoutOf(data.rows, data.now, width);
  const pane = { width, color, bodyH: room, headerLines };
  pane.offset = view.listScroll;
  pane.scroller = 'list';
  const paintRow = (row, selected) =>
    paintPrRow(row, layout, width, color, selected);
  const list = paintCursorList(data.rows, data.cursor, pane, paintRow);
  if (!showMore) return list;
  const body = [...list.body, noteRow(moreText(data), width, color)];
  return { ...list, body };
};

module.exports = { paintBodyPrs, paintPrRow, layoutOf };
