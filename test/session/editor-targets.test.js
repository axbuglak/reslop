'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parseDiff, itemsFromFiles } = require('../../lib/diff/diff.js');
const targets = require('../../lib/session/editor-targets.js');
const { makeRepo } = require('../helpers.js');
const { blockStart, blockStartIn, inWorktree } = targets;
const { hunkSides, makeTemp, blockSides } = targets;

const line = (type, text, blockId = 0) => ({ type, text, blockId });

const item = (lines, newStart = 10) => ({
  origin: 'unstaged',
  file: { oldPath: 'src/a b.js', newPath: 'src/a b.js' },
  hunk: { oldStart: 10, oldCount: 3, newStart, newCount: 3, lines },
  blockId: 1,
});

const sample = () =>
  item([
    line('ctx', 'keep'),
    line('del', 'old', 1),
    line('add', 'new', 1),
    line('ctx', 'tail'),
  ]);

test('a block starts at its first changed line of the new file', () => {
  assert.equal(blockStart(sample()), 11);
});

test('a block with only removed lines starts where they were', () => {
  const only = item([line('ctx', 'a'), line('del', 'b', 1), line('ctx', 'c')]);
  assert.equal(blockStart(only), 11);
});

test('a hunk gives its old and its new side, without notes', () => {
  const notes = [line('note', 'a note'), line('noteSep', '')];
  const both = item([...sample().hunk.lines, ...notes]);
  const { oldText, newText } = hunkSides(both);
  assert.equal(oldText, 'keep\nold\ntail\n');
  assert.equal(newText, 'keep\nnew\ntail\n');
});

test('a new file has an empty old side', () => {
  const added = item([line('add', 'x', 1), line('add', 'y', 1)], 1);
  const { oldText, newText } = hunkSides(added);
  assert.equal(oldText, '');
  assert.equal(newText, 'x\ny\n');
});

test('makeTemp keeps the file names and remove deletes the folder', () => {
  const temp = makeTemp({ 'a/b.js': 'one\n', 'c.md': 'two\n' });
  const first = temp.paths['a/b.js'];
  assert.equal(path.basename(first), 'b.js');
  assert.equal(fs.readFileSync(first, 'utf8'), 'one\n');
  assert.equal(fs.readFileSync(temp.paths['c.md'], 'utf8'), 'two\n');
  assert.ok(path.basename(temp.dir).startsWith('reslop-'));
  temp.remove();
  assert.equal(fs.existsSync(temp.dir), false);
  temp.remove();
});

test('makeTemp removes its folder when a file cannot be written', () => {
  const made = [];
  const original = fs.mkdtempSync;
  fs.mkdtempSync = (...args) => {
    const dir = original(...args);
    made.push(dir);
    return dir;
  };
  try {
    assert.throws(() => makeTemp({ 'a\0b.js': 'x' }));
  } finally {
    fs.mkdtempSync = original;
  }
  assert.equal(made.length, 1);
  assert.equal(fs.existsSync(made[0]), false);
});

test('the sides of a block sit in two folders under the real name', () => {
  const sides = blockSides(sample());
  try {
    assert.equal(path.basename(sides.oldFile), 'a b.js');
    assert.equal(path.basename(sides.newFile), 'a b.js');
    assert.notEqual(path.dirname(sides.oldFile), path.dirname(sides.newFile));
    assert.equal(fs.readFileSync(sides.oldFile, 'utf8'), 'keep\nold\ntail\n');
    assert.equal(fs.readFileSync(sides.newFile, 'utf8'), 'keep\nnew\ntail\n');
  } finally {
    sides.remove();
  }
  assert.equal(fs.existsSync(sides.oldFile), false);
});

// The items of a real `git diff`: `before` is committed, `after` is on disk;
// no `before` is a new file, no `after` a file that is deleted
const numbered = (count) =>
  Array.from({ length: count }, (_, index) => `L${index + 1}`);

const textOf = (lines) => `${lines.join('\n')}\n`;

const edited = (edit, count = 20) => {
  const lines = numbered(count);
  edit(lines);
  return lines;
};

const diffItems = (before, after) => {
  const repo = makeRepo();
  try {
    repo.write('base.txt', 'base\n');
    if (before) repo.write('f.txt', textOf(before));
    repo.git(['add', '.']);
    repo.git(['commit', '-m', 'base']);
    if (after) repo.write('f.txt', textOf(after));
    else fs.rmSync(path.join(repo.dir, 'f.txt'));
    if (!before) repo.git(['add', '-N', 'f.txt']);
    return itemsFromFiles(parseDiff(repo.git(['diff', '-U3'])), 'unstaged');
  } finally {
    repo.cleanup();
  }
};

// The line of the block in the file, and in the hunk that is opened alone:
// both must name the same text
const linesOf = (item) => ({
  inFile: blockStart(item),
  inHunk: blockStartIn(item),
  hunkText: hunkSides(item).newText.split('\n'),
});

test('a block with leading and trailing context starts at its line', () => {
  const after = edited((lines) => lines.splice(9, 1, 'X10'));
  const [one] = diffItems(numbered(20), after);
  const got = linesOf(one);
  assert.equal(got.inFile, 10);
  assert.equal(after[got.inFile - 1], 'X10');
  assert.equal(got.inHunk, 4);
  assert.equal(got.hunkText[got.inHunk - 1], 'X10');
});

test('a block at the top of a file has less context before it', () => {
  const after = edited((lines) => lines.splice(1, 1, 'X2'));
  const [one] = diffItems(numbered(20), after);
  const got = linesOf(one);
  assert.equal(got.inFile, 2);
  assert.equal(got.inHunk, 2);
  assert.equal(got.hunkText[1], 'X2');
});

test('an added block starts at its first added line', () => {
  const after = edited((lines) => lines.splice(10, 0, 'N1', 'N2'));
  const [one] = diffItems(numbered(20), after);
  const got = linesOf(one);
  assert.equal(after[got.inFile - 1], 'N1');
  assert.equal(got.hunkText[got.inHunk - 1], 'N1');
});

test('a deletion in the middle of a hunk starts at the next line', () => {
  const after = edited((lines) => {
    lines.splice(12, 1);
    lines.splice(9, 1, 'X10');
  });
  const items = diffItems(numbered(20), after);
  assert.equal(items.length, 2);
  assert.equal(items[0].hunk, items[1].hunk);
  const [replaced, deleted] = items.map(linesOf);
  assert.equal(replaced.inFile, 10);
  assert.equal(deleted.inFile, 13);
  assert.equal(after[deleted.inFile - 1], 'L14');
  assert.equal(deleted.hunkText[deleted.inHunk - 1], 'L14');
});

test('a deletion that is the first line starts at line 1', () => {
  const after = edited((lines) => lines.shift());
  const [one] = diffItems(numbered(20), after);
  const got = linesOf(one);
  assert.equal(got.inFile, 1);
  assert.equal(got.inHunk, 1);
  assert.equal(got.hunkText[0], 'L2');
});

test('a deletion at the end of the file stays on the last line', () => {
  const after = edited((lines) => lines.pop());
  const [one] = diffItems(numbered(20), after);
  const got = linesOf(one);
  assert.equal(got.inFile, 20);
  assert.equal(got.inHunk, 3);
  assert.equal(got.hunkText[got.inHunk - 1], 'L19');
});

test('a block of a second hunk counts from that hunk', () => {
  const after = edited((lines) => {
    lines.splice(24, 1, 'Y25');
    lines.splice(1, 1, 'X2');
  }, 30);
  const items = diffItems(numbered(30), after);
  assert.equal(items.length, 2);
  const got = linesOf(items[1]);
  assert.equal(got.inFile, 25);
  assert.equal(after[got.inFile - 1], 'Y25');
  assert.equal(got.inHunk, 4);
  assert.equal(got.hunkText[got.inHunk - 1], 'Y25');
});

test('a new file and a deleted file both start at line 1', () => {
  const [added] = diffItems(null, numbered(5));
  assert.equal(added.file.isNew, true);
  assert.equal(blockStart(added), 1);
  assert.equal(blockStartIn(added), 1);
  const [gone] = diffItems(numbered(5), null);
  assert.equal(gone.file.isDeleted, true);
  assert.equal(gone.hunk.newStart, 0);
  assert.equal(blockStart(gone), 1);
  assert.equal(blockStartIn(gone), 1);
});

test('only an unstaged change of a file that exists is in the worktree', () => {
  const [one] = diffItems(
    numbered(5),
    edited((l) => l.pop(), 5),
  );
  assert.equal(inWorktree(one), true);
  assert.equal(inWorktree({ ...one, origin: 'staged' }), false);
  const [gone] = diffItems(numbered(5), null);
  assert.equal(inWorktree(gone), false);
});
