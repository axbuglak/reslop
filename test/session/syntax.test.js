'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { openDashboard } = require('../helpers.js');
const { Syntax } = require('../../lib/nvim/syntax.js');

// Every line is one keyword token, so the text always fits the row
const open = async (t) => {
  const { ui, close } = await openDashboard();
  t.after(close);
  const asked = [];
  const capture = async (input) => {
    asked.push(input);
    const lines = input.text.replace(/\n$/, '').split('\n');
    return lines.map((text) => [{ text, style: 'keyword' }]);
  };
  ui.syntax = new Syntax(ui, capture);
  ui.nav.reviewPath = 'lib/a.js';
  return { ui, asked };
};

const marks = (ui) => ui.view().unitLines.map((line) => !!line.tokens);

test('a session without a capture function spawns no nvim', async (t) => {
  const { ui, close } = await openDashboard();
  t.after(close);
  assert.equal(ui.syntax.enabled(), false);
});

test('the file view gets nvim tokens when the answer arrives', async (t) => {
  const { ui, asked } = await open(t);
  ui.nav.pane = 'unit';
  assert.deepEqual(marks(ui), [false, false, false]);
  await ui.ops.idle();
  assert.deepEqual(marks(ui), [true, true, true]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].name, 'lib/a.js');
  assert.equal(asked[0].text, 'one\ntwo\nthree\n');
});

test('the diff view, which shows the whole file, gets them too', async (t) => {
  const { ui, asked } = await open(t);
  ui.nav.pane = 'diff';
  ui.view();
  await ui.ops.idle();
  assert.deepEqual(marks(ui), [true, true, true]);
  assert.equal(asked.length, 1);
});

test('the setting off gives plain rows and asks nothing', async (t) => {
  const { ui, asked } = await open(t);
  ui.nvimSyntax = false;
  ui.nav.pane = 'unit';
  ui.view();
  await ui.ops.idle();
  assert.deepEqual(marks(ui), [false, false, false]);
  assert.equal(asked.length, 0);
});
