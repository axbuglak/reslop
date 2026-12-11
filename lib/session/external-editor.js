'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { spawnCmd } = require('../common/process.js');
const { findBin } = require('../common/bin.js');
const { itemPath } = require('../common/files.js');
const { symbolLine } = require('../review/location.js');
const targets = require('./editor-targets.js');
const { blockStart, blockStartIn, inWorktree } = targets;
const { blockSides, makeTemp, targetOf } = targets;

// nvim, vim or a command of the user takes the terminal for editing a file or
// reading a change. reslop gives the terminal away and takes it back when the
// program exits; it never edits through a shell string.

const BUILT_IN = 'built-in';
const VIM_LIKE = new Set(['nvim', 'vim']);

// While the program runs the files change on disk, and reslop is not shown
const HANDOFF_WATCH_MS = 24 * 60 * 60 * 1000;

const QUOTES = ['\u0022', '\u0027'];

const WIN_LAUNCHER = /\.(cmd|bat)$/i;

// Words as a shell would split them, but only for quotes: a backslash is a
// character, so that a Windows path needs no doubling
const tokenize = (text) => {
  const words = [];
  let word = '';
  let quote = '';
  let started = false;
  const flush = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  for (const char of `${text ?? ''}`) {
    if (quote) {
      if (char === quote) quote = '';
      else word += char;
    } else if (QUOTES.includes(char)) {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      flush();
    } else {
      word += char;
      started = true;
    }
  }
  flush();
  return words;
};

const hasSeparator = (word, platform) =>
  word.includes('/') || (platform === 'win32' && word.includes('\\'));

const programWords = (prefs) => {
  if (prefs.program === 'custom') return tokenize(prefs.command);
  return VIM_LIKE.has(prefs.program) ? [prefs.program] : [];
};

const lineArgs = (line) =>
  Number.isInteger(line) && line > 0 ? [`+${line}`] : [];

// What nvim and vim get: -R when nothing is to be written, +line, and for a
// change `-d old new`. A custom command gets its words, +line and the file.
// `+line` acts in the window that is current, which in a diff is the old
// side; `wincmd l` runs first and moves it to the new side the line is of.
const vimArgs = (file, line, options) => {
  const args = options.readOnly ? ['-R'] : [];
  if (options.diff) args.push('-c', 'wincmd l');
  args.push(...lineArgs(line));
  if (options.diff) args.push('-d', options.diff);
  return [...args, file];
};

// `options`: `platform`, `env`, `find` (name to path or ''), `readOnly`, and
// `diff`, the file of the old side. Returns `{ name, cmd, args, shell }` or
// `{ error }`.
const buildCommand = (prefs, file, line, options = {}) => {
  const { platform = process.platform, env = process.env } = options;
  const find = options.find ?? ((name) => findBin(name, env, platform));
  const words = programWords(prefs);
  if (!words.length) return { error: 'no editor command' };
  const name = words[0];
  const cmd = hasSeparator(name, platform) ? name : find(name);
  if (!cmd) return { error: `${name} not found` };
  const vimLike = VIM_LIKE.has(prefs.program);
  const own = vimLike ? vimArgs(file, line, options) : null;
  const args = own ?? [...words.slice(1), ...lineArgs(line), file];
  const shell = platform === 'win32' && WIN_LAUNCHER.test(cmd);
  return { name: path.basename(name), cmd, args, shell };
};

const runChild = (spawn, command) =>
  new Promise((resolve, reject) => {
    const options = { stdio: 'inherit', shell: command.shell };
    const child = spawn(command.cmd, command.args, options);
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });

// Gives the terminal to the program and takes it back, however it ends. It
// never throws: the result is `{ code, signal, error }`.
const run = async (ui, command, options = {}) => {
  const spawn = options.spawn ?? spawnCmd;
  ui.lifecycle.ignoreWatch(HANDOFF_WATCH_MS);
  ui.term.pause();
  try {
    const done = await runChild(spawn, command);
    return { ...done, error: null };
  } catch (error) {
    return { code: null, signal: null, error };
  } finally {
    ui.term.resume();
    ui.lifecycle.ignoreWatch(0);
  }
};

const failure = (name, outcome) => {
  if (outcome.error) return `${name} failed: ${outcome.error.message}`;
  if (outcome.signal) return `${name} stopped by ${outcome.signal}`;
  if (outcome.code) return `${name} exited with code ${outcome.code}`;
  return '';
};

const noPlan = { cleanup: () => {} };

class ExternalEditor {
  // `deps` is for tests: `spawn`, `find`, `platform`, `env`
  constructor(ui, deps = {}) {
    this.ui = ui;
    this.spawn = deps.spawn;
    this.find = deps.find;
    this.platform = deps.platform;
    this.env = deps.env;
    this.notice = '';
  }

  prefs() {
    const prefs = this.ui.editorPrefs;
    return prefs && prefs.program !== BUILT_IN ? prefs : null;
  }

  options(extra = {}) {
    const { find, platform, env } = this;
    return { find, platform, env, ...extra };
  }

  // Whether `nvim` or `vim` is on the PATH; the settings page offers only
  // those
  available(program) {
    if (!VIM_LIKE.has(program)) return true;
    return !buildCommand({ program }, '', 1, this.options()).error;
  }

  // The program that is set can be started; if not, the reason is kept for
  // the status line and the built-in editor is used
  wants() {
    this.notice = '';
    const prefs = this.prefs();
    if (!prefs) return false;
    const probe = buildCommand(prefs, 'file', 1, this.options());
    this.notice = probe.error ?? '';
    return !probe.error;
  }

  // `e` on a screen: the program edits, or the built-in editor does
  onCode() {
    const ui = this.ui;
    const target = this.wants() ? targetOf(ui) : null;
    if (target) return void ui.ops.hold(this.launch(target));
    ui.composer.onCode();
    // The built-in editor shows the notice when it opens; if it said
    // something of its own instead, the notice is stale
    if (ui.status) this.notice = '';
  }

  // The reason the program was not used, once: for the status line
  takeNotice() {
    const notice = this.notice;
    this.notice = '';
    return notice;
  }

  // The file a task points at; false when the built-in editor is to be used
  editLocation(found) {
    if (!this.wants()) return false;
    const target = { kind: 'file', rel: found.rel, line: found.line };
    this.ui.ops.hold(this.launch({ ...target, symbol: found.symbol }));
    return true;
  }

  // Writes happen only when the view has a worktree and may change it
  writable() {
    const ui = this.ui;
    return ui.composer.canChange() && !ui.rev && !ui.change;
  }

  async planFile(target) {
    const ui = this.ui;
    const text = await ui.reads.loadText(target.rel);
    let line = target.line ?? 1;
    if (target.symbol && !target.line) {
      line = Math.max(0, symbolLine(text, target.symbol)) + 1;
    }
    if (!this.writable()) {
      const temp = makeTemp({ [path.basename(target.rel)]: text });
      const file = Object.values(temp.paths)[0];
      return { file, line, readOnly: true, cleanup: temp.remove };
    }
    const file = path.join(ui.root, target.rel);
    if (fs.existsSync(file)) return { file, line, ...noPlan };
    ui.status = `not found: ${target.rel}`;
    return null;
  }

  // The file itself, at the line where the block starts, when the file on
  // disk shows the block. Else a read-only copy of the two sides of the
  // hunk, at the line of the block in that copy.
  planBlock(item, target = {}) {
    const ui = this.ui;
    const line = target.line;
    if (ui.composer.writesCodeFile(item) && inWorktree(item)) {
      const file = path.join(ui.root, itemPath(item));
      return { file, line: line ?? blockStart(item), ...noPlan };
    }
    const sides = blockSides(item);
    return {
      file: sides.newFile,
      diff: sides.oldFile,
      line: line ?? blockStartIn(item),
      readOnly: true,
      cleanup: sides.remove,
    };
  }

  async plan(target) {
    if (target.kind === 'block') return this.planBlock(target.item, target);
    return this.planFile(target);
  }

  // Runs the program on the files of the plan, then removes what it made
  async runPlan(plan) {
    const { file, line, readOnly, diff } = plan;
    try {
      const options = this.options({ readOnly: readOnly === true, diff });
      const command = buildCommand(this.prefs(), file, line, options);
      if (command.error) return { error: command.error };
      const outcome = await run(this.ui, command, { spawn: this.spawn });
      return { name: command.name, outcome };
    } finally {
      plan.cleanup();
    }
  }

  async launch(target) {
    const ui = this.ui;
    const plan = await this.plan(target);
    if (!plan) return;
    const result = await this.runPlan(plan);
    if (result.error) {
      ui.status = result.error;
      return;
    }
    ui.lifecycle.refreshFromRepo({ keepView: true });
    ui.status = failure(result.name, result.outcome);
    ui.paint();
  }
}

module.exports = { ExternalEditor, buildCommand, run, tokenize };
