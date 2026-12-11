'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const settings = require('../../lib/session/settings.js');
const { readUiPrefs, saveUiPrefs } = require('../../lib/session/prefs.js');
const { tempDir } = require('../helpers.js');

const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

const setup = (t) => {
  const root = tempDir('reslop-set-repo-');
  const home = tempDir('reslop-set-home-');
  t.after(() => {
    fs.rmSync(root, RM);
    fs.rmSync(home, RM);
  });
  const env = { RESLOP_CONFIG_DIR: home };
  return { root, home, env };
};

const writeAt = (file, data) => {
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  fs.writeFileSync(file, text);
};

const sourceOf = (found, key) => found.get(key).source;

test('defaults apply with no files', (t) => {
  const { root, env } = setup(t);
  const values = settings.settingValues(root, env);
  assert.equal(values['general.theme'], 'dark');
  assert.equal(values['keys.map'], 'default');
  assert.equal(values['editor.program'], 'built-in');
  assert.equal(values['npm.audit'], false);
  assert.equal(values['npm.outdated'], false);
  assert.equal(values['npm.ttlMinutes'], 720);
  assert.equal(values['update.check'], true);
});

test('global value applies when the repo has none', (t) => {
  const { root, home, env } = setup(t);
  writeAt(path.join(home, 'settings.json'), { general: { theme: 'light' } });
  const found = settings.readSettings(root, env);
  assert.equal(found.get('general.theme').value, 'light');
  assert.equal(sourceOf(found, 'general.theme'), 'global');
});

test('repo value overrides the global one, key by key', (t) => {
  const { root, home, env } = setup(t);
  writeAt(path.join(home, 'settings.json'), {
    general: { theme: 'light' },
    keys: { map: 'vim' },
  });
  writeAt(path.join(root, '.reslop'), { general: { theme: 'dark' } });
  const found = settings.readSettings(root, env);
  assert.equal(found.get('general.theme').value, 'dark');
  assert.equal(sourceOf(found, 'general.theme'), 'repo');
  assert.equal(found.get('keys.map').value, 'vim');
  assert.equal(sourceOf(found, 'keys.map'), 'global');
});

test('removing the repo value shows the global one again', (t) => {
  const { root, home, env } = setup(t);
  writeAt(path.join(home, 'settings.json'), { general: { theme: 'light' } });
  assert.ok(settings.saveSetting('repo', root, 'general.theme', 'dark', env));
  const set = settings.readSettings(root, env).get('general.theme');
  assert.deepEqual(set, { value: 'dark', source: 'repo' });
  const removed = settings.saveSetting(
    'repo',
    root,
    'general.theme',
    undefined,
    env,
  );
  assert.ok(removed);
  const back = settings.readSettings(root, env).get('general.theme');
  assert.deepEqual(back, { value: 'light', source: 'global' });
});

test('an invalid value falls through to the next level for that key', (t) => {
  const { root, home, env } = setup(t);
  writeAt(path.join(home, 'settings.json'), { keys: { map: 'vim' } });
  writeAt(path.join(root, '.reslop'), {
    keys: { map: 'emacs' },
    general: { theme: 'light' },
  });
  const found = settings.readSettings(root, env);
  assert.equal(found.get('keys.map').value, 'vim');
  assert.equal(sourceOf(found, 'keys.map'), 'global');
  assert.equal(found.get('general.theme').value, 'light');
});

test('a corrupt or non-object file counts as empty', (t) => {
  const { root, home, env } = setup(t);
  writeAt(path.join(home, 'settings.json'), '{not json');
  writeAt(path.join(root, '.reslop'), '[1,2]');
  const values = settings.settingValues(root, env);
  assert.equal(values['general.theme'], 'dark');
  assert.equal(values['npm.ttlMinutes'], 720);
});

test('numbers outside their range are ignored', (t) => {
  const { root, env } = setup(t);
  const file = path.join(root, '.reslop');
  const ttl = () => settings.settingValues(root, env)['npm.ttlMinutes'];
  writeAt(file, { npm: { ttlMinutes: 0 } });
  assert.equal(ttl(), 720);
  writeAt(file, { npm: { ttlMinutes: 1.5 } });
  assert.equal(ttl(), 720);
  writeAt(file, { npm: { ttlMinutes: 60 } });
  assert.equal(ttl(), 60);
});

test('an older file with line numbers at the top still loads', (t) => {
  const { root, env } = setup(t);
  writeAt(path.join(root, '.reslop'), {
    lineNumbers: true,
    agents: { claude: { model: 'sonnet' } },
  });
  const prefs = readUiPrefs(root, env);
  assert.equal(prefs.lineNumbers, true);
  assert.equal(prefs.layout, 'unified');
  assert.equal(prefs.theme, 'dark');
  assert.equal(prefs.commitView, 'brief');
});

test('saving keeps what else the file holds', (t) => {
  const { root, env } = setup(t);
  const file = path.join(root, '.reslop');
  writeAt(file, {
    lastAgent: 'claude',
    agents: { claude: { model: 'sonnet' } },
    lineNumbers: true,
  });
  settings.saveSetting('repo', root, 'editor.lineNumbers', false, env);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.lastAgent, 'claude');
  assert.deepEqual(saved.agents, { claude: { model: 'sonnet' } });
  assert.equal(saved.lineNumbers, undefined);
  assert.equal(saved.editor.lineNumbers, false);
});

test('saving to the global level creates its folder', (t) => {
  const { root, home, env } = setup(t);
  const nested = { RESLOP_CONFIG_DIR: path.join(home, 'a', 'b') };
  assert.ok(settings.saveSetting('global', root, 'keys.map', 'vim', nested));
  const file = path.join(home, 'a', 'b', 'settings.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).keys.map, 'vim');
  assert.equal(settings.settingValues(root, env)['keys.map'], 'default');
});

test('removing the last key of a section removes the section', (t) => {
  const { root, home, env } = setup(t);
  settings.saveSetting('global', root, 'keys.map', 'vim', env);
  settings.saveSetting('global', root, 'keys.map', undefined, env);
  const file = path.join(home, 'settings.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});

test('a write is refused for an unknown key, a bad value or no repo', (t) => {
  const { root, env } = setup(t);
  const save = (...args) => settings.saveSetting(...args, env);
  assert.equal(save('global', root, 'nope', 1), false);
  assert.equal(save('global', root, 'keys.map', 'emacs'), false);
  assert.equal(save('repo', '', 'keys.map', 'vim'), false);
  assert.equal(save('mine', root, 'keys.map', 'vim'), false);
});

test('a write into a missing folder reports failure', (t) => {
  const { root, env } = setup(t);
  const gone = path.join(root, 'gone');
  assert.equal(
    settings.saveSetting('repo', gone, 'keys.map', 'vim', env),
    false,
  );
});

test('hidden tiles come from the tile switches', (t) => {
  const { root, env } = setup(t);
  const hidden = () => settings.hiddenTiles(settings.settingValues(root, env));
  assert.deepEqual(hidden(), []);
  writeAt(path.join(root, '.reslop'), {
    dashboard: { tiles: { tasks: false, npm: false } },
  });
  assert.deepEqual(hidden(), ['tasks', 'npm']);
});

test('the agents tile switch is gone and an old one is ignored', (t) => {
  const { root, env } = setup(t);
  const keys = settings.SCHEMA.map((entry) => entry.key);
  assert.equal(keys.includes('dashboard.tiles.agents'), false);
  writeAt(path.join(root, '.reslop'), {
    dashboard: { tiles: { agents: false } },
  });
  const values = settings.settingValues(root, env);
  assert.equal('dashboard.tiles.agents' in values, false);
  assert.deepEqual(settings.hiddenTiles(values), []);
});

test('old agents keys load and stay in the files that are saved', (t) => {
  const { root, home, env } = setup(t);
  const old = {
    agents: { claude: { model: 'sonnet' } },
    lastAgent: 'claude',
    dashboard: { tiles: { agents: false, npm: false } },
  };
  writeAt(path.join(root, '.reslop'), old);
  const stored = { codex: { model: 'gpt' } };
  writeAt(path.join(home, 'settings.json'), { agents: stored });
  assert.equal(settings.settingValues(root, env)['dashboard.tiles.npm'], false);
  assert.deepEqual(readUiPrefs(root, env).hiddenTiles, ['npm']);
  saveUiPrefs(root, { layout: 'side' });
  settings.saveSetting('global', root, 'keys.map', 'vim', env);
  const repo = JSON.parse(fs.readFileSync(path.join(root, '.reslop'), 'utf8'));
  assert.deepEqual(repo.agents, old.agents);
  assert.equal(repo.lastAgent, 'claude');
  assert.equal(repo.dashboard.tiles.agents, false);
  assert.equal(repo.editor.mode, 'side-by-side');
  const file = path.join(home, 'settings.json');
  const global = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(global.agents, stored);
  assert.equal(global.keys.map, 'vim');
});

test('the global folder follows the platform', () => {
  const xdg = settings.configDir({ XDG_CONFIG_HOME: '/x' }, 'linux');
  assert.equal(xdg, path.join('/x', 'reslop'));
  const roaming = 'C:\\Users\\me\\AppData\\Roaming';
  const win = settings.configDir({ APPDATA: roaming }, 'win32');
  assert.ok(win.startsWith('C:'));
  assert.ok(win.endsWith('reslop'));
  const own = settings.configDir({ RESLOP_CONFIG_DIR: '/own' }, 'linux');
  assert.equal(own, '/own');
});

test('quick toggles still write the repo file', (t) => {
  const { root, home, env } = setup(t);
  writeAt(path.join(home, 'settings.json'), { general: { theme: 'light' } });
  saveUiPrefs(root, { layout: 'side' });
  const saved = JSON.parse(fs.readFileSync(path.join(root, '.reslop'), 'utf8'));
  assert.equal(saved.editor.mode, 'side-by-side');
  assert.equal(readUiPrefs(root, env).layout, 'side');
  assert.equal(readUiPrefs(root, env).theme, 'light');
});

test('the black theme is accepted and an unknown one is not', (t) => {
  const { root, env } = setup(t);
  const file = path.join(root, '.reslop');
  const theme = () => settings.settingValues(root, env)['general.theme'];
  writeAt(file, { general: { theme: 'black' } });
  assert.equal(theme(), 'black');
  assert.equal(readUiPrefs(root, env).theme, 'black');
  writeAt(file, { general: { theme: 'blue' } });
  assert.equal(theme(), 'dark');
  assert.equal(
    settings.saveSetting('repo', root, 'general.theme', 'black', env),
    true,
  );
  assert.equal(theme(), 'black');
  assert.equal(
    settings.saveSetting('repo', root, 'general.theme', 'blue', env),
    false,
  );
  assert.equal(theme(), 'black');
});

test('next choice cycles enums and flips booleans', () => {
  const theme = settings.entryOf('general.theme');
  assert.equal(settings.nextChoice(theme, 'dark'), 'light');
  assert.equal(settings.nextChoice(theme, 'light'), 'black');
  assert.equal(settings.nextChoice(theme, 'black'), 'dark');
  const audit = settings.entryOf('npm.audit');
  assert.equal(settings.nextChoice(audit, false), true);
  const ttl = settings.entryOf('npm.ttlMinutes');
  assert.equal(settings.nextChoice(ttl, 10080), 15);
});

test('nextChoice skips the values that cannot be used', () => {
  const { entryOf, nextChoice } = settings;
  const entry = entryOf('editor.program');
  const usable = (value) => value !== 'nvim';
  assert.equal(nextChoice(entry, 'built-in', usable), 'vim');
  assert.equal(nextChoice(entry, 'custom', usable), 'built-in');
  assert.equal(nextChoice(entry, 'built-in'), 'nvim');
  assert.equal(
    nextChoice(entry, 'vim', () => false),
    'vim',
  );
});

test('the icons setting is nerd or emoji and defaults to nerd', (t) => {
  const { root, home, env } = setup(t);
  const row = settings.SCHEMA.find((item) => item.key === 'general.icons');
  assert.deepEqual(row.values, ['nerd', 'emoji']);
  assert.equal(row.default, 'nerd');
  const icons = () => settings.settingValues(root, env)['general.icons'];
  assert.equal(icons(), 'nerd');
  assert.equal(readUiPrefs(root, env).icons, 'nerd');
  writeAt(path.join(home, 'settings.json'), { general: { icons: 'emoji' } });
  assert.equal(icons(), 'emoji');
  assert.equal(readUiPrefs(root, env).icons, 'emoji');
  writeAt(path.join(root, '.reslop'), { general: { icons: 'bogus' } });
  assert.equal(icons(), 'emoji');
});

test('the icons setting persists globally and per repo', (t) => {
  const { root, home, env } = setup(t);
  const found = () => settings.readSettings(root, env).get('general.icons');
  assert.ok(
    settings.saveSetting('global', root, 'general.icons', 'emoji', env),
  );
  const file = path.join(home, 'settings.json');
  assert.equal(
    JSON.parse(fs.readFileSync(file, 'utf8')).general.icons,
    'emoji',
  );
  assert.deepEqual(found(), { value: 'emoji', source: 'global' });
  assert.ok(settings.saveSetting('repo', root, 'general.icons', 'nerd', env));
  const repo = JSON.parse(fs.readFileSync(path.join(root, '.reslop'), 'utf8'));
  assert.equal(repo.general.icons, 'nerd');
  assert.deepEqual(found(), { value: 'nerd', source: 'repo' });
  assert.equal(readUiPrefs(root, env).icons, 'nerd');
  assert.equal(
    settings.saveSetting('repo', root, 'general.icons', 'blue', env),
    false,
  );
});
