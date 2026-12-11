'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { makeRepo, sessionFor, stopSession, press } = require('../helpers.js');
const { openRepoSession, sink, click, frameText } = require('../helpers.js');
const { openSession, sampleItem } = require('../session-helpers.js');
const { stripAnsi } = require('../../lib/term/ansi.js');

const FAR = Array.from({ length: 60 }, (_, i) => `row${i + 1}`);

const farText = (...at) => {
  const rows = [...FAR];
  for (const index of at) rows[index] += '!';
  return `${rows.join('\n')}\n`;
};

const idle = (session) => session.ops.idle();

const run = async (session, ...keys) => {
  for (const key of keys) {
    press(session, key);
    await idle(session);
  }
};

// Two files; the first has a change at each of the rows given (0-based).
// The saved settings of the person running the tests do not count here.
const open = async (t, at = [4, 30, 55], keymap = 'default', second = true) => {
  const repo = makeRepo();
  repo.write('f.txt', `${FAR.join('\n')}\n`);
  repo.write('g.txt', 'g1\ng2\n');
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  repo.write('f.txt', farText(...at));
  if (second) repo.write('g.txt', 'G1\ng2\n');
  const session = await sessionFor(repo.dir);
  t.after(() => {
    stopSession(session);
    repo.cleanup();
  });
  session.keymap = keymap;
  session.layout = 'unified';
  session.lineNumbers = false;
  return { repo, session };
};

const rowsOf = (session) => session.view().unitLines;

// The line of the file view that has this type and text
const lineOf = (session, type, text) =>
  rowsOf(session).findIndex((row) => row.type === type && row.text === text);

const statusRow = (session) => {
  session.draw();
  return stripAnsi(session.lastFrame.rows.at(-2)).trimEnd();
};

const counter = (session) => /hunk \d+\/\d+/.exec(statusRow(session))?.[0];

const addedBy = (session) => {
  const item = session.current();
  return item.hunk.lines
    .filter((row) => row.type === 'add' && row.blockId === item.blockId)
    .map((row) => row.text)
    .join('');
};

test('a diff opens as the whole file scrolled to its first hunk', async (t) => {
  const { session } = await open(t, [30, 55]);
  assert.equal(session.pane, 'diff');
  assert.equal(session.reviewPath, 'f.txt');
  assert.equal(rowsOf(session).length, 62);
  assert.equal(session.index, 0);
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  assert.ok(session.scroll > 0);
  const text = frameText(session);
  assert.match(text, /- row31/);
  assert.match(text, /\+ row31!/);
  assert.ok(!/\brow1\b/.test(text), 'the lines above are scrolled away');
  assert.equal(counter(session), 'hunk 1/2');
});

test('the whole file scrolls and the counter follows the cursor', async (t) => {
  const { session } = await open(t);
  await run(session, 'end');
  assert.equal(session.unitLine, rowsOf(session).length - 1);
  assert.match(frameText(session), /row60\b/);
  assert.equal(counter(session), 'hunk 3/3');
  assert.equal(session.index, 2);
  await run(session, 'home');
  assert.equal(session.unitLine, 0);
  assert.equal(session.scroll, 0);
  assert.match(frameText(session), /row1\b/);
  assert.equal(counter(session), 'hunk 1/3');
  assert.equal(session.index, 0);
});

test('j and k move the cursor line by line and stop at the ends', async (t) => {
  const { session } = await open(t);
  await run(session, 'home');
  await run(session, 'k');
  assert.equal(session.unitLine, 0);
  await run(session, 'j', 'j');
  assert.equal(session.unitLine, 2);
  assert.match(frameText(session), /3 ?▸ row3\b|▸ row3\b/);
  await run(session, 'k');
  assert.equal(session.unitLine, 1);
  await run(session, 'end');
  const last = rowsOf(session).length - 1;
  await run(session, 'j');
  assert.equal(session.unitLine, last);
  assert.equal(session.reviewPath, 'f.txt');
});

test('j walks down through the whole file and scrolls with it', async (t) => {
  const { session } = await open(t);
  await run(session, 'home');
  for (let i = 0; i < 40; i++) press(session, 'j');
  await idle(session);
  assert.equal(session.unitLine, 40);
  assert.ok(session.scroll > 0);
  const text = frameText(session);
  assert.match(text, /▸ row3[5-9]\b/);
  assert.equal(counter(session), 'hunk 2/3');
});

test('the cursor entering another hunk makes it the current one', async (t) => {
  const { session } = await open(t);
  assert.equal(session.index, 0);
  await run(session, 'home');
  while (session.unitLine < lineOf(session, 'del', 'row31')) {
    await run(session, 'j');
  }
  assert.equal(session.index, 1);
  assert.equal(addedBy(session), 'row31!');
  assert.equal(counter(session), 'hunk 2/3');
  await run(session, 'k');
  assert.equal(session.index, 1, 'the nearest hunk stays current');
  await run(session, 'home');
  assert.equal(session.index, 0);
});

test('the actions act on the hunk the cursor is in', async (t) => {
  const { repo, session } = await open(t);
  await run(session, 'end');
  assert.equal(addedBy(session), 'row56!');
  await run(session, 'a');
  const cached = repo.git(['diff', '--cached']);
  assert.match(cached, /\+row56!/);
  assert.doesNotMatch(cached, /row5!|row31!/);
  assert.equal(session.status, 'staged');
});

test('u unstages the hunk the cursor is in', async (t) => {
  const { repo, session } = await open(t);
  repo.git(['add', 'f.txt']);
  session.refreshFromRepo({ keepView: true });
  await idle(session);
  assert.deepEqual(
    session.items.filter((item) => item.origin === 'staged').length,
    3,
  );
  await run(session, 'right');
  assert.equal(addedBy(session), 'row31!');
  await run(session, 'u');
  const cached = repo.git(['diff', '--cached']);
  assert.doesNotMatch(cached, /row31!/);
  assert.match(cached, /\+row5!/);
  assert.match(cached, /\+row56!/);
});

test('delete drops the hunk of the cursor and lands on the next', async (t) => {
  const { repo, session } = await open(t);
  await run(session, 'right');
  assert.equal(addedBy(session), 'row31!');
  await run(session, 'delete');
  assert.equal(repo.read('f.txt'), farText(4, 55));
  assert.equal(
    session.items.filter((i) => i.file.newPath === 'f.txt').length,
    2,
  );
  assert.equal(session.pane, 'diff');
  assert.equal(session.reviewPath, 'f.txt');
  assert.equal(addedBy(session), 'row56!');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row56'));
  assert.equal(counter(session), 'hunk 2/2');
});

test('delete on the last hunk lands on the change after it', async (t) => {
  const { repo, session } = await open(t);
  await run(session, 'end');
  await run(session, 'delete');
  assert.equal(repo.read('f.txt'), farText(4, 30));
  assert.equal(session.reviewPath, 'g.txt');
  assert.equal(addedBy(session), 'G1');
});

test('delete on the very last hunk lands on the one before', async (t) => {
  const { repo, session } = await open(t, [4, 30, 55], 'default', false);
  repo.git(['checkout', '--', 'g.txt']);
  await run(session, 'end');
  await run(session, 'delete');
  assert.equal(repo.read('f.txt'), farText(4, 30));
  assert.equal(session.reviewPath, 'f.txt');
  assert.equal(addedBy(session), 'row31!');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
});

test('a stages hunk by hunk and the cursor goes on to the next', async (t) => {
  const { repo, session } = await open(t);
  await run(session, 'a');
  assert.equal(session.index, 1);
  assert.equal(addedBy(session), 'row31!');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  assert.equal(session.reviewPath, 'f.txt');
  await run(session, 'a', 'a');
  assert.equal(repo.git(['diff']).includes('row'), false);
  assert.equal(
    session.reviewPath,
    'g.txt',
    'after the last hunk, the next file',
  );
  assert.equal(session.unitLine, lineOf(session, 'del', 'g1'));
});

test('h and l step through the hunks and stop at the ends', async (t) => {
  const { session } = await open(t, [4, 30, 55], 'vim');
  assert.equal(counter(session), 'hunk 1/3');
  await run(session, 'h');
  assert.equal(session.status, 'first hunk');
  assert.equal(session.index, 0);
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
  await run(session, 'l');
  assert.equal(session.status, '');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  assert.equal(counter(session), 'hunk 2/3');
  await run(session, 'l');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row56'));
  assert.equal(counter(session), 'hunk 3/3');
  const at = session.unitLine;
  await run(session, 'l');
  assert.equal(session.status, 'last hunk');
  assert.equal(session.unitLine, at);
  assert.equal(session.reviewPath, 'f.txt', 'l never goes to the next file');
  assert.match(statusRow(session), /last hunk/);
  await run(session, 'h', 'h');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
  await run(session, 'h');
  assert.equal(session.status, 'first hunk');
  assert.equal(session.reviewPath, 'f.txt');
});

test('a step from between hunks takes the one on that side', async (t) => {
  const { session } = await open(t, [4, 30, 55], 'vim');
  await run(session, 'home');
  await run(session, 'l');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
  await run(session, 'home');
  await run(session, 'h');
  assert.equal(session.status, 'first hunk');
  await run(session, 'end');
  await run(session, 'h');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row56'));
});

test('the arrows go to the previous and the next file', async (t) => {
  const { session } = await open(t, [4, 30, 55], 'vim');
  await run(session, 'up');
  assert.equal(session.status, 'first file');
  assert.equal(session.reviewPath, 'f.txt');
  await run(session, 'down');
  assert.equal(session.reviewPath, 'g.txt');
  assert.equal(session.status, '');
  assert.equal(rowsOf(session).length, 3);
  assert.equal(session.unitLine, lineOf(session, 'del', 'g1'));
  assert.equal(session.current().file.newPath, 'g.txt');
  assert.equal(counter(session), 'hunk 1/1');
  await run(session, 'down');
  assert.equal(session.status, 'last file');
  assert.equal(session.reviewPath, 'g.txt');
  await run(session, 'up');
  assert.equal(session.reviewPath, 'f.txt');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
  assert.equal(session.scroll, 0);
});

test('the default keymap: arrows step hunks, j and k lines', async (t) => {
  const { session } = await open(t);
  await run(session, 'right');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  await run(session, 'right');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row56'));
  await run(session, 'right');
  assert.equal(session.status, 'last hunk');
  await run(session, 'p', 'left');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
  await run(session, 'left');
  assert.equal(session.status, 'first hunk');
  await run(session, 'j');
  assert.equal(session.unitLine, lineOf(session, 'add', 'row5!'));
  await run(session, 'k', 'k');
  assert.equal(session.unitLine, lineOf(session, 'ctx', 'row4'));
  assert.equal(session.reviewPath, 'f.txt');
  await run(session, 'down');
  assert.equal(session.reviewPath, 'g.txt');
});

test('the default keymap leaves h and l alone', async (t) => {
  const { session } = await open(t);
  const at = session.unitLine;
  await run(session, 'l', 'h');
  assert.equal(session.unitLine, at);
  assert.equal(session.reviewPath, 'f.txt');
});

test('the vim keymap: j and k lines, h and l hunks', async (t) => {
  const { session } = await open(t, [4, 30, 55], 'vim');
  await run(session, 'j');
  assert.equal(session.unitLine, lineOf(session, 'add', 'row5!'));
  assert.equal(session.reviewPath, 'f.txt');
  await run(session, 'k');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
  await run(session, 'l');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  await run(session, 'G');
  assert.equal(session.unitLine, rowsOf(session).length - 1);
  await run(session, 'g', 'g');
  assert.equal(session.unitLine, 0);
});

test('page keys keep the cursor in the window', async (t) => {
  const { session } = await open(t);
  await run(session, 'home');
  await run(session, 'pageDown');
  assert.ok(session.unitLine > 0);
  assert.ok(frameText(session).includes('▸'), 'the cursor is on the page');
  assert.equal(counter(session), `hunk ${session.index + 1}/3`);
  const first = session.unitLine;
  for (let i = 0; i < 6; i++) await run(session, 'pageDown');
  session.draw();
  const { scroll, scrollMax, bodyH } = session.lastFrame;
  assert.equal(scroll, scrollMax);
  assert.ok(session.unitLine > first);
  assert.ok(session.unitLine >= scroll - 1);
  assert.ok(session.unitLine < scroll + bodyH);
  assert.equal(counter(session), `hunk ${session.index + 1}/3`);
  assert.ok(session.index >= 1);
  for (let i = 0; i < 6; i++) await run(session, 'pageUp');
  assert.equal(session.scroll, 0);
  assert.ok(session.unitLine < session.lastFrame.bodyH);
  assert.equal(counter(session), `hunk ${session.index + 1}/3`);
  await run(session, 'home');
  assert.equal(counter(session), 'hunk 1/3');
});

test('a click puts the cursor on a line and picks its hunk', async (t) => {
  const { session } = await open(t, [4, 30, 55]);
  await run(session, 'home');
  session.draw();
  const rows = session.lastFrame.rows.map(stripAnsi);
  const at = rows.findIndex((row) => /row3\b/.test(row));
  assert.ok(at > 0);
  click(session, 10, at + 1);
  assert.equal(session.unitLine, lineOf(session, 'ctx', 'row3'));
  assert.equal(session.index, 0);
  await run(session, 'end');
  session.draw();
  const down = session.lastFrame.rows.map(stripAnsi);
  const hit = down.findIndex((row) => /\+ row56!/.test(row));
  assert.ok(hit > 0);
  click(session, 12, hit + 1);
  assert.equal(session.unitLine, lineOf(session, 'add', 'row56!'));
  assert.equal(session.index, 2);
  assert.equal(counter(session), 'hunk 3/3');
});

test('the cursor stays in sight when the layout changes', async (t) => {
  const { repo, session } = await open(t);
  repo.write('f.txt', `${FAR.map((row) => `${row}!`).join('\n')}\n`);
  session.refreshFromRepo({ keepView: true });
  await idle(session);
  await run(session, 'home');
  for (let i = 0; i < 90; i++) press(session, 'j');
  await idle(session);
  assert.equal(session.unitLine, 90);
  await run(session, 'm');
  assert.equal(session.layout, 'side');
  session.draw();
  const { lineRows, scroll, bodyH } = session.lastFrame;
  const row = lineRows[session.unitLine] + 1;
  assert.ok(row >= scroll && row < scroll + bodyH, `${row} in ${scroll}`);
});

test('m switches between one column and side by side', async (t) => {
  const { session } = await open(t);
  await run(session, 'm');
  assert.equal(session.layout, 'side');
  assert.equal(session.status, 'side-by-side');
  const text = frameText(session);
  const pair = text.split('\n').find((row) => row.includes('- row5'));
  assert.match(pair, /- row5 +\+ row5!|- row5.*\+ row5!/);
  await run(session, 'j');
  assert.equal(session.unitLine, lineOf(session, 'add', 'row5!'));
  await run(session, 'right');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  assert.equal(counter(session), 'hunk 2/3');
  await run(session, 'm');
  assert.equal(session.layout, 'unified');
  await run(session, 'm');
  assert.equal(session.layout, 'side', 'mixed is not a layout of the file');
});

test('the side layout moves the cursor and marks both sides', async (t) => {
  const { session } = await open(t);
  await run(session, 'm', 'home');
  const first = frameText(session)
    .split('\n')
    .find((row) => row.includes('row1 '));
  assert.equal(first.split('▸').length - 1, 2);
  await run(session, 'j', 'j', 'j');
  assert.equal(session.unitLine, 3);
  const marked = frameText(session)
    .split('\n')
    .filter((row) => row.includes('▸'));
  assert.equal(marked.length, 1);
  assert.match(marked[0], /▸ row4\b/);
  await run(session, 'j');
  assert.equal(session.unitLine, 4);
  await run(session, 'j');
  assert.equal(
    session.unitLine,
    5,
    'a removed and an added line are two lines',
  );
});

test('a reload keeps the file, the cursor and the current hunk', async (t) => {
  const { session } = await open(t);
  await run(session, 'right');
  const at = session.unitLine;
  session.refreshFromRepo({ keepView: true });
  await idle(session);
  assert.equal(session.reviewPath, 'f.txt');
  assert.equal(session.unitLine, at);
  assert.equal(addedBy(session), 'row31!');
  session.index = 0;
  session.refreshFromRepo({ keepView: true });
  await idle(session);
  assert.equal(addedBy(session), 'row5!', 'the hunk the reload kept is shown');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row5'));
});

test('a binary file has no lines, the arrows still step files', async (t) => {
  const { repo, session } = await open(t);
  repo.write('b.bin', Buffer.from([1, 0, 2, 0, 3]).toString('latin1'));
  repo.git(['add', 'b.bin']);
  repo.git(['commit', '-m', 'bin']);
  repo.write('b.bin', Buffer.from([9, 0, 9, 0]).toString('latin1'));
  session.refreshFromRepo({ keepView: true });
  await idle(session);
  await run(session, 'down', 'down');
  assert.ok(session.items.some((item) => item.file.isBinary));
  assert.equal(session.pane, 'diff');
});

test('a commit shows the whole file, read only', async (t) => {
  const repo = makeRepo();
  repo.write('f.txt', `${FAR.join('\n')}\n`);
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  repo.write('f.txt', farText(4, 30, 55));
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'two']);
  const sha = repo.git(['rev-parse', 'HEAD']).trim();
  const session = await openRepoSession(repo.dir, {
    stdout: sink(),
    startPane: 'diff',
    rev: sha,
    revShort: sha.slice(0, 7),
  });
  t.after(() => {
    stopSession(session);
    repo.cleanup();
  });
  session.keymap = 'vim';
  assert.equal(session.pane, 'diff');
  assert.equal(rowsOf(session).length, 63);
  assert.equal(session.current().origin, 'commit');
  assert.equal(counter(session), 'hunk 1/3');
  await run(session, 'l');
  assert.equal(counter(session), 'hunk 2/3');
  assert.equal(addedBy(session), 'row31!');
  assert.match(frameText(session), /\+ row31!/);
  await run(session, 'end');
  assert.equal(counter(session), 'hunk 3/3');
  await run(session, 'h');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row56'));
  await run(session, 'h');
  assert.equal(session.unitLine, lineOf(session, 'del', 'row31'));
  const before = repo.git(['status', '--porcelain']);
  for (const key of ['a', 'u', 'delete']) {
    await run(session, key);
    assert.equal(session.status, 'read only', key);
  }
  assert.equal(repo.git(['status', '--porcelain']), before);
  assert.equal(repo.read('f.txt'), farText(4, 30, 55));
  assert.equal(session.items.length, 3);
});

// A repository that cannot give the text of a file: a change that is not on
// disk, as a pull request is
const later = (name) => {
  const item = sampleItem(name);
  item.blockId = 1;
  item.hunk = {
    ...item.hunk,
    newStart: 20,
    header: '@@ -20,1 +20,1 @@',
    lines: [
      { type: 'ctx', text: 'mid', noNl: false, blockId: null },
      ...item.hunk.lines.map((line) => ({ ...line, blockId: 1 })),
    ],
  };
  return item;
};

test('a file that is not on disk shows the lines of its hunks', async () => {
  const items = [sampleItem('a.js', 'pr'), later('a.js')];
  items[1].origin = 'pr';
  const { session, repo } = await openSession(items, {
    sourceLabel: '#7',
    change: { source: 'pr', repository: 'acme/app', title: 'T', number: 7 },
  });
  repo.fileText = () => {
    throw new Error('not here');
  };
  session.keymap = 'vim';
  session.reads.keepText('a.js', '');
  const rows = rowsOf(session);
  assert.deepEqual(
    rows.map((row) => `${row.type}:${row.text}`),
    ['del:a', 'add:b', 'ctx:mid', 'del:a', 'add:b'],
  );
  assert.equal(counter(session), 'hunk 1/2');
  const text = frameText(session);
  assert.match(text, /- a/);
  assert.match(text, /\+ b/);
  await run(session, 'l');
  assert.equal(session.index, 1);
  assert.equal(counter(session), 'hunk 2/2');
  await run(session, 'l');
  assert.equal(session.status, 'last hunk');
  await run(session, 'a');
  assert.equal(session.status, 'read only');
  assert.equal(repo.added.length, 0);
});

test('an empty answer for the text falls back to the hunks too', async () => {
  const { session, repo } = await openSession([sampleItem('a.js')]);
  repo.fileBodies['a.js'] = '';
  session.reads.keepText('a.js', '');
  assert.deepEqual(
    rowsOf(session).map((row) => row.type),
    ['del', 'add'],
  );
  assert.equal(counter(session), 'hunk 1/1');
  await run(session, 'j');
  assert.equal(session.unitLine, 1);
  await run(session, 'j');
  assert.equal(session.unitLine, 1);
});
