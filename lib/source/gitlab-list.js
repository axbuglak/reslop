'use strict';

const { isHashObject } = require('metautil');

const gitlab = require('./gitlab.js');
const { client, projectApiUrl } = gitlab;
const pages = require('./pr-list.js');
const { DEFAULT_LIMIT, PAGE_SIZE, readPages, sortRows } = pages;

const HOST = 'gitlab';

// `closed` is a merge request closed without a merge; `all` has the merged
const STATE_QUERY = { open: 'opened', closed: 'closed', all: 'all' };

const STATE_NAME = { opened: 'open', merged: 'merged' };

// The host has not finished checking these
const PENDING = ['checking', 'unchecked', 'preparing'];

const conflictOf = (data) => {
  if (data.state !== 'opened') return 'unknown';
  const status = data['detailed_merge_status'] ?? '';
  const flag = data['has_conflicts'];
  if (flag === true || status === 'conflict') return 'conflicts';
  if (PENDING.includes(status)) return 'unknown';
  return flag === false ? 'clean' : 'unknown';
};

const toRow = (data, repo) => {
  const { project, host, origin } = repo;
  const fallback = `${origin}/${project}/-/merge_requests/${data.iid}`;
  const fork = data['source_project_id'] !== data['target_project_id'];
  return {
    id: `${host}/${project}/merge_requests/${data.iid}`,
    number: data.iid,
    title: data.title || '',
    author: data.author?.username || '',
    head: data['source_branch'] || '',
    base: data['target_branch'] || '',
    draft: data.draft === true || data['work_in_progress'] === true,
    state: STATE_NAME[data.state] ?? 'closed',
    updated: Date.parse(data['updated_at']) || 0,
    url: data['web_url'] || fallback,
    conflict: conflictOf(data),
    host: HOST,
    fork,
    headRepo: '',
  };
};

// `options`: `fetch`, `token`, `signal`, `state` (open, closed or all),
// `limit`. Returns `{ rows, more }`; throws what the client throws.
const listMergeRequests = async (repo, options = {}) => {
  const { state = 'open', limit = DEFAULT_LIMIT } = options;
  const request = {
    fetch: options.fetch ?? globalThis.fetch,
    token: options.token ?? '',
    retry: options.retry ?? {},
    signal: options.signal,
  };
  const url = new URL(`${projectApiUrl(repo)}/merge_requests`);
  url.searchParams.set('state', STATE_QUERY[state] ?? 'opened');
  url.searchParams.set('order_by', 'updated_at');
  url.searchParams.set('sort', 'desc');
  url.searchParams.set('per_page', `${PAGE_SIZE}`);
  const read = await readPages(client, url.toString(), request, limit);
  const rows = read.entries
    .filter((data) => isHashObject(data) && Number.isInteger(data.iid))
    .map((data) => toRow(data, repo));
  return { rows: sortRows(rows), more: read.more };
};

module.exports = { listMergeRequests };
