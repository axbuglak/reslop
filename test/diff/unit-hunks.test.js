'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const diff = require('../../lib/diff/diff.js');
const { unitLines, lineHunks, hunkAround, hunkStep, hunkCounter } = diff;

const file = { newPath: 'a.js', oldPath: 'a.js' };

const line = (type, text, blockId = null) => ({
  type,
  text,
  noNl: false,
  blockId,
});

const hunkItem = (newStart, lines, blockId = 0) => ({
  origin: 'unstaged',
  file,
  blockId,
  hunk: {
    oldStart: newStart,
    oldCount: lines.filter((entry) => entry.type !== 'add').length,
    newStart,
    newCount: lines.filter((entry) => entry.type !== 'del').length,
    header: '',
    lines,
  },
});

const replaced = (newStart, from, to, blockId = 0) =>
  hunkItem(
    newStart,
    [line('del', from, blockId), line('add', to, blockId)],
    blockId,
  );

const rowsText = (rows) => rows.map((row) => `${row.type}:${row.text}`);

// Rows 0-9, changes at 2, 5-6 and 9
const THREE = [
  replaced(3, 'c', 'C'),
  hunkItem(6, [line('add', 'F', 1), line('add', 'G', 1)], 1),
  replaced(10, 'j', 'J', 2),
];

const textOfThree = () => {
  const rows = 'abCdeFGhiJ'.split('');
  return `${rows.join('\n')}\n`;
};

test('lineHunks lists the changes of the rows in the order shown', () => {
  const rows = unitLines(textOfThree(), THREE);
  const hunks = lineHunks(rows);
  assert.equal(hunks.length, 3);
  assert.deepEqual(
    hunks.map((hunk) => hunk.item),
    THREE,
  );
  assert.deepEqual(
    hunks.map(({ start, end }) => [start, end]),
    [
      [2, 3],
      [6, 7],
      [10, 11],
    ],
  );
  assert.deepEqual(lineHunks([]), []);
  assert.deepEqual(lineHunks(unitLines('x\ny\n', [])), []);
});

test('hunkAround is the hunk under the line, else the nearest one', () => {
  const hunks = lineHunks(unitLines(textOfThree(), THREE));
  assert.equal(hunkAround(hunks, 2), 0);
  assert.equal(hunkAround(hunks, 3), 0);
  assert.equal(hunkAround(hunks, 7), 1);
  assert.equal(hunkAround(hunks, 11), 2);
  assert.equal(hunkAround(hunks, 0), 0);
  assert.equal(hunkAround(hunks, 20), 2);
  assert.equal(hunkAround(hunks, 4), 0);
  assert.equal(hunkAround(hunks, 5), 1);
  assert.equal(hunkAround(hunks, 8), 1);
  assert.equal(hunkAround(hunks, 9), 2);
  assert.equal(hunkAround([], 4), -1);
});

test('hunkStep goes to the neighbour and stops past the ends', () => {
  const hunks = lineHunks(unitLines(textOfThree(), THREE));
  assert.equal(hunkStep(hunks, 2, 1), 1);
  assert.equal(hunkStep(hunks, 3, 1), 1);
  assert.equal(hunkStep(hunks, 6, 1), 2);
  assert.equal(hunkStep(hunks, 12, 1), -1);
  assert.equal(hunkStep(hunks, 2, -1), -1);
  assert.equal(hunkStep(hunks, 7, -1), 0);
  assert.equal(hunkStep(hunks, 11, -1), 1);
});

test('hunkStep from between hunks takes the one on that side', () => {
  const hunks = lineHunks(unitLines(textOfThree(), THREE));
  assert.equal(hunkStep(hunks, 4, 1), 1);
  assert.equal(hunkStep(hunks, 4, -1), 0);
  assert.equal(hunkStep(hunks, 9, 1), 2);
  assert.equal(hunkStep(hunks, 9, -1), 1);
  assert.equal(hunkStep(hunks, 0, -1), -1);
  assert.equal(hunkStep(hunks, 0, 1), 0);
  assert.equal(hunkStep(hunks, 20, 1), -1);
  assert.equal(hunkStep(hunks, 20, -1), 2);
  assert.equal(hunkStep([], 3, 1), -1);
});

test('hunkCounter gives the hunk of the line and how many there are', () => {
  const rows = unitLines(textOfThree(), THREE);
  assert.deepEqual(hunkCounter(rows, 0), { at: 1, total: 3 });
  assert.deepEqual(hunkCounter(rows, 3), { at: 1, total: 3 });
  assert.deepEqual(hunkCounter(rows, 7), { at: 2, total: 3 });
  assert.deepEqual(hunkCounter(rows, 100), { at: 3, total: 3 });
  assert.deepEqual(hunkCounter([], 0), { at: 0, total: 0 });
  assert.deepEqual(hunkCounter(unitLines('x\n', []), 0), { at: 0, total: 0 });
});

test('staged and unstaged changes of one file are separate hunks', () => {
  const staged = { ...replaced(2, 'b', 'B'), origin: 'staged' };
  const open = replaced(4, 'd', 'D', 1);
  const rows = unitLines('a\nB\nc\nD\n', [staged, open]);
  const hunks = lineHunks(rows);
  assert.deepEqual(
    hunks.map((hunk) => hunk.item.origin),
    ['staged', 'unstaged'],
  );
  assert.deepEqual(hunkCounter(rows, 4), { at: 2, total: 2 });
});

test('unitLines rebuilds the rows from the hunks when no file is read', () => {
  const lines = [
    line('ctx', 'keep'),
    line('del', 'old', 0),
    line('add', 'new', 0),
    line('ctx', 'tail'),
  ];
  const item = hunkItem(1, lines);
  const rows = unitLines('', [item]);
  assert.deepEqual(rowsText(rows), [
    'ctx:keep',
    'del:old',
    'add:new',
    'ctx:tail',
  ]);
  assert.deepEqual(
    rows.filter((row) => row.type !== 'del').map((row) => row.newNo),
    [1, 2, 3],
  );
  assert.deepEqual(hunkCounter(rows, 0), { at: 1, total: 1 });
  assert.equal(lineHunks(rows)[0].item, item);
});

test('hunk rows of a file that is not at hand follow each other', () => {
  const first = hunkItem(3, [
    line('ctx', 'one'),
    line('del', 'a', 0),
    line('add', 'A', 0),
  ]);
  const second = hunkItem(
    9,
    [line('del', 'b', 1), line('add', 'B', 1), line('ctx', 'two')],
    1,
  );
  const rows = unitLines('', [first, second]);
  assert.deepEqual(rowsText(rows), [
    'ctx:one',
    'del:a',
    'add:A',
    'del:b',
    'add:B',
    'ctx:two',
  ]);
  assert.deepEqual(
    lineHunks(rows).map((hunk) => hunk.item),
    [first, second],
  );
  assert.deepEqual(hunkCounter(rows, 4), { at: 2, total: 2 });
});

test('the hunk rows of a deleted file are the lines taken out', () => {
  const gone = hunkItem(0, [line('del', 'x', 0), line('del', 'y', 0)]);
  gone.hunk.newStart = 0;
  const rows = unitLines('', [gone]);
  assert.deepEqual(rowsText(rows), ['del:x', 'del:y']);
  assert.deepEqual(hunkCounter(rows, 1), { at: 1, total: 1 });
});
