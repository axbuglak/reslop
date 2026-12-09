'use strict';

const { githubToken } = require('./github.js');
const { gitlabToken } = require('./gitlab.js');
const { listPullRequests } = require('./github-list.js');
const { listMergeRequests } = require('./gitlab-list.js');

const TOKEN_NAME = { github: 'GITHUB_TOKEN', gitlab: 'GITLAB_TOKEN' };

const TOKEN_OF = { github: githubToken, gitlab: gitlabToken };

const LISTERS = { github: listPullRequests, gitlab: listMergeRequests };

// The token of the host in the environment, or ''
const tokenFor = (repo, env) => TOKEN_OF[repo.kind](env);

const tokenName = (repo) => TOKEN_NAME[repo.kind] ?? 'a token';

// The list of the host of `repo`: `{ rows, more }`
const fetchList = (repo, options) => LISTERS[repo.kind](repo, options);

module.exports = { tokenFor, tokenName, fetchList };
