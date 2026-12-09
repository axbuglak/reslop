'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const conflicts = require('../../lib/diff/conflicts.js');
const { parseConflicts, formatParts, conflictBlocks } = conflicts;
const { countConflicts, hasConflicts, resolveBlock, resolveAll } = conflicts;
const { conflictLines } = conflicts;

const PLAIN = [
  'top',
  '<<<<<<< HEAD',
  'pr one',
  '=======',
  'base one',
  '>>>>>>> refs/reslop/base/1',
  'middle',
  '<<<<<<< HEAD',
  'pr two',
  '=======',
  'base two',
  '>>>>>>> refs/reslop/base/1',
  'bottom',
  '',
].join('\n');

const DIFF3 = [
  'top',
  '<<<<<<< HEAD',
  'pr',
  '||||||| merged common ancestors',
  'old',
  '=======',
  'base',
  '>>>>>>> other',
  'bottom',
  '',
].join('\n');

test('a text without markers has no block and is kept', () => {
  const text = 'a\nb\n';
  assert.equal(countConflicts(text), 0);
  assert.equal(hasConflicts(text), false);
  assert.equal(formatParts(parseConflicts(text)), text);
});

test('an empty text has no block', () => {
  assert.deepEqual(parseConflicts(''), []);
  assert.equal(countConflicts(''), 0);
});

test('every block is listed with its line and its two sides', () => {
  const blocks = conflictBlocks(PLAIN);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].line, 2);
  assert.equal(blocks[0].pr, 'pr one\n');
  assert.equal(blocks[0].base, 'base one\n');
  assert.equal(blocks[0].ancestor, null);
  assert.equal(blocks[1].line, 8);
  assert.equal(blocks[1].index, 1);
});

test('a diff3 block keeps the common ancestor', () => {
  const [block] = conflictBlocks(DIFF3);
  assert.equal(block.pr, 'pr\n');
  assert.equal(block.base, 'base\n');
  assert.equal(block.ancestor, 'old\n');
});

test('parsing and joining gives the same bytes back', () => {
  const cases = [
    PLAIN,
    DIFF3,
    PLAIN.replaceAll('\n', '\r\n'),
    PLAIN.trimEnd(),
    '<<<<<<< x\na\n=======\nb\n>>>>>>> y',
    'no end\n<<<<<<< x\na\n=======\nb\n',
  ];
  for (const text of cases) {
    assert.equal(formatParts(parseConflicts(text)), text);
  }
});

test('the PR side keeps the lines of the head', () => {
  const out = resolveBlock(PLAIN, 0, 'pr');
  assert.match(out, /top\npr one\nmiddle\n<<<<<<< HEAD/);
});

test('the base side keeps the lines of the base branch', () => {
  const out = resolveBlock(PLAIN, 1, 'base');
  assert.match(out, /middle\nbase two\nbottom\n/);
  assert.match(out, /<<<<<<< HEAD\npr one/);
});

test('both with the PR first and with the base first', () => {
  const first = resolveAll(PLAIN, 'prThenBase');
  assert.match(first, /top\npr one\nbase one\nmiddle\npr two\nbase two\n/);
  const second = resolveAll(PLAIN, 'baseThenPr');
  assert.match(second, /top\nbase one\npr one\nmiddle\nbase two\npr two\n/);
});

test('resolving every block leaves no marker', () => {
  const out = resolveAll(PLAIN, 'pr');
  assert.equal(hasConflicts(out), false);
  assert.equal(out, 'top\npr one\nmiddle\npr two\nbottom\n');
});

test('resolving one block moves the later ones up', () => {
  const out = resolveBlock(PLAIN, 0, 'base');
  assert.equal(countConflicts(out), 1);
  assert.equal(conflictBlocks(out)[0].index, 0);
});

test('a diff3 block resolves without the ancestor', () => {
  assert.equal(resolveAll(DIFF3, 'pr'), 'top\npr\nbottom\n');
  assert.equal(resolveAll(DIFF3, 'base'), 'top\nbase\nbottom\n');
  assert.equal(resolveAll(DIFF3, 'prThenBase'), 'top\npr\nbase\nbottom\n');
});

test('lines outside the blocks are not changed', () => {
  const text = PLAIN.replaceAll('\n', '\r\n');
  const out = resolveAll(text, 'pr');
  assert.equal(out, 'top\r\npr one\r\nmiddle\r\npr two\r\nbottom\r\n');
});

test('a CRLF file keeps its line endings in both sides', () => {
  const text = PLAIN.replaceAll('\n', '\r\n');
  const out = resolveAll(text, 'prThenBase');
  assert.ok(!out.replaceAll('\r\n', '').includes('\n'));
});

test('a file with a mix of endings keeps each one', () => {
  const text = 'a\r\n<<<<<<< x\nb\n=======\nc\n>>>>>>> y\nd';
  assert.equal(resolveAll(text, 'base'), 'a\r\nc\nd');
});

test('a close marker at the end of the file without a newline', () => {
  const text = '<<<<<<< x\na\n=======\nb\n>>>>>>> y';
  assert.equal(countConflicts(text), 1);
  assert.equal(resolveAll(text, 'pr'), 'a\n');
  assert.equal(resolveAll(text, 'base'), 'b\n');
});

test('a line of equals inside a side does not end the block early', () => {
  const text = '<<<<<<< x\na\n=======\nb\n========\nc\n=======\nd\n>>>>>>> y\n';
  const [block] = conflictBlocks(text);
  assert.equal(block.pr, 'a\n');
  assert.equal(block.base, 'b\n========\nc\n=======\nd\n');
});

test('a longer marker is read only with its own width', () => {
  const text = [
    '<<<<<<<<< x',
    '<<<<<<< inner',
    'a',
    '=========',
    'b',
    '>>>>>>>>> y',
    '',
  ].join('\n');
  const blocks = conflictBlocks(text);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].pr, '<<<<<<< inner\na\n');
});

test('a marker that never closes stays text', () => {
  const text = 'a\n<<<<<<< x\nb\n=======\nc\n';
  assert.equal(countConflicts(text), 0);
  assert.equal(resolveAll(text, 'pr'), text);
});

test('markers that are not at the start of a line are text', () => {
  const text = 'x <<<<<<< a\n  =======\n>>>>>>> b\n';
  assert.equal(countConflicts(text), 0);
});

test('a block with an empty side resolves to nothing for that side', () => {
  const text = '<<<<<<< x\n=======\nb\n>>>>>>> y\n';
  assert.equal(resolveAll(text, 'pr'), '');
  assert.equal(resolveAll(text, 'base'), 'b\n');
});

test('an unknown choice is refused', () => {
  assert.throws(() => resolveAll(PLAIN, 'ours'), /unknown choice/);
  assert.throws(() => resolveBlock(PLAIN, 0, 'x'), /unknown choice/);
});

test('a block that does not exist is refused', () => {
  assert.throws(() => resolveBlock(PLAIN, 5, 'pr'), /no conflict block 5/);
  assert.throws(() => resolveBlock('a\n', 0, 'pr'), /no conflict block 0/);
});

test('the shown lines name the role of each line and the block spans', () => {
  const { lines, spans } = conflictLines(DIFF3);
  const roles = lines.map((line) => line.role);
  assert.deepEqual(roles, [
    'text',
    'open',
    'pr',
    'ancestor',
    'ancestor',
    'mark',
    'base',
    'close',
    'text',
  ]);
  assert.deepEqual(spans, [{ first: 1, last: 7 }]);
  assert.equal(lines[2].text, 'pr');
  assert.equal(lines[2].no, 3);
  assert.equal(lines[0].block, -1);
  assert.equal(lines[6].block, 0);
});

test('the shown lines have no line end, also with CRLF', () => {
  const { lines } = conflictLines(PLAIN.replaceAll('\n', '\r\n'));
  assert.ok(lines.every((line) => !line.text.includes('\r')));
  assert.equal(conflictLines(PLAIN).spans.length, 2);
  assert.deepEqual(conflictLines('').lines, []);
});
