'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { paintBodyConflicts } = require('../../lib/render/conflicts.js');
const { conflictLines } = require('../../lib/diff/conflicts.js');
const {
  stripAnsi,
  visibleWidth,
  THEME,
  fg,
} = require('../../lib/term/ansi.js');

const view = (data, listScroll = 0) => ({
  conflicts: { cursor: 0, block: 0, blocks: 1, number: 7, ...data },
  listScroll,
});

const body = (data, options = {}) => {
  const { width = 60, height = 8, color = false } = options;
  return paintBodyConflicts(view(data), width, color, height, 1).body;
};

// The rows with a text; the body has a blank line above its list
const plain = (data, options) =>
  body(data, options)
    .map((line) => stripAnsi(line))
    .filter((line) => line.trim());

const FILES = [
  { path: 'a.txt', note: '2 left', tone: 'left' },
  { path: 'b.txt', note: 'resolved', tone: 'done' },
  { path: 'img.bin', note: 'binary: take a side', tone: 'info' },
];

const SOURCE = 'one\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> base\nend\n';

test('a file row shows its path and what is left of it', () => {
  const lines = plain({ step: 'files', rows: FILES });
  assert.match(lines[0], /a\.txt\s+2 left/);
  assert.match(lines[1], /b\.txt\s+resolved/);
  assert.match(lines[2], /img\.bin\s+binary: take a side/);
});

test('every row of the files fills the width', () => {
  for (const line of plain({ step: 'files', rows: FILES }, { width: 40 })) {
    assert.equal(visibleWidth(line), 40);
  }
});

test('a long path is cut so that its note stays', () => {
  const rows = [{ path: `${'dir/'.repeat(20)}file.txt`, note: '1 left' }];
  const [first] = plain({ step: 'files', rows }, { width: 40 });
  assert.equal(visibleWidth(first), 40);
  assert.match(first, /1 left/);
});

test('the notes are coloured by their tone', () => {
  const data = { step: 'files', rows: FILES, cursor: 1 };
  const lines = body(data, { color: true }).slice(1);
  assert.ok(lines[0].includes(fg(THEME.delLineFg)));
  assert.ok(lines[2].includes(fg(THEME.mutedFg)));
  const first = body({ ...data, cursor: 0 }, { color: true }).slice(1);
  assert.ok(first[1].includes(fg(THEME.addLineFg)));
});

test('the lines of a file carry their number and a gutter', () => {
  const shown = conflictLines(SOURCE);
  const lines = plain({ step: 'file', rows: shown.lines, block: 0 });
  assert.match(lines[0], /^\s+1 │ one/);
  assert.match(lines[1], /2 │ <<<<<<< HEAD/);
  assert.match(lines[2], /3 │ mine/);
  assert.match(lines[4], /5 │ theirs/);
});

test('the two sides have their own colours', () => {
  const shown = conflictLines(SOURCE);
  const data = { step: 'file', rows: shown.lines, cursor: 0 };
  const lines = body(data, { color: true }).slice(1);
  assert.ok(lines[2].includes(fg(THEME.addLineFg)));
  assert.ok(lines[4].includes(fg(THEME.buttonHotFg)));
});

test('a tab shows as spaces and a carriage return not at all', () => {
  const rows = [{ no: 1, text: 'a\tb\r', role: 'text', block: -1 }];
  const [first] = plain({ step: 'file', rows });
  assert.match(first, /1 │ a {4}b\s*$/);
  assert.doesNotMatch(first, /\r|\t/);
});

test('the file view lists the lines of a long file from its offset', () => {
  const rows = Array.from({ length: 30 }, (_, at) => ({
    no: at + 1,
    text: `line ${at + 1}`,
    role: 'text',
    block: -1,
  }));
  const shown = paintBodyConflicts(
    { conflicts: { step: 'file', rows, cursor: 20, block: 0 }, listScroll: 0 },
    60,
    false,
    6,
    1,
  ).body.map((line) => stripAnsi(line));
  assert.ok(shown.some((line) => line.includes('line 21')));
  assert.ok(!shown.some((line) => line.includes('line 1 ')));
});

test('the finished step lists what the merge changes', () => {
  const rows = [
    { status: 'M', path: 'a.txt' },
    { status: 'D', path: 'gone.txt' },
  ];
  const lines = plain({ step: 'done', rows });
  assert.match(lines[0], /M a\.txt/);
  assert.match(lines[1], /D gone\.txt/);
});

test('a merge that changes no file says so', () => {
  const lines = plain({ step: 'done', rows: [] });
  assert.ok(lines.some((line) => line.includes('the merge changes no file')));
});

test('with no merge the screen says so and fills the body', () => {
  const empty = { step: 'files', rows: [] };
  assert.equal(body(empty, { height: 5 }).length, 5);
  const lines = plain(empty, { height: 5 });
  assert.ok(lines.some((line) => line.includes('no merge in progress')));
  const none = paintBodyConflicts({ conflicts: null }, 60, false, 5, 1);
  assert.equal(none.body.length, 5);
});
