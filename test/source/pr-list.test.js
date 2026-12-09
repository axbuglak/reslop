'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  readPages,
  sortRows,
  listFailure,
} = require('../../lib/source/pr-list.js');

const fakeClient = (pages) => {
  const asked = [];
  const client = {
    request: async (url) => {
      asked.push(url);
      return pages[asked.length - 1];
    },
    parseJson: (body) => body,
    nextPage: (headers) => headers.next ?? '',
  };
  return { client, asked };
};

test('pages are read until the host has no next one', async () => {
  const pages = [
    { body: [1, 2], headers: { next: 'page-2' } },
    { body: [3], headers: {} },
  ];
  const { client, asked } = fakeClient(pages);
  const read = await readPages(client, 'page-1', {}, 10);
  assert.deepEqual(read, { entries: [1, 2, 3], more: false });
  assert.deepEqual(asked, ['page-1', 'page-2']);
});

test('reading stops at the limit when the host has a next page', async () => {
  const pages = [
    { body: [1, 2], headers: { next: 'page-2' } },
    { body: [3, 4], headers: {} },
  ];
  const { client, asked } = fakeClient(pages);
  const read = await readPages(client, 'page-1', {}, 2);
  assert.deepEqual(read, { entries: [1, 2], more: true });
  assert.equal(asked.length, 1);
});

test('a page over the limit is cut and counted as more', async () => {
  const { client } = fakeClient([{ body: [1, 2, 3], headers: {} }]);
  const read = await readPages(client, 'page-1', {}, 2);
  assert.deepEqual(read, { entries: [1, 2], more: true });
});

test('rows are sorted by the time they were updated, newest first', () => {
  const rows = [{ updated: 1 }, { updated: 3 }, { updated: 2 }];
  const sorted = sortRows(rows);
  assert.deepEqual(
    sorted.map((row) => row.updated),
    [3, 2, 1],
  );
  assert.deepEqual(rows[0], { updated: 1 });
});

test('a missing repository suggests the token only when there is none', () => {
  const error = { code: 'GITHUB_NOT_FOUND' };
  const bare = listFailure(error, { token: false, tokenName: 'GITHUB_TOKEN' });
  assert.match(bare, /not found or private \(set GITHUB_TOKEN\)/);
  const named = listFailure(error, { token: true, tokenName: 'GITHUB_TOKEN' });
  assert.equal(named, 'repository not found or private');
});

test('a refused token and a network failure have their own lines', () => {
  assert.equal(listFailure({ code: 'GITLAB_AUTH' }), 'the token was refused');
  const offline = listFailure({ code: 'GITLAB_NETWORK' });
  assert.match(offline, /offline/);
});

test('a rate limit tells when it resets', () => {
  const reset = new Date(2025, 0, 1, 9, 5).getTime();
  const text = listFailure({ code: 'GITHUB_RATE_LIMIT', reset });
  assert.equal(text, 'rate limit reached, resets at 09:05');
  assert.equal(
    listFailure({ code: 'GITHUB_RATE_LIMIT' }),
    'rate limit reached',
  );
});

test('another failure shows its own message and nothing else', () => {
  const error = new Error('GitHub API: boom');
  error.code = 'GITHUB_HTTP';
  error.token = 'must not appear';
  assert.equal(listFailure(error), 'GitHub API: boom');
  assert.equal(listFailure(undefined), 'request failed');
});
