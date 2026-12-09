'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { tempDir } = require('../helpers.js');
const { pkgJson, lockV3 } = require('../deps-helpers.js');
const {
  cacheDir,
  reportFile,
  readReports,
  writeReports,
} = require('../../lib/deps/report-cache.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
const MINUTE = 60 * 1000;
const START = 1_700_000_000_000;

const audit = new Map([['lodash', { severity: 'high', via: [] }]]);
const outdated = new Map([['lodash', { current: '1.0.0', latest: '2.0.0' }]]);

const setup = (t) => {
  const root = tempDir('reslop-report-root-');
  const cache = tempDir('reslop-report-cache-');
  t.after(() => {
    fs.rmSync(root, RM);
    fs.rmSync(cache, RM);
  });
  const deps = { lodash: '^1.0.0' };
  fs.writeFileSync(path.join(root, 'package.json'), pkgJson(deps));
  const lock = lockV3(deps, { lodash: '1.0.0' });
  fs.writeFileSync(path.join(root, 'package-lock.json'), lock);
  const env = { XDG_CACHE_HOME: cache };
  const clock = { now: START };
  const options = { env, now: () => clock.now, ttlMinutes: 60 };
  return { root, cache, env, clock, options };
};

const BOTH = ['audit', 'outdated'];

test('a stored report is read back while it is fresh', (t) => {
  const { root, options, clock } = setup(t);
  const stored = writeReports(
    root,
    { auditMap: audit, outdatedMap: outdated },
    options,
  );
  assert.equal(stored, true);
  clock.now += 59 * MINUTE;
  const found = readReports(root, BOTH, options);
  assert.deepEqual(found.auditMap, audit);
  assert.deepEqual(found.outdatedMap, outdated);
});

test('a report older than the TTL is a miss', (t) => {
  const { root, options, clock } = setup(t);
  writeReports(root, { auditMap: audit, outdatedMap: outdated }, options);
  clock.now += 61 * MINUTE;
  assert.equal(readReports(root, BOTH, options), null);
});

test('a clock that went back is a miss', (t) => {
  const { root, options, clock } = setup(t);
  writeReports(root, { auditMap: audit, outdatedMap: outdated }, options);
  clock.now -= MINUTE;
  assert.equal(readReports(root, BOTH, options), null);
});

test('a changed lockfile is a miss', (t) => {
  const { root, options } = setup(t);
  writeReports(root, { auditMap: audit, outdatedMap: outdated }, options);
  const lock = path.join(root, 'package-lock.json');
  fs.appendFileSync(lock, ' \n');
  assert.equal(readReports(root, BOTH, options), null);
});

test('a changed manifest is a miss', (t) => {
  const { root, options } = setup(t);
  writeReports(root, { auditMap: audit, outdatedMap: outdated }, options);
  const manifest = path.join(root, 'package.json');
  fs.writeFileSync(manifest, pkgJson({ lodash: '^1.0.0', left: '^1.0.0' }));
  assert.equal(readReports(root, BOTH, options), null);
});

test('a corrupt file is a miss and can be written over', (t) => {
  const { root, options } = setup(t);
  const file = reportFile(root, options);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ not json');
  assert.equal(readReports(root, BOTH, options), null);
  assert.equal(writeReports(root, { auditMap: audit }, options), true);
  assert.ok(readReports(root, ['audit'], options));
});

test('a file of another version or shape is a miss', (t) => {
  const { root, options } = setup(t);
  const file = reportFile(root, options);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 99, audit: [] }));
  assert.equal(readReports(root, ['audit'], options), null);
  const bad = { version: 1, checkedAt: START, audit: ['x'], outdated: [] };
  fs.writeFileSync(file, JSON.stringify(bad));
  assert.equal(readReports(root, ['audit'], options), null);
});

test('a missing folder is a miss, and the write creates it', (t) => {
  const { root, cache, clock } = setup(t);
  const env = { XDG_CACHE_HOME: path.join(cache, 'deep', 'er') };
  const options = { env, now: () => clock.now, ttlMinutes: 60 };
  assert.equal(readReports(root, BOTH, options), null);
  const reports = { auditMap: audit, outdatedMap: outdated };
  assert.equal(writeReports(root, reports, options), true);
  assert.ok(readReports(root, BOTH, options));
});

test('a write that fails reports false and does not throw', (t) => {
  const { root, cache, clock } = setup(t);
  const blocker = path.join(cache, 'blocker');
  fs.writeFileSync(blocker, 'a file, not a folder');
  const env = { XDG_CACHE_HOME: blocker };
  const options = { env, now: () => clock.now, ttlMinutes: 60 };
  assert.equal(writeReports(root, { auditMap: audit }, options), false);
});

test('a kind that was not stored is a miss, the others still hit', (t) => {
  const { root, options } = setup(t);
  writeReports(root, { auditMap: audit, outdatedMap: null }, options);
  assert.equal(readReports(root, BOTH, options), null);
  assert.equal(readReports(root, ['outdated'], options), null);
  const found = readReports(root, ['audit'], options);
  assert.deepEqual(found.auditMap, audit);
  assert.equal(found.outdatedMap, undefined);
});

test('each project root has its own file', (t) => {
  const { root, options } = setup(t);
  const other = path.join(root, 'other');
  assert.notEqual(reportFile(root, options), reportFile(other, options));
});

test('cacheDir follows XDG, then LocalAppData, then the home folder', () => {
  const xdg = { XDG_CACHE_HOME: path.join(os.tmpdir(), 'xdg') };
  assert.equal(cacheDir(xdg, 'linux'), path.join(os.tmpdir(), 'xdg', 'reslop'));
  const local = { LOCALAPPDATA: path.join(os.tmpdir(), 'local') };
  assert.equal(
    cacheDir(local, 'win32'),
    path.join(os.tmpdir(), 'local', 'reslop'),
  );
  const home = path.join(os.homedir(), '.cache', 'reslop');
  assert.equal(cacheDir({}, 'linux'), home);
  assert.equal(cacheDir(local, 'linux'), home);
});
