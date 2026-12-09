'use strict';

const { mainRemote } = require('../git/local.js');
const { repositoryUrl } = require('../git/worktree.js');

const NO_REMOTE = 'pull requests: this repository has no remote';
const NOT_SUPPORTED = 'pull requests: only GitHub and GitLab are supported';

const hostKind = (host) => {
  if (host === 'github.com') return 'github';
  return /gitlab/i.test(host) ? 'gitlab' : '';
};

const hasWebScheme = (raw) => /^https?:\/\//i.test(raw);

// The port of a web remote is the port of its API; the one of an ssh remote
// is not
const hostOf = (url, raw) =>
  (hasWebScheme(raw) ? url.host : url.hostname).toLowerCase();

const projectOf = (url) => {
  const clean = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '');
  return clean.split('/').filter(Boolean);
};

// `{ kind, host, owner, repo, project, origin }` for a remote url of
// https, scp (`git@host:owner/repo`) or ssh form; null when it names no
// project. GitLab projects can sit in nested groups.
const parseRemote = (raw) => {
  const text = `${raw ?? ''}`.trim();
  const normal = repositoryUrl(text);
  if (!normal) return null;
  const url = new URL(normal);
  const segments = projectOf(url);
  if (segments.length < 2) return null;
  const host = hostOf(url, text);
  const kind = hostKind(url.hostname.toLowerCase());
  const scheme = /^http:\/\//i.test(text) ? 'http' : 'https';
  const owner = segments[0];
  const repo = segments[segments.length - 1];
  const project = segments.join('/');
  return { kind, host, owner, repo, project, origin: `${scheme}://${host}` };
};

// The repository the pull requests are listed for, and the git remote it is
// fetched from: `{ repo, remote }`, or `{ error }` with a line for the user
const prRepository = (top) => {
  const remote = mainRemote(top);
  if (!remote) return { error: NO_REMOTE };
  const repo = parseRemote(remote.url);
  if (!repo || !repo.kind) return { error: NOT_SUPPORTED };
  if (repo.kind === 'github' && repo.project.split('/').length !== 2) {
    return { error: NOT_SUPPORTED };
  }
  return { repo, remote: remote.name };
};

// What `selectChangeSource` makes of the url of a pull request
const changeTarget = (repo, number) => {
  if (repo.kind === 'github') {
    return { kind: 'pr', pr: { owner: repo.owner, repo: repo.repo, number } };
  }
  const { host, project, origin } = repo;
  return { kind: 'mr', mr: { host, project, number, origin } };
};

module.exports = { parseRemote, prRepository, changeTarget };
