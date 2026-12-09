'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  parseRemote,
  prRepository,
  changeTarget,
} = require('../../lib/source/pr-repo.js');
const { makeRepo } = require('../helpers.js');

test('an https GitHub remote names the owner and the repository', () => {
  const found = parseRemote('https://github.com/acme/widgets.git');
  assert.equal(found.kind, 'github');
  assert.equal(found.owner, 'acme');
  assert.equal(found.repo, 'widgets');
  assert.equal(found.project, 'acme/widgets');
  assert.equal(found.origin, 'https://github.com');
});

test('scp and ssh remotes are read like https ones', () => {
  const scp = parseRemote('git@github.com:acme/widgets.git');
  assert.equal(scp.project, 'acme/widgets');
  assert.equal(scp.kind, 'github');
  const ssh = parseRemote('ssh://git@github.com:22/acme/widgets');
  assert.equal(ssh.project, 'acme/widgets');
  assert.equal(ssh.host, 'github.com');
});

test('a GitLab remote keeps its nested groups', () => {
  const found = parseRemote('git@gitlab.com:group/team/app.git');
  assert.equal(found.kind, 'gitlab');
  assert.equal(found.project, 'group/team/app');
  assert.equal(found.owner, 'group');
  assert.equal(found.repo, 'app');
  assert.equal(found.origin, 'https://gitlab.com');
});

test('a self-hosted GitLab keeps its port for the API', () => {
  const found = parseRemote('https://gitlab.example.org:8443/a/b.git');
  assert.equal(found.kind, 'gitlab');
  assert.equal(found.host, 'gitlab.example.org:8443');
  assert.equal(found.origin, 'https://gitlab.example.org:8443');
});

test('a host that is neither GitHub nor GitLab has no kind', () => {
  assert.equal(parseRemote('https://example.com/a/b.git').kind, '');
});

test('text that names no project is not a remote', () => {
  assert.equal(parseRemote(''), null);
  assert.equal(parseRemote(undefined), null);
  assert.equal(parseRemote('https://github.com/acme'), null);
});

test('prRepository reads the origin of a repository', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  repo.git(['remote', 'add', 'origin', 'https://github.com/acme/widgets.git']);
  const found = prRepository(repo.dir);
  assert.equal(found.remote, 'origin');
  assert.equal(found.repo.project, 'acme/widgets');
});

test('prRepository falls back to the first remote', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  repo.git(['remote', 'add', 'up', 'git@gitlab.com:g/app.git']);
  const found = prRepository(repo.dir);
  assert.equal(found.remote, 'up');
  assert.equal(found.repo.kind, 'gitlab');
});

test('a repository with no remote says so', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  const found = prRepository(repo.dir);
  assert.match(found.error, /no remote/);
});

test('a remote of another host is not supported', (t) => {
  const repo = makeRepo();
  t.after(repo.cleanup);
  repo.git(['remote', 'add', 'origin', 'https://example.com/a/b.git']);
  assert.match(prRepository(repo.dir).error, /only GitHub and GitLab/);
});

test('changeTarget names the pull request or the merge request', () => {
  const github = parseRemote('https://github.com/acme/widgets');
  assert.deepEqual(changeTarget(github, 7), {
    kind: 'pr',
    pr: { owner: 'acme', repo: 'widgets', number: 7 },
  });
  const gitlab = parseRemote('https://gitlab.com/g/s/app');
  assert.deepEqual(changeTarget(gitlab, 3), {
    kind: 'mr',
    mr: {
      host: 'gitlab.com',
      project: 'g/s/app',
      number: 3,
      origin: 'https://gitlab.com',
    },
  });
});
