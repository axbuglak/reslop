'use strict';

const { isHashObject } = require('metautil');

const github = require('./github.js');
const { client, repositoryApiUrl, GRAPHQL_URL, JSON_ACCEPT } = github;
const { isAbortError } = require('./remote.js');
const {
  DEFAULT_LIMIT,
  PAGE_SIZE,
  readPages,
  sortRows,
} = require('./pr-list.js');

const HOST = 'github';

const MERGEABLE = {
  MERGEABLE: 'clean',
  CONFLICTING: 'conflicts',
};

const stateOf = (data) => {
  if (data['merged_at']) return 'merged';
  return data.state === 'open' ? 'open' : 'closed';
};

const toRow = (data, repo) => {
  const full = `${repo.owner}/${repo.repo}`;
  const head = isHashObject(data.head) ? data.head : {};
  const base = isHashObject(data.base) ? data.base : {};
  const headRepo = head.repo?.['full_name'] ?? '';
  const baseRepo = base.repo?.['full_name'] ?? full;
  return {
    id: `github.com/${full}/pull/${data.number}`,
    number: data.number,
    title: data.title || '',
    author: data.user?.login || '',
    head: head.ref || '',
    base: base.ref || '',
    draft: data.draft === true,
    state: stateOf(data),
    updated: Date.parse(data['updated_at']) || 0,
    url: data['html_url'] || `https://github.com/${full}/pull/${data.number}`,
    conflict: 'unknown',
    host: HOST,
    fork: headRepo !== baseRepo,
    headRepo,
  };
};

const mergeableQuery = (numbers) => {
  const fields = numbers
    .map((number) => `p${number}: pullRequest(number: ${number}) { mergeable }`)
    .join(' ');
  const args = '$owner: String!, $name: String!';
  const repository = 'repository(owner: $owner, name: $name)';
  return `query(${args}) { ${repository} { ${fields} } }`;
};

// One request for a page: `mergeable` is only in GraphQL. UNKNOWN is a value
// the host gives while it is still computing; it is never shown as clean.
const askMergeable = async (repo, numbers, request) => {
  const variables = { owner: repo.owner, name: repo.repo };
  const page = await client.request(GRAPHQL_URL, {
    ...request,
    method: 'POST',
    accept: JSON_ACCEPT,
    contentType: 'application/json',
    body: JSON.stringify({ query: mergeableQuery(numbers), variables }),
  });
  const payload = client.parseJson(page.body, 'GraphQL payload');
  const found = new Map();
  const data = payload.data?.repository;
  for (const number of numbers) {
    const mergeable = data?.[`p${number}`]?.mergeable;
    found.set(number, MERGEABLE[mergeable] ?? 'unknown');
  }
  return found;
};

const mergeableOf = async (repo, rows, request) => {
  const found = new Map();
  if (!request.token) return found;
  const open = rows.filter((row) => row.state === 'open');
  for (let at = 0; at < open.length; at += PAGE_SIZE) {
    const numbers = open.slice(at, at + PAGE_SIZE).map((row) => row.number);
    try {
      const page = await askMergeable(repo, numbers, request);
      for (const [number, conflict] of page) found.set(number, conflict);
    } catch (error) {
      if (isAbortError(error, request.signal)) throw error;
    }
  }
  return found;
};

// `options`: `fetch`, `token`, `signal`, `state` (open, closed or all),
// `limit`. Returns `{ rows, more }`; throws what the client throws.
const listPullRequests = async (repo, options = {}) => {
  const { state = 'open', limit = DEFAULT_LIMIT } = options;
  const request = {
    fetch: options.fetch ?? globalThis.fetch,
    token: options.token ?? '',
    retry: options.retry ?? {},
    signal: options.signal,
  };
  const url = new URL(`${repositoryApiUrl(repo)}/pulls`);
  url.searchParams.set('state', state);
  url.searchParams.set('sort', 'updated');
  url.searchParams.set('direction', 'desc');
  url.searchParams.set('per_page', `${PAGE_SIZE}`);
  const read = await readPages(client, url.toString(), request, limit);
  const listed = read.entries.filter(
    (data) => isHashObject(data) && Number.isInteger(data.number),
  );
  const rows = listed.map((data) => toRow(data, repo));
  const conflicts = await mergeableOf(repo, rows, request);
  const marked = rows.map((row) => ({
    ...row,
    conflict: conflicts.get(row.number) ?? 'unknown',
  }));
  return { rows: sortRows(marked), more: read.more };
};

module.exports = { listPullRequests, mergeableQuery };
