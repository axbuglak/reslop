'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { makeRepo, sessionFor, stopSession, press } = require('../helpers.js');
const { openRepoSession, sink } = require('../helpers.js');
const { showFile } = require('../../lib/session/unit.js');

const BASE = 'l1\nAAA\nl3\nBBB\nl5\nCCC\nl7\n';
const EDIT = 'l1\naaa\nl3\nbbb\nl5\nccc\nl7\n';

// A repository with committed files, then a change, run through a session
const withSession = async (t, files, change) => {
  const repo = makeRepo();
  for (const [rel, text] of Object.entries(files)) repo.write(rel, text);
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  change(repo);
  const session = await sessionFor(repo.dir);
  t.after(() => {
    stopSession(session);
    repo.cleanup();
  });
  return { repo, session };
};

const edited = (t) =>
  withSession(t, { 'f.txt': BASE }, (repo) => repo.write('f.txt', EDIT));

const addedText = (session) => {
  const item = session.current();
  const lines = item.hunk.lines.filter((line) => line.type === 'add');
  return lines
    .filter((line) => line.blockId === item.blockId)
    .map((line) => line.text)
    .join('');
};

const run = async (session, ...keys) => {
  for (const key of keys) {
    press(session, key);
    await session.ops.idle();
  }
};

const reload = async (session) => {
  session.refreshFromRepo({ keepView: true });
  await session.ops.idle();
};

const origins = (session) => session.items.map((item) => item.origin);

const porcelain = (repo) => repo.git(['status', '--porcelain']);

test('a stages each change and the cursor moves on to the next', async (t) => {
  const { repo, session } = await edited(t);
  assert.equal(session.items.length, 3);
  assert.equal(session.index, 0);
  await run(session, 'a');
  assert.equal(session.index, 1);
  assert.deepEqual(origins(session), ['staged', 'unstaged', 'unstaged']);
  assert.match(repo.git(['diff', '--cached']), /\+aaa/);
  await run(session, 'a', 'a');
  assert.equal(session.index, 2);
  assert.deepEqual(origins(session), ['staged', 'staged', 'staged']);
  assert.equal(repo.git(['diff']), '');
});

test('u unstages each change and the cursor moves on', async (t) => {
  const { repo, session } = await edited(t);
  repo.git(['add', 'f.txt']);
  await reload(session);
  assert.deepEqual(origins(session), ['staged', 'staged', 'staged']);
  await run(session, 'a');
  assert.equal(session.status, '');
  assert.equal(session.index, 0);
  await run(session, 'u');
  assert.equal(session.index, 1);
  assert.deepEqual(origins(session), ['unstaged', 'staged', 'staged']);
  assert.doesNotMatch(repo.git(['diff', '--cached']), /\+aaa/);
  assert.match(repo.git(['diff', '--cached']), /\+bbb/);
  await run(session, 'u');
  assert.equal(session.index, 2);
});

test('u on an unstaged change does nothing', async (t) => {
  const { repo, session } = await edited(t);
  await run(session, 'u');
  assert.equal(session.status, '');
  assert.equal(session.index, 0);
  assert.equal(repo.git(['diff', '--cached']), '');
});

test('delete discards the change and lands on the one after', async (t) => {
  const { repo, session } = await edited(t);
  session.index = 1;
  await run(session, 'delete');
  assert.equal(session.items.length, 2);
  assert.equal(repo.read('f.txt'), 'l1\naaa\nl3\nBBB\nl5\nccc\nl7\n');
  assert.equal(session.index, 1);
  assert.equal(addedText(session), 'ccc');
});

test('delete on the last change lands on the one before', async (t) => {
  const { repo, session } = await edited(t);
  session.index = 2;
  await run(session, 'delete');
  assert.equal(repo.read('f.txt'), 'l1\naaa\nl3\nbbb\nl5\nCCC\nl7\n');
  assert.equal(session.index, 1);
  assert.equal(addedText(session), 'bbb');
});

test('delete on a staged change restores it from HEAD', async (t) => {
  const { repo, session } = await edited(t);
  repo.git(['add', 'f.txt']);
  await reload(session);
  session.index = 1;
  await run(session, 'delete');
  assert.equal(repo.read('f.txt'), 'l1\naaa\nl3\nBBB\nl5\nccc\nl7\n');
  assert.equal(session.items.length, 2);
  assert.equal(addedText(session), 'ccc');
  assert.doesNotMatch(repo.git(['diff', '--cached']), /bbb/);
});

test('an untracked file is staged, unstaged and discarded', async (t) => {
  const { repo, session } = await withSession(t, { 'f.txt': BASE }, (r) =>
    r.write('n.txt', 'new\nfile\n'),
  );
  assert.equal(session.current().file.isNew, true);
  await run(session, 'a');
  assert.match(porcelain(repo), /A {2}n\.txt/);
  await run(session, 'u');
  assert.match(porcelain(repo), /\?\? n\.txt/);
  await run(session, 'D');
  assert.equal(session.mode, 'confirmDiscard');
  await run(session, 'y');
  assert.equal(repo.exists('n.txt'), false);
  assert.equal(porcelain(repo), '');
});

test('delete drops an untracked file at the block', async (t) => {
  const { repo, session } = await withSession(t, { 'f.txt': BASE }, (r) =>
    r.write('n.txt', 'new\n'),
  );
  await run(session, 'delete');
  assert.equal(repo.exists('n.txt'), false);
});

test('a deleted file: stage, unstage, restore, discard', async (t) => {
  const files = { 'f.txt': BASE, 'g.txt': 'g\n' };
  const { repo, session } = await withSession(t, files, (r) =>
    fs.rmSync(path.join(r.dir, 'f.txt')),
  );
  assert.equal(session.current().file.isDeleted, true);
  await run(session, 'a');
  assert.match(porcelain(repo), /D {2}f\.txt/);
  await run(session, 'u');
  assert.match(porcelain(repo), / D f\.txt/);
  await run(session, 'delete');
  assert.equal(repo.read('f.txt'), BASE);
  fs.rmSync(path.join(repo.dir, 'f.txt'));
  await reload(session);
  await run(session, 'D', 'y');
  assert.equal(repo.read('f.txt'), BASE);
  assert.equal(porcelain(repo), '');
});

test('a binary file: stage, unstage, restore, discard', async (t) => {
  const first = Buffer.from([1, 0, 2, 0, 3]);
  const { repo, session } = await withSession(t, { 'f.txt': BASE }, () => {});
  const abs = path.join(repo.dir, 'b.bin');
  fs.writeFileSync(abs, first);
  repo.git(['add', 'b.bin']);
  repo.git(['commit', '-m', 'bin']);
  fs.writeFileSync(abs, Buffer.from([9, 0, 9, 0]));
  await reload(session);
  assert.equal(session.current().file.isBinary, true);
  await run(session, 'a');
  assert.match(porcelain(repo), /M {2}b\.bin/);
  await run(session, 'u');
  assert.match(porcelain(repo), / M b\.bin/);
  await run(session, 'delete');
  assert.deepEqual([...fs.readFileSync(abs)], [...first]);
  fs.writeFileSync(abs, Buffer.from([7, 0, 7]));
  await reload(session);
  await run(session, 'D', 'y');
  assert.deepEqual([...fs.readFileSync(abs)], [...first]);
  assert.equal(porcelain(repo), '');
});

test('D drops staged and unstaged changes, then the next file', async (t) => {
  const files = { 'f.txt': BASE, 'g.txt': 'g\n' };
  const { repo, session } = await withSession(t, files, (r) => {
    r.write('f.txt', EDIT);
    r.git(['add', 'f.txt']);
    r.write('f.txt', `${EDIT}more\n`);
    r.write('g.txt', 'G\n');
  });
  assert.equal(session.current().file.newPath, 'f.txt');
  await run(session, 'D', 'y');
  assert.equal(repo.read('f.txt'), BASE);
  assert.equal(porcelain(repo), ' M g.txt\n');
  assert.equal(session.current().file.newPath, 'g.txt');
});

test('n keeps the file when the prompt is refused', async (t) => {
  const { repo, session } = await edited(t);
  await run(session, 'D', 'n');
  assert.equal(repo.read('f.txt'), EDIT);
  assert.equal(session.mode, 'review');
});

test('-r discards nothing and stages nothing', async (t) => {
  const repo = makeRepo();
  repo.write('f.txt', BASE);
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  repo.write('f.txt', EDIT);
  const session = await openRepoSession(repo.dir, {
    stdout: sink(),
    startPane: 'diff',
    readOnly: true,
  });
  t.after(() => {
    stopSession(session);
    repo.cleanup();
  });
  for (const key of ['a', 'u', 'delete', 'D', 'y']) await run(session, key);
  assert.equal(session.mode, 'review');
  assert.equal(repo.read('f.txt'), EDIT);
  assert.equal(repo.git(['diff', '--cached']), '');
});

test('D in the file view goes back to the list when clean', async (t) => {
  const files = { 'f.txt': BASE, 'g.txt': 'g\n' };
  const { repo, session } = await withSession(t, files, (r) => {
    r.write('f.txt', EDIT);
    r.write('g.txt', 'G\n');
  });
  await showFile(session, session.fileList()[0]);
  assert.equal(session.nav.pane, 'unit');
  await run(session, 'D', 'y');
  assert.equal(repo.read('f.txt'), BASE);
  assert.equal(session.nav.pane, 'files');
  assert.equal(session.fileCursorEntry().path, 'g.txt');
});

const FAR = Array.from({ length: 40 }, (_, i) => `row${i + 1}`);

const farEdit = (...changes) => {
  const rows = [...FAR];
  for (const at of changes) rows[at] = `${rows[at]}!`;
  return `${rows.join('\n')}\n`;
};

test('the file view steps hunk by hunk through a, u and delete', async (t) => {
  const files = { 'f.txt': `${FAR.join('\n')}\n` };
  const { repo, session } = await withSession(t, files, (r) =>
    r.write('f.txt', farEdit(1, 20, 38)),
  );
  assert.equal(session.items.length, 3);
  await showFile(session, session.fileList()[0]);
  assert.equal(session.nav.pane, 'unit');
  assert.equal(session.index, 0);
  await run(session, 'a');
  assert.equal(session.index, 1);
  assert.equal(session.items[0].origin, 'staged');
  assert.match(repo.git(['diff', '--cached']), /row2!/);
  await run(session, 'delete');
  assert.equal(session.nav.pane, 'unit');
  assert.equal(repo.read('f.txt'), farEdit(1, 38));
  assert.equal(session.items.length, 2);
  assert.equal(session.index, 1);
  assert.match(addedText(session), /row39!/);
  await run(session, 'left');
  assert.equal(session.index, 0);
  await run(session, 'u');
  assert.equal(session.items[0].origin, 'unstaged');
  assert.equal(session.index, 1);
  assert.equal(repo.git(['diff', '--cached']), '');
});
