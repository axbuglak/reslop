'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { isHashObject } = require('metautil');

const { THEME_NAMES } = require('../term/ansi.js');
const { readJson, writeJson } = require('../common/utilities.js');

// The per-repo file keeps the older keys of reslop as well as these
const PREFS = '.reslop';
const GLOBAL_DIR = 'reslop';
const GLOBAL_FILE = 'settings.json';

const LEVELS = ['global', 'repo'];

const TTL_CHOICES = [15, 60, 360, 720, 1440, 10080];

const PR_TTL_CHOICES = [0, 1, 5, 15, 60];

const PR_LIMIT_CHOICES = [50, 100, 200, 500, 1000];

const TILE_IDS = [
  'files',
  'diffs',
  'tasks',
  'branches',
  'commits',
  'run',
  'npm',
  'prs',
];

const flag = (key, label, group, value) => ({
  key,
  label,
  group,
  type: 'bool',
  default: value,
});

const choice = (key, label, group, values, value) => ({
  key,
  label,
  group,
  type: 'enum',
  values,
  default: value,
});

const tileRows = TILE_IDS.map((id) =>
  flag(`dashboard.tiles.${id}`, `tile ${id}`, 'Dashboard', true),
);

const SCHEMA = [
  choice('general.theme', 'theme', 'General', THEME_NAMES, 'dark'),
  choice('general.icons', 'icons', 'General', ['nerd', 'emoji'], 'nerd'),
  choice('commits.view', 'commit view', 'General', ['brief', 'full'], 'brief'),
  choice(
    'editor.mode',
    'diff layout',
    'Editor',
    ['unified', 'mixed', 'side-by-side'],
    'unified',
  ),
  flag('editor.lineNumbers', 'line numbers', 'Editor', false),
  choice(
    'editor.program',
    'editor',
    'Editor',
    ['built-in', 'nvim', 'vim', 'custom'],
    'built-in',
  ),
  {
    key: 'editor.command',
    label: 'custom editor command',
    group: 'Editor',
    type: 'text',
    default: '',
  },
  flag('highlight.nvim', 'nvim syntax colours', 'Editor', true),
  flag('diagnostics.enabled', 'diagnostics from nvim', 'Editor', true),
  choice('keys.map', 'keymap', 'Keys', ['default', 'vim'], 'default'),
  flag('npm.audit', 'npm audit', 'npm', false),
  flag('npm.outdated', 'npm outdated', 'npm', false),
  {
    key: 'npm.ttlMinutes',
    label: 'npm check cache, minutes',
    group: 'npm',
    type: 'int',
    values: TTL_CHOICES,
    min: 1,
    max: 10080,
    default: 720,
  },
  choice(
    'pr.state',
    'pull requests shown',
    'PRs',
    ['open', 'closed', 'all'],
    'open',
  ),
  {
    key: 'pr.ttlMinutes',
    label: 'pull request cache, minutes',
    group: 'PRs',
    type: 'int',
    values: PR_TTL_CHOICES,
    min: 0,
    max: 1440,
    default: 5,
  },
  {
    key: 'pr.limit',
    label: 'most pull requests loaded',
    group: 'PRs',
    type: 'int',
    values: PR_LIMIT_CHOICES,
    min: 1,
    max: 1000,
    default: 200,
  },
  flag('update.check', 'check for updates', 'Updates', true),
  ...tileRows,
];

const BY_KEY = new Map(SCHEMA.map((entry) => [entry.key, entry]));

const entryOf = (key) => BY_KEY.get(key) ?? null;

const isValid = (entry, value) => {
  if (entry.type === 'bool') return typeof value === 'boolean';
  if (entry.type === 'enum') return entry.values.includes(value);
  if (entry.type === 'text') return typeof value === 'string';
  if (entry.type !== 'int') return false;
  const whole = Number.isInteger(value);
  return whole && value >= entry.min && value <= entry.max;
};

// The folder of the global file: XDG, else AppData on Windows, else ~/.config
const configDir = (env = process.env, platform = process.platform) => {
  if (env.RESLOP_CONFIG_DIR) return env.RESLOP_CONFIG_DIR;
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, GLOBAL_DIR);
  if (platform === 'win32') {
    const roaming =
      env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(roaming, GLOBAL_DIR);
  }
  return path.join(os.homedir(), '.config', GLOBAL_DIR);
};

const globalFile = (env, platform) =>
  path.join(configDir(env, platform), GLOBAL_FILE);

const repoFile = (root) => path.join(root, PREFS);

const fileOf = (level, root, env) =>
  level === 'repo' ? repoFile(root) : globalFile(env);

const readObject = (file) => {
  const data = readJson(file);
  return isHashObject(data) ? data : {};
};

const getPath = (data, key) => {
  let node = data;
  for (const part of key.split('.')) {
    const has = isHashObject(node) && Object.hasOwn(node, part);
    node = has ? node[part] : undefined;
  }
  return node;
};

const setPath = (data, key, value) => {
  const parts = key.split('.');
  let node = data;
  for (const part of parts.slice(0, -1)) {
    if (!isHashObject(node[part])) node[part] = {};
    node = node[part];
  }
  const last = parts[parts.length - 1];
  if (value === undefined) delete node[last];
  else node[last] = value;
};

const dropEmpty = (node) => {
  for (const name of Object.keys(node)) {
    const child = node[name];
    if (!isHashObject(child)) continue;
    dropEmpty(child);
    if (!Object.keys(child).length) delete node[name];
  }
};

// The line numbers of an older file sit at the top of it
const withLegacy = (data) => {
  const legacy = data.lineNumbers;
  if (typeof legacy !== 'boolean') return data;
  if (getPath(data, 'editor.lineNumbers') !== undefined) return data;
  const next = structuredClone(data);
  setPath(next, 'editor.lineNumbers', legacy);
  return next;
};

const readLevel = (level, root, env) => {
  if (level === 'repo' && !root) return {};
  const data = readObject(fileOf(level, root, env));
  return level === 'repo' ? withLegacy(data) : data;
};

// Each key is the value of the repo, else of the global file, else its default;
// a value that does not fit its key falls through to the next level
const readSettings = (root, env = process.env) => {
  const levels = {
    repo: readLevel('repo', root, env),
    global: readLevel('global', root, env),
  };
  const found = new Map();
  for (const entry of SCHEMA) {
    let source = 'default';
    let value = entry.default;
    for (const level of ['repo', 'global']) {
      const stored = getPath(levels[level], entry.key);
      if (stored === undefined || !isValid(entry, stored)) continue;
      source = level;
      value = stored;
      break;
    }
    found.set(entry.key, { value, source });
  }
  return found;
};

const settingValues = (root, env) => {
  const found = readSettings(root, env);
  const values = {};
  for (const [key, row] of found) values[key] = row.value;
  return values;
};

// The tiles the dashboard leaves out
const hiddenTiles = (values) =>
  TILE_IDS.filter((id) => values[`dashboard.tiles.${id}`] === false);

// The global folder is made on the first write; a repo folder must exist
const writeFileAt = (level, file, data) => {
  try {
    if (level === 'global') writeJson(file, data);
    else fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
};

// Writes one key at one level; an undefined value removes it there, so the
// level below shows through again. Everything else in the file stays.
const saveSetting = (level, root, key, value, env) => {
  const entry = entryOf(key);
  if (!entry || !LEVELS.includes(level)) return false;
  if (level === 'repo' && !root) return false;
  if (value !== undefined && !isValid(entry, value)) return false;
  const file = fileOf(level, root, env);
  const data = readObject(file);
  if (level === 'repo' && key === 'editor.lineNumbers') delete data.lineNumbers;
  setPath(data, key, value);
  dropEmpty(data);
  return writeFileAt(level, file, data);
};

// The next value of a row; `usable` can skip the ones that cannot be used
const nextChoice = (entry, current, usable = () => true) => {
  if (entry.type === 'bool') return !current;
  const list = entry.values;
  const at = list.indexOf(current);
  for (let step = 1; step <= list.length; step++) {
    const value = list[(at + step) % list.length];
    if (usable(value)) return value;
  }
  return current;
};

module.exports = {
  PREFS,
  LEVELS,
  TILE_IDS,
  SCHEMA,
  entryOf,
  isValid,
  configDir,
  globalFile,
  repoFile,
  readSettings,
  settingValues,
  hiddenTiles,
  saveSetting,
  nextChoice,
};
