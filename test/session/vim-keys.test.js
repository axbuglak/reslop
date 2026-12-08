'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { VimKeys, SECOND_KEY } = require('../../lib/session/vim-keys.js');
const { SCHEMA } = require('../../lib/session/settings.js');
const { actionFromKey } = require('../../lib/input/actions.js');
const { treeShown } = require('../../lib/session/view.js');
const { openDashboard, frameText, press, tempDir } = require('../helpers.js');
const { removeTree } = require('../helpers.js');

// A terminal whose timers fire when the test says so
const fakeTerm = () => {
  const timers = new Map();
  return {
    timers,
    later: (name, fn) => {
      if (!timers.has(name)) timers.set(name, fn);
    },
    cancel: (name) => void timers.delete(name),
    fire: (name) => {
      const fn = timers.get(name);
      timers.delete(name);
      fn();
    },
  };
};

const keys = (keymap) => {
  const term = fakeTerm();
  return { term, vim: new VimKeys({ keymap, term }) };
};

test('the default keymap leaves every key as it is', () => {
  const { vim } = keys('default');
  for (const key of ['h', 'j', 'k', 'l', 'g', 'G', 'L', 'left']) {
    assert.equal(vim.translate(key), key);
  }
  assert.equal(vim.pending, false);
});

test('the vim keymap turns h j k l and G into movement keys', () => {
  const { vim } = keys('vim');
  assert.equal(vim.translate('h'), 'left');
  assert.equal(vim.translate('j'), 'down');
  assert.equal(vim.translate('k'), 'up');
  assert.equal(vim.translate('l'), 'right');
  assert.equal(vim.translate('G'), 'end');
});

test('the vim keymap leaves the arrows and the other keys alone', () => {
  const { vim } = keys('vim');
  for (const key of ['left', 'down', 'p', 'n', 'a', 'enter', 'ctrl-d']) {
    assert.equal(vim.translate(key), key);
  }
});

test('L does what l did before the vim keymap', () => {
  const { vim } = keys('vim');
  assert.equal(vim.translate('L'), 'l');
});

test('g g goes to the top', () => {
  const { vim, term } = keys('vim');
  assert.equal(vim.translate('g'), null);
  assert.equal(vim.pending, true);
  assert.ok(term.timers.has(SECOND_KEY));
  assert.equal(vim.translate('g'), 'home');
  assert.equal(vim.pending, false);
  assert.equal(term.timers.size, 0);
});

test('a lone g followed by another key does not break it', () => {
  const { vim, term } = keys('vim');
  assert.equal(vim.translate('g'), null);
  assert.equal(vim.translate('j'), 'down');
  assert.equal(vim.pending, false);
  assert.equal(term.timers.size, 0);
  assert.equal(vim.translate('g'), null);
  assert.equal(vim.translate('escape'), 'escape');
});

test('a g that waited too long starts again', () => {
  const { vim, term } = keys('vim');
  assert.equal(vim.translate('g'), null);
  term.fire(SECOND_KEY);
  assert.equal(vim.pending, false);
  assert.equal(vim.translate('g'), null);
  assert.equal(vim.pending, true);
});

const openVim = async (t) => {
  const home = tempDir('reslop-vim-home-');
  const { ui, repo, close } = await openDashboard();
  ui.settingsEnv = { RESLOP_CONFIG_DIR: home };
  t.after(async () => {
    await close();
    await removeTree(home);
  });
  press(ui, ',');
  const at = ui.settings.rows().findIndex((row) => row.key === 'keys.map');
  ui.nav.settingsCursor = at;
  press(ui, 'enter');
  assert.equal(ui.keymap, 'vim');
  press(ui, 'escape');
  assert.equal(ui.pane, 'dashboard');
  return { ui, repo, home };
};

test('j k G and g g walk the settings page', async (t) => {
  const { ui } = await openVim(t);
  press(ui, ',');
  assert.equal(ui.nav.settingsCursor, 0);
  press(ui, 'j', 'j');
  assert.equal(ui.nav.settingsCursor, 2);
  press(ui, 'k');
  assert.equal(ui.nav.settingsCursor, 1);
  press(ui, 'G');
  assert.equal(ui.nav.settingsCursor, SCHEMA.length - 1);
  press(ui, 'g', 'g');
  assert.equal(ui.nav.settingsCursor, 0);
  press(ui, 'down');
  assert.equal(ui.nav.settingsCursor, 1);
});

test('the arrows still work in the vim keymap', async (t) => {
  const { ui } = await openVim(t);
  press(ui, ',');
  press(ui, 'down', 'down', 'up');
  assert.equal(ui.nav.settingsCursor, 1);
  press(ui, 'end');
  assert.equal(ui.nav.settingsCursor, SCHEMA.length - 1);
  press(ui, 'home');
  assert.equal(ui.nav.settingsCursor, 0);
});

test('h and l move between the tiles of the repos screen', async (t) => {
  const { ui } = await openVim(t);
  const moves = [];
  ui.workspace.move = (x, y) => moves.push([x, y]);
  ui.nav.pane = 'repos';
  press(ui, 'h', 'l', 'j', 'k');
  assert.deepEqual(moves, [
    [-1, 0],
    [1, 0],
    [0, 1],
    [0, -1],
  ]);
});

test('h and l move the focus between the folders and the files', async (t) => {
  const { ui } = await openVim(t);
  press(ui, 'f');
  await ui.ops.idle();
  assert.equal(ui.pane, 'files');
  assert.equal(treeShown(ui), true);
  press(ui, 'h');
  assert.equal(ui.nav.folderFocus, true);
  press(ui, 'l');
  assert.equal(ui.nav.folderFocus, false);
});

test('the find box types h j k l g G L as letters', async (t) => {
  const { ui } = await openVim(t);
  press(ui, 'f');
  await ui.ops.idle();
  press(ui, '/');
  assert.equal(ui.mode, 'find');
  press(ui, 'h', 'j', 'k', 'l', 'g', 'g', 'G', 'L');
  assert.equal(ui.mode, 'find');
  assert.equal(ui.nav.find.query, 'hjklggGL');
});

test('the tasks screen types letters', async (t) => {
  const { ui } = await openVim(t);
  press(ui, 't');
  assert.equal(ui.pane, 'tasks');
  press(ui, 'insert', 'h', 'j', 'k', 'l', 'g', 'g');
  assert.equal(ui.pane, 'tasks');
  assert.ok(ui.editor.text.includes('hjklgg'));
});

test('the settings text row types letters', async (t) => {
  const { ui } = await openVim(t);
  press(ui, ',');
  const at = ui.settings.rows().findIndex((row) => row.type === 'text');
  assert.ok(at >= 0);
  ui.nav.settingsCursor = at;
  press(ui, 'enter');
  assert.equal(ui.mode, 'compose');
  press(ui, 'h', 'j', 'k', 'l', 'g', 'G');
  assert.ok(ui.editor.text.endsWith('hjklgG'));
});

test('the agents task box types letters', async (t) => {
  const { ui } = await openVim(t);
  press(ui, 'a');
  assert.equal(ui.pane, 'agents');
  ui.agents.focusTask();
  press(ui, 'h', 'j', 'k', 'l', 'g', 'G', 'L');
  assert.equal(ui.agents.task.text, 'hjklgGL');
  assert.equal(ui.pane, 'agents');
});

test('the footer of the npm screen shows L for the cleanup', async (t) => {
  const { ui } = await openVim(t);
  press(ui, 'r');
  assert.equal(ui.pane, 'npm');
  assert.match(frameText(ui), /cLeanup/);
});

test('the default keymap keeps l for the cleanup', async (t) => {
  const { ui, close } = await openDashboard();
  t.after(close);
  press(ui, 'r');
  assert.equal(ui.pane, 'npm');
  const text = frameText(ui);
  assert.match(text, /cleanup/);
  assert.doesNotMatch(text, /cLeanup/);
});

test('l changes nothing on the dashboard in any keymap', async (t) => {
  const { ui, close } = await openDashboard();
  t.after(close);
  press(ui, 'l');
  assert.equal(ui.status, '');
  assert.equal(ui.pane, 'dashboard');
});

const actionOf = (key, pane) => {
  const { vim } = keys('vim');
  return actionFromKey(vim.translate(key), pane);
};

test('j and k scroll a diff while h and l pick the block', () => {
  assert.equal(actionOf('j', 'diff'), 'scrollDown');
  assert.equal(actionOf('k', 'diff'), 'scrollUp');
  assert.equal(actionOf('h', 'diff'), 'prev');
  assert.equal(actionOf('l', 'diff'), 'next');
  assert.equal(actionOf('h', 'unit'), 'prev');
  assert.equal(actionOf('l', 'unit'), 'next');
});

test('h and l do nothing on a list that has no sides', () => {
  assert.equal(actionOf('h', 'commits'), null);
  assert.equal(actionOf('l', 'commits'), null);
  assert.equal(actionOf('h', 'files'), null);
  assert.equal(actionOf('h', 'branches'), 'treeLeft');
  assert.equal(actionOf('l', 'branches'), 'treeRight');
});

test('j and k step the rows of a list', () => {
  for (const pane of ['files', 'commits', 'branches', 'npm', 'settings']) {
    assert.equal(actionOf('j', pane), 'scrollDown', pane);
    assert.equal(actionOf('k', pane), 'scrollUp', pane);
  }
  assert.equal(actionOf('j', 'repos'), 'repoDown');
  assert.equal(actionOf('k', 'repos'), 'repoUp');
  assert.equal(actionOf('h', 'repos'), 'repoLeft');
  assert.equal(actionOf('l', 'repos'), 'repoRight');
});

test('L gives the cleanup, the latest version and the login', () => {
  assert.equal(actionOf('L', 'npm'), 'npmLogs');
  assert.equal(actionOf('L', 'packages'), 'packageLatest');
  assert.equal(actionOf('L', 'agents'), 'agentAuth');
  assert.equal(actionOf('l', 'npm'), null);
});
