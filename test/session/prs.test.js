'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../helpers.js');
const { openDashboard, frameText, press, waitUntil } = helpers;
const { tempDir, removeTree, jsonResponse } = helpers;
const {
  pull,
  pulls,
  fakeHost,
  restCalls,
  graphCalls,
  snake,
} = require('../pr-helpers.js');

const GITHUB = 'https://github.com/acme/widgets.git';

// A dashboard on a repository with a remote, a host that answers from
// `rows`, and a settings folder of its own with no token
const open = async (t, options = {}) => {
  const { ui, repo, close } = await openDashboard();
  const home = tempDir('reslop-prs-');
  t.after(async () => {
    await ui.ops.idle();
    await close();
    await removeTree(home);
  });
  if (options.remote !== null) {
    repo.git(['remote', 'add', 'origin', options.remote ?? GITHUB]);
  }
  ui.settingsEnv = { RESLOP_CONFIG_DIR: home, ...options.env };
  const host = fakeHost(options.rows ?? [pull(1), pull(2), pull(3)], options);
  ui.fetchImpl = options.fetch ?? host.fetch;
  if (options.prefs) ui.prPrefs = { ...ui.prPrefs, ...options.prefs };
  return { ui, repo, home, host };
};

const loaded = (ui) => waitUntil(() => ui.prs.data !== null);

const states = (host) =>
  restCalls(host.calls).map((call) =>
    new URL(call.url).searchParams.get('state'),
  );

test('opening the dashboard asks the host for nothing', async (t) => {
  const { ui, host } = await open(t);
  frameText(ui);
  assert.equal(host.calls.length, 0);
  assert.match(frameText(ui), /not loaded/);
  assert.match(frameText(ui), /press o to open/);
});

test('the footer names the key of the tile', async (t) => {
  const { ui } = await open(t);
  assert.match(frameText(ui), /o prs/);
});

test('o opens the list and asks the host once', async (t) => {
  const { ui, host } = await open(t);
  press(ui, 'o');
  assert.equal(ui.pane, 'prs');
  assert.ok(await loaded(ui));
  const text = frameText(ui);
  assert.match(text, /change 3/);
  assert.match(text, /change 1/);
  assert.match(text, /prs \(open\)/);
  assert.deepEqual(states(host), ['open']);
});

test('a row shows its number, author, branches and state', async (t) => {
  const draft = pull(5, { draft: true });
  const { ui } = await open(t, { rows: [draft, pull(4)] });
  press(ui, 'o');
  await loaded(ui);
  const text = frameText(ui);
  assert.match(text, /#5\s+change 5\s+ada\s+topic-5 → main\s+draft/);
  assert.match(text, /#4\s+change 4/);
});

test('a conflict is shown only for an open pull request', async (t) => {
  const graphql = () =>
    jsonResponse(200, {
      data: { repository: { p1: { mergeable: 'CONFLICTING' } } },
    });
  const { ui } = await open(t, {
    rows: [pull(1)],
    env: { GITHUB_TOKEN: 'tok' },
    graphql,
  });
  press(ui, 'o');
  await loaded(ui);
  assert.match(frameText(ui), /#1\s+change 1.*conflicts/);
});

test('without a token the marker is unknown', async (t) => {
  const { ui, host } = await open(t, { rows: [pull(1)] });
  press(ui, 'o');
  await loaded(ui);
  assert.match(frameText(ui), /#1\s+change 1.*unknown/);
  assert.equal(graphCalls(host.calls).length, 0);
});

test('the token goes to the host and is never shown', async (t) => {
  const env = { GITHUB_TOKEN: 'tok_secret_123' };
  const { ui, host } = await open(t, { env });
  press(ui, 'o');
  await loaded(ui);
  const [first] = restCalls(host.calls);
  assert.equal(first.init.headers.Authorization, 'Bearer tok_secret_123');
  assert.equal(graphCalls(host.calls).length, 1);
  assert.ok(!frameText(ui).includes('tok_secret_123'));
  assert.ok(!ui.status.includes('tok_secret_123'));
  assert.ok(!JSON.stringify(ui.view()).includes('tok_secret_123'));
});

test('tab goes open, closed, all and asks for each state', async (t) => {
  const { ui, host } = await open(t);
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'tab');
  assert.match(frameText(ui), /prs \(closed\)/);
  await waitUntil(() => states(host).length === 2);
  press(ui, 'tab');
  assert.match(frameText(ui), /prs \(all\)/);
  await waitUntil(() => states(host).length === 3);
  press(ui, 'tab');
  assert.match(frameText(ui), /prs \(open\)/);
  assert.deepEqual(states(host), ['open', 'closed', 'all']);
});

test('the setting picks the state the list opens on', async (t) => {
  const prefs = { state: 'closed' };
  const { ui, host } = await open(t, { prefs });
  press(ui, 'o');
  await loaded(ui);
  assert.deepEqual(states(host), ['closed']);
  assert.match(frameText(ui), /prs \(closed\)/);
});

test('a list that was read is shown again without a request', async (t) => {
  const { ui, host } = await open(t);
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'escape');
  assert.equal(ui.pane, 'dashboard');
  press(ui, 'o');
  await ui.ops.idle();
  assert.equal(restCalls(host.calls).length, 1);
  assert.match(frameText(ui), /change 3/);
});

test('control r asks the host again', async (t) => {
  const { ui, host } = await open(t);
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'ctrl-r');
  await waitUntil(() => restCalls(host.calls).length === 2);
  assert.equal(restCalls(host.calls).length, 2);
});

test('a ttl of zero asks the host every time', async (t) => {
  const prefs = { ttlMinutes: 0 };
  const { ui, host } = await open(t, { prefs });
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'escape');
  press(ui, 'o');
  await waitUntil(() => restCalls(host.calls).length === 2);
  assert.equal(restCalls(host.calls).length, 2);
});

test('the list is kept on disk and read when memory is empty', async (t) => {
  const { ui, host, home } = await open(t);
  ui.npmCache = { env: { XDG_CACHE_HOME: home } };
  press(ui, 'o');
  await loaded(ui);
  const files = fs.readdirSync(path.join(home, 'reslop'));
  assert.ok(files.some((name) => /^pr-.*\.json$/.test(name)));
  press(ui, 'escape');
  ui.prs.memory.clear();
  ui.prs.data = null;
  press(ui, 'o');
  await loaded(ui);
  assert.equal(restCalls(host.calls).length, 1);
  assert.match(frameText(ui), /change 3/);
});

test('a ttl of zero keeps nothing on disk', async (t) => {
  const prefs = { ttlMinutes: 0 };
  const { ui, home } = await open(t, { prefs });
  ui.npmCache = { env: { XDG_CACHE_HOME: home } };
  press(ui, 'o');
  await loaded(ui);
  const dir = path.join(home, 'reslop');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  assert.ok(!names.some((name) => name.startsWith('pr-')));
});

test('the limit cuts the list and the screen says so', async (t) => {
  const prefs = { limit: 3 };
  const { ui } = await open(t, { rows: pulls(1, 8), prefs });
  press(ui, 'o');
  await loaded(ui);
  assert.equal(ui.prs.rows().length, 3);
  assert.match(frameText(ui), /more pull requests exist than are listed/);
});

test('the cursor moves with the arrows and stops at the ends', async (t) => {
  const { ui } = await open(t);
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'down', 'down', 'down', 'down');
  assert.equal(ui.nav.prsCursor, 2);
  press(ui, 'up', 'up', 'up', 'up');
  assert.equal(ui.nav.prsCursor, 0);
});

test('enter opens the pull request and the list comes back', async (t) => {
  const { ui } = await open(t);
  const opened = [];
  ui.openChange = async (url, row) => {
    opened.push({ url, number: row.number });
  };
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'down');
  press(ui, 'enter');
  await ui.ops.idle();
  assert.deepEqual(opened, [
    { url: 'https://github.com/acme/widgets/pull/2', number: 2 },
  ]);
  assert.equal(ui.pane, 'prs');
  assert.equal(ui.nav.prsCursor, 1);
  assert.equal(ui.term.paused, false);
});

test('the terminal is given away while the pull request is open', async (t) => {
  const { ui } = await open(t);
  let during = null;
  ui.openChange = async () => {
    during = ui.term.paused;
  };
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'enter');
  await ui.ops.idle();
  assert.equal(during, true);
  assert.equal(ui.term.paused, false);
});

test('a pull request that cannot be opened shows why', async (t) => {
  const { ui } = await open(t);
  ui.openChange = async () => {
    throw new Error('GitHub pull request not found');
  };
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'enter');
  await ui.ops.idle();
  assert.equal(ui.status, 'GitHub pull request not found');
  assert.equal(ui.pane, 'prs');
  assert.equal(ui.term.paused, false);
});

test('enter on an empty list does nothing', async (t) => {
  const { ui } = await open(t, { rows: [] });
  let calls = 0;
  ui.openChange = async () => {
    calls += 1;
  };
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'enter');
  await ui.ops.idle();
  assert.equal(calls, 0);
  assert.match(frameText(ui), /no open pull requests/);
});

test('escape on the list goes back to the dashboard', async (t) => {
  const { ui } = await open(t);
  press(ui, 'o');
  await loaded(ui);
  press(ui, 'escape');
  assert.equal(ui.pane, 'dashboard');
});

test('leaving the list stops a request that is running', async (t) => {
  let signal = null;
  const fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      signal = init.signal;
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  const { ui } = await open(t, { fetch });
  press(ui, 'o');
  await waitUntil(() => signal !== null);
  assert.match(frameText(ui), /loading/);
  press(ui, 'escape');
  assert.equal(signal.aborted, true);
  assert.equal(ui.prs.loading, false);
  await ui.ops.idle();
  assert.equal(ui.pane, 'dashboard');
  assert.equal(ui.status, '');
});

test('a request that takes too long ends with a message', async (t) => {
  const fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  const { ui } = await open(t, { fetch });
  ui.prs.timeoutMs = 20;
  press(ui, 'o');
  await waitUntil(() => ui.prs.message !== '');
  assert.equal(ui.status, 'timed out');
  assert.match(frameText(ui), /timed out/);
});

test('a refused token is told in one line', async (t) => {
  const rest = () => jsonResponse(401, { message: 'Bad credentials' });
  const { ui } = await open(t, { rest, env: { GITHUB_TOKEN: 'tok_bad' } });
  press(ui, 'o');
  await waitUntil(() => ui.prs.message !== '');
  assert.equal(ui.status, 'the token was refused');
  const text = frameText(ui);
  assert.match(text, /the token was refused/);
  assert.ok(!text.includes('tok_bad'));
});

test('a private repository without a token names the variable', async (t) => {
  const rest = () => jsonResponse(404, { message: 'Not Found' });
  const { ui } = await open(t, { rest });
  press(ui, 'o');
  await waitUntil(() => ui.prs.message !== '');
  assert.match(ui.status, /not found or private \(set GITHUB_TOKEN\)/);
});

test('a rate limit says when it resets', async (t) => {
  const reset = `${Math.floor(Date.now() / 1000) + 600}`;
  const rest = () =>
    jsonResponse(
      403,
      { message: 'API rate limit exceeded' },
      { 'x-ratelimit-reset': reset },
    );
  const { ui } = await open(t, { rest });
  press(ui, 'o');
  await waitUntil(() => ui.prs.message !== '');
  assert.match(ui.status, /^rate limit reached, resets at \d\d:\d\d$/);
});

test('an offline host is told as such', async (t) => {
  const fetch = async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  };
  const { ui } = await open(t, { fetch });
  ui.prs.timeoutMs = 60 * 1000;
  press(ui, 'o');
  await waitUntil(() => ui.prs.message !== '', 8000);
  assert.match(ui.status, /offline/);
});

test('a repository with no remote says so and asks nothing', async (t) => {
  const { ui, host } = await open(t, { remote: null });
  press(ui, 'o');
  await ui.ops.idle();
  assert.match(ui.status, /no remote/);
  assert.match(frameText(ui), /this repository has no remote/);
  assert.equal(host.calls.length, 0);
});

test('a remote of another host is not supported', async (t) => {
  const remote = 'https://example.com/acme/widgets.git';
  const { ui, host } = await open(t, { remote });
  press(ui, 'o');
  await ui.ops.idle();
  assert.match(frameText(ui), /only GitHub and GitLab are supported/);
  assert.equal(host.calls.length, 0);
});

test('a GitLab remote lists its merge requests', async (t) => {
  const remote = 'git@gitlab.com:group/app.git';
  const answer = snake([
    {
      iid: 9,
      title: 'fix it',
      state: 'opened',
      author: { username: 'bob' },
      sourceBranch: 'fix',
      targetBranch: 'main',
      sourceProjectId: 1,
      targetProjectId: 1,
      webUrl: 'https://gitlab.com/group/app/-/merge_requests/9',
      updatedAt: '2025-01-01T00:00:00Z',
      hasConflicts: true,
    },
  ]);
  const fetch = async () => jsonResponse(200, answer);
  const { ui } = await open(t, { remote, fetch });
  press(ui, 'o');
  await loaded(ui);
  assert.match(frameText(ui), /#9\s+fix it\s+bob\s+fix → main/);
  assert.match(frameText(ui), /conflicts/);
});
