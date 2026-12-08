'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../helpers.js');
const { makeRepo, sink, tempDir, waitUntil, stopSession } = helpers;
const { pkgJson, lockV3 } = require('../deps-helpers.js');
const { Session } = require('../../lib/session/session.js');
const { createGitRepo } = require('../../lib/git/git.js');
const { setTheme } = require('../../lib/term/ansi.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
const MINUTE = 60 * 1000;
const START = 1_700_000_000_000;

// A repository with a committed manifest and lockfile, and one changed file
const makeProject = () => {
  const repo = makeRepo();
  const deps = { lodash: '^1.0.0' };
  repo.write('package.json', pkgJson(deps));
  repo.write('package-lock.json', lockV3(deps, { lodash: '1.0.0' }));
  repo.write('lib/a.js', 'one\n');
  repo.git(['add', '.']);
  repo.git(['commit', '-m', 'first commit']);
  repo.write('lib/a.js', 'one\ntwo\n');
  return repo;
};

// A stand-in for npm: counts the reports it was asked for
const makeNpm = () => {
  const calls = { audit: 0, outdated: 0 };
  const audit = new Map();
  const outdated = new Map();
  const report = async (top, kind) => {
    calls[kind]++;
    return kind === 'audit' ? audit : outdated;
  };
  return { calls, report };
};

const writeSettings = (home, npm) => {
  const file = path.join(home, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ npm }));
};

const setup = (t, npm = {}) => {
  const repo = makeProject();
  const home = tempDir('reslop-npmdisk-home-');
  const cache = tempDir('reslop-npmdisk-cache-');
  const clock = { now: START };
  const env = { XDG_CACHE_HOME: cache };
  const fake = makeNpm();
  const sessions = [];
  writeSettings(home, npm);
  t.after(async () => {
    setTheme('dark');
    for (const session of sessions) stopSession(session);
    fs.rmSync(cache, RM);
    fs.rmSync(home, RM);
    await helpers.removeTree(repo.dir);
  });
  // Opens a session the way the cli does, with npm replaced by `fake`
  const open = async (extra = {}) => {
    const base = createGitRepo();
    const loadExtras = (loaded, options) =>
      base.loadExtras(loaded, { ...options, report: fake.report });
    const session = new Session({
      cwd: repo.dir,
      stdout: sink(),
      repo: { ...base, loadExtras },
      color: false,
      startPane: 'dashboard',
      npmSettings: true,
      npmCache: { env, now: () => clock.now },
      settingsEnv: { RESLOP_CONFIG_DIR: home },
      ...extra,
    });
    sessions.push(session);
    await session.ensureRepo();
    session.lifecycle.applyPrefs();
    await session.load();
    return session;
  };
  return { repo, home, clock, fake, open };
};

test('with the defaults no npm report is asked for', async (t) => {
  const { open, fake } = setup(t);
  const ui = await open();
  assert.deepEqual(fake.calls, { audit: 0, outdated: 0 });
  assert.equal(ui.busy, '');
});

test('both on: one audit and one outdated on the first run', async (t) => {
  const { open, fake } = setup(t, { audit: true, outdated: true });
  await open();
  assert.deepEqual(fake.calls, { audit: 1, outdated: 1 });
});

test('a second run within the TTL takes the reports from disk', async (t) => {
  const { open, fake, clock } = setup(t, { audit: true, outdated: true });
  await open();
  clock.now += 10 * MINUTE;
  const second = await open();
  assert.deepEqual(fake.calls, { audit: 1, outdated: 1 });
  assert.equal(second.busy, '');
});

test('a changed lockfile asks npm again', async (t) => {
  const { open, fake, repo } = setup(t, { audit: true, outdated: true });
  await open();
  repo.write('package-lock.json', `${repo.read('package-lock.json')}\n`);
  await open();
  assert.deepEqual(fake.calls, { audit: 2, outdated: 2 });
});

test('an expired TTL asks npm again', async (t) => {
  const npm = { audit: true, outdated: true, ttlMinutes: 30 };
  const { open, fake, clock } = setup(t, npm);
  await open();
  clock.now += 31 * MINUTE;
  await open();
  assert.deepEqual(fake.calls, { audit: 2, outdated: 2 });
});

test('audit alone asks only for the audit', async (t) => {
  const { open, fake } = setup(t, { audit: true });
  await open();
  assert.deepEqual(fake.calls, { audit: 1, outdated: 0 });
});

test('outdated alone asks only for the outdated report', async (t) => {
  const { open, fake } = setup(t, { outdated: true });
  await open();
  assert.deepEqual(fake.calls, { audit: 0, outdated: 1 });
});

test('a disk hit for one kind does not answer the other', async (t) => {
  const { open, fake, home } = setup(t, { audit: true });
  await open();
  writeSettings(home, { audit: true, outdated: true });
  await open();
  assert.deepEqual(fake.calls, { audit: 2, outdated: 1 });
});

test('a session without npmCache never writes to disk', async (t) => {
  const { open, fake, clock } = setup(t, { audit: true, outdated: true });
  await open({ npmCache: null });
  clock.now += MINUTE;
  await open({ npmCache: null });
  assert.deepEqual(fake.calls, { audit: 2, outdated: 2 });
});

test('the check key runs both reports whatever the settings', async (t) => {
  const { open, fake } = setup(t);
  const ui = await open();
  ui.packages.check();
  const done = () => fake.calls.audit === 1 && ui.busy === '';
  assert.ok(await waitUntil(done));
  assert.deepEqual(fake.calls, { audit: 1, outdated: 1 });
});

test('the check key ignores a fresh disk copy', async (t) => {
  const { open, fake } = setup(t, { audit: true, outdated: true });
  const ui = await open();
  ui.packages.check();
  const done = () => fake.calls.audit === 2 && ui.busy === '';
  assert.ok(await waitUntil(done));
  assert.deepEqual(fake.calls, { audit: 2, outdated: 2 });
});

test('the check key says so when the view is a commit', async (t) => {
  const { open, fake } = setup(t);
  const ui = await open();
  ui.rev = 'abc1234';
  ui.packages.check();
  assert.equal(ui.status, 'no npm check here');
  assert.deepEqual(fake.calls, { audit: 0, outdated: 0 });
});
