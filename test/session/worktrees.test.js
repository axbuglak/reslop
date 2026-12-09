'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { makeRepo, openRepoSession } = require('../helpers.js');

const showWorktree = async (ui, dir) => {
  ui.retarget({ cwd: dir, repoName: path.basename(dir), pane: 'dashboard' });
  await ui.ensureRepo();
  await ui.openLoad();
};

test('test runs stay with the worktree they were started in', async () => {
  const repo = makeRepo();
  repo.write('a.js', 'ok\n');
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  const other = `${repo.dir}-other`;
  repo.git(['worktree', 'add', '-b', 'other', other]);
  const ui = await openRepoSession(repo.dir);
  try {
    const run = { id: 1, status: 'running', top: ui.top, child: null };
    ui.npm.runs.push(run);
    await showWorktree(ui, other);
    assert.equal(ui.npm.runs.length, 0);
    assert.equal(ui.npm.running, true);
    assert.equal(ui.npm.liveByRoot().get(run.top), 1);
    assert.equal(ui.npm.viewing, false);
    ui.npm.runs.push({ id: 2, status: 'exited', top: ui.top, child: null });
    await showWorktree(ui, repo.dir);
    assert.equal(ui.npm.runs.length, 1);
    assert.equal(ui.npm.runs[0], run);
    run.status = 'exited';
    assert.equal(ui.npm.running, false);
  } finally {
    ui.npm.reset();
    repo.cleanup();
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test('plans and reviews are saved in the worktree that is shown', async () => {
  const repo = makeRepo();
  repo.write('a.js', 'ok\n');
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'init']);
  const other = `${repo.dir}-other`;
  repo.git(['worktree', 'add', '-b', 'other', other]);
  fs.writeFileSync(path.join(other, 'a.js'), 'changed\n');
  const ui = await openRepoSession(other);
  try {
    assert.equal(ui.items.length > 0, true);
    ui.initReview();
    ui.review.store.addTask('TODOs', 'only here', false, 'backlog');
    ui.flushReview(true);
    assert.equal(fs.existsSync(path.join(other, '.plan')), true);
    assert.equal(fs.existsSync(path.join(repo.dir, '.plan')), false);
  } finally {
    repo.cleanup();
    fs.rmSync(other, { recursive: true, force: true });
  }
});
