'use strict';

const settings = require('./settings.js');
const { SCHEMA, LEVELS, readSettings, saveSetting } = settings;
const { entryOf, nextChoice } = settings;

// A row of the page: the key, its label and group, the value shown and where
// it comes from. `first` marks the row that starts a group.
const buildRows = (found) => {
  const rows = [];
  let group = '';
  for (const entry of SCHEMA) {
    const { value, source } = found.get(entry.key);
    rows.push({ ...entry, value, source, first: entry.group !== group });
    group = entry.group;
  }
  return rows;
};

class SettingsController {
  constructor(ui) {
    this.ui = ui;
    this.reset();
  }

  reset() {
    this.level = 'global';
    this.editKey = '';
    this.cached = null;
  }

  env() {
    return this.ui.settingsEnv ?? process.env;
  }

  root() {
    return this.ui.top || this.ui.cwd || '';
  }

  // The files are read when the page opens and after each write
  rows() {
    if (!this.cached) {
      this.cached = buildRows(readSettings(this.root(), this.env()));
    }
    return this.cached;
  }

  selected() {
    return this.rows()[this.ui.nav.settingsCursor] ?? null;
  }

  open() {
    const ui = this.ui;
    if (ui.mode !== 'review') return;
    this.cached = null;
    ui.nav.settingsCursor = 0;
    ui.nav.openList('settings');
    ui.status = '';
  }

  move(delta, extend = false) {
    this.ui.nav.moveList(delta, SCHEMA.length, extend);
    this.ui.status = '';
  }

  toggleLevel() {
    const at = LEVELS.indexOf(this.level);
    this.level = LEVELS[(at + 1) % LEVELS.length];
    this.ui.status = `writing to ${this.level}`;
  }

  save(key, value) {
    const done = saveSetting(this.level, this.root(), key, value, this.env());
    this.cached = null;
    if (!done) this.ui.status = 'could not save';
    return done;
  }

  // A change takes effect at once, without a restart
  apply() {
    this.ui.lifecycle.applyPrefs();
    this.ui.nav.scroll = 0;
  }

  change() {
    const row = this.selected();
    if (!row) return;
    if (row.type === 'text') return void this.startText(row);
    const isProgram = row.key === 'editor.program';
    const usable = (value) => !isProgram || this.ui.external.available(value);
    const next = nextChoice(row, row.value, usable);
    if (!this.save(row.key, next)) return;
    this.apply();
    this.ui.status = `${row.label}: ${next}`;
  }

  clear() {
    const row = this.selected();
    if (!row) return;
    if (!this.save(row.key, undefined)) return;
    this.apply();
    this.ui.status = `${row.label}: ${this.level} value removed`;
  }

  startText(row) {
    this.editKey = row.key;
    this.ui.composer.openCompose('setting', `${row.value ?? ''}`);
  }

  finishText() {
    const ui = this.ui;
    const editor = ui.composer.editor;
    if (!editor || !this.editKey) return;
    const entry = entryOf(this.editKey);
    const saved = entry && this.save(this.editKey, editor.text.trim());
    this.editKey = '';
    ui.composer.closeCompose();
    if (!saved) return;
    this.apply();
    ui.status = 'saved';
  }

  view() {
    const rows = this.rows();
    const last = Math.max(0, rows.length - 1);
    const cursor = Math.min(this.ui.nav.settingsCursor, last);
    return { rows, cursor, level: this.level };
  }
}

module.exports = { SettingsController, buildRows };
