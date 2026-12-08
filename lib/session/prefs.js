'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { isHashObject } = require('metautil');

const { REVIEW_DIR } = require('../common/files.js');
const { readJson, writeJson } = require('../common/utilities.js');
const { PREFS, settingValues, hiddenTiles } = require('./settings.js');

const LAYOUT_LABEL = {
  unified: 'unified',
  mixed: 'mixed',
  side: 'side-by-side',
};

const LAYOUT_VALUE = {
  unified: 'unified',
  mixed: 'mixed',
  'side-by-side': 'side',
};

const prefsFile = (root) => path.join(root, PREFS);

const planPath = (root, name) => path.join(root, REVIEW_DIR, name);

const readPrefs = (root) => {
  const data = readJson(prefsFile(root));
  if (!isHashObject(data)) return { agents: {} };
  const agents = isHashObject(data.agents) ? data.agents : {};
  return { ...data, agents };
};

const writePrefs = (root, data) => {
  const stored = { ...data };
  stored.runs = undefined;
  try {
    fs.writeFileSync(prefsFile(root), `${JSON.stringify(stored, null, 2)}\n`);
  } catch {
    // The repo root can be read-only.
  }
};

const section = (data, name) => {
  const value = data[name];
  if (!isHashObject(value)) return {};
  return { ...value };
};

// The repo file wins over the global one, key by key
const readUiPrefs = (root, env = process.env) => {
  const values = settingValues(root, env);
  const layout = LAYOUT_VALUE[values['editor.mode']] || 'unified';
  return {
    lineNumbers: values['editor.lineNumbers'],
    layout,
    theme: values['general.theme'],
    commitView: values['commits.view'],
    keymap: values['keys.map'],
    program: values['editor.program'],
    command: values['editor.command'],
    npmAudit: values['npm.audit'],
    npmOutdated: values['npm.outdated'],
    npmTtlMinutes: values['npm.ttlMinutes'],
    updateCheck: values['update.check'],
    hiddenTiles: hiddenTiles(values),
  };
};

const saveUiPrefs = (root, patch) => {
  if (!root) return;
  const data = readPrefs(root);
  const editor = section(data, 'editor');
  const legacy = typeof data.lineNumbers === 'boolean';
  if (legacy && editor.lineNumbers === undefined) {
    editor.lineNumbers = data.lineNumbers;
  }
  data.lineNumbers = undefined;
  if (patch.lineNumbers !== undefined) {
    editor.lineNumbers = patch.lineNumbers === true;
  }
  if (patch.layout) editor.mode = LAYOUT_LABEL[patch.layout] || 'unified';
  const next = { ...data, editor };
  if (patch.theme) {
    const general = section(data, 'general');
    general.theme = patch.theme;
    next.general = general;
  }
  if (patch.commitView) {
    const commits = section(data, 'commits');
    const full = patch.commitView === 'full';
    commits.view = full ? 'full' : 'brief';
    next.commits = commits;
  }
  writePrefs(root, next);
};

const writeStored = (file, data) => {
  try {
    writeJson(file, data);
  } catch {
    // The plan directory can be read-only.
  }
};

module.exports = {
  LAYOUT_LABEL,
  planPath,
  readPrefs,
  writePrefs,
  readUiPrefs,
  saveUiPrefs,
  writeStored,
};
