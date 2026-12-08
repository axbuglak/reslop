'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const targets = require('../../lib/session/editor-targets.js');
const { blockStart, hunkSides, makeTemp, blockSides } = targets;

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
