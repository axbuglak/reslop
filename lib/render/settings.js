'use strict';

const ansi = require('../term/ansi.js');
const { THEME, paint, visibleWidth, trimVisible } = ansi;
const primitives = require('./primitives.js');
const { MARK_PAD, LIST_EDGE, paintCursorList } = primitives;
const { paintNameEdit } = require('./field.js');

const GROUP_W = 10;
const LABEL_W = 30;
const SOURCE_W = 8;
const GAP = ' ';

const shown = (row) => {
  if (row.type === 'bool') return row.value ? 'on' : 'off';
  if (row.type === 'text') return row.value === '' ? '-' : `${row.value}`;
  return `${row.value}`;
};

const cell = (text, width) => {
  const clipped = trimVisible(`${text ?? ''}`, width);
  return clipped + ' '.repeat(Math.max(0, width - visibleWidth(clipped)));
};

const paintSettingRow = (row, width, color, selected) => {
  const bg = selected ? THEME.buttonBg : THEME.ctxBg;
  const fg = selected ? THEME.chromeFg : THEME.mutedFg;
  const inner = Math.max(1, width - LIST_EDGE * 2);
  const valueW = Math.max(1, inner - GROUP_W - LABEL_W - SOURCE_W - 3);
  const group = cell(row.first ? row.group : '', GROUP_W);
  const label = cell(row.label, LABEL_W);
  const value = cell(shown(row), valueW);
  const source = cell(row.source, SOURCE_W);
  const line = [group, label, value, source].join(GAP);
  if (!color) return `${MARK_PAD}${line}${MARK_PAD}`;
  const lead = paint(MARK_PAD + group + GAP, THEME.headerFg, bg, color);
  const name = paint(label + GAP, fg, bg, color);
  const val = paint(value + GAP, THEME.buttonHotFg, bg, color, true);
  const from = row.source === 'default' ? THEME.mutedFg : THEME.chromeFg;
  const tail = paint(source + MARK_PAD, from, bg, color);
  return lead + name + val + tail;
};

const paintBodySettings = (view, width, color, bodyH, headerLines) => {
  const data = view.settings;
  const rows = data ? data.rows : [];
  const cursor = data ? data.cursor : 0;
  const pane = { width, color, bodyH, headerLines };
  pane.offset = view.listScroll;
  pane.scroller = 'list';
  const paintRow = (row, selected) =>
    paintSettingRow(row, width, color, selected);
  const editing = view.compose && view.compose.kind === 'setting';
  let extra = null;
  if (editing) {
    const painted = paintNameEdit(view.compose, width, color, {
      clearLine: false,
    });
    extra = { ...painted, at: 'replace', index: cursor };
  }
  return paintCursorList(rows, cursor, pane, paintRow, extra);
};

module.exports = { paintBodySettings, paintSettingRow };
