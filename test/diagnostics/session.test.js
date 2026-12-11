'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { openSession, sampleItem } = require('../session-helpers.js');
const { stripAnsi } = require('../../lib/term/ansi.js');
const { stopSession } = require('../helpers.js');

const TEXT = 'one\ntwo\nthree\nfour\n';

const entry = (line, severity, message) => ({
  line,
  col: 1,
  severity,
  message,
  source: 'tool',
});

const answerOf = (list) => {
  const calls = [];
  const diagnose = async (input) => {
    calls.push(input);
    return list;
  };
  return { diagnose, calls };
};

const openFile = async (t, extra) => {
  const opened = await openSession([sampleItem('a.js')], {
    startPane: 'files',
    ...extra,
  });
  const { session, repo } = opened;
  t.after(() => stopSession(session));
  repo.fileBodies['a.js'] = TEXT;
  session.dispatch('file');
  session.dispatch('next');
  await session.ops.idle();
  session.dispatch('open');
  await session.ops.idle();
  return opened;
};

const statusLine = (session) => {
  session.draw();
  const rows = session.lastFrame.rows.map((row) => stripAnsi(row));
  return rows.filter((row) => /error L|warn L/.test(row)).join('\n');
};

test('the file view marks lines, the status shows the cursor', async (t) => {
  const list = [entry(2, 'error', 'bad two'), entry(3, 'warn', 'odd three')];
  const { diagnose, calls } = answerOf(list);
  const { session, cwd } = await openFile(t, { diagnose });
  assert.equal(session.nav.pane, 'unit');
  session.view();
  await session.ops.idle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].root, cwd);
  assert.equal(calls[0].rel, 'a.js');
  const rows = session.view().unitLines;
  const marked = rows.filter((row) => row.diag).map((row) => row.text);
  assert.deepEqual(marked, ['two', 'three']);
  session.draw();
  const frame = session.lastFrame.rows.map((row) => stripAnsi(row));
  assert.equal(frame.filter((row) => row.includes('●')).length, 2);
  session.nav.unitLine = rows.findIndex((row) => row.text === 'two');
  assert.match(statusLine(session), /error L2: bad two \[tool\]/);
  session.nav.unitLine = rows.findIndex((row) => row.text === 'three');
  assert.match(statusLine(session), /warn L3: odd three \[tool\]/);
  session.nav.unitLine = rows.findIndex((row) => row.text === 'one');
  assert.equal(statusLine(session), '');
  assert.equal(calls.length, 1);
});

test('a status message wins over the note of the diagnostic', async (t) => {
  const { diagnose } = answerOf([entry(1, 'error', 'bad one')]);
  const { session } = await openFile(t, { diagnose });
  session.view();
  await session.ops.idle();
  session.nav.unitLine = session.view().unitLines.findIndex((r) => r.diag);
  assert.match(statusLine(session), /error L1/);
  session.status = 'saved';
  session.draw();
  const text = session.lastFrame.rows.map((row) => stripAnsi(row)).join('\n');
  assert.match(text, /saved/);
  assert.doesNotMatch(text, /error L1/);
});

test('a session without a diagnose function asks nothing', async (t) => {
  const { session } = await openFile(t, {});
  assert.equal(session.diagnostics.enabled(), false);
  assert.equal(
    session.view().unitLines.some((row) => row.diag),
    false,
  );
});

test('switching the setting off at run time stops the marks', async (t) => {
  const { diagnose, calls } = answerOf([entry(2, 'error', 'bad two')]);
  const { session } = await openFile(t, { diagnose });
  session.view();
  await session.ops.idle();
  assert.equal(session.view().unitLines.filter((r) => r.diag).length, 1);
  session.diagnosticsOn = false;
  assert.equal(session.view().unitLines.filter((r) => r.diag).length, 0);
  assert.equal(calls.length, 1);
});

test('a commit view asks for no diagnostics', async (t) => {
  const { diagnose, calls } = answerOf([entry(2, 'error', 'bad two')]);
  const { session } = await openFile(t, { diagnose, rev: 'abc1234' });
  assert.equal(session.diagnostics.enabled(), false);
  session.view();
  await session.ops.idle();
  assert.equal(calls.length, 0);
  assert.equal(
    session.view().unitLines.some((row) => row.diag),
    false,
  );
});

test('the diff pane is the whole file and shows the marks too', async (t) => {
  const { diagnose, calls } = answerOf([entry(4, 'warn', 'odd four')]);
  const opened = await openSession([sampleItem('a.js')], {
    startPane: 'diff',
    diagnose,
  });
  const { session, repo } = opened;
  t.after(() => stopSession(session));
  repo.fileBodies['a.js'] = TEXT;
  session.refreshFromRepo({ keepView: true, quiet: true });
  await session.ops.idle();
  for (let i = 0; i < 20 && !calls.length; i++) {
    session.view();
    await session.ops.idle();
  }
  await session.ops.idle();
  assert.equal(session.nav.pane, 'diff');
  const rows = session.view().unitLines;
  assert.deepEqual(
    rows.filter((row) => row.diag).map((row) => row.text),
    ['four'],
  );
  session.nav.unitLine = rows.findIndex((row) => row.diag);
  assert.match(statusLine(session), /warn L4: odd four/);
});
