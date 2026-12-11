'use strict';

const merge = require('../git/merge.js');
const { startMerge, resumeMerge, leftovers, conflictFiles } = merge;
const { readConflictFile, saveResolution, stageIfResolved } = merge;
const { takeSide, changedFiles, commitMerge, pushMerge } = merge;
const { cleanupMerge, worktreeFile } = merge;
const diffConflicts = require('../diff/conflicts.js');
const { conflictLines, conflictBlocks, countConflicts } = diffConflicts;
const { resolveBlock, resolveAll } = diffConflicts;
const { mainRemote } = require('../git/local.js');
const { errorMessage } = require('../common/utilities.js');

const READ_ONLY_TEXT = 'read-only: conflicts are not resolved here';

const KIND_TEXT = {
  binary: 'binary: take a side',
  'pr-deleted': 'deleted by the PR',
  'base-deleted': 'deleted by the base',
  'pr-added': 'added by the PR',
  'base-added': 'added by the base',
  other: 'conflict',
};

const WHOLE_FILE_ONLY = 'this file has only a PR side and a base side';

const clamp = (value, last) => Math.max(0, Math.min(value, last));

// What the list of files tells of a file, and in which tone
const fileNote = (file) => {
  if (file.resolved) return { note: 'resolved', tone: 'done' };
  if (file.kind === 'text') {
    return { note: `${file.blocks} left`, tone: 'left' };
  }
  return { note: KIND_TEXT[file.kind], tone: 'info' };
};

// Resolves the conflicts of one pull request in the worktree of git/merge.js.
// Nothing of the user's own working tree is touched.
class ConflictController {
  constructor(ui) {
    this.ui = ui;
    this.reset();
  }

  reset() {
    this.work = null;
    this.pending = null;
    this.prompt = '';
  }

  // Why a pull request cannot be resolved here; '' when it can
  refusal(row) {
    if (this.ui.readOnly) return READ_ONLY_TEXT;
    if (!row) return 'no pull request selected';
    if (row.state !== 'open') return 'only an open pull request is merged here';
    return '';
  }

  // The key of the list, and of the pull request view: the view ends, and
  // the list starts the work, because the terminal is the list's again
  request() {
    const ui = this.ui;
    if (!ui.prInfo && ui.pane !== 'prs') return;
    const row = ui.prInfo || ui.prs.selected();
    const why = this.refusal(row);
    if (why) {
      ui.status = why;
      return;
    }
    if (!ui.prInfo) {
      this.begin(row);
      return;
    }
    ui.prInfo.resolveRequested = true;
    ui.onQuit();
  }

  begin(row) {
    const why = this.refusal(row);
    if (why) {
      this.ui.status = why;
      return;
    }
    this.ui.ops.hold(this.prepare(row));
  }

  async prepare(row) {
    const ui = this.ui;
    const remote = mainRemote(ui.top);
    if (!remote) {
      ui.status = 'no remote to fetch from';
      return;
    }
    const { number, host, base } = row;
    this.pending = { row, pull: { host, number, base, remote: remote.name } };
    const earlier = this.earlier(number);
    if (earlier === null) return;
    if (!earlier) {
      await this.fetchAndStart(this.pending);
      return;
    }
    ui.mode = 'confirmPrResume';
    this.prompt = `#${number}`;
    ui.paint();
  }

  // Is there half done work of this pull request? null when git failed
  earlier(number) {
    try {
      return leftovers(this.ui.top).some((item) => item.number === number);
    } catch (error) {
      this.ui.status = errorMessage(error);
      return null;
    }
  }

  // The answer to the question about work that is half done
  choose(choice) {
    const ui = this.ui;
    const pending = this.pending;
    ui.mode = 'review';
    this.prompt = '';
    if (!pending || choice === 'cancel') {
      this.pending = null;
      ui.status = '';
      return;
    }
    const work = choice === 'continue' ? this.resume : this.discard;
    ui.ops.hold(work.call(this, pending));
  }

  async resume(pending) {
    const ui = this.ui;
    try {
      const state = await resumeMerge(ui.top, pending.row.number);
      await this.enter(pending, state);
    } catch (error) {
      ui.status = errorMessage(error);
      ui.paint();
    }
  }

  async discard(pending) {
    const ui = this.ui;
    const done = await cleanupMerge(ui.top, pending.row.number);
    if (!done.errors.length) {
      await this.fetchAndStart(pending);
      return;
    }
    ui.status = done.errors.join('; ');
    ui.paint();
  }

  async fetchAndStart(pending) {
    const ui = this.ui;
    ui.status = `fetching #${pending.row.number}…`;
    ui.paint();
    try {
      const state = await startMerge(ui.top, pending.pull, {
        readOnly: ui.readOnly,
      });
      await this.enter(pending, state);
    } catch (error) {
      ui.status = errorMessage(error);
      ui.paint();
    }
  }

  async fileRows(found) {
    const rows = [];
    for (const file of found) {
      const blocks = file.kind === 'text' ? await this.countIn(file.path) : 0;
      rows.push({ path: file.path, kind: file.kind, blocks, resolved: false });
    }
    return rows;
  }

  async countIn(rel) {
    const text = await readConflictFile(this.work.dir, rel);
    return countConflicts(text);
  }

  async enter(pending, state) {
    const ui = this.ui;
    const { row, pull } = pending;
    this.pending = null;
    this.work = { row, pull, dir: state.dir, view: 'files', cursor: 0 };
    this.work.files = [];
    this.work.file = null;
    this.work.changed = [];
    if (state.upToDate) {
      await this.finish(`#${row.number} has the base already`);
      return;
    }
    this.work.files = await this.fileRows(state.conflicts);
    ui.nav.openList('conflicts');
    ui.status = '';
    if (state.clean) await this.showDone();
    ui.paint();
  }

  async showDone() {
    const work = this.work;
    work.changed = await changedFiles(work.dir);
    work.view = 'done';
    work.cursor = 0;
    work.file = null;
    this.ui.nav.resetListScroll('conflicts');
    this.ui.status = 'no conflict is left: enter commits the merge';
  }

  async settled(file) {
    await this.refreshFiles();
    if (this.work.view !== 'done') this.ui.status = `resolved ${file.path}`;
  }

  // The list of files after a change: what is resolved is told by git
  async refreshFiles() {
    const work = this.work;
    const left = new Set((await conflictFiles(work.dir)).map((f) => f.path));
    for (const file of work.files) {
      file.resolved = !left.has(file.path);
      if (!file.resolved && file.kind === 'text') {
        file.blocks = await this.countIn(file.path);
      }
    }
    if (!left.size) {
      await this.showDone();
      return;
    }
    work.view = 'files';
    work.file = null;
    this.ui.nav.resetListScroll('conflicts');
    const open = work.files.findIndex((file) => !file.resolved);
    if (work.files[work.cursor]?.resolved) work.cursor = Math.max(0, open);
  }

  rows() {
    const work = this.work;
    if (!work) return [];
    if (work.view === 'file') return work.file.lines;
    if (work.view === 'done') return work.changed;
    return work.files;
  }

  cursorOf() {
    const work = this.work;
    if (work && work.view === 'file') return work.file.cursor;
    return work ? work.cursor : 0;
  }

  move(delta) {
    const work = this.work;
    if (!work) return;
    this.ui.status = '';
    const last = this.rows().length - 1;
    if (work.view !== 'file') {
      work.cursor = clamp(work.cursor + delta, last);
      return;
    }
    const file = work.file;
    file.cursor = clamp(file.cursor + delta, last);
    const at = file.spans.findIndex(
      (span) => file.cursor >= span.first && file.cursor <= span.last,
    );
    if (at >= 0) file.block = at;
  }

  // A click on a row
  pick(index) {
    const work = this.work;
    if (!work) return;
    const last = this.rows().length - 1;
    if (work.view !== 'file') work.cursor = clamp(index, last);
    else this.move(index - work.file.cursor);
  }

  // n and p: the next block of the file, or the next file
  step(delta) {
    const work = this.work;
    if (!work) return;
    if (work.view !== 'file') return void this.move(delta);
    const file = work.file;
    const total = file.spans.length;
    file.block = (file.block + delta + total) % total;
    file.cursor = file.spans[file.block].first;
    this.ui.status = '';
  }

  open() {
    const work = this.work;
    if (!work) return;
    if (work.view === 'done') return void this.askCommit();
    if (work.view === 'files') this.ui.ops.hold(this.openFile());
  }

  async openFile() {
    const ui = this.ui;
    const work = this.work;
    const file = work.files[work.cursor];
    if (!file) return;
    if (file.resolved) {
      ui.status = `already resolved ${file.path}`;
    } else if (file.kind !== 'text') {
      ui.status = KIND_TEXT[file.kind];
    } else {
      await this.load(file.path, await readConflictFile(work.dir, file.path));
    }
    ui.paint();
  }

  async load(rel, text, block = 0) {
    const work = this.work;
    const shown = conflictLines(text);
    const at = clamp(block, shown.spans.length - 1);
    const cursor = shown.spans[at].first;
    work.file = { path: rel, text, ...shown, block: at, cursor };
    work.view = 'file';
    this.ui.nav.resetListScroll('conflicts');
    this.ui.status = '';
  }

  // 1, 2, 3 and 4: a side of this block, or of the whole file in the list
  take(choice) {
    const ui = this.ui;
    const work = this.work;
    if (!work || work.view === 'done') return;
    if (ui.readOnly) {
      ui.status = READ_ONLY_TEXT;
      return;
    }
    const doing = work.view === 'file' ? this.takeBlock : this.takeWhole;
    ui.ops.hold(this.guarded(doing.call(this, choice)));
  }

  async guarded(promise) {
    try {
      await promise;
    } catch (error) {
      this.ui.status = errorMessage(error);
    }
    this.ui.paint();
  }

  async takeBlock(choice) {
    const ui = this.ui;
    const { dir, file } = this.work;
    const text = resolveBlock(file.text, file.block, choice);
    const saved = await saveResolution(dir, file.path, text, {
      readOnly: ui.readOnly,
    });
    if (!saved.staged) {
      await this.load(file.path, text, file.block);
      return;
    }
    await this.settled(file);
  }

  async takeWhole(choice) {
    const ui = this.ui;
    const { dir, files, cursor } = this.work;
    const file = files[cursor];
    if (!file) return;
    if (file.resolved) {
      ui.status = `already resolved ${file.path}`;
      return;
    }
    const options = { readOnly: ui.readOnly };
    if (choice === 'pr' || choice === 'base') {
      await takeSide(dir, file.path, choice, options);
    } else if (file.kind === 'text') {
      const text = resolveAll(await readConflictFile(dir, file.path), choice);
      await saveResolution(dir, file.path, text, options);
    } else {
      ui.status = WHOLE_FILE_ONLY;
      return;
    }
    await this.settled(file);
  }

  // e: nvim or vim opens the file of the worktree at the marker
  edit() {
    const ui = this.ui;
    const work = this.work;
    if (!work || work.view !== 'file') return;
    if (ui.readOnly) {
      ui.status = READ_ONLY_TEXT;
      return;
    }
    if (!ui.external.wants()) {
      ui.status =
        ui.external.takeNotice() || 'set editor.program to nvim or vim';
      return;
    }
    ui.ops.hold(this.guarded(this.editFile()));
  }

  async editFile() {
    const ui = this.ui;
    const { dir, file } = this.work;
    const block = conflictBlocks(file.text)[file.block];
    const at = file.cursor;
    const item = at >= 0 && file.lines ? file.lines[at] : null;
    const fallback = block ? block.line : 1;
    let line = item ? item.no : fallback;
    if (!item && at >= 0) line = at + 1;
    const plan = {
      file: worktreeFile(dir, file.path),
      line,
      readOnly: false,
      cleanup: () => {},
    };
    const result = await ui.external.runPlan(plan);
    if (result.error) {
      ui.status = result.error;
      return;
    }
    const kept = await stageIfResolved(dir, file.path, {
      readOnly: ui.readOnly,
    });
    if (!kept.staged) {
      await this.load(file.path, kept.text);
      return;
    }
    await this.settled(file);
  }

  askCommit() {
    const ui = this.ui;
    ui.mode = 'confirmPrCommit';
    const { row, changed } = this.work;
    this.prompt = `#${row.number} (${changed.length} files)`;
  }

  confirmCommit() {
    this.ui.mode = 'review';
    this.ui.ops.hold(this.commit());
  }

  async commit() {
    const ui = this.ui;
    const work = this.work;
    ui.status = 'committing the merge…';
    ui.paint();
    try {
      work.committed = await commitMerge(work.dir, { readOnly: ui.readOnly });
    } catch (error) {
      ui.status = errorMessage(error);
      ui.paint();
      return;
    }
    await this.askPush();
  }

  // A fork is not pushed to: its branch is the contributor's
  async askPush() {
    const ui = this.ui;
    const { row, pull } = this.work;
    if (row.fork) {
      const text = `merged on reslop/pr-${row.number}: the head is in a fork`;
      await this.finish(text, { keep: true });
      return;
    }
    ui.mode = 'confirmPrPush';
    this.prompt = `${pull.remote}/${row.head}`;
    ui.paint();
    return undefined;
  }

  confirmPush() {
    this.ui.mode = 'review';
    this.ui.ops.hold(this.push());
  }

  declinePush() {
    this.ui.mode = 'review';
    const number = this.work.row.number;
    const text = `merged on reslop/pr-${number}, not pushed`;
    this.ui.ops.hold(this.finish(text, { keep: true }));
  }

  async push() {
    const ui = this.ui;
    const { row, pull, dir } = this.work;
    const target = { remote: pull.remote, target: row.head };
    ui.status = `pushing to ${pull.remote}/${row.head}…`;
    ui.paint();
    try {
      const push = { ...target, base: row.base, number: row.number };
      await pushMerge(dir, push, { readOnly: ui.readOnly });
    } catch (error) {
      const text = `push failed (${errorMessage(error)}); merged on `;
      await this.finish(`${text}reslop/pr-${row.number}`);
      return;
    }
    await this.finish(`pushed to ${pull.remote}/${row.head}`);
  }

  // Esc: one step back, and from the list of files the work ends
  escape() {
    const ui = this.ui;
    const work = this.work;
    if (!work) return void this.leave();
    if (work.view === 'file') {
      work.view = 'files';
      work.file = null;
      ui.nav.resetListScroll('conflicts');
      return undefined;
    }
    const lost = work.files.filter((file) => file.resolved).length;
    if (!lost) {
      return void ui.ops.hold(this.finish('merge dropped', { drop: true }));
    }
    ui.mode = 'confirmPrAbort';
    this.prompt = `${lost} resolved file${lost === 1 ? '' : 's'}`;
    return undefined;
  }

  confirmAbort() {
    this.ui.mode = 'review';
    this.ui.ops.hold(this.finish('merge dropped', { drop: true }));
  }

  cancelPrompt() {
    this.ui.mode = 'review';
    this.prompt = '';
    this.pending = null;
  }

  leave() {
    this.ui.nav.openList('prs');
  }

  // The worktree and the refs go; the branch stays when the merge was made
  async finish(message, options = {}) {
    const ui = this.ui;
    const work = this.work;
    this.work = null;
    this.prompt = '';
    const done = await cleanupMerge(ui.top, work.row.number, {
      keepBranch: !options.drop && Boolean(work.committed),
    });
    const extra = done.errors.length ? `; ${done.errors.join('; ')}` : '';
    ui.mode = 'review';
    this.leave();
    ui.status = `${message}${extra}`;
    ui.paint();
  }

  shownRows() {
    const rows = this.rows();
    if (this.work.view !== 'files') return rows;
    return rows.map((file) => ({ path: file.path, ...fileNote(file) }));
  }

  view() {
    const work = this.work;
    if (!work) return { step: 'files', rows: [], cursor: 0, number: 0 };
    return {
      step: work.view,
      number: work.row.number,
      rows: this.shownRows(),
      cursor: this.cursorOf(),
      block: work.file ? work.file.block : 0,
      blocks: work.file ? work.file.spans.length : 0,
      path: work.file ? work.file.path : '',
      prompt: this.prompt,
    };
  }
}

module.exports = { ConflictController, KIND_TEXT };
