'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { mainRemote, remoteOrigin } = require('../../lib/git/local.js');
const { makeRepo, tempDir, removeTree } = require('../helpers.js');

test('mainRemote prefers origin over the other remotes', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  repo.git(['remote', 'add', 'up', 'https://example.com/up/app.git']);
  repo.git(['remote', 'add', 'origin', 'https://github.com/a/b.git']);
  assert.deepEqual(mainRemote(repo.dir), {
    name: 'origin',
    url: 'https://github.com/a/b.git',
  });
});

test('mainRemote takes the first remote when there is no origin', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  repo.git(['remote', 'add', 'up', 'https://example.com/up/app.git']);
  assert.deepEqual(mainRemote(repo.dir), {
    name: 'up',
    url: 'https://example.com/up/app.git',
  });
});

test('mainRemote is null with no remote or no repository', async (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  assert.equal(mainRemote(repo.dir), null);
  const plain = tempDir('reslop-noremote-');
  t.after(() => removeTree(plain));
  assert.equal(mainRemote(plain), null);
});

test('remoteOrigin still reads only origin', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  repo.git(['remote', 'add', 'up', 'https://example.com/up/app.git']);
  assert.equal(remoteOrigin(repo.dir), '');
  repo.git(['remote', 'add', 'origin', 'https://github.com/a/b.git']);
  assert.equal(remoteOrigin(repo.dir), 'https://github.com/a/b.git');
});
