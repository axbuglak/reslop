'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const merge = require('../../lib/git/merge.js');
const { startMerge, resumeMerge, leftovers, conflictFiles } = merge;
const { readConflictFile, saveResolution, stageIfResolved } = merge;
const { takeSide, changedFiles, commitMerge, pushMerge } = merge;
const { cleanupMerge, refsFor, mergeDir } = merge;
const conflicts = require('../../lib/diff/conflicts.js');
const { resolveAll, countConflicts } = conflicts;
const { makeRepo, gitIn, tempDir, removeTree } = require('../helpers.js');

const LINES = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  '',
];
const text = (lines) => lines.join('\n');
const edited = (changes) => text(LINES.map((line, at) => changes[at] ?? line));

// Making the repository takes many commits and pushes, which are slow where
// git runs hooks of its own: make it once and copy it for each test
let template = null;

// A repository whose origin is a bare folder with refs/pull/1/head. The PR
// changes a.txt, b.txt, img.bin and gone.txt, and removes kept.txt; the base
// branch changes the same files in another way.
const buildTemplate = () => {
  const bare = tempDir('reslop-bare-');
  const repo = makeRepo();
  gitIn(bare, ['init', '--bare', '-b', 'main']);
  const git = repo.git;
  git(['remote', 'add', 'origin', bare]);
  repo.write('a.txt', text(LINES));
  repo.write('b.txt', text(LINES));
  repo.write('img.bin', Buffer.from([0, 1, 2]));
  repo.write('gone.txt', 'gone\n');
  repo.write('kept.txt', 'kept\n');
  repo.write('plain.txt', 'plain\n');
  git(['add', '.']);
  git(['commit', '-m', 'start']);
  git(['push', 'origin', 'main']);
  git(['checkout', '-b', 'feature']);
  repo.write('a.txt', edited({ 1: 'pr two' }));
  repo.write('b.txt', edited({ 1: 'pr two', 7: 'pr eight' }));
  repo.write('img.bin', Buffer.from([0, 9, 9]));
  repo.write('gone.txt', 'gone by pr\n');
  fs.rmSync(path.join(repo.dir, 'kept.txt'));
  git(['add', '-A']);
  git(['commit', '-m', 'pr']);
  git(['push', 'origin', 'feature']);
  git(['push', 'origin', 'feature:refs/pull/1/head']);
  git(['push', 'origin', 'feature:refs/merge-requests/2/head']);
  git(['checkout', 'main']);
  git(['branch', '-D', 'feature']);
  repo.write('a.txt', edited({ 1: 'base two' }));
  repo.write('b.txt', edited({ 1: 'base two', 7: 'base eight' }));
  repo.write('img.bin', Buffer.from([0, 7, 7]));
  fs.rmSync(path.join(repo.dir, 'gone.txt'));
  repo.write('kept.txt', 'kept by base\n');
  git(['add', '-A']);
  git(['commit', '-m', 'base']);
  git(['push', 'origin', 'main']);
  return { repo, bare };
};

after(async () => {
  if (!template) return;
  await removeTree(template.repo.dir);
  await removeTree(template.bare);
});

const scene = (t, options = {}) => {
  template ??= buildTemplate();
  const bare = tempDir('reslop-bare-');
  const repo = makeRepo();
  t.after(async () => {
    await removeTree(repo.dir);
    await removeTree(bare);
  });
  fs.cpSync(template.bare, bare, { recursive: true });
  fs.cpSync(template.repo.dir, repo.dir, { recursive: true });
  repo.git(['remote', 'set-url', 'origin', bare]);
  if (options.dirty) {
    repo.write('plain.txt', 'plain edited\n');
    repo.write('staged.txt', 'staged\n');
    repo.git(['add', 'staged.txt']);
    repo.write('loose.txt', 'loose\n');
  }
  return { repo, bare, top: repo.dir };
};

const pull = (extra = {}) => ({
  host: 'github',
  number: 1,
  remote: 'origin',
  base: 'main',
  ...extra,
});

const walk = (dir, rel = '') => {
  const out = {};
  for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
    if (name === '.git') continue;
    const next = path.join(rel, name);
    const full = path.join(dir, next);
    if (fs.statSync(full).isDirectory()) Object.assign(out, walk(dir, next));
    else out[next] = fs.readFileSync(full).toString('base64');
  }
  return out;
};

// What the user can see of the repository: files, index, HEAD and branches
const snapshot = (repo) => {
  const status = repo.git(['status', '--porcelain']);
  const index = fs.readFileSync(path.join(repo.dir, '.git', 'index'));
  const branches = repo.git(['for-each-ref', 'refs/heads']);
  return {
    files: walk(repo.dir),
    index: index.toString('hex'),
    head: repo.git(['rev-parse', 'HEAD']),
    // the branch of the merge is allowed to exist, it is not the user's
    branches: branches.split('\n').filter((l) => !l.includes('/reslop/')),
    status,
  };
};

const refList = (repo) => repo.git(['for-each-ref', 'refs/reslop']).trim();

const byPath = (list) => Object.fromEntries(list.map((f) => [f.path, f]));

test('refs for GitHub and GitLab use their own pull heads', () => {
  const hub = refsFor('github', 4);
  assert.equal(hub.source, 'refs/pull/4/head');
  assert.equal(hub.head, 'refs/reslop/pr/4');
  assert.equal(hub.base, 'refs/reslop/base/4');
  assert.equal(hub.branch, 'reslop/pr-4');
  const lab = refsFor('gitlab', 4);
  assert.equal(lab.source, 'refs/merge-requests/4/head');
  assert.equal(lab.head, 'refs/reslop/mr/4');
});

test('refs refuse a bad number and a host without a merge', () => {
  assert.throws(() => refsFor('github', 0), /not a pull request number/);
  assert.throws(() => refsFor('github', '1'), /not a pull request number/);
  assert.throws(() => refsFor('github', 1.5), /not a pull request number/);
  assert.throws(() => refsFor('bitbucket', 1), /no merge for the host/);
});

test('the worktree is under the git directory of the repository', (t) => {
  const { top } = scene(t);
  const dir = mergeDir(top, 7);
  assert.equal(dir, path.join(top, '.git', 'reslop', 'pr-7'));
});

test('a merge lists each conflicted file with its kind', async (t) => {
  const { top } = scene(t);
  const state = await startMerge(top, pull());
  assert.equal(state.clean, false);
  assert.equal(state.merging, true);
  const found = byPath(state.conflicts);
  assert.deepEqual(Object.keys(found).sort(), [
    'a.txt',
    'b.txt',
    'gone.txt',
    'img.bin',
    'kept.txt',
  ]);
  assert.equal(found['a.txt'].kind, 'text');
  assert.equal(found['img.bin'].kind, 'binary');
  assert.equal(found['gone.txt'].kind, 'base-deleted');
  assert.equal(found['kept.txt'].kind, 'pr-deleted');
  assert.deepEqual(found['a.txt'].stages, [1, 2, 3]);
  assert.equal(path.basename(state.dir), 'pr-1');
});

test('the PR side is the head and the base side is the base', async (t) => {
  const { top } = scene(t);
  const state = await startMerge(top, pull());
  const body = await readConflictFile(state.dir, 'a.txt');
  assert.match(body, /<<<<<<< [^\n]*\npr two\n=======\nbase two\n>>>>>>>/);
});

test('every kind of conflict is resolved, committed, cleaned', async (t) => {
  const { top, repo } = scene(t);
  const state = await startMerge(top, pull());
  const { dir } = state;
  const a = await readConflictFile(dir, 'a.txt');
  await saveResolution(dir, 'a.txt', resolveAll(a, 'prThenBase'));
  const b = await readConflictFile(dir, 'b.txt');
  assert.equal(countConflicts(b), 2);
  await saveResolution(dir, 'b.txt', resolveAll(b, 'base'));
  await takeSide(dir, 'img.bin', 'pr');
  await takeSide(dir, 'gone.txt', 'base');
  await takeSide(dir, 'kept.txt', 'base');
  assert.deepEqual(await conflictFiles(dir), []);
  const changed = byPath(await changedFiles(dir));
  assert.ok(changed['a.txt']);
  const sha = await commitMerge(dir);
  assert.match(sha, /^[0-9a-f]{40}$/);
  const parents = gitIn(dir, ['rev-list', '--parents', '-n1', 'HEAD']);
  assert.equal(parents.trim().split(' ').length, 3);
  assert.equal(
    fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').includes('<<<'),
    false,
  );
  assert.equal(
    fs.readFileSync(path.join(dir, 'b.txt'), 'utf8').includes('pr two'),
    false,
  );
  assert.equal(fs.existsSync(path.join(dir, 'gone.txt')), false);
  assert.equal(fs.existsSync(path.join(dir, 'kept.txt')), true);
  assert.deepEqual([...fs.readFileSync(path.join(dir, 'img.bin'))], [0, 9, 9]);
  const done = await cleanupMerge(top, 1, { keepBranch: true });
  assert.deepEqual(done.errors, []);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(refList(repo), '');
  assert.equal(repo.git(['rev-parse', 'reslop/pr-1']).trim(), sha);
});

test('taking the PR side of a file the PR deleted removes it', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  await takeSide(dir, 'kept.txt', 'pr');
  assert.equal(fs.existsSync(path.join(dir, 'kept.txt')), false);
  await takeSide(dir, 'gone.txt', 'pr');
  assert.equal(
    fs.readFileSync(path.join(dir, 'gone.txt'), 'utf8'),
    'gone by pr\n',
  );
  await takeSide(dir, 'img.bin', 'base');
  assert.deepEqual([...fs.readFileSync(path.join(dir, 'img.bin'))], [0, 7, 7]);
});

test('a file with markers left is not staged or committed', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  const a = await readConflictFile(dir, 'a.txt');
  const some = await saveResolution(dir, 'a.txt', a);
  assert.equal(some.staged, false);
  await assert.rejects(commitMerge(dir), /conflicts are left/);
  const left = await stageIfResolved(dir, 'a.txt');
  assert.equal(left.staged, false);
});

test('a file edited elsewhere is staged once it has no marker', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  const a = await readConflictFile(dir, 'a.txt');
  fs.writeFileSync(path.join(dir, 'a.txt'), resolveAll(a, 'pr'));
  const result = await stageIfResolved(dir, 'a.txt');
  assert.equal(result.staged, true);
  const names = (await conflictFiles(dir)).map((f) => f.path);
  assert.equal(names.includes('a.txt'), false);
});

test('tree, index and branches of the user do not change', async (t) => {
  const { top, repo } = scene(t, { dirty: true });
  const before = snapshot(repo);
  const state = await startMerge(top, pull());
  const a = await readConflictFile(state.dir, 'a.txt');
  await saveResolution(state.dir, 'a.txt', resolveAll(a, 'base'));
  await takeSide(state.dir, 'img.bin', 'base');
  assert.deepEqual(snapshot(repo), before);
  await cleanupMerge(top, 1);
  assert.deepEqual(snapshot(repo), before);
});

test('an abort removes the worktree, the refs and the branch', async (t) => {
  const { top, repo } = scene(t);
  const before = snapshot(repo);
  const { dir } = await startMerge(top, pull());
  assert.notEqual(refList(repo), '');
  const done = await cleanupMerge(top, 1);
  assert.deepEqual(done.errors, []);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(refList(repo), '');
  assert.equal(repo.git(['branch', '--list', 'reslop/*']).trim(), '');
  assert.deepEqual(snapshot(repo), before);
});

test('cleaning what was never made reports nothing', async (t) => {
  const { top } = scene(t);
  const done = await cleanupMerge(top, 9);
  assert.deepEqual(done.errors, []);
});

test('a pull request that merges cleanly has no conflict', async (t) => {
  const { top, repo } = scene(t);
  repo.git(['checkout', '-b', 'quiet', 'main~1']);
  repo.write('plain.txt', 'plain by pr\n');
  repo.git(['commit', '-am', 'quiet pr']);
  repo.git(['push', 'origin', 'quiet:refs/pull/3/head']);
  repo.git(['checkout', 'main']);
  const state = await startMerge(top, pull({ number: 3 }));
  assert.equal(state.clean, true);
  assert.equal(state.merging, true);
  assert.equal(state.upToDate, false);
  const sha = await commitMerge(state.dir);
  assert.match(sha, /^[0-9a-f]{40}$/);
});

test('a pull request that has the base already is up to date', async (t) => {
  const { top, repo } = scene(t);
  repo.git(['push', 'origin', 'main:refs/pull/4/head']);
  const state = await startMerge(top, pull({ number: 4 }));
  assert.equal(state.upToDate, true);
  await assert.rejects(commitMerge(state.dir), /nothing to commit/);
});

test('a GitLab merge request is fetched from merge-requests', async (t) => {
  const { top, repo } = scene(t);
  const state = await startMerge(top, pull({ host: 'gitlab', number: 2 }));
  assert.equal(state.conflicts.length, 5);
  assert.match(refList(repo), /refs\/reslop\/mr\/2/);
  await cleanupMerge(top, 2);
  assert.equal(refList(repo), '');
});

test('a second start for the same pull request is refused', async (t) => {
  const { top } = scene(t);
  await startMerge(top, pull());
  await assert.rejects(startMerge(top, pull()), /reslop\/pr-1 already exists/);
});

test('a start that fails leaves nothing behind', async (t) => {
  const { top, repo } = scene(t);
  const before = snapshot(repo);
  await assert.rejects(startMerge(top, pull({ number: 99 })));
  await assert.rejects(startMerge(top, pull({ base: 'nope' })));
  assert.equal(refList(repo), '');
  assert.equal(fs.existsSync(path.join(top, '.git', 'reslop', 'pr-99')), false);
  assert.equal(repo.git(['branch', '--list', 'reslop/*']).trim(), '');
  assert.deepEqual(snapshot(repo), before);
});

test('an earlier resolution is found and can be resumed', async (t) => {
  const { top } = scene(t);
  assert.deepEqual(leftovers(top), []);
  const first = await startMerge(top, pull());
  const found = leftovers(top);
  assert.equal(found.length, 1);
  assert.equal(found[0].number, 1);
  assert.equal(found[0].dir, first.dir);
  const again = await resumeMerge(top, 1);
  assert.equal(again.conflicts.length, 5);
  assert.equal(again.merging, true);
  await cleanupMerge(top, 1);
  assert.deepEqual(leftovers(top), []);
  await assert.rejects(resumeMerge(top, 1), /no merge of pull request 1/);
});

test('leftovers are listed by number and others are ignored', async (t) => {
  const { top } = scene(t);
  const root = path.join(top, '.git', 'reslop');
  for (const name of ['pr-12', 'pr-3', 'notes', 'pr-x']) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
  }
  assert.deepEqual(
    leftovers(top).map((item) => item.number),
    [3, 12],
  );
});

test('read-only mode refuses every write and makes nothing', async (t) => {
  const { top, repo } = scene(t, { dirty: true });
  const before = snapshot(repo);
  const own = { readOnly: true };
  const refused = /read-only/;
  await assert.rejects(startMerge(top, pull(), own), refused);
  await assert.rejects(cleanupMerge(top, 1, own), refused);
  const dir = path.join(top, '.git', 'reslop', 'pr-1');
  await assert.rejects(saveResolution(dir, 'a.txt', 'x', own), refused);
  await assert.rejects(stageIfResolved(dir, 'a.txt', own), refused);
  await assert.rejects(takeSide(dir, 'a.txt', 'pr', own), refused);
  await assert.rejects(commitMerge(dir, own), refused);
  const spec = { remote: 'origin', target: 'x', base: 'main', number: 1 };
  await assert.rejects(pushMerge(dir, spec, own), refused);
  assert.equal(fs.existsSync(path.join(top, '.git', 'reslop')), false);
  assert.equal(refList(repo), '');
  assert.deepEqual(snapshot(repo), before);
});

test('the merge is pushed to the head branch without a force', async (t) => {
  const { top, bare } = scene(t);
  const { dir } = await startMerge(top, pull());
  for (const rel of ['a.txt', 'b.txt']) {
    const body = await readConflictFile(dir, rel);
    await saveResolution(dir, rel, resolveAll(body, 'pr'));
  }
  for (const rel of ['img.bin', 'gone.txt', 'kept.txt']) {
    await takeSide(dir, rel, 'pr');
  }
  const sha = await commitMerge(dir);
  const spec = { remote: 'origin', target: 'feature', base: 'main', number: 1 };
  await pushMerge(dir, spec);
  const pushed = gitIn(bare, ['rev-parse', 'refs/heads/feature']).trim();
  assert.equal(pushed, sha);
  const main = gitIn(bare, ['rev-parse', 'refs/heads/main']).trim();
  assert.notEqual(main, sha);
});

test('a push that is not a fast forward is refused by git', async (t) => {
  const { top, repo, bare } = scene(t);
  const { dir } = await startMerge(top, pull());
  for (const rel of ['a.txt', 'b.txt']) {
    const body = await readConflictFile(dir, rel);
    await saveResolution(dir, rel, resolveAll(body, 'pr'));
  }
  for (const rel of ['img.bin', 'gone.txt', 'kept.txt']) {
    await takeSide(dir, rel, 'pr');
  }
  await commitMerge(dir);
  repo.git(['push', 'origin', 'main:refs/heads/other']);
  repo.git(['checkout', '--orphan', 'lone']);
  repo.git(['commit', '--allow-empty', '-m', 'lone']);
  repo.git(['push', 'origin', 'lone:refs/heads/lone']);
  const before = gitIn(bare, ['rev-parse', 'refs/heads/lone']);
  const spec = { remote: 'origin', target: 'lone', base: 'main', number: 1 };
  await assert.rejects(pushMerge(dir, spec));
  assert.equal(gitIn(bare, ['rev-parse', 'refs/heads/lone']), before);
});

test('a push to the base branch or with a bad name is refused', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  const spec = { remote: 'origin', target: 'main', base: 'main', number: 1 };
  await assert.rejects(pushMerge(dir, spec), /not pushing to the base branch/);
  const names = ['-x', '+main', 'a..b', 'a b', 'x:y', 'a/', ''];
  for (const target of names) {
    await assert.rejects(
      pushMerge(dir, { ...spec, target }),
      /not a usable branch/,
    );
  }
  const remote = { ...spec, target: 'f', remote: '--receive-pack=x' };
  await assert.rejects(pushMerge(dir, remote), /not a usable remote/);
});

test('a remote or base name that is an option is refused', async (t) => {
  const { top, repo } = scene(t);
  const before = snapshot(repo);
  await assert.rejects(
    startMerge(top, pull({ remote: '--upload-pack=x' })),
    /not a usable remote/,
  );
  await assert.rejects(
    startMerge(top, pull({ base: '-main' })),
    /not a usable branch/,
  );
  assert.deepEqual(snapshot(repo), before);
});

test('a path outside the worktree is refused', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  const bad = ['../x', 'a/../../x', '/etc/passwd', 'C:/x', ''];
  for (const rel of bad) {
    await assert.rejects(readConflictFile(dir, rel), /not in the worktree/);
    await assert.rejects(saveResolution(dir, rel, 'x'), /not in the worktree/);
  }
});

test('a file not in conflict or an unknown side is refused', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  await assert.rejects(takeSide(dir, 'plain.txt', 'pr'), /not in conflict/);
  await assert.rejects(takeSide(dir, 'a.txt', 'ours'), /unknown side/);
});

test('a file name is a name, not a pattern', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  await assert.rejects(takeSide(dir, '*.txt', 'pr'), /not in conflict/);
  assert.equal((await conflictFiles(dir)).length, 5);
});

test('a binary file cannot be read as text', async (t) => {
  const { top } = scene(t);
  const { dir } = await startMerge(top, pull());
  await assert.rejects(readConflictFile(dir, 'img.bin'), /not a text file/);
});

test('a repository that is not a git repository is told so', async () => {
  const dir = tempDir();
  try {
    assert.throws(() => mergeDir(dir, 1), /not a git repository/);
    assert.throws(() => leftovers(dir), /not a git repository/);
  } finally {
    await removeTree(dir);
  }
});
