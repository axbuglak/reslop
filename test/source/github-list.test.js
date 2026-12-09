'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const github = require('../../lib/source/github-list.js');
const { listPullRequests, mergeableQuery } = github;
const { jsonResponse } = require('../helpers.js');
const helpers = require('../pr-helpers.js');
const { pull, pulls, fakeHost } = helpers;
const { restCalls: rest, graphCalls: graph } = helpers;

const REPO = { owner: 'acme', repo: 'widgets' };
const ONE = { retry: { attempts: 1 } };

test('an empty repository lists nothing', async () => {
  const { fetch } = fakeHost([]);
  const list = await listPullRequests(REPO, { fetch, ...ONE });
  assert.deepEqual(list, { rows: [], more: false });
});

test('a pull request becomes a row of the list', async () => {
  const { fetch } = fakeHost([pull(4, { draft: true })]);
  const list = await listPullRequests(REPO, { fetch, ...ONE });
  assert.equal(list.rows.length, 1);
  const [row] = list.rows;
  assert.equal(row.number, 4);
  assert.equal(row.id, 'github.com/acme/widgets/pull/4');
  assert.equal(row.title, 'change 4');
  assert.equal(row.author, 'ada');
  assert.equal(row.head, 'topic-4');
  assert.equal(row.base, 'main');
  assert.equal(row.draft, true);
  assert.equal(row.state, 'open');
  assert.equal(row.host, 'github');
  assert.equal(row.fork, false);
  assert.equal(row.url, 'https://github.com/acme/widgets/pull/4');
  assert.equal(row.updated, Date.UTC(2025, 0, 1, 0, 0, 4));
});

test('a pull request from a fork is marked with its repository', async () => {
  const head = { ref: 'fix', repo: { fullName: 'bob/widgets' } };
  const { fetch } = fakeHost([pull(2, { head })]);
  const { rows } = await listPullRequests(REPO, { fetch, ...ONE });
  assert.equal(rows[0].fork, true);
  assert.equal(rows[0].headRepo, 'bob/widgets');
});

test('a pull request whose fork was deleted does not throw', async () => {
  const { fetch } = fakeHost([pull(2, { head: { ref: 'gone', repo: null } })]);
  const { rows } = await listPullRequests(REPO, { fetch, ...ONE });
  assert.equal(rows[0].head, 'gone');
  assert.equal(rows[0].headRepo, '');
});

test('merged and closed pull requests keep their state', async () => {
  const merged = pull(1, {
    state: 'closed',
    mergedAt: '2025-01-02T00:00:00Z',
  });
  const closed = pull(2, { state: 'closed' });
  const { fetch } = fakeHost([merged, closed]);
  const { rows } = await listPullRequests(REPO, {
    fetch,
    state: 'all',
    ...ONE,
  });
  const states = Object.fromEntries(rows.map((r) => [r.number, r.state]));
  assert.deepEqual(states, { 1: 'merged', 2: 'closed' });
});

test('rows come newest first', async () => {
  const { fetch } = fakeHost([pull(1), pull(3), pull(2)]);
  const { rows } = await listPullRequests(REPO, { fetch, ...ONE });
  assert.deepEqual(
    rows.map((row) => row.number),
    [3, 2, 1],
  );
});

test('the state and the page size go into the request', async () => {
  const { fetch, calls } = fakeHost([]);
  await listPullRequests(REPO, { fetch, state: 'closed', ...ONE });
  const url = new URL(rest(calls)[0].url);
  assert.equal(url.pathname, '/repos/acme/widgets/pulls');
  assert.equal(url.searchParams.get('state'), 'closed');
  assert.equal(url.searchParams.get('per_page'), '100');
});

test('without a token no GraphQL call is made', async () => {
  const { fetch, calls } = fakeHost([pull(1), pull(2)]);
  const { rows } = await listPullRequests(REPO, { fetch, ...ONE });
  assert.equal(graph(calls).length, 0);
  assert.deepEqual(
    rows.map((row) => row.conflict),
    ['unknown', 'unknown'],
  );
  assert.equal(rest(calls)[0].init.headers.Authorization, undefined);
});

test('with a token the conflict markers come from GraphQL', async () => {
  const graphql = () =>
    jsonResponse(200, {
      data: {
        repository: {
          p1: { mergeable: 'CONFLICTING' },
          p2: { mergeable: 'MERGEABLE' },
          p3: { mergeable: 'UNKNOWN' },
          p4: null,
        },
      },
    });
  const all = [pull(1), pull(2), pull(3), pull(4)];
  const { fetch, calls } = fakeHost(all, { graphql });
  const options = { fetch, token: 'secret', ...ONE };
  const { rows } = await listPullRequests(REPO, options);
  const marks = Object.fromEntries(rows.map((r) => [r.number, r.conflict]));
  assert.deepEqual(marks, {
    1: 'conflicts',
    2: 'clean',
    3: 'unknown',
    4: 'unknown',
  });
  assert.equal(graph(calls).length, 1);
  assert.equal(graph(calls)[0].init.method, 'POST');
  assert.equal(graph(calls)[0].init.headers.Authorization, 'Bearer secret');
});

test('closed pull requests are not asked about in GraphQL', async () => {
  const closed = pull(1, { state: 'closed' });
  const { fetch, calls } = fakeHost([closed]);
  const options = { fetch, token: 'secret', state: 'closed', ...ONE };
  const { rows } = await listPullRequests(REPO, options);
  assert.equal(graph(calls).length, 0);
  assert.equal(rows[0].conflict, 'unknown');
});

test('a GraphQL failure leaves the list with unknown markers', async () => {
  const graphql = () => jsonResponse(500, { message: 'boom' });
  const { fetch } = fakeHost([pull(1)], { graphql });
  const options = { fetch, token: 'secret', ...ONE };
  const { rows } = await listPullRequests(REPO, options);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].conflict, 'unknown');
});

test('GraphQL is asked a hundred pull requests at a time', async () => {
  const { fetch, calls } = fakeHost(pulls(1, 150));
  const options = { fetch, token: 'secret', limit: 150, ...ONE };
  const { rows } = await listPullRequests(REPO, options);
  assert.equal(rows.length, 150);
  assert.equal(graph(calls).length, 2);
  assert.ok(rows.every((row) => row.conflict === 'clean'));
});

test('the list stops at the limit and says there is more', async () => {
  const { fetch, calls } = fakeHost(pulls(1, 250));
  const { rows, more } = await listPullRequests(REPO, { fetch, ...ONE });
  assert.equal(rows.length, 200);
  assert.equal(more, true);
  assert.equal(rest(calls).length, 2);
});

test('a list that fits the limit exactly has no more', async () => {
  const { fetch } = fakeHost(pulls(1, 100));
  const options = { fetch, limit: 100, ...ONE };
  const { rows, more } = await listPullRequests(REPO, options);
  assert.equal(rows.length, 100);
  assert.equal(more, false);
});

test('a limit below a page cuts the page', async () => {
  const { fetch } = fakeHost(pulls(1, 100));
  const options = { fetch, limit: 50, ...ONE };
  const { rows, more } = await listPullRequests(REPO, options);
  assert.equal(rows.length, 50);
  assert.equal(more, true);
});

const failing = (status, body, headers) => async () =>
  jsonResponse(status, body, headers);

test('a refused token is an AUTH error', async () => {
  const fetch = failing(401, { message: 'Bad credentials' });
  await assert.rejects(
    listPullRequests(REPO, { fetch, token: 'bad', ...ONE }),
    { code: 'GITHUB_AUTH' },
  );
});

test('a rate limit carries the time it resets', async () => {
  const headers = { 'x-ratelimit-reset': '1700000000' };
  const fetch = failing(403, { message: 'API rate limit exceeded' }, headers);
  await assert.rejects(listPullRequests(REPO, { fetch, ...ONE }), (error) => {
    assert.equal(error.code, 'GITHUB_RATE_LIMIT');
    assert.equal(error.reset, 1700000000 * 1000);
    return true;
  });
});

test('a missing repository is a NOT_FOUND error', async () => {
  const fetch = failing(404, { message: 'Not Found' });
  await assert.rejects(listPullRequests(REPO, { fetch, ...ONE }), {
    code: 'GITHUB_NOT_FOUND',
  });
});

test('a network failure is a NETWORK error', async () => {
  const fetch = async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  };
  await assert.rejects(listPullRequests(REPO, { fetch, ...ONE }), {
    code: 'GITHUB_NETWORK',
  });
});

test('an aborted request stops with the abort error', async () => {
  const controller = new AbortController();
  const fetch = async (_url, init) => {
    controller.abort();
    init.signal.throwIfAborted();
    return jsonResponse(200, []);
  };
  const options = { fetch, signal: controller.signal, ...ONE };
  await assert.rejects(listPullRequests(REPO, options), { name: 'AbortError' });
});

test('the GraphQL query names each pull request once', () => {
  const query = mergeableQuery([3, 9]);
  assert.match(query, /p3: pullRequest\(number: 3\) \{ mergeable \}/);
  assert.match(query, /p9: pullRequest\(number: 9\) \{ mergeable \}/);
  assert.match(query, /repository\(owner: \$owner, name: \$name\)/);
});

test('entries that are not pull requests are skipped', async () => {
  const { fetch } = fakeHost([pull(1), null, { title: 'no number' }]);
  const { rows } = await listPullRequests(REPO, { fetch, ...ONE });
  assert.deepEqual(
    rows.map((row) => row.number),
    [1],
  );
});
