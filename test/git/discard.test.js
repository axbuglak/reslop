'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { discardFile } = require('../../lib/git/discard.js');
const { createGitRepo } = require('../../lib/git/git.js');
const {
  attachCapabilities,
  capabilitiesFor,
} = require('../../lib/source/source.js');
const { makeRepo, tempDir, removeTree } = require('../helpers.js');

const committed = (files) => {
  const repo = makeRepo();
  for (const [rel, text] of Object.entries(files)) repo.write(rel, text);
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'first']);
  return repo;
};

const status = (repo) => repo.git(['status', '--porcelain']);

test('discard restores a changed file to HEAD', async () => {
  const repo = committed({ 'a.txt': 'one\ntwo\n', 'b.txt': 'keep\n' });
  try {
    repo.write('a.txt', 'one\nTWO\nthree\n');
    repo.write('b.txt', 'kept changed\n');
    await discardFile(repo.dir, 'a.txt');
    assert.equal(repo.read('a.txt'), 'one\ntwo\n');
    assert.equal(repo.read('b.txt'), 'kept changed\n');
    assert.equal(status(repo), ' M b.txt\n');
  } finally {
    repo.cleanup();
  }
});

test('discard also drops what is staged in that file', async () => {
  const repo = committed({ 'a.txt': 'one\ntwo\nthree\n' });
  try {
    repo.write('a.txt', 'ONE\ntwo\nthree\n');
    repo.git(['add', 'a.txt']);
    repo.write('a.txt', 'ONE\ntwo\nTHREE\n');
    await discardFile(repo.dir, 'a.txt');
    assert.equal(repo.read('a.txt'), 'one\ntwo\nthree\n');
    assert.equal(status(repo), '');
  } finally {
    repo.cleanup();
  }
});

test('discard removes a file that was added', async () => {
  const repo = committed({ 'a.txt': 'one\n' });
  try {
    repo.write('new.txt', 'fresh\n');
    repo.git(['add', 'new.txt']);
    repo.write('new.txt', 'fresh\nmore\n');
    await discardFile(repo.dir, 'new.txt');
    assert.equal(repo.exists('new.txt'), false);
    assert.equal(status(repo), '');
  } finally {
    repo.cleanup();
  }
});

test('discard deletes an untracked file and nothing else', async () => {
  const repo = committed({ 'a.txt': 'one\n' });
  try {
    repo.write('lib/new.txt', 'fresh\n');
    repo.write('lib/other.txt', 'other\n');
    await discardFile(repo.dir, 'lib/new.txt');
    assert.equal(repo.exists('lib/new.txt'), false);
    assert.equal(repo.exists('lib/other.txt'), true);
    assert.equal(status(repo), '?? lib/\n');
  } finally {
    repo.cleanup();
  }
});

test('discard restores a deleted file, staged or not', async () => {
  const repo = committed({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
  try {
    fs.rmSync(path.join(repo.dir, 'a.txt'));
    repo.git(['rm', '--quiet', 'b.txt']);
    await discardFile(repo.dir, 'a.txt');
    await discardFile(repo.dir, 'b.txt');
    assert.equal(repo.read('a.txt'), 'one\n');
    assert.equal(repo.read('b.txt'), 'two\n');
    assert.equal(status(repo), '');
  } finally {
    repo.cleanup();
  }
});

test('discard restores a binary file', async () => {
  const repo = makeRepo();
  try {
    const abs = path.join(repo.dir, 'b.bin');
    fs.writeFileSync(abs, Buffer.from([1, 0, 2, 0, 3]));
    repo.git(['add', 'b.bin']);
    repo.git(['commit', '-m', 'bin']);
    fs.writeFileSync(abs, Buffer.from([9, 0, 9]));
    await discardFile(repo.dir, 'b.bin');
    assert.deepEqual([...fs.readFileSync(abs)], [1, 0, 2, 0, 3]);
    assert.equal(status(repo), '');
  } finally {
    repo.cleanup();
  }
});

test('a name is not a pattern: brackets and spaces stay literal', async () => {
  const repo = committed({ 'a [1].txt': 'one\n', 'a 1.txt': 'two\n' });
  try {
    repo.write('a [1].txt', 'changed\n');
    repo.write('a 1.txt', 'changed too\n');
    await discardFile(repo.dir, 'a [1].txt');
    assert.equal(repo.read('a [1].txt'), 'one\n');
    assert.equal(repo.read('a 1.txt'), 'changed too\n');
  } finally {
    repo.cleanup();
  }
});

test('a package.json takes its changed lockfile with it', async () => {
  const repo = committed({
    'package.json': '{"name":"a"}\n',
    'package-lock.json': '{"lock":1}\n',
    'other.txt': 'x\n',
  });
  try {
    repo.write('package.json', '{"name":"b"}\n');
    repo.write('package-lock.json', '{"lock":2}\n');
    repo.write('other.txt', 'y\n');
    await discardFile(repo.dir, 'package.json');
    assert.equal(repo.read('package.json'), '{"name":"a"}\n');
    assert.equal(repo.read('package-lock.json'), '{"lock":1}\n');
    assert.equal(status(repo), ' M other.txt\n');
    await discardFile(repo.dir, 'package.json');
    assert.equal(status(repo), ' M other.txt\n');
  } finally {
    repo.cleanup();
  }
});
test('a file without changes or an ignored file is left alone', async () => {
  const repo = committed({ 'a.txt': 'one\n', '.gitignore': 'skip.txt\n' });
  try {
    repo.write('skip.txt', 'ignored\n');
    await discardFile(repo.dir, 'a.txt');
    await discardFile(repo.dir, 'skip.txt');
    assert.equal(repo.read('a.txt'), 'one\n');
    assert.equal(repo.read('skip.txt'), 'ignored\n');
  } finally {
    repo.cleanup();
  }
});

test('a path outside the repository is refused', async () => {
  const repo = committed({ 'a.txt': 'one\n' });
  const outside = tempDir('reslop-out-');
  try {
    fs.writeFileSync(path.join(outside, 'x.txt'), 'safe\n');
    const rel = path.relative(repo.dir, path.join(outside, 'x.txt'));
    await assert.rejects(() => discardFile(repo.dir, rel), /not in the repo/);
    await assert.rejects(() => discardFile(repo.dir, ''), /not in the repo/);
    await assert.rejects(() => discardFile(repo.dir, '.'), /not in the repo/);
    const absolute = path.join(outside, 'x.txt');
    await assert.rejects(() => discardFile(repo.dir, absolute), /not in/);
    assert.equal(
      fs.readFileSync(path.join(outside, 'x.txt'), 'utf8'),
      'safe\n',
    );
  } finally {
    repo.cleanup();
    await removeTree(outside);
  }
});

test('discardFile is offered only when changes are allowed', () => {
  const writable = createGitRepo();
  assert.equal(typeof writable.discardFile, 'function');
  const caps = capabilitiesFor('local', { readOnly: true });
  const readOnly = attachCapabilities({ discardFile }, caps);
  assert.equal(readOnly.discardFile, undefined);
  const commit = attachCapabilities({ discardFile }, capabilitiesFor('commit'));
  assert.equal(commit.discardFile, undefined);
});
