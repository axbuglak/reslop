'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { Syntax } = require('../../lib/nvim/syntax.js');

const fakeUi = (extra = {}) => {
  const ui = {
    painted: 0,
    tracked: [],
    paint() {
      ui.painted += 1;
    },
    ops: {
      track(promise) {
        ui.tracked.push(promise);
      },
    },
    ...extra,
  };
  return ui;
};

// A capture function whose answers are given by the test
const fakeCapture = () => {
  const asked = [];
  const capture = (input) =>
    new Promise((resolve, reject) => {
      asked.push({ input, resolve, reject });
    });
  return { capture, asked };
};

const LINES = [
  [
    { text: 'const', style: 'keyword' },
    { text: ' x', style: 'plain' },
  ],
  [{ text: 'y', style: 'string' }],
];

const rowsOf = () => [
  { type: 'ctx', text: 'const x', newNo: 1 },
  { type: 'add', text: 'y', newNo: 2 },
];

const settle = (ui) => Promise.all(ui.tracked);

test('rows wait for nvim, then they get tokens', async () => {
  const ui = fakeUi();
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(ui, capture);
  const first = syntax.mark('a.js', 'const x\ny', rowsOf());
  assert.equal(first[0].tokens, undefined);
  assert.equal(first[1].tokens, undefined);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].input.name, 'a.js');
  assert.equal(asked[0].input.text, 'const x\ny');
  assert.ok(asked[0].input.signal instanceof AbortSignal);
  assert.equal(ui.tracked.length, 1);
  syntax.mark('a.js', 'const x\ny', rowsOf());
  assert.equal(asked.length, 1);
  assert.equal(ui.painted, 0);
  asked[0].resolve(LINES);
  await settle(ui);
  assert.equal(ui.painted, 1);
  const rows = syntax.mark('a.js', 'const x\ny', rowsOf());
  assert.equal(rows[0].tokens, LINES[0]);
  assert.equal(rows[1].tokens, LINES[1]);
  assert.equal(asked.length, 1);
  assert.equal(ui.painted, 1);
});

test('tokens are set only where their text equals the row text', async () => {
  const ui = fakeUi();
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(ui, capture);
  syntax.mark('a.js', 'const x\ny', rowsOf());
  asked[0].resolve(LINES);
  await settle(ui);
  const rows = [
    { type: 'ctx', text: 'const x!', newNo: 1 },
    { type: 'ctx', text: 'y', newNo: 2 },
    { type: 'ctx', text: 'z', newNo: 3 },
    { type: 'ctx', text: 'w' },
  ];
  syntax.mark('a.js', 'const x\ny', rows);
  assert.equal(rows[0].tokens, undefined);
  assert.equal(rows[1].tokens, LINES[1]);
  assert.equal(rows[2].tokens, undefined);
  assert.equal(rows[3].tokens, undefined);
});

test('deleted rows never get tokens', async () => {
  const ui = fakeUi();
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(ui, capture);
  const rows = [
    { type: 'del', text: 'const x', newNo: 1 },
    { type: 'del', text: 'y', oldNo: 2 },
    { type: 'ctx', text: 'y', newNo: 2 },
  ];
  syntax.mark('a.js', 'const x\ny', rows);
  asked[0].resolve(LINES);
  await settle(ui);
  syntax.mark('a.js', 'const x\ny', rows);
  assert.equal(rows[0].tokens, undefined);
  assert.equal(rows[1].tokens, undefined);
  assert.equal(rows[2].tokens, LINES[1]);
});

test('a changed text is asked again, a late answer is dropped', async () => {
  const ui = fakeUi();
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(ui, capture);
  syntax.mark('a.js', 'one', [{ type: 'ctx', text: 'one', newNo: 1 }]);
  const rows = [{ type: 'ctx', text: 'two', newNo: 1 }];
  syntax.mark('a.js', 'two', rows);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].input.text, 'two');
  asked[0].resolve([[{ text: 'one', style: 'string' }]]);
  await ui.tracked[0];
  assert.equal(ui.painted, 0);
  assert.equal(syntax.tokensOf('a.js', 'two'), null);
  asked[1].resolve([[{ text: 'two', style: 'keyword' }]]);
  await ui.tracked[1];
  assert.equal(ui.painted, 1);
  syntax.mark('a.js', 'two', rows);
  assert.deepEqual(rows[0].tokens, [{ text: 'two', style: 'keyword' }]);
});

test('a null answer or a failure paints nothing, no new ask', async () => {
  const ui = fakeUi();
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(ui, capture);
  syntax.mark('a.js', 'x', rowsOf());
  syntax.mark('b.js', 'y', rowsOf());
  asked[0].resolve(null);
  asked[1].reject(new Error('boom'));
  await settle(ui);
  assert.equal(ui.painted, 0);
  syntax.mark('a.js', 'x', rowsOf());
  syntax.mark('b.js', 'y', rowsOf());
  assert.equal(asked.length, 2);
});

test('it is off without a capture function and when the setting is off', () => {
  const ui = fakeUi();
  const none = new Syntax(ui, null);
  const rows = rowsOf();
  assert.equal(none.enabled(), false);
  assert.equal(none.mark('a.js', 'const x\ny', rows), rows);
  assert.equal(ui.tracked.length, 0);
  const { capture, asked } = fakeCapture();
  const off = fakeUi({ nvimSyntax: false });
  const syntax = new Syntax(off, capture);
  assert.equal(syntax.enabled(), false);
  assert.equal(syntax.mark('a.js', 'const x\ny', rows), rows);
  assert.equal(asked.length, 0);
  off.nvimSyntax = true;
  assert.equal(syntax.enabled(), true);
  const unset = new Syntax(fakeUi({ nvimSyntax: undefined }), capture);
  assert.equal(unset.enabled(), true);
});

test('there is nothing to ask for a missing name or an empty text', () => {
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(fakeUi(), capture);
  assert.equal(syntax.tokensOf('', 'x'), null);
  assert.equal(syntax.tokensOf('a.js', ''), null);
  assert.equal(syntax.tokensOf('a.js', null), null);
  assert.equal(asked.length, 0);
});

test('a rejected answer is tracked and does not throw', async () => {
  const ui = fakeUi();
  const syntax = new Syntax(ui, () => Promise.reject(new Error('x')));
  syntax.mark('a.js', 'x', rowsOf());
  await settle(ui);
  assert.equal(ui.painted, 0);
});

test('it keeps the answers of 16 files and drops the oldest', async () => {
  const ui = fakeUi();
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(ui, capture);
  for (let i = 0; i < 17; i++) syntax.mark(`f${i}.js`, `t${i}`, rowsOf());
  assert.equal(asked.length, 17);
  assert.equal(syntax.entries.size, 16);
  assert.equal(syntax.tokensOf('f16.js', 't16'), null);
  assert.equal(asked.length, 17);
  syntax.tokensOf('f0.js', 't0');
  assert.equal(asked.length, 18);
});

test('stop aborts the runs in flight and later runs get a new signal', () => {
  const { capture, asked } = fakeCapture();
  const syntax = new Syntax(fakeUi(), capture);
  syntax.mark('a.js', 'x', rowsOf());
  const { signal } = asked[0].input;
  assert.equal(signal.aborted, false);
  syntax.stop();
  assert.equal(signal.aborted, true);
  syntax.mark('b.js', 'y', rowsOf());
  assert.equal(asked[1].input.signal.aborted, false);
});
