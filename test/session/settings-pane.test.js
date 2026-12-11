'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const helpers = require('../helpers.js');
const { openDashboard, frameText, press, tempDir } = helpers;
const { themeName, setTheme } = require('../../lib/term/ansi.js');
const { getIconMode, setIconMode } = require('../../lib/render/icons.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

const open = async (t) => {
  const home = tempDir('reslop-pane-home-');
  const { ui, repo, close } = await openDashboard();
  ui.settingsEnv = { RESLOP_CONFIG_DIR: home };
  t.after(async () => {
    setTheme('dark');
    await close();
    fs.rmSync(home, RM);
  });
  return { ui, repo, home };
};

const globalFile = (home) => path.join(home, 'settings.json');

const readGlobal = (home) =>
  JSON.parse(fs.readFileSync(globalFile(home), 'utf8'));

const moveTo = (ui, key) => {
  const rows = ui.settings.rows();
  const at = rows.findIndex((row) => row.key === key);
  assert.ok(at >= 0, key);
  ui.nav.settingsCursor = at;
};

test('the comma opens the settings page and escape leaves it', async (t) => {
  const { ui } = await open(t);
  press(ui, ',');
  assert.equal(ui.pane, 'settings');
  const text = frameText(ui);
  assert.match(text, /settings/);
  assert.match(text, /theme/);
  assert.match(text, /keymap/);
  press(ui, 'escape');
  assert.equal(ui.pane, 'dashboard');
});

test('the page shows where each value comes from', async (t) => {
  const { ui } = await open(t);
  press(ui, ',');
  assert.match(frameText(ui), /theme\s+dark\s+default/);
});

test('enter changes a value at the global level by default', async (t) => {
  const { ui, home } = await open(t);
  press(ui, ',');
  moveTo(ui, 'keys.map');
  press(ui, 'enter');
  assert.equal(readGlobal(home).keys.map, 'vim');
  assert.match(frameText(ui), /keymap\s+vim\s+global/);
  assert.equal(ui.keymap, 'vim');
});

test('tab switches the write level to the repo', async (t) => {
  const { ui, repo, home } = await open(t);
  press(ui, ',');
  press(ui, 'tab');
  assert.equal(ui.settings.level, 'repo');
  moveTo(ui, 'npm.audit');
  press(ui, 'enter');
  const saved = JSON.parse(fs.readFileSync(path.join(repo.dir, '.reslop')));
  assert.equal(saved.npm.audit, true);
  assert.equal(fs.existsSync(globalFile(home)), false);
  assert.equal(ui.npmPrefs.audit, true);
});

test('a repo value overrides a global one on the page', async (t) => {
  const { ui, home } = await open(t);
  press(ui, ',');
  moveTo(ui, 'general.theme');
  press(ui, 'enter');
  assert.equal(readGlobal(home).general.theme, 'light');
  assert.equal(themeName(), 'light');
  press(ui, 'tab');
  press(ui, 'enter');
  assert.match(frameText(ui), /theme\s+\S+\s+repo/);
});

test('delete removes a level value, the lower one shows', async (t) => {
  const { ui, home } = await open(t);
  press(ui, ',');
  moveTo(ui, 'keys.map');
  press(ui, 'enter');
  press(ui, 'tab');
  moveTo(ui, 'keys.map');
  press(ui, 'enter');
  assert.match(frameText(ui), /keymap\s+default\s+repo/);
  press(ui, 'delete');
  assert.match(frameText(ui), /keymap\s+vim\s+global/);
  assert.equal(readGlobal(home).keys.map, 'vim');
});

test('a tile switch hides the tile on the dashboard', async (t) => {
  const { ui } = await open(t);
  // The footer keeps its `npm` key, so a shown tile adds one more row
  const rowsWith = (word) =>
    frameText(ui)
      .split('\n')
      .filter((row) => row.includes(word)).length;
  const shown = rowsWith('npm');
  press(ui, ',');
  moveTo(ui, 'dashboard.tiles.npm');
  press(ui, 'enter');
  assert.deepEqual(ui.hiddenTiles, ['npm']);
  press(ui, 'escape');
  assert.equal(ui.pane, 'dashboard');
  assert.equal(rowsWith('npm'), shown - 1);
  assert.ok(rowsWith('files') > 0);
});

test('the custom command is typed into a text row', async (t) => {
  const { ui, home } = await open(t);
  press(ui, ',');
  moveTo(ui, 'editor.command');
  press(ui, 'enter');
  assert.equal(ui.mode, 'compose');
  ui.pushInput('nvim -u NONE');
  press(ui, 'enter');
  assert.equal(ui.mode, 'review');
  assert.equal(readGlobal(home).editor.command, 'nvim -u NONE');
  assert.equal(ui.editorPrefs.command, 'nvim -u NONE');
});

test('escape cancels a text row without writing', async (t) => {
  const { ui, home } = await open(t);
  press(ui, ',');
  moveTo(ui, 'editor.command');
  press(ui, 'enter');
  ui.pushInput('x');
  press(ui, 'escape');
  assert.equal(ui.mode, 'review');
  assert.equal(fs.existsSync(globalFile(home)), false);
});

test('a failed save says so and keeps the page', async (t) => {
  const { ui } = await open(t);
  ui.settingsEnv = { RESLOP_CONFIG_DIR: path.join(__filename, 'nope') };
  press(ui, ',');
  moveTo(ui, 'keys.map');
  press(ui, 'enter');
  assert.equal(ui.status, 'could not save');
  assert.equal(ui.pane, 'settings');
});

test('the cursor stays inside the list', async (t) => {
  const { ui } = await open(t);
  press(ui, ',');
  press(ui, 'up');
  assert.equal(ui.nav.settingsCursor, 0);
  for (let i = 0; i < 100; i++) press(ui, 'down');
  assert.equal(ui.nav.settingsCursor, ui.settings.rows().length - 1);
});

test('the editor row skips nvim and vim not on PATH', async (t) => {
  const { ui, home } = await open(t);
  const have = new Set(['vim']);
  ui.external.find = (name) => (have.has(name) ? `/usr/bin/${name}` : '');
  press(ui, ',');
  moveTo(ui, 'editor.program');
  press(ui, 'enter');
  assert.equal(readGlobal(home).editor.program, 'vim');
  press(ui, 'enter');
  assert.equal(readGlobal(home).editor.program, 'custom');
  press(ui, 'enter');
  assert.equal(readGlobal(home).editor.program, 'built-in');
  have.add('nvim');
  press(ui, 'enter');
  assert.equal(readGlobal(home).editor.program, 'nvim');
});

test('the icons row is shown and switches the icon set live', async (t) => {
  const { ui, home } = await open(t);
  t.after(() => setIconMode('nerd'));
  assert.equal(getIconMode(), 'nerd');
  press(ui, ',');
  assert.match(frameText(ui), /icons\s+nerd\s+default/);
  moveTo(ui, 'general.icons');
  press(ui, 'enter');
  assert.equal(readGlobal(home).general.icons, 'emoji');
  assert.equal(getIconMode(), 'emoji');
  assert.match(frameText(ui), /icons\s+emoji\s+global/);
  press(ui, 'enter');
  assert.equal(readGlobal(home).general.icons, 'nerd');
  assert.equal(getIconMode(), 'nerd');
});
