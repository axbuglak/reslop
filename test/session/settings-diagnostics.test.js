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
  const root = tempDir('reslop-diagset-repo-');
  const home = tempDir('reslop-diagset-home-');
  t.after(() => {
    fs.rmSync(root, RM);
    fs.rmSync(home, RM);
  });
  return { root, home, env: { RESLOP_CONFIG_DIR: home } };
};

test('diagnostics.enabled is an Editor switch that is on by default', (t) => {
  const { root, env } = setup(t);
  const entry = settings.entryOf('diagnostics.enabled');
  assert.equal(entry.type, 'bool');
  assert.equal(entry.default, true);
  assert.equal(entry.group, 'Editor');
  assert.equal(settings.settingValues(root, env)['diagnostics.enabled'], true);
  assert.equal(readUiPrefs(root, env).diagnostics, true);
});

test('diagnostics.enabled is saved in the repo and the global file', (t) => {
  const { root, home, env } = setup(t);
  const key = 'diagnostics.enabled';
  assert.ok(settings.saveSetting('repo', root, key, false, env));
  const repo = JSON.parse(fs.readFileSync(path.join(root, '.reslop'), 'utf8'));
  assert.deepEqual(repo.diagnostics, { enabled: false });
  assert.equal(readUiPrefs(root, env).diagnostics, false);
  settings.saveSetting('repo', root, key, undefined, env);
  assert.equal(readUiPrefs(root, env).diagnostics, true);
  settings.saveSetting('global', root, key, false, env);
  const file = path.join(home, 'settings.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).diagnostics, {
    enabled: false,
  });
  assert.equal(readUiPrefs(root, env).diagnostics, false);
});

test('diagnostics.enabled only takes a boolean', (t) => {
  const { root, env } = setup(t);
  const key = 'diagnostics.enabled';
  assert.equal(settings.saveSetting('repo', root, key, 'no', env), false);
  fs.writeFileSync(
    path.join(root, '.reslop'),
    JSON.stringify({ diagnostics: { enabled: 'off' } }),
  );
  assert.equal(readUiPrefs(root, env).diagnostics, true);
});

test('the settings page flips diagnostics.enabled live', async (t) => {
  const home = tempDir('reslop-diagpane-home-');
  const { ui, close } = await openDashboard();
  ui.settingsEnv = { RESLOP_CONFIG_DIR: home };
  t.after(async () => {
    await close();
    fs.rmSync(home, RM);
  });
  press(ui, ',');
  assert.match(frameText(ui), /diagnostics from nvim/);
  const rows = ui.settings.rows();
  const at = rows.findIndex((row) => row.key === 'diagnostics.enabled');
  assert.ok(at >= 0);
  ui.nav.settingsCursor = at;
  press(ui, 'enter');
  const file = path.join(home, 'settings.json');
  assert.equal(JSON.parse(fs.readFileSync(file)).diagnostics.enabled, false);
  assert.equal(ui.diagnosticsOn, false);
  press(ui, 'enter');
  assert.equal(ui.diagnosticsOn, true);
});
