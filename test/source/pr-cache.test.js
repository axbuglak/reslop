'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const cache = require('../../lib/source/pr-cache.js');
const { cacheKey, listFile, readList, writeList } = cache;
const { tempDir, removeTree } = require('../helpers.js');

const REPO = {
  kind: 'github',
  origin: 'https://github.com',
  project: 'acme/widgets',
};
const LIST = { rows: [{ number: 1, title: 'one' }], more: true };

const setup = (t) => {
  const home = tempDir('reslop-prcache-');
  t.after(() => removeTree(home));
  return { env: { XDG_CACHE_HOME: home, LOCALAPPDATA: home }, home };
};

test('a list written is read back while it is fresh', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', '');
  assert.equal(writeList(key, LIST, { env, now: () => 1000 }), true);
  const options = { env, ttlMinutes: 5, now: () => 1000 + 60 * 1000 };
  assert.deepEqual(readList(key, options), { ...LIST, savedAt: 1000 });
});

test('a list older than the ttl is a miss', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', '');
  writeList(key, LIST, { env, now: () => 1000 });
  const options = { env, ttlMinutes: 5, now: () => 1000 + 5 * 60 * 1000 };
  assert.equal(readList(key, options), null);
});

test('a ttl of zero never reads', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', '');
  writeList(key, LIST, { env, now: () => 1000 });
  const options = { env, ttlMinutes: 0, now: () => 1000 };
  assert.equal(readList(key, options), null);
});

test('a list saved in the future is a miss', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', '');
  writeList(key, LIST, { env, now: () => 9000 });
  const options = { env, ttlMinutes: 5, now: () => 1000 };
  assert.equal(readList(key, options), null);
});

test('the key tells the state and the kind of access apart', () => {
  const open = cacheKey(REPO, 'open', '');
  assert.notEqual(open, cacheKey(REPO, 'closed', ''));
  assert.notEqual(open, cacheKey(REPO, 'open', 'secret'));
  const other = { ...REPO, project: 'acme/other' };
  assert.notEqual(open, cacheKey(other, 'open', ''));
});

test('the key and the file never hold the token', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', 'ghp_verysecret');
  assert.ok(!key.includes('ghp_verysecret'));
  assert.ok(!listFile(key, { env }).includes('ghp_verysecret'));
  writeList(key, LIST, { env, now: () => 1 });
  const text = fs.readFileSync(listFile(key, { env }), 'utf8');
  assert.ok(!text.includes('ghp_verysecret'));
});

test('a corrupt or foreign file is a miss and never throws', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', '');
  const file = listFile(key, { env });
  const options = { env, ttlMinutes: 5, now: () => 1000 };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const text of ['not json {', '[]', '{"version":9}', '{"version":1}']) {
    fs.writeFileSync(file, text);
    assert.equal(readList(key, options), null, text);
  }
});

test('a missing file is a miss', (t) => {
  const { env } = setup(t);
  const key = cacheKey(REPO, 'open', '');
  assert.equal(readList(key, { env, ttlMinutes: 5 }), null);
});

test('a folder that cannot be written is reported, not thrown', (t) => {
  const { home } = setup(t);
  const blocker = path.join(home, 'blocked');
  fs.writeFileSync(blocker, 'a file where a folder is needed');
  const broken = { XDG_CACHE_HOME: blocker, LOCALAPPDATA: blocker };
  const key = cacheKey(REPO, 'open', '');
  assert.equal(writeList(key, LIST, { env: broken }), false);
});
