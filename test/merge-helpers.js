'use strict';

const { after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const { makeRepo, gitIn, tempDir, removeTree } = require('./helpers.js');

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

module.exports = {
  LINES,
  scene,
  pull,
  snapshot,
  refList,
};
