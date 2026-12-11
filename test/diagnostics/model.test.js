'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  SEVERITY,
  fromNvim,
  fromLint,
  shown,
  worstByLine,
} = require('../../lib/diagnostics/model.js');

const item = (extra) => ({
  lnum: 0,
  col: 0,
  severity: 1,
  message: 'bad',
  source: 'tool',
  ...extra,
});

test('fromNvim turns 0-based places into 1-based ones', () => {
  const json = JSON.stringify([item({ lnum: 4, col: 2, severity: 2 })]);
  assert.deepEqual(fromNvim(`${json}\n`), [
    { line: 5, col: 3, severity: 'warn', message: 'bad', source: 'tool' },
  ]);
});

test('fromNvim names the four severities of nvim', () => {
  assert.deepEqual(SEVERITY, ['error', 'warn', 'info', 'hint']);
  const list = [4, 3, 2, 1].map((severity, i) => item({ lnum: i, severity }));
  const names = fromNvim(JSON.stringify(list)).map((entry) => entry.severity);
  assert.deepEqual(names, ['hint', 'info', 'warn', 'error']);
});

test('fromNvim sorts by line, then by severity', () => {
  const list = [
    item({ lnum: 3, severity: 2, message: 'w' }),
    item({ lnum: 1, severity: 3, message: 'i' }),
    item({ lnum: 3, severity: 1, message: 'e' }),
  ];
  const found = fromNvim(JSON.stringify(list));
  assert.deepEqual(
    found.map((entry) => `${entry.line}:${entry.message}`),
    ['2:i', '4:e', '4:w'],
  );
});

test('fromNvim gives an empty list for a clean file', () => {
  assert.deepEqual(fromNvim('[]\n'), []);
});

test('fromNvim gives null for output that is not JSON', () => {
  assert.equal(fromNvim(''), null);
  assert.equal(fromNvim('some noise\nno list here\n'), null);
  assert.equal(fromNvim('[{"lnum": 1,'), null);
  assert.equal(fromNvim('[1, 2'), null);
});

test('fromNvim takes the last JSON line among noise and CRLF', () => {
  const json = JSON.stringify([item({ lnum: 1 })]);
  const out = `warning: something\r\n[not json\r\n${json}\r\n`;
  assert.deepEqual(
    fromNvim(out).map((entry) => entry.line),
    [2],
  );
});

test('fromNvim skips what is not a usable diagnostic', () => {
  const list = [
    null,
    'text',
    item({ lnum: -1 }),
    item({ lnum: 1.5 }),
    item({ lnum: 'x' }),
    item({ message: '   ' }),
    item({ message: undefined }),
    item({ lnum: 7 }),
  ];
  const found = fromNvim(JSON.stringify(list));
  assert.deepEqual(
    found.map((entry) => entry.line),
    [8],
  );
});

test('fromNvim defaults the column, the severity and the source', () => {
  const found = fromNvim(
    JSON.stringify([{ lnum: 0, message: 'm', severity: 9 }]),
  );
  assert.deepEqual(found, [
    { line: 1, col: 1, severity: 'info', message: 'm', source: '' },
  ]);
});

test('fromNvim makes a message one short line', () => {
  const message = `first\n  second\t third ${'x'.repeat(400)}`;
  const [found] = fromNvim(JSON.stringify([item({ message })]));
  assert.ok(found.message.startsWith('first second third x'));
  assert.ok(!/[\n\t]/.test(found.message));
  assert.equal(found.message.length, 300);
});

test('shown drops the hints and keeps the order', () => {
  const list = [
    { line: 1, severity: 'hint' },
    { line: 2, severity: 'error' },
    { line: 3, severity: 'info' },
    { line: 4, severity: 'hint' },
    { line: 5, severity: 'warn' },
  ];
  assert.deepEqual(
    shown(list).map((entry) => entry.line),
    [2, 3, 5],
  );
});

test('worstByLine keeps the most severe of a line', () => {
  const found = fromNvim(
    JSON.stringify([
      item({ lnum: 0, severity: 3, message: 'info' }),
      item({ lnum: 0, severity: 1, message: 'error' }),
      item({ lnum: 0, severity: 2, message: 'warn' }),
      item({ lnum: 1, severity: 2, message: 'other' }),
    ]),
  );
  const worst = worstByLine(found);
  assert.equal(worst.size, 2);
  assert.equal(worst.get(1).message, 'error');
  assert.equal(worst.get(2).message, 'other');
});

test('fromLint reads `file:3: message` and `file:3,4: message`', () => {
  const text = [
    'src/a.cpp:3:  Missing space after ,  [whitespace/comma] [3]',
    'CMakeLists.txt:12,4: Extra spaces',
    'a.cmake:7: Lines should be <= 80',
  ].join('\n');
  const found = fromLint(text, 'tool');
  assert.deepEqual(
    found.map((entry) => `${entry.line}:${entry.message}`),
    [
      '3:Missing space after , [whitespace/comma] [3]',
      '7:Lines should be <= 80',
      '12:Extra spaces',
    ],
  );
  for (const entry of found) {
    assert.equal(entry.severity, 'warn');
    assert.equal(entry.source, 'tool');
    assert.equal(entry.col, 1);
  }
});

test('fromLint reads a Windows path with a drive letter', () => {
  const found = fromLint('C:\\x\\a.cpp:3: msg\r\nD:\\y z\\b.h:9:4: other', 'l');
  assert.deepEqual(
    found.map((entry) => `${entry.line}:${entry.message}`),
    ['3:msg', '9:other'],
  );
});

test('fromLint ignores line 0 and lines that are not diagnostics', () => {
  const text = [
    'Done processing a.cpp',
    'a.cpp:0:  No copyright message found',
    'Total errors found: 2',
    'a.cpp:5:',
    '',
    'a.cpp:6: kept',
  ].join('\n');
  assert.deepEqual(
    fromLint(text, 'cpplint').map((entry) => entry.line),
    [6],
  );
  assert.deepEqual(fromLint('', 'x'), []);
});
