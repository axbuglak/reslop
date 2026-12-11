'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { reviewView } = require('../helpers.js');
const { unitLines, hunkCounter } = require('../../lib/diff/diff.js');
const render = require('../../lib/render/render.js');
const { stripAnsi, fg, THEME } = require('../../lib/term/ansi.js');

const file = { newPath: 'f.js', oldPath: 'f.js', isBinary: false };

const line = (type, text, blockId = null) => ({
  type,
  text,
  noNl: false,
  blockId,
});

const change = (newStart, from, to, blockId) => ({
  origin: 'unstaged',
  file,
  blockId,
  hunk: {
    oldStart: newStart,
    oldCount: 1,
    newStart,
    newCount: 1,
    header: '',
    lines: [line('del', from, blockId), line('add', to, blockId)],
  },
});

const ROWS = Array.from({ length: 30 }, (_, i) => `row${i + 1}`);

const items = [change(3, 'old3', 'row3', 0), change(20, 'old20', 'row20', 1)];

// A file of 30 lines with two changes: rows 0-29 plus two removed lines
const fileView = (unitLine, extra = {}) => {
  const rows = unitLines(`${ROWS.join('\n')}\n`, items);
  const hunk = hunkCounter(rows, unitLine);
  const view = reviewView(items[0], {
    pane: 'diff',
    unitLines: rows,
    unitLine,
    hunk,
    reviewPath: 'f.js',
    ...extra,
  });
  return { rows, view };
};

const paint = (view, options = {}) =>
  render.renderFrame(view, { width: 80, height: 16, color: true, ...options });

const plain = (frame) => frame.rows.map((row) => stripAnsi(row));

test('the diff view paints the whole file, changed lines marked', () => {
  const { rows, view } = fileView(0);
  assert.equal(rows.length, 32);
  const frame = paint(view);
  const text = plain(frame).join('\n');
  assert.match(text, /row1\b/);
  assert.match(text, /- old3/);
  assert.match(text, /\+ row3/);
  assert.ok(!text.includes('@@'));
  assert.ok(!text.includes('row20'), 'the page ends before the second change');
});

test('the line under the cursor is marked, a changed one tinted', () => {
  const [first, second] = [fileView(0), fileView(2)];
  const onContext = plain(paint(first.view));
  assert.ok(onContext.some((row) => row.includes('▸ row1')));
  const flat = paint(second.view);
  const marks = plain(flat).filter((row) => row.includes('▸'));
  assert.deepEqual(marks, [], 'a changed line keeps its - or + mark');
  const other = paint(fileView(3).view);
  const at = plain(flat).findIndex((row) => row.includes('- old3'));
  assert.ok(at > 0);
  assert.notEqual(flat.rows[at], other.rows[at], 'the cursor tints the row');
  assert.equal(
    flat.rows[at + 1],
    paint(fileView(0).view).rows[at + 1],
    'the rows around it stay as they were',
  );
});

test('the status line counts the hunks of the file', () => {
  const at = (unitLine) => {
    const { view } = fileView(unitLine);
    return plain(paint(view)).at(-2);
  };
  assert.match(at(0), /hunk 1\/2/);
  assert.match(at(2), /hunk 1\/2/);
  assert.match(at(25), /hunk 2\/2/);
});

test('no counter shows when the file has no hunk to count', () => {
  const { view } = fileView(0, { hunk: { at: 0, total: 0 } });
  assert.ok(!plain(paint(view)).at(-2).includes('hunk'));
  const bare = fileView(0, { hunk: undefined }).view;
  assert.ok(!plain(paint(bare)).at(-2).includes('hunk'));
});

test('lineRows holds the row each line starts at and the row past it', () => {
  const { rows, view } = fileView(0);
  const frame = paint(view);
  assert.equal(frame.lineRows.length, rows.length + 1);
  assert.deepEqual(
    frame.lineRows.slice(0, 5),
    [0, 1, 2, 3, 4],
    'one row for each line',
  );
  assert.equal(frame.lineRows.at(-1), rows.length);
});

test('a long line takes more rows and the next line starts below them', () => {
  const long = `${'word '.repeat(30)}end`;
  const rows = unitLines(`short\n${long}\ntail\n`, []);
  const view = reviewView(items[0], {
    pane: 'diff',
    unitLines: rows,
    unitLine: 0,
    reviewPath: 'f.js',
  });
  const frame = paint(view, { width: 40 });
  assert.equal(frame.lineRows[0], 0);
  assert.equal(frame.lineRows[1], 1);
  assert.ok(frame.lineRows[2] - frame.lineRows[1] > 1);
  assert.equal(frame.lineRows[3] - frame.lineRows[2], 1);
});

test('the side layout puts old lines left and new right on one row', () => {
  const { rows, view } = fileView(2, { layout: 'side' });
  const frame = paint(view);
  const text = plain(frame);
  const pair = text.find((row) => row.includes('old3'));
  assert.ok(pair, text.join('\n'));
  assert.ok(pair.indexOf('old3') < pair.indexOf('row3'));
  assert.match(pair, /- old3/);
  assert.match(pair, /\+ row3/);
  assert.equal(frame.lineRows.length, rows.length + 1);
  assert.equal(
    frame.lineRows[2],
    frame.lineRows[3],
    'a removed and an added line share a row',
  );
  assert.equal(frame.lineRows.at(-1), rows.length - 2);
});

test('the side layout marks the cursor line on both sides', () => {
  const { view } = fileView(0, { layout: 'side' });
  const first = plain(paint(view)).find((row) => row.includes('row1'));
  assert.equal(first.split('▸').length - 1, 2);
  const away = fileView(5, { layout: 'side' }).view;
  const rest = plain(paint(away)).filter((row) => row.includes('▸'));
  assert.equal(rest.length, 1);
  assert.match(rest[0], /▸ row5\b/);
});

test('a layout other than side paints the one column', () => {
  for (const layout of ['unified', 'mixed']) {
    const { view } = fileView(0, { layout });
    const text = plain(paint(view)).join('\n');
    assert.match(text, /- old3/, layout);
    assert.ok(!/old3.*row3/.test(text), layout);
  }
});

test('line numbers follow the file, the removed lines have none', () => {
  const { view } = fileView(0, { lineNumbers: true });
  const text = plain(paint(view));
  assert.ok(text.some((row) => / 4 {3}row4\b/.test(row)));
  const removed = text.find((row) => row.includes('- old3'));
  assert.ok(!/\d/.test(removed.split('- old3')[0]));
  const added = text.find((row) => row.includes('+ row3'));
  assert.match(added, / 3 \+ row3/);
});

test('a block being edited is not painted as rows of the file', () => {
  const { rows, view } = fileView(0);
  const codeOverlay = {
    text: 'row3',
    keepEmpty: true,
    cursor: 1,
    scrollCol: 0,
  };
  const frame = paint({ ...view, mode: 'compose', codeOverlay });
  assert.equal(frame.lineRows, null);
  const text = plain(frame).join('\n');
  assert.ok(!text.includes('row1\n'), text);
  assert.equal(rows.length, 32);
});

test('rows of a file being edited stay the rows of the file', () => {
  const { rows, view } = fileView(0);
  const edited = rows.map((row, at) => ({
    ...row,
    editStart: at,
    editEnd: at,
  }));
  const codeOverlay = { text: 'x', keepEmpty: true, cursor: 0, scrollCol: 0 };
  const frame = paint({
    ...view,
    unitLines: edited,
    mode: 'compose',
    codeOverlay,
  });
  assert.match(plain(frame).join('\n'), /row1\b/);
});

test('the messages at the ends of the hunks and files are not errors', () => {
  for (const status of ['first hunk', 'last hunk', 'first file', 'last file']) {
    const { view } = fileView(0, { status });
    const row = paint(view).rows.at(-2);
    assert.ok(stripAnsi(row).includes(status), status);
    assert.ok(!row.includes(fg(THEME.errorFg)), status);
  }
});
