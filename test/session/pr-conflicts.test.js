'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { Session } = require('../../lib/session/session.js');
const { createGitRepo } = require('../../lib/git/git.js');
const { worktreeFile, mergeDir } = require('../../lib/git/merge.js');
const { startMerge } = require('../../lib/git/merge.js');
const helpers = require('../helpers.js');
const { press, frameText, waitUntil, gitIn } = helpers;
const { scene, snapshot, refList } = require('../merge-helpers.js');

const row = (extra = {}) => ({
  id: 1,
  number: 1,
  title: 'change one',
  author: 'ada',
  head: 'feature',
  base: 'main',
  draft: false,
  state: 'open',
  updated: Date.parse('2025-01-01T00:00:00.000Z'),
  url: 'https://github.com/acme/widgets/pull/1',
  conflict: 'conflicts',
  host: 'github',
  fork: false,
  headRepo: 'acme/widgets',
  ...extra,
});

// A session on a repository whose origin is a bare folder, with the list of
// pull requests already there
const start = async (t, options = {}) => {
  const place = scene(t, options);
  if (options.prepare) options.prepare(place.repo);
  const stdout = { isTTY: false, columns: 100, rows: 30, write: () => true };
  const ui = new Session({
    cwd: place.repo.dir,
    stdout,
    repo: createGitRepo(),
    color: false,
    startPane: 'dashboard',
    readOnly: options.readOnly === true,
    prInfo: options.child ? row(options.row) : null,
  });
  await ui.ensureRepo();
  await ui.loadReady();
  ui.uiOpen = true;
  ui.prs.data = { rows: [row(options.row)], more: false };
  if (!options.child) ui.nav.openList('prs');
  t.after(() => ui.ops.idle());
  return { ui, ...place };
};

const settle = async (ui) => {
  await ui.ops.idle();
  await ui.ops.idle();
};

// R on the list, then the screen of the conflicts
const resolving = async (t, options = {}) => {
  const run = await start(t, options);
  press(run.ui, 'R');
  await waitUntil(() => run.ui.pane === 'conflicts');
  await settle(run.ui);
  return run;
};

const workText = (ui, rel) =>
  fs.readFileSync(worktreeFile(ui.conflicts.work.dir, rel), 'utf8');

const fileAt = (ui, rel) =>
  ui.conflicts.work.files.findIndex((file) => file.path === rel);

const open = async (ui, rel) => {
  ui.conflicts.work.cursor = fileAt(ui, rel);
  press(ui, 'enter');
  await settle(ui);
};

const take = async (ui, key) => {
  press(ui, key);
  await settle(ui);
};

const resolveAll = async (ui) => {
  const sides = { 'a.txt': '2', 'b.txt': '1', 'img.bin': '1' };
  for (const rel of ['a.txt', 'b.txt', 'img.bin', 'gone.txt', 'kept.txt']) {
    ui.conflicts.work.cursor = fileAt(ui, rel);
    await take(ui, sides[rel] ?? '1');
  }
};

const origin = (run, branch) =>
  gitIn(run.bare, ['rev-parse', branch]).toString().trim();

test('R on the list fetches the pull request and lists files', async (t) => {
  const { ui } = await resolving(t);
  const text = frameText(ui);
  assert.match(text, /conflicts #1/);
  assert.match(text, /a\.txt\s+1 left/);
  assert.match(text, /b\.txt\s+2 left/);
  assert.match(text, /img\.bin\s+binary: take a side/);
  assert.match(text, /gone\.txt\s+deleted by the base/);
  assert.match(text, /kept\.txt\s+deleted by the PR/);
  assert.ok(fs.existsSync(mergeDir(ui.top, 1)));
});

test('the list of files shows the keys of the pane', async (t) => {
  const { ui } = await resolving(t);
  const text = frameText(ui);
  assert.match(text, /1 PR side/);
  assert.match(text, /2 base side/);
  assert.match(text, /enter open/);
});

test('enter shows the file with its markers and the block', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'a.txt');
  const text = frameText(ui);
  assert.match(text, /conflicts #1 a\.txt/);
  assert.match(text, /<<<<<<< /);
  assert.match(text, /pr two/);
  assert.match(text, /base two/);
  assert.match(text, />>>>>>> /);
  assert.match(text, /e edit/);
});

test('1 takes the PR side of the block and stages the file', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'a.txt');
  await take(ui, '1');
  assert.equal(ui.conflicts.work.view, 'files');
  assert.match(frameText(ui), /a\.txt\s+resolved/);
  const text = workText(ui, 'a.txt');
  assert.ok(text.includes('pr two'));
  assert.ok(!text.includes('base two'));
  assert.ok(!text.includes('<<<<<<<'));
});

test('2 takes the base side of the block', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'a.txt');
  await take(ui, '2');
  const text = workText(ui, 'a.txt');
  assert.ok(text.includes('base two'));
  assert.ok(!text.includes('pr two'));
});

test('3 keeps both sides, the PR first, and 4 the base first', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'a.txt');
  await take(ui, '3');
  const both = workText(ui, 'a.txt');
  assert.ok(both.indexOf('pr two') < both.indexOf('base two'));
  await open(ui, 'b.txt');
  await take(ui, '4');
  assert.equal(ui.conflicts.work.view, 'file');
  await take(ui, '4');
  const other = workText(ui, 'b.txt');
  assert.ok(other.indexOf('base two') < other.indexOf('pr two'));
  assert.ok(other.indexOf('base eight') < other.indexOf('pr eight'));
});

test('a file with two blocks stays until the last is taken', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'b.txt');
  await take(ui, '1');
  assert.equal(ui.conflicts.work.view, 'file');
  assert.equal(ui.conflicts.work.file.spans.length, 1);
  await take(ui, '2');
  assert.equal(ui.conflicts.work.view, 'files');
  const text = workText(ui, 'b.txt');
  assert.ok(text.includes('pr two'));
  assert.ok(text.includes('base eight'));
  assert.ok(!text.includes('pr eight'));
});

test('n and p move between the blocks of a file', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'b.txt');
  const first = ui.conflicts.work.file.cursor;
  press(ui, 'n');
  assert.equal(ui.conflicts.work.file.block, 1);
  assert.ok(ui.conflicts.work.file.cursor > first);
  press(ui, 'p');
  assert.equal(ui.conflicts.work.file.block, 0);
  assert.equal(ui.conflicts.work.file.cursor, first);
});

test('escape in a file goes back to the list of files', async (t) => {
  const { ui } = await resolving(t);
  await open(ui, 'a.txt');
  press(ui, 'escape');
  assert.equal(ui.conflicts.work.view, 'files');
  assert.equal(ui.pane, 'conflicts');
});

test('e hands the file at the marker line to the editor', async (t) => {
  const { ui } = await resolving(t);
  const plans = [];
  ui.external.wants = () => true;
  ui.external.runPlan = async (plan) => {
    plans.push(plan);
    fs.writeFileSync(plan.file, 'by hand\n');
    return { name: 'nvim', outcome: { code: 0 } };
  };
  await open(ui, 'a.txt');
  press(ui, 'e');
  await waitUntil(() => plans.length === 1);
  await settle(ui);
  assert.equal(plans[0].file, worktreeFile(ui.conflicts.work.dir, 'a.txt'));
  assert.equal(plans[0].line, 2);
  assert.equal(plans[0].readOnly, false);
  assert.match(frameText(ui), /a\.txt\s+resolved/);
});

test('an edit that leaves a marker keeps the file open', async (t) => {
  const { ui } = await resolving(t);
  ui.external.wants = () => true;
  ui.external.runPlan = async () => ({ name: 'nvim', outcome: { code: 0 } });
  await open(ui, 'a.txt');
  press(ui, 'e');
  await settle(ui);
  assert.equal(ui.conflicts.work.view, 'file');
  assert.equal(ui.conflicts.work.files[fileAt(ui, 'a.txt')].resolved, false);
});

test('e without nvim or vim says what to set', async (t) => {
  const { ui } = await resolving(t);
  ui.external.wants = () => false;
  ui.external.takeNotice = () => '';
  await open(ui, 'a.txt');
  press(ui, 'e');
  assert.match(ui.status, /editor\.program/);
});

test('1 and 2 in the list take a side of a whole file', async (t) => {
  const { ui } = await resolving(t);
  ui.conflicts.work.cursor = fileAt(ui, 'img.bin');
  await take(ui, '1');
  assert.match(frameText(ui), /img\.bin\s+resolved/);
  ui.conflicts.work.cursor = fileAt(ui, 'kept.txt');
  await take(ui, '1');
  assert.ok(!fs.existsSync(worktreeFile(ui.conflicts.work.dir, 'kept.txt')));
  ui.conflicts.work.cursor = fileAt(ui, 'gone.txt');
  await take(ui, '2');
  assert.ok(!fs.existsSync(worktreeFile(ui.conflicts.work.dir, 'gone.txt')));
});

test('3 on a file that is not text says it has two sides only', async (t) => {
  const { ui } = await resolving(t);
  ui.conflicts.work.cursor = fileAt(ui, 'img.bin');
  await take(ui, '3');
  assert.match(ui.status, /only a PR side and a base side/);
  assert.match(frameText(ui), /img\.bin\s+binary/);
});

test('3 in the list keeps both sides of each block of a file', async (t) => {
  const { ui } = await resolving(t);
  ui.conflicts.work.cursor = fileAt(ui, 'b.txt');
  await take(ui, '3');
  const text = workText(ui, 'b.txt');
  assert.ok(text.includes('pr eight'));
  assert.ok(text.includes('base eight'));
  assert.match(frameText(ui), /b\.txt\s+resolved/);
});

test('the last conflict leads to the commit, then the push', async (t) => {
  const run = await resolving(t);
  const { ui } = run;
  const before = origin(run, 'feature');
  await resolveAll(ui);
  assert.equal(ui.conflicts.work.view, 'done');
  assert.match(ui.status, /no conflict is left/);
  assert.match(frameText(ui), /M a\.txt/);
  press(ui, 'enter');
  assert.equal(ui.mode, 'confirmPrCommit');
  assert.match(frameText(ui), /commit the merge #1/);
  press(ui, 'y');
  await waitUntil(() => ui.mode === 'confirmPrPush');
  assert.match(frameText(ui), /push to origin\/feature\?/);
  assert.equal(origin(run, 'feature'), before);
  press(ui, 'y');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.match(ui.status, /pushed to origin\/feature/);
  assert.notEqual(origin(run, 'feature'), before);
  const parents = gitIn(run.bare, [
    'rev-list',
    '--parents',
    '-n',
    '1',
    'feature',
  ]);
  assert.equal(parents.toString().trim().split(' ').length, 3);
  assert.ok(!fs.existsSync(mergeDir(ui.top, 1)));
  assert.equal(refList(run.repo), '');
  assert.match(
    run.repo.git(['branch', '--list', 'reslop/pr-1']),
    /reslop\/pr-1/,
  );
});

test('n at the push question keeps the merge and sends nothing', async (t) => {
  const run = await resolving(t);
  const { ui } = run;
  const before = origin(run, 'feature');
  await resolveAll(ui);
  press(ui, 'enter', 'y');
  await waitUntil(() => ui.mode === 'confirmPrPush');
  press(ui, 'n');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.match(ui.status, /merged on reslop\/pr-1, not pushed/);
  assert.equal(origin(run, 'feature'), before);
  assert.ok(!fs.existsSync(mergeDir(ui.top, 1)));
  assert.match(run.repo.git(['branch', '--list', 'reslop/pr-1']), /reslop/);
});

test('escape at the push question sends nothing either', async (t) => {
  const run = await resolving(t);
  const { ui } = run;
  const before = origin(run, 'feature');
  await resolveAll(ui);
  press(ui, 'enter', 'y');
  await waitUntil(() => ui.mode === 'confirmPrPush');
  press(ui, 'escape');
  await waitUntil(() => ui.pane === 'prs');
  assert.equal(origin(run, 'feature'), before);
});

test('n at the commit question leaves the merge uncommitted', async (t) => {
  const { ui, repo } = await resolving(t);
  await resolveAll(ui);
  press(ui, 'enter', 'n');
  assert.equal(ui.mode, 'review');
  assert.equal(ui.conflicts.work.view, 'done');
  const dir = ui.conflicts.work.dir;
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
  assert.equal(
    repo.git(['rev-parse', 'HEAD']),
    repo.git(['rev-parse', 'main']),
  );
});

test('a pull request from a fork is never pushed to', async (t) => {
  const run = await resolving(t, { row: { fork: true, headRepo: 'bob/w' } });
  const { ui } = run;
  const before = origin(run, 'feature');
  await resolveAll(ui);
  press(ui, 'enter', 'y');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.notEqual(ui.mode, 'confirmPrPush');
  assert.match(ui.status, /the head is in a fork/);
  assert.equal(origin(run, 'feature'), before);
  assert.match(run.repo.git(['branch', '--list', 'reslop/pr-1']), /reslop/);
});

test('the base branch is never pushed to', async (t) => {
  const run = await resolving(t, { row: { head: 'main' } });
  const { ui } = run;
  const before = origin(run, 'main');
  await resolveAll(ui);
  press(ui, 'enter', 'y');
  await waitUntil(() => ui.mode === 'confirmPrPush');
  press(ui, 'y');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.match(ui.status, /push failed/);
  assert.equal(origin(run, 'main'), before);
});

test('escape on the list drops the merge when none is done', async (t) => {
  const { ui, repo } = await resolving(t);
  press(ui, 'escape');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.match(ui.status, /merge dropped/);
  assert.ok(!fs.existsSync(mergeDir(ui.top, 1)));
  assert.equal(refList(repo), '');
  assert.equal(repo.git(['branch', '--list', 'reslop/pr-1']), '');
});

test('escape asks first when a file is resolved', async (t) => {
  const { ui, repo } = await resolving(t);
  ui.conflicts.work.cursor = fileAt(ui, 'img.bin');
  await take(ui, '1');
  press(ui, 'escape');
  assert.equal(ui.mode, 'confirmPrAbort');
  assert.match(frameText(ui), /drop the merge, 1 resolved file\?/);
  press(ui, 'n');
  assert.equal(ui.pane, 'conflicts');
  assert.ok(fs.existsSync(mergeDir(ui.top, 1)));
  press(ui, 'escape', 'y');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.ok(!fs.existsSync(mergeDir(ui.top, 1)));
  assert.equal(refList(repo), '');
});

test('a clean merge goes straight to the commit', async (t) => {
  const prepare = (repo) => {
    repo.git(['checkout', '-b', 'clean', 'HEAD~1']);
    repo.write('extra.txt', 'extra\n');
    repo.git(['add', 'extra.txt']);
    repo.git(['commit', '-m', 'extra']);
    repo.git(['push', 'origin', 'clean:refs/pull/3/head']);
    repo.git(['checkout', 'main']);
  };
  const { ui } = await start(t, { prepare });
  ui.prs.data = { rows: [row({ number: 3, head: 'clean' })], more: false };
  press(ui, 'R');
  await waitUntil(() => ui.conflicts.work?.view === 'done', 3000);
  assert.match(ui.status, /no conflict is left/);
  await settle(ui);
  assert.equal(ui.pane, 'conflicts');
  assert.match(frameText(ui), /M a\.txt/);
  assert.match(frameText(ui), /D gone\.txt/);
});

test('a pull request the base already has leaves nothing', async (t) => {
  const { ui, repo } = await start(t);
  repo.git(['push', 'origin', 'main:refs/pull/4/head']);
  ui.prs.data = { rows: [row({ number: 4, head: 'main' })], more: false };
  press(ui, 'R');
  await waitUntil(() => /has the base already/.test(ui.status));
  await settle(ui);
  assert.equal(ui.pane, 'prs');
  assert.ok(!fs.existsSync(mergeDir(ui.top, 4)));
  assert.equal(refList(repo), '');
});

test('work that was left is offered to continue or discard', async (t) => {
  const { ui, repo } = await start(t);
  await startMerge(ui.top, {
    host: 'github',
    number: 1,
    remote: 'origin',
    base: 'main',
  });
  press(ui, 'R');
  await waitUntil(() => ui.mode === 'confirmPrResume');
  assert.match(frameText(ui), /the merge of #1 was left:/);
  assert.match(frameText(ui), /c continue/);
  press(ui, 'c');
  await waitUntil(() => ui.pane === 'conflicts');
  await settle(ui);
  assert.equal(ui.conflicts.work.files.length, 5);
  press(ui, 'escape');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.equal(refList(repo), '');
});

test('discarding work that was left starts again', async (t) => {
  const { ui } = await start(t);
  await startMerge(ui.top, {
    host: 'github',
    number: 1,
    remote: 'origin',
    base: 'main',
  });
  press(ui, 'R');
  await waitUntil(() => ui.mode === 'confirmPrResume');
  press(ui, 'd');
  await waitUntil(() => ui.pane === 'conflicts');
  await settle(ui);
  assert.equal(ui.conflicts.work.files.length, 5);
});

test('escape at the question about left work does nothing', async (t) => {
  const { ui } = await start(t);
  await startMerge(ui.top, {
    host: 'github',
    number: 1,
    remote: 'origin',
    base: 'main',
  });
  press(ui, 'R');
  await waitUntil(() => ui.mode === 'confirmPrResume');
  press(ui, 'escape');
  assert.equal(ui.mode, 'review');
  assert.equal(ui.pane, 'prs');
  assert.ok(fs.existsSync(mergeDir(ui.top, 1)));
});

test('-r refuses to start and creates nothing', async (t) => {
  const { ui, repo } = await start(t, { readOnly: true });
  press(ui, 'R');
  await settle(ui);
  assert.equal(ui.pane, 'prs');
  assert.match(ui.status, /read-only/);
  assert.ok(!fs.existsSync(mergeDir(ui.top, 1)));
  assert.equal(refList(repo), '');
  assert.equal(repo.git(['branch', '--list', 'reslop/pr-1']), '');
});

test('R is dim in the list under -r and for a closed one', async (t) => {
  const locked = await start(t, { readOnly: true });
  assert.equal(locked.ui.view().prResolveOff, true);
  const closed = await start(t, { row: { state: 'closed' } });
  assert.equal(closed.ui.view().prResolveOff, true);
  press(closed.ui, 'R');
  assert.match(closed.ui.status, /only an open pull request/);
  const fine = await start(t);
  assert.equal(fine.ui.view().prResolveOff, false);
});

test('the working tree, index and branches stay as they were', async (t) => {
  const run = await resolving(t, { dirty: true });
  const { ui, repo } = run;
  const before = snapshot(repo);
  await resolveAll(ui);
  press(ui, 'enter', 'y');
  await waitUntil(() => ui.mode === 'confirmPrPush');
  assert.deepEqual(snapshot(repo), before);
  press(ui, 'n');
  await waitUntil(() => ui.pane === 'prs');
  await settle(ui);
  assert.deepEqual(snapshot(repo), before);
});

test('the keys of the screens do not leave the conflicts', async (t) => {
  const { ui } = await resolving(t);
  press(ui, 'f', 'd', 'o', 'b');
  assert.equal(ui.pane, 'conflicts');
});

test('R in the pull request view ends it and asks for the merge', async (t) => {
  const { ui } = await start(t, { child: true });
  let quits = 0;
  ui.onQuit = () => {
    quits += 1;
  };
  ui.nav.pane = 'files';
  assert.equal(ui.view().prResolve, true);
  assert.match(frameText(ui), /Resolve/);
  press(ui, 'R');
  assert.equal(quits, 1);
  assert.equal(ui.prInfo.resolveRequested, true);
});

test('R in the pull request view is refused under -r', async (t) => {
  const { ui } = await start(t, { child: true, readOnly: true });
  let quits = 0;
  ui.onQuit = () => {
    quits += 1;
  };
  ui.nav.pane = 'files';
  press(ui, 'R');
  assert.equal(quits, 0);
  assert.match(ui.status, /read-only/);
});

test('a clean pull request offers no R in its view', async (t) => {
  const { ui } = await start(t, { child: true, row: { conflict: 'clean' } });
  ui.nav.pane = 'files';
  assert.equal(ui.view().prResolve, false);
});

test('R outside a pull request does nothing', async (t) => {
  const { ui } = await start(t);
  ui.nav.pane = 'files';
  press(ui, 'R');
  await settle(ui);
  assert.equal(ui.pane, 'files');
  assert.ok(!fs.existsSync(mergeDir(ui.top, 1)));
});

test('after the view ends on R the list starts the merge', async (t) => {
  const { ui } = await start(t);
  ui.openChange = async (_url, info) => {
    info.resolveRequested = true;
  };
  press(ui, 'enter');
  await waitUntil(() => ui.pane === 'conflicts');
  await settle(ui);
  assert.equal(ui.conflicts.work.files.length, 5);
});
