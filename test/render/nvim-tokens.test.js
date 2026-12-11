'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const render = require('../../lib/render/render.js');
const { paintBodyUnit } = require('../../lib/render/diff.js');
const ansi = require('../../lib/term/ansi.js');
const { THEME, CODE_FG, fg, bg, stripAnsi } = ansi;

const TOKENS = [
  { text: 'const', style: 'keyword' },
  { text: ' x', style: 'plain' },
];

const paint = (line) =>
  render.paintDiffLine(line, 40, true, 'unstaged', 'txt', 0, 0);

test('nvim tokens colour a line instead of the built-in tokenizer', () => {
  assert.notEqual(CODE_FG.keyword, CODE_FG.plain);
  const base = { type: 'add', text: 'const x', newNo: 1 };
  const own = paint(base);
  const nvim = paint({ ...base, tokens: TOKENS });
  assert.ok(!own.includes(fg(CODE_FG.keyword)));
  assert.ok(nvim.includes(fg(CODE_FG.keyword)));
  assert.ok(stripAnsi(nvim).includes('const x'));
});

test('without tokens the built-in tokenizer is the fallback', () => {
  const line = { type: 'ctx', text: 'const x', newNo: 1 };
  const js = render.paintDiffLine(line, 40, true, '', 'js', 0, 0);
  const txt = render.paintDiffLine(line, 40, true, '', 'txt', 0, 0);
  assert.notEqual(js, txt);
  assert.ok(js.includes(fg(CODE_FG.storage)));
});

test('the changed-character overlay shows over nvim tokens', () => {
  const line = {
    type: 'add',
    text: 'const x',
    newNo: 1,
    tokens: TOKENS,
    spans: [
      { text: 'const ', changed: false },
      { text: 'x', changed: true },
    ],
  };
  const out = paint(line);
  const keyword = out.indexOf(fg(CODE_FG.keyword));
  const changed = out.indexOf(bg(THEME.addCharBg));
  assert.ok(keyword >= 0);
  assert.ok(changed > keyword);
  assert.ok(stripAnsi(out).includes('const x'));
  const whole = paint({ ...line, spans: [{ text: 'const x', changed: true }] });
  assert.ok(whole.includes(bg(THEME.addCharBg)));
  assert.ok(whole.includes(fg(CODE_FG.keyword)));
});

test('changed characters inside a token keep the token colour', () => {
  const line = {
    type: 'add',
    text: 'const x',
    newNo: 1,
    tokens: [{ text: 'const x', style: 'string' }],
    spans: [
      { text: 'con', changed: false },
      { text: 'st x', changed: true },
    ],
  };
  const out = paint(line);
  assert.ok(out.includes(fg(CODE_FG.string)));
  assert.ok(!out.includes(fg(CODE_FG.keyword)));
  assert.ok(out.includes(bg(THEME.addCharBg)));
});

const unitView = (text, tokens) => ({
  pane: 'unit',
  item: null,
  reviewPath: 'a.txt',
  unitLine: 5,
  unitLines: [{ type: 'ctx', text, tokens, blockId: null, item: null }],
  index: 0,
  total: 1,
  scroll: 0,
  status: '',
  counts: { staged: 0, unstaged: 0, untracked: 0 },
  repoName: 'demo',
});

test('a wrapped line cuts its nvim tokens for each row', () => {
  const text = `const aa = "${'b'.repeat(60)}";`;
  const tokens = [
    { text: 'const', style: 'keyword' },
    { text: ' aa = ', style: 'plain' },
    { text: `"${'b'.repeat(60)}"`, style: 'string' },
    { text: ';', style: 'punct' },
  ];
  const painted = paintBodyUnit(unitView(text, tokens), 30, true);
  const rows = painted.body.length;
  assert.ok(rows > 2);
  const first = painted.body.paint(0);
  const last = painted.body.paint(rows - 1);
  assert.ok(first.includes(fg(CODE_FG.keyword)));
  assert.ok(!first.includes(fg(CODE_FG.string)));
  assert.ok(painted.body.paint(1).includes(fg(CODE_FG.string)));
  assert.ok(!last.includes(fg(CODE_FG.keyword)));
  assert.ok(last.includes(fg(CODE_FG.string)));
  assert.ok(last.includes(fg(CODE_FG.punct)));
  let joined = '';
  for (let i = 0; i < rows; i++) joined += stripAnsi(painted.body.paint(i));
  assert.ok(joined.replaceAll(' ', '').includes('b'.repeat(60)));
});

test('a line that fits is painted from its tokens in the unit pane', () => {
  const painted = paintBodyUnit(unitView('const x', TOKENS), 40, true);
  assert.equal(painted.body.length, 1);
  assert.ok(painted.body.paint(0).includes(fg(CODE_FG.keyword)));
});
