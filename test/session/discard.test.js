'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { CONFIRM, confirmPrefix } = require('../../lib/input/actions.js');
const { dimFooterActions } = require('../../lib/render/footer.js');
const { press, rightClick } = require('../helpers.js');
const {
  sampleItem,
  openSession,
  clickFooter,
} = require('../session-helpers.js');

const three = () => [
  sampleItem('a.js'),
  sampleItem('b.js'),
  sampleItem('c.js'),
];

const names = (session) => session.items.map((item) => item.file.newPath);

const inFiles = async (items = three(), extra = {}) => {
  const opened = await openSession(items, extra);
  opened.session.pane = 'files';
  return opened;
};

test('D in the files pane names the file and waits for y', async () => {
  const { session, repo } = await inFiles();
  press(session, 'down');
  press(session, 'D');
  assert.equal(session.mode, 'confirmDiscard');
  const view = session.view();
  assert.equal(view.dropName, 'b.js');
  const prompt = confirmPrefix(CONFIRM.confirmDiscard, view);
  assert.equal(prompt, ' discard all changes in b.js?');
  await session.ops.idle();
  assert.deepEqual(repo.discarded, []);
  press(session, 'y');
  await session.ops.idle();
  assert.deepEqual(repo.discarded, ['b.js']);
  assert.equal(session.mode, 'review');
  assert.equal(session.status, 'discarded');
  assert.deepEqual(names(session), ['a.js', 'c.js']);
  assert.equal(session.fileCursorEntry().path, 'c.js');
});

test('n and escape leave the file as it was', async () => {
  const { session, repo } = await inFiles();
  press(session, 'D', 'n');
  assert.equal(session.mode, 'review');
  press(session, 'D', 'escape');
  assert.equal(session.mode, 'review');
  press(session, 'D', 'x');
  assert.equal(session.mode, 'confirmDiscard');
  press(session, 'n');
  await session.ops.idle();
  assert.deepEqual(repo.discarded, []);
  assert.equal(names(session).length, 3);
});

test('D in the diff pane discards the file of the block', async () => {
  const { session, repo } = await openSession(three());
  session.index = 1;
  press(session, 'D');
  assert.equal(session.view().dropName, 'b.js');
  press(session, 'y');
  await session.ops.idle();
  assert.deepEqual(repo.discarded, ['b.js']);
  assert.equal(session.current().file.newPath, 'c.js');
});

test('the cursor goes back when the last file is discarded', async () => {
  const { session } = await openSession(three());
  session.index = 2;
  press(session, 'D', 'y');
  await session.ops.idle();
  assert.deepEqual(names(session), ['a.js', 'b.js']);
  assert.equal(session.current().file.newPath, 'b.js');
});

test('discarding a file drops all of its blocks, staged too', async () => {
  const staged = sampleItem('a.js', 'staged');
  const { session, repo } = await openSession([staged, sampleItem('a.js')]);
  press(session, 'D', 'y');
  await session.ops.idle();
  assert.deepEqual(repo.discarded, ['a.js']);
  assert.equal(session.items.length, 0);
});

test('D does nothing while several files are picked', async () => {
  const { session, repo } = await inFiles();
  press(session, 'shift-down');
  assert.equal(session.nav.multiselect, true);
  press(session, 'D');
  assert.equal(session.mode, 'review');
  assert.deepEqual(repo.discarded, []);
});

test('D does nothing on the tasks screen', async () => {
  const { session, repo } = await inFiles();
  session.dispatch('tasks');
  session.dispatch('discardFile');
  assert.notEqual(session.mode, 'confirmDiscard');
  assert.deepEqual(repo.discarded, []);
});

test('-r never discards, and the buttons are dimmed', async () => {
  const opened = await inFiles(three(), { readOnly: true });
  const { session, repo } = opened;
  press(session, 'D');
  assert.equal(session.status, 'read only');
  assert.equal(session.mode, 'review');
  session.dispatch('discardFile');
  assert.equal(session.mode, 'review');
  assert.deepEqual(repo.discarded, []);
  const off = dimFooterActions(session.view());
  for (const id of ['add', 'unstage', 'revert', 'discardFile']) {
    assert.ok(off.includes(id), id);
  }
});

test('a commit view and a pull request never discard', async () => {
  const commit = await openSession([sampleItem('c.js', 'commit')]);
  commit.session.revShort = '7ac260c';
  press(commit.session, 'D');
  assert.equal(commit.session.status, 'read only');
  assert.equal(commit.session.mode, 'review');
  const pr = await openSession([sampleItem('p.js', 'pr')], {
    sourceLabel: '#12',
    change: { source: 'pr', repository: 'a/b', title: 'T', number: 12 },
  });
  assert.equal(pr.session.capabilities.changes, false);
  press(pr.session, 'D');
  assert.equal(pr.session.status, 'read only');
  assert.equal(pr.session.mode, 'review');
  assert.deepEqual(pr.repo.discarded, []);
  assert.ok(dimFooterActions(pr.session.view()).includes('discardFile'));
});

test('the footer offers Discard and the button asks first', async () => {
  const { session, repo } = await inFiles();
  session.draw();
  const ids = session.lastFrame.buttons.map((hit) => hit.id);
  assert.ok(ids.includes('discardFile'));
  assert.equal(dimFooterActions(session.view()).includes('discardFile'), false);
  clickFooter(session, 'discardFile');
  assert.equal(session.mode, 'confirmDiscard');
  assert.deepEqual(repo.discarded, []);
  press(session, 'y');
  await session.ops.idle();
  assert.deepEqual(repo.discarded, ['a.js']);
});

test('the diff footer dims Discard when there is no block', async () => {
  const { session } = await openSession(three());
  session.draw();
  assert.ok(session.lastFrame.buttons.some((h) => h.id === 'discardFile'));
  assert.equal(dimFooterActions(session.view()).includes('discardFile'), false);
  const empty = await openSession([]);
  const off = dimFooterActions(empty.session.view());
  assert.ok(off.includes('discardFile'));
});

test('the context menu lists Discard, off in -r', async () => {
  const { session } = await inFiles();
  session.draw();
  rightClick(session, 10, session.lastFrame.fileHits[0].y);
  const menu = session.nav.contextMenu;
  assert.ok(menu.actions.includes('discardFile'));
  assert.equal(menu.disabled.includes('discardFile'), false);
  press(session, 'escape');
  const locked = await inFiles(three(), { readOnly: true });
  locked.session.draw();
  rightClick(locked.session, 10, locked.session.lastFrame.fileHits[0].y);
  assert.ok(locked.session.nav.contextMenu.disabled.includes('discardFile'));
});
