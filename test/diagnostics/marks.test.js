'use strict';

const { test } = require('node:test');
const { setImmediate: tick } = require('node:timers/promises');
const assert = require('node:assert/strict');

const { Diagnostics } = require('../../lib/diagnostics/marks.js');

const entry = (line, severity, message = `m${line}`) => ({
  line,
  col: 1,
  severity,
  message,
  source: 'tool',
});

const fakeUi = (extra = {}) => {
  const ui = {
    top: '/repo',
    rev: '',
    revShort: '',
    change: null,
    diagnosticsOn: true,
    painted: 0,
    tracked: [],
    paint: () => {
      ui.painted += 1;
    },
    ops: {
      track: (promise) => {
        ui.tracked.push(promise);
        return promise;
      },
    },
    ...extra,
  };
  return ui;
};

// A diagnose that answers when the test says so
const fakeDiagnose = () => {
  const calls = [];
  const diagnose = (input) =>
    new Promise((resolve) => {
      calls.push({ input, answer: resolve });
    });
  return { diagnose, calls };
};

const settle = () => tick();

const rowsOf = (...types) =>
  types.map((type, i) => ({ type, text: `t${i}`, newNo: i + 1 }));

test('a lookup asks once and paints when the answer comes', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  assert.equal(marks.of('a.js', 'text'), null);
  assert.equal(marks.of('a.js', 'text'), null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.root, '/repo');
  assert.equal(calls[0].input.rel, 'a.js');
  assert.ok(calls[0].input.signal instanceof AbortSignal);
  assert.equal(ui.tracked.length, 1);
  calls[0].answer([entry(2, 'error'), entry(3, 'hint')]);
  await settle();
  assert.equal(ui.painted, 1);
  assert.deepEqual(
    marks.of('a.js', 'text').map((item) => item.line),
    [2],
  );
  assert.equal(calls.length, 1);
});

test('a clean file is known without a repaint', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  marks.of('a.js', 'text');
  calls[0].answer([entry(1, 'hint')]);
  await settle();
  assert.equal(ui.painted, 0);
  assert.deepEqual(marks.of('a.js', 'text'), []);
  assert.equal(calls.length, 1);
});

test('a null answer is asked again on the next lookup', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  marks.of('a.js', 'text');
  calls[0].answer(null);
  await settle();
  assert.equal(ui.painted, 0);
  assert.equal(marks.of('a.js', 'text'), null);
  assert.equal(calls.length, 2);
});

test('a rejected diagnose is dropped and asked again later', async () => {
  const ui = fakeUi();
  let fail = true;
  let asked = 0;
  const diagnose = async () => {
    asked += 1;
    if (fail) throw new Error('boom');
    return [entry(1, 'warn')];
  };
  const marks = new Diagnostics(ui, diagnose);
  marks.of('a.js', 'text');
  await settle();
  assert.equal(ui.painted, 0);
  fail = false;
  assert.equal(marks.of('a.js', 'text'), null);
  await settle();
  assert.equal(asked, 2);
  assert.equal(marks.of('a.js', 'text').length, 1);
});

test('a changed text is asked again and an old answer is ignored', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  marks.of('a.js', 'one');
  marks.of('a.js', 'two');
  assert.equal(calls.length, 2);
  calls[0].answer([entry(1, 'error')]);
  await settle();
  assert.equal(marks.of('a.js', 'two'), null);
  assert.equal(ui.painted, 0);
  calls[1].answer([entry(4, 'warn')]);
  await settle();
  assert.deepEqual(
    marks.of('a.js', 'two').map((item) => item.line),
    [4],
  );
  assert.equal(ui.painted, 1);
});

test('nothing is asked for a commit, a pull request or when off', () => {
  const cases = [
    { rev: 'abc123' },
    { revShort: 'abc123' },
    { change: { source: 'github' } },
    { diagnosticsOn: false },
  ];
  for (const extra of cases) {
    const ui = fakeUi(extra);
    const { diagnose, calls } = fakeDiagnose();
    const marks = new Diagnostics(ui, diagnose);
    assert.equal(marks.enabled(), false, JSON.stringify(extra));
    assert.equal(marks.of('a.js', 'text'), null);
    assert.deepEqual(marks.mark('a.js', 'text', rowsOf('ctx')), [
      { type: 'ctx', text: 't0', newNo: 1 },
    ]);
    assert.equal(calls.length, 0);
    assert.equal(ui.tracked.length, 0);
  }
});

test('the setting is on unless it is false, local files are enabled', () => {
  const { diagnose } = fakeDiagnose();
  assert.equal(new Diagnostics(fakeUi(), diagnose).enabled(), true);
  const unset = fakeUi({ diagnosticsOn: undefined });
  assert.equal(new Diagnostics(unset, diagnose).enabled(), true);
  assert.equal(new Diagnostics(fakeUi(), null).enabled(), false);
  assert.equal(new Diagnostics(fakeUi(), undefined).enabled(), false);
});

test('switching the setting off stops new questions at once', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  marks.of('a.js', 'text');
  calls[0].answer([entry(1, 'error')]);
  await settle();
  assert.equal(marks.of('a.js', 'text').length, 1);
  ui.diagnosticsOn = false;
  assert.equal(marks.of('a.js', 'text'), null);
  assert.equal(marks.of('b.js', 'text'), null);
  assert.equal(calls.length, 1);
});

test('a lookup without a name or a text asks nothing', () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  assert.equal(marks.of('', 'text'), null);
  assert.equal(marks.of(null, 'text'), null);
  assert.equal(marks.of('a.js', ''), null);
  assert.equal(marks.of('a.js', undefined), null);
  assert.equal(calls.length, 0);
});

test('stop aborts the runs that go on, later runs get a new signal', () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  marks.of('a.js', 'text');
  marks.of('b.js', 'text');
  const [first, second] = calls.map((call) => call.input.signal);
  assert.equal(first.aborted, false);
  marks.stop();
  assert.equal(first.aborted, true);
  assert.equal(second.aborted, true);
  marks.of('c.js', 'text');
  const third = calls[2].input.signal;
  assert.equal(third.aborted, false);
  assert.notEqual(third, first);
});

test('mark sets file lines and never deleted rows', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  const rows = [
    { type: 'ctx', text: 'a', newNo: 1 },
    { type: 'del', text: 'gone', newNo: 2 },
    { type: 'del', text: 'gone too' },
    { type: 'add', text: 'b', newNo: 2 },
    { type: 'ctx', text: 'c', newNo: 3 },
  ];
  assert.equal(marks.mark('a.js', 'text', rows), rows);
  assert.ok(rows.every((row) => !row.diag));
  calls[0].answer([
    entry(2, 'error', 'failed'),
    entry(2, 'warn', 'warned'),
    entry(3, 'info'),
    entry(9, 'error'),
  ]);
  await settle();
  assert.equal(marks.mark('a.js', 'text', rows), rows);
  assert.equal(rows[0].diag, undefined);
  assert.equal(rows[1].diag, undefined);
  assert.equal(rows[2].diag, undefined);
  assert.equal(rows[3].diag.message, 'failed');
  assert.equal(rows[3].diag.severity, 'error');
  assert.equal(rows[4].diag.severity, 'info');
});

test('only the last 16 files are remembered', async () => {
  const ui = fakeUi();
  const { diagnose, calls } = fakeDiagnose();
  const marks = new Diagnostics(ui, diagnose);
  for (let i = 0; i < 20; i++) marks.of(`f${i}.js`, 'text');
  for (const call of calls) call.answer([entry(1, 'error')]);
  await settle();
  assert.equal(marks.entries.size, 16);
  assert.equal(marks.of('f19.js', 'text').length, 1);
  assert.equal(marks.of('f0.js', 'text'), null);
  assert.equal(calls.length, 21);
});
