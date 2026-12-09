'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { listMergeRequests } = require('../../lib/source/gitlab-list.js');
const { jsonResponse } = require('../helpers.js');
const { snake } = require('../pr-helpers.js');

const REPO = {
  host: 'gitlab.com',
  project: 'group/team/app',
  origin: 'https://gitlab.com',
};
const ONE = { retry: { attempts: 1 } };

const merge = (iid, extra = {}) =>
  snake({
    iid,
    title: `change ${iid}`,
    state: 'opened',
    draft: false,
    author: { username: 'ada' },
    sourceBranch: `topic-${iid}`,
    targetBranch: 'main',
    sourceProjectId: 1,
    targetProjectId: 1,
    webUrl: `https://gitlab.com/group/team/app/-/merge_requests/${iid}`,
    updatedAt: new Date(Date.UTC(2025, 0, 1, 0, 0, iid)).toISOString(),
    hasConflicts: false,
    detailedMergeStatus: 'mergeable',
    ...extra,
  });

const fakeHost = (all) => {
  const calls = [];
  const fetch = async (url, init) => {
    const text = `${url}`;
    calls.push({ url: text, init });
    const page = Number(new URL(text).searchParams.get('page') || 1);
    const size = Number(new URL(text).searchParams.get('per_page'));
    const slice = all.slice((page - 1) * size, page * size);
    const more = page * size < all.length;
    const headers = more ? { 'x-next-page': `${page + 1}` } : {};
    return jsonResponse(200, slice, headers);
  };
  return { fetch, calls };
};

test('an empty project lists nothing', async () => {
  const { fetch } = fakeHost([]);
  const list = await listMergeRequests(REPO, { fetch, ...ONE });
  assert.deepEqual(list, { rows: [], more: false });
});

test('a merge request becomes a row of the list', async () => {
  const { fetch } = fakeHost([merge(5, { draft: true })]);
  const { rows } = await listMergeRequests(REPO, { fetch, ...ONE });
  const [row] = rows;
  assert.equal(row.number, 5);
  assert.equal(row.id, 'gitlab.com/group/team/app/merge_requests/5');
  assert.equal(row.title, 'change 5');
  assert.equal(row.author, 'ada');
  assert.equal(row.head, 'topic-5');
  assert.equal(row.base, 'main');
  assert.equal(row.draft, true);
  assert.equal(row.state, 'open');
  assert.equal(row.host, 'gitlab');
  assert.equal(row.fork, false);
  assert.equal(row.url, 'https://gitlab.com/group/team/app/-/merge_requests/5');
});

test('the request names the project with its groups encoded', async () => {
  const { fetch, calls } = fakeHost([]);
  await listMergeRequests(REPO, { fetch, ...ONE });
  const url = new URL(calls[0].url);
  assert.equal(
    url.pathname,
    '/api/v4/projects/group%2Fteam%2Fapp/merge_requests',
  );
  assert.equal(url.searchParams.get('state'), 'opened');
  assert.equal(url.searchParams.get('per_page'), '100');
});

test('the filters map to the states of GitLab', async () => {
  const wanted = { open: 'opened', closed: 'closed', all: 'all' };
  for (const [state, query] of Object.entries(wanted)) {
    const { fetch, calls } = fakeHost([]);
    await listMergeRequests(REPO, { fetch, state, ...ONE });
    assert.equal(new URL(calls[0].url).searchParams.get('state'), query);
  }
});

test('a merge request from another project is a fork', async () => {
  const { fetch } = fakeHost([merge(2, { sourceProjectId: 9 })]);
  const { rows } = await listMergeRequests(REPO, { fetch, ...ONE });
  assert.equal(rows[0].fork, true);
});

test('merged and closed merge requests keep their state', async () => {
  const merged = merge(1, { state: 'merged' });
  const closed = merge(2, { state: 'closed' });
  const { fetch } = fakeHost([merged, closed]);
  const { rows } = await listMergeRequests(REPO, {
    fetch,
    state: 'all',
    ...ONE,
  });
  const states = Object.fromEntries(rows.map((r) => [r.number, r.state]));
  assert.deepEqual(states, { 1: 'merged', 2: 'closed' });
  assert.ok(rows.every((row) => row.conflict === 'unknown'));
});

test('the conflict marker follows the flag and the merge status', async () => {
  const all = [
    merge(1, { hasConflicts: true, detailedMergeStatus: 'conflict' }),
    merge(2),
    merge(3, { hasConflicts: false, detailedMergeStatus: 'checking' }),
    merge(4, { hasConflicts: undefined, detailedMergeStatus: undefined }),
    merge(5, { hasConflicts: true, detailedMergeStatus: 'need_rebase' }),
  ];
  const { fetch } = fakeHost(all);
  const { rows } = await listMergeRequests(REPO, { fetch, ...ONE });
  const marks = Object.fromEntries(rows.map((r) => [r.number, r.conflict]));
  assert.deepEqual(marks, {
    1: 'conflicts',
    2: 'clean',
    3: 'unknown',
    4: 'unknown',
    5: 'conflicts',
  });
});

test('a token goes in the PRIVATE-TOKEN header only when given', async () => {
  const plain = fakeHost([]);
  await listMergeRequests(REPO, { fetch: plain.fetch, ...ONE });
  assert.equal(plain.calls[0].init.headers['PRIVATE-TOKEN'], undefined);
  const named = fakeHost([]);
  const options = { fetch: named.fetch, token: 'secret', ...ONE };
  await listMergeRequests(REPO, options);
  assert.equal(named.calls[0].init.headers['PRIVATE-TOKEN'], 'secret');
});

test('the list stops at the limit and says there is more', async () => {
  const all = Array.from({ length: 250 }, (_, i) => merge(i + 1));
  const { fetch, calls } = fakeHost(all);
  const { rows, more } = await listMergeRequests(REPO, { fetch, ...ONE });
  assert.equal(rows.length, 200);
  assert.equal(more, true);
  assert.equal(calls.length, 2);
});

test('a list that fits the limit exactly has no more', async () => {
  const all = Array.from({ length: 100 }, (_, i) => merge(i + 1));
  const { fetch } = fakeHost(all);
  const options = { fetch, limit: 100, ...ONE };
  const { rows, more } = await listMergeRequests(REPO, options);
  assert.equal(rows.length, 100);
  assert.equal(more, false);
});

const failing = (status, body, headers) => async () =>
  jsonResponse(status, body, headers);

test('a refused token is an AUTH error', async () => {
  const fetch = failing(401, { message: '401 Unauthorized' });
  await assert.rejects(listMergeRequests(REPO, { fetch, ...ONE }), {
    code: 'GITLAB_AUTH',
  });
});

test('a rate limit carries the time it resets', async () => {
  const headers = { 'ratelimit-reset': '1700000000' };
  const fetch = failing(429, { message: 'Retry later' }, headers);
  await assert.rejects(listMergeRequests(REPO, { fetch, ...ONE }), (error) => {
    assert.equal(error.code, 'GITLAB_RATE_LIMIT');
    assert.equal(error.reset, 1700000000 * 1000);
    return true;
  });
});

test('a missing project is a NOT_FOUND error', async () => {
  const fetch = failing(404, { message: '404 Project Not Found' });
  await assert.rejects(listMergeRequests(REPO, { fetch, ...ONE }), {
    code: 'GITLAB_NOT_FOUND',
  });
});

test('a network failure is a NETWORK error', async () => {
  const fetch = async () => {
    throw new Error('connect ECONNREFUSED');
  };
  await assert.rejects(listMergeRequests(REPO, { fetch, ...ONE }), {
    code: 'GITLAB_NETWORK',
  });
});
