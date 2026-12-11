'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  paintDiagMark,
  diagnosticNote,
} = require('../../lib/render/diagnostics.js');
const { THEME, CODE_FG, paint, stripAnsi } = require('../../lib/term/ansi.js');

const STYLE = { baseBg: [10, 10, 10] };
const diag = (severity, extra = {}) => ({
  line: 12,
  col: 1,
  severity,
  message: 'oops',
  source: 'ts',
  ...extra,
});

test('a line with a diagnostic gets a coloured mark in the second cell', () => {
  const out = paintDiagMark('  ', { diag: diag('error') }, STYLE, 2, true);
  const first = paint(' ', CODE_FG.punct, STYLE.baseBg, true);
  const mark = paint('●', THEME.errorFg, STYLE.baseBg, true, true);
  assert.equal(out, first + mark);
  assert.equal(stripAnsi(out), ' ●');
});

test('the mark keeps the label cell and has a colour per severity', () => {
  const warn = paintDiagMark('+ ', { diag: diag('warn') }, STYLE, 2, true);
  assert.equal(
    warn,
    paint('+', CODE_FG.punct, STYLE.baseBg, true) +
      paint('●', THEME.warnFg, STYLE.baseBg, true, true),
  );
  const info = paintDiagMark('- ', { diag: diag('info') }, STYLE, 2, true);
  assert.ok(info.includes(paint('●', THEME.shaFg, STYLE.baseBg, true, true)));
  assert.equal(stripAnsi(info), '-●');
});

test('no mark without a diagnostic, in a narrow gutter, or with a task', () => {
  const line = { diag: diag('error') };
  assert.equal(paintDiagMark('  ', {}, STYLE, 2, true), '');
  assert.equal(paintDiagMark(' ', line, STYLE, 1, true), '');
  assert.equal(paintDiagMark('', line, STYLE, 0, true), '');
  const tasked = { diag: diag('error'), task: 'open' };
  assert.equal(paintDiagMark('  ', tasked, STYLE, 2, true), '');
});

test('without colour the mark is plain', () => {
  const out = paintDiagMark('  ', { diag: diag('error') }, STYLE, 2, false);
  assert.equal(out, ' ●');
});

const viewOf = (found, at = 0) => ({
  unitLine: at,
  unitLines: [{ text: 'a' }, { text: 'b', diag: found }],
});

test('the note is the diagnostic of the line of the cursor', () => {
  const note = diagnosticNote(viewOf(diag('error'), 1), 80);
  assert.deepEqual(note, {
    text: 'error L12: oops [ts]',
    fg: THEME.errorFg,
  });
});

test('the note has no source brackets when there is no source', () => {
  const found = diag('warn', { source: '' });
  const note = diagnosticNote(viewOf(found, 1), 80);
  assert.deepEqual(note, { text: 'warn L12: oops', fg: THEME.warnFg });
});

test('the colour of the note goes by severity', () => {
  const colour = (severity) => diagnosticNote(viewOf(diag(severity), 1), 80).fg;
  assert.equal(colour('error'), THEME.errorFg);
  assert.equal(colour('warn'), THEME.warnFg);
  assert.equal(colour('info'), THEME.shaFg);
  assert.equal(colour('weird'), THEME.chromeFg);
});

test('the note follows the cursor and is cut to the room', () => {
  const found = diag('error', { message: 'a very long message '.repeat(10) });
  const view = viewOf(found, 1);
  const note = diagnosticNote(view, 30);
  assert.ok(stripAnsi(note.text).length <= 30);
  assert.ok(note.text.startsWith('error L12: a very long'));
  assert.equal(diagnosticNote({ ...view, unitLine: 0 }, 80), null);
  assert.equal(diagnosticNote({ ...view, unitLine: 7 }, 80), null);
});

test('there is no note without room, rows or a cursor line', () => {
  const view = viewOf(diag('error'), 1);
  assert.equal(diagnosticNote(view, 7), null);
  assert.equal(diagnosticNote(view, 8).text.length <= 8, true);
  assert.equal(diagnosticNote({}, 80), null);
  assert.equal(diagnosticNote({ unitLines: [], unitLine: 0 }, 80), null);
});
