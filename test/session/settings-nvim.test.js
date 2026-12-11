'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const settings = require('../../lib/session/settings.js');
const { readUiPrefs } = require('../../lib/session/prefs.js');
const { openDashboard, frameText, press, tempDir } = require('../helpers.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

const setup = (t) => {
  const root = tempDir('reslop-nvimset-repo-');
  const home = tempDir('reslop-nvimset-home-');
  t.after(() => {
    fs.rmSync(root, RM);
    fs.rmSync(home, RM);
  });
  return { root, home, env: { RESLOP_CONFIG_DIR: home } };
};

test('highlight.nvim is an Editor switch that is on by default', (t) => {
  const { root, env } = setup(t);
  const entry = settings.entryOf('highlight.nvim');
  assert.equal(entry.type, 'bool');
  assert.equal(entry.default, true);
  assert.equal(entry.group, 'Editor');
  assert.equal(settings.settingValues(root, env)['highlight.nvim'], true);
  assert.equal(readUiPrefs(root, env).nvimSyntax, true);
});

test('highlight.nvim is saved in the repo and the global file', (t) => {
  const { root, home, env } = setup(t);
  assert.ok(settings.saveSetting('repo', root, 'highlight.nvim', false, env));
  const repo = JSON.parse(fs.readFileSync(path.join(root, '.reslop'), 'utf8'));
  assert.deepEqual(repo.highlight, { nvim: false });
  assert.equal(readUiPrefs(root, env).nvimSyntax, false);
  settings.saveSetting('repo', root, 'highlight.nvim', undefined, env);
  assert.equal(readUiPrefs(root, env).nvimSyntax, true);
  settings.saveSetting('global', root, 'highlight.nvim', false, env);
  const file = path.join(home, 'settings.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).highlight, {
    nvim: false,
  });
  assert.equal(readUiPrefs(root, env).nvimSyntax, false);
});

test('highlight.nvim only takes a boolean', (t) => {
  const { root, env } = setup(t);
  const save = (value) =>
    settings.saveSetting('repo', root, 'highlight.nvim', value, env);
  assert.equal(save('no'), false);
  fs.writeFileSync(
    path.join(root, '.reslop'),
    JSON.stringify({ highlight: { nvim: 'off' } }),
  );
  assert.equal(readUiPrefs(root, env).nvimSyntax, true);
  const entry = settings.entryOf('highlight.nvim');
  assert.equal(settings.nextChoice(entry, true), false);
});

test('the settings page flips highlight.nvim in the session', async (t) => {
  const home = tempDir('reslop-nvimpane-home-');
  const { ui, close } = await openDashboard();
  ui.settingsEnv = { RESLOP_CONFIG_DIR: home };
  t.after(async () => {
    await close();
    fs.rmSync(home, RM);
  });
  press(ui, ',');
  assert.match(frameText(ui), /nvim syntax colours/);
  const rows = ui.settings.rows();
  const at = rows.findIndex((row) => row.key === 'highlight.nvim');
  assert.ok(at >= 0);
  ui.nav.settingsCursor = at;
  press(ui, 'enter');
  const file = path.join(home, 'settings.json');
  assert.equal(JSON.parse(fs.readFileSync(file)).highlight.nvim, false);
  assert.equal(ui.nvimSyntax, false);
  press(ui, 'enter');
  assert.equal(ui.nvimSyntax, true);
});
